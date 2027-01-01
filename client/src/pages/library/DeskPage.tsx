import { useState, useRef, useEffect, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Modal } from "../../components/Modal";
import { bookReadingProgress } from "../../components/mastering/bookReadingProgress";
import type { LibraryBook, LibraryDepartment, LibraryShelf } from "../../components/mastering/libraryTypes";
import { useAction, useResource, write } from "../../data/hooks";
import { useSearch } from "../../data/search";
import { searchResultLink } from "../../layout/searchPanelModel";
import type { Resource, Campaign, Setting, System, SearchResult } from "../../types";
import { useBag, addToBag } from "../../bag";
import { LibraryWorkbooks } from "../WorkbooksPage";
import { WORKBOOK_AFFECTS, type TemplateSummary } from "../../components/workbooks/model";
import type { Envelope } from "../session/profile";
import {
  blank,
  collect,
  flip,
  isNote,
  match,
  meetingName,
  names,
  newCard,
  root,
  uid,
  views,
  type Card,
  type Collection,
  type Entry,
  type Filter,
  type Sources,
  type Widget,
} from "./model";
import { entries } from "./entries";
import type { Store } from "./workspace";
import { Builder, CardEditor, Filters, Members, Scope, SetEditor, type Options } from "./Editors";
import { Transfer } from "./Transfer";
import { Personalize } from "./Personalize";
import { Aid } from "./Aid";
import "./desk.css";

const tabs = ["Обзор", "Каталог", "Подборки", "Заметки", "Тетради"];
type Props = {
  store: Store;
  books: LibraryBook[];
  shelves: LibraryShelf[];
  deps: LibraryDepartment[];
  systems: System[];
  covers: Map<string, string>;
  openBook: (id: number, ids: number[], notes?: boolean) => void;
  settings: (b: LibraryBook) => void;
  organize: (type: "department" | "shelf", id?: number) => void;
  article: () => void;
  upload: () => void;
};
const createSet = (filter?: Filter, keys: string[] = []): Collection => ({
  id: uid(),
  name: "",
  mode: filter ? "Автоматическая" : "Ручная",
  filter: filter || blank(),
  ids: keys,
  comments: {},
  sections: [],
  section: {},
  exclude: [],
  done: [],
});
function sectionPath(s: string) {
  return s
    .split("/")
    .map((x) => x.trim())
    .filter(Boolean);
}
function Cover({ item: d, covers }: { item: Entry; covers: Map<string, string> }) {
  const url = d.book?.cover_image && covers.get(d.book.cover_image);
  return url ? (
    <img className="ld-cover" src={url} alt="" />
  ) : (
    <span className={"ld-cover ld-kind-" + d.kind}>
      <small>{d.kind}</small>
      <strong>{d.name}</strong>
      <svg viewBox="0 0 160 60" aria-hidden="true">
        <circle cx="92" cy="27" r="23" fill="currentColor" opacity=".8" />
        <path d="M0 56 33 18 58 45 83 21 112 39 134 14 160 50V60H0" fill="#121d1d" />
        <path
          d="M0 54 33 18 29 32 35 29 51 41 33 14Z M70 35 83 21 95 30 81 17Z M122 31 134 14 142 30 132 22Z"
          fill="currentColor"
        />
        <path d="M13 46H150M13 51H150" stroke="currentColor" opacity=".6" />
      </svg>
    </span>
  );
}
export function DeskPage({
  store,
  books,
  shelves,
  deps,
  systems,
  covers,
  openBook,
  settings,
  organize,
  article,
  upload,
}: Props) {
  const [params, change] = useSearchParams(),
    navigate = useNavigate(),
    run = useAction();
  const sources = useResource<Sources>(root + "/sources");
  const resources = useResource<Resource[]>("/resources").data || [];
  const campaigns = useResource<Campaign[]>("/campaigns").data || [];
  const settingsList = useResource<Setting[]>("/settings").data || [];
  const { state: s, save } = store;
  const meetings = sources.data?.meetings || [],
    meeting =
      meetings.find((m) => m.id === (Number(params.get("target")) || s.session)) ||
      meetings.find((m) => m.live_mode) ||
      meetings.find(
        (m) => m.status === "planned" && (!s.scope.startsWith("campaign:") || s.scope === "campaign:" + m.campaign_id),
      );
  const profile = useResource<Envelope>(meeting ? "/sessions/" + meeting.id + "/profile" : null).data;
  const { items: bag } = useBag();
  const [dialog, show] = useState(""),
    [edit, editing] = useState<Card>(),
    [selected, pick] = useState<string[]>([]),
    [draft, setDraft] = useState<Collection>(),
    [bulk, toggle] = useState(false),
    [transfer, send] = useState<Entry[]>(),
    [builder, build] = useState<number>(),
    [filter, search] = useState<Filter>({ ...blank(), q: params.get("q") || "" }),
    [expanded, expand] = useState(false),
    [workTab, choose] = useState(0),
    [archived, archive] = useState(false),
    [profileTab, setProfile] = useState(0),
    [details, inspect] = useState<string>(),
    [note, selectNote] = useState<string>(),
    [memo, setMemo] = useState(s.memo);
  const input = useRef<HTMLInputElement>(null);
  const templates = useResource<TemplateSummary[]>("/workbooks/templates").data || [];
  const all = entries(s, books, resources, sources.data);
  const byKey = new Map(all.map((d) => [d.key, d])),
    get = (keys: string[]) => keys.flatMap((k) => byKey.get(k) || []);
  const entry = byKey.get(params.get("entry") || ""),
    section = params.get("desk") || tabs[0],
    active = s.sets.find((c) => c.id === params.get("set"));
  const versions =
    useResource<Card[]>(
      entry && !entry.book && !entry.resource && !entry.origin
        ? root + "/versions/" + encodeURIComponent(entry.key)
        : null,
    ).data || [];
  const shelf = params.get("shelf"),
    department = params.get("dept");
  const options: Options = [
    ...campaigns.map((c): [string, string] => ["campaign:" + c.id, c.name + " · кампания"]),
    ...settingsList.map((c): [string, string] => ["setting:" + c.id, c.name + " · сеттинг"]),
    ...(sources.data?.adventures || []).map((a): [string, string] => [
      "adventure:" + a.id,
      a.name + " · приключение · " + a.setting,
    ]),
    ...systems.map((c): [string, string] => ["system:" + c.id, c.name + " · система"]),
    ...meetings.map((m): [string, string] => ["session:" + m.id, meetingName(m)]),
  ];
  const inScope = (d: Entry) => (s.scope && d.scope === s.scope ? 1 : 0);
  const list = all.filter((d) => !d.source || !isNote(d)).sort((a, b) => inScope(b) - inScope(a));
  const recent = books
    .filter((b) => b.last_opened)
    .sort((a, b) => String(b.last_opened).localeCompare(String(a.last_opened)));
  const notes = all.filter(isNote).sort((a, b) => inScope(b) - inScope(a));
  const fileHits = useSearch<SearchResult>(
    filter.q.trim().length > 1 && !filter.q.includes("#")
      ? "/search?book_text=1&q=" + encodeURIComponent(filter.q)
      : null,
    350,
    60000,
  );
  const textMatches = useSearch<string>(
    filter.q.trim().length > 1 && !filter.q.includes("#")
      ? root + "/find?q=" + encodeURIComponent(filter.q.replaceAll('"', ""))
      : null,
    300,
  );
  const results = all.filter(
    (d) =>
      match(d, filter) ||
      (!textMatches.searching && textMatches.results.includes(d.key) && match(d, { ...filter, q: "" })),
  );
  const searchOn = !!(filter.q || expanded || filter.tags || filter.kind || filter.fav || filter.only);
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.code === "KeyK" && input.current) {
        e.preventDefault();
        input.current.focus();
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  function close() {
    show("");
    editing(undefined);
    setDraft(undefined);
    send(undefined);
    build(undefined);
    inspect(undefined);
    toggle(false);
    pick([]);
  }
  function go(tab: string, extra: Record<string, string> = {}) {
    close();
    search({ ...blank(), q: extra.q || "" });
    expand(false);
    setProfile(0);
    change(
      { desk: tab, ...(params.get("target") ? { target: params.get("target")! } : {}), ...extra },
      { replace: true },
    );
  }
  function open(d: Entry) {
    close();
    setProfile(0);
    if (!d.book && !store.busy)
      void save((x) => {
        x.recent = [d.key, ...x.recent.filter((k) => k !== d.key)].slice(0, 40);
      });
    if (d.book?.format === "workbook") {
      navigate("/workbooks/" + d.book.source_id);
      return;
    }
    const next = new URLSearchParams(params);
    next.set("entry", d.key);
    change(next, { replace: true });
  }
  function read(d: Entry, withNotes = false) {
    const book = d.book;
    if (book) {
      openBook(
        book.id,
        books.filter((b) => b.shelf_id === book.shelf_id).map((b) => b.id),
        withNotes,
      );
      return;
    }
    if (d.resource) {
      change({ tab: "misc", resource: String(d.resource.id) });
      return;
    }
    open(d);
  }
  function source(d: Entry) {
    const original = byKey.get(d.source || "");
    if (!original) return;
    if (original.book?.format === "pdf")
      navigate(
        "/resources/" + original.book.source_id + "/read?reference=1&notes=1" + (d.page ? "&page=" + d.page : ""),
        { state: { from: "/mastering?entry=" + encodeURIComponent(d.key) } },
      );
    else if (original.book) {
      const next = new URLSearchParams(params);
      next.set("book", String(original.book.id));
      next.set("reference", "1");
      next.set("notes", "1");
      change(next);
    } else read(original, true);
  }
  function create(kind: string, base?: Entry) {
    close();
    if (kind === "Тетрадь") return go("Тетради");
    if (kind === "Книга") return upload();
    if (kind === "Статья" && !base) return article();
    const c = newCard(kind);
    if (base) {
      c.text = base.text.slice(0, 50000);
      c.source = base.key;
      c.page = base.page;
      c.name = base.name.slice(0, 240);
    }
    if (kind === "Памятка") c.blocks = [];
    editing(c);
    pick([c.key]);
    show("edit");
  }
  function org(type: "department" | "shelf", id?: number) {
    close();
    organize(type, id);
  }
  function manage(keys: string[], modal: string) {
    inspect(undefined);
    pick(keys);
    show(modal);
  }
  function update(c: Collection) {
    return save((d) => {
      d.sets = d.sets.map((x) => (x.id === c.id ? c : x));
    });
  }
  function addSet(c: Collection) {
    const keys = selected;
    void update({
      ...c,
      ids: [...new Set([...c.ids, ...keys])],
      mode: c.mode === "Автоматическая" ? "Смешанная" : c.mode,
      exclude: c.exclude.filter((k) => !keys.includes(k)),
    }).then((ok) => {
      if (ok) go("Подборки", { set: c.id });
    });
  }
  function renderList(items: Entry[], view = s.view, action = open) {
    if (!items.length) return <p className="ld-empty">Здесь пока нет материалов.</p>;
    return (
      <div className={"ld-list ld-v" + views.indexOf(view)}>
        {items.map((d) => (
          <div key={d.key} className="ld-tile">
            {bulk && (
              <input
                type="checkbox"
                aria-label={"Выбрать " + d.name}
                checked={selected.includes(d.key)}
                onChange={() => pick(flip(selected, d.key))}
              />
            )}
            <button
              type="button"
              className="ld-art"
              title={d.name}
              onClick={() => (view === views[0] && d.book ? read(d) : action(d))}
            >
              <Cover item={d} covers={covers} />
            </button>
            <button className="ld-caption" onClick={() => action(d)}>
              <strong>{d.name}</strong>
              <small>
                {d.kind}
                {d.fav ? " ★" : ""}
                {view !== views[0] && d.text ? " · " + d.text.slice(0, 98) : ""}
              </small>
            </button>
            <button className="ld-info" aria-label={"Просмотр · " + d.name} onClick={() => inspect(d.key)}>
              ⓘ
            </button>
          </div>
        ))}
      </div>
    );
  }
  function setCards(cs: Collection[]) {
    return (
      <div className="ld-sets">
        {cs.map((c) => {
          const ls = get(collect(c, all));
          return (
            <button key={c.id} onClick={() => go("Подборки", { set: c.id })}>
              <span className="ld-fan">
                {ls
                  .slice(0, 2)
                  .reverse()
                  .map((d) => (
                    <Cover key={d.key} item={d} covers={covers} />
                  ))}
              </span>
              <span>
                <small>{c.mode}</small>
                <strong>
                  {c.pinned ? "★ " : ""}
                  {c.name}
                </strong>
                <small>Материалов · {ls.length}</small>
              </span>
            </button>
          );
        })}
      </div>
    );
  }
  function listKeys(c: Collection) {
    return get(collect(c, all));
  }
  function layout(o: Widget, j: number) {
    const i = names.indexOf(o.name),
      t = o.title || o.name;
    const rows = (entries: Entry[]) =>
      entries.filter((d) => !o.query || match(d, { ...blank(), q: o.query })).slice(0, o.count);
    const pinned = s.sets.filter((c) => !c.archived).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));
    const latest = recent.find((b) => b.format !== "workbook") || books.find((b) => b.format !== "workbook"),
      book = latest && byKey.get(latest.key),
      prog = latest && bookReadingProgress(latest);
    const art = campaigns.find((c) => c.id === meeting?.campaign_id)?.background_image_url;
    const collection = s.sets.find((c) => c.id === o.source) || s.sets[0];
    const project = (kind: string) =>
      list.filter((d) => (s.scope.startsWith(kind) ? d.scope === s.scope : d.scope.startsWith(kind)));
    const data: Record<number, Entry[]> = {
      4: notes,
      5: list.filter((d) => d.kind === "Тетрадь"),
      6: get([...new Set([...s.recent, ...recent.map((b) => b.key)])]),
      7: list.slice().reverse(),
      8: list.filter((d) => d.fav),
      9: get(s.queue),
      10: list.filter((d) => d.shelf === (Number(o.source) || shelves[0]?.id)),
      12: get(s.inbox),
      13: list.filter((d) => d.kind === "Памятка"),
      14: s.scope.startsWith("campaign:") || !meeting
        ? project("campaign:")
        : list.filter((d) => d.scope === "campaign:" + meeting.campaign_id),
      16: list.filter((d) => inScope(d) || d.tags.some((t) => s.quick.some((k) => byKey.get(k)?.tags.includes(t)))),
      17: notes,
      18: collection ? listKeys(collection) : [],
      19: s.searches[+o.source] ? all.filter((d) => match(d, s.searches[+o.source])) : [],
      20: list.filter((d) => d.kind === "Тетрадь"),
      21: notes.filter((d) => d.kind === "Цитата"),
      22: list.filter((d) => d.blocks?.some((b) => b.kind === "Таблица бросков")),
      23: project("adventure:"),
      24: project("setting:"),
      25: list.filter((d) => d.book?.department_id === (Number(o.source) || deps[0]?.id)),
    };
    const body = () => {
      if (i === 0)
        return book && latest ? (
          <div className="ld-hero">
            <button className="ld-art" onClick={() => open(book)}>
              <Cover item={book} covers={covers} />
            </button>
            <div className="stack">
              <small>{book.text}</small>
              <h2>{book.name}</h2>
              {prog && (
                <>
                  <small>{prog.label}</small>
                  <progress max={1} value={prog.ratio} aria-label={prog.label} />
                </>
              )}
              <div className="ld-line">
                <button className="primary" onClick={() => read(book)}>
                  {latest.last_opened ? "Продолжить чтение" : "Читать"}
                </button>
                <button onClick={() => open(book)}>Профиль</button>
              </div>
            </div>
          </div>
        ) : (
          <div className="ld-block">
            <button onClick={upload}>Добавить книги</button>{" "}
            <button onClick={() => create("Заметка")}>Записать мысль</button>
          </div>
        );
      if (i === 1)
        return meeting ? (
          <div className="ld-meeting">
            <div>
              {art && <img src={art} alt="" />}
              <small>
                {meeting.date} · {meeting.live_mode ? "Идёт игра" : meeting.title || "Встреча"}
              </small>
              <h2>{meeting.campaign}</h2>
            </div>
            <div className="ld-line">
              Материалов · {Object.keys(profile?.document.materials || {}).length}
              <Link className="d-btn" to={"/sessions/" + meeting.id + "?tab=Материалы"}>
                Материалы встречи
              </Link>
              <Link className="d-btn" to={"/sessions/" + meeting.id + "/live"}>
                Пульт
              </Link>
            </div>
          </div>
        ) : (
          <div className="ld-block stack">
            <h3>Нет запланированных встреч</h3>
            <span>Можно открыть материалы прошедшей игры.</span>
            <button onClick={() => show("meeting")}>Выбрать встречу</button>
          </div>
        );
      if (i === 2 || i === 26)
        return (
          <div className="ld-line">
            {rows(get(s.quick)).map((d) => (
              <button key={d.key} onClick={() => open(d)}>
                {s.meta[d.key]?.alias || d.name}
              </button>
            ))}
            <button onClick={() => show("pins")}>+ Добавить</button>
            {!s.quick.length && <small>Закрепите то, что часто открываете за столом.</small>}
          </div>
        );
      if (i === 3)
        return pinned.length ? (
          setCards(pinned.slice(0, o.count))
        ) : (
          <div className="ld-line">
            <button onClick={() => setDraft(createSet())}>+ Создать подборку</button>
            <small>Соберите книги, заметки и фрагменты к игре.</small>
          </div>
        );
      if (i === 11) return <button onClick={() => create("Заметка")}>Записать мысль</button>;
      if (i === 15)
        return (
          <div className="ld-line">
            {bag.map((item, k) => (
              <Link key={k} to={searchResultLink(item) || "/mastering"}>
                {item.title}
              </Link>
            ))}
          </div>
        );
      if (i === 27)
        return (
          <button
            onClick={() => {
              pick(s.compare);
              show("compare");
            }}
          >
            Восстановить читалку
          </button>
        );
      if (i === 17 && notes.length)
        return renderList([notes[Math.floor(Date.now() / 86400000) % notes.length]], views[2]);
      if (!data[i]?.length) return null;
      return renderList(rows(data[i]), o.view);
    };
    const html = body();
    if (!html) return null;
    return (
      <section
        key={j}
        className={"ld-widget ld-w" + o.width + (i === 2 || i === 3 || o.view === views[0] ? " ld-flat" : "")}
      >
        <div className="ld-head">
          <b>{t}</b>
          {i === 1 ? (
            <button onClick={() => show("meeting")}>Выбрать</button>
          ) : i === 2 ? (
            <button onClick={() => show("pins")}>Изменить</button>
          ) : i === 0 ? null : (
            <button onClick={() => go(i === 3 ? "Подборки" : i === 4 ? "Заметки" : i === 5 ? "Тетради" : "Каталог")}>
              Все →
            </button>
          )}
        </div>
        {html}
      </section>
    );
  }
  function actions(d: Entry) {
    const original = byKey.get(d.source || ""),
      mine = s.cards.find((x) => x.key === d.key);
    function switchList(k: "quick" | "queue" | "inbox") {
      void save((x) => {
        x[k] = flip(x[k], d.key);
      });
    }
    async function fav() {
      if (d.book) {
        const b = d.book;
        await run(() => write.put("/book-library/books/" + b.id + "/state", { bookmarked: !b.bookmarked }), {
          affects: [{ path: "/book-library" }],
        });
        return;
      }
      await save((x) => {
        (x.meta[d.key] ??= {}).fav = !d.fav;
      });
    }
    return (
      <div className="ld-line">
        <button onClick={() => manage([d.key], "sets")}>В подборку</button>
        <button onClick={() => send([d])}>На встречу</button>
        <button onClick={() => switchList("quick")}>{s.quick.includes(d.key) ? "Открепить" : "Под рукой"}</button>
        <button onClick={() => void fav()}>{d.fav ? "★ Избранное" : "☆ В избранное"}</button>
        <button onClick={() => manage([d.key], "edit")}>Теги и связи</button>
        <details>
          <summary>Ещё</summary>
          <div className="ld-line">
            {mine && (
              <button
                onClick={() => {
                  editing(mine);
                  manage([d.key], "edit");
                }}
              >
                Редактировать
              </button>
            )}
            <button onClick={() => create("Заметка", d)}>Создать заметку</button>
            <button onClick={() => create("Памятка", d)}>Создать памятку</button>
            <button onClick={() => create("Статья", d)}>Создать статью</button>
            <button onClick={() => switchList("queue")}>
              {s.queue.includes(d.key) ? "Из очереди" : "Хочу прочитать"}
            </button>
            <button onClick={() => switchList("inbox")}>{s.inbox.includes(d.key) ? "Разобрано" : "На разбор"}</button>
            {d.book && (
              <button
                onClick={() => {
                  close();
                  settings(d.book!);
                }}
              >
                Полка и обложка
              </button>
            )}
            {(d.resource || d.book?.source_type === "resource" || original?.book?.source_type === "resource") && (
              <button
                onClick={() =>
                  addToBag({
                    type: "resource",
                    id: d.resource?.id || d.book?.source_id || original!.book!.source_id,
                    title: d.name,
                    subtitle: d.text,
                    pdfQuote: d.page && d.text ? { page: d.page, text: d.text } : undefined,
                  })
                }
              >
                В Мешок
              </button>
            )}
            {mine && (
              <button
                onClick={async () => {
                  if (
                    await save((x) => {
                      x.cards.find((v) => v.key === d.key)!.archived = true;
                    })
                  )
                    go("Каталог");
                }}
              >
                В личный архив
              </button>
            )}
          </div>
        </details>
      </div>
    );
  }
  function detail(d: Entry) {
    return (
      <div className="stack">
        <small>
          {d.kind}
          {d.version ? " · версия " + d.version : ""}
        </small>
        <h2>{d.name}</h2>
        <p className="ld-text" data-tone={d.color}>
          {d.text}
        </p>
        {d.comment && <p>{d.comment}</p>}
        {d.url &&
          (/^https?:\/\//i.test(d.url) ? (
            <a href={d.url} target="_blank" rel="noreferrer">
              {d.url}
            </a>
          ) : (
            <p>{d.url}</p>
          ))}
        {d.source && (
          <button disabled={!byKey.has(d.source)} onClick={() => source(d)}>
            Источник · {byKey.get(d.source)?.name || "Недоступен"} {d.page ? " · с. " + d.page : ""}
          </button>
        )}
        {d.tags.length > 0 && (
          <div className="ld-line">
            {d.tags.map((t) => (
              <button key={t} onClick={() => go("Каталог", { q: "#" + t })}>
                #{t}
              </button>
            ))}
          </div>
        )}
        {(d.book || d.resource) && (
          <button className="primary" onClick={() => read(d)}>
            {d.book ? "Читать" : "Открыть исходную запись"}
          </button>
        )}
        {actions(d)}
        {d.blocks && <Aid key={d.key} blocks={d.blocks} />}
      </div>
    );
  }
  function profilePage(d: Entry) {
    const b = d.book,
      related = all.filter((x) => x.source === d.key),
      scope = s.meta[d.key]?.files || [];
    return (
      <div className="stack">
        <div className="ld-line">
          <button
            onClick={() => {
              const next = new URLSearchParams(params);
              next.delete("entry");
              change(next, { replace: true });
            }}
          >
            ← Назад
          </button>
        </div>
        <div className="ld-columns">
          <aside>
            <Cover item={d} covers={covers} />
            {b && <button onClick={() => read(d, true)}>Записи в читалке</button>}
            {b && (
              <button
                onClick={() => {
                  pick([d.key]);
                  show("compare");
                }}
              >
                Сравнить
              </button>
            )}
          </aside>
          <section className="ld-panel stack">
            <div className="ld-line">
              {["Обзор", "Содержание", "Заметки", "Использование", "Издания и файлы"].map((n, i) => (
                <button key={n} className={profileTab === i ? "active" : ""} onClick={() => setProfile(i)}>
                  {n}
                </button>
              ))}
            </div>
            {profileTab === 0 && detail(d)}
            {profileTab === 1 && (
              <>
                {b && <button onClick={() => read(d)}>Оглавление в читалке</button>}
                {renderList(
                  related.filter((x) => x.kind === "Закладка"),
                  views[2],
                )}
              </>
            )}
            {profileTab === 2 && (
              <>
                <button onClick={() => create("Заметка", d)}>+ Заметка</button>
                {renderList(related, views[2])}
              </>
            )}
            {profileTab === 3 && (
              <>
                {setCards(s.sets.filter((c) => collect(c, all).includes(d.key)))}
                <p>{options.find(([id]) => id === d.scope)?.[1] || "Нет привязки к проекту"}</p>
                {actions(d)}
              </>
            )}
            {profileTab === 4 && (
              <>
                {b && (
                  <p>
                    {b.format.toUpperCase()} · {b.section_name || "Без полки"}
                  </p>
                )}
                {versions.map((v) => (
                  <details key={v.version}>
                    <summary>
                      {v.name} · версия {v.version}
                    </summary>
                    <p>{v.text}</p>
                    {v.blocks && <Aid blocks={v.blocks} />}
                  </details>
                ))}
                <select
                  aria-label="Связать издание"
                  value=""
                  onChange={(e) => {
                    const key = e.target.value;
                    void save((x) => {
                      (x.meta[d.key] ??= {}).files = flip(scope, key);
                    });
                  }}
                >
                  <option value="" disabled>
                    Связать издание или файл
                  </option>
                  {list
                    .filter((x) => x.key !== d.key)
                    .map((x) => (
                      <option key={x.key} value={x.key}>
                        {scope.includes(x.key) ? "✓ " : ""}
                        {x.name}
                      </option>
                    ))}
                </select>
                {renderList(get(scope), views[2])}
              </>
            )}
          </section>
        </div>
      </div>
    );
  }
  function setPage(c: Collection) {
    const items = listKeys(c);
    const groups = [...c.sections, ""];
    return (
      <section className="stack">
        <div className="ld-line">
          <button onClick={() => go("Подборки")}>← Все подборки</button>
          <h2>{c.name}</h2>
          <button onClick={() => setDraft(c)}>Изменить</button>
          <button onClick={() => show("members")}>+ Материалы</button>
          <button disabled={!items.length} onClick={() => show("canvas")}>
            На Холст
          </button>
          <button className="primary" disabled={!items.length} onClick={() => send(items)}>
            На встречу
          </button>
        </div>
        <div className="ld-line">
          <button onClick={() => void update({ ...c, pinned: !c.pinned })}>
            {c.pinned ? "Открепить" : "Закрепить"}
          </button>
          <button
            onClick={() =>
              setDraft({ ...c, id: uid(), ids: collect(c, all), mode: "Ручная", name: c.name + " · копия" })
            }
          >
            Зафиксировать копию
          </button>
          <button
            onClick={async () => {
              if (await update({ ...c, archived: !c.archived })) go("Подборки");
            }}
          >
            {c.archived ? "Вернуть" : "В архив"}
          </button>
          {c.exclude.length > 0 && (
            <button onClick={() => void update({ ...c, exclude: [] })}>Вернуть исключённые · {c.exclude.length}</button>
          )}
          <span>
            Изучено · {items.filter((d) => c.done.includes(d.key)).length} из {items.length}
          </span>
        </div>
        {groups.map((name) => (
          <div key={name}>
            <h3>{name || "Другие материалы"}</h3>
            {items
              .filter((d) => (c.sections.includes(c.section[d.key]) ? c.section[d.key] : "") === name)
              .map((d) => (
                <div className="ld-block ld-line" key={d.key}>
                  <input
                    type="checkbox"
                    aria-label="Изучено"
                    checked={c.done.includes(d.key)}
                    onChange={() => void update({ ...c, done: flip(c.done, d.key) })}
                  />
                  <button onClick={() => open(d)}>{d.name}</button>
                  <small>{c.ids.includes(d.key) ? "Вручную" : "По правилу"}</small>
                  <input
                    placeholder="Комментарий"
                    defaultValue={c.comments[d.key]}
                    onBlur={(e) => {
                      if (e.target.value !== (c.comments[d.key] || ""))
                        void update({ ...c, comments: { ...c.comments, [d.key]: e.target.value } });
                    }}
                  />
                  <select
                    value={name}
                    aria-label="Раздел"
                    onChange={(e) => void update({ ...c, section: { ...c.section, [d.key]: e.target.value } })}
                  >
                    {groups.map((n) => (
                      <option key={n} value={n}>
                        {n || "Без раздела"}
                      </option>
                    ))}
                  </select>
                  <button onClick={() => void update({ ...c, ids: [d.key, ...c.ids.filter((k) => k !== d.key)] })}>
                    В начало
                  </button>
                  <button onClick={() => void update({ ...c, exclude: [...c.exclude, d.key] })}>Исключить</button>
                </div>
              ))}
          </div>
        ))}
        {collect(c, all).some((k) => !byKey.has(k)) && <small>Некоторые источники недоступны. Ссылки сохранены.</small>}
      </section>
    );
  }
  function catalog() {
    const branch = params.get("branch");
    const under = (id: number | null | undefined) =>
      !branch ||
      deps.some(
        (g) =>
          g.id === id &&
          [branch, branch + "/"].some((p, i) =>
            i ? sectionPath(g.name).join("/").startsWith(p) : sectionPath(g.name).join("/") === p,
          ),
      );
    function tree(path: string[]): ReactNode {
      const parts = deps
        .map((g) => sectionPath(g.name))
        .filter((a) => path.every((p, i) => p === a[i]) && a.length > path.length);
      return [...new Set(parts.map((a) => a[path.length]))].map((name) => {
        const next = [...path, name],
          key = next.join("/"),
          nodes = deps.filter((g) => sectionPath(g.name).join("/") === key);
        return (
          <details
            key={key}
            open={
              path.length === 0 ||
              !!branch?.startsWith(key) ||
              nodes.some(
                (g) =>
                  department === String(g.id) ||
                  shelves.some((h) => h.department_id === g.id && String(h.id) === shelf),
              )
            }
          >
            <summary>{name}</summary>
            <button onClick={() => go("Каталог", { branch: key })}>С вложенными</button>
            {nodes.map((g) => (
              <div key={g.id}>
                <button onClick={() => go("Каталог", { dept: String(g.id) })}>Только этот подраздел</button>
                {shelves
                  .filter((h) => h.department_id === g.id)
                  .map((h) => (
                    <button
                      key={h.id}
                      className={shelf === String(h.id) ? "active" : ""}
                      onClick={() => go("Каталог", { shelf: String(h.id) })}
                    >
                      {h.name}
                    </button>
                  ))}
              </div>
            ))}
            {tree(next)}
          </details>
        );
      });
    }
    const filtered = list
      .filter((d) => under(shelves.find((h) => h.id === d.shelf)?.department_id ?? d.book?.department_id))
      .filter((d) => !shelf || (shelf === "none" ? d.shelf == null : d.shelf === +shelf))
      .filter(
        (d) =>
          !department ||
          d.book?.department_id === +department ||
          shelves.some((h) => h.id === d.shelf && h.department_id === +department),
      )
      .filter((d) => !params.has("fav") || d.fav);
    return (
      <div className="ld-columns">
        <aside>
          <button onClick={() => go("Каталог")}>Все материалы · {list.length}</button>
          <button onClick={() => go("Каталог", { fav: "1" })}>★ Избранное</button>
          {tree([])}
          {shelves
            .filter((h) => !h.department_id)
            .map((h) => (
              <button key={h.id} onClick={() => go("Каталог", { shelf: String(h.id) })}>
                {h.name}
              </button>
            ))}
          <button onClick={() => go("Каталог", { shelf: "none" })}>Без полки</button>
          <button
            onClick={() => {
              search({ ...blank(), kind: "Предмет" });
              expand(true);
            }}
          >
            Предметы
          </button>
          <button onClick={() => change({ tab: "misc" })}>Управление файлами и ссылками</button>
          <button onClick={() => change({ legacy: "1" })}>Книжные полки</button>
          <button onClick={() => show("archive")}>Личный архив</button>
        </aside>
        <section className="stack">
          <div className="ld-line">
            <h2>
              {shelves.find((h) => String(h.id) === shelf)?.name ||
                deps.find((h) => String(h.id) === department)?.name ||
                branch ||
                "Каталог"}
            </h2>
            {views.map((v) => (
              <button
                key={v}
                className={s.view === v ? "active" : ""}
                onClick={() =>
                  void save((d) => {
                    d.view = v;
                  })
                }
              >
                {v}
              </button>
            ))}
            <button
              onClick={() => {
                toggle(!bulk);
                pick([]);
              }}
            >
              {bulk ? "Отмена" : "Выбрать"}
            </button>
            {shelf && shelf !== "none" && <button onClick={() => org("shelf", +shelf)}>Настроить полку</button>}
            {department && <button onClick={() => org("department", +department)}>Настроить подраздел</button>}
          </div>
          {bulk && (
            <div className="ld-line">
              <button disabled={!selected.length} onClick={() => show("edit")}>
                Полка и теги
              </button>
              <button disabled={!selected.length} onClick={() => show("sets")}>
                В подборку
              </button>
              <button disabled={!selected.length} onClick={() => send(get(selected))}>
                На встречу
              </button>
            </div>
          )}
          {renderList(filtered)}
        </section>
      </div>
    );
  }
  function workbooks() {
    return (
      <div className="stack">
        <div className="ld-line">
          {["Мои тетради", "Шаблоны", "Упражнения"].map((n, i) => (
            <button key={n} className={workTab === i ? "active" : ""} onClick={() => choose(i)}>
              {n}
            </button>
          ))}
          <button onClick={() => build(0)}>+ Шаблон</button>
        </div>
        {!workTab ? (
          <LibraryWorkbooks />
        ) : (
          templates
            .filter((t) => !t.archived_at)
            .map((t) => (
              <div className="ld-line ld-block" key={t.id}>
                <b>
                  {t.title} · v{t.version}
                </b>
                <button onClick={() => build(t.id)}>Конструктор</button>
                <button
                  onClick={async () => {
                    const r = await run(
                      () =>
                        write.post<{ id: number }>("/workbooks/instances", {
                          title: t.title,
                          template_id: t.id,
                          project_type: null,
                          project_id: null,
                        }),
                      { affects: WORKBOOK_AFFECTS, retry: false },
                    );
                    if (r) navigate("/workbooks/" + r.id);
                  }}
                >
                  {workTab === 1 ? "Начать" : "Пройти упражнения"}
                </button>
              </div>
            ))
        )}
      </div>
    );
  }
  const currentNote = byKey.get(note || "") || notes[0],
    preview = byKey.get(details || "");
  function contents() {
    if (searchOn)
      return (
        <div className="stack">
          <div className="ld-line">
            <h2>Результаты · {results.length}</h2>
            <button onClick={() => setDraft(createSet(filter))}>Автоподборка</button>
            <button onClick={() => show("search")}>Сохранить поиск</button>
            <button
              onClick={() => {
                search(blank());
                expand(false);
                if (params.has("q")) go(section);
              }}
            >
              Сбросить
            </button>
          </div>
          {fileHits.searching && <p>Ищу в файлах…</p>}
          {fileHits.results
            .filter(
              (x) =>
                x.book_format &&
                all.some(
                  (d) =>
                    d.book?.source_type === "resource" && d.book.source_id === x.id && match(d, { ...filter, q: "" }),
                ),
            )
            .map((x) => (
              <details key={x.id} className="ld-block">
                <summary>{x.title} · Совпадения в тексте</summary>
                {x.fragments?.map((frag, j) => (
                  <p key={j}>
                    <Link to={searchResultLink(x, frag) || "/mastering"}>
                      {frag.before}
                      <mark>{frag.match}</mark>
                      {frag.after}
                    </Link>
                  </p>
                ))}
              </details>
            ))}
          {renderList(results, views[2])}
        </div>
      );
    if (section === "Каталог") return catalog();
    if (section === "Подборки")
      return active ? (
        setPage(active)
      ) : (
        <div className="stack">
          <div className="ld-line">
            <button className="primary" onClick={() => setDraft(createSet())}>
              + Подборка
            </button>
            <button onClick={() => archive(!archived)}>{archived ? "Активные" : "Архив"}</button>
          </div>
          {setCards(s.sets.filter((c) => !!c.archived === archived))}
        </div>
      );
    if (section === "Заметки")
      return (
        <div className="stack">
          <div className="ld-line">
            <button className="primary" onClick={() => create("Заметка")}>
              + Заметка
            </button>
            {["Цитата", "Выделение", "Закладка", "Комментарий"].map((l) => (
              <button key={l} onClick={() => search({ ...blank(), kind: l })}>
                {l}
              </button>
            ))}
          </div>
          <div className="ld-notes">
            {renderList(notes, views[2], (d) => selectNote(d.key))}
            <div className="ld-panel">{currentNote && detail(currentNote)}</div>
          </div>
        </div>
      );
    if (section === "Тетради") return workbooks();
    return <div className="ld-grid">{s.layouts[s.layout].blocks.map(layout)}</div>;
  }
  function compare(k: string) {
    const b = byKey.get(k)?.book;
    if (!b) return null;
    const src =
      b.source_type === "resource"
        ? "/reading-desk/" + b.source_id + "/" + (b.format === "pdf" ? "read" : "markdown") + "?reference=1"
        : "/reading-desk/article?book=" + b.id + "&reference=1";
    return <iframe key={k} title={b.title} src={src} />;
  }
  const pair = (selected.length ? selected : s.compare).slice(0, 2);
  return (
    <div className="ld-root stack">
      <div className="ld-line">
        <button className="primary ld-end" onClick={() => show("create")}>
          + Создать ▾
        </button>
        <button
          onClick={() => {
            pick(
              s.compare.length ? s.compare : [recent[0]?.key || list.find((x) => x.book)?.key || ""].filter(Boolean),
            );
            show("compare");
          }}
        >
          Читалка
        </button>
        <Link to="/archive">Архив</Link>
      </div>
      <div className="tabs d-tabs">
        {tabs.map((t) => (
          <button key={t} className={section === t ? "active" : ""} onClick={() => go(t)}>
            {t}
          </button>
        ))}
      </div>
      {params.has("target") && meeting && (
        <div className="ld-line">
          <strong>Для встречи · {meetingName(meeting)}</strong>
          <button onClick={() => change({})}>Сбросить</button>
        </div>
      )}
      {store.error && <p role="alert">{store.error}</p>}
      {sources.error && <p role="alert">{sources.error}</p>}
      {params.has("entry") ? (
        <>
          {entry ? (
            profilePage(entry)
          ) : (
            <p>
              Загрузка или источник недоступен. <button onClick={() => go(section)}>Назад</button>
            </p>
          )}
        </>
      ) : (
        <>
          <div className="ld-line ld-tools">
            <input
              ref={input}
              maxLength={240}
              type="search"
              aria-label="Поиск по Библиотеке"
              placeholder="Поиск по книгам, заметкам и фрагментам…"
              value={filter.q}
              onChange={(e) => search({ ...filter, q: e.target.value })}
            />
            <button onClick={() => expand(!expanded)}>Фильтры</button>
            <Scope
              options={options}
              value={s.scope}
              set={(scope) =>
                void save((d) => {
                  d.scope = scope;
                })
              }
            />
            {section === "Обзор" && <button onClick={() => show("layout")}>Настроить обзор</button>}
          </div>
          {expanded && (
            <div className="ld-panel stack">
              <Filters f={filter} set={search} options={options} />
              <div className="ld-line">
                {Array.from(new Set(all.flatMap((d) => d.tags))).map((t) => (
                  <button key={t} onClick={() => search({ ...filter, q: "#" + t })}>
                    #{t}
                  </button>
                ))}
                {s.searches.map((f, i) => (
                  <button
                    key={i}
                    onClick={() => {
                      const { name: _label, ...rest } = f;
                      search(rest);
                    }}
                  >
                    ★ {f.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          {contents()}
        </>
      )}
      {preview && (
        <Modal onClose={close} ariaLabel="Просмотр">
          <div className="ld-form">
            {detail(preview)}
            <button onClick={() => open(preview)}>Открыть профиль</button>
          </div>
        </Modal>
      )}
      {dialog === "canvas" && active && (
        <Modal ariaLabel="На Холст" onClose={close}>
          <div className="ld-form stack">
            <h2>На Холст · {active.name}</h2>
            <p>
              Создать отдельную доску с копиями текстов и ссылками на источники? Личные комментарии к фрагментам
              останутся в Библиотеке.
            </p>
            <div className="ld-line">
              <button onClick={close}>Отмена</button>
              <button
                className="primary"
                onClick={async () => {
                  const url = await run(
                    async () => {
                      const { makeBoard } = await import("../../components/canvasStudio/library");
                      const { empty, newCard, grid } = await import("../../components/canvasStudio/model");
                      const sheet = empty("Материалы к игре");
                      for (const d of listKeys(active)) {
                        const card = newCard("note", d.name, d.text);
                        card.libraryKey = d.key;
                        sheet.positions[card.id] = grid(sheet.cards.length);
                        sheet.cards.push(card);
                      }
                      return makeBoard(active.name, /^(campaign|setting):/.test(s.scope) ? s.scope : "", sheet);
                    },
                    { affects: [{ path: "/canvas" }], retry: false },
                  );
                  if (url) navigate(url);
                }}
              >
                Создать доску
              </button>
            </div>
          </div>
        </Modal>
      )}
      {dialog === "layout" && <Personalize store={store} shelves={shelves} deps={deps} close={close} />}
      {transfer && <Transfer entries={transfer} meetings={meetings} current={meeting} close={close} />}
      {builder !== undefined && <Builder id={builder} close={close} />}
      {dialog === "edit" && (
        <CardEditor
          store={store}
          options={options}
          keys={selected}
          shelves={shelves}
          initial={edit}
          close={close}
          open={(key) => go(section, { entry: key })}
        />
      )}
      {draft && (
        <SetEditor
          store={store}
          options={options}
          initial={draft}
          close={() => {
            close();
            go("Подборки");
          }}
        />
      )}
      {dialog === "members" && active && <Members c={active} items={all} store={store} close={close} />}
      {dialog === "sets" && (
        <Modal ariaLabel="В подборку" onClose={close}>
          <div className="ld-form stack">
            <h2>В подборку</h2>
            {s.sets
              .filter((c) => !c.archived)
              .map((c) => (
                <button key={c.id} onClick={() => addSet(c)}>
                  {c.name}
                </button>
              ))}
            <button
              onClick={() => {
                show("");
                setDraft(createSet(undefined, selected));
              }}
            >
              + Новая подборка
            </button>
          </div>
        </Modal>
      )}
      {dialog === "pins" && (
        <Modal ariaLabel="Под рукой" onClose={close}>
          <div className="ld-form stack">
            <h2>Под рукой</h2>
            <div className="ld-checks">
              {all.map((d) => (
                <label key={d.key}>
                  <input
                    type="checkbox"
                    disabled={store.busy}
                    checked={s.quick.includes(d.key)}
                    onChange={() =>
                      void save((x) => {
                        x.quick = flip(x.quick, d.key);
                      })
                    }
                  />
                  {d.name}
                </label>
              ))}
            </div>
            <button onClick={close}>Готово</button>
          </div>
        </Modal>
      )}
      {dialog === "meeting" && (
        <Modal ariaLabel="Выбор встречи" onClose={close}>
          <div className="ld-form stack">
            <h2>Выбор встречи</h2>
            <button
              onClick={async () => {
                if (
                  await save((x) => {
                    x.session = null;
                  })
                )
                  close();
              }}
            >
              Ближайшая по расписанию
            </button>
            {meetings.map((m) => (
              <button
                key={m.id}
                onClick={async () => {
                  if (
                    await save((x) => {
                      x.session = m.id;
                    })
                  )
                    close();
                }}
              >
                {meetingName(m)}
              </button>
            ))}
          </div>
        </Modal>
      )}
      {dialog === "archive" && (
        <Modal ariaLabel="Личный архив" onClose={close}>
          <div className="ld-form stack">
            <h2>Личный архив</h2>
            {s.cards
              .filter((x) => x.archived)
              .map((d) => (
                <button
                  key={d.key}
                  onClick={() =>
                    void save((x) => {
                      x.cards.find((a) => a.key === d.key)!.archived = false;
                    })
                  }
                >
                  Вернуть · {d.name}
                </button>
              ))}
          </div>
        </Modal>
      )}
      {dialog === "create" && (
        <Modal ariaLabel="Создать" onClose={close}>
          <div className="ld-form stack">
            <h2>Создать</h2>
            <div className="ld-notes">
              <div className="stack">
                {["Книга", "Статья", "Заметка", "Памятка", "Ссылка", "Документ", "Тетрадь"].map((l) => (
                  <button key={l} onClick={() => create(l)}>
                    {l}
                  </button>
                ))}
              </div>
              <div className="stack">
                <button
                  onClick={() => {
                    close();
                    setDraft(createSet());
                  }}
                >
                  Подборка
                </button>
                <button onClick={() => org("department")}>Подраздел</button>
                <button onClick={() => org("shelf")}>Полка</button>
                <button
                  onClick={() => {
                    close();
                    build(0);
                  }}
                >
                  Шаблон тетради
                </button>
                <button
                  onClick={() => {
                    close();
                    upload();
                  }}
                >
                  Импорт PDF / Markdown
                </button>
                <button onClick={() => change({ tab: "misc" })}>Файлы и папки</button>
              </div>
            </div>
          </div>
        </Modal>
      )}
      {dialog === "search" && (
        <Modal onClose={close} ariaLabel="Сохранить поиск">
          <form
            className="ld-form stack"
            onSubmit={async (e) => {
              e.preventDefault();
              const name = String(new FormData(e.currentTarget).get("name"));
              if (
                await save((d) => {
                  d.searches.push({ ...filter, name });
                })
              )
                close();
            }}
          >
            <input name="name" required maxLength={240} placeholder="Название поиска" defaultValue={filter.q} />
            <button>Сохранить</button>
          </form>
        </Modal>
      )}
      {dialog === "compare" && (
        <Modal className="ld-room" wide onClose={close} ariaLabel="Читалка">
          <div className="ld-form stack">
            <div className="ld-line">
              {[0, 1].map((i) => (
                <select
                  key={i}
                  aria-label={"Источник " + (i + 1)}
                  value={pair[i] || ""}
                  onChange={(e) => {
                    const next = pair.slice();
                    next[i] = e.target.value;
                    pick(next.filter(Boolean));
                  }}
                >
                  <option value="">Выбрать источник</option>
                  {books
                    .filter((b) => b.format !== "workbook")
                    .map((b) => (
                      <option key={b.key} value={b.key}>
                        {b.title}
                      </option>
                    ))}
                </select>
              ))}
              <button
                className="primary"
                onClick={async () => {
                  if (
                    await save((d) => {
                      d.compare = pair;
                      d.memo = memo;
                    })
                  )
                    close();
                }}
              >
                Сохранить стол
              </button>
              <button onClick={close}>Закрыть</button>
            </div>
            <div className={pair.length === 1 ? "ld-only" : "ld-notes"}>
              {pair.map((k, i) => (
                <div key={i}>{compare(k)}</div>
              ))}
            </div>
            <textarea placeholder="Личный конспект" value={memo} onChange={(e) => setMemo(e.target.value)} />
          </div>
        </Modal>
      )}
    </div>
  );
}
