import type { DndCheck, DndCost, DndEffect } from "./components/dnd/effects";
import type { PresentationData, ShowDisplay } from "@shared/presentation";
import type { LitmStatus } from "@shared/litm/status";
import type { BookFormat, SearchFragment } from "@shared/searchText";
export type { PresentationData, PresentationLayer, ShowDisplay } from "@shared/presentation";

export interface System {
  id: number;
  name: string;
  /** Короткое сокращение модуля — «phb». См. Setting.code. */
  code: string | null;
  description: string;
  folder_path: string | null;
  thumbnail_image_path: string | null;
  thumbnail_image_url: string | null;
  created_at: string;
  archived_at: string | null;
  imported_at: string | null;
  /** Только в списке (`GET /systems`): кампании вне архива и статьи справочника. */
  campaigns_count?: number;
  entries_count?: number;
}

export interface SystemSection {
  id: number;
  system_id: number;
  position: number;
  name: string;
  kind: string;
  created_at: string;
}

export interface CompendiumEntry {
  id: number;
  system_id: number;
  section_id: number;
  parent_id: number | null;
  kind: string;
  name: string;
  level: number | null;
  data: Record<string, unknown>;
  description: string;
  /** Синонимы и оригинальное название — ищутся наравне с именем. */
  aliases: string[];
  name_original: string;
  /** Подпись пина на карте локации, если запись перетащили на карту. */
  short_name: string | null;
  position: number;
  created_at: string;
  /** Сколько карточек статблока у записи: бестиарий помечает значком те, у которых хотя бы одна. */
  statblock_count?: number;
  /** Статблок не перевёлся из текста книги в поля — фильтр «Требует разбора» бестиария. */
  statblock_review?: boolean;
  /** Собственный портрет записи (вкладка «Изображения») — плитка раздела, карточка существа, окна предпросмотра. */
  avatar_image_url?: string | null;
  /** Звезда бестиария — своя у каждого мастера. Приходит только со списком раздела. */
  favourite?: boolean;
  /** Боевые роли существа (макс 2) — приходят со списком раздела для плиток. */
  combat_roles?: string[];
  /** Паспортный DPR из первого dnd-статблока (средний урон за свой ход при всех
      попаданиях). null — статблока нет или атак не разобрано. Со списком раздела. */
  dpr?: number | null;
  /** DPR посчитан эвристикой неточно (показывается с «~»). */
  dpr_approx?: boolean;
  /** КЗ/хиты из первого dnd-статблока — подстановка под ручные data.ac/hp,
      если те пусты. Ручное поле, где оно заполнено, главнее. Со списком раздела. */
  statblock_ac?: string | null;
  statblock_hp?: string | null;
  /** История и Поведение существа бестиария — приходят только в GET одной записи. */
  chapters?: CompendiumEntryChapter[];
}

export interface CompendiumEntryChapter {
  id: number;
  entry_id: number;
  section: string;
  title: string;
  content: string;
  created_at: string;
}

export interface StorageProfile {
  id: string;
  name: string;
  dbDir: string;
  vaultRoot: string;
  createdAt: string;
}

export interface GalleryIssue {
  image_id: number; campaign_id: number; campaign_name: string; section_id: number; section_name: string; players: { id: number; name: string }[];
}

export interface GalleryImage {
  source_image_id?: number | null;
  issues?: GalleryIssue[];
  width?: number; height?: number; source_name?: string;
  archived_at?: string | null;
  id: number;
  owner_type: "character" | "being" | "location" | "community" | "campaign_player_section";
  owner_id: number;
  image_path: string;
  image_url: string;
  caption: string;
  position: number;
  created_at: string;
}

export interface Module {
  id: number;
  type: "system" | "setting";
  name: string;
  source: "local" | "imported";
  enabled: number;
  system_id: number | null;
  setting_id: number | null;
  created_at: string;
  remote_id?: string | null;
  remote_version?: string | null;
}

// One entry from the GitHub module catalog (GET /modules/catalog),
// cross-referenced server-side against what's already installed.
export interface ModuleCatalogEntry {
  remoteId: string;
  type: "system" | "setting";
  name: string;
  description: string;
  version: string;
  installedModuleId: number | null;
  installedVersion: string | null;
  updateAvailable: boolean;
  /** Минимальная версия приложения для этой записи каталога, если задана. */
  minAppVersion: string | null;
  /** Эта сборка старше минимальной: файл она прочтёт неправильно. */
  tooOld: boolean;
}

export type PaymentType = "free" | "paid" | "negotiable";
export type CampaignType = "campaign" | "oneshot";
export type PaymentFrequency = "per_session" | "per_month";
export type RateSplit = "per_person" | "per_table";

export interface SettingGenre {
  genre: string;
  subgenre?: string;
}

export interface Setting {
  id: number;
  name: string;
  /** Короткое сокращение модуля — «wdh». Идёт в ссылки внутри текстов вместо
      полного имени: см. client/src/mentions.ts. Пустой — значит имя. */
  code: string | null;
  description: string;
  genres?: SettingGenre[];
  background_image_path: string | null;
  background_image_url: string | null;
  thumbnail_image_path: string | null;
  thumbnail_image_url: string | null;
  folder_path: string | null;
  calendar_era: string;
  pinned_calendar_year: number | null;
  pinned_calendar_month: number | null;
  created_at: string;
  archived_at: string | null;
  imported_at: string | null;
  /** Паспорт на «Обзоре» (разбор профиля сеттинга, Q2/Q8). Ключи — settingWorld.ts. */
  passport?: SettingPassport;
}

export interface WorldFolder {
  id: string;
  name: string;
  /** При удалении папки её записи остаются на месте, меняется только принадлежность. */
  includes?: string[];
}

export interface SettingPassport {
  activities?: string;
  inspiration?: string;
  features?: string;
  pinned_entries?: number[];
  world_folders?: WorldFolder[];
  promise?: string;
  premise?: string;
  experience?: string;
  tone?: string;
  scale?: string;
  not_this?: string;
  signature?: string[];
}

/** Группа в списке — папка, которую владелец заводит сам. Таблицы у каждого
 *  вида свои (`setting_groups`, `campaign_groups`, `system_groups`,
 *  `player_groups`), а строка одна и та же; полоса групп — `GroupTabs`. */
export interface EntityGroup {
  id: number;
  name: string;
  sort_order: number;
  created_at: string;
}

export type SettingGroup = EntityGroup;
export type CampaignGroup = EntityGroup;
export type SystemGroup = EntityGroup;
export type PlayerGroup = EntityGroup;

export interface CalendarMonth {
  id: number;
  setting_id: number;
  position: number;
  name: string;
  days: number;
}

export interface CalendarWeekday {
  id: number;
  setting_id: number;
  position: number;
  name: string;
}

export interface SettingCalendar {
  months: CalendarMonth[];
  weekdays: CalendarWeekday[];
  era: string;
}

export type DateRecurrence = "once" | "annual" | "monthly" | "weekly" | "custom";

export interface CustomRule {
  kind: "every" | "ordinal";
  every_n?: number;
  every_unit?: string;
  ordinal?: number;
  ordinal_unit?: string;
  in_unit?: string;
}

export interface ImportantDate {
  id: number;
  owner_type: "being" | "community" | "location" | "setting";
  owner_id: number;
  owner_name?: string;
  title: string;
  description: string;
  date_type: string;
  color: string;
  recurrence: DateRecurrence;
  custom_rule: string;
  year: number | null;
  month: number | null;
  day: number;
  /** Связанное событие Хроники мира (только для локации, когда дата ушла в хронику). */
  source_event_id?: number | null;
  created_at: string;
}

export interface ChronicleSession {
  id: number;
  campaign_id: number;
  event_id: number;
  link_id: number;
  title: string | null;
  date: string;
  status: string;
  session_number: number;
}

export interface CampaignCalendarEvent extends EventTimeFields {
  avatar_image_url?: string | null;
  thumbnail_image_url?: string | null;
  full_description?: string;
  consequences?: string;
  visible_to_players?: number;
  player_text?: string;
  setting_id?: number | null;
  campaign_name?: string;
  sessions?: ChronicleSession[];
  /** Участники и места события (отношения в обе стороны) — для строки Хроники. */
  participants?: { type: string; id: number; name: string }[];
  /** Хроника кампании (спека campaign-paper, Q28): своё или событие сеттинга живым. */
  source?: "campaign" | "setting";
  /** Событие сеттинга, скрытое у этой кампании. */
  hidden?: number;
  id: number;
  campaign_id: number;
  title: string;
  description: string;
  inworld_year: number;
  inworld_month: number;
  inworld_day: number;
  important: number;
  created_at: string;
}

/** Точность даты события: её задаёт масштаб, на котором событие поставили. */
export type DatePrecision = "century" | "decade" | "year" | "month" | "day";
/** Предстоит / случилось / отменено. */
export type EventStatus = "upcoming" | "happened" | "cancelled";

/** Общие поля времени у обеих таблиц событий. */
export interface EventTimeFields {
  date_precision: DatePrecision;
  /** Конец периода. Пусто — событие точечное, а не растянутое. */
  inworld_year_end: number | null;
  inworld_month_end: number | null;
  inworld_day_end: number | null;
  status: EventStatus;
  /** Чем отменилось: что игроки сделали, чтобы этого не произошло. */
  cancel_note: string;
}

/** Цикл сеттинга: «каждые N дней, начиная с такой-то даты». */
export interface SettingCycle {
  id: number;
  setting_id: number;
  name: string;
  period_days: number;
  anchor_year: number;
  anchor_month: number;
  anchor_day: number;
  position: number;
  /** Цикл кампании (разбор 2026-10-02, Q9); null — цикл сеттинга. */
  campaign_id: number | null;
  points: SettingCyclePoint[];
}

/** Группа циклов — фильтр панели циклов в Хронике; цикл бывает в нескольких. */
export interface SettingCycleGroup {
  id: number;
  name: string;
  position: number;
  /** Группа кампании (Q12); null — группа сеттинга. */
  campaign_id: number | null;
  cycle_ids: number[];
}

/** Именованная точка внутри оборота: «полнолуние» на 14-м дне. */
export interface SettingCyclePoint {
  /** Ключ клиентской палитры; null — прежнее чередование. */
  color?: string | null;
  id: number;
  cycle_id: number;
  name: string;
  /** Начало — день внутри оборота, с нуля. */
  day_offset: number;
  /** Конец включительно; null — отметка одного дня; меньше начала — через конец оборота. */
  day_end: number | null;
  position: number;
}

export interface SettingCalendarEvent extends EventTimeFields {
  avatar_image_url?: string | null;
  thumbnail_image_url?: string | null;
  sessions?: ChronicleSession[];
  id: number;
  setting_id: number;
  title: string;
  /** Короткая строка для хроники; развёрнутый текст — в профиле события. */
  description: string;
  full_description: string;
  consequences: string;
  /** Игроцкий текст (Кабинет игрока, шаг 2): что рассказываем игрокам. */
  player_text: string;
  inworld_year: number;
  inworld_month: number;
  inworld_day: number;
  important: number;
  visible_to_players: number;
  created_at: string;
  /** Приходит только у одиночного события — для хлебных крошек профиля. */
  setting_name?: string;
}

export type CampaignRole = "gm" | "player";

export interface Campaign {
  id: number;
  name: string;
  role: CampaignRole;
  system_id: number | null;
  system_name?: string;
  setting_id: number | null;
  setting_name?: string;
  status: string;
  type: CampaignType;
  payment_type: PaymentType;
  payment_frequency: PaymentFrequency;
  rate_split: RateSplit;
  session_rate: number;
  currency: string;
  background_image_path: string | null;
  background_image_url: string | null;
  thumbnail_image_path: string | null;
  thumbnail_image_url: string | null;
  group_theme_litm: string | null;
  pinned_calendar_year: number | null;
  pinned_calendar_month: number | null;
  player_count?: number;
  held_sessions_count?: number;
  next_planned_date?: string | null;
  last_played_date?: string | null;
  folder_path: string | null;
  /** Папки кампании нет в хранилище (удалили или перенесли) — считает сервер. */
  folder_missing?: boolean;
  created_at: string;
  archived_at: string | null;
}

export type RosterStatus = "active" | "left";

export interface RosterPlayer extends Player {
  roster_status: RosterStatus;
  /** Последняя сыгранная встреча игрока в кампании; нет — ещё не играли. */
  last_session_date?: string | null;
  last_session_attended?: number | null;
}

export interface CampaignMaterial { ref: string; name: string }

export interface CampaignDetail extends Campaign {
  passport_materials?: CampaignMaterial[];
  /** Паспорт кампании (спека campaign-paper, Q16) — ключи CAMPAIGN_PASSPORT_FIELDS. */
  passport?: Record<string, string>;
  roster: RosterPlayer[];
  finance: { earned: number | null; earnedByCurrency?: {currency:string|null;earned:number}[]; heldSessions: number };
}

export interface Player {
  id: number;
  name: string;
  notes: string;
  folder_path: string | null;
  created_at: string;
  archived_at: string | null;
  thumbnail_image_url: string | null;
  avatar_image_path: string | null;
  avatar_image_url: string | null;
  next_planned_date?: string | null;
}

export interface CharacterChapter {
  id: number;
  character_id: number;
  section: "personality" | "backstory" | "personal_arc" | "current_situation" | "future_thoughts" | "inventory"
    // Зацепки — подготовка Мастера, игроку сервер их не отдаёт (Q16, №22).
    | "hooks";
  title: string;
  content: string;
  image_path: string | null;
  image_url: string | null;
  created_at: string;
}

export type CharacterStatus = "active" | "reserve" | "temporary" | "dead" | "gone";

export interface Character {
  id: number;
  player_id: number;
  player_name?: string;
  campaign_id: number | null;
  campaign_name?: string | null;
  campaign_setting_id?: number | null;
  /** Система кампании (или своя у персонажа без кампании) — GET /characters/:id. */
  system_name?: string | null;
  system_code?: string | null;
  /** Кампания персонажа ушла в архив — игрок может вывести его «без кампании». */
  campaign_archived?: number;
  /** Заявка «без кампании» → кампания, ждёт Мастера (гриллинг «персонаж = лист», Q11). */
  requested_campaign_id?: number | null;
  requested_campaign_name?: string | null;
  character_name: string;
  short_name: string | null;
  /** Статус в истории кампании (гриллинг «Партия», Q19). */
  status?: CharacterStatus;
  backstory: string;
  statblock: string;
  current_situation: string;
  personal_arc: string;
  future_thoughts: string;
  connections_notes: string;
  avatar_image_path: string | null;
  avatar_image_url: string | null;
  thumbnail_image_path: string | null;
  thumbnail_image_url: string | null;
  folder_path: string | null;
  created_at: string;
  archived_at: string | null;
  chapters?: CharacterChapter[];
  important_dates?: ImportantDate[];
}

export interface PlayerDetail extends Player {
  characters: PlayerCharacter[];
  /** «Чем увлечён» (спека campaign-paper, Q47; словарь — player_interest). */
  interest?: string;
}

// Персонаж в профиле игрока (GET /players/:id): сервер прикладывает сводку
// по первичному чарнику — какой лист открывать по «Чарник →» и что писать в
// строке «система + системная инфа» (вид/класс/подкласс/уровень для D&D).
export interface PlayerCharacter extends Character {
  /** Система кампании персонажа (systems.name через campaigns.system_id). */
  campaign_system_name?: string | null;
  /** Id первичного чарника — цель ссылки «Чарник →» (/characters/:id/sheet). */
  sheet_statblock_id?: number | null;
  /** Формат первичного чарника: dnd_character | litm_character | zip_character | … */
  statblock_format?: string | null;
  /** Имя системы листа (из systemId содержимого, иначе системы персонажа/кампании). */
  system_name?: string | null;
  /** Системная инфа: D&D — «вид · класс — подкласс уровень», LitM — темы, ZIP — типаж/уровень. */
  system_info?: string | null;
}

export interface GmReminder {
  id: number;
  target_type: "player" | "campaign" | "character";
  target_id: number;
  message: string;
  created_at: string;
  read_at?: string | null;
  /** «К сессии №N» (В4): ссылка; номер и дата считает сервер при чтении. */
  due_session_id?: number | null;
  due?: ReminderDue | null;
}

/** Вычисленный срок: сессия в архиве уже заменена следующей; истёкшее — проведена. */
export interface ReminderDue {
  session_id: number;
  number: number;
  date: string;
  expired: boolean;
}

export type StatblockFormat =
  | "text"
  | "litm_character"
  | "litm_challenge"
  | "dnd_character"
  | "dnd_creature"
  | "zip_character"
  | "zip_creature";

export interface ZipFeature {
  entryId: number | null;
  name: string;
  description: string;
  sourceArchetypeId?: number | null;
  level?: number | null;
}
export interface ZipEquipmentItem {
  entryId: number | null;
  name: string;
  qty: string;
  weight: string;
  load: string;
  cost: string;
  damage?: string;
  range?: string;
  mode?: "Р" | "С" | "А";
  ammo?: string;
  armorBonus?: string;
  equipped: boolean;
  notes: string;
}
export interface ZipGiftInstance {
  entryId: number | null;
  name: string;
  difficulty: string;
  enhancements: string[];
  preparationTurns: string;
}
export interface ZipCharacterData {
  systemId: number | null;
  characterName: string;
  playerName: string;
  abilities: { tel: string; lov: string; raz: string };
  keyAbility: "tel" | "lov" | "raz";
  level: string;
  experience: string;
  skills: { atletika: string; ulovki: string; znaniya: string; obschenie: string };
  specialization: string;
  specializationPoints: string;
  characterTypeId: number | null;
  characterTypeName: string;
  talents: ZipFeature[];
  talisman: string;
  talismanBurned: boolean;
  health: { resilienceCurrent: string; telCurrent: string; razCurrent: string; lovCurrent: string };
  defenseMisc: string;
  carry: { extraSlots: string };
  languages: string[];
  equipment: ZipEquipmentItem[];
  coins: string;
  hiredMercs: { entryId: number | null; name: string; position: string; treachery: string; wage: string }[];
  gifts: ZipGiftInstance[];
  echo: string;
  notes: string;
}
export interface ZipCreatureData {
  name: string;
  level: string;
  resilience: string;
  competence: string;
  meleeAttack: string;
  rangedAttack: string;
  damage: string;
  defense: string;
  resolve: string;
  behavior: string;
  features: ZipFeature[];
  equipment: string;
  habitat: string;
  treasure: string;
  notes: string;
}
export interface Statblock {
  id: number;
  owner_type: "character" | "being" | "compendium_entry";
  owner_id: number;
  kind: "short" | "full";
  format: StatblockFormat;
  content: string;
  note: string;
  theme: string | null;
  density: string | null;
  avatar_image_path: string | null;
  avatar_image_url: string | null;
  created_at: string;
  /** Когда статблок удалён (мягко). Приходит только из корзины —
   *  `GET /statblocks?...&archived=1`; в обычном списке таких строк нет. */
  archived_at?: string | null;
  /** Версия строки: страховка для сохранения снимком целиком (см.
   *  server/src/db/statblockContent.ts). Быстрые правки идут патчем и на неё
   *  не смотрят. Пусто у статблоков, записанных до появления колонки. */
  updated_at?: string | null;
}

export type LitMPower = "" | "origin" | "adventure" | "greatness" | "variable";

export interface LitMImprovement {
  text: string;
  active: boolean;
}

export interface LitMThemeCard {
  power: LitMPower;
  themeType: string;
  name: string;
  powerTags: string[];
  weaknessTags: string[];
  quest: string;
  improve: number;
  abandon: number;
  milestone: number;
  specialImprovements: LitMImprovement[];
  /** Вычеркнутые теги силы (и имя темы как её главный тег) — по тексту тега.
   *  Возвращаются на Привале (Q10–Q11 пульта LitM, Backlog Д33). */
  scratchedTags?: string[];
  /** Размышление в передышке (A181): улучшение положено, игрок выбирает его на листе. */
  improvementPending?: boolean;
}

export interface LitMCharacterData {
  characterName: string;
  playerName: string;
  promise: string;
  quest: string;
  fellowshipRelationship: string;
  companionCharacterType?: string;
  companionCharacterId?: number;
  companionCharacterName?: string;
  companionRelationshipTag: string;
  quintessences: string;
  backpack: string[];
  specialImprovements: string;
  notes: string;
  themes: LitMThemeCard[];
  storyThemes: LitMThemeCard[];
  fellowshipTheme: LitMThemeCard;
  /** Статусы героя — карточки учёта 1–6 (Q5): пишет пульт, правит игрок. */
  statuses?: LitmStatus[];
  /** Теги отношений Содружества с другими героями (A181) — по одному на героя. */
  relationships?: LitMRelationship[];
}

export interface LitMRelationship {
  characterId: number;
  name: string;
  tag: string;
}

export interface LitMChallengeData {
  title: string;
  role: string;
  roles?: string[];
  mightLevel: "origin" | "adventure" | "greatness" | "variable";
  might: number;
  tagsAndStatuses: string;
  limits: string;
  threatsConsequences: string;
  specialFeatures: string;
}

// Типы D&D 5.5 переехали в общий с сервером пакет: нормализация листа должна
// быть одна на обе стороны, а значит и тип — один. Реэкспорт оставлен, чтобы
// 213 файлов, импортирующих `types.ts`, не пришлось править.
export type {
  DndAbilityScores,
  DndActionTiming,
  DndManualAttack,
  DndFeature,
  DndClassEntry,
  DndAbilityKey,
  DndAbilityBonus,
  DndSkillProfLevel,
  DndSpellPreparedState,
  DndCharacterData,
  DndElixir,
  DndPinnedAction,
  DndCompanion,
  DndMasteredWeapon,
  DndEquipmentItem,
  DndReplicaScheme,
  DndReplicaItem,
  DndCoins,
  DndEquipmentSection,
  DndProficiencyEntry,
  DndProficiencyKind,
  DndSpellEntry,
  DndCreatureSpeed,
  DndCreatureHitPoints,
  DndCreatureArmorClass,
  DndCreatureChallenge,
  DndCreatureSpellFrequency,
  DndCreatureSpellSlotLevel,
  DndAttackRollType,
  DndCreatureSpell,
  DndCreatureSpellcasting,
  DndCreatureSense,
  DndActionCategory,
  DndCreatureAction,
  DndActionInflicts,
  DndActionUses,
  DndLegendaryActionEntry,
  DndCreatureLegendary,
  DndCreatureEquipmentItem,
  DndCreatureLootItem,
  DndCreatureLootCurrency,
  DndCreatureLoot,
  DndCreatureData,
} from "@shared/dnd/types";


// «Перенесена» была четвёртым статусом при старом «переносе», который
// заводил новую сессию вместо правки даты. Перенос убран, дата правится
// прямо на сессии — статус больше не нужен.
export type SessionStatus = "planned" | "held" | "cancelled" | "waiting";

// A session that @-mentions some other entity — see GET /links/mentioning-sessions.
export interface MentioningSession {
  id: number;
  date: string;
  title: string | null;
  session_number: number | null;
  campaign_id: number;
  campaign_name: string;
  status?: SessionStatus;
}

export type SessionLiveMode = "live" | "rehearsal";

/** Идущая сессия (GET /sessions/live) — одна на всё приложение. */
export interface LiveSession {
  id: number;
  campaign_id: number;
  campaign_name: string;
  setting_id: number | null;
  title: string | null;
  date: string;
  live_mode: SessionLiveMode;
  session_number: number;
}

/** Сообщение ленты сессии (GET /sessions/:id/notes). */
export interface SessionNote {
  id: number;
  session_id: number;
  text: string;
  /** Дата в мире на момент записи, "Y-M-D"; null — полоса времени не велась. */
  inworld_date: string | null;
  created_at: string;
  updated_at: string;
}

export interface SessionSummary {
  id: number;
  campaign_id: number;
  campaign_name?: string;
  date: string;
  title: string | null;
  status: SessionStatus;
  payment_override: PaymentType | null;
  effective_payment_type: PaymentType;
  session_number?: number;
  campaign_role?: CampaignRole;
  /** Лента сессии одним текстом, строки по порядку (хроника, фильтр, превью). */
  notes_text?: string | null;
  /** Идёт ли сессия: 'live' — «Начать», 'rehearsal' — тестовый прогон. */
  live_mode?: SessionLiveMode | null;
  /** Когда нажали «Начать» (UTC, «YYYY-MM-DD HH:MM:SS») — таймер Пульта. */
  live_started_at?: string | null;
  idea_notes?: string;
  inworld_year: number | null;
  inworld_month: number | null;
  inworld_day: number | null;
  inworld_year_end: number | null;
  inworld_month_end: number | null;
  inworld_day_end: number | null;
  start_time: string | null;
  /** Хвосты строки на вкладке «Сессии»: только список кампании их отдаёт. */
  attended_count?: number;
  attendance_total?: number;
  /** Игроков ростера, не доплативших за сессию, — тем же счётом, что долги. */
  unpaid_count?: number;
}

export interface AttendanceRow {
  eligible?: number;
  player_id: number;
  name: string;
  attended: number;
  amount_paid: number;
  /** Прощённое Мастером. Долг закрывает, в «заработано» не идёт. */
  amount_forgiven: number;
}

/** Неоплаченная сессия — считается сервером, нигде не хранится. */
export interface UnpaidSession {
  currency?: string;
  session_id: number;
  campaign_id: number;
  campaign_name: string;
  date: string;
  title: string | null;
  expected: number;
  paid: number;
  forgiven: number;
}

/** Долг одного игрока по одной кампании (GET /campaigns/:id/debts). */
export interface CampaignDebt {
  currency?: string;
  player_id: number;
  player_name: string;
  owed: number;
  sessions: number;
}

export interface SessionDetail extends SessionSummary {
  main_events?: string;
  main_events_visible?: number;
  price?: {amount:number; unit:string; model:string; policy:string; booked:boolean; fixed:boolean; revision:string};
  /** Паспорт вечера кроме обещания (оно — idea_notes): спека campaign-paper, Q42. */
  passport?: Record<string, string>;
  /** «Что изменилось» по осям outcomes (Q45). */
  outcomes?: Record<string, string>;
  stake_override: number | null;
  idea_notes: string;
  combat_active: number;
  combat_turn_entry_id: number | null;
  /** Номер раунда идущего боя; 0 — боя нет. */
  combat_round: number;
  /** Идущий бой сессии (шаг 4): лог и время — `/sessions/:id/battle`. */
  combat_battle_id?: number | null;
  battle_playlist_id: number | null;
  folder_path: string | null;
  campaign_payment_type: PaymentType;
  campaign_session_rate: number;
  currency: string;
  attendance: AttendanceRow[];
  resources: Resource[];
  earned: number;
  archived_at: string | null;
  cheatsheet_data: string | null;
}

export interface Resource {
  id: number;
  uid?: string | null;
  name: string;
  type: string;
  // Sub-grouping within the "link" type (folder/pdf/image/audio/link/other)
  // — see client/src/resourceCategories.ts. Only session Ресурсы rows set
  // this today; other resource lists leave it null.
  category?: string | null;
  scope: "global" | "campaign" | "session" | "setting" | "system";
  campaign_id: number | null;
  session_id: number | null;
  setting_id: number | null;
  system_id: number | null;
  system_name?: string;
  setting_name?: string;
  template_kind: "short" | "full" | null;
  template_format?: StatblockFormat;
  file_path: string | null;
  file_sha256?: string | null;
  linked_pdf_resource_id?: number | null;
  file_url?: string | null;
  markdown_linkable?: boolean;
  link_url: string | null;
  tags: string;
  notes: string;
  created_at: string;
  archived_at: string | null;
  // Only populated by GET /resources — settings this resource was tagged
  // into additionally, on top of its single "home" setting_id (see
  // resource_setting_links / POST|DELETE /resources/:id/settings).
  also_in_settings?: number[];
  // Only populated by GET /resources — computed on read via fs.stat, not
  // stored; null when there's no file_path or the file is missing.
  size_bytes?: number | null;
  /** Альбом галереи (routes/albums.ts); null — «Без альбома». */
  album_id?: number | null;
}

/** Альбом галереи: владелец — сеттинг, кампания или никто (глобальный). */
export interface Album {
  id: number;
  setting_id: number | null;
  campaign_id: number | null;
  name: string;
  position: number;
  setting_name?: string | null;
  campaign_name?: string | null;
}

export interface PlaylistItem {
  id: number;
  position: number;
  resource_id: number;
  name: string;
  resource_name: string;
  custom_name: string | null;
  src: string | null;
}

// Единственный оставшийся вид плейлиста — боевая тема: глобальная, без
// владельца. Плейлисты сессий и сеттингов убраны вместе с их разделами,
// музыку теперь держит набор своими треками.
export interface Playlist {
  id: number;
  name: string;
  scope: "battle";
  session_id: number | null;
  setting_id: number | null;
  created_at: string;
  item_count: number;
}

export interface PlaylistDetail extends Playlist {
  items: PlaylistItem[];
}

export interface MasteringSection {
  id: number;
  category: "prep" | "live" | "knowledge";
  name: string;
  system_id: number | null;
  system_name?: string | null;
  position: number;
  created_at: string;
}

export interface MasteringNote {
  id: number;
  category: "prep" | "live" | "knowledge";
  section_id: number | null;
  section_name?: string | null;
  system_id: number | null;
  system_name?: string;
  title: string;
  content: string;
  /** null/undefined — из статьи, пустая строка — без картинки. */
  cover_image?: string | null;
  created_at: string;
  archived_at: string | null;
}

/** Список книг загружается без полных текстов статей. */
export interface MasteringBook extends Omit<MasteringNote, "content"> {
  format?: "pdf" | "markdown" | "workbook";
  note_count?: number;
  reading_minutes: number;
  cover_image: string | null;
}

export interface Preproduction {
  campaign_id: number;
  adventure_challenge: string;
  gameplay_styles: string;
  background: string;
  adventure_stakes_hooks: string;
  threads_clues_lore: string;
}

export interface SettingLocation {
  tags?: string[];
  id: number;
  setting_id: number;
  parent_id: number | null;
  name: string;
  short_name: string | null;
  kind: string;
  // Вес поведения: location — место, sector — контейнер, spot — точка внутри
  // родителя (план «Зоны локаций»). Подписи — в locationRoles.ts, в коде
  // стабильны только id.
  role: "location" | "sector" | "spot";
  /** Другие названия: переводы, сокращения, прозвища. */
  aliases: string[];
  /** Название в оригинале книги: «Sea Ward». */
  name_original: string;
  description: string;
  /** Игроцкий текст (Кабинет игрока, шаг 2): что рассказываем игрокам. */
  player_text: string;
  folder_path: string | null;
  avatar_image_path: string | null;
  avatar_image_url: string | null;
  thumbnail_image_path: string | null;
  thumbnail_image_url: string | null;
  map_image_path: string | null;
  map_image_url: string | null;
  map_max_zoom: number | null;
  map_start_zoom: number | null;
  map_goto_zoom: number | null;
  map_labels_always: number;
  created_at: string;
  archived_at: string | null;
}

export interface LocationPin {
  id: number;
  location_id: number;
  target_type: string;
  target_id: number;
  x: number;
  y: number;
  color: string | null;
  size: number | null;
  border_color: string | null;
  created_at: string;
}

export interface LocationChapter {
  id: number;
  location_id: number;
  title: string;
  content: string;
  visible_to_players: boolean | number;
  created_at: string;
}

export interface CreatureMeta {
  size: string;
  creatureType: string;
  alignment: string;
  /** КД и средние хиты из статблока — строка бестиария в «Населении». */
  ac?: number | null;
  hp?: string;
}

/** Двигатель силы (beingForce.ts): короткие тексты по словарным ключам. */
export type BeingForce = Partial<Record<import("./beingForce").ForceKey, string>>;
/** Участие в кампании на главе «Текущая ситуация». */
export type BeingParticipation = Partial<Record<import("./beingForce").ParticipationKey, string>>;

export interface LocationInhabitantBeing extends SettingBeing {
  communities: { id: number; name: string }[];
  // Only populated on nested_inhabitant_beings — names of the descendant
  // locations this being actually inhabits, shown as "(location)" suffixes.
  location_names?: string[];
}

export interface LocationContentItem {
  id: number;
  location_id: number;
  kind: "secret" | "loot" | "trap" | "feature";
  text: string;
  created_at: string;
}

/** «Задействована в кампаниях» (ADR-0006): кампания и сводка записей о сущности в ней. */
export interface EngagedCampaign {
  id: number;
  name: string;
  records: number;
  drafts: number;
  rumors: number;
  last_session: { id: number; title: string | null; date: string } | null;
}

export interface SettingLocationDetail extends SettingLocation {
  campaigns?: EngagedCampaign[];
  children: SettingLocation[];
  ancestors: { id: number; name: string }[];
  pins: LocationPin[];
  chapters: LocationChapter[];
  content: LocationContentItem[];
  inhabitant_beings: LocationInhabitantBeing[];
  nested_inhabitant_beings: LocationInhabitantBeing[];
  inhabitant_communities: { id: number; name: string }[];
  // Сообщества из вложенных локаций/точек (план «Зоны локаций», этап 2):
  // гильдия, держащая комнату, видна на странице родителя с подписью зоны.
  nested_inhabitant_communities: { id: number; name: string; location_names?: string[] }[];
  // Локации, рождённые из этой точки кнопкой «сделать локацией» (этап 8).
  promoted_locations: { id: number; name: string }[];
  important_dates: ImportantDate[];
}

export type BeingCategory = "bestiary" | "key_figure" | "influential" | "notable";

export interface SettingBeing {
  id: number;
  setting_id: number;
  name: string;
  short_name: string | null;
  category: BeingCategory;
  /** Другие названия: переводы, сокращения, прозвища. */
  aliases: string[];
  /** Название в оригинале книги: «Sea Ward». */
  name_original: string;
  location_id: number | null;
  locations: { id: number; name: string }[];
  base_monster_id: number | null;
  base_monster_name: string | null;
  statblock_short: string;
  statblock_full: string;
  history: string;
  behavior: string;
  description: string;
  /** Игроцкий текст (Кабинет игрока, шаг 2): что рассказываем игрокам. */
  player_text: string;
  creature_meta: CreatureMeta | null;
  /** Сколько карточек статблока заведено: списки помечают значком тех, у кого хотя бы одна. */
  statblock_count?: number;
  /** Двигатель силы; у старого сервера — нет. */
  force?: BeingForce;
  tags: string[];
  avatar_image_path: string | null;
  avatar_image_url: string | null;
  thumbnail_image_path: string | null;
  thumbnail_image_url: string | null;
  folder_path: string | null;
  created_at: string;
  archived_at: string | null;
}

export interface SettingCommunity {
  id: number;
  setting_id: number;
  parent_id: number | null;
  /** Живых членов — список «Населения» рисует число в строке дерева. */
  member_count?: number;
  name: string;
  description: string;
  /** Другие названия: переводы, сокращения, прозвища. */
  aliases: string[];
  /** Название в оригинале книги: «Sea Ward». */
  name_original: string;
  history: string;
  current_situation: string;
  features: string;
  goals: string;
  /** Игроцкий текст (Кабинет игрока, шаг 2): что рассказываем игрокам. */
  player_text: string;
  tags: string[];
  folder_path: string | null;
  avatar_image_path: string | null;
  avatar_image_url: string | null;
  thumbnail_image_path: string | null;
  thumbnail_image_url: string | null;
  created_at: string;
  archived_at: string | null;
}

export interface CommunityChapter {
  id: number;
  community_id: number;
  section: string;
  title: string;
  content: string;
  created_at: string;
}

export interface CommunityMemberBeing extends SettingBeing {
  // Total number of factions this being belongs to (not just this one) —
  // drives the "belongs to several factions" icon in the members list.
  community_count: number;
}

export interface SettingCommunityDetail extends SettingCommunity {
  campaigns?: EngagedCampaign[];
  /** «Карточка фракции»: двигатель силы (словарь — beingForce) и секрет. */
  force?: BeingForce;
  secret?: string;
  members: CommunityMemberBeing[];
  children: SettingCommunity[];
  ancestors: { id: number; name: string }[];
  chapters: CommunityChapter[];
  locations: { id: number; name: string }[];
  important_dates: ImportantDate[];
}

export interface BeingEvent {
  campaign_id?: number | null;
  id: number;
  being_id: number;
  session_id: number | null;
  session_date?: string;
  campaign_name?: string;
  title: string;
  description: string;
  created_at: string;
}

export interface BeingRelation {
  id: number;
  being_a_id: number;
  being_b_id: number;
  being_a_name: string;
  being_b_name: string;
  relation_type: string;
  description: string;
  created_at: string;
}

export type RelationTone = "positive" | "negative" | "neutral" | "mixed";
export type RelationEntityType =
  | "being"
  | "character"
  | "community"
  | "compendium_entry"
  | "location"
  | "artifact";

// Directional: from_* feels `tone` about to_* — not assumed mutual. The API
// always returns each row alongside `other_type`/`other_id`/`other_name`,
// pre-resolved to whichever side isn't the entity the request was scoped to.
export interface EntityRelation {
  id: number;
  from_type: RelationEntityType;
  from_id: number;
  to_type: RelationEntityType;
  to_id: number;
  other_type: RelationEntityType;
  other_id: number;
  other_name: string | null;
  tone: RelationTone;
  label: string;
  description: string;
  created_at: string;
}

export interface EntityRelationsResponse {
  outgoing: EntityRelation[];
  incoming: EntityRelation[];
}

export interface BeingChapter {
  id: number;
  being_id: number;
  section: "history" | "behavior" | "current_situation";
  title: string;
  content: string;
  campaign_id: number | null;
  campaign_name: string | null;
  important: boolean | number;
  visible_to_players: boolean | number;
  /** Участие в кампании — у главы «Текущая ситуация» с campaign_id. */
  participation?: BeingParticipation;
  created_at: string;
}

// Monster templates from any system's compendium linked to this being —
// used by бестиарий entries, which may carry several systems' versions of
// the same creature kind.
export interface CompendiumLink {
  id: number;
  name: string;
  system_id: number | null;
  system_name: string | null;
}

export interface SettingBeingDetail extends SettingBeing {
  campaigns?: EngagedCampaign[];
  events: BeingEvent[];
  relations: BeingRelation[];
  communities: { id: number; name: string }[];
  compendium_links: CompendiumLink[];
  important_dates: ImportantDate[];
  chapters: BeingChapter[];
  /** Узлы приключений, где существо — «о ком» (вкладка «Связи»). */
  scenes?: { id: number; name: string; arc_id: number | null; arc_name: string | null; campaign_id: number | null; campaign_name: string | null }[];
}

// "Приключения" — see schema.sql's story_arcs / story_scenes for the
// copy-on-write campaign layer these types mirror.
export type SceneKind = "scene" | "encounter" | "branch" | "ending";
/** Узловой дизайн (гриллинг 2026-09-28): что узел в мире… */
export type NodeType = "place" | "person" | "organization" | "event" | "activity";
/** …и как он считает правило трёх улик. */
export type NodeRole = "normal" | "start" | "dead_end" | "finale" | "proactive";

/** Улика: где находят (scene_id, null — лоток) и к какому выводу ведёт. */
export interface StoryClue {
  id: number;
  arc_id: number | null;
  scene_id: number | null;
  source_clue_id: number | null;
  text: string;
  how: string;
  target_type: "scene" | "secret" | "adventure" | null;
  target_id: number | null;
  position: number;
  /** 1 — предложена «Предложить улики», ещё не принята (Q29). */
  proposed: number;
}
/** Улика в графе приключения (GET /story/arcs/:id/clues). */
export interface ArcClue extends StoryClue {
  /** Узел, где улику находят (id оригинала); null — лоток. */
  node_id: number | null;
  root_id: number;
  found: boolean;
  target_missing: boolean;
  target_title: string | null;
}
export interface ArcClueNode {
  /** id оригинала — в этом пространстве лежат цели улик. */
  id: number;
  /** Строка, которая показывается (копия кампании или сам оригинал). */
  shown_id: number;
  arc_id: number | null;
  role: NodeRole;
  name: string;
  node_type: NodeType | null;
  /** «Когда приходит сам» — у проактивного. */
  trigger: string;
  clue_in: number;
  clue_out: number;
  passage_in: boolean;
  /** Сцену отметили пройденной или запускали на Пульте (только в кампании). */
  visited: boolean;
  /** Имена узлов, откуда сюда ведут проходы. */
  passage_from: string[];
}
export interface ArcClues {
  root_arc_id: number;
  clues: ArcClue[];
  tray: ArcClue[];
  nodes: ArcClueNode[];
  /** Главы приключения по порядку; узлы корня — без главы. */
  chapters: { id: number; name: string }[];
  /** revealed — отметка кампании (0 вне кампании). */
  secrets: { id: number; title: string; revealed: number }[];
  /** Другие приключения той же карты — цели улик уровня кампании (шаг 8). */
  adventures: { id: number; name: string }[];
  /** Откуда улики ведут в это приключение. */
  adventures_in: { arc_id: number; name: string; n: number }[];
}
/** «Выводы» кампании (шаг 8): приключения-узлы и улики между ними. */
export interface CampaignReveals {
  adventures: {
    id: number;
    name: string;
    node_role: "normal" | "start" | "finale" | "proactive";
    node_trigger: string;
    started: boolean;
    passage_from: string[];
  }[];
  clues: {
    id: number;
    text: string;
    how: string;
    found: boolean;
    from_arc_id: number;
    from_name: string;
    node_name: string;
    target_id: number;
  }[];
}
export type SceneStatus = "pending" | "done" | "skipped";

export interface StoryArc {
  id: number;
  setting_id: number;
  parent_id: number | null;
  name: string;
  kind: "adventure" | "chapter";
  description: string;
  hook: string;
  recommended_level: string;
  player_count: string;
  duration: string;
  source: string;
  tags: string;
  thumbnail_image_path: string | null;
  /** Адрес обложки; отдаёт только карточка приключения (GET /story/arcs/:id). */
  thumbnail_image_url?: string | null;
  // The setting's single auto-created "Сцены вне приключений" bucket: can't
  // be renamed or archived.
  is_default: number;
  /** Избранное: такие приключения идут первыми в списке сеттинга. */
  is_favorite: number;
  /** Узел карты кампании: роль для правила трёх и «когда приходит само». */
  node_role?: "normal" | "start" | "finale" | "proactive";
  node_trigger?: string;
  position: number;
  /** Сцены дуги вместе со сценами её глав. */
  scene_count: number;
  /** Только в списке приключений: сколько у дуги глав. */
  chapter_count?: number;
  created_at: string;
  archived_at: string | null;
  // Приходят при чтении из кампании: тексты подменены её собственной копией
  // приключения, а override_id — id этой копии. Сам id остаётся id оригинала:
  // главы, сцены, вехи и тайны висят именно на нём.
  is_override?: boolean;
  override_id?: number | null;
  /** Есть ли у кампании хоть какие-то свои правки или прогресс по нему. */
  has_campaign_edits?: boolean;
}

/** Приключение кампании вместе с его главами и сценами (раздел «Главы и сцены»). */
export interface CampaignAdventureTree extends StoryArc {
  scenes: CampaignTreeScene[];
  chapters: (StoryArc & { scenes: CampaignTreeScene[] })[];
}
/** Сессия сцены в «Сюжете»: где запускали (played) или куда положена. По дате. */
export interface SceneSession {
  id: number;
  date: string;
  number: number;
  played: boolean;
}
/** Состав сцены: ключи сущностей «тип:id» по блокам страницы сцены. */
export interface SceneMakeup {
  characters: string[];
  locations: string[];
  obstacles: string[];
  loot: string[];
}

export type CampaignTreeScene = StoryScene & { sessions: SceneSession[]; makeup: SceneMakeup };

/**
 * Вехи или тайны кампании, разложенные по её приключениям. `own` — записи
 * самой кампании, не привязанные ни к одному приключению.
 */
export interface CampaignGrouped<T> {
  groups: { arc: { id: number; name: string; is_default: number }; items: T[] }[];
  own: T[];
}

export interface StoryMilestone {
  id: number;
  /** Пусто у собственной вехи кампании, не привязанной к приключению. */
  arc_id: number | null;
  /** Заполнено у собственной вехи кампании — своей или доложенной в чужое приключение. */
  campaign_id?: number | null;
  scene_id: number | null;
  scene_name: string | null;
  title: string;
  description: string;
  position: number;
  state?: { achieved: number; note: string; marked_session_id?: number|null } | null;
}

export interface StorySecret {
  id: number;
  /** Пусто у собственной тайны кампании, не привязанной к приключению. */
  arc_id: number | null;
  /** Заполнено у собственной тайны кампании. */
  campaign_id?: number | null;
  kind: "secret" | "clue" | "thread";
  title: string;
  content: string;
  /** Достоверность (словарь граф §1): известно · слух · спорно; пусто — не указана. */
  certainty?: "" | "known" | "rumor" | "disputed" | "reported";
  position: number;
  state?: { revealed: number; note: string; revealed_session_id?: number|null } | null;
}

export interface CastMember {
  type: string;
  id: number;
  name: string;
  sections: string[];
  scenes: string[];
}

export interface StoryArcDetail extends StoryArc {
  /** Паспорт приключения и «Чем кончилось» (гриллинг 2026-10-02, Q14–Q15). */
  passport: Record<string, string>;
  outcomes: Record<string, string>;
  chapters: StoryArc[];
  scenes: StoryScene[];
  milestones: StoryMilestone[];
  secrets: StorySecret[];
  rewards: (SceneReward & { scene_name: string | null; arc_id: number | null })[];
  cast: CastMember[];
  /** Ключевые и влиятельные НПЦ из состава приключения — для превью в списке. */
  key_npcs: { id: number; name: string; category: string }[];
}

export interface StoryScene {
  id: number;
  /** Пусто у заготовки, чей сеттинг удалили: сеттинг — метка, а не владелец. */
  setting_id: number | null;
  arc_id: number | null;
  campaign_id: number | null;
  source_scene_id: number | null;
  /** Эта строка — вставка заготовки и читает её тексты, пока не тронута. */
  library_scene_id: number | null;
  /** Имя и сеттинг заготовки — для пометки «по заготовке». null у обычной сцены. */
  library_name: string | null;
  library_setting_id: number | null;
  /** Сцена лежит на полке заготовок и предлагается к вставке. */
  in_library: number;
  name: string;
  kind: SceneKind;
  node_type: NodeType | null;
  node_role: NodeRole;
  node_trigger: string;
  subject_type: string | null;
  subject_id: number | null;
  summary: string;
  read_aloud: string;
  whats_happening: string;
  entry_condition: string;
  outcomes: string;
  // Рамка и ход узла (гриллинг профилей 2026-10-02, Q12; словарь граф №14).
  frame_where: string;
  frame_when: string;
  frame_who: string;
  frame_why_now: string;
  pressure: string;
  twists: string;
  cut_when: string;
  hidden_from_players: number;
  position: number;
  created_at: string;
  archived_at: string | null;
  // Present on campaign-scoped reads: this row is the campaign's edited copy
  // of a setting scene, or a scene that exists only inside this campaign.
  is_override?: boolean;
  campaign_only?: boolean;
  state: { status: SceneStatus; note: string } | null;
}

/**
 * Исход проверки. Подпись — имя разъёма («Успех», «Провал с последствиями»),
 * `consequence` — что происходит словами, target_* — необязательная связь
 * «а дальше сюда». Число исходов задаёт система, а не программа, поэтому
 * список свободный.
 */
export interface CheckOutcome {
  id: number;
  check_id: number;
  label: string;
  consequence: string;
  target_type: string | null;
  target_id: number | null;
  /** Имя сцены, в которую ведёт исход — иначе панель показала бы «ведёт в #37». */
  target_name: string | null;
  position: number;
}

export interface SceneCheck {
  id: number;
  scene_id: number;
  what: string;
  difficulty: string;
  /**
   * on_success/on_failure сервер по-прежнему отдаёт (колонки живы до
   * отдельной миграции), но в типе их нет намеренно: последствия читаются
   * только из outcomes, и поле, которого нет в типе, нельзя случайно
   * показать вместо актуального.
   */
  outcomes: CheckOutcome[];
  position: number;
}

export interface SceneReward {
  id: number;
  scene_id: number;
  what: string;
  where_found: string;
  notes: string;
  artifact_id: number | null;
  artifact_name: string | null;
  position: number;
}

export interface SceneTransition {
  id: number;
  from_scene_id: number;
  to_scene_id: number;
  to_scene_name: string;
  label: string;
  position: number;
}

export interface StorySceneDetail extends StoryScene {
  /** Имя сущности «о ком» (Q26); null — не задано или исчезла. */
  subject_title?: string | null;
  checks: SceneCheck[];
  rewards: SceneReward[];
  transitions: SceneTransition[];
}

export interface Artifact {
  /** Где предмет задействован: контекст профиля кампании. */
  campaigns?: EngagedCampaign[];
  id: number;
  setting_id: number;
  name: string;
  short_name: string | null;
  description: string;
  owner: string;
  /** Другие названия: переводы, сокращения, прозвища. */
  aliases: string[];
  /** Название в оригинале книги: «Sea Ward». */
  name_original: string;
  power: string;
  history: string;
  notes: string;
  /** Секрет предмета — тайна мастера, скрытая от игроков. */
  secret: string;
  /** Род предмета: magic_item | equipment. От него зависит список типов. */
  item_class: string | null;
  item_type: string | null;
  /** Теги — свободная классификация. */
  tags: string[];
  /** Редкость и настройка есть только у магических предметов. */
  rarity: string | null;
  requires_attunement: boolean | number;
  avatar_image_url: string | null;
  file_path: string | null;
  folder_path: string | null;
  created_at: string;
  archived_at: string | null;
  chapters: ArtifactChapter[];
  /** Записи компендиумов систем, описывающие этот же предмет. */
  compendium_links?: CompendiumLink[];
  /** Важные даты — отмечаются на календаре сеттинга. */
  important_dates: ImportantDate[];
  /** Локация, где находится предмет (подставляется сервером через withRefs). */
  location?: { id: number; name: string } | null;
  /** Владелец-сущность (подставляется сервером через withRefs). */
  owner_entity?: { type: string; id: number; name: string } | null;
}

/** Данные карточки предмета — быстрый взгляд (аналог CreatureCardPayload). */
export interface ArtifactCardPayload {
  id: number;
  name: string;
  short_name: string | null;
  description: string;
  owner: string;
  power: string;
  history: string;
  notes: string;
  secret: string;
  item_class: string | null;
  item_type: string | null;
  rarity: string | null;
  requires_attunement: boolean;
  avatar_image_url: string | null;
  location?: { id: number; name: string } | null;
  owner_entity?: { type: string; id: number; name: string } | null;
}

export interface ArtifactChapter {
  id: number;
  artifact_id: number;
  title: string;
  content: string;
  created_at: string;
}

export interface AppSettings {
  home_background_path: string | null;
  home_background_url: string | null;
  fade_duration_ms: number;
}

export interface SearchResult {
  type: string;
  id: number;
  title: string;
  subtitle?: string;
  system_id?: number;
  section_id?: number;
  // Only populated for type === "compendium_entry": the entry's own kind
  // (item/spell/mechanic_item/…) and level, so a drop target can act on a
  // dragged search result without a second fetch.
  kind?: string;
  level?: number | null;
  // Only set for kind === "mechanic_item" entries that carry a governing
  // ability (tool proficiencies) — see CompendiumSection's TOOL_ABILITY_FIELD.
  ability?: string;
  // Human-readable owning setting/campaign/system, e.g. "Сеттинг: Асгард" —
  // shown next to the type chip so same-named entities across different
  // settings/campaigns are distinguishable.
  context?: string;
  // Только у локаций, найденных через точку (план «Зоны», этап 7): совпавшая
  // точка. Строка ведёт на родителя, страница подсвечивает строку точки.
  spot_id?: number;
  spot_name?: string;
  book_format?: BookFormat;
  campaign_id?: number;
  version?: string;
  fragments?: SearchFragment[];
  match_count?: number;
}

export interface ArchiveItem {
  type: string;
  id: number;
  title: string;
  subtitle?: string;
  archived_at: string;
  resource_category?: string | null;
  resource_type?: string;
  resource_extension?: string | null;
  resource_link_category_hint?: string | null;
}

// A single file moved to _Archive after the last remaining link to its
// content was removed and the user chose "отправить в архив" over "удалить
// навсегда" — see server/src/services/vaultDedup.ts.
export interface ArchivedFile {
  id: number;
  original_owner_type: string;
  original_owner_id: number;
  original_name: string;
  archive_path: string;
  /** Адрес для /files, собранный сервером (archive_path приходит абсолютным). */
  file_url: string;
  size: number;
  archived_at: string;
}

export interface LinkNote {
  id: number;
  link_id: number;
  title: string;
  content: string;
  created_at: string;
}

export interface CampaignEntry {
  id: number;
  campaign_id: number;
  // secrets переехали в story_secrets: собственные тайны кампании и тайны
  // приключений теперь одна модель.
  category: "notes" | "quotes" | "tasks" | "gm_notes" | "post_production";
  title: string;
  content: string;
  status: "none" | "done" | "failed";
  priority: number;
  created_at: string;
}

export type WorldExplorationKind = "being" | "location" | "item" | "event";
/** Метка типа необязательна: `""` — заметка без метки. */
export type WorldExplorationTag = WorldExplorationKind | "";

/**
 * Заметка личного дневника персонажа. Обязателен только `description` —
 * заголовок и метка типа опциональны, а `character_id === null` значит «чей
 * это дневник, ещё не сказали» (см. server/src/routes/player.ts).
 */
export interface WorldExplorationEntry {
  id: number;
  campaign_id: number;
  player_id: number;
  character_id: number | null;
  kind: WorldExplorationTag;
  name: string;
  description: string;
  /** Вкладка дневника; NULL — Лента. */
  folder_path: string | null;
  /** Ручной порядок внутри вкладки: меньше — выше. */
  position: number;
  /** Сессия заметки с листа (гриллинг 2026-09-28); NULL — запись вне сессий. */
  session_id?: number | null;
  created_at: string;
}

/**
 * Старая общая картотека «Исследование Мира» — только в кампаниях, где
 * владелец сам играет (`campaigns.role = 'player'`, вкладка в
 * CampaignDetailPage → WorldExplorationTab). У неё осталась прежняя модель:
 * запись принадлежит игроку, видна всей партии, у неё есть аватар и доп. поле.
 * Путевые заметки игрока (выше) устроены иначе, и общего типа у них больше нет.
 */
export interface LegacyWorldExplorationEntry {
  id: number;
  campaign_id: number;
  player_id: number;
  player_name?: string;
  kind: WorldExplorationKind;
  name: string;
  description: string;
  extra_field: string;
  avatar_image_path: string | null;
  avatar_image_url: string | null;
  created_at: string;
}

/** Персонаж игрока в этой кампании — вход в его дневник. */
export interface PlayerCampaignCharacter {
  id: number;
  character_name: string;
  archived: boolean;
  avatar_image_url: string | null;
}

export interface InitiativeEntry {
  id: number;
  session_id: number;
  entity_type: string | null;
  entity_id: number | null;
  name: string;
  dex_modifier: number;
  initiative: number | null;
  max_hp: number | null;
  current_hp: number | null;
  temp_hp: number | null;
  dead: boolean | number;
  conditions: string; // JSON-encoded string[], parse before use
  // creature — боец; lair, environment, custom — строки без хитов.
  kind: InitiativeKind;
  created_at: string;
  // Состояние гнезда боевого режима, JSON-строкой — см. combat/nestState.ts.
  state: string;
}

export type InitiativeKind = "creature" | "lair" | "environment" | "custom" | "litm_challenge" | "litm_scene";

/** Лёгкая запись «Мира» (Q3/Q10). `notes` — «Задумки», только для Мастера. */
export interface SettingEntry {
  id: number;
  setting_id: number;
  category: string;
  title: string;
  content: string;
  fields: Record<string, string>;
  visible_to_players: number;
  created_at: string;
  related_entry_ids?: number[];
}

export interface SettingCalendarEra {
  id: number;
  setting_id: number;
  name: string;
  start_year: number;
  timeline_id: number | null;
  /** Своя эпоха кампании; null — эпоха сеттинга. */
  campaign_id?: number | null;
  created_at: string;
}

export interface SettingCalendarTimeline {
  id: number;
  setting_id: number;
  campaign_id?: number | null;
  name: string;
  position: number;
  created_at: string;
}

export type CampaignPlayerSectionKind = "gallery" | "articles";

export interface CampaignPlayerSection {
  archived_at?: string | null;
  id: number;
  campaign_id: number;
  name: string;
  kind: CampaignPlayerSectionKind;
  folder_path: string | null;
  position: number;
  created_at: string;
}

export interface CampaignPlayerArticle {
  archived_at?: string | null;
  id: number;
  section_id: number;
  title: string;
  content: string;
  position: number;
  created_at: string;
}

// Backs both the campaign "Для игроков" tab and the setting one — see
// schema.sql's comment on player_visibility_grants for the full target_type list.
export type VisibilityTargetType =
  | "campaign_player_section"
  | "campaign_player_article"
  | "campaign_player_image"
  | "setting_location"
  | "setting_being"
  | "setting_community"
  | "setting_artifact"
  | "setting_calendar_event";

export type AccessLevel = "mentioned" | "open";

export interface PlayerVisibilityGrant {
  id: number;
  campaign_id: number;
  player_id: number;
  target_type: VisibilityTargetType;
  target_id: number;
  access_level: AccessLevel;
  created_at: string;
}

// Player-role campaign view (GET /api/player/campaigns/:id/visible etc.) —
// same shapes the player-app reads, reused here so the desktop client's own
// player-role account gets the same "what the GM revealed" view instead of
// the GM-only CampaignDetailPage. See server/src/routes/player.ts.
export interface VisibleSecret {
  id: number;
  title: string;
  content: string;
  created_at: string;
}

export interface VisibleArticle {
  id: number;
  title: string;
  content: string;
  created_at: string;
  location_name?: string;
  being_name?: string;
}

export interface VisibleChronicleEvent {
  source?: "setting" | "campaign";
  player_text?: string;
  id: number;
  title: string;
  description: string;
  inworld_year: number;
  inworld_month: number;
  inworld_day: number;
}

export interface SessionScheduleEntry {
  publication?: {recap:string;materials:{name:string;text:string}[]};
  id: number;
  date: string;
  start_time: string | null;
  title: string | null;
  status: string;
}

/** Вкладка дневника игрока (F-51): своя строка, бывает пустой. */
export interface JournalFolder {
  id: number;
  name: string;
}

export interface VisibleCampaignContent {
  campaign: { id: number; name: string; setting_id: number | null; system_id: number | null };
  schedule: SessionScheduleEntry[];
  secrets: VisibleSecret[];
  locationArticles: VisibleArticle[];
  beingArticles: VisibleArticle[];
  chronicleEvents: VisibleChronicleEvent[];
}

export interface PlayerSectionArticle {
  id: number;
  title: string;
  content: string;
}

export interface PlayerSectionImage {
  id: number;
  image_url: string;
  caption: string;
}

export interface PlayerSection {
  id: number;
  name: string;
  kind: "gallery" | "articles";
  articles?: PlayerSectionArticle[];
  images?: PlayerSectionImage[];
}

export interface SettingPlayerLocation {
  id: number;
  parent_id: number | null;
  name: string;
  kind: string;
  description?: string;
  player_text?: string;
  avatar_image_url?: string | null;
  thumbnail_image_url?: string | null;
  access_level: AccessLevel;
}

export interface SettingPlayerBeing {
  id: number;
  name: string;
  category: string;
  history?: string;
  player_text?: string;
  avatar_image_url?: string | null;
  thumbnail_image_url?: string | null;
  access_level: AccessLevel;
}

export interface SettingPlayerCommunity {
  id: number;
  name: string;
  description?: string;
  player_text?: string;
  avatar_image_url?: string | null;
  thumbnail_image_url?: string | null;
  access_level: AccessLevel;
}

export interface SettingPlayerChronicleEvent {
  source?: "setting" | "campaign";
  id: number;
  title: string;
  description?: string;
  player_text?: string;
  inworld_year: number;
  inworld_month: number;
  inworld_day: number;
  access_level: AccessLevel;
}

// Превью «Глазами игрока» (GET /visibility-grants/preview): та же форма, что
// игрок получает через /player/* — тем же расчётом на сервере.
export interface PlayerPreview {
  setting: SettingPlayerContent;
  sections: PlayerSection[];
  /** Открытое старой галочкой «Видно игрокам» — у игрока это тоже «Мир». */
  flagged: Pick<VisibleCampaignContent, "locationArticles" | "beingArticles" | "chronicleEvents">;
}

export interface SettingPlayerContent {
  locations: SettingPlayerLocation[];
  beings: SettingPlayerBeing[];
  communities: SettingPlayerCommunity[];
  chronicleEvents: SettingPlayerChronicleEvent[];
  /** Артефакты (спека campaign-paper, Q40); у старого сервера поля нет. */
  artifacts?: SettingPlayerArtifact[];
}

export interface SettingPlayerArtifact {
  id: number;
  name: string;
  description?: string | null;
  power?: string | null;
  avatar_image_url: string | null;
  access_level: AccessLevel;
}

export interface MyCampaignSummary {
  campaign_id: number;
  campaign_name: string;
}

export interface PartyMember {
  id: number;
  character_name: string;
  player_name: string;
  avatar_image_path: string | null;
  avatar_image_url: string | null;
}

// ------------------------------------------------------------------ полотно

/**
 * Переход, второй конец которого лежит на другом холсте (блок G6.2, Q17).
 *
 * После того как глава стала узлом-контейнером, 13 переходов из 81 разошлись
 * по двум холстам. Стрелке прийти некуда, но и молчать нельзя — холст не
 * должен врать. Поэтому у сцены остаётся висящий разъём: он называет чужую
 * сцену и знает адрес её холста, а шагает по нему Мастер щелчком.
 */
export interface OutsideLink {
  /** `out` — отсюда туда (разъём справа), `in` — оттуда сюда (слева). */
  dir: "out" | "in";
  label: string;
  scene_id: number;
  scene_name: string;
  arc_id: number;
  arc_name: string;
  setting_id: number;
  /** Холст, на который ведёт щелчок. */
  board_arc_id: number;
  /** Улика в другое приключение (шаг 8): scene_id = 0, конец — приключение целиком. */
  clue?: boolean;
}

/** Нода на холсте: ссылка на реальную запись плюс её место. */
export interface CanvasNode {
  /** Ключ ноды «вид:номер»: сцена 41 и существо 41 — разные ноды. */
  key: string;
  node_type: "scene";
  node_id: number;
  x: number;
  y: number;
  /** false — позицию ещё ни разу не сохраняли, показана раскладка по умолчанию. */
  placed: boolean;
  scene: {
    id: number;
    name: string;
    kind: SceneKind;
    node_type: NodeType | null;
    node_role: NodeRole;
    node_trigger: string;
    /** Правило трёх: живые улики в узел и из узла по всему приключению. */
    clue_in: number;
    clue_out: number;
    /** В узел ведёт проход — от правила трёх он свободен (Q31). */
    passage_in: boolean;
    summary: string;
    arc_id: number | null;
    is_override: boolean;
    campaign_only: boolean;
    /** Сцена лежит на полке заготовок. */
    in_library: boolean;
    /** Вставка заготовки: id и имя источника, пока вставку не тронули. */
    library_scene_id: number | null;
    library_name: string | null;
    /** Сколько ссылок сцены ведёт в другой сеттинг. */
    foreign_links: number;
    /** Переходы, чей второй конец на другом холсте (блок G6.2). */
    outside?: OutsideLink[];
  };
}

/**
 * Ссылка сцены, ведущая за пределы её сеттинга: вставленная заготовка тащит
 * за собой существ и локации того мира, где её писали.
 */
export interface ForeignLink {
  to_type: string;
  to_id: number;
  type_label: string;
  name: string;
  setting_id: number | null;
  setting_name: string | null;
  /** Структурных связей и упоминаний в текстах — чинятся по-разному. */
  links: number;
  mentions: number;
  candidates: {
    id: number;
    name: string;
    tier: "exact" | "likely" | "doubtful";
    /** Чем поймалось: имя, оригинал, синоним. */
    via: string;
  }[];
}

/** Строка состава сцены: кто участвует и сколько их. */
export interface SceneCastRow {
  link_id: number;
  section: string;
  role: "location" | "plot_characters" | "obstacles" | "loot";
  to_type: string;
  to_id: number;
  name: string;
  /** «4», «1к6», «2к4+1». Пусто — значит один. */
  qty: string;
}

/** Строка полки наборов. */
export interface LibraryBundle {
  id: number;
  name: string;
  content_type: string | null;
  setting_id: number | null;
  setting_name: string | null;
  members: number;
  foreign: boolean;
}

/** Строка полки заготовок. */
export interface LibraryScene {
  id: number;
  name: string;
  kind: SceneKind;
  node_type?: NodeType | null;
  node_role?: NodeRole;
  summary: string;
  setting_id: number | null;
  setting_name: string | null;
  arc_id: number | null;
  arc_name: string | null;
  /** Сколько вставок этой заготовки сейчас стоит в приключениях. */
  insertions: number;
  /** Заготовка написана в другом сеттинге, чем открытый на холсте. */
  foreign: boolean;
}

/**
 * Ребро холста. Два вида: `transition` — переход между сценами, `outcome` —
 * исход проверки, ведущий в другую сцену. id строковый, вида
 * `вид:строка:нода-начало` — нумерация у видов своя, а одна заготовка может
 * стоять в приключении дважды, и тогда её переход даёт два разных ребра.
 */
export interface CanvasEdge {
  id: string;
  /**
   * transition — переход между сценами, outcome — исход проверки,
   * cast — сущность втекает в сцену, member — член набора, thread — нить между пинами.
   */
  kind: "transition" | "outcome" | "cast" | "member" | "thread" | "check" | "story" | "clue" | "clue_proposed";
  /** Ключи нод, а не номера: на холсте рядом со сценами стоят сущности. */
  source: string;
  target: string;
  /** В какой разъём воткнуто: story | location | participants | items | members. */
  target_handle: string;
  label: string;
  width?: number;
  color?: string;
}

/** Нода сущности на холсте — существо, локация, предмет, запись компендиума,
 *  персонаж игрока. */
export interface CanvasEntityNode {
  key: string;
  node_type:
    | "being"
    | "location"
    | "artifact"
    | "community"
    | "compendium_entry"
    | "character";
  node_id: number;
  x: number;
  y: number;
  placed: boolean;
  entity: {
    id: number;
    name: string;
    kind: string | null;
    thumbnail_image_url: string | null;
    /** Сколько сцен упоминает её в текстах, не подцепляя. */
    mentioned_in: number;
    /** Первая фраза описания для карточки (Q12); пустая — нет описания. */
    blurb?: string;
  };
}

/** Нода события хроники или расписания. */
export interface CanvasEventNode {
  key: string;
  node_type: "setting_event" | "campaign_event";
  node_id: number;
  x: number;
  y: number;
  placed: boolean;
  event: {
    id: number;
    title: string;
    year: number;
    month: number;
    day: number;
    precision: DatePrecision;
    status: EventStatus;
    important: boolean;
  };
}

/** Нода набора: имя, вид содержимого и перечисление членов. */
export interface CanvasBundleNode {
  key: string;
  node_type: "bundle";
  node_id: number;
  x: number;
  y: number;
  placed: boolean;
  bundle: {
    id: number;
    name: string;
    content_type: string | null;
    in_library: boolean;
    library_bundle_id: number | null;
    members: { link_id: number; to_type: string; to_id: number; qty: string; name: string }[];
  };
}

/** Нода приключения на холсте сеттинга (Q2). */
export interface CanvasAdventureNode {
  key: string;
  node_type: "adventure";
  node_id: number;
  x: number;
  y: number;
  placed: boolean;
  adventure: {
    id: number;
    name: string;
    setting_id: number;
    chapter_count: number;
    scene_count: number;
    /** Только на карте кампании (блок D4). */
    progress?: "done" | "active" | "untouched";
    /** Приключение переписано под эту кампанию. */
    is_override?: boolean;
    /** Оригинал в сеттинге правили после того, как кампания сняла копию. */
    setting_changed_at?: string | null;
    /** Добавлено в кампанию после того, как карту разложили. */
    is_new?: boolean;
    /** Узел уровня кампании (шаг 8): только на схеме сеттинга и карте кампании. */
    node_role?: "normal" | "start" | "finale" | "proactive";
    node_trigger?: string;
    clue_in?: number;
    clue_out?: number;
    passage_in?: boolean;
  };
}

/**
 * Узел главы на холсте приключения (блок G6.2).
 *
 * До этого блока глава была рамкой, обнимавшей свои сцены. Рамок стало много,
 * а вместе с ними на холст приезжали 184 сцены из 201 — и держались видимыми
 * только свёрткой. Теперь глава — такой же контейнер, как приключение: в неё
 * входят, и её сцены лежат на её собственном холсте.
 */
export interface CanvasChapterNode {
  key: string;
  node_type: "chapter";
  node_id: number;
  x: number;
  y: number;
  placed: boolean;
  chapter: {
    id: number;
    name: string;
    /** Приключение, которому глава принадлежит, — ради адреса «Войти». */
    arc_id: number;
    setting_id: number;
    scene_count: number;
  };
}

/** Стикер — свободная заметка, 6 пастелей §5 */
export interface CanvasStickerNode {
  key: string;
  node_type: "sticker";
  node_id: number;
  x: number;
  y: number;
  placed: boolean;
  sticker: { id: number; text: string; name: string; note: string; color: string };
}

/** Изображение на полотне — png/webp/gif */
export interface CanvasImageNode {
  key: string;
  node_type: "image";
  node_id: number;
  x: number;
  y: number;
  placed: boolean;
  image: { id: number; file_url: string; w: number; h: number };
}

/** Рамка-группа на фриформ-доске */
export interface CanvasFrameNode {
  key: string;
  node_type: "frame";
  node_id: number;
  x: number;
  y: number;
  placed: boolean;
  frame: {
    id: number;
    name: string;
    color: string;
    w: number;
    h: number;
    /** Свёрнута ли рамка (блок G6.3). Механизм переехал сюда с главы, когда
     *  та стала узлом-контейнером. Хранимые `w/h` относятся к развёрнутому
     *  виду и свёртку переживают нетронутыми. */
    collapsed?: boolean;
  };
}
export interface CanvasPinNode {
  key: string;
  node_type: "pin";
  node_id: number;
  x: number;
  y: number;
  z_index?: number;
  placed: boolean;
  pin: { id: number; name: string; color: string; shape: string; size: string; z_index: number };
}
export interface CanvasSoundSetNode {
  key: string;
  node_type: "sound_set";
  node_id: number;
  x: number;
  y: number;
  placed: boolean;
  sound_set: { id: number; name: string; battle_playlist_id: number | null };
}
/** Тайна-вывод на холсте приключения (Q20): кладётся рукой из палитры. */
export interface CanvasSecretNode {
  key: string;
  node_type: "secret";
  node_id: number;
  x: number;
  y: number;
  placed: boolean;
  secret: { id: number; title: string; kind: string; clue_in: number };
}
export interface CanvasPlaylistNode {
  key: string;
  node_type: "playlist";
  node_id: number;
  x: number;
  y: number;
  placed: boolean;
  playlist: { id: number; name: string };
}

/** Нода проверки сцены — справа от сцены, исходы — хендлы с чип-рамкой (Q2, Q7). */
export interface CanvasCheckNode {
  key: string;
  node_type: "check";
  node_id: number;
  x: number;
  y: number;
  placed: boolean;
  check: {
    id: number;
    scene_id: number;
    what: string;
    difficulty: string;
    outcomes: { id: number; label: string; consequence: string; target_type: string | null; target_id: number | null }[];
  };
}

export type CanvasAnyNode = CanvasNode | CanvasEntityNode | CanvasBundleNode | CanvasEventNode | CanvasCheckNode | CanvasAdventureNode | CanvasChapterNode | CanvasStickerNode | CanvasImageNode | CanvasFrameNode | CanvasPinNode | CanvasSoundSetNode | CanvasSecretNode | CanvasPlaylistNode | CanvasRouteNode;

/**
 * Рераут-нода («Маршрут»): визуальный проход-развязка, который рвёт длинное
 * реальное ребро (переход/каст/исход/нить) на два сегмента вокруг себя.
 * Сам данных не заводит — реальное ребро остаётся одно, а `route` здесь лишь
 * память прохода: каких двух соседей рераут разводит и ребро какого вида несёт.
 * Роль/цвет гнезда перенимаются от ребра (`kind`/`role`), поэтому конфликт
 * ролей на ноде невозможен по построению: одно ребро — одна роль.
 */
export interface CanvasRouteNode {
  key: string;
  node_type: "route";
  node_id: number;
  x: number;
  y: number;
  z_index?: number;
  placed: boolean;
  route: {
    id: number;
    from_key: string;
    kind: string;
    role: string;
    /** Имя входа (носителя) — для тела рераута «A → B» (cast/исход/нить). */
    from_name?: string;
    /** Выходы хаба: сцены, куда передаётся носитель. */
    outputs?: { to_key: string; role: string; to_name?: string }[];
    /** У перехода — реальная строка `story_scene_transitions` между соседями:
     *  её id и label и есть «Условие перехода», которое правят в панели. */
    transition_id?: number | null;
    transition_label?: string;
  };
}

/** Строка памяти прохода из `canvas_routes` + выходы — без раскладки. */
export interface CanvasRoute {
  id: number;
  from_key: string;
  kind: string;
  role: string;
  /** Выходы хаба: сцены, куда передаётся носитель. */
  outputs?: { to_key: string; role: string }[];
}

/**
 * Рамка главы на холсте приключения — ОТМЕНЕНА блоком G6.2.
 *
 * Глава стала узлом-контейнером (`CanvasChapterNode`), и `groups` в ответе
 * доски теперь всегда пуст. Тип оставлен, пока с ним не разошлись все места
 * чтения; заводить по нему новое не нужно.
 */
export interface CanvasGroup {
  arc_id: number;
  name: string;
  color: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Свёрнута ли глава. Хранится в базе рядом с раскладкой, а не в
   *  localStorage: иначе на другой машине раскладка приехала бы, а свёртка
   *  нет. Свежая глава приходит свёрнутой. */
  collapsed?: boolean;
}

/** Нить между двумя пинами на свободной доске. */
export interface CanvasThread {
  id: number;
  from_pin_id: number;
  to_pin_id: number;
  width: number;
  /** Пустой — чернила темы (рестайл «Д», Q10). */
  color: string;
  /** Подпись на середине нити; пустая не рисуется (Q8). */
  label: string;
}

/**
 * Нода в составе доски: сама нода плюс то, что о её месте знает доска, а не
 * сущность. Отдельным именем — чтобы это можно было назвать в сигнатуре
 * функции, а не описывать пересечением на каждом вызове.
 */
export type CanvasBoardNode = CanvasAnyNode & {
  z_index?: number;
  /** Рамка, на которую ноду бросили: `chapter:26` или `frame:4`. Только у
   *  тех, у кого своей главы нет — сущность, стикер, картинка, пин. У сцены
   *  и проверки родитель выводится из данных (`scene.arc_id`). */
  parent_key?: string | null;
};

/**
 * Тихая подсказка на ноде сцены (блок G1): «нет места», «упомянут, но не в
 * составе», «развилка никуда не ведёт», «у исхода проверки нет цели».
 *
 * Приходит отдельным запросом после доски, а не в её составе: поиск упоминаний
 * стоит 142 мс против 54–91 мс на всю загрузку холста.
 */
export interface SceneHint {
  kind: "no_place" | "mentioned_not_cast";
  text: string;
  /** Только у `mentioned_not_cast` — то, что можно заглушить «это не оно». */
  entity_type?: string;
  entity_id?: number;
}

/**
 * Что заглушено — для меню «Заглушённые подсказки» (находки Н13, Н14).
 * Пустой ответ означает, что пункта меню нет вовсе.
 */
export interface DismissedHints {
  /** Заглушено на весь сеттинг: имя не подсказывается нигде. */
  setting: { entity_type: string; entity_id: number; name: string }[];
  /** Точечно, «это не оно здесь». */
  scenes: { scene_id: number; scene_name: string; entity_type: string; entity_id: number; name: string }[];
}

export interface SceneHintsResponse {
  scenes: { scene_id: number; hints: SceneHint[] }[];
  /** Сколько подсказок внутри каждой главы приключения (блок G6.2, Q22).
   *  Приходит по запросу `chapters_of=<приключение>`: сцены главы на холст
   *  не приезжают, а «что я забыл» с ними уезжать не должно. */
  chapters?: { arc_id: number; count: number }[];
}

export interface CanvasBoard {
  /** null у схемы сеттинга, которую ещё ни разу не сохраняли: строка доски
   *  заводится первым сохранением раскладки, а не чтением (блок D3). */
  board_id: number | null;
  /** `parent` есть только у холста главы: это её приключение, ступень крошек
   *  и адрес выхода наверх (блок G6.2). */
  arc?: { id: number; name: string; setting_id: number; parent?: { id: number; name: string } | null };
  free?: { id: number; name: string };
  /** Схема сеттинга — приключения узлами, связи рёбрами (блок D3). */
  setting?: { id: number; name: string };
  /** Карта кампании — её приключения, покрашенные прохождением (блок D4). */
  campaign_map?: {
    id: number;
    name: string;
    setting_id: number | null;
    /** Кампания ведёт свой набор связей, а не смотрит на заготовку сеттинга. */
    own_transitions: boolean;
  };
  campaign_id: number | null;
  /** Кампания, через которую вошли на холст приключения (Q26, блок E1):
   *  своей доски у неё здесь нет — это путь входа, и в крошках он назван по
   *  имени, а не номером из адреса. */
  campaign?: { id: number; name: string } | null;
  nodes: CanvasBoardNode[];
  groups: CanvasGroup[];
  edges: CanvasEdge[];
  threads?: CanvasThread[];
  /** Память прохода рераут-нод. Приходит вместе с доской, но в стороне от
   *  раскладки: это данные, а не место. */
  routes?: CanvasRoute[];
  /** Лоток неразмещённых улик приключения — только у холста приключения. */
  clue_tray?: { id: number; text: string; how: string }[];
  /** Откуда в это приключение ведут улики других приключений (шаг 8). */
  adventure_clues_in?: { arc_id: number; name: string; n: number }[];
}


// --------------------------------------------------------- пульт сессии

export interface StageScene {
  id: number;
  name: string;
  kind: string | null;
  node_type?: string | null;
  node_role?: string;
  arc_id: number | null;
  arc_name: string | null;
}

/** Сцена из заготовки вечера: та же сцена плюс отметка «уже играли». */
export type PlannedScene = StageScene & { played: boolean };

export interface SessionStage {
  /** Заготовка вечера — её собирают в подготовке, а не здесь. */
  planned: PlannedScene[];
  current: StageScene | null;
  exits: { scene: StageScene; label: string }[];
  sound: { id: number; name: string } | null;
  /** launched_at — UTC «YYYY-MM-DD HH:MM:SS», время в сцене на Пульте. */
  journal: { id: number; scene_id: number; name: string; launched_at?: string }[];
}

// ------------------------------------------- дерево приключений и глав

export interface TreeScene {
  id: number;
  name: string;
  kind: string | null;
  /** Сколько сущностей в составе — видно, размечена ли сцена вообще. */
  cast: number;
}

/** `id: null` — собственные сцены приключения, у которых главы нет. */
export interface TreeChapter {
  id: number | null;
  name: string;
  scenes: TreeScene[];
}

export interface TreeAdventure {
  id: number;
  name: string;
  chapters: TreeChapter[];
}

/** Строка экстренного поиска сцен на пульте. */
export interface SceneSearchRow {
  id: number;
  name: string;
  in_library: number;
  arc_name: string;
  chapter_name: string;
}

/** Итог вечера — GET /sessions/:id/summary. */
export interface SessionReport {
  held: boolean;
  planned: number;
  played: number;
  revealed: { id: number; title: string }[];
  settingId: number | null;
  from: { year: number; month: number | null; day: number | null } | null;
  to: { year: number; month: number | null; day: number | null } | null;
}

export interface LaunchResult {
  scene: StageScene;
  soundSetId: number | null;
  soundSetName: string | null;
  added: number;
  removed: number;
}

/**
 * Строка объединения: кого сцены сессии обещают в этой панели. Приезжает с
 * GET /sessions/:id/cast-union и живёт рядом со связями, а не вместо них.
 */
export interface SessionUnionRow {
  panel: string;
  to_type: string;
  to_id: number;
  name: string;
  qty: string;
  /** В сцене, запущенной прямо сейчас. */
  inScene: boolean;
  /** В каких сценах вечера встречается — подсказкой на строке. */
  scenes: string[];
}

/** Карточка предпросмотра сцены на пульте — GET /sessions/:id/preview/:sceneId. */
/**
 * Режим репетиции на холсте приключения (блок G3): тихий прогон истории
 * глазами. Карточка — та же `ScenePreview`, что у пульта; своего здесь два
 * поля, которых пульту не нужно.
 */
export interface RehearsalExit {
  scene: StageScene;
  label: string;
  /** Цель в другом приключении: видна и кликабельна, но шагом не является. */
  outside: boolean;
  /** Имя того приключения — заполнено только у `outside`. */
  adventure_name: string;
}

export interface RehearsalStep {
  preview: ScenePreview;
  exits: RehearsalExit[];
  /** Куда идти, когда стрелок нет вовсе: порядок держится на `position`. */
  next_in_order: StageScene | null;
  adventure_id: number | null;
}

export interface ScenePreview {
  scene: StageScene;
  readAloud: string;
  summary: string;
  entryCondition: string;
  cast: { role: string; name: string; qty: string }[];
  checks: { what: string; dc: string; outcomes: string[] }[];
  sound: { id: number; name: string } | null;
  exits: { scene: StageScene; label: string }[];
}

export interface ScenePresentation extends PresentationData {
  scene_id: number;
  content_scene_id: number;
}

export interface CampaignCover extends PresentationData {
  campaign_id: number;
}

/** Состояние экрана показа — GET/PUT /sessions/:id/show-state. */
export interface ShowState {
  session_id: number;
  mode: "black" | "scene" | "cover" | "map";
  scene_id: number | null;
  map_id: number | null;
  visible_layer_ids: number[];
  shown: number;
  display: ShowDisplay;
}
