import { useState } from "react";
import { Link } from "react-router-dom";
import type { WorkbookAnswers } from "@shared/workbooks";
import { useAction, useResource, write } from "../../data/hooks";
import { worldPath } from "../../settingWorld";
import type { Setting, SettingEntry } from "../../types";
import { useAuthenticatedFileUrl } from "../../utils/fileUrl";
import { isSafeImageUrl } from "../../utils/safeUrl";
import { randomUUID } from "../../utils/uuid";
import { stripMentions } from "../../mentions";
import { NavIcon } from "../NavIcons";
import { Modal } from "../Modal";
import { WORKBOOK_AFFECTS, type InstanceSummary, type WorkbookInstance } from "../workbooks/model";
import { EntryEditor, type Edit } from "./EncyclopediaDialogs";
import { starter, titleOf } from "./encyclopedia";
import { asText, items, tools, topics, updateRow, type ListTool, type Row, type Tool } from "./development";
import { DevelopmentDialog, type Task } from "./DevelopmentDialog";
import "./development.css";

type Props = { setting: Setting; onWorld: (id: number) => void };
type Book = InstanceSummary & { development: boolean; sheetLinks: { key: string; title: string }[] };

export function SettingDevelopment({ setting, onWorld }: Props) {
  const list = useResource<Book[]>(`/workbooks/instances?project_type=setting&project_id=${setting.id}`);
  const world = useResource<SettingEntry[]>(worldPath(setting.id));
  const [chosen, setChosen] = useState<number>();
  const books = list.data?.filter(book => book.development) ?? [];
  const selected = books.find(b => b.id === chosen) ?? books[0];
  const book = useResource<WorkbookInstance>(selected ? `/workbooks/instances/${selected.id}` : null);
  const error = list.error || world.error || book.error;
  if (error && (!list.data || !world.data || (selected && !book.data))) return <p role="alert">{error}</p>;
  if (!list.data || !world.data) return <p>Открываем разработку…</p>;
  return <section className="set-dev">
    {books.length > 1 && <label>Тетрадь разработки <select value={selected.id} onChange={e => setChosen(Number(e.target.value))}>
      {books.map(b => <option key={b.id} value={b.id}>{b.title}</option>)}
    </select></label>}
    <Workshop key={chosen ?? "current"} setting={setting} onWorld={onWorld} entries={world.data}
      previous={list.data.filter(b => !b.development)} fetched={book.data} loading={!!selected && !book.data} />
  </section>;
}

function Previous({ books }: { books: Book[] }) {
  if (!books.length) return null;
  return <section className="dev-previous">
    <h3>Прежние тетради</h3>
    {books.map(b => <div key={b.id}>
      <Link to={`/workbooks/${b.id}`}>{b.title} ↗</Link>
      <details className="wiki-details">
        <summary>{b.template_title} · Листы ({b.sheets})</summary>
        <div className="wiki-row">{b.sheetLinks?.map(s => <Link key={s.key} to={`/workbooks/${b.id}?sheet=${encodeURIComponent(s.key)}`}>{s.title}</Link>)}</div>
      </details>
    </div>)}
  </section>;
}

function Cover({ setting }: { setting: Setting }) {
  const url = setting.thumbnail_image_url && isSafeImageUrl(setting.thumbnail_image_url) ? setting.thumbnail_image_url : null;
  const auth = useAuthenticatedFileUrl(url);
  const src = url?.startsWith("/files/") ? auth : url;
  return <div className="dev-cover">
    {src && <img src={src} alt="" />}
    <strong>{setting.name}</strong>
  </div>;
}

function Workshop({ setting, entries, previous, onWorld, fetched, loading }: Props & {
  entries: SettingEntry[]; previous: Book[]; fetched?: WorkbookInstance; loading: boolean;
}) {
  const run = useAction();
  const [saved, setSaved] = useState<WorkbookInstance>();
  const [tool, setTool] = useState<Tool>();
  const [task, setTask] = useState<Task>();
  const [edit, setEdit] = useState<Edit>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [prompt, setPrompt] = useState<{topic: number; turn: number; question?: string; source?: string; id?: string}>();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [letter, setLetter] = useState<string>();
  const [preview, setPreview] = useState(false);
  const book = saved && (!fetched || (saved.id === fetched.id && saved.revision > fetched.revision)) ? saved : fetched;
  const answers = book?.answers ?? {};
  const ideas = items(answers, "ideas");
  const checks = items(answers, "checks");
  const hooks = items(answers, "hooks");
  const logs = items(answers, "review");
  const articles = entries.filter(e => e.category !== "notes");
  const notes = entries.filter(e => e.category === "notes").reverse();
  const questions = articles.filter(e => e.fields.status === "open_question");
  const pending = checks.filter(c => !c.solution?.trim());
  const decisions = checks.filter(c => c.solution?.trim());
  const primer = letter ?? asText(answers.primer?.text);
  const folders = setting.passport?.world_folders ?? starter;
  const find = (id?: string) => articles.find(e => String(e.id) === id);
  const last = ideas[0];
  const current = prompt ?? {
    topic: Math.max(0, topics.findIndex(([name]) => name === last?.topic)), turn: 1,
    question: last?.question, source: last?.sourceId, id: last?._id,
  };
  const group = topics[current.topic];
  const question = current.question || group[current.turn];
  const source = find(current.source);
  const answer = ideas.find(i => i._id === current.id || (!current.id && i.question === question && (i.sourceId || "") === (current.source || "")));
  const draftKey = JSON.stringify([question, current.source || "", answer?._id]);
  const text = drafts[draftKey] ?? answer?.text ?? "";
  const privateMark = <small className="dev-private"><NavIcon name="lock" /> Только Мастеру</small>;

  function open(next?: Tool) {
    setTool(next);
    setMessage("");
  }
  function another() {
    const turn = group.indexOf(question);
    if (tool === "ideas") {
      setPrompt({ topic: current.topic, turn: turn < 1 || turn + 1 >= group.length ? 1 : turn + 1, source: current.source });
    } else {
      setPrompt({ topic: (current.topic + 1) % topics.length, turn: 1, source: current.source });
    }
  }
  function nav(compact: boolean) {
    return <nav className="dev-tools" aria-label="Инструменты разработки">
      {tools.map(([key,icon,title,description]) => <button key={key} className="wiki-plain" aria-current={key === tool ? "page" : undefined}
        onClick={() => open(key)}>
        <NavIcon name={icon} /><span><b>{title}</b>{!compact && <small>{description}</small>}</span>
        {!compact && <NavIcon name="chevron" />}
      </button>)}
    </nav>;
  }
  function link(id?: string, fallback?: string) {
    const entry = find(id);
    return entry ? <button className="wiki-link" onClick={() => onWorld(entry.id)}>↗ {stripMentions(titleOf(entry))}</button>
      : fallback ? <span className="muted">{fallback}</span> : null;
  }
  function world(initial: NonNullable<Edit["initial"]>, note = false) {
    setEdit({ mode: note ? "note" : "new", folder: folders[0].id, initial });
  }
  async function save(next: WorkbookAnswers) {
    if (busy) return;
    setBusy(true);
    const result = await run(() => book
      ? write.put<WorkbookInstance>(`/workbooks/instances/${book.id}`, { revision: book.revision, answers: next })
      : write.post<WorkbookInstance>(`/workbooks/projects/setting/${setting.id}/development`, { answers: next }),
      { affects: WORKBOOK_AFFECTS, retry: false });
    setBusy(false);
    if (!result) return;
    setSaved(result);
    setTask(undefined);
    setMessage(book ? "Сохранено в тетради" : "Тетрадь создана, материал сохранён");
    return result;
  }
  const saveItem = (key: ListTool, row: Row) => save(updateRow(answers, key, row));
  async function saveIdea() {
    const row = { _id: answer?._id ?? randomUUID(), topic: group[0], question, text,
      sourceId: current.source ?? "", source: source ? titleOf(source) : answer?.source ?? "" };
    if (await saveItem("ideas", row)) {
      setPrompt({ ...current, id: row._id });
      setDrafts(old => { const next = { ...old }; delete next[draftKey]; return next; });
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(primer);
      setPreview(false);
      setMessage("Вводная скопирована");
    } catch {
      setPreview(false);
      setMessage("Выделите текст вводной и скопируйте его вручную.");
    }
  }
  function rowLinks(title: string, rows: SettingEntry[]) {
    return <><h3>{title} <small>{rows.length}</small></h3>
      {rows.map(e => <button className="wiki-plain dev-entry" key={e.id} onClick={() => onWorld(e.id)}>{stripMentions(titleOf(e))} ↗</button>)}
      {!rows.length && <p className="muted">Пока нет записей</p>}</>;
  }
  const resolved = decisions.length > 0 && <>
    <h3>Принятые решения</h3>
    {decisions.map(c => <div key={c._id} className="dev-entry">
      <b>{c.question}</b><p>{c.solution}</p>
      <button className="wiki-link" onClick={() => setTask({ kind: "solve", row: c })}>Пересмотреть</button>
    </div>)}
  </>;
  const again = <button className="wiki-link" onClick={another}><NavIcon name="rotateRight" />Другой вопрос</button>;
  const copyButton = <button className="d-btn" disabled={!primer.trim()} onClick={copy}>Скопировать текст</button>;
  if (loading && !book) return <p>Открываем тетрадь…</p>;
  if (!tool) return <>
    <div className="dev-home">
      <div>
        <div className="wiki-row dev-heading"><h2>Разработка</h2>{privateMark}</div>
        <p className="dev-hint">{book ? `Выберите, над чем поработать в сеттинге «${setting.name}».`
          : "Начните с любого инструмента. Тетрадь появится, когда вы впервые сохраните в ней материал."}</p>
        {nav(false)}
      </div>
      <div className="dev-right">
        <Cover setting={setting} />
        <section className="dev-paper">
          <div className="wiki-row dev-between"><span className="d-plate">Вопрос к миру</span>{again}</div>
          <h3>{question}</h3>
          <div className="wiki-row dev-between">{link(current.source, answer?.source)}
            <button className="d-btn d-btn--primary" onClick={() => open("ideas")}>{answer ? "Продолжить" : "Развить идею"} <NavIcon name="arrowRight" /></button>
          </div>
        </section>
        <div className="wiki-row dev-counts">
          <button className="wiki-plain" onClick={() => open("review")}>Открытые вопросы {questions.length}</button>
          <button className="wiki-plain" onClick={() => open("review")}>Задумки {notes.length}</button>
        </div>
      </div>
    </div>
    <Previous books={previous} />
  </>;

  return <div className="dev-desk">
    <div className="dev-rail">
      <button className="wiki-link" onClick={() => open()}>← Все инструменты</button>
      <Cover setting={setting} />
      {nav(true)}
      {book ? <Link to={`/workbooks/${book.id}`}>{book.title} ↗</Link> : <small>Тетрадь появится при первом сохранении в ней.</small>}
    </div>
    <div className="dev-work">
      <div className="wiki-row dev-heading"><h2>{tools.find(t => t[0] === tool)?.[2]}</h2>{privateMark}</div>
      {message && <p role="status">{message}</p>}
      {tool === "ideas" && <>
        <div className="wiki-row dev-topics">
          {topics.map(([name], i) => <button key={name} className="d-btn d-btn--sm" aria-pressed={i === current.topic}
            onClick={() => setPrompt({ topic: i, turn: 1, source: current.source })}>{name}</button>)}
        </div>
        <div className="wiki-row dev-between">
          <select aria-label="Основа из мира" value={source?.id ?? ""} onChange={e => setPrompt({ ...current, id: undefined, source: e.target.value })}>
            <option value="">Весь мир</option>
            {articles.map(e => <option key={e.id} value={e.id}>{stripMentions(titleOf(e))}</option>)}
          </select>{again}
        </div>
        {source && <div className="dev-extract">{link(current.source)}<p>{stripMentions(source.content)}</p></div>}
        <h3 className="dev-question">{question}</h3>
        <textarea className="dev-lines" rows={5} aria-label="Ваш ответ" placeholder="Запишите первую мысль…" value={text} disabled={busy}
          onChange={e => { setMessage(""); setDrafts({ ...drafts, [draftKey]: e.target.value }); }} />
        <div className="wiki-row dev-actions">
          <button className="d-btn d-btn--primary" disabled={busy || !text.trim()} onClick={saveIdea}>Сохранить в тетради</button>
          <button className="d-btn" onClick={() => world({ content: text, related: source ? [source.id] : [] })}>В мир</button>
          <button className="wiki-link" onClick={() => {
            const found = questions.find(q => q.title === question && (source ? q.related_entry_ids?.includes(source.id) : !q.related_entry_ids?.length));
            if (found) onWorld(found.id);
            else world({ title: question, content: text, status: "open_question", related: source ? [source.id] : [] });
          }}>Оставить вопрос открытым</button>
        </div>
        {ideas.some(row => row !== answer) && <h3>Другие ответы в тетради</h3>}
        {ideas.filter(row => row !== answer).map(row => <button key={row._id} className="wiki-plain dev-entry"
          onClick={() => setPrompt({ topic: Math.max(0,topics.findIndex(t => t[0] === row.topic)), turn: 1, source: row.sourceId, question: row.question, id: row._id })}>
          <b>{row.question}</b><small>{row.source}</small><span>{row.text}</span>
        </button>)}
      </>}
      {tool === "checks" && <>
        <div className="wiki-row dev-between dev-hint"><span>Сопоставьте две записи. Что в них не сходится?</span>
          <button className="d-btn d-btn--primary" disabled={articles.length < 2} onClick={() => setTask({ kind: "pair" })}>+ Сопоставить записи</button>
        </div>
        {articles.length < 2 && <p>Для сравнения нужны две записи во вкладке «Мир».</p>}
        {!pending.length && articles.length >= 2 && <p>Пока нет противоречий для проверки.</p>}
        {pending.map(row => <section key={row._id} className="dev-case">
          <div className="wiki-row">{link(row.firstId,row.first)}<NavIcon name="link" />{link(row.secondId,row.second)}</div>
          <h3>{row.question}</h3>
          <div className="dev-pair">{[row.firstId,row.secondId].map((id,i) =>
            <p className="dev-extract" key={i}>{stripMentions(find(id)?.content || "Нет текста")}</p>)}</div>
          <button className="d-btn" onClick={() => setTask({ kind: "solve", row })}>Записать решение</button>
        </section>)}
        {resolved}
      </>}
      {tool === "hooks" && <>
        <div className="wiki-row dev-between dev-hint"><span>Что смогут решить герои и чем они рискуют?</span>
          <button className="d-btn d-btn--primary" onClick={() => setTask({ kind: "hook" })}>+ Новая ситуация</button>
        </div>
        {!hooks.length && <p>Выберите основу из «Мира» или начните с самого выбора.</p>}
        {hooks.map(row => <section key={row._id} className="dev-case">
          {link(row.sourceId, row.source)}
          <h3>{row.text}</h3>
          <div className="wiki-row">
            <button className="wiki-link" onClick={() => setTask({ kind: "hook", row })}>Править</button>
            <button className="d-btn d-btn--sm" onClick={() => world({ content: row.text },true)}>В задумки</button>
          </div>
        </section>)}
      </>}
      {tool === "primer" && <>
        <p className="dev-hint">В предпросмотр попадёт только текст вводной. Проверьте его на спойлеры.</p>
        <div className="wiki-row dev-actions">
          <button className="d-btn d-btn--sm" disabled={!articles.length} onClick={() => setTask({ kind: "excerpt" })}>+ Фрагмент из «Мира»</button>
          <button className="d-btn d-btn--sm" onClick={() => setPreview(true)}><NavIcon name="eye" />Глазами игрока</button>
        </div>
        <textarea className="dev-lines" rows={10} aria-label="Вводная для игроков" placeholder="Что стоит знать перед игрой?"
          value={primer} disabled={busy} onChange={e => { setMessage(""); setLetter(e.target.value); }} />
        <div className="wiki-row dev-actions">
          <button className="d-btn d-btn--primary" disabled={busy || (!primer.trim() && !answers.primer?.text)}
            onClick={async () => {
              if (await save({ ...answers, primer: { ...answers.primer, text: primer } })) setLetter(undefined);
            }}>Сохранить в тетради</button>
          {copyButton}
        </div>
      </>}
      {tool === "review" && <>
        <p className="dev-hint">Выберите вопрос или задумку, чтобы открыть запись в «Мире».</p>
        {rowLinks("Открытые вопросы", questions)}
        {rowLinks("Задумки", notes)}
        <h3>Проверить связность <small>{pending.length}</small></h3>
        {pending.map(c => <button key={c._id} className="wiki-plain dev-entry" onClick={() => open("checks")}>{c.question} →</button>)}
        {!pending.length && <button className="wiki-link" onClick={() => open("checks")}>К проверке связности</button>}
        {resolved}
        <h3 className="wiki-row dev-between">Журнал правок <button className="d-btn d-btn--sm" onClick={() => setTask({ kind: "log" })}>+ Добавить</button></h3>
        {logs.map(row => <div className="dev-entry" key={row._id}><b>{row.date}</b><p>{row.text}</p></div>)}
        {!logs.length && <p className="muted">Здесь можно отметить, что изменилось и почему.</p>}
      </>}
    </div>
    {edit && <EntryEditor edit={edit} settingId={setting.id} entries={entries} folders={folders}
      close={() => setEdit(undefined)} saved={e => { setEdit(undefined); onWorld(e.id); }} />}
    {task && <DevelopmentDialog task={task} articles={articles} busy={busy} close={() => setTask(undefined)}
      save={saveItem} insert={piece => { setLetter([primer,piece].filter(Boolean).join("\n\n")); setTask(undefined); setMessage(""); }} />}
    {preview && <Modal wide className="wiki-dialog" ariaLabel="Глазами игрока" onClose={() => setPreview(false)}>
      <div className="wiki-form">
        <h2>{setting.name}</h2>
        <div className="wiki-form-body"><div className="wiki-prose">{primer || "Вводная пока пуста."}</div></div>
        <div className="wiki-actions"><button className="d-btn" onClick={() => setPreview(false)}>К редактору</button>{copyButton}</div>
      </div>
    </Modal>}
  </div>;
}
