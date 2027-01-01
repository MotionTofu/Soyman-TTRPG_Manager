import { useState, useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { addToBag, removeFromBag, useBag } from "../bag";
import { api } from "../api/client";
import { useCurrentUser } from "../api/currentUser";
import { dataKeys } from "../data/entities";
import { useResource } from "../data/hooks";
import { openSecondWindow } from "../electronApi";
import { mediaUrl, type MediaTab } from "./routes";
import { Home, Setup } from "./Home";
import { Assign, Button, Dialog, Picker, Project, Row, Select, Tile } from "./Controls";
import { Import } from "./Import";
import { Editor } from "./Editor";
import { Detail } from "./Detail";
import { RelinkModal } from "../components/RelinkModal";
import type { MissingFile } from "../sound/types";
import { ResourceCatalog } from "./ResourceCatalog";
import { Storage } from "./Storage";
import {
  names,
  create,
  editable,
  empty,
  matches,
  metaOf,
  model,
  toggle,
  unique,
  type Card,
  type Doc,
  type Catalog,
  type Kind,
  type NewKind,
  type Stored,
  type Workspace,
} from "./model";
import "./workspace.css";

const kinds: Partial<Record<MediaTab, Kind[]>> = {
  gallery: ["image", "variant", "album"],
  sound: ["audio", "playlist", "set", "effects", "battle"],
  handouts: ["handout", "section", "article"],
  views: ["composition"],
  cutscenes: ["cutscene"],
  productions: ["production"],
  collections: ["collection"],
};
const labels: Partial<Record<Kind, string>> = {
  audio: "Аудиотека",
  playlist: "Плейлисты",
  set: "Наборы",
  effects: "Эффекты",
  battle: "Боевые темы",
  image: "Изображения",
  variant: "Варианты",
  album: "Альбомы",
  section: "Прежняя выдача",
  article: "Статьи",
  handout: "Раздатки",
};
const available = [
  "playlist",
  "effects",
  "album",
  "handout",
  "composition",
  "production",
  "collection",
  "variant",
] as const;
const presets: Partial<Record<NewKind, string[]>> = {
  handout: ["Письмо", "Газетная статья", "Служебная записка"],
  production: ["Локация", "Погоня", "Конфликт"],
  composition: ["Фон и портрет", "Туман", "Тревога"],
};
function draft(t: NewKind, ids: string[], project: string, template?: number) {
  const v = create(
    t,
    template == null ? "" : presets[t]?.[template],
    ids.map((key) => ({ key })),
    project,
  );
  if (template != null) {
    if (t === "handout") v.mode = ["", "news", "type"][template];
    if (t === "production")
      v.states = [
        ["Исследование", "Разговор", "Тревога", "Обвал", "После обвала"],
        ["Старт", "Погоня", "Отрыв"],
        ["Переговоры", "Бой", "Развязка"],
      ][template];
    if (t === "composition") {
      v.effect = ["", "fog", "alert"][template];
      v.motion = template === 1;
    }
  }
  return v;
}
export function MediaWorkspace({ tab }: { tab: MediaTab }) {
  const workspace = useResource<Workspace>("/media"),
    catalog = useResource<Catalog>("/media/catalog");
  if (workspace.error || catalog.error) return <p role="alert">{workspace.error || catalog.error}</p>;
  if (!workspace.data || !catalog.data) return <p>Открываем Медиатеку…</p>;
  return <Browser key={tab} tab={tab} data={workspace.data} catalog={catalog.data} />;
}
function Browser({ data, catalog, tab }: { data: Workspace; catalog: Catalog; tab: MediaTab }) {
  const cache = useQueryClient(),
    { user } = useCurrentUser(),
    [params, setParams] = useSearchParams();
  const bag = useBag();
  const d = useMemo(() => data.document || empty(), [data.document]),
    m = useMemo(
      () =>
        model(
          {
            ...d,
            bag: unique([
              ...d.bag.filter((k) => !k.startsWith("resource:")),
              ...bag.items.filter((i) => i.type === "resource").map((i) => "resource:" + i.id),
            ]),
          },
          catalog,
        ),
      [d, catalog, bag.items],
    );
  const [q, query] = useState(params.get("search") || ""),
    [filter, filters] = useState(false),
    [only, limit] = useState(false),
    [global, scope] = useState(false),
    [tag, tags] = useState(""),
    [folder, folders] = useState(""),
    [sort, order] = useState(""),
    [flag, show] = useState(""),
    [kind, type] = useState(""),
    [list, style] = useState(tab === "sound"),
    [n, more] = useState(36);
  const [dialog, modal] = useState(""),
    [path, trail] = useState<string[]>(params.get("card") ? [params.get("card")!] : []),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [message, notify] = useState(""),
    [draftCard, edit] = useState<Stored>(),
    [selected, pick] = useState<string[]>([]),
    [subset, subsetOf] = useState<string[]>(),
    [target, to] = useState(""),
    [batchTag, setTag] = useState(""),
    [batchFolder, setFolder] = useState(""),
    [undo, remember] = useState<Doc>();
  const special = tab === "storage";
  const local = !!user?.isAdmin && ["localhost", "127.0.0.1"].includes(location.hostname);
  const lost = useResource<MissingFile[]>(local && special ? "/files/missing" : null),
    [repair, relink] = useState<MissingFile>();
  const meeting =
    Number(params.get("meeting")) ||
    catalog.meetings.find(
      (s) =>
        !d.project ||
        d.project === "campaign:" + s.campaign_id ||
        catalog.projects.find((x) => x.key === "campaign:" + s.campaign_id)?.parent === d.project,
    )?.id ||
    0;
  const current = m.find(path[path.length - 1]);
  const group = kinds[tab] || [];
  const page =
    tab === "overview" && !filter && !q && !subset && !flag && !params.has("meeting") && !params.has("board");
  const base = params.has("meeting")
    ? m.resolve(m.meeting(meeting))
    : params.has("board")
      ? m.resolve(d.links.filter((l) => l.board === Number(params.get("board"))).map((l) => l.key))
      : subset
        ? m.resolve(subset)
        : flag === "archive"
          ? m.resolve(d.archive)
          : m.all;
  const catalogList = base.filter(
    (c) =>
      (!group.length || global || subset || group.includes(c.kind)) &&
      (!kind || c.kind === kind) &&
      (!only || m.project(c)) &&
      matches(c, q) &&
      (!tag || matches(c, "#" + tag)) &&
      (!folder || c.folder === folder) &&
      (!flag ||
        flag === "archive" ||
        (flag === "missing"
          ? !!m.issue(c.key)
          : flag === "ready"
            ? !m.issue(c.key)
            : flag === "free"
              ? !m.links.some((l) => l.key === c.key)
              : flag === "external"
                ? c.external
                : flag === "loose"
                  ? !c.tags && !c.folder
                  : m.doc[flag as "favorites" | "bag" | "recent" | "pins"].includes(c.key))),
  );
  const shown = catalogList.sort((a, b) =>
    flag === "recent"
      ? d.recent.indexOf(a.key) - d.recent.indexOf(b.key)
      : sort === "name"
        ? a.name.localeCompare(b.name, "ru")
        : sort === "uses"
          ? m.links.filter((l) => l.key === b.key).length - m.links.filter((l) => l.key === a.key).length
          : Number(m.project(b)) - Number(m.project(a)),
  );
  async function save(p: Partial<Doc>, done?: () => void) {
    if (busy) return;
    wait(true);
    fail("");
    notify("");
    try {
      const result = await api.put<Workspace>("/media", { revision: data.revision, document: { ...d, ...p } });
      cache.setQueryData(dataKeys.resource("/media"), result);
      notify("Сохранено");
      done?.();
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  const close = () => {
    modal("");
    fail("");
  };
  function clear() {
    pick([]);
    close();
  }
  function open(c: Card) {
    trail([...path, c.key]);
    if (!busy && d.recent[0] !== c.key) void save({ recent: unique([c.key, ...d.recent]).slice(0, 30) });
  }
  function reset() {
    subsetOf(undefined);
    type("");
    tags("");
    folders("");
    query("");
    show("");
    scope(false);
    limit(false);
    filters(false);
    pick([]);
    more(36);
    if (params.has("meeting") || params.has("board") || params.has("search")) setParams({ tab });
  }
  function act(a: string, keys: string[]) {
    if (a === "bag") {
      for (const key of keys.filter((k) => k.startsWith("resource:"))) {
        const id = Number(key.split(":")[1]),
          item = bag.items.find((i) => i.type === "resource" && i.id === id);
        if (item && keys.length === 1) removeFromBag(item);
        else if (!item) addToBag({ type: "resource", id, title: m.find(key)?.name || key });
      }
      keys = keys.filter((k) => !k.startsWith("resource:"));
      if (!keys.length) {
        clear();
        return;
      }
    }
    if (["favorites", "pins", "bag", "archive"].includes(a)) {
      const k = a as "favorites" | "pins" | "bag" | "archive";
      void save({ [k]: keys.length === 1 ? toggle(d[k], keys[0]) : unique([...d[k], ...keys]) }, () => {
        if (k === "archive") trail([]);
        clear();
      });
    } else if (a === "variant") {
      const source = m.find(keys[0]);
      edit({
        ...draft("variant", keys, d.project || source?.project || ""),
        name: (source?.name || "Изображение").slice(0, 285) + " · вариант",
      });
    } else {
      pick(keys);
      modal(a);
      to("");
    }
  }
  function store(c: Stored) {
    const cards = d.cards.some((x) => x.key === c.key)
      ? d.cards.map((x) => (x.key === c.key ? c : x))
      : [c, ...d.cards];
    void save(
      {
        cards,
        metadata: d.metadata.map((x) =>
          x.key === c.key ? { ...x, note: c.note, folder: c.folder, project: c.project, tags: c.tags } : x,
        ),
        recent: unique([c.key, ...d.recent]).slice(0, 30),
      },
      () => {
        edit(undefined);
        clear();
        trail([c.key]);
      },
    );
  }
  function setProject(project: string) {
    void save({ project, layout: d.contextLayouts.find((l) => l.project === project)?.index ?? d.layout });
  }
  function choose(a: string) {
    reset();
    show(a);
    scope(true);
  }
  function createType(t: NewKind, i?: number) {
    edit(draft(t, selected, d.project, i));
    close();
  }
  function batch() {
    const changed = m.resolve(selected).map((c) => ({
      ...metaOf(c),
      tags: unique((c.tags + " " + batchTag).trim().split(/\s+/)).join(" "),
      folder: batchFolder || c.folder,
    }));
    void save({ metadata: [...d.metadata.filter((x) => !selected.includes(x.key)), ...changed] }, () => {
      remember(d);
      setTag("");
      setFolder("");
      clear();
    });
  }
  const native =
    tab === "gallery"
      ? "Галерея и импорт"
      : tab === "sound"
        ? "Редактор звуков"
        : tab === "cutscenes"
          ? "Мастерская катсцен"
          : "";
  const filtered = !!(q || tag || flag || folder || kind || subset || params.has("meeting") || params.has("board"));
  return (
    <div className="mt-root stack">
      <Row>
        <Link className="d-btn" to={mediaUrl("storage")}>
          Хранилище
        </Link>
        <Button onClick={() => modal("import")}>Импорт</Button>
        <Button active onClick={() => modal("new")}>
          + Создать
        </Button>
      </Row>
      <Row>
        <input
          className="mt-search"
          aria-label="Поиск материалов"
          placeholder="Найти изображение, музыку, раздатку…"
          type="search"
          value={q}
          onChange={(e) => {
            query(e.target.value);
            more(36);
          }}
        />
        <Button active={filter} onClick={() => filters(!filter)}>
          Фильтры
        </Button>
        <Button active={flag === "favorites"} onClick={() => choose("favorites")}>
          ★ Избранное
        </Button>
        <Button onClick={() => choose("recent")}>История</Button>
        <Button onClick={() => choose("bag")}>Мешок · {m.doc.bag.length}</Button>
      </Row>
      <Row>
        <Project m={m} value={d.project} set={setProject} />
        {d.project && (
          <Button
            active={only}
            onClick={() => {
              limit(!only);
              filters(true);
            }}
          >
            {only ? "Только проект" : "Сначала проект"}
          </Button>
        )}
        {page && (
          <>
            <Select
              label="Раскладка"
              value={String(d.layout)}
              set={(v) => void save({ layout: +v })}
              options={d.layouts.map((l, i) => [String(i), l.name])}
            />
            <Button onClick={() => modal("setup")}>Настроить</Button>
          </>
        )}
        {native && (
          <Link className="d-btn" to={mediaUrl(tab, "native=1")}>
            {native} ↗
          </Link>
        )}
        {tab === "sound" && <Button onClick={() => openSecondWindow("/sound-console")}>Звуковой пульт ↗</Button>}
        {filtered && <Button onClick={reset}>Сбросить</Button>}
      </Row>
      {error && <p role="alert">{error}</p>}
      {message && <small role="status">{message}</small>}
      {(params.has("meeting") || params.has("board")) && (
        <Button active onClick={() => modal("bind")}>
          + Выбрать материалы
        </Button>
      )}
      {dialog === "bind" && (
        <Picker m={m} close={close} apply={(keys) => act(params.has("board") ? "board" : "meeting", keys)} />
      )}
      {page ? (
        <Home
          m={m}
          meeting={meeting}
          open={open}
          more={subsetOf}
          action={(k) => {
            if (k === 2) modal("pick");
            else if (k === 4) openSecondWindow("/sound-console");
            else setParams({ tab: "storage" });
          }}
        />
      ) : (
        <>
          {special && (
            <>
              <Row>
                <Button onClick={() => show("")}>Все файлы</Button>
                <Button onClick={() => show("missing")}>
                  Восстановление · {m.all.filter((c) => c.missing).length}
                </Button>
                <Button onClick={() => show("external")}>Внешние</Button>
                <Button onClick={() => show("free")}>Вне встреч</Button>
                <Button onClick={() => show("archive")}>Архив</Button>
              </Row>
              <Storage m={m} meeting={meeting} local={local} />
              {local && lost.data?.length ? (
                <details open={flag === "missing"}>
                  <summary>Найти потерянные файлы · {lost.data.length}</summary>
                  <Row>
                    {lost.data.map((f) => (
                      <Button key={f.resource_id} onClick={() => relink(f)}>
                        {f.name}
                      </Button>
                    ))}
                  </Row>
                </details>
              ) : null}
              {repair && (
                <RelinkModal
                  target={repair}
                  onClose={() => relink(undefined)}
                  onDone={() => {
                    lost.reload();
                    void cache.invalidateQueries({ queryKey: dataKeys.resource("/media/catalog") });
                  }}
                />
              )}
              {local && (
                <details>
                  <summary>Источники, проверка и объединение дубликатов</summary>
                  <ResourceCatalog />
                </details>
              )}
            </>
          )}
          {!!group.length && (
            <Row>
              <Button
                active={!kind && !global}
                onClick={() => {
                  type("");
                  scope(false);
                }}
              >
                Все
              </Button>
              {group.map((k) => (
                <Button
                  active={kind === k}
                  key={k}
                  onClick={() => {
                    type(k);
                    scope(false);
                  }}
                >
                  {labels[k] || names[k]}
                </Button>
              ))}
              <Button
                active={global}
                onClick={() => {
                  scope(!global);
                  type("");
                }}
              >
                Искать везде
              </Button>
            </Row>
          )}
          {filter && (
            <div className="mt-item stack">
              <Row>
                <Select
                  label="Тип"
                  value={kind}
                  set={(v) => {
                    type(v);
                    scope(true);
                  }}
                  options={[["", "Все типы"], ...Object.entries(names)]}
                />
                <Select
                  label="Тег"
                  value={tag}
                  set={tags}
                  options={[
                    ["", "Все теги"],
                    ...unique(m.all.flatMap((c) => c.tags.split(/[ ,]+/)))
                      .filter(Boolean)
                      .sort(),
                  ]}
                />
                <Select
                  label="Папка"
                  value={folder}
                  set={folders}
                  options={[["", "Все папки"], ...unique(m.all.map((c) => c.folder).filter(Boolean)).sort()]}
                />
                <Select
                  label="Статус"
                  value={flag}
                  set={show}
                  options={[
                    ["", "Все статусы"],
                    ["ready", "Готово"],
                    ["missing", "Требует внимания"],
                    ["loose", "Неразобранное"],
                    ["free", "Вне встреч"],
                    ["archive", "Архив"],
                    ["bag", "Мешок"],
                    ["pins", "Под рукой"],
                    ["favorites", "Избранное"],
                    ["recent", "История"],
                    ["external", "Внешние"],
                  ]}
                />
              </Row>
              <Row>
                <Button
                  disabled={!q.trim()}
                  onClick={() => void save({ searches: unique([q, ...d.searches]).slice(0, 30) })}
                >
                  Сохранить запрос
                </Button>
                <Button
                  disabled={!q.trim() && !tag && !kind}
                  onClick={() =>
                    edit({
                      ...draft("collection", [], d.project),
                      query: [q, tag && "#" + tag, kind && "тип:" + names[kind as Kind]].filter(Boolean).join(" "),
                      mode: "auto",
                    })
                  }
                >
                  Автоподборка
                </Button>
                {d.searches.map((s) => (
                  <Button key={s} onClick={() => query(s)}>
                    {s}
                  </Button>
                ))}
              </Row>
            </div>
          )}
          <Row>
            <strong>Найдено · {shown.length}</strong>
            <Button onClick={() => pick(shown.map((x) => x.key))}>Выделить все</Button>
            <Select
              label="Сортировка"
              value={sort}
              set={order}
              options={[
                ["", "По проекту"],
                ["name", "По названию"],
                ["uses", "По использованию"],
              ]}
            />
            <Button onClick={() => style(!list)}>{list ? "Плитка" : "Список"}</Button>
            {group
              .filter((k) => editable.includes(k as NewKind))
              .map((k) => (
                <Button key={k} onClick={() => createType(k as NewKind)}>
                  + {names[k]}
                </Button>
              ))}
          </Row>
          {group.some((k) => presets[k as NewKind]) && (
            <details>
              <summary>Шаблоны</summary>
              <Row>
                {group.flatMap((k) =>
                  presets[k as NewKind]?.map((t, i) => (
                    <Button key={t} onClick={() => createType(k as NewKind, i)}>
                      {t}
                    </Button>
                  )),
                )}
              </Row>
            </details>
          )}
          {selected.length > 0 && (
            <div className="mt-item mt-row">
              <strong>Выбрано · {selected.length}</strong>
              {Object.entries({
                bulk: "Изменить",
                collection: "В подборку",
                meeting: "На встречу",
                board: "На Холст",
                bag: "В мешок",
                compare: "Сравнить",
                archive: "В архив",
              }).map(([k, t]) => (
                <Button key={k} onClick={() => act(k, selected)}>
                  {t}
                </Button>
              ))}
              <Button onClick={() => pick([])}>Снять</Button>
            </div>
          )}
          {undo && (
            <Button onClick={() => void save({ metadata: undo.metadata }, () => remember(undefined))}>
              Отменить массовую правку
            </Button>
          )}
          <div className={list ? "stack" : "mt-cards"}>
            {shown.slice(0, n).map((c) => (
              <Tile
                key={c.key}
                c={c}
                m={m}
                list={list}
                checked={selected.includes(c.key)}
                select={() => pick(toggle(selected, c.key))}
                open={open}
              />
            ))}
          </div>
          {!shown.length && <p>Здесь пока нет материалов. Измените фильтры или добавьте материал.</p>}
          {n < shown.length && <Button onClick={() => more(n + 36)}>Показать ещё</Button>}
        </>
      )}

      {current && !draftCard && !dialog && (
        <Detail
          key={current.key}
          m={m}
          c={current}
          open={open}
          meeting={meeting}
          act={act}
          edit={edit}
          error={error}
          saveMeta={(x) => void save({ metadata: [...d.metadata.filter((i) => i.key !== x.key), x] }, () => trail([]))}
          unlink={(l) => void save({ links: d.links.filter((x) => x !== l) })}
          close={() => {
            trail(path.slice(0, -1));
            if (params.has("card")) {
              params.delete("card");
              setParams(params, { replace: true });
            }
          }}
        />
      )}
      {draftCard && (
        <Editor error={error} m={m} original={draftCard} busy={busy} save={store} close={() => edit(undefined)} />
      )}
      {dialog === "setup" && (
        <Setup
          m={m}
          close={close}
          save={(l, copy, bind) => {
            const layouts = [...d.layouts],
              layout = copy ? layouts.length : d.layout;
            layouts[layout] = l;
            const contextLayouts = d.contextLayouts.filter((x) => x.project !== d.project);
            if (bind) contextLayouts.push({ project: d.project, index: layout });
            void save({ layouts, layout, contextLayouts }, close);
          }}
        />
      )}
      {dialog === "pick" && (
        <Picker m={m} close={close} apply={(keys) => void save({ pins: unique([...d.pins, ...keys]) }, close)} />
      )}
      {(dialog === "meeting" || dialog === "board") && (
        <Assign
          m={m}
          ids={selected}
          board={dialog === "board"}
          meeting={dialog === "board" ? Number(params.get("board")) : meeting}
          close={clear}
          save={(links) => void save({ links: [...d.links, ...links] }, clear)}
        />
      )}
      {dialog === "bulk" && (
        <Dialog title={"Массовая правка · " + selected.length} close={close}>
          <label>
            Добавить теги
            <input value={batchTag} onChange={(e) => setTag(e.target.value)} />
          </label>
          <label>
            Переместить в папку
            <input value={batchFolder} onChange={(e) => setFolder(e.target.value)} />
          </label>
          <Button active onClick={batch}>
            Применить
          </Button>
        </Dialog>
      )}
      {dialog === "compare" && (
        <Dialog title="Сравнение" close={close}>
          <div className="mt-cards">
            {m.resolve(selected).map((c) => (
              <Tile
                key={c.key}
                c={c}
                m={m}
                open={(x) => {
                  close();
                  open(x);
                }}
              />
            ))}
          </div>
        </Dialog>
      )}
      {dialog === "collection" && (
        <Dialog title="Добавить в подборку" close={clear}>
          <Select
            label="Подборка"
            value={target}
            set={to}
            options={[
              ["", "Новая подборка"],
              ...d.cards
                .filter((c) => c.kind === "collection" && !selected.includes(c.key))
                .map((c) => [c.key, c.name]),
            ]}
          />
          <Button
            active
            onClick={() => {
              const card = d.cards.find((c) => c.key === target);
              if (!card) createType("collection");
              else
                store({
                  ...card,
                  mode: card.mode === "auto" ? "mixed" : card.mode,
                  exclude: card.exclude.filter((k) => !selected.includes(k)),
                  items: card.items.concat(
                    selected.filter((k) => !card.items.some((x) => x.key === k)).map((key) => ({ key })),
                  ),
                });
            }}
          >
            Добавить
          </Button>
        </Dialog>
      )}
      {dialog === "import" && (
        <Import
          catalog={catalog}
          local={local}
          close={close}
          done={(keys) => {
            void cache.invalidateQueries({ queryKey: dataKeys.resource("/media/catalog") });
            reset();
            subsetOf(keys);
            close();
          }}
        />
      )}
      {dialog === "new" && (
        <Dialog title="Создать материал" close={close}>
          <Row>
            <Link className="d-btn" to={mediaUrl("gallery", "native=1&upload=1&album=loose")}>
              Изображения
            </Link>
            <Link className="d-btn" to={mediaUrl("sound", "native=1")}>
              Звуки
            </Link>
            {dialog === "new" && (
              <>
                <Link className="d-btn" to={mediaUrl("sound", "sound=sets")}>
                  Звуковой набор
                </Link>
                <Link className="d-btn" to={mediaUrl("cutscenes", "native=1")}>
                  Катсцена
                </Link>
                {available.map((t) => (
                  <Button key={t} onClick={() => createType(t)}>
                    {names[t]}
                  </Button>
                ))}
              </>
            )}
            {local && (
              <Link className="d-btn" to={mediaUrl("catalog")}>
                Подключить папку
              </Link>
            )}
          </Row>
        </Dialog>
      )}
    </div>
  );
}
