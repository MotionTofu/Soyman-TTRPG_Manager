import type { CampaignAdventureTree } from "../../types";
import { CAMPAIGN_PASSPORT_FIELDS } from "../../settingWorld";

/**
 * Текущее приключение кампании (гриллинг «Сюжета» 2026-10-23, Q7): где лежит
 * сцена ближайшей ещё не сыгранной сессии, иначе — сцена последней сыгранной.
 * Прошедшие даты плана не в счёт: несыгранное само переезжает в новую сессию,
 * а в старой остаётся след.
 */
export function currentAdventureId(tree: CampaignAdventureTree[]): number | null {
  const today = new Date().toLocaleDateString("sv");
  let next: { date: string; adv: number } | null = null;
  let last: { date: string; adv: number } | null = null;
  for (const adv of tree) {
    for (const s of [...adv.scenes, ...adv.chapters.flatMap((c) => c.scenes)]) {
      for (const x of s.sessions) {
        if (!x.played && x.date >= today && (!next || x.date < next.date)) next = { date: x.date, adv: adv.id };
        if (x.played && (!last || x.date > last.date)) last = { date: x.date, adv: adv.id };
      }
    }
  }
  return (next ?? last)?.adv ?? null;
}

export const core = [
  { key: "promise", label: "Замысел", hint: "О чём эта кампания? Что за история ждёт игроков?" },
  { key: "premise", label: "Завязка", hint: "С чего начинается история? Что вот-вот произойдёт?" },
  { key: "activity", label: "Роль героев", hint: "Кто герои? Чем они занимаются и что их объединяет?" },
  { key: "stakes", label: "Ставки", hint: "Что герои могут изменить, приобрести или потерять?" },
];
export const params = [
  ["genre", "Жанры через запятую"], ["tone", "Атмосфера"], ["scale", "Масштаб"],
  ["format", "Формат участия"], ["horizon", "Продолжительность"], ["regularity", "Регулярность"],
];
export const legacy = CAMPAIGN_PASSPORT_FIELDS.filter(f => !core.some(c => c.key === f.key) && !params.some(([k]) => k === f.key));
export type Answers = Record<string, string>;

export function changes(initial: Answers, draft: Answers) {
  const passport: Answers = {}, before: Answers = {};
  for (const [k,v] of Object.entries(draft)) {
    if (v.trim() === (initial[k] ?? "")) continue;
    passport[k] = v.trim();
    before[k] = initial[k] ?? "";
  }
  return { passport, before };
}

export function target(ref: string, setting: number) {
  const [kind, id] = ref.split(":");
  switch (kind) {
    case "entry": return ["Мир", `/settings/${setting}?tab=Мир&entry=${id}`];
    case "location": return ["Место", `/locations/${id}?campaign=base`];
    case "being": return ["Существо", `/beings/${id}?campaign=base`];
    case "community": return ["Сообщество", `/communities/${id}?campaign=base`];
    default: return ["Приключение", `/adventures/${id}`];
  }
}
