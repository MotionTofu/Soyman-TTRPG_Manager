import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import { useResource, write, useAfterWrite } from "../../data/hooks";
import { readResource } from "../../data/imperative";
import { NavIcon } from "../NavIcons";
import { Dialog, Tabs } from "./Controls";
import { useLibrary, makeBoard } from "./library";
import { useConfirm, usePrompt } from "../../hooks/useConfirm";
import { storeLocal, loadLocal } from "../worldGraph/model";
import {
  arcBoard,
  boardList,
  availableBoards,
  catalog,
  empty,
  place,
  template,
  templates,
  toggle,
  names,
  canonical,
  type Board,
  type Index,
  type Meta,
  type Saved,
} from "./model";
import { covers } from "./covers";
import { Workspace } from "./Workspace";
import "./studio.css";

const indexPath = "/canvas/index",
  metaPath = "/canvas/studio/index";
export function CanvasPage() {
  const [params] = useSearchParams(),
    ix = useResource<Index>(indexPath),
    meta = useResource<Meta[]>(metaPath);
  const list = useMemo(() => (ix.data ? boardList(ix.data) : []), [ix.data]);
  const arc = Number(params.get("arc")),
    free = Number(params.get("free_id")),
    campaign = Number(params.get("campaign")),
    setting = Number(params.get("setting"));
  const board = free
    ? list.find((x) => x.free === free)
    : arc
      ? arcBoard(arc, setting || list.find((b) => b.arc === arc)?.setting || 0, campaign)
      : params.get("view") === "map"
        ? list.find((x) => x.scope === (campaign ? "campaign:" + campaign : "setting:" + setting))
        : null;
  const scope = board?.scope;
  useEffect(() => {
    if (scope)
      storeLocal(
        "studio:recent",
        [scope, ...loadLocal<string[]>("studio:recent", []).filter((k) => k !== scope)].slice(0, 30),
      );
  }, [scope]);
  if (ix.error || meta.error) return <div className="error-banner">{ix.error || meta.error}</div>;
  if (!ix.data || !meta.data) return <p>Открываем доски…</p>;
  if (board)
    return (
      <Workspace
        key={board.scope}
        board={board}
        ix={ix.data}
        focus={params.get("focus") || ""}
        initial={params.get("panel") || ""}
      />
    );
  if (free || arc || params.get("view") === "map")
    return (
      <p>
        Доска недоступна. <Link to="/canvas">Все доски</Link>
      </p>
    );
  return <Library ix={ix.data} list={list} meta={meta.data} filter={setting} />;
}

function Library({ ix, list, meta, filter }: { ix: Index; list: Board[]; meta: Meta[]; filter: number }) {
  const navigate = useNavigate(),
    notify = useAfterWrite();
  const [tab, setTab] = useState(filter ? "Все доски" : "Моя работа"),
    [query, search] = useState(""),
    [type, setType] = useState(""),
    [grid, setGrid] = useState(true),
    [wizard, create] = useState(""),
    [error, fail] = useState("");
  const [promptDialog, prompt] = usePrompt(),
    [confirmDialog, confirm] = useConfirm();
  const upcoming = useResource<{
    id: number;
    number: number;
    campaign_id: number;
    name: string;
    date: string;
    live_mode: string;
  } | null>("/canvas/studio/next");
  const next = upcoming.data;
  const by = new Map(meta.map((x) => [x.scope, x]));
  const recent = loadLocal<string[]>("studio:recent", []);
  const catalogByScope = availableBoards(ix, list, meta);
  const ranked = Array.from(new Set([...recent, ...meta.map((m) => m.scope), ...list.map((b) => b.scope)]))
    .map((id) => catalogByScope.get(id))
    .filter((b): b is Board => !!b && (!filter || b.setting === filter));
  const kind = (b: Board) => by.get(b.scope)?.kind || b.kind;
  const match = ranked.filter(
    (b) =>
      (!type || kind(b) === type) &&
      [b.name, b.info, by.get(b.scope)?.titles].join(" ").toLowerCase().includes(query.toLowerCase()),
  );
  async function act(b: Board, a: string) {
    try {
      if (a === "pin") {
        const path = "/canvas/studio/boards/" + b.scope;
        const prev = await readResource<Saved>(path, { fresh: true });
        const doc = prev.document || empty(b.kind);
        await write.put(path, { revision: prev.revision, document: { ...doc, pinned: !doc.pinned } });
      } else if (a === "name") {
        const name = await prompt({ title: "Переименовать доску", message: "Название", defaultValue: b.name });
        if (!name?.trim()) return;
        await write.put("/canvas/free-boards/" + b.free, { name: name.trim() });
      } else if (
        await confirm({
          title: "В архив",
          message: "Убрать «" + b.name + "» в архив? Материалы останутся на месте.",
          confirmLabel: "В архив",
        })
      )
        await write.del("/canvas/free-boards/" + b.free);
      notify([{ path: "/canvas" }]);
    } catch (e) {
      fail(String(e));
    }
  }
  function card(b: Board, i: number) {
    const pinned = !!by.get(b.scope)?.pinned;
    return (
      <article className="cs-cover" key={b.scope}>
        <Link to={"/canvas" + b.url}>
          <div className="cs-pic">
            <img src={covers[(i + 1) % 5]} alt="" />
            <span>{kind(b)}</span>
          </div>
          <b>{b.name}</b>
          <small>{b.info}</small>
        </Link>
        <button
          className="cs-fav cs-icon"
          aria-label={pinned ? "Открепить" : "Закрепить"}
          aria-pressed={pinned}
          onClick={() => act(b, "pin")}
        >
          <NavIcon name="star" />
        </button>
        {b.free && tab === "Все доски" && (
          <div className="cs-row">
            <button onClick={() => act(b, "name")}>Переименовать</button>
            <button onClick={() => act(b, "archive")}>В архив</button>
          </div>
        )}
      </article>
    );
  }
  const prep = next && meta.find((m) => m.session === next.id),
    open = ranked.find((b) => b.scope === prep?.scope);
  return (
    <section className="cs-home">
      <div className="cs-row">
        <h1>Холст</h1>
        <button className="d-btn d-btn--primary" onClick={() => create("new")}>
          <NavIcon name="plus" />
          Создать доску
        </button>
      </div>
      <Tabs values={["Моя работа", "Все доски", "Заготовки"]} value={tab} change={setTab} />
      {error && <div className="error-banner">{error}</div>}
      {tab === "Моя работа" ? (
        <>
          <div className="cs-row">
            <h3>Продолжить работу</h3>
            <button onClick={() => setTab("Все доски")}>Все доски →</button>
          </div>
          <div className="cs-grid">{ranked.slice(0, 3).map(card)}</div>
          {!ranked.length && <p>Начните с чистой доски или выберите заготовку.</p>}
          {next && (
            <>
              <h3>{next.live_mode ? "Идёт встреча" : "Ближайшая игра"}</h3>
              <div className="cs-next cs-row">
                <strong>{String(next.number).padStart(2, "0")}</strong>
                <div>
                  <b>{next.name}</b>
                  <small>
                    Сессия №{next.number} · {next.date}
                  </small>
                </div>
                <Link className="d-btn" to={"/sessions/" + next.id}>
                  План
                </Link>
                {open ? (
                  <Link className="d-btn" to={"/canvas" + open.url + "&panel=plan"}>
                    Открыть подготовку
                  </Link>
                ) : (
                  <button className="d-btn" onClick={() => create("soon")}>
                    Подготовить
                  </button>
                )}
              </div>
            </>
          )}
          {["Закреплённые", "Недавние"].map((t, i) => {
            const rest = ranked
              .slice(3)
              .filter((b) => !!by.get(b.scope)?.pinned === !i)
              .slice(0, i ? 7 : undefined);
            return rest.length ? (
              <section key={t}>
                <h3>{t}</h3>
                <div className="cs-grid cs-list">{rest.map(card)}</div>
              </section>
            ) : null;
          })}
        </>
      ) : tab === "Заготовки" ? (
        <div className="cs-grid">
          {Object.keys(templates).map((t, i) => (
            <button className="cs-cover" key={t} onClick={() => create("tpl:" + t)}>
              <div className="cs-pic">
                <img src={covers[(i + 1) % 5]} alt="" />
              </div>
              <b>{t}</b>
              <small>Создать по образцу</small>
            </button>
          ))}
        </div>
      ) : (
        <>
          <div className="cs-row">
            <input
              type="search"
              placeholder="Поиск по доскам и карточкам"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <select aria-label="Вид доски" value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">Все виды</option>
              {Array.from(new Set(ranked.map(kind))).map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <button onClick={() => setGrid(!grid)}>{grid ? "Список" : "Плитки"}</button>
          </div>
          <div className={"cs-grid" + (grid ? "" : " cs-list")}>{match.map(card)}</div>
          {!match.length && <p>Ничего не найдено</p>}
        </>
      )}
      {wizard === "new" ? (
        <Dialog title="Создать доску" close={() => create("")}>
          {["Пустая доска", "Приключение", "Подготовка сессии", "Сюжетная линия", "Из материалов", "По заготовке"].map(
            (x) => (
              <button
                className="cs-option"
                key={x}
                onClick={() => {
                  if (x === "По заготовке") {
                    create("");
                    setTab("Заготовки");
                  } else create(x);
                }}
              >
                {x} <span>→</span>
              </button>
            ),
          )}
        </Dialog>
      ) : (
        wizard && (
          <Wizard
            ix={ix}
            which={wizard === "soon" ? "Подготовка сессии" : wizard}
            start={wizard === "soon" ? next : null}
            close={() => create("")}
            done={(url) => {
              notify([{ path: "/canvas" }, { path: "/story" }]);
              navigate(url);
            }}
          />
        )
      )}
      {promptDialog}
      {confirmDialog}
    </section>
  );
}

function Wizard({
  ix,
  which,
  start,
  done,
  close,
}: {
  ix: Index;
  which: string;
  start?: { id: number; campaign_id: number } | null;
  done: (url: string) => void;
  close: () => void;
}) {
  const isTemplate = which.startsWith("tpl:"),
    prep = which === "Подготовка сессии",
    line = which === "Сюжетная линия",
    adv = which === "Приключение";
  const campaigns = ix.campaigns.filter((c) => !(prep || line) || c.role !== "player");
  const [owner, setOwner] = useState(
    start
      ? "campaign:" + start.campaign_id
      : (prep || line) && campaigns.length
        ? "campaign:" + campaigns[0].id
        : adv && ix.all_settings.length
          ? "setting:" + ix.all_settings[0].id
          : "",
  );
  const [title, name] = useState(isTemplate ? which.slice(4) : which === "Пустая доска" ? "Новая доска" : which),
    [session, choose] = useState(start?.id || 0),
    [picked, pick] = useState<string[]>([]),
    [query, search] = useState(""),
    [busy, setBusy] = useState(false),
    [error, fail] = useState("");
  const [t, n] = owner.split(":"),
    campaign = t === "campaign" ? Number(n) : 0,
    setting = campaign ? ix.campaigns.find((c) => c.id === campaign)?.setting_id || 0 : Number(n) || 0;
  const { graph, world, materials } = useLibrary(
    campaign,
    setting,
    campaigns.find((c) => c.id === campaign)?.role === "player",
  );
  const lib = catalog(graph.data, world.data, materials.data);
  const candidates = Array.from(lib.items.values()).filter(
    (c) => (!line || c.type === "line") && c.name.toLowerCase().includes(query.toLowerCase()),
  );
  const meeting = materials.data?.sessions.find((x) => x.id === session);
  const [mode, change] = useState("Новая");
  async function save() {
    if (busy || !title.trim()) return;
    setBusy(true);
    try {
      if (adv) {
        const a = await write.post<{ id: number }>("/story/arcs", {
          setting_id: setting,
          name: title.trim(),
          kind: "adventure",
        });
        done("/canvas" + arcBoard(a.id, setting, 0).url);
        return;
      }
      const d = isTemplate ? template(which.slice(4)) : empty(which === "Пустая доска" ? "Свободная" : which);
      d.session = session || null;
      let ids = picked;
      if (prep && session) {
        const plan = await readResource<{ ids: number[] }>("/sessions/" + session + "/planned", { fresh: true });
        d.plan = plan.ids.map((i) => canonical("scene:" + i, graph.data));
        ids = [...d.plan, ...ids];
      }
      if (line)
        ids = [
          ...ids,
          ...lib.wires
            .filter((r) => (picked.includes(r.a) || picked.includes(r.b)) && lib.items.has(r.a) && lib.items.has(r.b))
            .map((r) => (picked.includes(r.a) ? r.b : r.a)),
        ];
      place(d, Array.from(new Set(ids)), {});
      done(await makeBoard(title.trim(), owner, d));
    } catch (e) {
      fail(String(e));
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={isTemplate ? "По заготовке" : which}
      close={() => {
        if (!busy) close();
      }}
    >
      <label>
        Привязка
        <select
          value={owner}
          onChange={(e) => {
            setOwner(e.target.value);
            choose(0);
            pick([]);
          }}
        >
          {!adv && <option value="">Без привязки</option>}
          {!adv &&
            campaigns.map((c) => (
              <option key={c.id} value={"campaign:" + c.id}>
                Кампания · {c.name}
              </option>
            ))}
          {ix.all_settings.map((c) => (
            <option key={c.id} value={"setting:" + c.id}>
              Сеттинг · {c.name}
            </option>
          ))}
        </select>
      </label>
      {adv && <Tabs values={["Новая", "Открыть существующее"]} value={mode} change={change} />}
      {mode === "Новая" ? (
        <>
          <label>
            Название
            <input value={title} onChange={(e) => name(e.target.value)} maxLength={180} />
          </label>
          {prep && (
            <label>
              Встреча
              <select value={session} onChange={(e) => choose(Number(e.target.value))}>
                <option value={0}>Черновик без даты</option>
                {materials.data?.sessions
                  .filter((s) => s.status === "planned" || s.live_mode)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      №{s.number} · {s.date} · {s.title}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {meeting && <small>Добавятся сцены из текущего плана. Его состав не изменится.</small>}
          {(line || which === "Из материалов" || prep) && (
            <>
              <input
                type="search"
                placeholder={line ? "Найти сюжетную линию" : "Добавить материалы"}
                value={query}
                onChange={(e) => search(e.target.value)}
              />
              <div className="cs-picker">
                {candidates.slice(0, 150).map((c) => (
                  <label key={c.id}>
                    <input
                      type={line ? "radio" : "checkbox"}
                      checked={picked.includes(c.id)}
                      onChange={() => pick(line ? [c.id] : toggle(picked, c.id))}
                    />
                    {c.name} · {names[c.type]}
                  </label>
                ))}
                {!candidates.length && <p>{line ? "Выберите кампанию с сюжетными линиями" : "Нет совпадений"}</p>}
              </div>
            </>
          )}
          {(error || graph.error || materials.error) && (
            <p className="error-banner">{error || graph.error || materials.error}</p>
          )}
          <footer className="cs-row">
            <button className="d-btn" onClick={close} disabled={busy}>
              Отмена
            </button>
            <button
              className="d-btn d-btn--primary"
              disabled={
                busy || !title.trim() || (adv && !setting) || (line && !picked.length) || (!!session && !meeting)
              }
              onClick={save}
            >
              Создать
            </button>
          </footer>
        </>
      ) : (
        ix.settings
          .find((s) => s.id === setting)
          ?.adventures.map((a) => (
            <Link className="cs-option" key={a.id} to={"/canvas" + arcBoard(a.id, setting, 0).url}>
              {a.name}
            </Link>
          ))
      )}
    </Dialog>
  );
}
