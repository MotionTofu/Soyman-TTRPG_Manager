export type LinkTone = "positive" | "negative" | "neutral" | "mixed";
export type LinkTarget = {
  key: string;
  name: string;
  type: string;
  avatar?: string;
  local?: boolean;
  missing?: boolean;
};
export type LinkFields = {
  label: string;
  tone: LinkTone | null;
  description: string;
  mutual: boolean;
  visibility: -1 | 0 | 1 | 2;
  event?: string;
  line?: string;
  ended?: boolean;
  structure?: string;
};
export type LinkRow = LinkFields & {
  key: string;
  from: string;
  to: string;
  origin: "setting" | "campaign" | "changed" | "personal";
  base?: LinkFields;
  version: string;
};
export type LinkWorkspace = {
  self: LinkTarget;
  context: string;
  campaign: number | null;
  setting: number | null;
  targets: LinkTarget[];
  rows: LinkRow[];
  suggestions: string[];
};
export const linkKind = (key: string) => key.split(":")[0];
export const linkId = (key: string) => Number(key.split(":")[1]);
export const linkPeer = (link: Pick<LinkRow, "from" | "to">, self: string) =>
  link.from === self ? link.to : link.from;
export const structureLabels: Record<string, string> = {
  habitat: "Обитает в",
  member: "Состоит в",
  base: "Базируется в",
  owner: "Владеет",
  place: "Хранится в",
  parent: "Входит в состав",
  inside: "Находится в",
  exit: "Ведёт в",
  line: "Вовлечён в",
  event: "Участвует в событии",
  protects: "Охраняет",
  works: "Работает в",
  leads: "Возглавляет",
  seeks: "Разыскивает",
  studies: "Изучает",
  hides: "Скрывает",
  related: "Связано с",
};
// Направление факта определяется его видом, независимо от того, чью карточку открыли.
export function structureChoices(a: LinkTarget, b: LinkTarget) {
  const result: { code: string; from: string; to: string }[] = [];
  for (const [x, y] of [
    [a, b],
    [b, a],
  ]) {
    const add = (...codes: string[]) => codes.forEach((code) => result.push({ code, from: x.key, to: y.key }));
    const person = x.type === "being" || x.type === "character";
    if (y.type === "location") {
      if (person) add("habitat", "works", "protects");
      if (x.type === "community") add("base", "protects");
      if (x.type === "artifact") add("place");
      if (x.type === "location") add("inside", "exit");
    }
    if (y.type === "community" && person) add("member", "leads");
    if (y.type === "community" && x.type === "community") add("parent");
    if (y.type === "artifact" && (person || x.type === "community")) add("owner", "seeks");
    if (y.type === "entry") add("studies", "hides", "related");
    if (y.type === "line") add("line");
    if (y.type === "setting_event" || y.type === "campaign_event") add("event");
  }
  return result;
}
