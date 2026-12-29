import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useResource } from "../../data/hooks";
import type { Campaign, Setting } from "../../types";
import { SectionHeading } from "../SectionHeading";
import { Modal } from "../Modal";
import { RelationsTab } from "../RelationsTab";
import { NavIcon } from "../NavIcons";
import { categories, origins } from "../relationModel";
import { RELATION_TONES } from "../../relations";
import type { LinkRow } from "@shared/relations";
import { WorldCanvas, Picture } from "./WorldCanvas";
import { Details } from "./Details";
import {
  bundle,
  canStart,
  defaults,
  editable,
  environment,
  filterRows,
  groups,
  loadLocal,
  mention,
  pair,
  paths,
  presets,
  storeLocal,
  views,
  type Edge,
  type Filters,
  type Node,
  type View,
  type World,
} from "./model";
import type { XY } from "./layout";
import "./world.css";

type Location = { scope: string; center: string };
const scopeOf = (world: World) =>
  world.campaign ? "campaign:" + world.campaign : world.setting ? "setting:" + world.setting : "personal";
const toggle = (keys: string[], k: string) => (keys.includes(k) ? keys.filter((n) => n !== k) : [...keys, k]);
const options = (nodes: Node[]) =>
  nodes.map((n) => (
    <option key={n.key} value={n.key}>
      {n.name} · {categories[n.type] ?? n.type}
    </option>
  ));
export function WorldGraph() {
  const [params, setParams] = useSearchParams();
  const settings = useResource<Setting[]>("/settings"),
    campaigns = useResource<Campaign[]>("/campaigns");
  const [saved] = useState(() => loadLocal<Location | null>("last", null));
  const focus = params.get("focus") ?? "";
  const camps = (campaigns.data ?? []).filter((c) => c.role !== "player"),
    worlds = settings.data ?? [];
  const last = camps
    .filter((c) => c.last_played_date)
    .sort((a, b) => String(b.last_played_date).localeCompare(String(a.last_played_date)))[0];
  const valid =
    saved &&
    (saved.scope === "personal" ||
      camps.some((c) => "campaign:" + c.id === saved.scope) ||
      worlds.some((s) => "setting:" + s.id === saved.scope));
  const explicit = params.has("campaign_id")
    ? "campaign:" + params.get("campaign_id")
    : params.has("setting_id")
      ? "setting:" + params.get("setting_id")
      : params.has("personal")
        ? "personal"
        : "";
  const fallback = last
    ? "campaign:" + last.id
    : worlds.length
      ? "setting:" + worlds[0].id
      : camps.length
        ? "campaign:" + camps[0].id
        : "personal";
  const scope = explicit || (!focus && valid ? saved.scope : fallback);
  const query =
    editable(focus) && !explicit
      ? "focus=" + encodeURIComponent(focus)
      : scope === "personal"
        ? "personal=1"
        : scope.replace(":", "=");
  const primary = useResource<World>(settings.data && campaigns.data ? "/entity-relations/world-graph?" + query : null);
  const fallbackSetting =
    !explicit && !focus && !valid && primary.data?.campaign && !primary.data.nodes.some((n) => n.type === "character")
      ? (primary.data.setting ?? worlds[0]?.id)
      : null;
  const overview = useResource<World>(
    fallbackSetting ? "/entity-relations/world-graph?setting=" + fallbackSetting : null,
  );
  const graph = fallbackSetting ? overview : primary;
  function choose(scope: string) {
    const [kind, id] = scope.split(":");
    setParams(kind === "personal" ? { personal: "1" } : { [kind + "_id"]: id });
  }
  function classic() {
    const next = new URLSearchParams(params);
    next.set("classic", "1");
    setParams(next);
  }
  if (graph.error || settings.error || campaigns.error)
    return (
      <div className="stack">
        <div className="error-banner">{graph.error || settings.error || campaigns.error}</div>
        <div className="row">
          <button
            className="d-btn"
            onClick={() => {
              graph.reload();
              settings.reload();
              campaigns.reload();
            }}
          >
            Повторить
          </button>
          <button className="d-btn" onClick={() => choose(fallback)}>
            Открыть доступный мир
          </button>
          <button className="d-btn" onClick={classic}>
            Прежний граф
          </button>
        </div>
      </div>
    );
  if (!graph.data) return <p>Загрузка связей…</p>;
  const world = graph.data;
  const center = focus || (!explicit && valid ? saved.center : "");
  const first = world.nodes.find((n) => n.key === center) ?? world.nodes.find((n) => n.type === "character");
  return (
    <Workspace
      key={scopeOf(world) + ":" + focus + ":" + params.get("depth")}
      world={world}
      settings={worlds}
      camps={camps}
      choose={choose}
      classic={classic}
      reload={graph.reload}
      initial={first?.key ?? ""}
      depth={Math.max(1, Math.min(3, Number(params.get("depth")) || 1))}
    />
  );
}

type Props = {
  world: World;
  settings: Setting[];
  camps: Campaign[];
  choose: (scope: string) => void;
  classic: () => void;
  reload: () => void;
  initial: string;
  depth: number;
};
type Editor = { self: string; initialPeer?: string; initialTarget?: Node; initialEdit?: LinkRow };
function Workspace({ world, settings, camps, choose, classic, reload, initial, depth }: Props) {
  const scope = scopeOf(world);
  const [mode, setMode] = useState<View>(initial ? "Окружение" : "Обзор"),
    [center, setCenter] = useState(initial);
  const [history, setHistory] = useState<string[]>([]),
    [future, setFuture] = useState<string[]>([]);
  const [steps, setSteps] = useState(depth),
    [open, setOpen] = useState<string[]>([]);
  const [filter, apply] = useState<Filters>(defaults),
    [hidden, hide] = useState<string[]>([]);
  const [grouped, groupBy] = useState(true),
    [group, setGroup] = useState("");
  const [from, start] = useState(initial),
    [to, end] = useState(""),
    [directed, direct] = useState(false),
    [route, pickRoute] = useState(0);
  const [modal, show] = useState(""),
    [editing, edit] = useState<Editor>(),
    [pending, wait] = useState("");
  const [selected, select] = useState<string[]>([]),
    [edgeKey, setEdge] = useState(""),
    [off, close] = useState(false);
  const [query, search] = useState(""),
    [full, fullscreen] = useState(false);
  const [labels, label] = useState(true),
    [portraits, picture] = useState(true),
    [grid, dots] = useState(true),
    [cross, all] = useState(false);
  const [changeType, changes] = useState("");
  const position = useRef<(key: string) => XY | undefined>(null);
  const [manual, move] = useState<Record<string, XY>>({});
  const layoutKey =
    "pins:" +
    scope +
    ":" +
    mode +
    ":" +
    (mode === "Окружение"
      ? center + ":" + steps
      : mode === "Обзор"
        ? group || String(grouped)
        : mode === "Путь"
          ? from + ":" + to + ":" + route
          : changeType);
  const [pins, setPins] = useState<Record<string, XY>>(() => loadLocal(layoutKey, {}));
  useEffect(() => {
    setPins(loadLocal(layoutKey, {}));
    move({});
  }, [layoutKey]);
  useEffect(() => storeLocal("last", { scope, center }), [scope, center]);
  useEffect(() => {
    if (!full || modal || editing) return;
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") fullscreen(false);
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [full, modal, editing]);
  const index = useMemo(() => new Map(world.nodes.map((n) => [n.key, n])), [world.nodes]);
  const list = useMemo(() => [...world.nodes].sort((a, b) => a.name.localeCompare(b.name, "ru")), [world.nodes]);
  const rows = useMemo(
    () =>
      filterRows(
        world,
        mode === "Изменения" ? { ...filter, status: changeType } : filter,
        new Set(hidden),
        mode === "Изменения",
        mode === "Окружение" ? center : "",
      ),
    [world, filter, hidden, mode, changeType, center],
  );
  const bundles = useMemo(() => bundle(rows), [rows]);
  const routes = useMemo(
    () => (mode === "Путь" ? paths(bundles, from, to, directed) : []),
    [bundles, mode, from, to, directed],
  );
  const current = Math.min(route, Math.max(0, routes.length - 1));
  const clustered = mode === "Обзор" && grouped;
  const clusters = useMemo(() => (clustered ? groups(index, rows) : null), [index, rows, clustered]);
  const groupNode = clusters?.nodes.get(group);
  const groupedView = !!clusters && !groupNode;
  const view = useMemo<{ keys: string[]; edges: Edge[]; extra?: Map<string, number> }>(() => {
    if (mode === "Окружение") return environment(bundles, center, steps, open, cross);
    if (mode === "Путь") {
      const keys = routes[current] ?? [];
      return { keys, edges: keys.slice(1).map((k, i) => bundles.find((e) => e.key === pair(k, keys[i]))!) };
    }
    if (clusters && !groupNode) return { keys: [...clusters.nodes.keys()], edges: clusters.edges };
    const members = new Set(groupNode?.members);
    const edges = groupNode ? bundles.filter((e) => members.has(e.from) || members.has(e.to)) : bundles;
    return { keys: [...new Set(edges.flatMap((e) => [e.from, e.to]))], edges };
  }, [mode, center, steps, cross, open, bundles, clusters, groupNode, routes, current]);
  const nodes = useMemo(
    () => view.keys.map((k) => (groupedView ? clusters?.nodes : index)?.get(k)).filter((n): n is Node => !!n),
    [view, groupedView, clusters, index],
  );
  const edge = view.edges.find((e) => e.key === edgeKey) ?? bundles.find((e) => e.key === edgeKey);
  const orphan = useMemo(() => {
    const active = new Set(world.rows.filter((r) => !mention(r) && !r.ended).flatMap((r) => [r.from, r.to]));
    return list.filter((n) => !active.has(n.key));
  }, [world.rows, list]);
  const [multi, setMulti] = useState(false);
  const clear = useCallback(() => {
    select([]);
    setEdge("");
    close(false);
    setMulti(false);
    show("");
    wait("");
  }, []);
  function reset() {
    clear();
    apply(defaults);
    hide([]);
    changes("");
    direct(false);
    pickRoute(0);
  }
  function enter(m: View) {
    clear();
    if (m === "Путь" && mode === "Окружение") {
      start(center);
      end("");
    }
    setMode(m);
    setOpen([]);
    setSteps(1);
    setGroup("");
    pickRoute(0);
    move({});
  }
  function focus(k: string, remember = true) {
    if (!index.has(k)) return;
    if (remember && center && center !== k) {
      setHistory([...history, center]);
      setFuture([]);
    }
    enter("Окружение");
    setCenter(k);
    select([k]);
    hide(hidden.filter((x) => x !== k));
    search("");
  }
  function pick(k: string, shift = false) {
    if (groupedView && clusters?.nodes.has(k)) {
      clear();
      setGroup(k);
      return;
    }
    if (multi || shift) {
      const keys = shift && !multi && selected.includes(k) ? selected : toggle(selected, k);
      setMulti(!!keys.length);
      select(keys);
      setEdge("");
      close(false);
      return;
    }
    clear();
    select([k]);
  }
  const selectEdge = useCallback(
    (e: Edge) => {
      clear();
      setEdge(e.key);
    },
    [clear],
  );
  function connect(a: string, b?: string, row?: LinkRow, details = false) {
    const self = canStart(world, a) ? a : b && canStart(world, b) ? b : "";
    if (!self && b) {
      show("unavailable");
      return;
    }
    if (!self) {
      wait(a);
      show("create");
      return;
    }
    const peer = self === a ? b : a;
    show("");
    wait("");
    edit({
      self,
      initialPeer: details ? peer : undefined,
      initialTarget: peer && !details ? index.get(peer) : undefined,
      initialEdit: row,
    });
  }
  function pin(k: string) {
    const saved = { ...pins };
    if (saved[k]) delete saved[k];
    else {
      const current = position.current?.(k);
      if (!current) return;
      saved[k] = current;
    }
    setPins(saved);
    storeLocal(layoutKey, saved);
  }
  const positions = useMemo(() => ({ ...manual, ...pins }), [manual, pins]);
  const lookup = query.trim()
    ? list.filter((n) => n.name.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 12)
    : [];
  const family = world.setting ? "setting:" + world.setting : world.campaign ? "none" : "personal";
  const without = camps.filter((c) => !c.setting_id);
  const familyCamps = camps.filter((c) => c.setting_id === world.setting);
  const active =
    filter.preset !== presets[0] ||
    filter.omit.length ||
    filter.tone ||
    filter.status ||
    filter.mentions ||
    filter.spots;
  const nodeList = (items: Node[], action: (n: Node) => void) => (
    <div className="wg-list">
      {items.map((n) => (
        <button key={n.key} className="wg-item" onClick={() => action(n)}>
          <Picture node={n} />
          <strong>{n.name}</strong>
          <small>{n.members ? "Объектов · " + n.members.length : categories[n.type]}</small>
        </button>
      ))}
    </div>
  );
  const empty =
    mode === "Путь"
      ? !from || !to
        ? "Выберите два объекта"
        : from === to
          ? "Выберите разные объекты"
          : "В этом срезе пути нет"
      : mode === "Изменения"
        ? "В этом срезе нет изменений"
        : "Нет подходящих связей";
  return (
    <section className={"wg page-fill" + (full ? " wg-full" : "")}>
      <div className="wg-top wg-row">
        <SectionHeading section="graph" compact>
          <NavIcon name="graph" />
          Связи миров
        </SectionHeading>
        <select
          aria-label="Сеттинг"
          className="d-select"
          value={family}
          onChange={(e) => choose(e.target.value === "none" ? "campaign:" + without[0].id : e.target.value)}
        >
          {settings.map((s) => (
            <option key={s.id} value={"setting:" + s.id}>
              {s.name}
            </option>
          ))}
          {!!without.length && <option value="none">Без сеттинга</option>}
          <option value="personal">Герои без кампании</option>
        </select>
        {family !== "personal" && (
          <select aria-label="Кампания" className="d-select" value={scope} onChange={(e) => choose(e.target.value)}>
            {world.setting && <option value={family}>Исходный мир</option>}
            {familyCamps.map((c) => (
              <option key={c.id} value={"campaign:" + c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
        <div
          className="wg-find"
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) search("");
          }}
        >
          <input
            type="search"
            placeholder="Найти объект…"
            aria-label="Найти объект"
            value={query}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") search("");
              if (e.key === "Enter" && lookup[0]) focus(lookup[0].key);
            }}
          />
          {query.trim() && (
            <div className="wg-results">
              {lookup.length ? nodeList(lookup, (n) => focus(n.key)) : "Нет результатов"}
            </div>
          )}
        </div>
        <button
          className="d-btn d-btn--primary"
          onClick={() => {
            wait("");
            show("create");
          }}
        >
          <NavIcon name="plus" />
          Связь
        </button>
      </div>
      <div className="wg-nav wg-row">
        {views.map((v) => (
          <button
            key={v}
            className="d-btn d-btn--ghost"
            disabled={(v === "Изменения" && !world.campaign) || (v === "Окружение" && !list.length)}
            aria-pressed={mode === v}
            onClick={() => (v === "Окружение" && !center ? show("center") : enter(v))}
          >
            <NavIcon name={({ Окружение: "center", Обзор: "graph", Путь: "link", Изменения: "clock" } as const)[v]} />
            {v}
          </button>
        ))}
        <span className="wg-space" />
        <button className="d-btn d-btn--ghost" onClick={() => show("filters")}>
          <NavIcon name="sliders" />
          Фильтры{active ? " •" : ""}
        </button>
        <button className="d-btn d-btn--ghost" onClick={() => show("view")}>
          <NavIcon name="eye" />
          Вид
        </button>
      </div>
      <div className="wg-tools wg-row">
        {mode === "Окружение" && (
          <>
            <button
              className="d-btn d-btn--sm"
              title="Назад"
              disabled={!history.length}
              onClick={() => {
                setFuture([...future, center]);
                setHistory(history.slice(0, -1));
                focus(history.at(-1)!, false);
              }}
            >
              <NavIcon name="arrowLeft" />
            </button>
            <button
              className="d-btn d-btn--sm"
              title="Вперёд"
              disabled={!future.length}
              onClick={() => {
                setHistory([...history, center]);
                setFuture(future.slice(0, -1));
                focus(future.at(-1)!, false);
              }}
            >
              <NavIcon name="arrowRight" />
            </button>
            <button className="d-btn d-btn--ghost wg-center" onClick={() => pick(center)}>
              {index.get(center)?.name}
            </button>
            <span className="wg-space" />
            Шаги
            <div className="d-seg">
              {[1, 2, 3].map((d) => (
                <button
                  key={d}
                  className={d === steps ? "active" : ""}
                  onClick={() => {
                    clear();
                    setSteps(d);
                    setOpen([]);
                  }}
                >
                  {d}
                </button>
              ))}
            </div>
          </>
        )}
        {mode === "Обзор" && (
          <>
            <select
              className="d-select"
              value={+grouped}
              aria-label="Группировка"
              onChange={(e) => {
                clear();
                groupBy(!!+e.target.value);
                setGroup("");
              }}
            >
              <option value="1">По группам</option>
              <option value="0">Все объекты</option>
            </select>
            {groupNode && (
              <>
                <button
                  className="d-btn d-btn--sm"
                  onClick={() => {
                    clear();
                    setGroup("");
                  }}
                >
                  ← Все группы
                </button>
                {groupNode.name}
              </>
            )}
            <span className="wg-space" />
            <button className="d-btn d-btn--sm" onClick={() => show("orphans")}>
              Без связей · {orphan.length}
            </button>
          </>
        )}
        {mode === "Путь" && (
          <>
            <select
              className="d-select"
              aria-label="Откуда"
              value={from}
              onChange={(e) => {
                clear();
                start(e.target.value);
                pickRoute(0);
              }}
            >
              <option value="">Откуда</option>
              {options(list)}
            </select>
            <button
              className="d-btn d-btn--sm"
              title="Поменять местами"
              onClick={() => {
                clear();
                start(to);
                end(from);
                pickRoute(0);
              }}
            >
              ⇄
            </button>
            <select
              className="d-select"
              aria-label="Куда"
              value={to}
              onChange={(e) => {
                clear();
                end(e.target.value);
                pickRoute(0);
              }}
            >
              <option value="">Куда</option>
              {options(list)}
            </select>
            <label>
              <input
                type="checkbox"
                checked={directed}
                onChange={() => {
                  clear();
                  direct(!directed);
                  pickRoute(0);
                }}
              />{" "}
              По стрелкам
            </label>
          </>
        )}
        {mode === "Изменения" && (
          <>
            <select
              className="d-select"
              aria-label="Изменения"
              value={changeType}
              onChange={(e) => {
                clear();
                changes(e.target.value);
              }}
            >
              <option value="">Все изменения</option>
              <option value="campaign">Добавленные</option>
              <option value="changed">Изменённые</option>
              <option value="ended">Завершённые</option>
            </select>
            <small>В сравнении с исходным миром</small>
          </>
        )}
        {!!hidden.length && (
          <button className="d-btn d-btn--sm" onClick={() => hide([])}>
            Вернуть скрытые · {hidden.length}
          </button>
        )}
        {off && (
          <button className="d-btn d-btn--sm" onClick={() => close(false)}>
            Подробности
          </button>
        )}
      </div>
      <div className="wg-work">
        <WorldCanvas
          key={layoutKey}
          nodes={nodes}
          edges={view.edges}
          mode={mode}
          center={mode === "Окружение" ? center : ""}
          selected={selected}
          pair={edgeKey}
          open={open}
          extra={view.extra ?? new Map()}
          expand={(k) => setOpen(toggle(open, k))}
          pick={pick}
          selectEdge={selectEdge}
          connect={connect}
          grid={grid}
          labels={labels}
          portraits={portraits}
          position={position}
          positions={positions}
          pinned={new Set(Object.keys(pins))}
          setPosition={(k, pos) => move((old) => ({ ...old, [k]: pos }))}
          list={() => show("list")}
          full={() => fullscreen(!full)}
          fullscreen={full}
          empty={empty}
          reset={reset}
        />
        {!off && (
          <Details
            {...{
              world,
              index,
              mode,
              nodes,
              edge,
              selected,
              center,
              groupedView,
              multi,
              connect,
              focus,
              pick,
              selectEdge,
              rows,
              route: current,
              routes,
              pin,
              pins,
            }}
            setRoute={(n) => {
              clear();
              pickRoute(n);
            }}
            dismiss={() => {
              clear();
              close(!edge && !selected.length);
            }}
            path={(a, b) => {
              enter("Путь");
              start(a);
              end(b ?? "");
            }}
            hide={(keys) => {
              clear();
              hide([...hidden, ...keys]);
            }}
            isolate={(keys) => {
              enter("Обзор");
              groupBy(false);
              hide(list.map((n) => n.key).filter((k) => !keys.includes(k)));
            }}
          />
        )}
      </div>
      {modal && (
        <Modal ariaLabel="Настройки графа" className="wg-modal" onClose={() => show("")}>
          {modal === "filters" && (
            <FilterForm
              filter={filter}
              campaign={!!world.campaign}
              changes={mode === "Изменения"}
              onApply={(f) => {
                clear();
                apply(f);
                pickRoute(0);
              }}
            />
          )}
          {modal === "view" && (
            <>
              <h2>Вид графа</h2>
              {(
                [
                  [labels, label, "Подписи связей"],
                  [portraits, picture, "Портреты"],
                  [grid, dots, "Точечная сетка"],
                  [cross, all, "Связи между соседями"],
                ] as const
              ).map(([v, set, t]) => (
                <label key={t}>
                  <input type="checkbox" checked={v} onChange={() => set(!v)} /> {t}
                </label>
              ))}
              <button
                className="d-btn"
                onClick={() => {
                  storeLocal(layoutKey, {});
                  setPins({});
                  move({});
                  show("");
                }}
              >
                Сбросить раскладку
              </button>
              <button className="d-btn" onClick={classic}>
                Прежний граф и раскладки
              </button>
              <button className="d-btn d-btn--primary" onClick={() => show("")}>
                Готово
              </button>
            </>
          )}
          {modal === "list" && (
            <>
              <h2>На холсте</h2>
              {nodeList(nodes, (n) => {
                show("");
                pick(n.key);
              })}
            </>
          )}
          {modal === "orphans" && (
            <>
              <h2>Без связей</h2>
              {orphan.length ? nodeList(orphan, (n) => focus(n.key)) : "У всех объектов есть связи."}
            </>
          )}
          {modal === "unavailable" && (
            <p>Для создания связи выберите хотя бы один объект с доступным редактором связей.</p>
          )}
          {modal === "center" && (
            <>
              <h2>Выберите центр графа</h2>
              {nodeList(list, (n) => focus(n.key))}
            </>
          )}
          {modal === "create" && (
            <>
              <h2>{pending ? "Связать с «" + index.get(pending)?.name + "»" : "Новая связь"}</h2>
              <p>Выберите профиль, из которого создать связь.</p>
              {list.some((n) => canStart(world, n.key))
                ? nodeList(
                    list.filter((n) => canStart(world, n.key)),
                    (n) => connect(n.key, pending || undefined),
                  )
                : "В этом мире ещё нет доступных профилей."}
            </>
          )}
        </Modal>
      )}
      {editing && (
        <RelationsTab
          {...editing}
          fromGraph
          campaign={world.campaign}
          onSaved={reload}
          onClose={() => edit(undefined)}
        />
      )}
    </section>
  );
}

function FilterForm({
  filter,
  campaign,
  changes,
  onApply,
}: {
  filter: Filters;
  campaign: boolean;
  changes: boolean;
  onApply: (f: Filters) => void;
}) {
  const [draft, set] = useState(filter);
  return (
    <>
      <h2>Фильтры</h2>
      <label>
        Набор связей
        <select className="d-select" value={draft.preset} onChange={(e) => set({ ...draft, preset: e.target.value })}>
          {presets
            .filter((t) => campaign || !["В фокусе", "Партия"].includes(t))
            .map((t) => (
              <option key={t}>{t}</option>
            ))}
        </select>
      </label>
      <div className="wg-checks">
        {Object.entries(categories).map(([k, t]) => (
          <label key={k}>
            <input
              type="checkbox"
              checked={!draft.omit.includes(k)}
              onChange={() => set({ ...draft, omit: toggle(draft.omit, k) })}
            />{" "}
            {t}
          </label>
        ))}
      </div>
      {!changes && (
        <label>
          Происхождение и статус
          <select className="d-select" value={draft.status} onChange={(e) => set({ ...draft, status: e.target.value })}>
            <option value="">Любые действующие</option>
            {Object.entries(origins).map(([k, t]) => (
              <option key={k} value={k}>
                {t}
              </option>
            ))}
            <option value="ended">Завершённые</option>
          </select>
        </label>
      )}
      <label>
        Тон отношений
        <select className="d-select" value={draft.tone} onChange={(e) => set({ ...draft, tone: e.target.value })}>
          <option value="">Любой</option>
          {RELATION_TONES.map((t) => (
            <option key={t.key} value={t.key}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        <input type="checkbox" checked={draft.spots} onChange={() => set({ ...draft, spots: !draft.spots })} />{" "}
        Отдельные точки и комнаты
      </label>
      {!changes && (
        <label>
          <input
            type="checkbox"
            checked={draft.mentions}
            onChange={() => set({ ...draft, mentions: !draft.mentions })}
          />{" "}
          Упоминания в тексте
        </label>
      )}
      <div className="wg-row">
        <button className="d-btn" onClick={() => onApply(defaults)}>
          Сбросить
        </button>
        <button className="d-btn d-btn--primary" onClick={() => onApply(draft)}>
          Применить
        </button>
      </div>
    </>
  );
}
