import { Link } from "react-router-dom";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { linkPeer, type LinkRow } from "@shared/relations";
import { NavIcon } from "../NavIcons";
import { MentionText } from "../mentions/MentionText";
import { RELATION_TONE_LABELS, RELATION_TONE_COLORS } from "../../relations";
import { origins, typeName, visibility } from "../relationModel";
import {
  bundle,
  canStart,
  mention,
  neighbours,
  source,
  change,
  type World,
  type View,
  type Node,
  type Edge,
} from "./model";
import { Picture } from "./WorldCanvas";
import type { XY } from "./layout";

type Props = {
  world: World;
  index: Map<string, Node>;
  mode: View;
  nodes: Node[];
  edge?: Edge;
  selected: string[];
  center: string;
  groupedView: boolean;
  multi: boolean;
  connect: (a: string, b?: string, row?: LinkRow, details?: boolean) => void;
  focus: (k: string) => void;
  pick: (k: string, shift?: boolean) => void;
  selectEdge: (edge: Edge) => void;
  rows: LinkRow[];
  route: number;
  routes: string[][];
  setRoute: (n: number) => void;
  dismiss: () => void;
  path: (a: string, b?: string) => void;
  hide: (keys: string[]) => void;
  isolate: (keys: string[]) => void;
  pin: (k: string) => void;
  pins: Record<string, XY>;
};
export function Details(p: Props) {
  const { world, index, mode, nodes, edge, selected, center, pick, focus, connect, rows, routes, route } = p;
  const dock = useRef<HTMLElement>(null);
  const object = selected[0];
  useLayoutEffect(() => {
    const panel = dock.current;
    if (!panel || (!edge?.key && !object) || p.multi) return;
    const content = panel.querySelector(".wg-content");
    if (content) content.scrollTop = 0;
    const container = panel.closest(".wg");
    if (container && container.clientWidth <= 735) {
      const offset = panel.getBoundingClientRect().top - container.getBoundingClientRect().top;
      container.scrollTop += offset - Math.round(container.clientHeight * 0.28);
    }
  }, [object, edge?.key, p.multi]);
  const name = (key: string) => index.get(key)?.name ?? "Без названия";
  const item = (n: Node, click: () => void, trail?: ReactNode) => (
    <button key={n.key} className="wg-item" onClick={click}>
      <Picture node={n} />
      <strong>{n.name}</strong>
      {trail}
      <NavIcon name="chevron" />
    </button>
  );
  const panel = (title: string, body: ReactNode) => (
    <aside ref={dock} className="wg-dock" aria-label="Подробности">
      <div className="wg-cap">
        <span>{title}</span>
        <button aria-label="Закрыть панель" onClick={p.dismiss}>
          <NavIcon name="close" />
        </button>
      </div>
      <div className="wg-content">{body}</div>
    </aside>
  );
  const profile = (k: string, text = "Открыть профиль") =>
    source(k, world) ? (
      <Link className="d-btn d-btn--sm" to={source(k, world)}>
        {text}
      </Link>
    ) : null;
  const links = bundle(rows);
  function record(r: LinkRow) {
    const canEdit = !mention(r) && (canStart(world, r.from) || canStart(world, r.to));
    return (
      <div key={r.key} className="wg-record">
        <div className="wg-row">
          {r.tone && (
            <span
              className="rl-tone"
              style={{ background: RELATION_TONE_COLORS[r.tone] }}
              title={RELATION_TONE_LABELS[r.tone]}
            >
              {{ positive: "+", negative: "−", mixed: "±", neutral: "·" }[r.tone]}
            </span>
          )}
          <strong>{r.label || "Без названия"}</strong>
          {!mention(r) && (
            <small className={r.base ? "rl-stamp" : ""}>{r.ended ? "Завершено" : origins[r.origin]}</small>
          )}
          {canEdit && !r.ended && (
            <button
              className="d-btn d-btn--ghost d-btn--sm"
              title="Изменить связь"
              aria-label={"Изменить · " + r.label}
              onClick={() => connect(r.from, r.to, r)}
            >
              <NavIcon name="edit" />
            </button>
          )}
        </div>
        {r.description && (
          <p>
            <MentionText text={r.description} />
          </p>
        )}
        {!mention(r) && <small>{visibility[r.visibility] ?? "Прежняя видимость"}</small>}
        {r.base && (
          <details open={mode === "Изменения"}>
            <summary>Сравнить с сеттингом</summary>
            <div className="wg-before">
              <strong>{r.base.label}</strong>
              <p>
                <MentionText text={r.base.description} />
              </p>
            </div>
          </details>
        )}
        {[r.line, r.event].map((k) => (k && index.has(k) ? <div key={k}>{profile(k, name(k))}</div> : null))}
        {!canEdit && <div>{profile(r.from, "Открыть источник")}</div>}
      </div>
    );
  }
  if (p.multi && selected.length) {
    const common = neighbours(links, selected[0]).filter((k) =>
      selected.every((a) => neighbours(links, a).includes(k)),
    );
    return panel(
      "Выделено · " + selected.length,
      <>
        <p>Выберите на холсте ещё один объект.</p>
        <div>{selected.map((k) => item(index.get(k)!, () => pick(k), "−"))}</div>
        <h3>Общие соседи</h3>
        <div>
          {common.map((k) => item(index.get(k)!, () => focus(k)))}
          {!common.length && "Совпадений нет"}
        </div>
        <button className="d-btn" onClick={() => p.isolate([...selected, ...common])}>
          Оставить с общими соседями
        </button>
        <button className="d-btn" onClick={() => p.hide(selected)}>
          Скрыть с холста
        </button>
      </>,
    );
  }
  if (edge && edge.from.startsWith("group:")) {
    const pairs = bundle(edge.rows);
    return panel(
      "Между группами · " + edge.rows.length,
      <div>
        {pairs.map((e) => (
          <button key={e.key} className="wg-item" onClick={() => p.selectEdge(e)}>
            {name(e.from)} — {name(e.to)} · {e.rows.length}
          </button>
        ))}
      </div>,
    );
  }
  if (edge) {
    const a = edge.to === center ? edge.to : edge.from,
      b = linkPeer(edge, a);
    const twin = (k: string) => (
      <button className="wg-twin" onClick={() => (p.groupedView ? focus(k) : pick(k))}>
        <Picture node={index.get(k)!} />
        {name(k)}
      </button>
    );
    function section(from: string, to: string, mutual = false) {
      const subset = edge!.rows.filter((r) => (mutual ? r.mutual : !r.mutual && r.from === from));
      return subset.length ? (
        <div>
          <div className="wg-sub">
            {name(from)} {mutual ? "↔" : "→"} {name(to)}
          </div>
          {subset.map(record)}
        </div>
      ) : null;
    }
    const available = canStart(world, a) || canStart(world, b);
    return panel(
      "Связи · " + edge.rows.length,
      <>
        <div className="wg-twins">
          {twin(a)}⇄{twin(b)}
        </div>
        {section(a, b)}
        {section(b, a)}
        {section(a, b, true)}
        <div className="wg-row">
          {available && edge.rows.some((r) => !mention(r)) && (
            <button className="d-btn d-btn--sm" onClick={() => connect(a, b, undefined, true)}>
              Все связи пары
            </button>
          )}
          {available && (
            <button className="d-btn d-btn--sm" onClick={() => connect(a, b)}>
              + Связь
            </button>
          )}
          <button className="d-btn d-btn--sm" onClick={() => p.path(a, b)}>
            Путь
          </button>
        </div>
      </>,
    );
  }
  const k = selected[0],
    node = index.get(k);
  if (node) {
    const related = links.filter((e) => e.from === k || e.to === k);
    return panel(
      typeName(node),
      <>
        <div className="wg-row">
          <Picture node={node} />
          <h3>{name(k)}</h3>
        </div>
        {node.blurb && <p>{node.blurb}</p>}
        <div className="wg-row">
          {profile(k)}
          <button className="d-btn d-btn--sm" onClick={() => connect(k)}>
            + Связь
          </button>
          <button className="d-btn d-btn--sm" disabled={mode === "Окружение" && center === k} onClick={() => focus(k)}>
            В центр
          </button>
          <button className="d-btn d-btn--sm" onClick={() => p.path(k)}>
            Путь отсюда
          </button>
          <button className="d-btn d-btn--sm" onClick={() => pick(k, true)}>
            Выделить
          </button>
          {!(mode === "Окружение" && center === k) && (
            <button className="d-btn d-btn--sm" onClick={() => p.hide([k])}>
              Скрыть
            </button>
          )}
          <button
            className="d-btn d-btn--sm"
            disabled={!p.pins[k] && !nodes.some((n) => n.key === k)}
            onClick={() => p.pin(k)}
          >
            {p.pins[k] ? "Открепить" : "Закрепить"}
          </button>
        </div>
        <div>
          <div className="wg-sub">Связанные объекты · {related.length}</div>
          {related.map((e) =>
            item(
              index.get(linkPeer(e, k))!,
              () => p.selectEdge(e),
              <small>{e.rows.length > 1 ? e.rows.length : e.rows[0].label}</small>,
            ),
          )}
        </div>
      </>,
    );
  }
  if (mode === "Путь" && routes.length) {
    return panel(
      "Путь · " + (route + 1) + " из " + routes.length,
      <>
        <div className="wg-row">
          <button className="d-btn d-btn--sm" disabled={!route} onClick={() => p.setRoute(route - 1)}>
            ←
          </button>
          <span>Шагов · {routes[route].length - 1}</span>
          <button
            className="d-btn d-btn--sm"
            disabled={route + 1 >= routes.length}
            onClick={() => p.setRoute(route + 1)}
          >
            →
          </button>
        </div>
        <div>
          {nodes.map((n, i) => {
            const next = nodes[i + 1],
              e = next && links.find((e) => [e.from, e.to].includes(n.key) && [e.from, e.to].includes(next.key));
            const r = e && (e.rows.find((r) => r.from === n.key || r.mutual) ?? e.rows[0]);
            return (
              <div key={n.key}>
                {item(n, () => pick(n.key))}
                {e && r && (
                  <button className="d-btn d-btn--ghost" onClick={() => p.selectEdge(e)}>
                    {r.mutual ? "↕" : r.from === n.key ? "↓" : "↑"} {r.label}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </>,
    );
  }
  if (p.groupedView && nodes.length)
    return panel("Группы мира", <div>{nodes.map((n) => item(n, () => pick(n.key), n.members?.length))}</div>);
  if (mode === "Изменения" && rows.length)
    return panel(
      "Что изменилось",
      <>
        {["changed", "campaign", "ended"].map((kind, i) => {
          const list = rows.filter((r) => change(r) === kind);
          return list.length ? (
            <details key={kind} open={list.length <= 6}>
              <summary>
                {["Изменено", "Добавлено", "Завершено"][i]} · {list.length}
              </summary>
              {list.map((r) => (
                <button className="wg-item" key={r.key} onClick={() => p.selectEdge(bundle([r])[0])}>
                  <span>
                    {name(r.from)} {r.mutual ? "↔" : "→"} {name(r.to)}
                    <br />
                    <small>
                      {r.base && r.base.label + " → "}
                      {r.label}
                    </small>
                  </span>
                </button>
              ))}
            </details>
          ) : null;
        })}
      </>,
    );
  return null;
}
