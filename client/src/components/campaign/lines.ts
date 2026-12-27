import type { ArcClue, CampaignAdventureTree, CampaignGrouped, StoryMilestone, StorySecret } from "../../types";
import { stripMentions } from "../../mentions";

export const states = ["Активная", "Фоновая", "Спящая", "Завершённая", "В архиве"];
export const groups = ["Активные", "Фоновые", "Спящие", "Завершённые", "В архиве"];
export const fields = [
  "Главный вопрос",
  "Ставки",
  "Движущая сила",
  "Если ничего не делать",
  "Возможное развитие",
  "Условие завершения",
  "Заметки",
];
export type Note = { session: number | null; text: string };
export type Entry = {
  id: number;
  status: number;
  title?: string;
  now?: string;
  refs?: string[];
  details?: string[];
  hooks?: string[];
  log?: Note[];
};
export type Lines = { revision: number; entries: Entry[]; order: number[]; pairs: [number, number, string][] };
export type Line = Entry & { title: string; now: string; refs: string[] };
export const linePath = (id: number) => `/story/campaigns/${id}/lines`;
export const cluePath = (id: number) => `/story/campaigns/${id}/line-clues`;
export const flat = <T>(g?: CampaignGrouped<T>) => (g ? [...g.own, ...g.groups.flatMap((x) => x.items)] : []);

// Не копируем нити приключений. При временной отвязке их правки остаются в документе.
export function readLines(doc: Lines | undefined, secrets?: CampaignGrouped<StorySecret>): Line[] {
  const saved = new Map(doc?.entries.map((x) => [x.id, x]));
  const rank = new Map(doc?.order.map((id, i) => [id, i]));
  const old = flat(secrets)
    .filter((s) => s.kind === "thread")
    .map((s) => ({
      id: s.id,
      title: s.title,
      now: s.content,
      status: s.state?.revealed ? 3 : 0,
      refs: s.arc_id ? ["a:" + s.arc_id] : [],
      ...saved.get(s.id),
    }));
  const own = (doc?.entries ?? [])
    .filter((l) => l.id < 0)
    .map((l) => ({ ...l, title: l.title ?? "", now: l.now ?? "", refs: l.refs ?? [] }));
  return [...old, ...own].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
}
export function statusChange(l: Line, status: number, session: number | null) {
  return l.status === status
    ? {}
    : { status, log: [...(l.log ?? []), { text: "Состояние линии · " + states[status], session }] };
}

export function patchLine(doc: Lines, l: Entry) {
  const found = doc.entries.find((x) => x.id === l.id);
  if (found) Object.assign(found, l);
  else doc.entries.push(l);
}
export function reorder(doc: Lines, lines: Line[], id: number, delta: number) {
  const ids = lines.map((l) => l.id);
  const on = lines.filter((x) => x.status === 0);
  const other = on[on.findIndex((x) => x.id === id) + delta];
  if (!other) return;
  const i = ids.indexOf(id),
    j = ids.indexOf(other.id);
  [ids[i], ids[j]] = [ids[j], ids[i]];
  doc.order = [...ids, ...doc.order.filter((n) => !ids.includes(n))];
}

export const kinds = { a: "Приключение", h: "Глава", s: "Сцена", m: "Веха", t: "Тайна", c: "Улика" };
export type Kind = keyof typeof kinds;
export type Material = {
  key: string;
  kind: Kind;
  id: number;
  title: string;
  parent?: string;
  text?: string;
  done?: boolean;
  sessions?: number[];
  goal?: string;
  target?: string;
  href?: string;
  legacy?: boolean;
};
export type Clue = ArcClue & { adventure_id: number; marked_session_id: number | null };
export type Pool = Map<string, Material>;
const meeting = (id?: number | null) => (id ? [id] : []);
export function materials(
  campaign: number,
  tree: CampaignAdventureTree[],
  ms: StoryMilestone[],
  ts: StorySecret[],
  cs: Clue[],
): Pool {
  const result: Pool = new Map();
  const sceneKeys = new Map<number, string>();
  function add(x: Material) {
    result.set(x.key, x);
  }
  for (const a of tree) {
    if (!a.is_default)
      add({
        kind: "a",
        key: "a:" + a.id,
        id: a.id,
        title: a.name,
        text: a.description || a.hook,
        href: `/adventures/${a.id}?campaign=${campaign}`,
      });
    for (const part of [a, ...a.chapters]) {
      const root = part === a;
      const key = (root ? "a:" : "h:") + part.id;
      if (!root) add({ kind: "h", key, id: part.id, parent: "a:" + a.id, title: part.name, text: part.description });
      for (const s of part.scenes) {
        const scene = "s:" + (s.source_scene_id ?? s.id);
        sceneKeys.set(s.id, scene);
        const played = s.sessions.filter((v) => v.played).map((v) => v.id);
        add({
          kind: "s",
          key: scene,
          id: s.id,
          title: s.name,
          parent: a.is_default ? undefined : key,
          text: s.summary,
          href: `/scenes/${s.id}?campaign=${campaign}`,
          sessions: played,
          done: !!played.length || s.state?.status === "done",
        });
      }
    }
  }
  for (const m of ms)
    add({
      kind: "m",
      key: "m:" + m.id,
      id: m.id,
      title: m.title,
      text: m.description,
      parent: (m.scene_id && sceneKeys.get(m.scene_id)) || (m.arc_id ? "a:" + m.arc_id : undefined),
      done: !!m.state?.achieved,
      sessions: meeting(m.state?.marked_session_id),
    });
  for (const t of ts)
    if (t.kind !== "thread")
      add({
        kind: "t",
        key: "t:" + t.id,
        id: t.id,
        title: t.title,
        text: t.content,
        legacy: t.kind === "clue",
        parent: t.arc_id ? "a:" + t.arc_id : undefined,
        done: !!t.state?.revealed,
        sessions: meeting(t.state?.revealed_session_id),
      });
  for (const c of cs) {
    if (c.proposed) continue;
    const goal =
      c.target_type && c.target_id
        ? { scene: "s:", secret: "t:", adventure: "a:" }[c.target_type] + c.target_id
        : undefined;
    add({
      kind: "c",
      key: "c:" + c.root_id,
      id: c.id,
      title: c.text || "Без названия",
      text: c.how,
      parent: c.node_id ? "s:" + c.node_id : "a:" + c.adventure_id,
      goal,
      target: c.target_title ?? undefined,
      done: c.found,
      sessions: meeting(c.marked_session_id),
    });
  }
  return result;
}
export function parents(pool: Pool, m: Material) {
  const list: Material[] = [];
  let p = m.parent && pool.get(m.parent);
  while (p) {
    list.unshift(p);
    p = p.parent && pool.get(p.parent);
  }
  return list;
}
export const pathLabel = (pool: Pool, m: Material) =>
  parents(pool, m)
    .map((p) => p.title)
    .join(" › ");
export function selection(pool: Pool, l?: Line, q = "") {
  const refs = l && new Set(l.refs);
  const query = q.trim().toLowerCase();
  return [...pool.values()].filter(
    (m) =>
      (!refs || refs.has(m.key)) &&
      (!query ||
        stripMentions([m.title, m.text, m.target, m.goal && pool.get(m.goal)?.title, pathLabel(pool, m)].join(" "))
          .toLowerCase()
          .includes(query)),
  );
}
export function treeRows(pool: Pool, rows: Material[]) {
  const keys = new Set<string>();
  for (const m of rows)
    if ("ahs".includes(m.kind)) {
      keys.add(m.key);
      parents(pool, m).forEach((p) => keys.add(p.key));
    }
  return [...pool.values()].filter((m) => keys.has(m.key));
}
export const marked = { m: "Достигнута", t: "Раскрыта", c: "Найдена", s: "Сыграна" };
export function historyOf(l: Line, xs: Material[]) {
  const notes: Note[] = [...(l.log ?? [])];
  for (const x of xs)
    if (x.done && x.kind !== "a" && x.kind !== "h") {
      const text = marked[x.kind] + " · " + x.title;
      for (const session of x.sessions?.length ? x.sessions : [null]) notes.push({ session, text });
    }
  return notes;
}
