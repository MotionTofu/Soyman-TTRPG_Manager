import { getCachedUser } from "../../api/currentUser";
import { useState, useRef, useEffect, useEffectEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { dataKeys } from "../../data/entities";
import { useResource, useAfterWrite, write, errorText } from "../../data/hooks";
import { launchAffects, sessionPaths, sessionMoneyAffects } from "../../data/sessions";
import { randomUUID } from "../../utils/uuid";
import type {
  CampaignDetail,
  Character,
  ScenePreview,
  SessionDetail,
  SessionStage,
  SessionUnionRow,
  StageScene,
} from "../../types";
import { useSoundEngineOptional } from "../../sound/engine";

export interface Inputs {
  session: SessionDetail;
  sessionId: number;
  campaign: CampaignDetail;
  characters: Character[];
  union: SessionUnionRow[];
}
export type Card = {
  id: string;
  name: string;
  kind: string;
  text: string;
  visit: string;
  done: boolean;
  source?: string;
};
export type Conflict = {
  name: string;
  round: number;
  active: boolean;
  carry: boolean;
  rows: { name: string; score: number; state: string }[];
};
export type Document = {
  clocks: { name: string; value: number; max: number }[];
  cards: Card[];
  stars: string[];
  marks: Record<string, string>;
  recap: string;
  next: string;
  carry: number[];
  reserve: number[];
  local: { id: string; after: number } | null;
  conflict: Conflict[];
};
export type Entry = { kind: string; text: string; visit: string; created_at: number; id: number };
export type State = {
  document: Partial<Document>;
  events: Entry[];
  revision: number;
  paused_at?: number;
  paused_ms?: number;
  suspended?: number;
  ended_at?: number;
  original: { id: number; name: string }[] | null;
};
export type Preview = Omit<ScenePreview, "checks"> & {
  checks: (ScenePreview["checks"][number] & {
    options?: { label: string; consequence: string; target_type: string; target_id: number }[];
  })[];
  clues?: { id: number; text: string; how: string; target_type: string; target_id: number }[];
};
type Trial = { state: State; stage: SessionStage; start: number };
type Note = { id: number; text: string; created_at: string };
export const blank = (): Document => ({
  cards: [],
  clocks: [],
  stars: [],
  marks: {},
  next: "",
  recap: "",
  carry: [],
  reserve: [],
  local: null,
  conflict: [],
});
export const stamp = (date?: string | null) => (date ? Date.parse(date.replace(" ", "T") + "Z") : 0);
export function elapsed(start: number, now: number, s: Partial<State>) {
  return start ? Math.max(0, (s.ended_at || s.paused_at || now) - start - (s.paused_ms || 0)) : 0;
}
export function localCard(name: string, kind: string, text = "", visit = "", source?: string): Card {
  return { id: randomUUID(), kind, name, text, visit, done: false, source };
}
export const sceneRef = (id: number, name: string): StageScene => ({
  id,
  name,
  kind: null,
  arc_id: null,
  arc_name: null,
});
export function useGame(input: Inputs, profile = false) {
  const { session: s, campaign: c, sessionId: id } = input,
    base = "/sessions/" + id,
    path = base + "/pult";
  const cache = useQueryClient(),
    notify = useAfterWrite(),
    sound = useSoundEngineOptional();
  const resource = useResource<State>(path, { pollMs: 12000 });
  const stageData = useResource<SessionStage>(sessionPaths.stage(id), { pollMs: s.live_mode ? 8000 : undefined });
  const notes = useResource<{ notes: Note[] }>(sessionPaths.notes(id));
  const trialKey = "soyman.trial:" + getCachedUser()?.id + ":" + c.id + ":" + id;
  const [trial, trialSet] = useState<Trial | null>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(trialKey) || "null");
    } catch {
      return null;
    }
  });
  const checkpoint = useRef<Trial | null>(null);
  const [point, setPoint] = useState(false);
  useEffect(() => {
    try {
      checkpoint.current = JSON.parse(sessionStorage.getItem(trialKey + ":checkpoint") || "null");
      setPoint(!!checkpoint.current);
    } catch {
      checkpoint.current = null;
    }
  }, [trialKey]);
  const [error, setError] = useState(""),
    [busy, wait] = useState(false),
    lock = useRef(false);
  const [preview, peek] = useState<StageScene | null>(null),
    [correction, correct] = useState(false);
  const [tab, view] = useState("Ведение"),
    [tool, open] = useState(""),
    [focus, inspect] = useState(""),
    [right, side] = useState("В сцене");
  const held = !s.live_mode && s.status !== "planned",
    test = !profile && !!trial && !s.live_mode && !held;
  const state = (test ? trial.state : resource.data) ?? { document: {}, revision: 0, events: [], original: null };
  const doc: Document = { ...blank(), ...state.document };
  const rawStage: SessionStage = (test ? trial.stage : stageData.data) ?? {
    planned: [],
    current: null,
    journal: [],
    exits: [],
    sound: null,
  };
  const order = (doc.marks.order || "").split(",").map(Number);
  const rank = (scene: number) => {
    const index = order.indexOf(scene);
    return index === -1 ? order.length : index;
  };
  const stage = doc.marks.order
    ? { ...rawStage, planned: [...rawStage.planned].sort((a, b) => rank(a.id) - rank(b.id)) }
    : rawStage;
  const running = test || s.live_mode === "live" || !!state.suspended,
    paused = !!state.paused_at;
  const live = running && !paused && !held,
    prep = !held && !running;
  const last = stage.journal.at(-1),
    local = doc.local?.after === (last?.id ?? 0) ? doc.cards.find((x) => x.id === doc.local?.id) : null;
  const actual = local ? sceneRef(0, local.name) : running ? stage.current : null;
  const shown = preview ?? actual;
  const visit = local?.id || String(last?.id ?? "");
  const detail = useResource<Preview>(shown?.id ? sessionPaths.preview(id, shown.id) : null);
  const current = useResource<Preview>(actual?.id ? sessionPaths.preview(id, actual.id) : null);
  const scene = shown?.id ? detail.data : null;
  const start = test ? trial.start : held && !state.ended_at ? 0 : stamp(s.live_started_at);
  const [flash, msg] = useState("");
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => msg(""), 2600);
    return () => clearTimeout(t);
  }, [flash]);
  function store(t: Trial | null) {
    if (t) sessionStorage.setItem(trialKey, JSON.stringify(t));
    else sessionStorage.removeItem(trialKey);
    trialSet(t);
  }
  function reset() {
    peek(null);
    open("");
    view("Ведение");
    side("В сцене");
  }
  function begin() {
    const copy = structuredClone({
      stage: { ...stage, current: null, journal: [] },
      state: { ...state, events: [], document: { ...doc, local: null } },
      start: Date.now(),
    });
    checkpoint.current = copy;
    setPoint(true);
    sessionStorage.setItem(trialKey + ":checkpoint", JSON.stringify(copy));
    store(copy);
    reset();
  }
  function exit() {
    store(null);
    checkpoint.current = null;
    sessionStorage.removeItem(trialKey + ":checkpoint");
    setPoint(false);
    reset();
  }
  function savePoint() {
    checkpoint.current = trial;
    setPoint(true);
    sessionStorage.setItem(trialKey + ":checkpoint", JSON.stringify(trial));
    msg("Точка сохранена");
  }
  function restore() {
    if (checkpoint.current) {
      store(checkpoint.current);
      reset();
      msg("Точка восстановлена");
    }
  }
  function refresh() {
    notify([...launchAffects(id), ...sessionMoneyAffects(id, c.id), { path: sessionPaths.live() }, { path }]);
  }
  async function run(action: () => Promise<void>) {
    if (lock.current) return false;
    lock.current = true;
    wait(true);
    setError("");
    try {
      await action();
      return true;
    } catch (e) {
      setError(errorText(e));
      if (!test) resource.reload();
      return false;
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  async function send(change: (d: Document) => void, kind = "", text = "", v = visit, nextStage?: SessionStage) {
    const next = structuredClone(doc);
    change(next);
    const event = kind ? { kind, text, visit: v } : undefined;
    if (test) {
      const item = { kind, text, visit: v, id: state.events.length + 1, created_at: Date.now() };
      store({
        ...trial,
        stage: nextStage || stage,
        state: { ...state, document: next, events: kind ? [...state.events, item] : state.events },
      });
    } else {
      const updated = await write.put<State>(path, { revision: state.revision, document: next, event, correction: correction || (profile && held) });
      cache.setQueryData(dataKeys.resource(path), updated);
      notify([{ path }]);
    }
  }
  function update(change: (d: Document) => void, kind = "", text = "", v = visit) {
    return run(() => send(change, kind, text, v));
  }
  function log(kind: string, text: string) {
    return update(() => {}, kind, text);
  }
  function clock(action: string) {
    return run(async () => {
      if (test) {
        const now = Date.now(),
          pause = action !== "resume";
        store({
          ...trial,
          state: {
            ...state,
            paused_at: pause ? now : undefined,
            paused_ms: (state.paused_ms || 0) + (pause ? 0 : now - (state.paused_at || now)),
          },
        });
      } else {
        const updated = await write.post<State>(path + "/clock", { action });
        cache.setQueryData(dataKeys.resource(path), updated);
        refresh();
      }
      open("");
    });
  }
  async function launch(row: StageScene) {
    if (!live || !row.id) return false;
    return run(async () => {
      if (test) {
        const entry = {
          id: (last?.id ?? 0) + 1,
          name: row.name,
          scene_id: row.id,
          launched_at: new Date().toISOString().slice(0, 19),
        };
        await send(
          (d) => {
            d.local = null;
          },
          "Сцена",
          row.name,
          String(entry.id),
          { ...stage, current: row, journal: [...stage.journal, entry] },
        );
      } else {
        const result = await write.post<{ soundSetId: number | null; soundSetName: string }>(base + "/launch", {
          scene_id: row.id,
          switchDisplay: false,
        });
        refresh();
        if (result.soundSetId && doc.marks.autoSound)
          sound?.sceneSet(result.soundSetId, row.name, result.soundSetName || "Набор сцены");
      }
      peek(null);
      open("");
      msg("В сцене · " + row.name);
    });
  }
  function improv(card: Card, enter = false) {
    const localScene = enter && live;
    const ref = localScene ? randomUUID() : visit;
    return update(
      (d) => {
        if (!d.cards.some((x) => x.id === card.id)) d.cards.push(card);
        if (localScene) {
          const copy = { ...card, id: ref, kind: "Эпизод", source: card.id };
          d.cards.push(copy);
          d.local = { id: ref, after: last?.id ?? 0 };
        }
      },
      localScene ? "Сцена" : card.kind,
      card.name + (card.text ? " · " + card.text : ""),
      ref,
    ).then((ok) => {
      if (ok) {
        open("");
        if (localScene) {
          peek(null);
          if (!test) refresh();
        }
      }
      return ok;
    });
  }
  const [firstEntry, setFirst] = useState<{id:number|string; revision:number}|null>(null);
  function first(id: number|string) {
    peek(null);
    view("Ведение");
    if (!id) return;
    // Старт часов меняет версию Пульта. Карточку открываем только после чтения этой версии.
    setFirst({id, revision:state.revision});
    void resource.reload();
  }
  const pending = useRef(false);
  const launchFirst = useEffectEvent(async (id:number|string) => {
    if(typeof id==="string"){
      const card=doc.cards.find(x=>x.id===id && x.kind==="Сцена");
      if(card)await improv(card,true);
    }else{
      const row=stage.planned.find(x=>x.id===id);
      if(row)await launch(row);
    }
  });
  useEffect(() => {
    if (!live || !firstEntry || state.revision <= firstEntry.revision || test || pending.current) return;
    setFirst(null);
    pending.current = true;
    void launchFirst(firstEntry.id).finally(() => {
      pending.current = false;
    });
  }, [live, firstEntry, state.revision, test, stage.planned]);
  function plan(row: StageScene, on: boolean) {
    return run(async () => {
      if (test)
        store({
          ...trial,
          stage: {
            ...stage,
            planned: on ? [...stage.planned, { ...row, played: false }] : stage.planned.filter((x) => x.id !== row.id),
          },
        });
      else {
        await write.post(base + "/planned", { scene_ids: [row.id], on });
        refresh();
      }
    });
  }
  function transfer(card: string) {
    if (test) return;
    return run(async () => {
      const updated = await write.post<State>(path + "/draft", { revision: state.revision, card });
      cache.setQueryData(dataKeys.resource(path), updated);
      refresh();
    });
  }
  async function exportTasks(tasks: string[]) {
    if (!test || !resource.data || !tasks.length) return false;
    return run(async () => {
      const real = resource.data!,
        document = { ...blank(), ...real.document };
      document.cards = [...document.cards, ...tasks.map((t) => localCard(t, "Задача"))];
      const updated = await write.put<State>(path, { revision: real.revision, document });
      cache.setQueryData(dataKeys.resource(path), updated);
      exit();
      refresh();
    });
  }
  function note(kind: string, text: string) {
    return run(async () => {
      if (kind === "Задача") await send((d) => d.cards.push(localCard(text, "Задача")), test ? "Задача" : "", text);
      else if (test || !["Заметка", "Цитата"].includes(kind)) {
        if (["Мир", "Сюжет", "Партия"].includes(kind))
          await send((d) => d.cards.push(localCard(text, kind, "", visit)), kind, text);
        else await send(() => {}, kind, text);
      } else {
        await write.post(base + "/notes", { text: kind === "Цитата" ? "«" + text + "»" : text });
        notify([{ path: sessionPaths.notes(id) }]);
      }
      msg(kind === "Задача" ? "Задача добавлена" : "В ленте · " + kind);
    });
  }
  function showCard(name: string) {
    inspect(name);
    side("Карточка");
  }
  return {
    ...input,
    base,
    path,
    doc,
    stage,
    state,
    notes: notes.data?.notes ?? [],
    scene,
    current: current.data,
    actual,
    shown,
    visit,
    local,
    preview,
    peek,
    launch,
    plan,
    improv,
    log,
    note,
    transfer,
    exportTasks,
    update,
    run,
    send,
    clock,
    refresh,
    held,
    prep,
    test,
    live,
    paused,
    running,
    start,
    correction,
    correct,
    tab,
    view,
    tool,
    open,
    focus,
    showCard,
    right,
    side,
    error,
    setError,
    busy,
    flash,
    msg,
    first,
    begin,
    exit,
    savePoint,
    restore,
    canRestore: point,
    ready: !!resource.data && !!stageData.data,
    loadError: resource.error || stageData.error,
    sceneError: detail.error,
  };
}
export type Game = ReturnType<typeof useGame>;
