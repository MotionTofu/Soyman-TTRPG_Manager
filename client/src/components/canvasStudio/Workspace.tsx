import { LinkedMedia } from "../../media/LinkedMedia";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAfterWrite, useResource, write } from "../../data/hooks";
import { canvasStoryAffects } from "../../data/canvas";
import { NavIcon, type NavIconName } from "../NavIcons";
import { useConfirm, usePrompt } from "../../hooks/useConfirm";
import type { CanvasBoard } from "../../types";
import { Editor as SourceEditor, type Draft } from "../adventureGraph/Editor";
import { indexGraph } from "../adventureGraph/model";
import "../worldGraph/world.css";
import "../adventureGraph/adventure.css";
import { useLibrary, makeBoard } from "./library";
import { useSheet } from "./useSheet";
import { BoardFlow, type Flow } from "./BoardFlow";
import { CardForm, Inspector, WireForm } from "./Forms";
import { SessionPanel, Run } from "./Play";
import {
  compose,
  bindCard,
  runStartId,
  catalog,
  arrangeBoard,
  boardBounds,
  initialSize,
  frameInset,
  type Size,
  arcBoard,
  newCard,
  place,
  canonical,
  audit,
  toggle,
  names,
  section,
  sections,
  type Index,
  type Board,
  type Connection,
  type Sheet,
  type Card,
  type Item,
  type Saved,
  type Point,
} from "./model";

type Props = { board: Board; ix: Index; focus: string; initial: string };
const titles: Record<string, string> = {
  add: "Новая карточка",
  lib: "Библиотека",
  structure: "Структура",
  view: "Вид",
  audit: "Проверка",
  plan: "План встречи",
  live: "Ведение",
  results: "Итоги встречи",
  run: "Прогон",
  inspect: "Свойства",
  more: "Действия",
};
export function Workspace(p: Props) {
  const b = p.board,
    path = "/canvas/studio/boards/" + b.scope;
  const saved = useResource<Saved>(path, { staleMs: 0 });
  const base = useResource<CanvasBoard>("/canvas/board?" + b.query);
  const player = p.ix.campaigns.find((c) => c.id === b.campaign)?.role === "player";
  const lib = useLibrary(b.campaign, base.data?.arc?.setting_id || b.setting, player);
  const error = base.error || saved.error || lib.graph.error || lib.world.error || lib.materials.error;
  if (error)
    return (
      <div className="error-banner">
        {error} <Link to="/canvas">К доскам</Link>
      </div>
    );
  if (!base.data || !saved.data || lib.materials.loading || lib.graph.loading || lib.world.loading)
    return <p>Открываем доску…</p>;
  return (
    <Studio
      {...p}
      board={{ ...b, player, setting: base.data.arc?.setting_id || b.setting, name: base.data.arc?.name || b.name }}
      base={base.data}
      initialData={saved.data}
      path={path}
      lib={lib}
    />
  );
}

function Studio({
  board: b,
  base,
  lib,
  path,
  initialData,
  ix,
  focus,
  initial,
}: Props & { base: CanvasBoard; path: string; initialData: Saved; lib: ReturnType<typeof useLibrary> }) {
  const { graph, world, materials } = lib,
    api = useRef<Flow | null>(null),
    root = useRef<HTMLDivElement>(null);
  const { doc: d, busy, error, flush, edit, history, undo, redo } = useSheet(path, initialData, b.kind);
  const source = useMemo(
    () => catalog(graph.data, world.data, materials.data, base),
    [graph.data, world.data, materials.data, base],
  );
  const view = useMemo(() => compose(d, source), [d, source]),
    problems = useMemo(() => audit(view), [view]);
  const navigate = useNavigate(),
    notify = useAfterWrite();
  const [dialog, confirm] = useConfirm(),
    [promptDialog, prompt] = usePrompt();
  const start = canonical(focus, graph.data);
  const [selected, select] = useState<string[]>(focus && view.visible.has(start) ? [start] : []),
    [tool, setTool] = useState(""),
    [from, begin] = useState(""),
    [preview, peek] = useState<Item | null>(null),
    [panel, show] = useState(
      b.player && ["live", "results"].includes(initial)
        ? "plan"
        : titles[initial]
          ? initial
          : focus && view.visible.has(start)
            ? "inspect"
            : "",
    ),
    [draft, setDraft] = useState<Card | null>(null),
    [point, at] = useState<Point>(),
    [pair, link] = useState<{ a: string; b: string; old?: Connection } | null>(null),
    [scenario, writeLink] = useState<Draft | null>(null),
    [fail, problem] = useState("");
  const [depth, size] = useState("normal"),
    [mini, map] = useState(false),
    [lines, toggleLines] = useState(true),
    [omit, hide] = useState<string[]>([]),
    [filter, setFilter] = useState(""),
    [shape, setShape] = useState<Connection["shape"]>("default"),
    [q, search] = useState(""),
    [category, choose] = useState(""),
    [active, mark] = useState(""),
    [runStart, setStart] = useState("");
  const [measured, setMeasured] = useState<Record<string, Size>>({});
  const bounds = useMemo(() => boardBounds(view, d, measured, depth), [view, d, measured, depth]);
  function measure(changes: Record<string, Size>) {
    setMeasured((prev) =>
      Object.entries(changes).some(([k, s]) => prev[k]?.width !== s.width || prev[k]?.height !== s.height)
        ? { ...prev, ...changes }
        : prev,
    );
  }
  const current = selected.length === 1 ? view.cards.get(selected[0]) : undefined;
  const readOnly = panel === "run" || panel === "live";
  const meeting = materials.data?.sessions.find((s) => s.id === d.session);
  function panelTo(k: string) {
    show(k);
    peek(null);
    search("");
    choose("");
    setTool("");
    begin("");
    mark("");
  }
  function tab(k: string) {
    panelTo(panel === k ? "" : k);
  }
  function center(id: string) {
    const p = view.pos[id];
    if (p)
      void api.current?.setCenter(p.x + 112, p.y + 74, { zoom: Math.max(0.78, api.current.getZoom()), duration: 200 });
  }
  function centerPoint() {
    const r = root.current?.querySelector(".cs-flow")?.getBoundingClientRect();
    return r && api.current
      ? api.current.screenToFlowPosition({ x: r.left + r.width * 0.45, y: r.top + r.height * 0.42 })
      : { x: 0, y: 0 };
  }
  function fit() {
    setTimeout(() => {
      void api.current?.fitView({ padding: 0.13, maxZoom: 1.15, duration: 180 });
    }, 110);
  }
  function autoPlace(next: Sheet, ids: string[], at?: Point) {
    place(next, ids, source.placed, at, bounds, (id) =>
      initialSize(view.cards.get(id) ?? next.cards.find((c) => c.id === id), next.sizes[id] || depth),
    );
  }
  function expand(ids: string[]) {
    edit((next) => {
      autoPlace(next, ids, centerPoint());
      for (const id of ids) next.folded = next.folded.filter((x) => x !== next.groups[id]);
    });
    fit();
  }
  function locate(id: string) {
    if (!view.visible.has(id)) {
      if (readOnly) return;
      expand([id]);
    } else center(id);
    hide([]);
    setFilter("");
    select([id]);
    if (!readOnly) panelTo("inspect");
  }
  function make(type: string, pos?: Point) {
    at(pos);
    setDraft(newCard(type));
    setTool("");
  }
  function job(text: string) {
    const c = newCard("todo", "К игре", text);
    edit((n) => {
      n.cards.push(c);
      autoPlace(n, [c.id], centerPoint());
    });
    fit();
  }
  function pairWith(a: string, bId: string, old?: Connection) {
    if (a === bId || readOnly) return;
    begin("");
    setTool("");
    link({ a, b: bId, old });
  }
  function startPair(id: string) {
    if (readOnly) return;
    panelTo("");
    begin(id);
    setTool("connect");
  }
  function pick(ids: string[]) {
    if (readOnly) {
      if (ids.length) center(ids[0]);
      const target = view.cards.get(ids[0]);
      if (panel === "live" && meeting?.live_mode === "live" && target?.type === "s" && target.ref) peek(target);
      return;
    }
    if (from && ids.length) {
      pairWith(from, ids[0]);
      return;
    }
    select(ids);
    panelTo(ids.length ? "inspect" : "");
  }
  function open(id: string) {
    const c = view.cards.get(id);
    if (readOnly || !c || c.missing) return;
    if (["a", "h"].includes(c.type) && c.ref)
      navigate("/canvas" + arcBoard(Number(c.id.split(":")[1]) || c.ref, b.setting, b.campaign).url);
    else if (c.origin && c.url) navigate(c.url);
    else if (!c.origin && c.type !== "draw") {
      at(undefined);
      setDraft(c);
    }
  }
  function remove(ids: string[]) {
    edit((n) => {
      const removed = new Set(n.cards.filter((c) => ids.includes(c.id)).map((c) => c.id));
      n.cards = n.cards.filter((c) => !removed.has(c.id));
      for (const k of ids) {
        if (source.placed[k] && !n.hidden.includes(k)) n.hidden.push(k);
        if (!removed.has(k)) {
          if (!n.hidden.includes(k)) n.hidden.push(k);
          continue;
        }
        delete n.positions[k];
        delete n.groups[k];
        delete n.sizes[k];
        delete n.notes[k];
        for (const x of Object.keys(n.groups)) if (n.groups[x] === k) delete n.groups[x];
      }
      n.edges = n.edges.filter((e) => !removed.has(e.a) && !removed.has(e.b));
      n.plan = n.plan.filter((k) => !removed.has(k));
      n.found = n.found.filter((k) => !removed.has(k));
    });
    pick([]);
  }
  function review(run = false) {
    setStart(runStartId(view, d, current?.id));
    panelTo(run ? "run" : "audit");
  }
  async function copyBoard(doc: Sheet = d, label = b.name + " · копия") {
    const name = await prompt({ message: "Название новой доски", defaultValue: label });
    if (!name?.trim()) return;
    try {
      const next = structuredClone(doc);
      if (doc === d) {
        next.positions = { ...view.pos };
        next.pinned = false;
        for (const id of view.visible)
          if (
            !next.cards.some((c) => c.id === id) &&
            !graph.data?.nodes.some((n) => n.key === id) &&
            !world.data?.nodes.some((n) => n.key === id) &&
            !materials.data?.materials.some((x) => x.id === id)
          ) {
            const c = view.cards.get(id)!;
            next.cards.push({ id, name: c.name, text: c.text, type: c.type });
          }
      }
      const url = await makeBoard(
        name,
        b.campaign ? "campaign:" + b.campaign : b.setting ? "setting:" + b.setting : "",
        next,
      );
      notify([{ path: "/canvas" }]);
      navigate(url);
    } catch (e) {
      problem(String(e));
    }
  }
  function group() {
    const c = newCard("frame", "Группа");
    const p = {
      x: Math.min(...selected.map((k) => bounds[k].x)) - frameInset.x,
      y: Math.min(...selected.map((k) => bounds[k].y)) - frameInset.y,
    };
    edit((n) => {
      n.cards.push(c);
      n.positions[c.id] = p;
      for (const k of selected) n.groups[k] = c.id;
    });
    pick([c.id]);
  }
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (
        (e.target instanceof HTMLElement &&
          e.target.closest("input,textarea,select,[contenteditable=true],[role=dialog]")) ||
        draft ||
        pair ||
        scenario ||
        dialog ||
        promptDialog
      )
        return;
      if (e.key === "Escape") {
        pick([]);
        panelTo("");
        return;
      }
      if (readOnly) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        history(!e.shiftKey);
      } else if (e.key === "Delete" && selected.length) remove(selected);
      else if (e.key.toLowerCase() === "c" && !e.ctrlKey && !e.metaKey && current) startPair(current.id);
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  });
  function icon(name: NavIconName, title: string, action: () => void, on = false, disabled = false) {
    return (
      <button
        className="cs-icon"
        aria-label={title}
        title={title}
        aria-pressed={on}
        disabled={disabled}
        onClick={action}
      >
        <NavIcon name={name} />
      </button>
    );
  }
  function displayWire(e: Connection) {
    pairWith(e.a, e.b, e);
  }
  const left = ["lib", "add", "structure"].includes(panel);
  const inGraph = (key: string) => graph.data?.nodes.some((x) => x.key === key);
  const showSource = pair && inGraph(pair.a) && inGraph(pair.b);
  const results = Array.from(panel === "structure" ? view.cards.values() : source.items.values()).filter(
    (c) =>
      (panel !== "structure" || view.visible.has(c.id)) &&
      (!category || section(c.type) === category) &&
      [c.name, c.text, names[c.type]].join(" ").toLowerCase().includes(q.toLowerCase()),
  );
  const side = panel && (
    <aside className={"cs-side" + (left ? " left" : "")}>
      <div className="cs-row">
        <h3>{titles[panel]}</h3>
        {icon("close", "Закрыть панель", () => panelTo(""))}
      </div>
      {panel === "add" &&
        Object.entries(sections).map(([label, types]) => (
          <details open={label === "Сценарий"} key={label}>
            <summary>{label}</summary>
            <div className="cs-palette">
              {types.map((t) => (
                <button
                  key={t}
                  onClick={() => {
                    if (t === "draw") {
                      panelTo("");
                      setTool(t);
                    } else make(t);
                  }}
                >
                  {names[t] || t}
                </button>
              ))}
            </div>
          </details>
        ))}
      {panel === "add" && (
        <button className="d-btn" onClick={() => panelTo("lib")}>
          Из библиотеки
        </button>
      )}
      {(panel === "lib" || panel === "structure") && (
        <>
          {base.board_id&&!b.player&&<LinkedMedia board={base.board_id}/>}
          <input type="search" placeholder="Поиск по материалам" value={q} onChange={(e) => search(e.target.value)} />
          <select aria-label="Раздел" value={category} onChange={(e) => choose(e.target.value)}>
            <option value="">Все разделы</option>
            {Object.keys(sections).map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <small>{results.length} материалов</small>
          {results.slice(0, 200).map((c) => (
            <button className="cs-option" key={c.id} onClick={() => locate(c.id)}>
              {c.name}
              <small>
                {names[c.type] || c.type} · {view.visible.has(c.id) ? "На доске" : "＋"}
              </small>
            </button>
          ))}
          {results.length > 200 && <small>Уточните запрос, показаны первые 200.</small>}
        </>
      )}
      {panel === "view" && (
        <>
          <label>
            Карточки
            <select value={depth} onChange={(e) => size(e.target.value)}>
              <option value="small">Обзорные</option>
              <option value="normal">Обычные</option>
              <option value="large">Расширенные</option>
            </select>
          </label>
          <label>
            Линии источников
            <select value={shape} onChange={(e) => setShape(e.target.value as Connection["shape"])}>
              <option value="default">Кривые</option>
              <option value="step">Ломаные</option>
              <option value="straight">Прямые</option>
            </select>
          </label>
          <label>
            <input type="checkbox" checked={mini} onChange={() => map(!mini)} />
            Мини-карта
          </label>
          <label>
            <input type="checkbox" checked={lines} onChange={() => toggleLines(!lines)} />
            Связи
          </label>
          <h3>Слои</h3>
          {[...Object.keys(sections), "Другое"].map((k) => (
            <label key={k}>
              <input type="checkbox" checked={!omit.includes(k)} onChange={() => hide(toggle(omit, k))} />
              {k}
            </label>
          ))}
          <label>
            Расследование
            <select value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="">Все сведения</option>
              <option>Известно</option>
              <option>Ещё не найдено</option>
            </select>
          </label>
          <button onClick={fit}>Вместить в экран</button>
          <button
            onClick={() => {
              edit((n) => Object.assign(n.positions, arrangeBoard(view, d, bounds)));
              fit();
            }}
          >
            Разложить по связям
          </button>
        </>
      )}
      {panel === "more" && (
        <>
          <button className="d-btn" onClick={() => copyBoard()}>
            Дублировать доску
          </button>
          <button
            onClick={() =>
              edit((n) => {
                n.pinned = !n.pinned;
              })
            }
          >
            {d.pinned ? "Открепить" : "Закрепить"}
          </button>
          {b.free && (
            <button
              onClick={async () => {
                const name = await prompt({ message: "Название доски", defaultValue: b.name });
                if (!name?.trim()) return;
                try {
                  await write.put("/canvas/free-boards/" + b.free, { name });
                  notify([{ path: "/canvas" }]);
                } catch (e) {
                  problem(String(e));
                }
              }}
            >
              Переименовать
            </button>
          )}
          {b.free && (
            <label>
              Привязка
              <select
                value={b.campaign ? "campaign:" + b.campaign : b.setting ? "setting:" + b.setting : ""}
                onChange={async (e) => {
                  const [type, id] = e.target.value.split(":");
                  if (b.campaign && Object.keys(view.pos).some((k) => /^(local:\d+$|line:-)/.test(k))) {
                    problem(
                      "На доске есть материалы этой кампании. Перед сменой привязки уберите их или создайте отдельную доску.",
                    );
                    return;
                  }
                  if (
                    !(await confirm(
                      "Сменить привязку? Ссылки прежнего мира останутся на доске и могут стать недоступными.",
                    ))
                  )
                    return;
                  try {
                    await write.put("/canvas/free-boards/" + b.free + "/owner", {
                      owner_type: type || null,
                      owner_id: Number(id) || null,
                    });
                    notify([{ path: "/canvas" }]);
                  } catch (err) {
                    problem(String(err));
                  }
                }}
                disabled={!!d.session || busy}
              >
                <option value="">Без привязки</option>
                {ix.campaigns.map((c) => (
                  <option key={c.id} value={"campaign:" + c.id}>
                    Кампания · {c.name}
                  </option>
                ))}
                {ix.all_settings.map((c) => (
                  <option key={c.id} value={"setting:" + c.id}>
                    Мир · {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {b.arc && (
            <Link to={"/adventures/" + b.arc + (b.campaign ? "?campaign=" + b.campaign : "")}>Профиль приключения</Link>
          )}
          {(b.player ? ["world"] : ["world", "adventures"]).map((x, i) => (
            <Link
              key={x}
              to={"/graph/" + x + "?" + (b.campaign ? "campaign_id=" + b.campaign : "setting_id=" + b.setting)}
            >
              {i ? "Связи приключений" : "Связи миров"}
            </Link>
          ))}
          {b.setting > 0 && <Link to={"/canvas?setting=" + b.setting + "&view=map"}>Схема сеттинга</Link>}
          {b.campaign > 0 && <Link to={"/canvas?campaign=" + b.campaign + "&view=map"}>Схема кампании</Link>}
          <p>Shift + щелчок — выбрать несколько карточек. C — начать связь. Ctrl + Z — отменить правку.</p>
        </>
      )}
      {panel === "audit" && (
        <>
          <small>Замечания по видимым карточкам · {problems.length}</small>
          {problems.map((p) => (
            <div key={p.id} className="cs-block">
              <b>{view.cards.get(p.id)?.name}</b>
              <p>{p.message}</p>
              <div className="cs-row">
                <button onClick={() => locate(p.id)}>К карточке</button>
                <button onClick={() => job(view.cards.get(p.id)?.name + " · " + p.message)}>В задачи</button>
              </div>
            </div>
          ))}
          {!problems.length && <p>Незавершённых ветвей и изолированных сцен не найдено.</p>}
          <button className="d-btn" onClick={() => review(true)}>
            К прогону
          </button>
        </>
      )}
      {panel === "inspect" && current && (
        <Inspector
          key={current.id}
          item={current}
          board={b}
          run={() => review(true)}
          related={[...source.wires, ...d.edges].filter((e) => e.a === current.id || e.b === current.id)}
          focusGroup={(ids) => {
            expand(ids);
            panelTo("");
            setTimeout(
              () => void api.current?.fitView({ nodes: ids.map((id) => ({ id })), maxZoom: 1.15, padding: 0.15 }),
              325,
            );
          }}
          bind={async (ref) => {
            if (view.pos[ref]) {
              problem("Источник уже на доске. Выберите другую запись.");
              return;
            }
            if (
              !(await confirm({
                title: "Связать с источником",
                message:
                  "Вместо «" +
                  current.name +
                  "» будет показана запись «" +
                  view.cards.get(ref)?.name +
                  "». Текст наброска останется в заметках подготовки. Исходная запись не изменится.",
                confirmLabel: "Связать",
              }))
            )
              return;
            edit((n) => bindCard(n, current.id, ref));
            select([ref]);
          }}
          view={view}
          d={d}
          edit={edit}
          modify={(c) => {
            at(undefined);
            setDraft(c);
          }}
          begin={() => startPair(current.id)}
          remove={() => remove(selected)}
          open={() => open(current.id)}
          pair={pairWith}
          locate={locate}
          expand={expand}
          task={job}
          togglePlan={() =>
            edit((n) => {
              n.plan = toggle(n.plan, current.id);
            })
          }
          readonly={readOnly}
          wireClick={displayWire}
        />
      )}
      {panel === "inspect" && selected.length > 1 && (
        <>
          <b>Выбрано · {selected.length}</b>
          <button onClick={group}>Объединить рамкой</button>
          {selected.length === 2 && <button onClick={() => pairWith(selected[0], selected[1])}>Связать</button>}
          <button onClick={() => remove(selected)}>Убрать с доски</button>
        </>
      )}
      {panel === "run" && (
        <Run
          start={runStart}
          view={view}
          focus={(id) => {
            mark(id);
            center(id);
          }}
        />
      )}
      {["plan", "live", "results"].includes(panel) && (
        <SessionPanel
          autoPlace={autoPlace}
          preview={preview}
          peek={peek}
          board={b}
          meetings={materials.data!.sessions}
          view={view}
          mode={panel}
          d={d}
          edit={edit}
          refresh={materials.reload}
          display={panelTo}
          center={(id) => {
            mark(id);
            center(id);
          }}
          copy={copyBoard}
          reveal={expand}
          graph={graph.data}
          busy={busy || !!error}
        />
      )}
    </aside>
  );
  return (
    <div className="cs-studio" ref={root}>
      <div className="cs-head cs-row">
        {icon("arrowLeft", "Все доски", () => navigate("/canvas"), false, busy || !!error)}
        {base.arc?.parent && (
          <Link to={"/canvas" + arcBoard(base.arc.parent.id, b.setting, b.campaign).url}>
            {base.arc.parent.name} /{" "}
          </Link>
        )}
        <b>{b.name}</b>
        <small>{busy ? "Сохранение…" : error ? "Не сохранено" : d.kind}</small>
        <button onClick={() => tab("plan")}>
          <NavIcon name="calendar" />
          {meeting ? "Сессия №" + meeting.number : "План"}
        </button>
        {!b.player && icon("flag", "Итоги встречи", () => tab("results"))}
      </div>
      <div className="cs-bar cs-row">
        <button aria-pressed={!["run", "live", "audit"].includes(panel)} onClick={() => panelTo("")}>
          Проектирование
        </button>
        <button aria-pressed={panel === "audit"} onClick={() => review()}>
          Проверка · {problems.length}
        </button>
        <button aria-pressed={panel === "run"} onClick={() => review(true)}>
          Прогон
        </button>
        <span className="cs-grow" />
        {icon("search", "Поиск", () => tab("structure"))}
        <button onClick={() => tab("view")}>Вид</button>
        {icon("dots", "Действия", () => tab("more"))}
        {!b.player && (
          <button
            className="d-btn d-btn--primary"
            onClick={() => panelTo(meeting?.live_mode === "live" ? "live" : "plan")}
          >
            <NavIcon name="play" />
            {meeting?.live_mode === "live" ? "К игре" : "Начать сессию"}
          </button>
        )}
      </div>
      {(error || fail) && (
        <div className="error-banner">
          {error || fail}{" "}
          {error ? (
            <>
              <button onClick={flush}>Повторить</button>
              <button onClick={() => copyBoard()}>Создать копию</button>
              <button
                onClick={async () => {
                  if (await confirm("Отбросить несохранённые изменения и перечитать доску?")) window.location.reload();
                }}
              >
                Перечитать
              </button>
            </>
          ) : (
            <button onClick={() => problem("")}>Закрыть</button>
          )}
        </div>
      )}
      <div className="cs-work">
        <nav className="cs-rail">
          {icon("canvas", "Выделение", () => panelTo(""), !tool)}
          {icon(
            "swap",
            "Перемещение",
            () => {
              panelTo("");
              setTool("hand");
            },
            tool === "hand",
          )}
          {icon("plus", "Добавить карточку", () => tab("add"), panel === "add", readOnly)}
          {(
            [
              ["document", "note"],
              ["edit", "text"],
              ["window", "frame"],
              ["spot", "shape"],
              ["image", "image"],
              ["palette", "draw"],
            ] as [NavIconName, string][]
          ).map(([glyph, t]) => (
            <span key={t}>
              {icon(
                glyph,
                names[t],
                () => {
                  panelTo("");
                  setTool(t);
                },
                tool === t,
                readOnly,
              )}
            </span>
          ))}
          {icon("link", "Связать", () => (current ? startPair(current.id) : tab("structure")), !!from, readOnly)}
          {icon("library", "Библиотека", () => tab("lib"), panel === "lib", readOnly)}
        </nav>
        {left && side}
        <BoardFlow
          bounds={bounds}
          measure={measure}
          api={api}
          edit={edit}
          view={view}
          d={d}
          selected={selected}
          select={pick}
          open={open}
          pair={pairWith}
          begin={startPair}
          tool={tool}
          add={(pt) => make(tool, pt)}
          depth={depth}
          omit={omit}
          mini={mini}
          lines={lines}
          active={active}
          readonly={readOnly}
          filter={filter}
          focus={start}
          edge={displayWire}
          shape={shape}
        />
        {!left && side}
        {(from || (tool && tool !== "hand")) && (
          <div className="cs-guide">
            {from
              ? "Выберите вторую карточку"
              : tool === "draw"
                ? "Рисуйте на доске"
                : "Укажите место · " + names[tool]}{" "}
            <button onClick={() => panelTo("")}>Отмена</button>
          </div>
        )}
      </div>
      <div className="cs-foot cs-row">
        {icon("rotateLeft", "Отменить", () => history(true), false, !undo || readOnly)}
        {icon("rotateRight", "Повторить", () => history(false), false, !redo || readOnly)}
        <button onClick={() => tab("structure")}>Структура</button>
        <button onClick={() => tab("plan")}>План · {d.plan.length}</button>
        <small>
          {view.visible.size} карточек · {view.wires.length} связей
        </small>
        <span className="cs-grow" />
        {icon("map", "Мини-карта", () => map(!mini), mini)}
        {icon("fullscreen", "Вместить", fit)}
      </div>
      {draft && (
        <CardForm
          draft={draft}
          close={() => setDraft(null)}
          canCreate={!!b.arc && !b.campaign && !d.cards.some((c) => c.id === draft.id)}
          save={async (c, publish) => {
            if (publish) {
              await write.post("/story/scenes", {
                setting_id: b.setting,
                arc_id: b.arc,
                name: c.name,
                summary: c.text,
              });
              notify([...canvasStoryAffects(), { path: lib.url }]);
              fit();
            } else {
              const fresh = !d.cards.some((x) => x.id === c.id);
              edit((n) => {
                if (fresh) {
                  n.cards.push(c);
                  if (point) place(n, [c.id], source.placed, { ...point, exact: true });
                  else autoPlace(n, [c.id], centerPoint());
                } else n.cards = n.cards.map((x) => (x.id === c.id ? c : x));
              });
              if (fresh && !point) fit();
            }
            setDraft(null);
            panelTo("");
          }}
        />
      )}
      {pair && view.cards.has(pair.a) && view.cards.has(pair.b) && (
        <WireForm
          a={view.cards.get(pair.a)!}
          b={view.cards.get(pair.b)!}
          old={pair.old}
          close={() => link(null)}
          scope={b.campaign ? "версия кампании" : "исходный сценарий"}
          source={
            showSource
              ? (flip) => {
                  const reverse =
                    flip ||
                    (!flip &&
                      !pair.old?.relation &&
                      view.cards.get(pair.b)?.type === "s" &&
                      section(view.cards.get(pair.a)!.type) === "Мир");
                  writeLink({ a: reverse ? pair.b : pair.a, b: reverse ? pair.a : pair.b, edge: pair.old?.relation });
                  link(null);
                }
              : undefined
          }
          save={(r) => {
            edit((n) => {
              n.edges = [...n.edges.filter((x) => x.id !== r.id), r];
            });
            link(null);
          }}
          remove={() => {
            edit((n) => {
              n.edges = n.edges.filter((x) => x.id !== pair.old?.id);
            });
            link(null);
          }}
        />
      )}
      {scenario && graph.data && (
        <SourceEditor
          draft={scenario}
          g={indexGraph(graph.data)}
          url={lib.url}
          close={() => writeLink(null)}
          done={() => {
            writeLink(null);
            notify([...canvasStoryAffects(), { path: lib.url }, { path: "/canvas/studio/materials" }]);
            graph.reload();
          }}
        />
      )}
      {dialog}
      {promptDialog}
    </div>
  );
}
