// Паспорт сеттинга и лёгкие записи «Мира» (разбор профиля сеттинга
// 2026-10-01, Q2/Q3/Q8/Q10; словарь граф — .scratch/workbook-redesign/
// glossary.md §3). Как и двигатель силы (services/beingForce.ts), это
// короткие тексты по закрытому набору ключей: одна JSON-колонка, ключи —
// словарь здесь, подписи — в client/src/settingWorld.ts.

const MAX_LEN = 2000;
const MAX_SIGNATURES = 5;
const ATLAS_CONTEXT = ["status", "scope", "branch", "basis", "knowledge", "access", "check", "revisit"] as const;
const ATLAS_STATUS = ["accepted", "provisional", "idea", "open_question"] as const;
const RELATED_ENTRY_IDS = "related_entry_ids";

export const PASSPORT_KEYS = ["promise", "premise", "experience", "tone", "scale", "not_this"] as const;

/** Вид записи → ключи её полей. `notes` — «Задумки», у них только текст. */
export const ENTRY_FIELDS: Record<string, readonly string[]> = {
  article: [...ATLAS_CONTEXT],
  world_truth: ["formula", "strictness", "noticeable", "enables", "hinders", "exceptions", "exception_cost", "consequences", "conditions", ...ATLAS_CONTEXT],
  tradition: ["names", "where", "languages", "practices", "prestige", "contested", "axes", "rituals", "sacred", "schools", "syncretism", "transmission", "player_notice", "participants", "participation", ...ATLAS_CONTEXT],
  norm: ["declared", "practice", "exemptions", "at_risk", "authority", "exceptions", ...ATLAS_CONTEXT],
  tension: ["state", "forces", "incompatibility", "escalates", "unbalances", "without", "signs", "interventions", "play_types", "adventures", "intents", "first_move", "outcome", ...ATLAS_CONTEXT],
  activity: ["supports", "needs", "tradeoff", "changes", "where", "promised", "actions", "entry", "stakes", ...ATLAS_CONTEXT],
  capability: ["allows", "access", "prevalence", "cost", "learnability", "reliability", "maintenance", "limits", "consequences", "informal", "risks", "requirements", "knowledge_access", ...ATLAS_CONTEXT.filter((key) => key !== "access")],
  flow: ["stages", "owner", "informal", "substitutes", "noticeable", "failure", "resource", "operators", ...ATLAS_CONTEXT],
  claim: ["claim", "truth", "common", "versions", "before_pc", "source", "confirmation", "evidence", ...ATLAS_CONTEXT],
  diegetic_doc: ["author", "purpose", "distorts", "names", "assertions", ...ATLAS_CONTEXT],
  negative_space: ["area", "why", "must_fit", "when_needed", ...ATLAS_CONTEXT],
  notes: [],
};

export const STRICTNESS = ["hard", "soft", "norm", "exception", "unknown"] as const;

export function isEntryCategory(category: unknown): category is string {
  return typeof category === "string" && Object.prototype.hasOwnProperty.call(ENTRY_FIELDS, category);
}

function pick(raw: unknown, keys: readonly string[], maxLen = MAX_LEN): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const key of keys) {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value !== "string") continue;
    const trimmed = value.trim().slice(0, maxLen);
    if (trimmed) out[key] = trimmed;
  }
  return out;
}

function parseJson(raw: unknown): unknown {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

type Folder = { id: string; name: string; includes?: string[] };

const folderId = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9_-]{1,80}$/i.test(v);
function folders(raw: unknown): Folder[] | undefined {
  if (!Array.isArray(raw) || !raw.length) return;
  const seen = new Set<string>();
  const result: Folder[] = [];
  for (const item of raw) {
    if (!folderId(item?.id) || typeof item.name !== "string" || !item.name.trim() || item.name.length > 100) return;
    if (item.includes !== undefined && !Array.isArray(item.includes)) return;
    for (const id of [item.id, ...(item.includes ?? [])]) {
      if (!folderId(id) || seen.has(id)) return;
      seen.add(id);
    }
    result.push({ id: item.id, name: item.name.trim(), ...(item.includes?.length ? { includes: item.includes } : {}) });
  }
  return result;
}

export interface Passport {
  world_folders?: Folder[];
  pinned_entries?: number[];
  inspiration?: string;
  activities?: string;
  features?: string;
  promise?: string;
  premise?: string;
  experience?: string;
  tone?: string;
  scale?: string;
  not_this?: string;
  signature?: string[];
}

function cleanPassport(raw: unknown): Passport {
  const out: Passport = pick(raw, [...PASSPORT_KEYS, "activities", "features", "inspiration"]);
  const data = raw as Passport | null;
  const groups = folders(data?.world_folders);
  if (groups) out.world_folders = groups;
  if (Array.isArray(data?.pinned_entries)) out.pinned_entries = normalizeRelatedEntryIds(data.pinned_entries);
  const list = raw && typeof raw === "object" ? (raw as { signature?: unknown }).signature : undefined;
  if (Array.isArray(list)) {
    const signature = list
      .filter((s): s is string => typeof s === "string")
      .map((s) => s.trim().slice(0, MAX_LEN))
      .filter(Boolean)
      .slice(0, MAX_SIGNATURES);
    if (signature.length) out.signature = signature;
  }
  return out;
}

/** Из колонки — в объект. Битый JSON — пустой паспорт, а не 500. */
export const parsePassport = (raw: unknown): Passport => cleanPassport(parseJson(raw));
/** Из тела запроса — в колонку. Чужие ключи и пустые строки отбрасываются. */
export const serializePassport = (raw: unknown): string => JSON.stringify(cleanPassport(raw));

// Меняем только переданные поля. Тетрадь и старые клиенты не обязаны знать
// о категориях и ссылках. Нетронутые значения сохраняем в их исходном виде.
function mergeStored(stored: unknown, patch: unknown, cleaned: object, keys: readonly string[], previous: object) {
  const prior = parseJson(stored);
  const merged: Record<string, unknown> = prior && typeof prior === "object" ? { ...prior } : {};
  if (patch && typeof patch === "object") {
    for (const key of keys) {
      if (!Object.hasOwn(patch, key)) continue;
      const value = (patch as Record<string, unknown>)[key];
      if (JSON.stringify(value) === JSON.stringify((previous as Record<string, unknown>)[key])) continue;
      if (Object.hasOwn(cleaned, key)) merged[key] = (cleaned as Record<string, unknown>)[key];
      else if ((typeof value === "string" && !value.trim()) || Array.isArray(value)) delete merged[key];
    }
  }
  return merged;
}

export function updatePassport(stored: unknown, patch: Passport): string {
  const clean = cleanPassport(patch);
  return JSON.stringify(mergeStored(stored, patch, clean, [
    ...PASSPORT_KEYS, "activities", "features", "inspiration", "signature", "pinned_entries", "world_folders",
  ], parsePassport(stored)));
}

// Тип исходной анкеты остаётся ключом для Тетради. Категория энциклопедии
// и шаблон — независимые настройки. Ответы разных шаблонов не затираются.
const WIKI_FIELDS = [
  "wiki_folder", "wiki_template", "wiki_tags", "wiki_context",
  "phenomenon_when", "phenomenon_interaction", "law_limits",
  "law_conditions", "law_signs", "law_effect", "custom_people", "custom_origin", "custom_break",
  "conflict_sides", "conflict_stakes", "conflict_future", "secret_belief", "secret_rumors", "secret_truth", "secret_find",
  "doc_author", "doc_location", "doc_check", "skill_rules", "skill_cost", "skill_limits", "supply_start", "supply_path", "supply_stop",
];

function fieldKeys(category: string) {
  const own = ENTRY_FIELDS[category] ?? [];
  return category === "notes" || !isEntryCategory(category) ? own : [...own, ...WIKI_FIELDS];
}

export function parseEntryFields(category: string, raw: unknown): Record<string, string> {
  return pick(parseJson(raw), fieldKeys(category));
}

export function updateEntryFields(category: string, stored: unknown, patch: unknown, related: readonly number[]) {
  const clean = JSON.parse(serializeEntryFields(category, patch));
  const merged = mergeStored(stored, patch, clean, fieldKeys(category), parseEntryFields(category, stored));
  if (related.length) merged[RELATED_ENTRY_IDS] = related;
  else delete merged[RELATED_ENTRY_IDS];
  return JSON.stringify(merged);
}

export function normalizeRelatedEntryIds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((id): id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0))];
}

export function parseRelatedEntryIds(raw: unknown): number[] {
  const fields = parseJson(raw) as Record<string, unknown> | null;
  return normalizeRelatedEntryIds(fields?.[RELATED_ENTRY_IDS]);
}

export function serializeEntryFields(category: string, raw: unknown, relatedEntryIds: readonly number[] = []): string {
  const out = pick(raw, fieldKeys(category));
  // Строгость — выбор из пяти (Q10), а не свободный текст.
  if (out.strictness && !(STRICTNESS as readonly string[]).includes(out.strictness)) delete out.strictness;
  // «Обещано» у деятельности (Q9) — флажок.
  if (out.promised && out.promised !== "1") delete out.promised;
  if (out.status && !(ATLAS_STATUS as readonly string[]).includes(out.status)) delete out.status;
  // Связи хранятся рядом с полями, а API отдаёт их отдельно от текстов.
  return JSON.stringify(relatedEntryIds.length ? { ...out, [RELATED_ENTRY_IDS]: relatedEntryIds } : out);
}

// Паспорт приключения (гриллинг профилей 2026-10-02, Q14; словарь граф №1–8):
// те же ключи, что у паспорта сеттинга, плюс вопросы ваншота и жанр — тетрадь
// ваншота пишет в те же поля.
export const ARC_PASSPORT_KEYS = [
  "central_question",
  "theme_question",
  ...PASSPORT_KEYS,
  "genre",
] as const;
export const parseArcPassport = (raw: unknown): Record<string, string> => pick(parseJson(raw), ARC_PASSPORT_KEYS);
export const serializeArcPassport = (raw: unknown): string => JSON.stringify(pick(raw, ARC_PASSPORT_KEYS));

// Паспорт кампании (спека campaign-paper, Q7/Q16; лист 1 тетради кампании).
// Поля «Препродакшена» переехали сюда миграцией, поэтому потолок длиннее:
// старые тексты бывали в несколько экранов, и обрезать их нельзя.
export const CAMPAIGN_PASSPORT_KEYS = [
  "premise",
  "promise",
  "activity",
  "experience",
  "genre",
  "tone",
  "scale",
  "project_limits",
  "not_this",
  "background",
  "tension",
  "stakes",
  // Лист 1 тетради кампании v4 (спека workbook-rework, Q9).
  "decisions_change",
  "open_outcome",
  "format",
  "horizon",
  "regularity",
  "intro",
  "first_prep",
] as const;
export const CAMPAIGN_PASSPORT_MAX = 20000;
export const parseCampaignPassport = (raw: unknown): Record<string, string> =>
  pick(parseJson(raw), CAMPAIGN_PASSPORT_KEYS, Number.MAX_SAFE_INTEGER);

// Паспорт сессии (спека campaign-paper, Q42; лист 11 тетради кампании).
// Обещание вечера живёт в sessions.idea_notes — здесь остальное.
export const SESSION_PASSPORT_KEYS = ["questions", "player_intent", "exit_state"] as const;
export const parseSessionPassport = (raw: unknown): Record<string, string> => pick(parseJson(raw), SESSION_PASSPORT_KEYS);
export const serializeSessionPassport = (raw: unknown): string => JSON.stringify(pick(raw, SESSION_PASSPORT_KEYS));

// «Чем кончилось» — исходы по осям (словарь №40): цель · цена · отношения ·
// угроза · мир · персонажи. Заполняется после игры.
export const OUTCOME_KEYS = ["goal", "cost", "relations", "threat", "world", "pcs"] as const;
export const parseOutcomes = (raw: unknown): Record<string, string> => pick(parseJson(raw), OUTCOME_KEYS);
export const serializeOutcomes = (raw: unknown): string => JSON.stringify(pick(raw, OUTCOME_KEYS));

// Достоверность тайны и записи (словарь §1): известно · слух · спорно ·
// сообщение (от названного источника — он в «основании»; спека
// workbook-rework, Q6). Пусто — не указана.
export const CERTAINTY = ["known", "rumor", "disputed", "reported"] as const;
