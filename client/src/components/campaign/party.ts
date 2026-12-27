import type { Character, RosterPlayer, WorldExplorationEntry } from "../../types";
import { isAtTable, statusOf } from "../../characterStatus";
import type { WorkbookField } from "@shared/workbooks";

export type HeroFields = { goal: string; later: string; help: string; end: string; job: string };
export type Participation = { why_here: string; stake: string; why_now: string };
export type Moment = { session: number | null; text: string };
export type Party = {
  revision: number;
  heroes: Record<number, HeroFields>;
  moments: Record<number, Moment>;
  motives: Record<number, Record<number, string>>;
  journals: Record<number, number>;
};
export type PartyPatch =
  | { kind: "hero"; hero: number; before: Participation; participation: Participation; fields: HeroFields }
  | { kind: "moment"; hero: number; moment: Moment }
  | { kind: "motive"; hero: number; line: number; reason: string | null }
  | { kind: "journal"; journal: number; line: number | null };
export type Journal = WorldExplorationEntry & { player_name?: string | null; character_name?: string | null };
export type PartyFocus = { hero?: number; line?: number };
export const partyPath = (id: number) => "/campaigns/" + id + "/party";
export const participationPath = (id: number, h: number) => "/participations/campaign/" + id + "/character/" + h;
export const involved = (data: Party, hero: number, line: number) => data.motives[hero]?.[line] !== undefined;
export function buckets(heroes: Character[], players: RosterPlayer[]) {
  const present = new Set(players.filter((p) => p.roster_status !== "left").map((p) => p.id));
  const groups: Character[][] = [[], [], []];
  for (const c of heroes)
    groups[!present.has(c.player_id) ? 2 : isAtTable(c) ? 0 : statusOf(c) === "reserve" ? 1 : 2].push(c);
  return groups;
}
export function filterJournals(items: Journal[], who: string, when: string, query: string) {
  const key = query.trim().toLowerCase();
  return items.filter(
    (r) =>
      (!who || authorId(r) === who) &&
      (!when || String(r.session_id ?? 0) === when) &&
      [r.name, r.description].join(" ").toLowerCase().includes(key),
  );
}
export const authorId = (row: Journal) => row.player_id + ":" + (row.character_id ?? 0);

// Разные издания листа могут иметь разные поля и подписи. Используем схему конкретной тетради.
export function isPartySheet(s: { key: string; title: string; fields: WorkbookField[] }) {
  return (
    s.key === "heroes" ||
    s.key === "party" ||
    (s.key === "lesson-03" && s.title.includes("Матрица PC и группы")) ||
    s.title === "Герой и группа" ||
    s.fields.some((f) => f.entity === "group_grounds")
  );
}

export function answersOf(fields: WorkbookField[], values: Record<string, unknown>): [string, string][] {
  const result: [string, string][] = [];
  for (const f of fields) {
    const value = values[f.key];
    if (value == null) continue;
    if (Array.isArray(value) && (f.fields || f.columns)) {
      value.forEach((v, i) => {
        if (!v || typeof v !== "object") return;
        const label = f.rows?.find((r) => r.key === v._id)?.label ?? f.label + " " + (i + 1);
        for (const [key, text] of answersOf(f.fields ?? f.columns ?? [], v)) result.push([label + " · " + key, text]);
      });
    } else {
      const text = Array.isArray(value) ? value.join(", ") : typeof value === "string" ? value : "";
      if (text.trim()) result.push([f.label, text]);
    }
  }
  return result;
}
