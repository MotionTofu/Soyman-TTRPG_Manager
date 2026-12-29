import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useResource, useAfterWrite } from "../../data/hooks";
import { clueAffects } from "../../data/canvas";
import type { Campaign, Setting } from "../../types";
import { SectionHeading } from "../SectionHeading";
import { NavIcon } from "../NavIcons";
import { Modal } from "../Modal";
import { WorldCanvas } from "../worldGraph/WorldCanvas";
import { loadLocal, storeLocal } from "../worldGraph/model";
import type { XY } from "../worldGraph/layout";
import {
  defaults,
  indexGraph,
  keyOf,
  kind,
  labels,
  paths,
  project,
  status,
  toggle,
  unique,
  views,
  peer,
  type Data,
  type Options,
  type RecordNode,
} from "./model";
import { Editor, Selector, type Draft } from "./Editor";
import { Details, RouteDetails } from "./Details";
import "../worldGraph/world.css";
import "./adventure.css";

type Location = { mode: number; center: string; sel: string };
type Saved = Location & { scope: string };
const endpoint = "/entity-relations/adventure-graph?";
export function AdventureGraph() {
  const [params, setParams] = useSearchParams();
  const settings = useResource<Setting[]>("/settings"),
    campaigns = useResource<Campaign[]>("/campaigns");
  const worlds = settings.data ?? [],
    camps = (campaigns.data ?? []).filter((c) => c.role !== "player");
  const [saved] = useState(() => loadLocal<Saved | null>("adventure:last", null));
  const focus = params.get("focus") ?? "";
  const latest = camps
    .filter((c) => c.last_played_date)
    .sort((a, b) => String(b.last_played_date).localeCompare(String(a.last_played_date)))[0];
  const valid =
    saved &&
    (camps.some((c) => saved.scope === "campaign=" + c.id) || worlds.some((w) => saved.scope === "setting=" + w.id));
  const scope = params.has("campaign_id")
    ? "campaign=" + params.get("campaign_id")
    : params.has("setting_id")
      ? "setting=" + params.get("setting_id")
      : focus
        ? "focus=" + encodeURIComponent(focus)
        : valid
          ? saved.scope
          : latest
            ? "campaign=" + latest.id
            : worlds.length
              ? "setting=" + worlds[0].id
              : camps.length
                ? "campaign=" + camps[0].id
                : "";
  const ready = settings.data && campaigns.data;
  const result = useResource<Data>(ready && scope ? endpoint + scope : null);
  const d = result.data;
  function classic() {
    const p = new URLSearchParams(params);
    p.set("classic", "1");
    if (d?.campaign) p.set("campaign_id", String(d.campaign));
    else if (d?.setting) p.set("setting_id", String(d.setting));
    setParams(p);
  }
  const controls = (
    <>
      <select
        className="d-select"
        aria-label="Сеттинг"
        value={d?.setting ?? ""}
        onChange={(e) => setParams({ setting_id: e.target.value })}
      >
        <option disabled value="">
          Без сеттинга
        </option>
        {worlds.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name}
          </option>
        ))}
      </select>
      <select
        className="d-select"
        aria-label="Кампания"
        value={d?.campaign ?? ""}
        onChange={(e) =>
          setParams(e.target.value ? { campaign_id: e.target.value } : { setting_id: String(d?.setting) })
        }
      >
        <option value="" disabled={!d?.setting}>
          Исходные приключения
        </option>
        {camps.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
    </>
  );
  if (!d)
    return (
      <div className="stack">
        <SectionHeading section="graph">Связи приключений</SectionHeading>
        {settings.error ||
          campaigns.error ||
          result.error ||
          (ready && !scope ? "Нет сеттингов или кампаний" : "Загрузка графа…")}
        <div className="wg-row">
          {controls}
          <button className="d-btn" onClick={classic}>
            Прежний граф
          </button>
        </div>
      </div>
    );
  const actual = d.campaign ? "campaign=" + d.campaign : "setting=" + d.setting;
  return (
    <Workspace
      key={actual + focus}
      data={d}
      scope={actual}
      focus={focus}
      depth={Number(params.get("depth"))}
      saved={saved?.scope === actual && !focus ? saved : null}
      controls={controls}
      classic={classic}
    />
  );
}
type Layout = { points: Record<string, XY>; pinned: string[] };
function Workspace({
  data,
  scope,
  focus,
  depth,
  saved,
  controls,
  classic,
}: {
  data: Data;
  scope: string;
  focus: string;
  depth: number;
  saved: Saved | null;
  controls: React.ReactNode;
  classic: () => void;
}) {
  const g = useMemo(() => indexGraph(data), [data]);
  const start = data.aliases[focus] ?? focus;
  const initial = g.map.has(start) ? start : saved && g.map.has(saved.center) ? saved.center : (g.preferred?.key ?? "");
  const [loc, setLoc] = useState<Location>({
    mode: saved?.mode ?? (data.campaign || focus ? 0 : 1),
    center: initial,
    sel: saved && g.map.has(saved.sel) ? saved.sel : initial,
  });
  const { mode, center } = loc,
    sel = g.map.has(loc.sel) ? loc.sel : initial,
    node = g.map.get(sel);
  const [history, record] = useState<Location[]>([]),
    [future, setFuture] = useState<Location[]>([]);
  const [options, setOptions] = useState(() =>
    views.map((_, i) => ({ ...defaults, depth: !i && depth >= 1 && depth <= 3 ? depth : 1 })),
  );
  const o = options[mode],
    patch = (change: Partial<Options>) => setOptions((a) => a.map((v, i) => (i === mode ? { ...v, ...change } : v)));
  const [query, search] = useState(""),
    [modal, show] = useState(""),
    [tab, setTab] = useState(0),
    [occ, occur] = useState(""),
    [side, display] = useState(true),
    [pair, setPair] = useState<string[]>([]),
    [full, maximize] = useState(false);
  const [edit, editor] = useState<Draft>(),
    [compare, multi] = useState<string[] | null>(null);
  const [path, route] = useState<{ a: string; b: string; forward: boolean }>(),
    [from, setFrom] = useState(initial),
    [to, setTo] = useState(""),
    [forward, direct] = useState(true),
    [idx, choose] = useState(0);
  const [version, reset] = useState(0);
  const storage = "adventure:layout:" + scope;
  const [layouts, place] = useState(() => loadLocal<Record<string, Layout>>(storage, {}));
  const view = path ? "route" : String(mode);
  const current = layouts[view] ?? { points: {}, pinned: [] };
  const pos = useRef<(k: string) => XY | undefined>(() => undefined);
  const cameras = useRef<Record<string, { zoom: number; pan: XY }>>({});
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    storeLocal(storage, layouts);
  }, [layouts, storage]);
  useEffect(() => {
    storeLocal("adventure:last", { ...loc, scope });
  }, [loc, scope]);
  useEffect(() => {
    if (!full) return;
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape" && !modal && !edit) maximize(false);
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [full, modal, edit]);
  const found = useMemo(() => (path ? paths(g, path.a, path.b, path.forward) : []), [path, g]);
  const keys = found[idx] ?? [];
  const m = useMemo(
    () => project(g, mode, center, sel, o, path ? { keys: found[idx] ?? [], forward: path.forward } : undefined),
    [g, mode, center, sel, o, path, found, idx],
  );
  const visible = new Set(m.nodes.map((t) => keyOf(t.key)));
  const picked = m.nodes.find((n) => keyOf(n.key) === sel && (!occ || n.key.endsWith("@" + occ)))?.key;
  const selected = m.nodes
    .filter((n) => (compare ? compare.includes(keyOf(n.key)) : sel === keyOf(n.key) && (!occ || n.key === picked)))
    .map((n) => n.key);
  const common = compare?.length
    ? unique(g.at(compare[0]).map((e) => peer(e, compare[0]))).filter((t) =>
        compare.every((x) => g.at(x).some((e) => peer(e, x) === t)),
      )
    : [];
  const relations = g.edges
    .concat(m.links.filter((e) => e.id.startsWith("trace:")).map((e) => ({ ...e, a: keyOf(e.a), b: keyOf(e.b) })))
    .filter((e) => pair.includes(e.id));
  const lookup = data.nodes.filter((n) => n.name.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 12);
  const setLayout = (l: Layout) => place((prev) => ({ ...prev, [view]: l }));
  function clearCamera() {
    delete cameras.current[view];
    reset((x) => x + 1);
  }
  function clear() {
    setPair([]);
    occur("");
    setTab(0);
    multi(null);
    show("");
    route(undefined);
    search("");
    display(true);
  }
  function go(next: Location) {
    record((h) => [...h.slice(-29), loc]);
    setFuture([]);
    setLoc(next);
    clear();
  }
  function enter(i: number) {
    go({ ...loc, mode: i, sel, center: i === 0 ? sel : center });
  }
  function focusOn(k: string) {
    go({ mode: 0, sel: k, center: k });
    setOptions((os) => os.map((v, i) => (i ? v : { ...v, opened: [], omit: v.omit.filter((t) => t !== kind(k)) })));
    delete cameras.current["0"];
    reset((x) => x + 1);
  }
  function pick(k: string) {
    if (k.startsWith("edge|")) {
      setPair([k.slice(5)]);
      display(true);
      return;
    }
    const id = keyOf(k);
    if (!g.map.has(id)) return;
    go({ ...loc, sel: id });
    occur(k.split("@")[1] ?? "");
    if (o.audit) patch({ audit: false });
    requestAnimationFrame(() => {
      if (root.current && root.current.clientWidth < 736)
        root.current.querySelector(".wg-dock")?.scrollIntoView({ block: "nearest" });
    });
  }
  function add(k: string, b?: string) {
    editor({ a: keyOf(k), b: b ? keyOf(b) : undefined });
  }
  const afterWrite = useAfterWrite();
  function done() {
    editor(undefined);
    setPair([]);
    afterWrite([...clueAffects(), { path: "/story" }, { path: "/entity-relations" }, { path: "/links" }]);
  }
  function openPath() {
    setFrom(path?.a ?? sel);
    setTo(path?.b ?? "");
    show("path");
  }
  const item = (n: RecordNode, click: (k: string) => void) => (
    <button key={n.key} className="wg-item" onClick={() => click(n.key)}>
      <strong>{n.name}</strong>
      <small>
        {labels[kind(n.key)]} {n.date}
      </small>
    </button>
  );
  const select = (label: string, values: string[], value: string, fn: (v: string) => void) => (
    <select className="d-select" aria-label={label} value={value} onChange={(e) => fn(e.target.value)}>
      {values.map((v) => (
        <option key={v}>{v}</option>
      ))}
    </select>
  );
  const check = (l: string, on: boolean, fn: () => void) => (
    <label>
      <input type="checkbox" checked={on} onChange={fn} /> {l}
    </label>
  );
  const known = mode === 3 && o.knowledge === "Известное партии";
  const hidden = data.edges.filter((e) => e.hidden);
  return (
    <section ref={root} className={"wg ag page-fill" + (full ? " wg-full" : "")}>
      <div className="wg-top wg-row">
        <SectionHeading section="graph" compact>
          <NavIcon name="graph" />
          Связи приключений
        </SectionHeading>
        {controls}
        <div
          className="wg-find"
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) search("");
          }}
        >
          <input
            type="search"
            value={query}
            aria-label="Найти объект"
            placeholder="Найти объект…"
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") search("");
              if (e.key === "Enter" && lookup[0]) focusOn(lookup[0].key);
            }}
          />
          {query.trim() && (
            <div className="wg-results">{lookup.length ? lookup.map((n) => item(n, focusOn)) : "Нет результатов"}</div>
          )}
        </div>
        <button className="d-btn d-btn--primary" disabled={!node} onClick={() => add(sel)}>
          <NavIcon name="plus" />
          Связь
        </button>
      </div>
      <div className="wg-nav wg-row">
        {views.map((v, i) => (
          <button
            key={v}
            className="d-btn d-btn--ghost"
            disabled={i === 2 && !data.campaign}
            aria-pressed={mode === i}
            onClick={() => enter(i)}
          >
            <NavIcon name={i === 0 ? "center" : i === 1 ? "graph" : i === 2 ? "clock" : "search"} />
            {v}
          </button>
        ))}
        <span className="wg-space" />
        <button className="d-btn d-btn--ghost" onClick={() => show("filters")}>
          <NavIcon name="sliders" />
          Фильтры{o.omit.length ? " •" : ""}
        </button>
        <button className="d-btn d-btn--ghost" onClick={() => show("view")}>
          <NavIcon name="eye" />
          Вид
        </button>
      </div>
      <div className="wg-tools wg-row">
        <button
          className="d-btn d-btn--sm"
          disabled={!history.length}
          title="Назад"
          onClick={() => {
            setFuture([loc, ...future]);
            setLoc(history.at(-1)!);
            record(history.slice(0, -1));
            clear();
          }}
        >
          ←
        </button>
        <button
          className="d-btn d-btn--sm"
          disabled={!future.length}
          title="Вперёд"
          onClick={() => {
            record([...history, loc]);
            setLoc(future[0]);
            setFuture(future.slice(1));
            clear();
          }}
        >
          →
        </button>
        {path ? (
          <button className="d-btn" onClick={clear}>
            К графу
          </button>
        ) : mode === 0 ? (
          <>
            {select("Набор соседей", ["Всё", "По сюжету", "Кто и где", "Тайны и улики", "Что дальше"], o.group, (v) =>
              patch({ group: v }),
            )}
            {select("Направление", ["Оба направления", "Входящие", "Исходящие"], o.direction, (v) =>
              patch({ direction: v }),
            )}
            Шаги
            <div className="d-seg">
              {[1, 2, 3].map((d) => (
                <button key={d} aria-pressed={o.depth === d} onClick={() => patch({ depth: d, opened: [] })}>
                  {d}
                </button>
              ))}
            </div>
            <button className="d-btn d-btn--sm" aria-pressed={!!compare} onClick={() => multi(compare ? null : [])}>
              Сравнить
            </button>
          </>
        ) : mode === 1 ? (
          <>
            {select(
              "Детализация",
              ["Линии", "Приключения", "Сцены"],
              ["Линии", "Приключения", "Сцены"][o.detail],
              (v) =>
                patch({ detail: ["Линии", "Приключения", "Сцены"].indexOf(v), cross: false, opened: [], closed: [] }),
            )}
            {select("Состояние", ["В работе", "Активные", "Все линии"], o.lines, (v) => patch({ lines: v }))}
            <button
              className="d-btn d-btn--sm"
              aria-pressed={o.cross}
              onClick={() => patch({ cross: !o.cross, loose: false })}
            >
              Пересечения
            </button>
            <button
              className="d-btn d-btn--sm"
              aria-pressed={o.loose}
              onClick={() => patch({ loose: !o.loose, cross: false })}
            >
              Вне линий
            </button>
          </>
        ) : mode === 2 ? (
          <>
            <select
              className="d-select"
              aria-label="Период"
              value={o.period}
              onChange={(e) => patch({ period: +e.target.value })}
            >
              <option value="3">3 сессии</option>
              <option value="5">5 сессий</option>
              <option value="-1">Вся кампания</option>
              <option value="0">Период…</option>
            </select>
            {!o.period && (
              <>
                <input aria-label="С" type="date" value={o.start} onChange={(e) => patch({ start: e.target.value })} />
                <input aria-label="По" type="date" value={o.end} onChange={(e) => patch({ end: e.target.value })} />
              </>
            )}
            <select
              className="d-select"
              aria-label="Проследить линию"
              value={o.track}
              onChange={(e) => patch({ track: e.target.value })}
            >
              <option value="">Все линии</option>
              {g.ordered.map((n) => (
                <option value={n.key} key={n.key}>
                  {n.name}
                </option>
              ))}
            </select>
            {check("Планы", o.plans, () => patch({ plans: !o.plans }))}
            <button className="d-btn d-btn--sm" onClick={() => show("filters")}>
              Слои
            </button>
          </>
        ) : (
          <>
            {select("Знания партии", ["Все сведения", "Известное партии", "Что осталось узнать"], o.knowledge, (v) => {
              setPair([]);
              patch({ knowledge: v, audit: false, goal: "" });
            })}
            <select
              className="d-select"
              aria-label="Цель"
              value={o.goal}
              onChange={(e) => patch({ goal: e.target.value })}
            >
              <option value="">Все цели</option>
              {unique(g.edges.filter((e) => e.kind === "Указывает на").map((e) => e.b))
                .filter((k) => !known || g.map.get(k)?.marked)
                .map((k) => (
                  <option key={k} value={k}>
                    {g.map.get(k)?.name}
                  </option>
                ))}
            </select>
            <button
              className="d-btn d-btn--sm"
              aria-pressed={o.audit}
              onClick={() => {
                patch({ audit: !o.audit, knowledge: "Все сведения", goal: "" });
                display(true);
                setPair([]);
              }}
            >
              Проверить структуру
            </button>
          </>
        )}
        <span className="wg-space" />
        <button className="d-btn d-btn--sm" disabled={!node} onClick={openPath}>
          <NavIcon name="link" />
          Путь
        </button>
        {!side && (
          <button className="d-btn d-btn--sm" onClick={() => display(true)}>
            Панель
          </button>
        )}
      </div>
      {compare && (
        <div className="wg-row">
          {compare.length < 2 ? "Выберите несколько объектов" : common.length ? "Общие объекты" : "Нет общих соседей"}
          {common.map((k) => (
            <button className="d-btn d-btn--sm" key={k} onClick={() => focusOn(k)}>
              {g.map.get(k)?.name}
            </button>
          ))}
        </div>
      )}
      {!path && node && !visible.has(sel) && (
        <div className="ag-notice">
          {known ? "Объект не входит в известные сведения." : "«" + node.name + "» вне текущей выборки."}{" "}
          <button className="d-btn d-btn--sm" onClick={() => focusOn(sel)}>
            В окружение
          </button>
        </div>
      )}
      <div className="wg-work">
        <WorldCanvas
          key={view + version}
          mode={path ? "Путь" : "Окружение"}
          layout={m.layout}
          nodes={m.nodes}
          edges={m.edges}
          center={!mode && !path ? center : ""}
          selected={selected}
          muted={m.muted}
          headings={m.headings}
          pair={m.edges.find((e) => e.rows.some((r) => pair.includes(r.key)))?.key ?? ""}
          caption={(n) => {
            const x = g.map.get(keyOf(n.key))!;
            const clues =
              n.type === "t" && mode === 3 && !known ? g.at(x.key).filter((e) => e.kind === "Указывает на") : [];
            return (
              (x.legacy ? "Прежняя зацепка" : (labels[n.type] ?? n.type)) +
              (clues.length
                ? " · " + clues.filter((e) => g.map.get(e.a)?.marked).length + " из " + clues.length
                : status(x)
                  ? " · " + status(x)
                  : "")
            );
          }}
          open={m.open}
          extra={m.extra}
          expand={(k) =>
            patch({
              opened: m.open.includes(k) ? o.opened.filter((t) => t !== k) : [...o.opened, k],
              closed: m.open.includes(k) ? [...o.closed, k] : o.closed.filter((t) => t !== k),
            })
          }
          pick={(k, shift) => {
            if (compare || shift) multi(toggle(compare ?? [sel], keyOf(k)));
            else pick(k);
          }}
          selectEdge={(e) => {
            setPair(e.rows.map((r) => r.key));
            display(true);
            patch({ audit: false });
          }}
          connect={(a, b) => add(keyOf(a), b && keyOf(b))}
          labels={o.labels && (!mode || !!path)}
          grid
          portraits={false}
          position={pos}
          positions={current.points}
          pinned={new Set(current.pinned)}
          setPosition={(k, v) => setLayout({ ...current, points: { ...current.points, [k]: v } })}
          list={() => show("list")}
          full={() => maximize(!full)}
          fullscreen={full}
          camera={cameras.current[view]}
          rememberCamera={(zoom, pan) => {
            cameras.current[view] = { zoom, pan };
          }}
          empty={
            path
              ? "Подходящего пути нет"
              : !data.nodes.length
                ? "Здесь пока нет материалов"
                : mode === 2
                  ? "Нет встреч в выбранном периоде"
                  : mode === 3
                    ? "Нет подходящих улик и тайн"
                    : "Нет объектов в выборке"
          }
          reset={() => {
            patch(defaults);
            clear();
            clearCamera();
          }}
        />
        {side && node && (
          <aside className="wg-dock">
            <div className="wg-cap">
              {path ? "Поиск пути" : pair.length ? "Связь" : "Выбранный объект"}
              <button aria-label="Скрыть панель" onClick={() => display(false)}>
                <NavIcon name="close" />
              </button>
            </div>
            <div className="wg-content" key={sel + pair.join() + tab}>
              {path && !pair.length ? (
                <RouteDetails
                  g={g}
                  path={keys}
                  found={found}
                  idx={idx}
                  choose={choose}
                  forward={path.forward}
                  exit={clear}
                />
              ) : (
                <Details
                  g={g}
                  node={node}
                  known={known && !path ? visible : undefined}
                  occurrence={occ}
                  pair={relations}
                  tab={tab}
                  setTab={setTab}
                  pick={pick}
                  focus={focusOn}
                  edit={editor}
                  done={done}
                  openPath={openPath}
                  showAudit={o.audit && !path}
                  closeAudit={() => patch({ audit: false })}
                  canPin={!!picked}
                  pinned={current.pinned.includes(picked ?? "")}
                  pin={() => {
                    if (!picked) return;
                    const xy = pos.current?.(picked);
                    if (xy)
                      setLayout({
                        points: { ...current.points, [picked]: xy },
                        pinned: toggle(current.pinned, picked),
                      });
                  }}
                />
              )}
            </div>
          </aside>
        )}
      </div>
      {edit && <Editor draft={edit} g={g} url={endpoint + scope} done={done} close={() => editor(undefined)} />}
      {modal && (
        <Modal className="wg-modal" wide ariaLabel="Настройки графа" onClose={() => show("")}>
          {modal === "filters" ? (
            <>
              <h2>Фильтры · {views[mode]}</h2>
              <div className="wg-checks">
                {unique(data.nodes.map((n) => kind(n.key))).map((k) => (
                  <div key={k}>
                    {check(labels[k] ?? k, !o.omit.includes(k), () => patch({ omit: toggle(o.omit, k) }))}
                  </div>
                ))}
              </div>
              {mode === 2 && check("Без привязки к сессии", o.unknown, () => patch({ unknown: !o.unknown }))}
              {check("Упоминания", o.mentions, () => patch({ mentions: !o.mentions }))}
              <button className="d-btn" onClick={() => patch(defaults)}>
                Сбросить фильтры
              </button>
            </>
          ) : modal === "view" ? (
            <>
              <h2>Вид</h2>
              {check("Подписи связей в окружении и на пути", o.labels, () => patch({ labels: !o.labels }))}
              <button
                className="d-btn"
                onClick={() => {
                  setLayout({ points: {}, pinned: [] });
                  clearCamera();
                  show("");
                }}
              >
                Сбросить расположение в этом виде
              </button>
              <button className="d-btn" onClick={classic}>
                Прежний граф
              </button>
              {hidden.length > 0 && (
                <>
                  <h3>Скрытые связи исходного приключения</h3>
                  {hidden.map((e) => (
                    <button
                      key={e.id}
                      className="wg-item"
                      onClick={() => {
                        show("");
                        editor({ a: e.a, b: e.b, edge: e });
                      }}
                    >
                      {g.map.get(e.a)?.name} · {e.kind} · {g.map.get(e.b)?.name}
                    </button>
                  ))}
                </>
              )}
            </>
          ) : modal === "path" ? (
            <>
              <h2>Путь между объектами</h2>
              <div className="d-seg">
                <button aria-pressed={!forward} onClick={() => direct(false)}>
                  Любые связи
                </button>
                <button aria-pressed={forward} onClick={() => direct(true)}>
                  Возможный маршрут
                </button>
              </div>
              <Selector value={from} change={setFrom} label="Откуда" nodes={data.nodes} />
              <Selector value={to} change={setTo} label="Куда" nodes={data.nodes} />
              <button
                className="d-btn d-btn--primary"
                disabled={!from || !to || from === to}
                onClick={() => {
                  clear();
                  choose(0);
                  route({ a: from, b: to, forward });
                  delete cameras.current.route;
                }}
              >
                Найти путь
              </button>
            </>
          ) : (
            <>
              <h2>Объекты на графе</h2>
              <div>{data.nodes.filter((n) => visible.has(n.key)).map((n) => item(n, pick))}</div>
            </>
          )}
          <button className="d-btn" onClick={() => show("")}>
            Закрыть
          </button>
        </Modal>
      )}
    </section>
  );
}
