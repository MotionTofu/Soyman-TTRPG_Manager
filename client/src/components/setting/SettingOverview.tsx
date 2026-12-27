import { GenrePicker } from "../GenrePicker";
import { Fragment, useState } from "react";
import { Link } from "react-router-dom";
import { useResource } from "../../data/hooks";
import { chroniclePaths } from "../../data/settingPage";
import { stripMentions, syncMentionLinks } from "../../mentions";
import { MentionText } from "../mentions/MentionText";
import { MentionTextarea } from "../mentions/MentionTextarea";
import { isSafeImageUrl } from "../../utils/safeUrl";
import { useAuthenticatedFileUrl } from "../../utils/fileUrl";
import { useSettingCalendar } from "../../hooks/useSettingCalendar";
import { plural } from "../../sceneKinds";
import { PASSPORT_FIELDS, PASSPORT_NOT_THIS, worldPath } from "../../settingWorld";
import { monthName as monthNameOf, seasonAt } from "../chronicle/time";
import type { Campaign, Setting, SettingCycle, SettingEntry, SettingPassport } from "../../types";

import { Modal } from "../Modal";

const lines = [
  ["tone", "Атмосфера", "Как ощущается этот мир?"],
  ["features", "Особенности", "Что отличает его от других миров?"],
  ["activities", "Чем заняться", "Что здесь могут делать герои?"],
  ["inspiration", "Вдохновение", "Книги, фильмы, музыка…"],
] as const;

export interface SettingCounts {
  places: number;
  beings: number;
  communities: number;
  events: number;
  hasChronicle: boolean;
  hasAdventures: boolean;
  hasGallery: boolean;
  adventures: number;
  world: number;
}

const NO_ENTRIES: SettingEntry[] = [];
const NO_CYCLES: SettingCycle[] = [];

function passportText(p: SettingPassport): string {
  return [...lines.map(([key]) => p[key] ?? ""), ...PASSPORT_FIELDS.filter(f => f.key !== "tone").map((f) => p[f.key] ?? ""), p.not_this ?? "", ...(p.signature ?? [])].join("\n");
}

const ruDate = (iso: string) => iso.slice(0, 10).split("-").reverse().join(".");
const dayMonth = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00`).toLocaleDateString("ru-RU", { day: "numeric", month: "long" });

function campaignLine(c: Campaign): string {
  const held = c.held_sessions_count ?? 0;
  return [
    c.system_name,
    held ? `${held} ${plural(held, "сессия", "сессии", "сессий")}` : "не начата",
    c.status === "active" && c.next_planned_date ? `дальше ${dayMonth(c.next_planned_date)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

const STATUS: Record<string, string> = { active: "идёт", paused: "пауза", completed: "завершена" };

export function SettingOverview({
  setting,
  campaigns,
  counts,
  saving,
  savePatch,
  onNewCampaign,
  onGenres,
  onWorld,
  onSection,
  onGallery,
}: {
  setting: Setting;
  campaigns: Campaign[];
  counts: SettingCounts | null;
  saving: boolean;
  savePatch: (patch: Partial<Setting>) => Promise<boolean>;
  onNewCampaign: () => void;
  onGenres: () => void;
  onSection: (tab: "География" | "Население") => void;
  onWorld: (entry?: number | "notes") => void;
  onGallery: () => void;
}) {

  const passport = setting.passport ?? {};
  const [draft, setDraft] = useState<SettingPassport | null>(null);
  const [description, setDescription] = useState("");
  const [name, setName] = useState("");
  const [genres, setGenres] = useState(setting.genres ?? []);
  const [picking, setPicking] = useState(false);
  const entries = useResource<SettingEntry[]>(worldPath(setting.id)).data ?? NO_ENTRIES;
  const promised = entries.filter((e) => e.category === "activity" && e.fields.promised === "1");
  const pinned = setting.pinned_calendar_year != null && setting.pinned_calendar_month != null;
  const calendar = useSettingCalendar(pinned ? setting.id : null);
  const cycles = useResource<SettingCycle[]>(pinned ? chroniclePaths.cycles(setting.id) : null).data ?? NO_CYCLES;

  const cover = setting.thumbnail_image_url && isSafeImageUrl(setting.thumbnail_image_url) ? setting.thumbnail_image_url : null;
  const authCover = useAuthenticatedFileUrl(cover);
  const coverSrc = cover?.startsWith("/files/") ? authCover : cover;

  const notes = entries.filter(e => e.category === "notes").reverse();
  const legacy = [...PASSPORT_FIELDS, PASSPORT_NOT_THIS].filter(f => f.key !== "tone" && passport[f.key]?.trim());
  const pins = (passport.pinned_entries ?? []).flatMap(id => entries.filter(e => e.id === id && e.category !== "notes"));
  function editPassport() {
    setName(setting.name);
    setGenres(setting.genres ?? []);
    setDescription(setting.description ?? "");
    setDraft({ ...passport });
  }
  async function savePassport() {
    if (!draft || !name.trim()) return;
    const next = { ...draft };
    if (draft.signature) next.signature = draft.signature.map(s => s.trim()).filter(Boolean);
    if (await savePatch({ name: name.trim(), description, passport: next,
      ...(genres !== setting.genres && (genres.length || setting.genres?.length) ? { genres } : {}),
    })) {
      setDraft(null);
      await syncMentionLinks("setting", setting.id, [setting.description, passportText(passport)].join("\n"), [description, passportText(next)].join("\n"));
    }
  }

  const months = calendar?.months ?? [];
  const monthName = pinned && months.length ? monthNameOf(months, setting.pinned_calendar_month!) : null;
  const season = pinned ? seasonAt(cycles, months, setting.pinned_calendar_year!, setting.pinned_calendar_month!) : null;
  const hasPassport = !!(passportText(passport).trim() || pins.length || promised.length);
  const brief = !hasPassport && !!(setting.description || setting.genres?.length);
  const tooLong = draft && Object.values(draft).some(v => typeof v === "string" && v.length > 2000);
  return (
    <div className="set-ov">
      <header className={cover ? "set-hero" : "set-hero wiki-no-cover"}>
        <div className="set-hero__main">
          <div className="set-hero__file d-mono">
            <span>Сеттинг</span>
            {setting.code && <span>Код {setting.code}</span>}
            <span>С {ruDate(setting.created_at)}</span>
            {saving && <span aria-live="polite">Сохранение…</span>}
          </div>
          <h1 className="set-hero__title">{setting.name}</h1>
          <div className="set-hero__genres">
            {(setting.genres ?? []).map((g, i) => (
              <button key={i} type="button" className="set-gch" onClick={onGenres} title="Выбрать жанры">
                {g.subgenre ?? g.genre}
              </button>
            ))}
            <button type="button" className="set-gch is-add" onClick={onGenres}>
              + жанр
            </button>
          </div>
          {setting.description && <div className="wiki-prose"><MentionText text={setting.description} /></div>}
          {counts && <div className="wiki-row wiki-facts">
            {!!counts.places && <button className="wiki-link" onClick={() => onSection("География")}>{counts.places} {plural(counts.places, "место", "места", "мест")}</button>}
            {!!counts.beings && <button className="wiki-link" onClick={() => onSection("Население")}>{counts.beings} {plural(counts.beings, "существо", "существа", "существ")}</button>}
            {!!counts.communities && <button className="wiki-link" onClick={() => onSection("Население")}>{counts.communities} {plural(counts.communities, "сообщество", "сообщества", "сообществ")}</button>}
            {!!counts.world && <button className="wiki-link" onClick={() => onWorld()}>{counts.world} {plural(counts.world, "запись", "записи", "записей")} мира</button>}
          </div>}
          {pinned && <p>Сейчас {monthName ?? `${setting.pinned_calendar_month}-й месяц`} {setting.pinned_calendar_year}{season && ` · ${season}`}</p>}
          <div className="set-hero__cta wiki-row">
            <button type="button" className="d-btn d-btn--primary" onClick={onNewCampaign}>
              + Кампания в этом сеттинге
            </button>
            {brief && <button className="d-btn" onClick={editPassport}>Править паспорт</button>}
            {!cover && <button className="d-btn" onClick={onGallery}>+ Обложка</button>}
          </div>
        </div>
        {cover && <figure className="set-hero__cover">
          {coverSrc && <img src={coverSrc} alt={`Обложка: ${setting.name}`} />}
          <button type="button" className="set-hero__chg" onClick={onGallery}>Галерея</button>
        </figure>}
      </header>

      <div className="set-ov__cols">
        <section className={brief ? "d-block set-passport" : "d-focal set-passport"} aria-label={brief ? "Мир" : "Паспорт"}>
          {brief ? <div className="d-plate-row"><h2 className="d-plate">Мир</h2><button className="wiki-link" onClick={() => onWorld()}>Открыть записи мира ↗</button></div> : <>
          <div className="d-plate-row">
            <h2 className="d-plate">Паспорт</h2>
            {!draft && hasPassport && (
              <span className="d-end">
                <button type="button" className="d-btn d-btn--sm" onClick={editPassport}>
                  Править
                </button>
              </span>
            )}
          </div>

          <dl className="set-passport__dl">
            {lines.map(([key, label]) => {
              const links = key === "features" ? pins : key === "activities" ? promised : [];
              if (!passport[key] && !links.length) return null;
              return <Fragment key={key}>
                <dt>{label}</dt>
                <dd className="wiki-prose">
                  {passport[key] && <MentionText text={passport[key]} />}
                  {!!links.length && <div className="wiki-row">{links.map(e =>
                    <button className="wiki-link" key={e.id} onClick={() => onWorld(e.id)}>{e.title || "Без названия"} ↗</button>
                  )}</div>}
                </dd>
              </Fragment>;
            })}
          </dl>
          {!hasPassport && <>
            <p>Что отличает этот мир? Для начала достаточно одной фразы.</p>
            <button className="d-btn" onClick={editPassport}>Описать мир</button>
          </>}
          {!!(legacy.length || passport.signature?.length) && <details className="wiki-details">
            <summary>Из прежнего паспорта</summary>
            <dl className="set-passport__dl">
              {legacy.map(f => <Fragment key={f.key}><dt>{f.label}</dt><dd><MentionText text={passport[f.key]!} /></dd></Fragment>)}
              {!!passport.signature?.length && <><dt>Признаки</dt><dd>{passport.signature.map((s,i) => <div key={i}><MentionText text={s} /></div>)}</dd></>}
            </dl>
          </details>}
          </>}
          {draft && picking && <GenrePicker selected={genres} onSave={v => { setGenres(v); setPicking(false); }} onClose={() => setPicking(false)} />}
          {draft && !picking && <Modal wide className="wiki-dialog" ariaLabel="Паспорт сеттинга" onClose={() => setDraft(null)} closeOnBackdropClick={false}>
            <div className="wiki-form">
              <h2>Паспорт сеттинга</h2>
              <div className="wiki-form-body">
                <label>Название<input value={name} onChange={e => setName(e.target.value)} /></label>
                <div className="wiki-row">Жанры <button className="wiki-link" onClick={() => setPicking(true)}>
                  {genres.map(g => g.subgenre ?? g.genre).join(", ") || "Выбрать жанры"}
                </button></div>
                <label>Коротко о мире<MentionTextarea rows={2} defaultSettingId={setting.id} value={description} onChange={setDescription} /></label>
                {lines.map(([key, label, hint]) => <Fragment key={key}>
                  <label>{label}<MentionTextarea rows={2} defaultSettingId={setting.id} placeholder={hint} value={draft[key] ?? ""} onChange={v => setDraft({...draft, [key]: v})} /></label>
                  {key === "features" && <details className="wiki-details">
                    <summary>Выбрать особенности из «Мира» ({draft.pinned_entries?.length ?? 0})</summary>
                    <div className="wiki-choices">
                      {!entries.some(e => e.category !== "notes") && <p>Сначала добавьте запись во вкладке «Мир».</p>}
                      {entries.filter(e => e.category !== "notes").map(e => {
                        const ids = draft.pinned_entries ?? [];
                        return <label key={e.id}><input type="checkbox" checked={ids.includes(e.id)} onChange={ev => setDraft({...draft,
                          pinned_entries: ev.target.checked ? [...ids, e.id] : ids.filter(id => id !== e.id)})} />{e.title || "Без названия"}</label>;
                      })}
                    </div>
                  </details>}
                </Fragment>)}
                {!!(legacy.length || passport.signature?.length) && <details className="wiki-details">
                  <summary>Из прежнего паспорта</summary>
                  {legacy.map(f => <label key={f.key}>{f.label}<MentionTextarea defaultSettingId={setting.id} rows={2} value={draft[f.key] ?? ""} onChange={v => setDraft({...draft, [f.key]: v})} /></label>)}
                  {passport.signature?.map((_, i) => <label key={i}>Признак {i+1}
                    <input maxLength={2000} value={draft.signature?.[i] ?? ""} onChange={e => setDraft({...draft, signature: draft.signature?.map((v,j) => i === j ? e.target.value : v)})} />
                  </label>)}
                </details>}
                {tooLong && <p role="alert">Каждый ответ в паспорте может содержать до 2000 знаков.</p>}
              </div>
              <div className="wiki-actions">
                <button className="d-btn d-btn--primary" disabled={!name.trim() || saving || !!tooLong} onClick={savePassport}>Сохранить</button>
                <button className="d-btn" onClick={() => setDraft(null)}>Отмена</button>
              </div>
            </div>
          </Modal>}
        </section>

        <aside className="set-ov__side">
          <section className="d-block set-camps" aria-label="Кампании">
            <div className="d-plate-row">
              <h2 className="d-plate">Кампании</h2>
              <span className="d-note">{campaigns.length}</span>
            </div>
            {campaigns.length > 0 ? (
              campaigns.map((c) => (
                <Link key={c.id} className="set-camp" to={`/campaigns/${c.id}`}>
                  <b>{c.name}</b>
                  <small>{campaignLine(c)}</small>
                  <span className={`set-camp__st${c.status === "active" ? "" : " is-soft"}`}>{STATUS[c.status] ?? c.status}</span>
                </Link>
              ))
            ) : (
              <p className="muted">Кампаний в этом мире пока нет.</p>
            )}
          </section>
          {!!notes.length && <section className="d-block set-camps" aria-label="Задумки">
            <div className="d-plate-row">
              <h2 className="d-plate">Задумки</h2>
              <button className="wiki-link d-end" onClick={() => onWorld("notes")}>Все ({notes.length}) ›</button>
            </div>
            {notes.slice(0, 2).map(e => <div key={e.id}><button className="wiki-link" onClick={() => onWorld(e.id)}>{e.title || stripMentions(e.content).slice(0,80) || "Без названия"}</button></div>)}
          </section>}
        </aside>
      </div>
    </div>
  );
}
