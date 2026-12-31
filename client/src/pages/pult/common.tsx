import {rows as meetingRows,type Row, useCarry, previous,type Envelope} from "../session/profile";
import { useState, type ReactNode, type ComponentProps } from "react";
import { Link } from "react-router-dom";
import { Modal } from "../../components/Modal";
import { covers } from "../../components/canvasStudio/covers";
import { useAuthenticatedFileUrl } from "../../utils/fileUrl";
import { useResource } from "../../data/hooks";
import type { SceneSearchRow, SessionDetail, SessionSummary } from "../../types";
import { sessionPaths } from "../../data/sessions";
import { sceneRef, stamp, localCard, type Game } from "./game";

export function B({ primary, on, ...props }: ComponentProps<"button"> & { primary?: boolean; on?: boolean }) {
  return (
    <button
      type="button"
      className={"d-btn d-btn--sm" + (primary ? " d-btn--primary" : "") + (on ? " is-on" : "")}
      {...props}
    />
  );
}
export function Box({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="pcase">
      <header>
        <b>{title}</b>
        {action}
      </header>
      <div className="pbody">{children}</div>
    </section>
  );
}
export function Dialog({
  title,
  close,
  children,
  wide = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <Modal ariaLabel={title} onClose={close} wide={wide} className="p-dialog">
      <div className="pwork pbody">
        <h2>{title}</h2>
        {children}
      </div>
    </Modal>
  );
}
export function Banner({ g, prep = false }: { g: Game; prep?: boolean }) {
  const c = g.campaign,
    s = g.session,
    src = useAuthenticatedFileUrl(c.background_image_url || c.thumbnail_image_url);
  return (
    <div className={"pbanner" + (prep ? " pbig" : "")}>
      <img alt="" src={src || covers[c.id % 5]} />
      <div>
        <small>
          {prep
            ? "Встреча " + (s.session_number ? "№" + s.session_number : s.date)
            : g.preview
              ? "Предпросмотр"
              : g.local
                ? "Импровизация"
                : g.shown?.arc_name || c.name}
        </small>
        <h1>{prep ? c.name : g.shown?.name || "Свободная игра"}</h1>
        {prep && <strong>{s.title || c.setting_name}</strong>}
      </div>
    </div>
  );
}
export function Plan({ g, edit = false }: { g: Game; edit?: boolean }) {
  const [query, search] = useState("");
  const results = useResource<SceneSearchRow[]>(
    edit && query.trim().length > 1 ? g.base + "/scene-search?q=" + encodeURIComponent(query.trim()) : null,
  );
  const list = g.stage.planned;
  const rows = list.filter((x) => !g.doc.reserve.includes(x.id));
  const mixed = meetingRows(g);
  const reserve = mixed.filter(x=>x.reserve);
  function entry(x: Row, i:number) {
    const scene=list.find(s=>s.id===x.scene);
    if(scene)return row(scene,i);
    const card=g.doc.cards.find(c=>c.id===x.id);
    return <div className="pline" key={x.id}><div>
      <small>{x.kind} {x.mode}</small><b>{x.name}</b>
      {x.note&&<p>{x.note}</p>}
      {x.children.map(id=><small key={id}>↳ {mixed.find(r=>r.id===id)?.name}</small>)}
    </div>{g.live&&card&&x.kind==='Свободный эпизод'&&<B onClick={()=>g.improv(card,true)}>Перейти</B>}</div>
  }
  function row(x: (typeof list)[number], i: number) {
    const active = g.shown?.id === x.id,
      inReserve = g.doc.reserve.includes(x.id), index=rows.indexOf(x);
    return (
      <div key={x.id} className="pline">
        <button
          className="ppick"
          aria-pressed={active}
          onClick={() => {
            g.peek(x);
            g.view("Ведение");
            g.open("");
          }}
        >
          <span>{g.stage.journal.some((z) => z.scene_id === x.id) ? "✓" : String(i + 1).padStart(2, "0")}</span>
          <div>
            <b>{x.name}</b>
            <small>{x.arc_name}</small>
          </div>
        </button>
        {edit && (
          <>
            <B
              onClick={() =>
                g.update((d) => {
                  d.reserve = inReserve ? d.reserve.filter((n) => n !== x.id) : [...d.reserve, x.id];
                })
              }
            >
              {inReserve ? "В план" : "В запас"}
            </B>
            {!inReserve &&
              [-1, 1].map((delta) => (
                <B
                  key={delta}
                  disabled={!rows[index + delta]}
                  onClick={() =>
                    g.update((d) => {
                      const ids = rows.map((r) => r.id);
                      ids.splice(index + delta, 0, ...ids.splice(index, 1));
                      d.marks.order = ids.join(",");
                    })
                  }
                >
                  {delta === 1 ? "↓" : "↑"}
                </B>
              ))}
            <B aria-label={"Исключить из плана " + x.name} onClick={() => g.plan(x, false)}>
              ×
            </B>
          </>
        )}
      </div>
    );
  }
  return (
    <>
      {mixed.filter(x=>!x.reserve).map(entry)}
      {!mixed.length && <p className="muted">Можно начать без сценария или добавить сцену из приключения.</p>}
      {reserve.length > 0 && (
        <details open={edit}>
          <summary>В запасе · {reserve.length}</summary>
          {reserve.map(entry)}
        </details>
      )}
      {edit ? (
        <>
          <input placeholder="Найти сцену приключения…" value={query} onChange={(e) => search(e.target.value)} />
          {results.data
            ?.filter((x) => !list.some((y) => y.id === x.id))
            .map((x) => (
              <B key={x.id} onClick={() => g.plan(sceneRef(x.id, x.name), true)}>
                ＋ {x.name}
              </B>
            ))}
          {results.error && <p>{results.error}</p>}
        </>
      ) : (
        !g.held && (
          <div className="prow">
            <B onClick={() => g.open("Изменить план")}>Изменить план</B>
            <B onClick={() => g.view("Холст")}>На холст</B>
          </div>
        )
      )}
      {g.stage.journal.length > 0 && (
        <details>
          <summary>Посещения · {g.stage.journal.length}</summary>
          {g.stage.journal.map((x) => (
            <p key={x.id}>{x.name}</p>
          ))}
        </details>
      )}
    </>
  );
}
export function Previous({ g }: { g: Game }) {
  const sessions = useResource<SessionSummary[]>(sessionPaths.campaignSessions(g.campaign.id));
  const source=useResource<Envelope>(g.base+"/profile").data?.document.source;
  const prior=previous(g.session,sessions.data??[],source);
  const stop=useResource<Envelope>(prior?"/sessions/"+prior.id+"/profile":null).data?.document.stop;
  const data = useResource<SessionDetail & { main_events?: string }>(prior ? "/sessions/" + prior.id : null).data;
  const state = useResource<{
    document: { next?: string; recap?: string; carry?: number[]; conflict?: Game["doc"]["conflict"] };
    original: { id: number; name: string }[] | null;
  }>(prior ? "/sessions/" + prior.id + "/pult" : null).data;
  const unplayed = useCarry(prior?.id, state).filter(row=>!g.stage.planned.some(r=>r.id===row.id));
  return (
    <div className="pbody">
      <div className="pline">
        <h3>{prior ? "На чём остановились" : "Первая встреча"}</h3>
        {prior && <Link to={"/sessions/" + prior.id}>Встреча {prior.date} ↗</Link>}
      </div>
      <p>
        {state?.document.next || stop ||
          state?.document.recap ||
          data?.main_events ||
          prior?.notes_text?.slice(-470) ||
          prior?.title ||
          g.session.idea_notes ||
          "Выберите первую сцену или начните со свободной игры."}
      </p>
      {unplayed.map((row) => (
        <B key={row.id} onClick={() => g.plan(sceneRef(row.id, row.name), true)}>
          Добавить из прошлой встречи · {row.name}
        </B>
      ))}
      {state?.document.conflict
        ?.filter((a) => a.carry && !g.doc.conflict.some((x) => x.name === a.name))
        .map((a, i) => (
          <B key={i} onClick={() => g.update((d) => d.conflict.push({ ...a, carry: false, active: false }))}>
            Продолжить вызов · {a.name}
          </B>
        ))}
    </div>
  );
}
export function Tasks({ g }: { g: Game }) {
  return (
    <>
      {g.doc.cards
        .filter((x) => x.kind === "Задача")
        .map((x) => (
          <label key={x.id}>
            <input
              type="checkbox"
              checked={x.done}
              onChange={() =>
                g.update((d) => {
                  d.cards.find((c) => c.id === x.id)!.done = !x.done;
                })
              }
            />{" "}
            {x.name}
          </label>
        ))}
    </>
  );
}
export function Feed({ g, all = false }: { g: Game; all?: boolean }) {
  const [filter, pick] = useState("Все");
  const events = [
    ...g.state.events.map((e) => ({ ...e, key: "e" + e.id })),
    ...(g.test
      ? []
      : g.notes.map((n) => ({ key: "n" + n.id, kind: "Заметка", text: n.text, created_at: stamp(n.created_at) }))),
    ...(g.test
      ? []
      : g.stage.journal.map((j) => ({
          key: "j" + j.id,
          kind: "Сцена",
          text: j.name,
          created_at: stamp(j.launched_at),
        }))),
  ].sort((a, b) => b.created_at - a.created_at);
  const rows = events.filter(
    (x) => filter === "Все" || (filter === "Важное" ? g.doc.stars.includes(x.key) : x.kind === filter),
  );
  return (
    <>
      <select aria-label="Фильтр ленты" value={filter} onChange={(e) => pick(e.target.value)}>
        {Array.from(new Set(["Все", "Важное", ...events.map((x) => x.kind)])).map((t) => (
          <option key={t}>{t}</option>
        ))}
      </select>
      {!rows.length && <p className="muted">Здесь появятся записи встречи.</p>}
      {rows.map((x) => (
        <div key={x.key} className="pline">
          <div>
            <small>
              {new Date(x.created_at).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })} · {x.kind}
            </small>
            <p>{x.text}</p>
          </div>
          {(!g.held || g.correction) && (
            <div className="prow">
              <B
                aria-label="Важное"
                on={g.doc.stars.includes(x.key)}
                onClick={() =>
                  g.update((d) => {
                    d.stars = d.stars.includes(x.key) ? d.stars.filter((k) => k !== x.key) : [...d.stars, x.key];
                  })
                }
              >
                {g.doc.stars.includes(x.key) ? "★" : "☆"}
              </B>
              {all && (
                <B
                  onClick={() =>
                    g
                      .update((d) => d.cards.push(localCard(x.text, "Мир")))
                      .then((ok) => {
                        if (ok) g.msg("В изменениях");
                      })
                  }
                >
                  К разбору
                </B>
              )}
            </div>
          )}
        </div>
      ))}
    </>
  );
}
export function Changes({ g }: { g: Game }) {
  const pending = g.doc.cards.filter((c) => ["Мир", "Сюжет", "Партия", "Последствие"].includes(c.kind));
  return (
    <>
      {!pending.length && <p>Нет новых изменений для разбора.</p>}
      {pending.map((x) => (
        <div className="pline" key={x.id}>
          <div>
            <small>{x.kind}</small>
            <p>
              {x.name} {x.text}
            </p>
          </div>
          {x.done ? (
            <b>В черновиках</b>
          ) : (
            !g.test &&
            (!g.held || g.correction) && (
              <B disabled={g.busy} onClick={() => g.transfer(x.id)}>
                В черновики кампании
              </B>
            )
          )}
        </div>
      ))}
    </>
  );
}
