import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  Background,
  Controls,
  Handle,
  MiniMap,
  MarkerType,
  Position,
  ReactFlow,
  applyNodeChanges,
  type Node,
  type Edge,
  type ReactFlowInstance,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { names, newCard, section, type Sheet, type SceneMap, type Item, type Point, type Connection } from "./model";
import { useAuthenticatedFileUrl } from "../../utils/fileUrl";
import type { Edit } from "./useSheet";

type Display = Node<{ card: Item; size: string; active: boolean; tag: string; start: () => void; folded: boolean }>;
export type Flow = ReactFlowInstance<Display, Edge>;
function Tile({ data, selected }: NodeProps<Display>) {
  const { card: c, size, tag, active } = data;
  const file = useAuthenticatedFileUrl(c.image?.startsWith("/files/") ? c.image : null);
  const style =
    c.type === "frame" && !data.folded
      ? "frame"
      : c.type === "draw"
        ? "draw"
        : c.type === "note"
          ? "note"
          : c.type === "text"
            ? "text"
            : c.type === "shape"
              ? "shape"
              : "";
  return (
    <div
      className={["cs-tile", style, size, selected ? "picked" : "", active ? "active" : ""].join(" ")}
      data-section={section(c.type)}
      data-type={c.type}
    >
      <Handle type="target" position={Position.Left} />
      {c.path ? (
        <svg
          className="cs-drawing"
          viewBox={"0 0 " + Math.max(1, ...c.path.map((x) => x.x)) + " " + Math.max(1, ...c.path.map((x) => x.y))}
          preserveAspectRatio="none"
        >
          <polyline
            points={c.path.map((p) => p.x + "," + p.y).join(" ")}
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      ) : (
        <>
          <header>
            <span>{names[c.type] || c.type}</span>
            <button
              className="nodrag"
              aria-label={"Связать · " + c.name}
              onClick={(e) => {
                e.stopPropagation();
                data.start();
              }}
            >
              ＋
            </button>
          </header>
          <b>{c.name}</b>
          {size !== "small" && !data.folded && (
            <>
              {c.image && <img src={file || c.image} alt="" />}
              {c.value != null && <progress value={c.value} max={c.max || 6} />}
              {c.text && <p>{c.text}</p>}
              {tag && <footer>{tag}</footer>}
            </>
          )}
        </>
      )}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
const nodeTypes = { tile: Tile };
export function BoardFlow({
  view,
  d,
  edit,
  api,
  selected,
  select,
  open,
  pair,
  begin,
  tool,
  add,
  depth,
  omit,
  mini,
  lines,
  active,
  readonly,
  filter,
  focus,
  edge,
  shape,
}: {
  view: SceneMap;
  d: Sheet;
  edit: Edit;
  api: RefObject<Flow | null>;
  selected: string[];
  select: (ids: string[]) => void;
  open: (id: string) => void;
  pair: (a: string, b: string) => void;
  begin: (id: string) => void;
  tool: string;
  add: (pt: Point) => void;
  depth: string;
  omit: string[];
  mini: boolean;
  lines: boolean;
  active: string;
  readonly: boolean;
  filter: string;
  focus: string;
  edge: (e: Connection) => void;
  shape: Connection["shape"];
}) {
  const drawing = useRef<Point[]>([]),
    [stroke, setStroke] = useState<Point[]>([]);
  const visible = useMemo(
    () =>
      new Set(
        Array.from(view.visible).filter((id) => {
          const c = view.cards.get(id)!;
          if (omit.includes(section(c.type))) return false;
          const known = d.found.includes(id) || ["Найдена", "Раскрыта"].includes(c.status || "");
          return (
            !["c", "t", "lead", "deduction"].includes(c.type) || !filter || (filter === "Известно" ? known : !known)
          );
        }),
      ),
    [view, d, omit, filter],
  );
  const seed = useMemo(
    () =>
      Array.from(visible, (id): Display => {
        const c = view.cards.get(id)!;
        const i = d.plan.indexOf(id);
        const tag = [
          i >= 0 ? "План · " + (i + 1) : "",
          d.found.includes(id) ? "Отмечено" : c.status,
          c.value != null ? c.value + "/" + c.max : "",
          c.origin,
        ]
          .filter(Boolean)
          .join(" · ");
        return {
          id,
          type: "tile",
          position: view.pos[id],
          selected: selected.includes(id),
          zIndex: c.type === "frame" ? -1 : 0,
          style: c.path
            ? { width: Math.max(4, ...c.path.map((x) => x.x)), height: Math.max(4, ...c.path.map((x) => x.y)) }
            : c.type === "frame" && !d.folded.includes(id)
              ? {
                  width: Math.max(
                    340,
                    ...Object.keys(d.groups)
                      .filter((k) => d.groups[k] === id && view.pos[k])
                      .map((k) => view.pos[k].x - view.pos[id].x + 265),
                  ),
                  height: Math.max(
                    240,
                    ...Object.keys(d.groups)
                      .filter((k) => d.groups[k] === id && view.pos[k])
                      .map((k) => view.pos[k].y - view.pos[id].y + 220),
                  ),
                }
              : undefined,
          data: {
            card: c,
            size: d.sizes[id] || depth,
            tag,
            active: active === id,
            start: () => begin(id),
            folded: d.folded.includes(id),
          },
        };
      }),
    [visible, view, d, depth, active, selected, begin],
  );
  // На пустой доске отложенный fitView смещает камеру при первом щелчке.
  const [fitOnOpen] = useState(() => visible.size > 0 && (!focus || !visible.has(focus)));
  const [nodes, setNodes] = useState<Display[]>(seed);
  const dragging = useRef(false);
  useEffect(() => {
    if (!dragging.current) setNodes(seed);
  }, [seed]);
  const edges = useMemo(
    () =>
      lines
        ? view.wires
            .filter((r) => visible.has(r.a) && visible.has(r.b))
            .map((r): Edge => {
              const color = /провал|исключает|противоречит/i.test(r.kind)
                ? "var(--cs-red)"
                : /успех|подтверждает/i.test(r.kind)
                  ? "var(--cs-teal)"
                  : "var(--cs-wire)";
              return {
                id: r.id,
                source: r.a,
                target: r.b,
                type: r.origin ? shape : r.shape,
                label:
                  depth === "small"
                    ? undefined
                    : (r.note || r.kind).length > 18
                      ? (r.note || r.kind).slice(0, 16) + "…"
                      : r.note || r.kind,
                animated: r.a === active,
                style: { stroke: color, strokeWidth: 2 },
                markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color },
                labelStyle: { fill: "var(--ink)", fontSize: "var(--fs-label)", fontWeight: 700 },
                labelBgStyle: { fill: "var(--paper)" },
                labelBgPadding: [4, 2],
              };
            })
        : [],
    [visible, lines, view, depth, active, shape],
  );
  const point = (e: { clientX: number; clientY: number }) =>
    api.current!.screenToFlowPosition({ x: e.clientX, y: e.clientY });
  return (
    <div className="cs-flow">
      <ReactFlow<Display, Edge>
        nodeTypes={nodeTypes}
        nodes={nodes}
        edges={edges}
        onInit={(instance) => {
          api.current = instance;
          if (focus && visible.has(focus)) {
            const p = view.pos[focus];
            requestAnimationFrame(() => instance.setCenter(p.x + 115, p.y + 70, { zoom: 1 }));
          }
        }}
        minZoom={0.06}
        maxZoom={2.5}
        fitView={fitOnOpen}
        fitViewOptions={{ padding: 0.12, maxZoom: 1.1, minZoom: window.innerWidth < 580 ? 0.65 : 0.08 }}
        nodesConnectable={!readonly}
        nodesDraggable={!readonly && tool !== "hand"}
        deleteKeyCode={null}
        multiSelectionKeyCode="Shift"
        onNodesChange={(changes) => setNodes((prev) => applyNodeChanges(changes, prev))}
        onNodeDragStart={() => {
          dragging.current = true;
        }}
        onNodeDragStop={(_, node, moved) => {
          dragging.current = false;
          edit((next) => {
            const changed = new Set(moved.map((n) => n.id));
            for (const n of moved.length ? moved : [node]) {
              next.positions[n.id] = n.position;
              const p = view.pos[n.id];
              for (const [child, group] of Object.entries(d.groups))
                if (group === n.id && !changed.has(child) && view.pos[child])
                  next.positions[child] = {
                    x: view.pos[child].x + n.position.x - p.x,
                    y: view.pos[child].y + n.position.y - p.y,
                  };
            }
          });
        }}
        onConnect={({ source, target }) => {
          if (source !== target) pair(source, target);
        }}
        onNodeClick={(e, n) => {
          if (tool === "hand") return;
          select(
            e.shiftKey ? (selected.includes(n.id) ? selected.filter((x) => x !== n.id) : [...selected, n.id]) : [n.id],
          );
        }}
        onNodeDoubleClick={(_, n) => open(n.id)}
        onNodeContextMenu={(e, n) => {
          if (!e.shiftKey) {
            e.preventDefault();
            select([n.id]);
          }
        }}
        onEdgeClick={(_, e) => {
          const r = view.wires.find((x) => x.id === e.id);
          if (r) edge(r);
        }}
        onPaneClick={(e) => {
          if (!readonly && tool && !["hand", "connect"].includes(tool)) add(point(e));
          else select([]);
        }}
      >
        <Background gap={24} size={1.4} color="var(--line)" />
        {mini && <MiniMap pannable zoomable />}
        <Controls showInteractive={false} position="bottom-right" />
      </ReactFlow>
      {!visible.size && (
        <div className="cs-empty">
          {view.visible.size ? "Все карточки скрыты фильтром" : "Добавьте карточку кнопкой «+» или откройте библиотеку"}
        </div>
      )}
      {tool === "draw" && !readonly && (
        <svg
          className="cs-pad"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drawing.current = [point(e)];
          }}
          onPointerMove={(e) => {
            if (drawing.current.length) {
              drawing.current.push(point(e));
              setStroke([...drawing.current]);
            }
          }}
          onPointerCancel={() => {
            drawing.current = [];
            setStroke([]);
          }}
          onPointerUp={() => {
            const pts = drawing.current;
            if (pts.length > 1) {
              const x = Math.min(...pts.map((p) => p.x)),
                y = Math.min(...pts.map((p) => p.y));
              const c = newCard("draw");
              c.path = pts.map((p) => ({ x: p.x - x, y: p.y - y }));
              edit((next) => {
                next.cards.push(c);
                next.positions[c.id] = { x, y };
              });
            }
            drawing.current = [];
            setStroke([]);
          }}
        >
          <polyline
            points={stroke
              .map((p) => {
                const v = api.current!.getViewport();
                return p.x * v.zoom + v.x + "," + (p.y * v.zoom + v.y);
              })
              .join(" ")}
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
          />
        </svg>
      )}
    </div>
  );
}
