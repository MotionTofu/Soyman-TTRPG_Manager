import { linkKind, linkPeer, type LinkFields, type LinkRow, type LinkTarget } from "@shared/relations";
import { ENTITY_TYPE_SINGULAR } from "../entityTypes";
import { RELATION_TONE_LABELS } from "../relations";

export const workspacePath = (self: string, campaign?: number | null) =>
  "/entity-relations/workspace?self=" + self + (campaign ? "&campaign=" + campaign : "");
export const categories: Record<string, string> = {
  character: "Герои",
  being: "Существа",
  community: "Сообщества",
  location: "Места",
  artifact: "Предметы",
  entry: "Записи мира",
  line: "Сюжет",
  setting_event: "События мира",
  campaign_event: "События кампании",
  compendium_entry: "Справочник",
};
export function typeName(t: LinkTarget) {
  const special: Record<string, string> = {
    character: "Герой",
    entry: "Запись мира",
    line: "Сюжетная линия",
    setting_event: "Событие мира",
    campaign_event: "Событие кампании",
  };
  return (special[t.type] || ENTITY_TYPE_SINGULAR[t.type] || t.type) + (t.local ? " · Только в кампании" : "");
}
export const origins = { setting: "Сеттинг", campaign: "Кампания", changed: "Изменено", personal: "Прежняя связь" };
export const visibility = ["Только Мастеру", "Показать связь", "Показать с описанием"];
export const emptyFields: LinkFields = { label: "", description: "", mutual: false, visibility: 0, tone: "neutral" };
export const direction = (r: LinkRow, self: string) =>
  r.ended ? "end" : r.mutual ? "both" : r.from === self ? "out" : "in";
export function groupLinks(
  rows: LinkRow[],
  self: string,
  targets: Map<string, LinkTarget>,
  q: string,
  category: string,
  dir: string,
  sort: string,
  tone: string,
) {
  const map = new Map<string, LinkRow[]>();
  const fold = (s: string) => s.toLowerCase().replaceAll("ё", "е");
  for (const r of rows) {
    const peer = linkPeer(r, self),
      target = targets.get(peer);
    if (
      !target ||
      (category && target.type !== category) ||
      (dir && dir !== direction(r, self)) ||
      (tone && tone !== r.tone)
    )
      continue;
    if (
      !fold(
        [target.name, r.label, r.description, origins[r.origin], r.tone && RELATION_TONE_LABELS[r.tone]].join(" "),
      ).includes(fold(q.trim()))
    )
      continue;
    const items = map.get(peer) ?? [];
    items.push(r);
    map.set(peer, items);
  }
  const rank = (k: string) => Object.keys(categories).indexOf(targets.get(k)!.type);
  const tones = ["positive", "mixed", "neutral", "negative", ""];
  return [...map].sort(([a, x], [b, y]) => {
    const compare =
      sort === "type"
        ? rank(a) - rank(b)
        : sort === "tone"
          ? tones.indexOf(x[0].tone ?? "") - tones.indexOf(y[0].tone ?? "")
          : sort === "label"
            ? x[0].label.localeCompare(y[0].label, "ru")
            : 0;
    return compare || targets.get(a)!.name.localeCompare(targets.get(b)!.name, "ru", { numeric: true });
  });
}
export function fieldsOf(r: LinkRow): LinkFields {
  const { label, tone, description, mutual, visibility, structure, line, event } = r;
  return { label, tone, description, mutual, visibility, structure, line, event };
}
export function sourceText(code: string, data: { campaign: number | null }, from: string) {
  if (!data.campaign && linkKind(from) === "character") return "Личная связь героя";
  if (code === "line")
    return linkKind(from) === "character" ? "Партия · Мотивация героя" : "Мир кампании · Связанные линии";
  if (data.campaign) return "Только в этой кампании. Сеттинг останется без изменений.";
  const title: Record<string, string> = {
    habitat: "Места обитания",
    base: "Места сообщества",
    member: "Состав сообщества",
    owner: "Владелец предмета",
    place: "Местонахождение предмета",
    exit: "Переходы между местами",
    event: "Участники события",
  };
  return "Сеттинг · " + (title[code] ?? "Связи");
}

/** Справочник подгружается через поиск. Остальные участники должны быть в текущем контексте. */
export function droppedTarget(
  targets: Map<string, LinkTarget>,
  item: { type: string; id: number; title: string },
  self: string,
): LinkTarget | undefined {
  const key = item.type + ":" + item.id;
  const target = targets.get(key);
  if (target) return target.missing || target.key === self ? undefined : target;
  if (item.type === "compendium_entry" && typeof item.title === "string" && Number.isSafeInteger(item.id))
    return { key, name: item.title, type: item.type };
}
