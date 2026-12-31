import { useState } from "react";
import { Link } from "react-router-dom";
import { loadHideFinance } from "../../financePrivacy";
import type { PaymentType } from "../../types";
import type { Context, Guest, Member, Schedule } from "./profile";
import type { Tools } from "./MeetingProfile";

function Roster({ ctx: { p, g, open } }: { ctx: Context }) {
  const [start] = useState(() => ({ s: g.session, put: p.put }));
  const s = start.s;
  const [members, set] = useState<Record<string, Member>>(p.doc.people || {}),
    [guests, guest] = useState<Guest[]>(p.doc.guests || []);
  const replies = ["Ожидается", "Подтвердил", "Под вопросом", "Не придёт", "В резерве"];
  function fields(x: Member, patch: (change: Partial<Member>) => void) {
    return (
      <>
        <label>
          Ответ
          <select value={x.reply} onChange={(e) => patch({ reply: e.target.value })}>
            {replies.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <label>
          Герой на эту встречу
          <input value={x.hero} onChange={(e) => patch({ hero: e.target.value })} />
        </label>
        <label>
          Комментарий
          <input value={x.comment} onChange={(e) => patch({ comment: e.target.value })} />
        </label>
      </>
    );
  }
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (
          await p.run(async () => {
            const presence = s.attendance.flatMap((a) => {
              const yes = members[a.player_id]?.attended;
              return s.status === "planned" && yes != null && yes !== !!a.attended
                ? [{ player: a.player_id, attended: yes, expected: !!a.attended }]
                : [];
            });
            const people = Object.fromEntries(
              Object.entries(members).map(([k, x]) => [k, s.status === "held" ? x : { ...x, attended: undefined }]),
            );
            await start.put({ people, guests }, undefined, undefined, presence);
          })
        )
          open("");
      }}
    >
      {s.attendance.map((a) => {
        const id = a.player_id,
          x = members[id] || { reply: replies[0], hero: "", comment: "" };
        const patch = (v: Partial<Member>) => set({ ...members, [id]: { ...x, ...v } });
        return (
          <section key={id}>
            <div className="mf-line">
              <strong>{a.name}</strong>
              <label>
                <input
                  type="checkbox"
                  checked={x.attended ?? !!a.attended}
                  onChange={(e) => patch({ attended: e.target.checked })}
                />{" "}
                Пришёл
              </label>
            </div>
            <details>
              <summary>
                {x.reply} · {x.hero || "Роль и комментарий"}
              </summary>
              {fields(x, patch)}
            </details>
          </section>
        );
      })}
      {guests.map((x, i) => {
        const patch = (v: Partial<Guest>) => guest(guests.map((a, j) => (j === i ? { ...a, ...v } : a)));
        return (
          <section key={i}>
            <label>
              Гость или бывший игрок
              <input required value={x.name} onChange={(e) => patch({ name: e.target.value })} />
            </label>
            {fields(x, patch)}
            <label>
              <input type="checkbox" checked={x.attended} onChange={(e) => patch({ attended: e.target.checked })} />{" "}
              Пришёл
            </label>
            <button type="button" onClick={() => guest(guests.filter((_, j) => i !== j))}>
              Убрать из состава
            </button>
          </section>
        );
      })}
      <p>Гости участвуют без начислений. Уточнение явки после игры не меняет финансовый журнал.</p>
      <div className="row">
        <button
          type="button"
          onClick={() => guest([...guests, { name: "", hero: "", attended: false, comment: "", reply: replies[0] }])}
        >
          ＋ Гость
        </button>
        <button className="primary" disabled={p.busy}>
          Сохранить
        </button>
      </div>
    </form>
  );
}

export function Organization({ panel, tools, ctx }: { panel: string; tools: Tools; ctx: Context }) {
  const { g, p, open, list } = ctx,
    s = g.session,
    d = p.doc,
    held = s.status === "held",
    active = g.running || !!s.live_mode,
    planned = s.status === "planned";
  const [date, change] = useState(s.date),
    [action, choose] = useState<Schedule["action"]>(planned ? "save" : "restore");
  const conflict = list.filter((x) => x.id !== s.id && x.date === date && x.status === "planned");
  const hidden = loadHideFinance();
  if (panel === "Состав") return <Roster ctx={ctx} />;
  if (panel === "Расписание")
    return (
      <>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget),
              v = (k: string) => String(f.get(k) || "");
            const reason = v("reason");
            if (
              await p.save(
                { reason },
                { date, time: v("time") || null, title: v("title"), action, reason, scope: v("scope") || "one" },
              )
            )
              open("");
          }}
        >
          {held || active ? (
            <p>Для начатой или сыгранной встречи расписание зафиксировано.</p>
          ) : (
            <>
              <label>
                Действие
                <select value={action} onChange={(e) => choose(e.target.value as Schedule["action"])}>
                  {planned ? (
                    <option value="save">Изменить расписание</option>
                  ) : (
                    <option value="restore">Восстановить и назначить дату</option>
                  )}
                  {s.status !== "waiting" && <option value="waiting">Перенести без даты</option>}
                  {s.status !== "cancelled" && <option value="cancel">Отменить встречу</option>}
                </select>
              </label>
              <label>
                Название
                <input name="title" defaultValue={s.title || ""} />
              </label>
              <div hidden={action === "cancel" || action === "waiting"}>
                <label>
                  Дата
                  <input required type="date" value={date} onChange={(e) => change(e.target.value)} />
                </label>
                <label>
                  Начало
                  <input type="time" name="time" defaultValue={s.start_time || ""} />
                </label>
                {!!conflict.length && <p role="alert">В этот день запланировано встреч · {conflict.length}</p>}
              </div>
              {d.series && action === "save" && (
                <label>
                  Сдвиг даты и новое время для
                  <select name="scope">
                    <option value="one">Этой встречи</option>
                    <option value="later">Этой и следующих в серии</option>
                    <option value="all">Всех запланированных в серии</option>
                  </select>
                </label>
              )}
              <label>
                Причина
                <input name="reason" />
              </label>
              <button className="primary" disabled={p.busy}>
                {action === "cancel" ? "Подтвердить отмену" : "Сохранить"}
              </button>
            </>
          )}
        </form>
        {d.history?.map((x, i) => (
          <p key={i}>{x}</p>
        ))}
      </>
    );
  return (
    <div className="mf-col">
      <div className="row">
        <button onClick={() => open("Расписание")}>Расписание и история</button>
        <button onClick={() => open("Состав")}>Состав и явка</button>
        {!active && planned && (
          <button
            onClick={() => {
              open("");
              tools.outcome();
            }}
          >
            Уже сыграли
          </button>
        )}
      </div>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget),
            v = (k: string) => String(f.get(k) || "");
          if (
            await p.run(async () => {
              await p.put(
                {
                  label: v("label"),
                  duration: +v("duration"),
                  format: v("format"),
                  place: v("place"),
                  message: v("message"),
                  ...(held && v("actualMinutes") ? { actualMinutes: +v("actualMinutes") } : {}),
                },
                undefined,
                { title: v("title") || null },
              );
            })
          )
            open("");
        }}
      >
        <label>
          Название
          <input name="title" defaultValue={s.title || ""} />
        </label>
        <label>
          Метка
          <input name="label" placeholder="Например, пролог" defaultValue={d.label} />
        </label>
        <label>
          Длительность, мин
          <input name="duration" type="number" min={0} max={1440} defaultValue={d.duration} />
        </label>
        {held && (
          <label>
            Фактическое время, мин
            <input name="actualMinutes" type="number" min={0} defaultValue={d.actualMinutes} />
          </label>
        )}
        <label>
          Формат
          <input name="format" defaultValue={d.format} />
        </label>
        <label>
          Место или ссылка
          <input name="place" defaultValue={d.place} />
        </label>
        <label>
          Организационная заметка
          <textarea name="message" defaultValue={d.message} />
        </label>
        <button disabled={p.busy} className="primary">
          Сохранить
        </button>
      </form>
      {!hidden && (
        <section>
          <h3>Условия и расчёт</h3>
          {d.external ? (
            <p>Уже рассчитались вне приложения</p>
          ) : (
            <>
              <label>
                Оплата
                <select
                  disabled={held || s.price?.fixed || s.price?.booked}
                  value={s.payment_override || ""}
                  onChange={(e) => tools.payment(e.target.value as PaymentType | "")}
                >
                  <option value="">Как в кампании</option>
                  <option value="paid">Платно</option>
                  <option value="free">Бесплатно</option>
                  <option value="negotiable">По договорённости</option>
                </select>
              </label>
              {tools.rateField}
            </>
          )}
          <Link to={"/campaigns/" + s.campaign_id + "?tab=Оплата"}>Журнал кампании →</Link>
        </section>
      )}
      <div className="row">
        <button onClick={() => open("Новая встреча")}>Новая встреча</button>
        {!active && <button onClick={tools.archive}>Архивировать</button>}
      </div>
    </div>
  );
}
