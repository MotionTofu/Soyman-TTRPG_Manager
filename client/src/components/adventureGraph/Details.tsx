import { useState } from "react";
import { Link } from "react-router-dom";
import { write } from "../../data/hooks";
import { Modal } from "../Modal";
import { stripMentions } from "../../mentions";
import {
  audit,
  kind,
  labels,
  peer,
  profile,
  status,
  symmetric,
  toggle,
  type Index,
  type RecordNode,
  type Relation,
} from "./model";
import type { Draft } from "./Editor";

type Props = {
  g: Index;
  node: RecordNode;
  pair: Relation[];
  tab: number;
  setTab: (i: number) => void;
  pick: (k: string) => void;
  focus: (k: string) => void;
  edit: (d: Draft) => void;
  done: () => void;
  openPath: () => void;
  known?: Set<string>;
  occurrence?: string;
  showAudit: boolean;
  closeAudit: () => void;
  pin: () => void;
  pinned: boolean;
  canPin: boolean;
};
export function Details({
  g,
  node: n,
  pair,
  tab,
  setTab,
  pick,
  focus,
  edit,
  done,
  openPath,
  known,
  occurrence,
  showAudit,
  closeAudit,
  pin,
  pinned,
  canPin,
}: Props) {
  const [pending, change] = useState<number>(),
    [error, fail] = useState(""),
    [busy, setBusy] = useState(false);
  const key = n.key,
    t = kind(key),
    c = g.data.campaign;
  const rels = g.at(key).filter((e) => !known || known.has(peer(e, key)));
  const row = (k: string, hint?: string) => {
    const x = g.map.get(k);
    return x ? (
      <button key={k} className="wg-item" onClick={() => pick(k)}>
        <strong>{x.name}</strong>
        <small>{hint || status(x) || labels[kind(k)]}</small>
      </button>
    ) : null;
  };
  const link = (x: RecordNode) => {
    const href = profile(x, g.data);
    return href ? <Link to={href}>Открыть источник</Link> : null;
  };
  const history = g.sessions.flatMap((z) => {
    const hits = g.at(z.key).filter((e) => {
      const x = peer(e, z.key);
      return x === key || g.parentKeys(x).includes(key) || (t === "line" && g.lines(x).includes(key));
    });
    return hits.length ? [{ z, hits }] : [];
  });
  async function mark() {
    if (pending == null || !c || busy) return;
    setBusy(true);
    fail("");
    const [resource, flag] =
      t === "c" ? ["clues", "found"] : t === "m" ? ["milestones", "achieved"] : ["secrets", "revealed"];
    try {
      await write.put("/story/" + resource + "/" + n.id + "/state", {
        campaign_id: c,
        [flag]: !!pending,
        session_id: pending > 0 ? pending : null,
      });
      change(undefined);
      done();
    } catch (err) {
      fail(String(err));
    } finally {
      setBusy(false);
    }
  }
  if (showAudit) {
    const problems = audit(g);
    return (
      <>
        <h3>Проверка структуры</h3>
        <small>Наблюдения для Мастера</small>
        {problems.length
          ? problems.map((p) => (
              <button
                key={p.key + p.text}
                className="wg-item"
                onClick={() => {
                  closeAudit();
                  pick(p.key);
                }}
              >
                <strong>{g.map.get(p.key)?.name}</strong>
                <small>{p.text}</small>
              </button>
            ))
          : "Замечаний нет"}
        <button className="d-btn" onClick={closeAudit}>
          К карточке
        </button>
      </>
    );
  }
  if (pair.length)
    return (
      <>
        {pair.map((e) => (
          <div key={e.id} className="wg-record stack">
            {row(e.a)}
            <strong>
              {symmetric(e.kind) ? "↔" : "↓"} {e.kind}
            </strong>
            {row(e.b)}
            {e.note && <p>{stripMentions(e.note)}</p>}
            {e.revision && (
              <small>
                {e.inherited
                  ? "Из исходного приключения"
                  : e.overridden
                    ? "Замена в кампании"
                    : c
                      ? "Только в кампании"
                      : "Исходное приключение"}
              </small>
            )}
            {e.revision ||
            (["Источник", "Указывает на", "Проход", "Материал", "Связано"].includes(e.kind) &&
              !(kind(e.a) === "line" && !c)) ? (
              <button className="d-btn" onClick={() => edit({ a: e.a, b: e.b, edge: e })}>
                Управление связью
              </button>
            ) : (
              link(g.map.get(e.a)!)
            )}
          </div>
        ))}
        <button className="d-btn" onClick={() => pick(key)}>
          К карточке
        </button>
      </>
    );
  if (known && !known.has(key)) return <>Выберите объект из известных партии.</>;
  const clues = rels.filter((e) => e.kind === "Указывает на" && e.b === key);
  const occ = occurrence && g.map.get("session:" + occurrence);
  const visible = known ? rels.filter((e) => ["Источник", "Указывает на"].includes(e.kind)) : rels;
  return (
    <>
      <div className="wg-sub">
        {labels[t]} {status(n) && " · " + status(n)} {n.own && " · Версия кампании"}
      </div>
      <h3>{n.name}</h3>
      {occ && (
        <small>
          {occ.name} · {occ.date}
        </small>
      )}
      {!known && (
        <div className="d-seg">
          {["Карточка", "Связи " + rels.length, "История"].map((x, i) => (
            <button key={x} aria-pressed={tab === i} onClick={() => setTab(i)}>
              {x}
            </button>
          ))}
        </div>
      )}
      {(tab === 0 || known) && (
        <>
          {n.text && (!known || ["c", "t"].includes(t)) && <p>{stripMentions(n.text)}</p>}
          {!known && c && ["c", "m", "t"].includes(t) && (
            <label>
              Отметка в кампании
              <select className="d-select" value={n.marked ?? 0} onChange={(e) => change(Number(e.target.value))}>
                <option value="0">{t === "c" ? "Не найдена" : t === "t" ? "Не раскрыта" : "Не достигнута"}</option>
                <option value="-1" disabled={!!n.marked && n.marked > 0}>
                  Без сессии
                </option>
                {g.sessions
                  .filter((z) => z.status === "Сыграна" || z.id === n.marked)
                  .map((z) => (
                    <option key={z.id} value={z.id}>
                      {z.name} · {z.date}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {clues.length > 0 && (
            <div>
              <div className="wg-sub">
                Найдено улик · {clues.filter((e) => g.map.get(e.a)?.marked).length} из {clues.length}
              </div>
              {clues.map((e) => row(e.a))}
            </div>
          )}
          <div>
            {visible
              .filter(
                (e) =>
                  !clues.includes(e) &&
                  ([
                    "Источник",
                    "Указывает на",
                    "Открывает",
                    "Требует",
                    "Исключает",
                    "Приводит к",
                    "Материал",
                    "Вовлечён",
                  ].includes(e.kind) ||
                    t === "session"),
              )
              .slice(0, 12)
              .map((e) => (
                <div key={e.id}>{row(peer(e, key), e.kind)}</div>
              ))}
          </div>
          {!known && history.length > 0 && (
            <button className="d-btn" onClick={() => setTab(2)}>
              Встречи · {history.length}
            </button>
          )}
        </>
      )}
      {!known && tab === 1 && (
        <>
          {rels.map((e) => (
            <button className="wg-item" key={e.id} onClick={() => pick("edge|" + e.id)}>
              <strong>{g.map.get(peer(e, key))?.name}</strong>
              <small>
                {symmetric(e.kind) ? "↔" : e.a === key ? "→" : "←"} {e.kind}
              </small>
            </button>
          ))}
          <button className="d-btn" onClick={() => edit({ a: key })}>
            ＋ Связь
          </button>
        </>
      )}
      {!known && tab === 2 && (
        <>
          {history.length ? (
            history.map(({ z, hits }) => (
              <div key={z.key} className="wg-record">
                {row(z.key, z.date)}
                {hits.map((e) => (
                  <p key={e.id}>
                    {e.kind} · {e.note || g.map.get(peer(e, z.key))?.name}
                  </p>
                ))}
              </div>
            ))
          ) : (
            <p>Нет привязки к встречам</p>
          )}
          {g.data.lines?.entries
            .find((l) => t === "line" && l.id === n.id)
            ?.log?.filter((l) => !l.session)
            .map((l, i) => (
              <p key={i}>Без сессии · {l.text}</p>
            ))}
        </>
      )}
      {!known && (
        <>
          <div className="wg-row">
            <button className="d-btn d-btn--sm" onClick={() => focus(key)}>
              В центр
            </button>
            <button className="d-btn d-btn--sm" onClick={openPath}>
              Путь
            </button>
            {canPin && (
              <button className="d-btn d-btn--sm" onClick={pin}>
                {pinned ? "Открепить" : "Закрепить"}
              </button>
            )}
          </div>
          {link(n)}
        </>
      )}
      {pending != null && (
        <Modal
          className="wg-modal"
          ariaLabel="Отметка в кампании"
          onClose={() => {
            if (!busy) change(undefined);
          }}
        >
          <h2>{n.name}</h2>
          <p>
            {!pending
              ? "Снять отметку?"
              : t === "t"
                ? "Раскрыть тайну? Её название и текст станут доступны игрокам кампании."
                : t === "c"
                  ? "Отметить улику найденной?"
                  : "Отметить веху достигнутой?"}
          </p>
          {error && <p className="error-banner">{error}</p>}
          <div className="wg-row">
            <button className="d-btn" disabled={busy} onClick={() => change(undefined)}>
              Отмена
            </button>
            <button className="d-btn d-btn--primary" disabled={busy} onClick={mark}>
              {t === "t" && pending ? "Раскрыть игрокам" : "Подтвердить"}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
export function RouteDetails({
  g,
  path,
  choose,
  idx,
  found,
  forward,
  exit,
}: {
  g: Index;
  path: string[];
  choose: (i: number) => void;
  idx: number;
  found: string[][];
  forward: boolean;
  exit: () => void;
}) {
  const [flags, flag] = useState<string[]>([]);
  const conditions = g.edges.filter(
    (e) =>
      (path.includes(e.a) && e.kind === "Требует") ||
      (e.kind === "Исключает" && (path.includes(e.a) || path.includes(e.b))),
  );
  const target = (e: Relation) => (path.includes(e.a) ? e.b : e.a);
  const yes = (k: string) => !!g.map.get(k)?.marked || path.includes(k) || flags.includes(k);
  return (
    <>
      <h3>{forward ? "Возможный маршрут" : "Любые связи"}</h3>
      {found.length ? (
        <select className="d-select" value={idx} onChange={(e) => choose(Number(e.target.value))}>
          {found.map((p, i) => (
            <option key={i} value={i}>
              Путь {i + 1} · {p.length - 1} шаг.
            </option>
          ))}
        </select>
      ) : (
        <p>Не удалось найти путь.</p>
      )}
      {path.map((k, i) => (
        <div key={k}>
          {i > 0 && (
            <small>
              ↓ {g.at(k).find((e) => peer(e, k) === path[i - 1] && (!forward || e.a === path[i - 1]))?.kind}
            </small>
          )}
          <div>{g.map.get(k)?.name}</div>
        </div>
      ))}
      {forward && conditions.length > 0 && (
        <>
          <small>Пробные отметки не меняют историю.</small>
          {conditions.map((e) => {
            const k = target(e);
            return (
              <label key={e.id}>
                <input
                  type="checkbox"
                  checked={yes(k)}
                  disabled={!!g.map.get(k)?.marked || path.includes(k)}
                  onChange={() => flag(toggle(flags, k))}
                />{" "}
                {e.kind} · {g.map.get(k)?.name}
              </label>
            );
          })}
          <strong>
            {conditions.some((e) => e.kind === "Исключает" && yes(target(e)))
              ? "Противоречие"
              : conditions.some((e) => e.kind === "Требует" && !yes(target(e)))
                ? "Остались условия"
                : "Условия соблюдены"}
          </strong>
        </>
      )}
      <button className="d-btn" onClick={exit}>
        К графу
      </button>
    </>
  );
}
