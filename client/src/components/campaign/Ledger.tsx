import { useRef, useState, type FormEvent } from "react";
import { balances, operations, tariffAt, type Entry, type EntryKind, type Tariff } from "@shared/ledger";
import { errorText, useAfterWrite, useResource, write } from "../../data/hooks";
import { toLocalDateKey } from "../../utils/date";
import { randomUUID } from "../../utils/uuid";
import type { Campaign, RosterPlayer } from "../../types";
import "./ledger.css";

const modes = {
  seat: "Место",
  present: "Стол поровну между пришедшими",
  roster: "Стол на весь состав",
  payer: "Стол оплачивает один",
  month: "Месяц",
  gift: "Добровольные взносы",
  free: "Бесплатно",
};
const policies = {
  attended: "По посещению",
  reserved: "За закреплённое место",
  late: "Включая позднюю отмену",
  manual: "Выбор мастера",
};
const kinds: EntryKind[] = [
  "receipt",
  "allocate",
  "refund",
  "confirm",
  "reserve",
  "unreserve",
  "release",
  "discount",
  "adjust",
  "expense",
  "gift",
  "month",
  "rate",
  "personal",
  "booking",
  "fx",
  "reverse",
];
interface Report {
  entries: Entry[];
  rows: ReturnType<typeof balances>["rows"];
  revision: string;
  asOf?: string;
  primary?: string;
  roster: number[];
  meetings: {
    id: number;
    date: string;
    status: string;
    price: { amount: number; unit: string; model: Tariff["model"] };
  }[];
}
const fmt = (n: number) => (n / 100).toLocaleString("ru-RU", { maximumFractionDigits: 2 });
function exportBook(id: number, data: Report, roster: RosterPlayer[]) {
  const blob = new Blob(
    [
      JSON.stringify(
        {
          format: "soyman-finance",
          version: 1,
          campaign: id,
          scale: 100,
          players: roster.map((p) => ({ id: p.id, name: p.name })),
          ...data,
        },
        null,
        2,
      ),
    ],
    { type: "application/json" },
  );
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `campaign-${id}-finance.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
export function Ledger({ campaign, roster }: { campaign: Campaign; roster: RosterPlayer[] }) {
  const path = `/finance/${campaign.id}/ledger`;
  const { data, error } = useResource<Report>(path);
  const primary = useResource<{ base_currency: string }>("/app-settings").data?.base_currency ?? "RUB";
  const [retry, setRetry] = useState(false);
  const [asOf, setAsOf] = useState("");
  const refresh = useAfterWrite();
  const [kind, setKind] = useState<EntryKind>("receipt");
  const [model, setModel] = useState<Tariff["model"]>("seat");
  const [date, setDate] = useState(toLocalDateKey());
  const [until, setUntil] = useState("");
  const [unit, setUnit] = useState(campaign.currency || "");
  const [source, setSource] = useState(0);
  const [filter, setFilter] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const pending = useRef<{ signature: string; body: object } | null>(null);
  if (!data) return <p role="status">{error ? errorText(error) : "Загрузка журнала…"}</p>;
  const { entries, meetings, revision } = data;
  const history = asOf ? entries.filter((e) => e.day <= asOf) : entries;
  const rows = asOf ? balances(history).rows : data.rows;
  const { available, remaining } = balances(entries);
  const players = roster.filter((p) => data.roster.includes(p.id));
  const name = (p: number | null) => roster.find((a) => a.id === p)?.name ?? (p ? "Участник " + p : "");
  const details = (e: Entry) =>
    `№${e.id} · ${e.day} · ${operations[e.kind]} ${name(e.player)} ${e.kind === "fx" ? "1 " + e.unit + " = " + e.terms.quote + " " + e.terms.base : fmt(e.amount) + " " + (e.unit || "без валюты")}`;
  const open = meetings.filter((m) => m.status === "planned");
  const tariff = kind === "booking" || kind === "rate";
  const charge = kind === "adjust" || kind === "discount" || kind === "allocate";
  const usesReceipt = ["refund", "reserve", "allocate"].includes(kind);
  const from = usesReceipt || ["reverse", "release", "unreserve"].includes(kind);
  const src = entries.find((e) => e.id === source);
  const period = kind === "rate" || kind === "personal";
  const periodRate = tariffAt(entries, date, null);
  function monthly(p: number) {
    const own = tariffAt(entries, date, p);
    const currency = periodRate?.unit ?? campaign.currency;
    return fmt(own?.unit === currency ? own.amount : (periodRate?.amount ?? (campaign.session_rate ?? 0) * 100));
  }
  const needsAmount = !["confirm", "fx", "month", "reverse"].includes(kind);
  const reason = [
    "confirm",
    "refund",
    "discount",
    "adjust",
    "booking",
    "reverse",
    "release",
    "unreserve",
  ].includes(kind);
  const fixed = (id: number) => entries.some((e) => e.kind === "booking" && e.meeting === id);
  const affected = open.filter(
    (m) => m.date >= date && (!until || m.date <= until) && (tariffAt(entries, m.date, null)?.day ?? "") <= date,
  );
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const num = (key: string) => Number(fields.get(key)) || undefined;
    const payload = {
      kind,
      day: date,
      unit: unit.trim(),
      note: String(fields.get("note") || ""),
      amount: needsAmount ? Math.round(Number(fields.get("amount")) * 100) : undefined,
      player: num("player"),
      meeting: num("meeting"),
      source: num("source"),
      target: num("target"),
      players: kind === "month" ? fields.getAll("players").map(Number) : undefined,
      terms:
        tariff || kind === "personal"
          ? {
              model,
              policy: fields.get("policy") || "attended",
              payer: num("payer"),
              until: (period && until) || undefined,
            }
          : undefined,
      base: fields.get("base") || undefined,
      quote: num("quote"),
    };
    const signature = JSON.stringify(payload);
    if (pending.current?.signature !== signature)
      pending.current = { signature, body: { ...payload, revision, command_id: randomUUID() } };
    await send(form);
  }
  async function send(form?: HTMLFormElement) {
    if (!pending.current) return;
    setBusy(true);
    try {
      await write.post(path, pending.current.body);
      pending.current = null;
      setRetry(false);
      setMessage("Записано · " + operations[kind]);
      for (const key of ["amount", "note"]) {
        const input = form?.elements.namedItem(key);
        if (input instanceof HTMLInputElement) input.value = "";
      }
      setSource(0);
    } catch (e) {
      if ((e as { status?: number }).status === 409) {
        pending.current = null;
        setRetry(false);
        setMessage(errorText(e));
      } else {
        setRetry(true);
        setMessage("Нет подтверждения. Сверьте журнал или повторите ту же команду.");
      }
    } finally {
      refresh([
        { kind: "campaign", id: campaign.id },
        { path: "/finance" },
        { path: "/sessions" },
        { path: "/players" },
      ]);
      setBusy(false);
    }
  }
  return (
    <section className="ledger" aria-label="Расчёты кампании">
      <div className="ledger-heading">
        <h3>Баланс кампании</h3>
        <button
          type="button"
          onClick={() => exportBook(campaign.id, { ...data, rows, entries: history, asOf, primary }, roster)}
        >
          Экспорт JSON
        </button>
      </div>
      <details>
        <summary>Отчёт на дату и основная валюта</summary>
        <label>
          До конца дня включительно
          <input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
        </label>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const base_currency = String(new FormData(e.currentTarget).get("primary") || "").trim();
            try {
              await write.put("/app-settings/base-currency", { base_currency });
              refresh([{ path: "/app-settings" }]);
              setMessage("Основная валюта новых кампаний сохранена");
            } catch (e) {
              setMessage(errorText(e));
            }
          }}
        >
          <label>
            Валюта новых кампаний и отчёта
            <input key={primary} name="primary" required defaultValue={primary} maxLength={16} />
          </label>
          <button type="submit">Сохранить валюту</button>
        </form>
      </details>
      {entries.some((e) => !e.unit) && (
        <p>
          У старых операций нет валюты. Сверьте их и выберите «Подтвердить валюту» для всех таких записей этой
          кампании.
        </p>
      )}
      {asOf && <p>Обороты по {asOf} включительно. Ввод операций доступен в полном журнале.</p>}
      {!rows.length && <p>Пока нет операций. Бесплатные встречи можно проводить без заполнения журнала.</p>}
      {rows
        .filter((r) => !r.player)
        .map((r) => {
          const fx = [...entries]
            .reverse()
            .find(
              (e) => e.kind === "fx" && e.unit === r.unit && e.day === (asOf || date) && e.terms.base === primary,
            );
          return (
            <section className="ledger-report" key={r.unit}>
              <h4>
                {r.unit || "Валюта не указана"} · встреч {r.held}
              </h4>
              <dl>
                {Object.entries({
                  Начислено: r.charged,
                  Поступило: r.received,
                  "Из них взносы": r.gifts,
                  Зачтено: r.allocated,
                  Возвращено: r.refunded,
                  Долг: r.debt,
                  Резерв: r.reserved,
                  "Свободный аванс": r.free,
                  Доход: r.income,
                  Расходы: r.expenses,
                  Прибыль: r.profit,
                }).map(([label, n]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{fmt(n)}</dd>
                  </div>
                ))}
              </dl>
              {r.income > 0 && <p>Рентабельность продаж {Math.round((1000 * r.profit) / r.income) / 10} %</p>}
              {fx && (
                <p>
                  Прибыль по курсу {fx.terms.quote} на {fx.day} ≈ {fmt(r.profit * fx.terms.quote!)} {fx.terms.base}
                </p>
              )}
              {rows
                .filter((p) => p.player && p.unit === r.unit)
                .map((p) => (
                  <p key={p.player}>
                    <strong>{name(p.player)}</strong> · долг {fmt(p.debt)} · резерв {fmt(p.reserved)} · свободно{" "}
                    {fmt(p.free)} {r.unit}
                  </p>
                ))}
            </section>
          );
        })}
      <form onSubmit={submit}>
        <fieldset disabled={busy || retry || !!asOf}>
          <legend>Новая операция</legend>
          <label>
            Операция
            <select
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as EntryKind);
                setMessage("");
                setSource(0);
              }}
            >
              {kinds
                .filter((k) => k !== "confirm" || entries.some((e) => !e.unit))
                .map((k) => (
                  <option key={k} value={k}>
                    {operations[k]}
                  </option>
                ))}
            </select>
          </label>
          <label>
            {period ? "Действует с" : kind === "month" ? "Дата в расчётном месяце" : "Дата"}
            <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          {period && (
            <label>
              По включительно
              <input type="date" min={date} value={until} onChange={(e) => setUntil(e.target.value)} />
            </label>
          )}
          <label>
            Валюта
            <input maxLength={16} required value={unit} onChange={(e) => setUnit(e.target.value)} />
          </label>
          {tariff && (
            <label>
              Тариф
              <select value={model} onChange={(e) => setModel(e.target.value as Tariff["model"])}>
                {Object.entries(modes).map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          )}
          {tariff && model === "seat" && (
            <label>
              Пропуски
              <select name="policy">
                {Object.entries(policies).map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          )}
          {((tariff && model === "payer") || ["personal", "receipt", "gift"].includes(kind)) && (
            <label>
              Плательщик
              <select name={tariff ? "payer" : "player"} required={kind !== "gift"}>
                <option value="">Выбрать</option>
                {roster
                  .filter((p) => kind === "receipt" || data.roster.includes(p.id))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {(kind === "booking" || kind === "reserve") && (
            <label>
              Встреча
              <select name="meeting" required>
                <option value="">Выбрать</option>
                {open.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.date} · №{m.id}
                  </option>
                ))}
              </select>
            </label>
          )}
          {from && (
            <label>
              Исходная операция
              <select
                name="source"
                required
                value={source || ""}
                onChange={(e) => setSource(Number(e.target.value))}
              >
                <option value="">Выбрать</option>
                {entries
                  .filter(
                    (e) =>
                      e.unit === unit &&
                      (usesReceipt
                        ? (available.get(e.id) ?? 0) > 0
                        : kind === "release"
                          ? e.kind === "allocate"
                          : kind === "unreserve"
                            ? e.kind === "reserve"
                            : ["expense", "gift", "receipt", "refund", "adjust", "discount"].includes(e.kind) &&
                              !entries.some((a) => a.kind === "reverse" && a.source === e.id)),
                  )
                  .map((e) => (
                    <option key={e.id} value={e.id}>
                      {details(e)}
                      {usesReceipt && " · свободно " + fmt(available.get(e.id)!)}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {charge && (
            <label>
              Начисление
              <select name="target" required>
                <option value="">Выбрать</option>
                {entries
                  .filter(
                    (e) =>
                      remaining.has(e.id) &&
                      e.unit === unit &&
                      (kind === "adjust" || remaining.get(e.id)! > 0) &&
                      (!usesReceipt || e.player === src?.player),
                  )
                  .map((e) => (
                    <option key={e.id} value={e.id}>
                      {details(e)} · долг {fmt(remaining.get(e.id)!)}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {needsAmount && (
            <label>
              Сумма
              <input
                key={kind}
                name="amount"
                required
                type="number"
                step="0.01"
                min={kind === "adjust" ? undefined : tariff || kind === "personal" ? 0 : 0.01}
              />
            </label>
          )}
          {kind === "fx" && (
            <>
              <label>
                Основная валюта отчёта
                <input required name="base" readOnly value={primary} maxLength={16} />
              </label>
              <label>
                Курс за 1 {unit}
                <input name="quote" required type="number" min="0.00000001" step="any" />
              </label>
            </>
          )}
          <label>
            {reason ? "Причина или договорённость" : "Комментарий"}
            <input name="note" maxLength={512} required={reason} />
          </label>
          {kind === "confirm" && (
            <p className="ledger-wide">
              Указанная единица будет применена ко всем записям кампании без валюты. Суммы останутся прежними.
            </p>
          )}
          {period && (
            <p className="ledger-wide">
              Будущие встречи ·{" "}
              {affected.map((m) => m.date + (fixed(m.id) ? " (бронь сохранится)" : "")).join(", ") || "нет"}.
              Проведённые встречи сохранят прежнюю стоимость.
            </p>
          )}
          {kind === "month" && (
            <div className="ledger-wide">
              Выберите плательщиков за {date.slice(0, 7)}
              {players.map((p) => (
                <label key={p.id}>
                  <input type="checkbox" name="players" value={p.id} />
                  {p.name} · {monthly(p.id)} {periodRate?.unit ?? campaign.currency}
                </label>
              ))}
            </div>
          )}
          <button className="primary" type="submit">
            {busy ? "Сохранение…" : kind === "month" ? "Подтвердить за месяц" : "Записать"}
          </button>
        </fieldset>
        <div role="status">{message}</div>
        {retry && (
          <button type="button" disabled={busy} onClick={() => void send()}>
            Повторить команду
          </button>
        )}
      </form>
      <div className="ledger-heading">
        <h3>Журнал</h3>
        <label>
          Встреча
          <select value={filter} onChange={(e) => setFilter(Number(e.target.value))}>
            <option value={0}>Все</option>
            {meetings.map((m) => (
              <option key={m.id} value={m.id}>
                {m.date} · №{m.id}
              </option>
            ))}
          </select>
        </label>
      </div>
      <ul>
        {[...history]
          .reverse()
          .filter((e) => !filter || e.meeting === filter)
          .map((e) => (
            <li key={e.id}>
              <strong>{details(e)}</strong> {e.meeting && " · встреча №" + e.meeting}{" "}
              {e.source && " · из №" + e.source} {e.target && " · к №" + e.target}
              <div>
                {e.terms.model && modes[e.terms.model]} {e.terms.policy && policies[e.terms.policy]}{" "}
                {e.terms.payer && name(e.terms.payer)}
                {e.terms.until && " по " + e.terms.until} {e.note}
              </div>
              <small>
                {e.actor ? "Мастер №" + e.actor : "Перенос"} · {e.recorded} UTC
              </small>
            </li>
          ))}
      </ul>
    </section>
  );
}
