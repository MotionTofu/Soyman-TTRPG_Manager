import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { SessionBattles } from "../../components/SessionBattles";
import { SessionChronicleEvents } from "../../components/chronicle/SessionChronicleEvents";
import { SessionMentionsButton } from "../../components/SessionMentionsButton";
import { SessionNotesChat } from "../../components/SessionNotesChat";
import { SessionOutcomesCard } from "../../components/SessionPaperCards";
import { SessionRecordsReview } from "../../components/records/SessionRecordsReview";
import { Changes, Feed } from "../pult/common";
import { asLines, timeline, unique, type Context } from "./profile";
import type { Tools } from "./MeetingProfile";

export function Results({
  ctx,
  tools,
  side,
  pending,
  page,
  tasks,
}: {
  ctx: Context;
  tools: Tools;
  side: ReactNode;
  pending: number;
  page: string;
  tasks: ReactNode;
}) {
  const { g, p, select, list, open } = ctx,
    s = g.session,
    c = g.campaign,
    d = p.doc,
    doc = g.doc;
  const overview = page === "Обзор",
    summary = overview || page === "Сводка";
  const [edit, set] = useState(""),
    [text, change] = useState("");
  const events = timeline(g),
    marked = events.filter((x) => doc.stars.includes(x.key));
  const next = list.find((x) => x.status === "planned" && (x.date > s.date || (x.date === s.date && x.id > s.id)));
  const pub = p.pub;
  const args = { sessionId: s.id, campaignId: c.id, settingId: c.setting_id };
  const editable = { ...g, correction: true };
  const continuation = (
    <section>
      <div className="mf-line">
        <h3>Следующая встреча</h3>
        {next ? (
          <Link to={"/sessions/" + next.id}>{next.title || next.date} →</Link>
        ) : (
          <button onClick={() => open("Новая встреча")}>Запланировать</button>
        )}
      </div>
      <p>{doc.next || "С чего начать следующую игру?"}</p>
      <small>Предложений к плану · {doc.carry.length + (d.proposals?.length ?? 0)}</small>
      {page !== "Дальше" && <button onClick={() => select("Дальше")}>Подготовить продолжение</button>}
    </section>
  );
  function editor(name: string, value: string, save: (v: string) => Promise<boolean>, extra?: ReactNode) {
    return (
      <section>
        <div className="mf-line">
          <h3>{name}</h3>
          {edit !== name && (
            <button
              disabled={!!edit}
              onClick={() => {
                set(name);
                change(value);
              }}
            >
              Править
            </button>
          )}
        </div>
        {edit === name ? (
          <>
            <textarea aria-label={name} rows={7} value={text} onChange={(e) => change(e.target.value)} />
            {extra}
            <div className="row">
              <button onClick={() => set("")}>Отмена</button>
              <button
                className="primary"
                disabled={p.busy || g.busy}
                onClick={async () => {
                  if (await save(text)) set("");
                }}
              >
                Сохранить
              </button>
            </div>
          </>
        ) : (
          <p>{value || "Пока пусто"}</p>
        )}
      </section>
    );
  }
  return (
    <div className="mf-grid">
      <div className="mf-col">
        {!overview && (
          <div className="row">
            {["Сводка", "Ход игры", "Изменения", "Дальше"].map((x) => (
              <button key={x} aria-pressed={x === page} onClick={() => select(x)}>
                {x}
                {x === "Изменения" && !!pending ? " · " + pending : ""}
              </button>
            ))}
          </div>
        )}
        {summary && (
          <>
            <section>
              <div className="mf-line">
                <h3>{s.status === "held" ? "Итоги встречи" : "По ходу игры"}</h3>
                <button onClick={() => select("Ход игры")}>Журнал · {events.length}</button>
              </div>
              <p>
                Сцен и эпизодов · {g.stage.journal.length + doc.cards.filter(c=>c.kind==="Эпизод").length}　Раскрыто тайн · {tools.report?.revealed.length ?? 0}
              </p>
              <div className="row">
                <button onClick={() => select("План")}>План и факт</button>
                <button onClick={() => select("Изменения")}>К разбору · {pending}</button>
              </div>
            </section>
            {editor(
              "Пересказ Мастера",
              doc.recap,
              (v) =>
                g.update((a) => {
                  a.recap = v;
                }),
              <button
                onClick={() =>
                  change(
                    unique([
                      ...asLines(text),
                      ...(marked.length ? marked : events.filter((x) => x.kind === "Сцена")).map((x) => x.text),
                    ]).join("\n"),
                  )
                }
              >
                Дополнить из {marked.length ? "важного" : "сыгранных сцен"}
              </button>,
            )}
            {s.main_events && (
              <section>
                <h3>Прежний пересказ</h3>
                <p>{s.main_events}</p>
              </section>
            )}
            {editor("Где остановились", d.stop || "", (stop) => p.save({ stop }))}
            {overview ? (
              <>
                <section>
                  <h3>Замысел встречи</h3>
                  <p>{s.idea_notes}</p>
                  <button onClick={() => open("Паспорт")}>Паспорт</button>
                </section>
                {continuation}
                <button onClick={() => select("Сводка")}>Пересказ для игроков →</button>
              </>
            ) : (
              <>
                {editor("Пересказ для игроков", d.publicDraft ?? pub?.recap ?? "", (publicDraft) =>
                  p.save({ publicDraft }),
                )}
                {pub && (
                  <section>
                    <h3>Видно игрокам</h3>
                    <p>{pub.recap || "Пересказ не опубликован"}</p>
                    {pub.materials.map((m) => (
                      <details key={m.id}>
                        <summary>{m.name}</summary>
                        <p>{m.text}</p>
                      </details>
                    ))}
                    <div className="row">
                      {!!d.publicDraft?.trim() && pub.recap !== d.publicDraft && (
                        <button
                          className="primary"
                          disabled={!!edit || p.busy}
                          onClick={() => p.publish(d.publicDraft!, pub.materials)}
                        >
                          Опубликовать пересказ
                        </button>
                      )}
                      {pub.recap && (
                        <button disabled={p.busy} onClick={() => p.publish("", pub.materials)}>
                          Снять с публикации
                        </button>
                      )}
                      <button onClick={() => select("Материалы")}>К материалам</button>
                    </div>
                  </section>
                )}
              </>
            )}
          </>
        )}
        {page === "Ход игры" && (
          <>
            <section>
              <h3>Лента встречи</h3>
              <Feed g={editable} all />
            </section>
            <section>
              <h3>Записи Мастера</h3>
              <SessionMentionsButton
                planUrl={"/cross-links/plan-all?ownerKind=session&ownerId=" + s.id}
                applyUrl={"/cross-links/apply-all?ownerKind=session&ownerId=" + s.id}
              />
              <SessionNotesChat sessionId={s.id} settingId={c.setting_id} draftCampaignId={c.id} />
            </section>
            <SessionBattles sessionId={s.id} isPlayer={false} />
          </>
        )}
        {page === "Изменения" && (
          <>
            <section>
              <h3>Из Пульта</h3>
              <Changes g={editable} />
            </section>
            <SessionRecordsReview {...args} />
            <SessionOutcomesCard session={s} />
            <SessionChronicleEvents session={s} campaignId={c.id} settingId={c.setting_id} />
            <section>
              <h3>Раскрылось в этот вечер</h3>
              {tools.report?.revealed.map((x, i) => (
                <p key={i}>{x.title}</p>
              ))}
            </section>
            {tools.secrets}
          </>
        )}
        {page === "Дальше" && (
          <>
            {continuation}
            {editor("С чего начать", doc.next, (v) =>
              g.update((a) => {
                a.next = v;
              }),
            )}
            <section>
              <h3>Предложить в следующий план</h3>
              <p>Мастер выбирает, что принять, в обзоре следующей встречи.</p>
              {(g.state.original ?? g.stage.planned).map((x) => (
                <label key={x.id}>
                  <input
                    type="checkbox"
                    checked={doc.carry.includes(x.id)}
                    onChange={() =>
                      g.update((a) => {
                        a.carry = a.carry.includes(x.id) ? a.carry.filter((id) => id !== x.id) : [...a.carry, x.id];
                      })
                    }
                  />{" "}
                  {x.name}
                </label>
              ))}
            </section>
            {editor(
              "Свободные эпизоды · по строке",
              d.proposals?.join("\n") || "",
              (v) => p.save({ proposals: unique(asLines(v)) }),
              <button
                onClick={() =>
                  change(
                    unique([
                      ...asLines(text),
                      ...g.doc.cards
                        .filter(
                          (c) =>
                            c.kind === "Сцена" && !g.doc.cards.some((r) => r.kind === "Эпизод" && r.source === c.id),
                        )
                        .map((c) => c.name),
                    ]).join("\n"),
                  )
                }
              >
                Добавить несыгранные
              </button>,
            )}
            {tasks}
          </>
        )}
      </div>
      <aside className="mf-col">
        {!overview && page !== "Дальше" && continuation}
        {side}
      </aside>
    </div>
  );
}
