import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { campaignPaths } from "../../data/campaigns";
import { useAction, useResource, write } from "../../data/hooks";
import { stripMentions, syncMentionLinks } from "../../mentions";
import type { CampaignDetail, CampaignMaterial, Setting } from "../../types";
import { Modal } from "../Modal";
import { MentionText } from "../mentions/MentionText";
import { MentionTextarea } from "../mentions/MentionTextarea";
import type { WorkbookInstance } from "../workbooks/model";
import { CampaignPassport } from "./CampaignPassport";
import { changes, core, legacy, target, type Answers } from "./overview";
import "../../pages/setting-encyclopedia.css";
import "./overview.css";

type Props = { campaign: CampaignDetail };
type Save = (patch: {passport: Record<string, unknown>; before: Record<string, unknown>}) => Promise<boolean>;

function usePassportSave(id: number) {
  const run = useAction();
  const [busy, setBusy] = useState(false);
  const save: Save = async patch => {
    if (busy) return false;
    setBusy(true);
    try {
      return (await run(() => write.put(`/campaigns/${id}/passport`, patch).then(() => true),
        { affects: [{ path: campaignPaths.detail(id) }], retry: false })) === true;
    } finally { setBusy(false); }
  };
  return { busy, save };
}

function Editor({ title, children, close, save, busy, disabled, extra }: {
  title: string; children: ReactNode; close: () => void; save: () => void; busy: boolean; disabled?: boolean; extra?: ReactNode;
}) {
  return <Modal ariaLabel={title} wide className="wiki-dialog" closeOnBackdropClick={false} onClose={() => { if (!busy) close(); }}>
    <div className="wiki-form">
      <h2>{title}</h2>
      <div className="wiki-form-body">{children}</div>
      <div className="wiki-actions">
        {extra && <div className="wiki-row profile-extra">{extra}</div>}
        <button className="d-btn" disabled={busy} onClick={close}>Отмена</button>
        <button className="d-btn d-btn--primary" disabled={busy || disabled} onClick={save}>Сохранить</button>
      </div>
    </div>
  </Modal>;
}

function Details({ values }: { values: Answers }) {
  const filled = legacy.filter(f => values[f.key]);
  return <>
    {core.filter(f => values[f.key]).map(f => <div key={f.key} className="co-answer"><h4>{f.label}</h4>
      <MentionText text={values[f.key]} /></div>)}
    {!!filled.length && <details className="wiki-details">
      <summary>Из прежнего паспорта</summary>
      {filled.map(f => <div className="co-answer" key={f.key}><h4>{f.label}</h4><MentionText text={values[f.key]} /></div>)}
    </details>}
  </>;
}

function TextEditor({ campaign, inline, close }: Props & { inline: boolean; close: () => void }) {
  const [initial] = useState<Answers>(() => campaign.passport ?? {});
  const [draft,setDraft] = useState<Answers>({});
  const { busy,save } = usePassportSave(campaign.id);
  const old = legacy.filter(f => initial[f.key]);
  const shown = core.filter(f => f.key === "promise" || initial[f.key] || f.key in draft);
  const remaining = core.filter(f => !shown.includes(f));
  const patch = changes(initial,draft);
  const tooLong = Object.values(patch.passport).some(t => t.length > 20000);
  const field = (f: typeof core[number]) => <label key={f.key}>{f.label}
    <MentionTextarea ariaLabel={f.label} rows={inline && f.key === "promise" ? 4 : 2} defaultSettingId={campaign.setting_id ?? undefined}
      placeholder={f.hint} value={draft[f.key] ?? initial[f.key] ?? ""} onChange={v => setDraft(prev => ({...prev,[f.key]:v}))} />
  </label>;
  const body = <>
    {shown.map(field)}
    {!!remaining.length && <div className="wiki-row">{remaining.map(f =>
      <button key={f.key} className="d-btn d-btn--sm" onClick={() => setDraft({...draft,[f.key]:""})}>+ {f.label}</button>)}</div>}
    {!!old.length && <details className="wiki-details"><summary>Из прежнего паспорта</summary>{old.map(field)}</details>}
    {tooLong && <p role="alert">Сократите изменённый ответ до 20 000 знаков.</p>}
  </>;
  async function submit() {
    if (await save(patch)) {
      close();
      const current = campaign.passport ?? {};
      void syncMentionLinks("campaign",campaign.id,Object.values(current).join("\n"),Object.values({...current,...patch.passport}).join("\n"));
    }
  }
  const disabled = tooLong || !Object.keys(patch.passport).length;
  return inline ? <div className="wiki-form">{body}<div className="wiki-row">
    <button className="d-btn d-btn--primary d-end" disabled={disabled || busy} onClick={submit}>Сохранить</button>
  </div></div> : <Editor title="Паспорт кампании" close={close} busy={busy} disabled={disabled} save={submit}>{body}</Editor>;
}

function Picker({ campaign, close }: Props & {close: () => void}) {
  const list = useResource<CampaignMaterial[]>(`/campaigns/${campaign.id}/passport/materials?setting=${campaign.setting_id}`);
  const [initial] = useState(() => campaign.passport_materials?.map(m => m.ref) ?? []);
  const [pins,setPins] = useState(initial);
  const [q,setQ] = useState("");
  const { busy,save } = usePassportSave(campaign.id);
  const matches = list.data?.filter(m => (m.name + " " + target(m.ref,campaign.setting_id!)[0]).toLowerCase().includes(q.toLowerCase().trim()));
  return <Editor title="Основа кампании" close={close} busy={busy} disabled={!list.data}
    save={async () => { if (await save({ passport:{ materials:pins }, before:{ materials:initial } })) close(); }}>
    <label>Поиск по материалам сеттинга<input type="search" value={q} onChange={e => setQ(e.target.value)} /></label>
    {list.error ? <p role="alert">{list.error}</p> : !matches ? <p>Загрузка…</p> : !matches.length ? <p>Материалов не найдено</p> :
      <div className="co-choices">{matches.map(m => <label key={m.ref}>
        <input type="checkbox" checked={pins.includes(m.ref)} onChange={e => setPins(e.target.checked ? [...pins,m.ref] : pins.filter(p => p !== m.ref))} />
        <span>{stripMentions(m.name) || "Без названия"}</span><small>{target(m.ref,campaign.setting_id!)[0]}</small>
      </label>)}</div>}
  </Editor>;
}

export function ProfileBook({ campaign, first }: Props & {first: boolean}) {
  const [editing,setEditing] = useState(false);
  const [picking,setPicking] = useState(false);
  const values = campaign.passport ?? {};
  const filled = [...core,...legacy].some(f => values[f.key]);
  return <section className={first ? "co-block d-focal" : "co-block d-block"}>
    {campaign.type === "oneshot" ? <CampaignPassport campaign={campaign} /> : <>
      <div className="d-gh"><h3 className="d-plate">Паспорт кампании</h3>
        {filled && <button className="d-end d-btn d-btn--sm" onClick={() => setEditing(true)}>Править</button>}
      </div>
      {filled && <Details values={values} />}
      {(!filled || editing) && <TextEditor campaign={campaign} inline={!filled} close={() => setEditing(false)} />}
    </>}
    {campaign.setting_id != null && <>
      <div className="d-gh co-base"><h4>Основа кампании</h4>
        <button className="d-end d-btn d-btn--sm" onClick={() => setPicking(true)}>+ Закрепить</button></div>
      {!campaign.passport_materials?.length && <p className="muted">Здесь можно закрепить записи «Мира», места, существ, сообщества и приключения.</p>}
      {campaign.passport_materials?.map(m => {
        const [type, to] = target(m.ref,campaign.setting_id!);
        return <Link key={m.ref} className="co-item" to={to}><span>{stripMentions(m.name) || "Без названия"}</span><small>{type} ›</small></Link>;
      })}
      {picking && <Picker campaign={campaign} close={() => setPicking(false)} />}
    </>}
  </section>;
}

export function FirstMeeting({ campaign, played }: Props & { played: boolean }) {
  const plan = campaign.passport?.first_prep ?? "";
  const [initial, setInitial] = useState("");
  const [draft, setDraft] = useState<string | null>(null);
  const { busy, save } = usePassportSave(campaign.id);
  const close = () => setDraft(null);
  if (played && !plan && draft === null) return null;
  const content = <div className="co-session">
    {plan ? <p className="co-letter">{plan}</p> : <p className="muted">Можно наметить первую сцену, даже если дата встречи пока неизвестна.</p>}
    <button className="d-btn" onClick={() => { setInitial(plan); setDraft(plan); }}>{plan ? "Править черновик" : "Подготовить встречу"}</button>
  </div>;
  return <>
    {played ? <details className="wiki-details"><summary>Черновик первой встречи</summary>{content}</details> : content}
    {draft !== null && <Editor title="Первая встреча" close={close} busy={busy}
      disabled={draft.trim() === initial || draft.length > 20000}
      save={async () => { if (await save(changes({ first_prep: initial }, { first_prep: draft }))) close(); }}>
      <label>План встречи<textarea rows={6} placeholder="С чего начнём игру?" value={draft} onChange={e => setDraft(e.target.value)} /></label>
      {draft.length > 20000 && <p role="alert">Сократите текст до 20 000 знаков.</p>}
    </Editor>}
  </>;
}

function SettingExcerpt({ id, append }: {id:number; append:(text:string)=>void}) {
  const list = useResource<{id:number;development:boolean}[]>(`/workbooks/instances?project_type=setting&project_id=${id}`);
  const bookId = list.data?.find(b => b.development)?.id;
  const book = useResource<WorkbookInstance>(bookId ? `/workbooks/instances/${bookId}` : null);
  const primer = book.data?.answers.primer?.text;
  const setting = useResource<Setting>(`/settings/${id}`).data;
  const text = typeof primer === "string" && primer.trim() ? primer : "";
  if (list.error || book.error) return <p role="alert">{list.error || book.error}</p>;
  return <>
    {text && <button className="d-btn d-btn--sm" onClick={() => append(text)}>+ Вводная сеттинга</button>}
    {setting?.description && <button className="d-btn d-btn--sm" onClick={() => append(setting.description)}>+ Описание сеттинга</button>}
  </>;
}

export function Invitation({ campaign, compact=false }: Props & {compact?:boolean}) {
  const [dialog,setDialog] = useState<"edit"|"preview"|null>(null);
  const intro = campaign.passport?.intro ?? "";
  const [initial,setInitial] = useState("");
  const [draft,setDraft] = useState("");
  const [message,setMessage] = useState("");
  const { busy,save } = usePassportSave(campaign.id);
  function open(mode:"edit"|"preview") {
    setInitial(intro); setDraft(intro); setDialog(mode); setMessage("");
  }
  async function copy() {
    try { await navigator.clipboard.writeText(draft); setMessage("Скопировано"); }
    catch { setMessage("Выделите текст и скопируйте вручную."); }
  }
  const append = (text:string) => setDraft(v => [v.trim(),stripMentions(text)].filter(Boolean).join("\n\n"));
  const preview = dialog === "preview";
  return <>
    {compact ? <button className="d-btn" onClick={() => open("edit")}>Вводная для игроков</button> :
      <section className="co-block d-block">
        <div className="d-gh"><h3 className="d-plate">Вводная для игроков</h3>
          <button className="d-btn d-btn--sm d-end" onClick={() => open("edit")}>{intro?"Править":"Составить"}</button></div>
        {intro ? <><p className="co-summary">{intro}</p><button className="d-btn" onClick={() => open("preview")}>Глазами игрока</button></> :
          <p className="muted">Соберите приглашение из материалов сеттинга и паспорта. Вы выбираете, что увидят игроки.</p>}
      </section>}
    {dialog && <Editor title={preview ? campaign.name : "Вводная для игроков"} close={() => setDialog(null)} busy={busy}
      disabled={draft.length > 20000 || draft.trim() === initial}
      save={async () => { if (await save(changes({intro:initial},{intro:draft}))) setDialog(null); }}
      extra={<><button className="d-btn" onClick={() => setDialog(preview ? "edit":"preview")}>{preview?"К тексту":"Глазами игрока"}</button>
        {preview && <button className="d-btn" disabled={!draft.trim()} onClick={copy}>Скопировать</button>}</>}>
      {preview ? <><p className="co-letter">{draft || "Приглашение пока пустое"}</p><p role="status">{message}</p></> : <>
        <div className="wiki-row">
          {campaign.setting_id && <SettingExcerpt id={campaign.setting_id} append={append} />}
          {core.map(f => campaign.passport?.[f.key] && <button className="d-btn d-btn--sm" key={f.key}
            onClick={() => append(campaign.passport![f.key])}>+ {f.label}</button>)}
        </div>
        <label>Текст приглашения<textarea rows={9} value={draft} onChange={e => { setMessage("");setDraft(e.target.value); }} /></label>
        <p className="muted">Проверьте текст на спойлеры. Сохранение не отправляет приглашение игрокам.</p>
      </>}
      {draft.length > 20000 && <p role="alert">Сократите текст до 20 000 знаков.</p>}
    </Editor>}
  </>;
}
