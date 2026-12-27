import { useState } from "react";
import { useAction, write } from "../../data/hooks";
import { syncMentionLinks } from "../../mentions";
import { ATLAS_STATUS_OPTIONS, ENTRY_TYPE, STRICTNESS_OPTIONS, worldAffects, type EntryField } from "../../settingWorld";
import type { Setting, SettingEntry, WorldFolder } from "../../types";
import { Modal } from "../Modal";
import { MentionTextarea } from "../mentions/MentionTextarea";
import { mentionText, questions, templateOf, templates, titleOf } from "./encyclopedia";

export type Edit = {
  source?: SettingEntry;
  mode: "edit" | "copy" | "promote" | "note" | "new";
  folder: string;
  template?: string;
  initial?: { title?: string; content: string; related?: number[]; status?: string };
};

export function EntryEditor({ edit, settingId, folders, entries, close, saved }: {
  edit: Edit; settingId: number; folders: WorldFolder[]; entries: SettingEntry[];
  close: () => void; saved: (e: SettingEntry) => void;
}) {
  const { source, mode } = edit;
  const existing = mode !== "copy" && source;
  const category = mode === "note" ? "notes" : mode === "promote" ? "article" : source?.category ?? "article";
  const note = category === "notes";
  const [title, setTitle] = useState(mode === "copy" ? `${source?.title} (копия)` : source?.title ?? edit.initial?.title ?? "");
  const [content, setContent] = useState(source?.content ?? edit.initial?.content ?? "");
  const [fields, setFields] = useState<Record<string, string>>({
    ...source?.fields, wiki_folder: edit.folder, wiki_template: edit.template ?? source?.fields.wiki_template ?? "free",
    ...(!note && mode !== "edit" ? { status: edit.initial?.status ?? "idea" } : {}),
  });
  const [links, setLinks] = useState(source?.related_entry_ids ?? edit.initial?.related ?? []);
  const [visible, setVisible] = useState(mode !== "copy" && !!source?.visible_to_players);
  const [panel, setPanel] = useState<"links" | "tags" | "more">();
  const [busy, setBusy] = useState(false);
  const run = useAction();
  const template = templateOf(fields);
  const groups = questions(category, fields);
  const available = groups.active.filter(f => fields[f.key] === undefined);
  const tooLong = Object.values(fields).some(v => v.length > 2000);
  const candidates = entries.filter(e => e.id !== (existing && existing.id) && e.category !== "notes");
  const incoming = existing ? candidates.filter(e => e.related_entry_ids?.includes(existing.id)) : [];
  const linkCount = new Set([...links,...incoming.map(e => e.id)]).size;
  const heading = note ? "Задумка" : mode === "promote" ? "Перенести в мир" : existing ? "Править запись" : "Новая запись";

  function change(key: string, value: string) {
    setFields(f => ({ ...f, [key]: value }));
  }
  function question({ key, label }: EntryField) {
    return <label key={key}>{label}
      {key === "strictness" ? <select value={fields[key] ?? ""} onChange={e => change(key, e.target.value)}>
        <option value="">Не выбрано</option>
        {STRICTNESS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select> : <MentionTextarea rows={2} defaultSettingId={settingId} value={fields[key] ?? ""} onChange={v => change(key, v)} />}
    </label>;
  }
  async function save() {
    setBusy(true);
    const changed = Object.fromEntries(Object.entries(fields).filter(([k,v]) => !existing || v !== existing.fields[k]));
    const body = {
      title: existing && title === existing.title ? title : title.trim(), content, category, fields: note ? {} : changed,
      visible_to_players: !note && visible, related_entry_ids: links,
    };
    const options = { affects: worldAffects(settingId), retry: false };
    const result = await run(() => existing
      ? write.put<SettingEntry>(`/setting-entries/${existing.id}`, body)
      : write.post<SettingEntry>("/setting-entries", { ...body, setting_id: settingId }), options);
    setBusy(false);
    if (!result) return;
    saved(result);
    await run(() => syncMentionLinks("setting", settingId, existing ? mentionText(existing) : "", mentionText(result)), options);
  }
  return <Modal wide className="wiki-dialog" ariaLabel={heading} onClose={close} closeOnBackdropClick={false}>
    <div className="wiki-form">
      <h2>{heading}</h2>
      <div className="wiki-form-body">
        {(!note || !!source?.title || !!edit.initial?.title) && <label>Название<input value={title} onChange={e => setTitle(e.target.value)} /></label>}
        {!note && <div className="wiki-row">
          <label>Категория<select value={fields.wiki_folder} onChange={e => change("wiki_folder",e.target.value)}>
            {folders.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select></label>
          <label>Шаблон<select value={template.id} onChange={e => change("wiki_template",e.target.value)}>
            {templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select></label>
        </div>}
        <label className="wiki-main-text">{note ? "Только для Мастера" : template.id === "free" ? "Текст" : template.hint}
          <MentionTextarea defaultSettingId={settingId} rows={5} value={content} onChange={setContent} placeholder={note ? "Запишите мысль…" : template.id === "free" ? template.hint : undefined} />
        </label>
        {!note && <>
          {groups.active.filter(f => fields[f.key] !== undefined).map(question)}
          {!!available.length && <div className="wiki-row wiki-add-detail">
            {available.map(({key,label}) => <button key={key} className="wiki-link" onClick={() => change(key, "")}>+ {label}</button>)}
          </div>}
          {(!!groups.previous.length || source?.fields.promised === "1") && <details className="wiki-details">
            <summary>Прежние поля · {ENTRY_TYPE.get(category)?.one ?? "другие шаблоны"}</summary>
            {groups.previous.map(question)}
            {category === "activity" && <label className="wiki-check"><input type="checkbox" checked={fields.promised === "1"}
              onChange={e => change("promised", e.target.checked ? "1" : "")} />Показывать в паспорте</label>}
          </details>}
          <div className="wiki-row wiki-tools">
            <button className="wiki-plain" aria-expanded={panel === "links"} onClick={() => setPanel(panel === "links" ? undefined : "links")}>
              Связи{linkCount > 0 && ` (${linkCount})`}
            </button>
            <button className="wiki-plain" aria-expanded={panel === "tags"} onClick={() => setPanel(panel === "tags" ? undefined : "tags")}>Теги</button>
            <button className="wiki-plain" aria-expanded={panel === "more"} onClick={() => setPanel(panel === "more" ? undefined : "more")}>Дополнительно</button>
            {visible && <small>Видно игрокам</small>}
          </div>
          {panel === "tags" && <label>Теги через запятую<input maxLength={2000} value={fields.wiki_tags ?? ""} onChange={e => change("wiki_tags", e.target.value)} /></label>}
          {panel === "more" && <>
            <label>Статус<select value={fields.status ?? ""} onChange={e => change("status",e.target.value)}>
              <option value="">Без статуса</option>
              {ATLAS_STATUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select></label>
            {groups.context.map(question)}
            <label className="wiki-check"><input type="checkbox" checked={visible} onChange={e => setVisible(e.target.checked)} />Видно игрокам</label>
          </>}
          {panel === "links" && <>
            {!!incoming.length && <p>На эту запись ссылаются {incoming.map(titleOf).join(", ")}. Входящие ссылки можно изменить в этих записях.</p>}
            <div className="wiki-choices">
              {!candidates.length && <p>Пока нет других записей.</p>}
              {candidates.map(e => <label key={e.id}>
                <input type="checkbox" checked={links.includes(e.id)} onChange={ev => setLinks(ev.target.checked ? [...links,e.id] : links.filter(id => id !== e.id))} />
                {titleOf(e)}
              </label>)}
            </div>
          </>}
        </>}
        {tooLong && <p role="alert">Ответы на вопросы могут содержать до 2000 знаков каждый.</p>}
      </div>
      <div className="wiki-actions">
        <button className="d-btn" onClick={close}>Отмена</button>
        <button className="d-btn d-btn--primary" disabled={busy || tooLong || (!existing && !title.trim() && !content.trim())} onClick={save}>Сохранить</button>
      </div>
    </div>
  </Modal>;
}

export function FolderEditor({ settingId, folders, add, close }: {
  settingId: number; folders: WorldFolder[]; add: boolean; close: () => void;
}) {
  const make = (): WorldFolder => ({ id: crypto.randomUUID(), name: "" });
  const [list, setList] = useState(() => add ? [...folders, make()] : folders);
  const [remove, setRemove] = useState<WorldFolder>();
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const run = useAction();
  const names = list.map(f => f.name.trim().toLowerCase());
  const repeated = new Set(names).size !== names.length;
  function move(i: number, step: number) {
    const next = list.slice();
    next.splice(i + step, 0, ...next.splice(i, 1));
    setList(next);
  }
  async function save() {
    setBusy(true);
    const success = await run(() => write.put<Setting>(`/settings/${settingId}`, { passport: { world_folders: list } }),
      { affects: [{kind: "setting", id: settingId}], retry: false });
    setBusy(false);
    if (success) close();
  }
  return <Modal ariaLabel="Категории мира" onClose={close} closeOnBackdropClick={false}>
    <div className="wiki-form">
      <h2>Категории мира</h2>
      {list.map((f,i) => <div key={f.id} className="wiki-row">
        <input aria-label={`Категория ${i+1}`} maxLength={100} value={f.name} placeholder="Своя категория"
          onChange={e => setList(list.map(item => item === f ? {...f, name: e.target.value} : item))} />
        <button className="d-btn d-btn--sm" aria-label={`Выше · ${f.name}`} disabled={!i} onClick={() => move(i,-1)}>↑</button>
        <button className="d-btn d-btn--sm" aria-label={`Ниже · ${f.name}`} disabled={i === list.length-1} onClick={() => move(i,1)}>↓</button>
        <button className="d-btn d-btn--sm" disabled={list.length === 1} aria-label={`Убрать · ${f.name}`}
          onClick={() => {setRemove(f); setTarget("");}}>×</button>
      </div>)}
      {remove ? <>
        <label>Куда перенести записи из «{remove.name}»?
          <select value={target} onChange={e => setTarget(e.target.value)}>
            <option value="">Выберите категорию</option>
            {list.filter(f => f.id !== remove.id).map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
        <div className="wiki-row">
          <button className="d-btn" onClick={() => setRemove(undefined)}>Оставить</button>
          <button className="d-btn" disabled={!target} onClick={() => {
            setList(list.filter(f => f.id !== remove.id).map(f => f.id === target
              ? {...f, includes: [...(f.includes ?? []), remove.id, ...(remove.includes ?? [])]} : f));
            setRemove(undefined);
          }}>Перенести и убрать категорию</button>
        </div>
      </> : <button className="wiki-link" onClick={() => setList([...list,make()])}>+ Своя категория</button>}
      {repeated && <span role="alert">Названия категорий должны отличаться.</span>}
      <div className="wiki-actions">
        <button className="d-btn" onClick={close}>Отмена</button>
        <button className="d-btn d-btn--primary" disabled={busy || !!remove || repeated || names.includes("")} onClick={save}>Сохранить</button>
      </div>
    </div>
  </Modal>;
}
