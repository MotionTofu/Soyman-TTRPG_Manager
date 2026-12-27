import { db } from "../db/db";
import { CAMPAIGN_PASSPORT_KEYS, CAMPAIGN_PASSPORT_MAX, parseCampaignPassport } from "./settingWorld";

type Source = { passport: string; setting_id: number | null };
type Material = { ref: string; name: string };
type Fields = Record<string, unknown>;
const object = (v: unknown): v is Fields => !!v && typeof v === "object" && !Array.isArray(v);

// Один и тот же список для выбора и проверки. В основании только оригиналы сеттинга.
export function campaignMaterials(setting: number | null): Material[] {
  if (!setting) return [];
  return db.prepare(`
    SELECT 'entry:' || id AS ref, COALESCE(NULLIF(trim(title), ''), substr(content, 1, 80), '') AS name
      FROM setting_entries WHERE setting_id = @setting AND category <> 'notes'
    UNION ALL SELECT 'location:' || id, name FROM setting_locations WHERE setting_id = @setting AND archived_at IS NULL
    UNION ALL SELECT 'being:' || id, name FROM setting_beings WHERE setting_id = @setting AND archived_at IS NULL
    UNION ALL SELECT 'community:' || id, name FROM setting_communities WHERE setting_id = @setting AND archived_at IS NULL
    UNION ALL SELECT 'adventure:' || id, name FROM story_arcs WHERE setting_id = @setting AND archived_at IS NULL
      AND campaign_id IS NULL AND kind = 'adventure' AND is_default = 0
    ORDER BY name
  `).all({ setting }) as Material[];
}

function read(raw: string): Fields | null {
  try {
    const value = JSON.parse(raw || "{}");
    return object(value) ? value : null;
  } catch { return null; }
}

const refs = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

export function passportMaterials(row: Source) {
  const keys = new Set(refs(read(row.passport)?.materials));
  return keys.size ? campaignMaterials(row.setting_id).filter(m => keys.has(m.ref)) : [];
}

// Пустая строка явно очищает поле. При смене сеттинга или архивации сохраняем
// недоступные закладки, чтобы они вернулись вместе с материалом.
export function mergeCampaignPassport(row: Source, patch: unknown, before?: unknown) {
  const raw = read(row.passport);
  if (!raw) return { error: "Не удалось прочитать прежний паспорт. Сохранение отменено." };
  if (!object(patch)) return { error: "Не переданы поля паспорта" };
  const current = parseCampaignPassport(row.passport);
  const conflict = { error: "Паспорт изменился в другом окне. Проверьте изменения перед сохранением." };
  for (const k of CAMPAIGN_PASSPORT_KEYS) {
    if (!Object.hasOwn(patch, k)) continue;
    const value = patch[k];
    if (typeof value !== "string" || value.trim().length > CAMPAIGN_PASSPORT_MAX) return { error: "Проверьте текст поля паспорта. Допустимо до 20 000 знаков." };
    if (value.trim() === (current[k] ?? "")) continue;
    if (object(before) && (before[k] ?? "") !== (current[k] ?? "")) return conflict;
    if (value.trim()) raw[k] = value.trim();
    else delete raw[k];
  }
  if (Object.hasOwn(patch, "materials")) {
    const requested = refs(patch.materials);
    const available = new Set(campaignMaterials(row.setting_id).map(m => m.ref));
    if (!Array.isArray(patch.materials) || requested.length !== patch.materials.length || requested.some(r => !available.has(r))) {
      return { error: "Можно закрепить только доступные материалы сеттинга кампании." };
    }
    const previous = refs(raw.materials);
    if (object(before) && JSON.stringify(previous.filter(r => available.has(r)).sort()) !== JSON.stringify(refs(before.materials).sort())) return conflict;
    raw.materials = [...new Set([...previous.filter(r => !available.has(r)), ...requested])];
  }
  return { json: JSON.stringify(raw) };
}
