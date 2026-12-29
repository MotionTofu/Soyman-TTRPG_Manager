import {
  useImperativeHandle,
  type Ref,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import { RelationGlyph } from "../RelationGlyph";
import { NavIcon } from "../NavIcons";
import { typeName } from "../relationModel";
import { mention, type Node, type Edge, type View } from "./model";
import { arrange, routeWire, type XY } from "./layout";

export function Picture({ node, portraits = true }: { node: Node; portraits?: boolean }) {
  const [unavailable, setUnavailable] = useState<string>();
  return (
    <span className="rl-pic">
      {portraits && node.avatar && unavailable !== node.avatar ? (
        <img alt="" loading="lazy" src={node.avatar} onError={() => setUnavailable(node.avatar)} />
      ) : (
        <RelationGlyph type={node.type} name={node.name} />
      )}
    </span>
  );
}
type Props = {
  layout?: typeof arrange;
  caption?: (node: Node) => string;
  muted?: Set<string>;
  headings?: string[];
  camera?: { zoom: number; pan: XY };
  rememberCamera?: (zoom: number, pan: XY) => void;
  nodes: Node[];
  edges: Edge[];
  mode: View;
  center: string;
  selected: string[];
  pair: string;
  open: string[];
  extra: Map<string, number>;
  expand: (k: string) => void;
  pick: (k: string, multi: boolean) => void;
  selectEdge: (edge: Edge) => void;
  connect: (a: string, b?: string) => void;
  labels: boolean;
  grid: boolean;
  portraits: boolean;
  position: Ref<(key: string) => XY | undefined>;
  positions: Record<string, XY>;
  pinned: Set<string>;
  setPosition: (k: string, p: XY) => void;
  list: () => void;
  full: () => void;
  fullscreen: boolean;
  empty: string;
  reset: () => void;
};
export function WorldCanvas(p: Props) {
  const marker = useId().replaceAll(":", ""),
    ref = useRef<HTMLDivElement>(null);
  const [size, measure] = useState({ width: 800, height: 500 }),
    [requested, scale] = useState(p.camera?.zoom),
    [offset, shift] = useState(p.camera?.pan);
  const { rememberCamera } = p;
  const [rubber, dragLine] = useState<{ a: XY; b: XY }>();
  const moving = useRef<{ kind: string; key: string; start: XY; origin: XY; moved: boolean } | null>(null);
  const skip = useRef(false);
  useLayoutEffect(() => {
    const el = ref.current!;
    const observer = new ResizeObserver(([e]) => measure({ width: e.contentRect.width, height: e.contentRect.height }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const { width, height } = size;
  const layout = p.layout ?? arrange;
  const { boxes, w, h } = useMemo(
    () =>
      layout(
        p.nodes.map((n) => n.key),
        p.edges,
        p.mode,
        p.center,
        width,
        height,
        p.positions,
      ),
    [p.nodes, p.edges, p.mode, p.center, width, height, p.positions, layout],
  );
  useImperativeHandle(
    p.position,
    () => (key) => (boxes[key] ? { x: boxes[key].x / w, y: boxes[key].y / h } : undefined),
    [boxes, w, h],
  );
  const fit = Math.min(width / w, height / h) || 1;
  const zoom = requested ?? (p.caption ? Math.max(1, 0.87 / fit) : 1);
  const factor = fit * zoom;
  const anchor = boxes[p.selected[0]] ?? boxes[p.center] ?? boxes[p.nodes[0]?.key];
  const pan =
    offset ??
    (p.caption && anchor
      ? {
          x: Math.max(0, w * factor - width)
            ? Math.min((w * factor - width) / 2, Math.max((width - w * factor) / 2, (w / 2 - anchor.x) * factor))
            : 0,
          y: Math.max(0, h * factor - height)
            ? Math.min((h * factor - height) / 2, Math.max((height - h * factor) / 2, (h / 2 - anchor.y) * factor))
            : 0,
        }
      : { x: 0, y: 0 });
  const { x: panX, y: panY } = pan;
  useLayoutEffect(() => {
    if (requested != null || offset) rememberCamera?.(zoom, { x: panX, y: panY });
  }, [zoom, panX, panY, requested, offset, rememberCamera]);
  const origin = { x: (width - w * factor) / 2 + pan.x, y: (height - h * factor) / 2 + pan.y };
  const pointer = (e: PointerEvent) => {
    const rect = ref.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  function start(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    const el = e.target as Element,
      hit = el.closest<HTMLElement>("[data-node]"),
      key = hit?.dataset.node ?? "";
    const kind = el.closest(".wg-hook") ? "connect" : hit ? "move" : "pan";
    if (el.closest(".wg-plus,.wg-badge,.wg-wire") || (kind === "move" && p.pinned.has(key))) return;
    skip.current = false;
    moving.current = { kind, key, start: pointer(e), origin: key ? boxes[key] : pan, moved: false };
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const drag = moving.current;
    if (!drag) return;
    const pt = pointer(e),
      dx = pt.x - drag.start.x,
      dy = pt.y - drag.start.y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    if (!drag.moved) e.currentTarget.setPointerCapture(e.pointerId);
    drag.moved = true;
    if (drag.kind === "connect") dragLine({ a: drag.start, b: pt });
    else if (drag.kind === "pan") shift({ x: drag.origin.x + dx, y: drag.origin.y + dy });
    else p.setPosition(drag.key, { x: (drag.origin.x + dx / factor) / w, y: (drag.origin.y + dy / factor) / h });
  }
  function end(e: PointerEvent<HTMLDivElement>) {
    const drag = moving.current;
    moving.current = null;
    dragLine(undefined);
    if (!drag?.moved) return;
    skip.current = true;
    setTimeout(() => (skip.current = false), 80);
    if (drag.kind === "connect" && e.type === "pointerup") {
      const dest = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-node]")?.dataset.node;
      if (dest && dest !== drag.key) p.connect(drag.key, dest);
      else if (!dest && p.caption) p.connect(drag.key);
    }
  }
  const { selectEdge } = p;
  const { wires, badges } = useMemo(() => {
    const busy = Object.values(boxes).map((b) => ({ ...b, h: b.h + 16 }));
    const wires = [],
      badges = [];
    for (const [i, edge] of [...p.edges].sort((a, b) => b.rows.length - a.rows.length).entries()) {
      const { from, to, rows, key } = edge;
      if (!boxes[from] || !boxes[to]) continue;
      const group = from.startsWith("group:"),
        hot =
          p.pair === key ||
          ((!p.caption || !p.selected.includes(p.center)) && (p.selected.includes(from) || p.selected.includes(to)));
      const r = rows[0],
        many = rows.length > 1 || group;
      const text = many ? String(rows.length) : r.label;
      const {
        path,
        segment: [[x, y], [u, v]],
      } = routeWire(boxes, w, h, from, to, i);
      const mark = "url(#" + marker + ")";
      wires.push(
        <g
          className={"wg-wire" + (hot ? " hot" : "") + (rows.every((r) => r.ended) ? " ended" : "")}
          key={key}
          onClick={() => selectEdge(edge)}
        >
          <title>{rows.map((r) => r.label).join(" · ")}</title>
          <path d={path} fill="none" stroke="transparent" strokeWidth="14" />
          <path
            d={path}
            fill="none"
            className="wg-line"
            strokeDasharray={
              p.caption
                ? ["В плане", "Требует", "Исключает"].includes(r.label)
                  ? "6 4"
                  : undefined
                : group || r.tone
                  ? undefined
                  : mention(r)
                    ? "2 4"
                    : "6 4"
            }
            markerEnd={group ? undefined : mark}
            markerStart={!group && rows.some((r) => r.mutual || r.from !== from) ? mark : undefined}
          />
        </g>,
      );
      if (!many && (!p.labels || !text || (p.edges.length > 48 && !hot))) continue;
      const bw = many ? 35 : Math.min(145, text.length * 7 + (p.caption ? 28 : 14));
      const free = (x: number, y: number) =>
        x >= bw / 2 &&
        x < w - bw / 2 &&
        !busy.some((b) => Math.abs(x - b.x) < (bw + b.w) / 2 && Math.abs(y - b.y) < (b.h + 26) / 2);
      const pts = [0.5, 0.35, 0.65, 0.25, 0.75].map((t) => ({ x: x + (u - x) * t, y: y + (v - y) * t }));
      const pos = pts.find((t) => free(t.x, t.y)) ?? (many ? pts[0] : undefined);
      if (!pos) continue;
      busy.push({ ...pos, w: bw, h: 27 });
      badges.push(
        <button
          key={key}
          type="button"
          className={
            "wg-badge" +
            (many ? " multiple" : "") +
            (hot ? " active" : "") +
            (rows.every((r) => r.ended) ? " ended" : "") +
            (rows.some((r) => r.base) ? " changed" : "")
          }
          style={{ left: pos.x, top: pos.y, maxWidth: bw }}
          onClick={() => selectEdge(edge)}
          title={rows.map((r) => r.label).join(" · ")}
        >
          {text}
        </button>,
      );
    }
    return { wires, badges };
  }, [boxes, p.edges, p.selected, p.pair, p.labels, p.caption, p.center, selectEdge, marker, w, h]);
  return (
    <div className="wg-paper">
      <div
        className={"wg-board" + (p.grid ? " grid-bg" : "") + (zoom > 1 ? " zoomed" : "")}
        ref={ref}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onPointerLeave={(e) => {
          if (!moving.current?.moved) end(e);
        }}
        onClickCapture={(e) => {
          if (skip.current) e.stopPropagation();
        }}
        onDragStart={(e) => e.preventDefault()}
      >
        {!p.nodes.length ? (
          <div className="wg-empty">
            <p>{p.empty}</p>
            <button className="d-btn" onClick={p.reset}>
              Сбросить фильтры
            </button>
          </div>
        ) : (
          <div
            className={"wg-scene" + (width < 600 && p.mode !== "Путь" ? " compact" : "")}
            style={{
              width: w,
              height: h,
              transform: "translate(" + origin.x + "px," + origin.y + "px) scale(" + factor + ")",
            }}
          >
            {p.headings?.map((t, i) => (
              <div
                className="ag-lane"
                key={i}
                style={{ left: (i * w) / p.headings!.length, width: w / p.headings!.length, height: h }}
              >
                {t}
              </div>
            ))}
            <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
              <defs>
                <marker
                  id={marker}
                  markerWidth="8"
                  markerHeight="8"
                  refX="7"
                  refY="4"
                  orient="auto-start-reverse"
                  markerUnits="userSpaceOnUse"
                >
                  <path d="M0 0L7 4L0 8Z" fill="var(--ink)" />
                </marker>
              </defs>
              {wires}
            </svg>
            {badges}
            {p.nodes.map((n) => {
              const k = n.key,
                b = boxes[k],
                count = p.extra.get(k) ?? 0,
                on = p.open.includes(k);
              return (
                <div className="wg-wrap" key={k} data-node={k} style={{ width: b.w, height: b.h, left: b.x, top: b.y }}>
                  <button
                    type="button"
                    className={
                      "wg-node" +
                      (p.caption ? " ag-node ag-" + n.type : "") +
                      (p.muted?.has(k) ? " ag-muted" : "") +
                      (k === p.center ? " center" : "") +
                      (p.selected.includes(k) ? " selected" : "") +
                      (p.pair.split("|").includes(k) ? " linked" : "")
                    }
                    onClick={(e) => p.pick(k, e.shiftKey)}
                    title={n.name}
                  >
                    {!p.caption && <Picture node={n} portraits={p.portraits} />}
                    <span>
                      {p.caption && <small>{p.caption(n)}</small>}
                      <strong>{n.name}</strong>
                      {!p.caption && <small>{n.members ? "Объектов · " + n.members.length : typeName(n)}</small>}
                    </span>
                  </button>
                  {p.mode === "Окружение" && (count > 0 || on) && (
                    <button
                      className="wg-plus"
                      aria-label={(on ? "Свернуть " : "Раскрыть ") + n.name}
                      onClick={() => p.expand(k)}
                    >
                      {on ? "−" : "+" + count}
                    </button>
                  )}
                  {!n.members && !(p.caption && n.type === "session") && (
                    <button className="wg-hook" title={"Связать · " + n.name} onClick={() => p.connect(k)}>
                      <NavIcon name="plus" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {rubber && (
          <svg className="wg-rubber" width="100%" height="100%">
            <line
              x1={rubber.a.x}
              y1={rubber.a.y}
              x2={rubber.b.x}
              y2={rubber.b.y}
              stroke="var(--ink)"
              strokeWidth="2"
              strokeDasharray="5 3"
            />
          </svg>
        )}
      </div>
      <div className="wg-foot wg-row">
        <button className="d-btn d-btn--ghost d-btn--sm" onClick={p.list}>
          {p.nodes[0]?.members ? "Группы" : "Объекты"} · {p.nodes.length}
        </button>
        <small>
          {p.nodes[0]?.members ? "Между группами" : "Связи"} · {p.edges.reduce((n, e) => n + e.rows.length, 0)}
        </small>
        <span className="wg-space" />
        <small className="wg-legend">─ Отношение　┄ Факт</small>
        <span className="wg-space" />
        <button className="d-btn d-btn--sm" title="Отдалить" onClick={() => scale(Math.max(0.5, zoom / 1.3))}>
          <NavIcon name="minus" />
        </button>
        <button
          className="d-btn d-btn--sm"
          title="Вписать граф"
          onClick={() => {
            scale(1);
            shift({ x: 0, y: 0 });
          }}
        >
          {Math.round((p.caption ? factor : zoom) * 100)}%
        </button>
        <button
          className="d-btn d-btn--sm"
          title="Приблизить"
          onClick={() => scale(Math.min(zoom * 1.3, Math.max(3, 2 / fit)))}
        >
          <NavIcon name="plus" />
        </button>
        <button className="d-btn d-btn--sm" title={p.fullscreen ? "Свернуть" : "На весь экран"} onClick={p.full}>
          <NavIcon name={p.fullscreen ? "close" : "fullscreen"} />
        </button>
      </div>
    </div>
  );
}
