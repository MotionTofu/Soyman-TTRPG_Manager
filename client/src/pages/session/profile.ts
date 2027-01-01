import { useState, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { dataKeys } from "../../data/entities";
import { useAfterWrite, useResource, write, errorText } from "../../data/hooks";
import { sessionMoneyAffects, sessionPaths } from "../../data/sessions";
import type { SessionDetail, SessionSummary, SessionStage } from "../../types";
import type { Game } from "../pult/game";

export interface Member {
  reply: string;
  comment: string;
  hero: string;
  attended?: boolean;
}
export interface Guest extends Member {
  name: string;
  attended: boolean;
}
export interface Material {
  library?:import("../library/model").Snapshot;
  name: string;
  kind: string;
  text: string;
  scenes: string[];
  pinned: boolean;
  ready: boolean;
  hidden: boolean;
  shown?: boolean;
}
export type Handout = { id: string; name: string; text: string; design?: { paper: string; images: string[] } };
export type Publication = { revision: number; recap: string; materials: Handout[] };
export type Data = {
  focus: string[];
  secret: string;
  answers: Record<string, string>;
  source: number;
  stop: string;
  proposals: string[];
  accepted: string[];
  publicDraft: string;
  people: Record<string, Member>;
  guests: Guest[];
  materials: Record<string, Material>;
  duration: number;
  actualMinutes: number;
  format: string;
  place: string;
  message: string;
  label: string;
  series: string;
  reason: string;
  corrections: Record<string, string>;
  review: Record<string, string>;
  cover: string;
};
export type Doc = Partial<Data> & {
  external?: boolean;
  history?: string[];
  snapshot?: { local: { id: string; name: string }[]; reserve: number[]; order: string; extra: string };
};
export type Envelope = { revision: number; document: Doc; publication: Publication };
export type Schedule = {
  action: "cancel" | "waiting" | "restore" | "save";
  date: string;
  time: string | null;
  title: string;
  reason: string;
  scope?: string;
};
export function useProfile(s: SessionDetail) {
  const path = "/sessions/" + s.id + "/profile",
    query = useResource<Envelope>(path),
    cache = useQueryClient(),
    notify = useAfterWrite();
  const [busy, wait] = useState(false),
    [error, fail] = useState(""),
    lock = useRef(false);
  const data = query.data,
    doc = data?.document ?? {},
    pub = data?.publication;
  async function run(fn: () => Promise<void>) {
    if (!data || lock.current) return false;
    lock.current = true;
    wait(true);
    fail("");
    try {
      await fn();
      notify([
        ...sessionMoneyAffects(s.id, s.campaign_id),
        { path },
        { path: "/calendar" },
        { path: sessionPaths.campaignSessions(s.campaign_id) },
      ]);
      return true;
    } catch (e) {
      fail(errorText(e));
      return false;
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  async function put(
    patch: Partial<Data>,
    schedule?: Schedule,
    values?: Partial<Pick<SessionDetail, "title" | "idea_notes" | "passport">>,
    presence?: { player: number; attended: boolean; expected: boolean }[],
  ) {
    const expected = { title: s.title, idea_notes: s.idea_notes ?? "", passport: s.passport ?? {} };
    const passport = values ? { expected, values: { ...expected, ...values } } : undefined;
    const next = await write.put<Envelope>(path, {
      revision: data?.revision,
      patch,
      passport,
      presence,
      schedule: schedule && { ...schedule, expectedDate: s.date, expectedStatus: s.status, expectedTime: s.start_time },
    });
    cache.setQueryData(dataKeys.resource(path), next);
  }
  const save = (patch: Partial<Data>, schedule?: Schedule) => run(() => put(patch, schedule));
  const publish = (recap: string, materials: Handout[]) =>
    run(async () => {
      const publication = await write.put<Publication>(path + "/publication", {
        revision: pub?.revision,
        recap,
        materials,
      });
      cache.setQueryData(dataKeys.resource(path), { ...data, publication });
    });
  return { doc, pub, busy, error, fail, query, save, run, put, publish };
}
export type Profile = ReturnType<typeof useProfile>;
export interface Context {
  g: Game;
  p: Profile;
  list: SessionSummary[];
  open: (name: string) => void;
  select: (tab: string) => void;
}
// До появления снимков план хранится в исходных связях встречи.
export function useCarry(
  id?: number,
  state?: { document: { carry?: number[] }; original: { id: number; name: string }[] | null },
) {
  const ids = state?.document.carry ?? [];
  const original = state?.original ?? [];
  const missing = ids.some((id) => !original.some((scene) => scene.id === id));
  const stage = useResource<SessionStage>(id && missing ? sessionPaths.stage(id) : null).data;
  return ids.flatMap((id) => {
    const row = original.find((x) => x.id === id) ?? stage?.planned.find((x) => x.id === id);
    return row ? [row] : [];
  });
}

export function previous(s: SessionSummary, list: SessionSummary[], source?: number) {
  const candidates = list.filter((x) => x.id !== s.id && x.status === "held");
  if (source === -1) return undefined;
  if (source) return candidates.find((x) => x.id === source);
  return candidates
    .filter((x) => x.date < s.date || (x.date === s.date && x.id < s.id))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)[0];
}
export const asLines = (text: string) =>
  text
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);
export const unique = (list: string[]) => [...new Set(list)];
export const sceneKey = (id: number) => "s" + id;
export const CARD_KINDS = ["Сцена", "Свободный эпизод", "Группа", "Развилка", "Ориентир", "Разделитель"];
export type Layout = {
  order: string[];
  reserve: string[];
  info: Partial<Record<string, { kind: string; note: string; children: string[]; mode: string }>>;
  first?: string;
};
export function layout(raw?: string): Layout {
  if (raw)
    try {
      const data = JSON.parse(raw);
      if (Array.isArray(data?.order) && Array.isArray(data.reserve) && data.info) return data;
    } catch {
      /* Старое поле остаётся нетронутым. */
    }
  return { order: [], reserve: [], info: {} };
}
export type Row = {
  id: string;
  scene?: number;
  name: string;
  note: string;
  kind: string;
  children: string[];
  mode: string;
  reserve: boolean;
};
export function rows(g: Game): Row[] {
  const l = layout(g.doc.marks.planLayout);
  const local = g.doc.cards
    .filter((c) => c.kind === "Сцена")
    .map((c) => ({
      id: c.id,
      name: c.name,
      kind: "Свободный эпизод",
      reserve: l.reserve.includes(c.id),
      note: c.text,
      children: [],
      mode: "",
      ...l.info[c.id],
    }));
  const scenes = g.stage.planned.map((s) => ({
    id: sceneKey(s.id),
    name: s.name,
    scene: s.id,
    kind: "Сцена",
    reserve: g.doc.reserve.includes(s.id),
    note: "",
    children: [],
    mode: "",
    ...l.info[sceneKey(s.id)],
  }));
  // Сохраняем перестановки из старого Пульта и позиции локальных вставок.
  const remaining = new Map([...scenes, ...local].map((x) => [x.id, x]));
  const ordered: Row[] = [];
  for (const k of l.order) {
    if (!remaining.has(k)) continue;
    const row = k.match(/^s\d+$/) ? scenes.find((s) => remaining.has(s.id)) : remaining.get(k);
    if (row) {
      remaining.delete(row.id);
      ordered.push(row);
    }
  }
  return [...ordered, ...remaining.values()];
}
export function timeline(g: Game) {
  const stamp = (date?: string) => (date ? Date.parse(date.replace(" ", "T") + "Z") : 0);
  return [
    ...g.state.events.map((e) => ({ ...e, key: "e" + e.id })),
    ...g.notes.map((n) => ({ key: "n" + n.id, kind: "Заметка", text: n.text, created_at: stamp(n.created_at) })),
    ...g.stage.journal.map((j) => ({ key: "j" + j.id, kind: "Сцена", text: j.name, created_at: stamp(j.launched_at) })),
  ].sort((a, b) => a.created_at - b.created_at);
}

export function datesFor(start: string, interval: number, count: number) {
  if (!start || !Number.isFinite(Date.parse(start))) return [];
  return Array.from({ length: interval ? Math.min(52, count) : 1 }, (_, i) =>
    new Date(Date.parse(start) + 86400000 * i * interval).toISOString().slice(0, 10),
  );
}
