import { useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Modal } from "../../components/Modal";
import { useMeetingCommand } from "../../data/useMeetingCommand";
import { useAfterWrite, useResource, errorText, write } from "../../data/hooks";
import { sessionMoneyAffects } from "../../data/sessions";
import { copySessionPrep } from "../../sessionCopy";
import { formatDateKeyRu, toLocalDateKey } from "../../utils/date";
import { loadHideFinance } from "../../financePrivacy";
import type { Campaign, SessionSummary } from "../../types";
import { localCard } from "../pult/game";
import "./profile.css";

import { datesFor } from "./profile";
export function NewMeeting({
  campaign,
  sessions,
  initialDate,
  close,
  campaigns,
  onPlayerCampaign,
  initialTime = "",
}: {
  campaign: Campaign;
  sessions: SessionSummary[];
  initialDate: string;
  initialTime?: string;
  close: () => void;
  campaigns?: Campaign[];
  onPlayerCampaign?: (id: number, date: string, time: string) => void;
}) {
  const [mode, choose] = useState(0),
    [date, set] = useState(initialDate),
    [interval, repeat] = useState(0),
    [step, days] = useState(7),
    [count, total] = useState(4);
  const [id, select] = useState(campaign.id),
    [time, clock] = useState(initialTime),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const [series] = useState(() => localCard("", "").id);
  const nav = useNavigate(),
    meeting = useMeetingCommand(),
    notify = useAfterWrite();
  const list = useResource<SessionSummary[]>("/calendar").data ?? sessions;
  const current = campaigns?.find((c) => c.id === id) ?? campaign;
  const prior =
    useResource<SessionSummary[]>(current.type === "oneshot" ? "/campaigns/" + id + "/sessions" : null).data ?? [];
  const today = toLocalDateKey();
  const dates = datesFor(mode === 1 ? today : date, mode ? 0 : interval === -1 ? step : interval, count);
  const conflicts = dates.flatMap((day) => list.filter((x) => x.date === day && x.status === "planned"));
  const done = useRef(new Set<number>());
  const [payment, rate] = useState("");
  return (
    <Modal ariaLabel="Новая встреча" className="mf-dialog" onClose={close} closeOnBackdropClick={false}>
      <div className="mf">
        <h2>Новая встреча</h2>
        <div className="row">
          {["Запланировать", "Начать сейчас", "Уже сыграли"].map((x, i) => (
            <button
              key={x}
              aria-pressed={i === mode}
              disabled={busy}
              onClick={() => {
                choose(i);
                if (i === 2 && date > today) set(today);
              }}
            >
              {x}
            </button>
          ))}
        </div>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy || !dates.length) return;
            const f = new FormData(e.currentTarget),
              v = (k: string) => String(f.get(k) || "").trim();
            const profile = {
              title: v("title"),
              duration: +v("duration"),
              message: v("message"),
              place: v("place"),
              format: v("format"),
              series: dates.length > 1 ? series : "",
            };
            wait(true);
            fail("");
            try {
              let first = 0;
              for (const day of dates) {
                const s = await meeting.submit({
                  campaign_id: id,
                  date: day,
                  start_time: time || null,
                  status: "planned",
                  payment_override: payment || null,
                  stake_override: v("stake") ? Number(v("stake")) : undefined,
                  profile,
                });
                first ||= s.id;
                notify([...sessionMoneyAffects(s.id, id), { path: "/calendar" }]);
                if (done.current.has(s.id)) continue;
                if (+v("source")) await copySessionPrep(+v("source"), s.id);
                if (mode === 2 && v("recap")) await write.post("/sessions/" + s.id + "/notes", { text: v("recap") });
                done.current.add(s.id);
              }
              meeting.complete();
              close();
              nav("/sessions/" + first + (mode === 1 ? "/live?start=1" : mode === 2 ? "?outcome=1" : ""));
            } catch (err) {
              fail("Создано встреч · " + done.current.size + ". " + errorText(err));
            } finally {
              wait(false);
            }
          }}
        >
          {campaigns ? (
            <label>
              Кампания
              <select
                value={id}
                disabled={busy}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  if (campaigns.find((x) => x.id === next)?.role === "player") {
                    onPlayerCampaign?.(next, date, time);
                  } else {
                    select(next);
                    rate("");
                  }
                }}
              >
                {campaigns.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <strong>{campaign.name}</strong>
          )}
          <label>
            Название
            <input name="title" maxLength={260} />
          </label>
          <div className="mf-pair">
            <label>
              Дата
              <input
                required
                type="date"
                disabled={mode === 1}
                max={mode === 2 ? today : undefined}
                value={mode === 1 ? today : date}
                onChange={(e) => set(e.target.value)}
              />
            </label>
            <label>
              Начало
              <input type="time" value={time} onChange={(e) => clock(e.target.value)} />
            </label>
          </div>
          {!mode && (
            <>
              <label>
                Повторять
                <select value={interval} onChange={(e) => repeat(+e.target.value)}>
                  {[0, 7, 14, 21, 28, -1].map((x, i) => (
                    <option key={x} value={x}>
                      {
                        [
                          "Один раз",
                          "Каждую неделю",
                          "Каждые 2 недели",
                          "Каждые 3 недели",
                          "Каждые 4 недели",
                          "Свой интервал",
                        ][i]
                      }
                    </option>
                  ))}
                </select>
              </label>
              {!!interval && (
                <>
                  <label>
                    Всего встреч
                    <input
                      required
                      type="number"
                      min={1}
                      max={52}
                      value={count}
                      onChange={(e) => total(+e.target.value)}
                    />
                  </label>
                  {interval === -1 && (
                    <label>
                      Интервал в днях
                      <input
                        required
                        type="number"
                        min={1}
                        max={365}
                        value={step}
                        onChange={(e) => days(+e.target.value)}
                      />
                    </label>
                  )}
                  <small>{dates.map((x) => formatDateKeyRu(x)).join(" · ")}</small>
                </>
              )}
            </>
          )}
          {!!conflicts.length && (
            <p role="alert">
              В эти дни уже есть игры ·{" "}
              {conflicts.map((x) => x.date + " " + (x.start_time || "") + " " + (x.campaign_name || "")).join(", ")}
            </p>
          )}
          {mode === 2 ? (
            <>
              <label>
                Что произошло
                <textarea name="recap" />
              </label>
              <p>На следующем шаге подтвердите явку и расчёт.</p>
            </>
          ) : (
            !!prior.length && (
              <label>
                Взять подготовку из прогона
                <select name="source">
                  <option value="">Не копировать</option>
                  {prior.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.date} · {x.title}
                    </option>
                  ))}
                </select>
              </label>
            )
          )}
          <details>
            <summary>Организация и условия</summary>
            <label>
              Длительность, мин
              <input name="duration" type="number" min={0} max={1440} />
            </label>
            <label>
              Формат
              <input name="format" maxLength={260} />
            </label>
            <label>
              Место или ссылка
              <input name="place" />
            </label>
            <label>
              Организационная заметка
              <textarea name="message" />
            </label>
            {!loadHideFinance() && (
              <>
                <label>
                  Оплата
                  <select value={payment} onChange={(e) => rate(e.target.value)}>
                    <option value="">Как в кампании</option>
                    <option value="paid">Платно</option>
                    <option value="free">Бесплатно</option>
                    <option value="negotiable">По договорённости</option>
                  </select>
                </label>
                {(payment || current.payment_type) === "paid" && (
                  <label>
                    Ставка
                    <input type="number" name="stake" min={0} step="0.01" />
                  </label>
                )}
              </>
            )}
          </details>
          {error && <p role="alert">{error}</p>}
          <div className="row">
            <button type="button" disabled={busy} onClick={close}>
              Отмена
            </button>
            <button className="primary" disabled={busy}>
              {mode === 2
                ? "К явке и расчёту"
                : mode
                  ? "Создать и открыть Пульт"
                  : dates.length > 1
                    ? "Создать серию"
                    : "Создать встречу"}
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
