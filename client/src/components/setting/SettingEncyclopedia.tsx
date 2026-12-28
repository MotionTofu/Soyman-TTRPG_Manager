import { DSeg } from "../DSeg";
import { NavIcon, type NavIconName } from "../NavIcons";
import { Fragment, useEffect, useRef, useState } from "react";
import { useAction, useResource, write } from "../../data/hooks";
import { useConfirm } from "../../hooks/useConfirm";
import { stripMentions, syncMentionLinks } from "../../mentions";
import { ATLAS_STATUS_OPTIONS, atlasStatusLabel, strictnessLabel, worldAffects, worldPath, type EntryField } from "../../settingWorld";
import type { Setting, SettingEntry } from "../../types";
import { MentionText } from "../mentions/MentionText";
import { Modal } from "../Modal";
import { EntryEditor, FolderEditor, type Edit } from "./EncyclopediaDialogs";
import { folderOf, mentionText, preview, questions, starter, tagsOf, templateOf, templates, titleOf, typeOf } from "./encyclopedia";

export function SettingEncyclopedia({ setting, initial }: {setting: Setting; initial: string | null}) {
  const {data, error} = useResource<SettingEntry[]>(worldPath(setting.id));
  if (!data) return <p>{error || "Загрузка записей…"}</p>;
  return <Encyclopedia key={initial} setting={setting} entries={data} initial={initial} />;
}

function Encyclopedia({ setting, initial, entries }: {setting: Setting; initial: string | null; entries: SettingEntry[]}) {
  const folders = setting.passport?.world_folders ?? starter;
  const start = entries.find(e => e.id === Number(initial));
  const [section, setSection] = useState(initial === "notes" || start?.category === "notes" ? "notes" : "all");
  const [selected, setSelected] = useState(start?.id);
  const [focusArticle, setFocusArticle] = useState(!!start);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [status, setStatus] = useState("");
  const [reading, setReading] = useState(false);
  const [dialog, setDialog] = useState<"templates" | "folders" | "add" | null>(null);
  const [edit, setEdit] = useState<Edit>();
  const [history, setHistory] = useState<{id: number; section: string; query: string; filter: string; status: string}[]>([]);
  const [confirmDialog, confirm] = useConfirm();
  const run = useAction();
  const articles = entries.filter(e => e.category !== "notes");
  const notes = entries.filter(e => e.category === "notes").reverse();
  const notebook = section === "notes";
  const folder = folders.find(f => f.id === section || f.includes?.includes(section));
  const current = notebook ? "Задумки" : folder?.name ?? "Все записи";
  const categories = [
    {id: "all", name: "Все записи", count: articles.length},
    ...folders.map(f => ({...f, count: articles.filter(e => folderOf(e,folders) === f).length})),
    {id: "notes", name: "Задумки", count: notes.length},
  ];
  const needle = query.trim().toLowerCase();
  const list = (notebook ? notes : articles).filter(e => {
    if (folder && folderOf(e,folders) !== folder) return false;
    if (filter && templateOf(e.fields).id !== filter) return false;
    if (status && e.fields.status !== status) return false;
    if (!needle) return true;
    if (needle.startsWith("#")) return tagsOf(e).some(t => t.toLowerCase() === needle.slice(1));
    return [e.title, e.content, typeOf(e), folderOf(e,folders).name, ...Object.values(e.fields)].join(" ").toLowerCase().includes(needle);
  });
  const active = list.find(e => e.id === selected) ?? list[0];
  const index = list.indexOf(active);
  const related = active && !notebook ? articles.filter(e => active.related_entry_ids?.includes(e.id) || e.related_entry_ids?.includes(active.id)) : [];

  function choose(id: string) {
    setSection(id);
    setFocusArticle(false);
    setSelected(undefined);
    setQuery("");
    setHistory([]);
    setFilter("");
    setStatus("");
  }
  function show(entry: SettingEntry) {
    choose(entry.category === "notes" ? "notes" : folderOf(entry, folders).id);
    setSelected(entry.id);
    setFocusArticle(true);
  }
  function create(template = "free", note = false) {
    setDialog(null);
    setEdit({ mode: note ? "note" : "new", folder: (folder ?? folderOf(null,folders)).id, template });
  }
  async function remove(entry: SettingEntry) {
    if (!await confirm({ message: `Удалить запись «${titleOf(entry)}»?`, confirmLabel: "Удалить", danger: true })) return;
    await run(async () => {
      await write.del(`/setting-entries/${entry.id}`);
      await syncMentionLinks("setting", setting.id, mentionText(entry), "");
      return true;
    }, { affects: [...worldAffects(setting.id), {kind:"setting", id:setting.id}] });
  }

  const searching = query || filter || status;
  const empty = searching ?
    <button className="wiki-link" onClick={() => choose(section)}>Сбросить поиск</button> :
    <button className="wiki-link" onClick={() => create("free", notebook)}>{notebook ? "Записать мысль" : "Создать запись"}</button>;
  const icons: Record<string, NavIconName> = {
    all: "library", articles: "book", laws: "systems", culture: "players", conflicts: "swords", secrets: "eye", documents: "document", notes: "navPin",
  };

  return <div className={`wiki${reading ? " is-reading" : ""}${focusArticle && active ? " has-selection" : ""}`}>
    {confirmDialog}
    <header className="wiki-row wiki-header">
      <h1 hidden>{setting.name}</h1>
      <h2>Мир</h2>
      <input type="search" aria-label="Поиск по записям" value={query} placeholder={notebook ? "Поиск в задумках…" : folder ? "Поиск в категории…" : "Поиск по записям…"}
        onChange={e => { setSelected(undefined); setFocusArticle(false); setHistory([]); setQuery(e.target.value); }} />
      <DSeg label="Режим просмотра" items={[{id:"list", label:"Список"}, {id:"read", label:"Чтение"}]} value={reading ? "read" : "list"}
        onChange={id => {setReading(id === "read"); setFocusArticle(false);}} />
      <button className="d-btn" onClick={() => create("free",true)}>Задумка</button>
      <button className="d-btn d-btn--primary" onClick={() => create()}>+ Запись</button>
    </header>
    <div className="wiki-body">
      <nav className="wiki-nav" aria-label="Категории мира">
        <div className="wiki-row">
          <h2 className="d-plate">Категории</h2>
          <select aria-label="Категория" value={folder?.id ?? section} onChange={e => choose(e.target.value)}>
            {categories.map(c => <option key={c.id} value={c.id}>{c.name} ({c.count})</option>)}
          </select>
          <button className="wiki-plain" aria-label="Настроить категории" title="Настроить категории" onClick={() => setDialog("folders")}><NavIcon name="sliders" /></button>
        </div>
        {categories.map(c => <Fragment key={c.id}>
          {c.id === "notes" && <button className="wiki-plain wiki-add" onClick={() => setDialog("add")}>+ Своя категория</button>}
          <button className="wiki-plain wiki-category" aria-pressed={c.id === (folder?.id ?? section)} onClick={() => choose(c.id)}>
            <NavIcon name={icons[c.id] ?? "folder"} />{c.name}<small>{c.count}</small>
          </button>
        </Fragment>)}
        <button className="wiki-plain" onClick={() => setDialog("templates")}><NavIcon name="library" />Шаблоны<small>{templates.length}</small></button>
      </nav>
      <section className="wiki-list" aria-label="Записи">
        <div className="wiki-row">
          <h2>{current}</h2><small>{list.length}</small>
        </div>
        {!notebook && <div className="wiki-row wiki-filters">
          <select value={filter} aria-label="Фильтр по шаблону" onChange={e => { setFilter(e.target.value); setSelected(undefined); setHistory([]); }}>
            <option value="">Все шаблоны</option>{templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <select value={status} aria-label="Фильтр по статусу" onChange={e => { setStatus(e.target.value); setSelected(undefined); setHistory([]); }}>
            <option value="">Все статусы</option>{ATLAS_STATUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>}
        {list.map(e => <button key={e.id} className="wiki-plain wiki-item" aria-pressed={active === e}
          onClick={() => {setSelected(e.id); setFocusArticle(true); setHistory([]);}}>
          <strong>{stripMentions(titleOf(e))}</strong>
          {preview(e) && (e.title || e.content.includes("\n")) && <span>{stripMentions(preview(e)).slice(0,200)}</span>}
          {!notebook && <small>{folderOf(e,folders).name} · {typeOf(e)}</small>}
        </button>)}
        {!active && <><p>{searching ? "Ничего не найдено" : notebook ? "Задумок пока нет" : "Здесь пока нет записей"}</p>{empty}</>}
      </section>
      <article key={active?.id} className="wiki-article">
        {active ? <>
          {reading && <div className="wiki-row wiki-step">
            <button className="wiki-link" disabled={index === 0} onClick={() => setSelected(list[index-1].id)}>‹ Назад</button>
            <small>{index+1} / {list.length}</small>
            <button className="wiki-link" disabled={index === list.length-1} onClick={() => setSelected(list[index+1].id)}>Дальше ›</button>
          </div>}
          {history.length ? <button className="wiki-link" onClick={() => {
            const back = history[history.length-1];
            setSelected(back.id); setSection(back.section); setQuery(back.query); setFilter(back.filter); setStatus(back.status); setHistory(history.slice(0,-1));
          }}>← Назад к записи</button> :
            <button className="wiki-link wiki-back" onClick={() => {setFocusArticle(false); setReading(false);}}>← К списку</button>}
          <div className="wiki-row wiki-meta">
            <small>{notebook ? "Только для Мастера" : folderOf(active,folders).name + " / " + typeOf(active)}</small>
            {active.fields.status && <span className="wiki-stamp">{atlasStatusLabel(active.fields.status)}</span>}
            <div className="wiki-row">
              {notebook && <button className="d-btn d-btn--sm" onClick={() => setEdit({mode:"promote",source:active,folder:folderOf(null,folders).id})}>В мир</button>}
              <button className="d-btn d-btn--sm" onClick={() => setEdit({mode:"edit",source:active,folder:folderOf(active,folders).id})}><NavIcon name="edit" /> Править</button>
              <ArticleMenu
                duplicate={() => setEdit({mode:"copy",source:active,folder:folderOf(active,folders).id})}
                remove={() => remove(active)}
              />
            </div>
          </div>
          {(!notebook || active.title) && <h2>{titleOf(active)}</h2>}
          <div className="wiki-prose"><MentionText text={active.content} /></div>
          <div className="wiki-row">
            {tagsOf(active).map((tag,i) => <button key={i} className="wiki-link" onClick={() => {choose("all"); setQuery("#"+tag); setReading(false);}}>#{tag}</button>)}
          </div>
          <EntryDetails entry={active} reading={reading} />
          {!!related.length && <section className="wiki-related">
            <h3>Связанные записи</h3>
            <div className="wiki-row">
              {related.map(e => <button key={e.id} className="wiki-link" onClick={() => {
                setHistory([...history, {id: active.id, section, filter, query, status}]);
                setSection(folderOf(e,folders).id); setQuery(""); setFilter(""); setStatus(""); setSelected(e.id);
              }}>↗ {titleOf(e)}</button>)}
            </div>
          </section>}
        </> : <>
          <h2>{searching ? "Попробуйте другой запрос" : "Что вы знаете об этом мире?"}</h2>
          <p>Хватит одной фразы. Её можно оставить в задумках Мастера или сразу добавить в мир.</p>{empty}
        </>}
      </article>
    </div>
    {dialog === "templates" && <Modal wide className="wiki-dialog" ariaLabel="Шаблоны" onClose={() => setDialog(null)}>
      <h2>Шаблоны</h2>
      <div className="wiki-templates">{templates.map(t => <button className="wiki-plain wiki-item" key={t.id} onClick={() => create(t.id)}>
        <strong>{t.name}</strong>{t.hint}
      </button>)}</div>
    </Modal>}
    {(dialog === "folders" || dialog === "add") && <FolderEditor settingId={setting.id} folders={folders} add={dialog==="add"} close={() => setDialog(null)} />}
    {edit && <EntryEditor edit={edit} settingId={setting.id} folders={folders} entries={entries} close={() => setEdit(undefined)}
      saved={e => {setEdit(undefined); show(e);}} />}
  </div>;
}

function EntryDetails({ entry, reading }: {entry: SettingEntry; reading: boolean}) {
  const groups = questions(entry.category,entry.fields);
  function details(label: string, fields: EntryField[], open = false) {
    const filled = fields.filter(f => entry.fields[f.key]);
    if (!filled.length) return null;
    return <details className="wiki-details" open={open}>
      <summary>{label}</summary>
      {filled.map(({key,label}) => <Fragment key={key}>
        <h3>{label}</h3>
        <div className="wiki-prose"><MentionText text={key === "strictness" ? strictnessLabel(entry.fields[key]) : entry.fields[key]} /></div>
      </Fragment>)}
    </details>;
  }
  return <>
    {details("Подробности",[...groups.active,...groups.previous],reading || !entry.content)}
    {details("Контекст записи",groups.context)}
  </>;
}

function ArticleMenu({ duplicate, remove }: { duplicate: () => void; remove: () => void }) {
  const menu = useRef<HTMLDetailsElement>(null);
  function close() {
    if (!menu.current) return;
    menu.current.open = false;
    menu.current.querySelector("summary")?.focus();
  }
  useEffect(() => {
    function outside(event: Event) {
      const current = menu.current;
      if (current?.open && event.target instanceof Node && !current.contains(event.target)) current.open = false;
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape" && menu.current?.open) {
        event.preventDefault();
        close();
      }
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, []);
  return <details ref={menu} className="wiki-more">
    <summary aria-label="Действия с записью">•••</summary>
    <div>
      <button className="wiki-plain" onClick={() => { close(); duplicate(); }}>Дублировать</button>
      <button className="wiki-plain" onClick={() => { close(); remove(); }}>Удалить</button>
    </div>
  </details>;
}
