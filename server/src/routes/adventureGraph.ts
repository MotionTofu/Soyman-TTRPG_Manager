import { Router } from "express";
import { z } from "zod";
import { db } from "../db/db";
import { readLines } from "../services/campaignLines";
import { SESSION_NUMBER_SQL } from "../services/sessionNumber";
import { readPartyLinks } from "./campaignParty";
import { readWorldLinks } from "./campaignWorldBoard";
import type { LinkTarget } from "@soyman/shared";

type Targets = (
  setting: number | null,
  campaign: number | null,
  self: null,
  type: string,
) => Map<string, LinkTarget & { blurb?: string }>;
type Node = {
  key: string;
  name: string;
  text?: string;
  id: number;
  parent?: string;
  date?: string;
  status?: string;
  marked?: number | null;
  own?: boolean;
  legacy?: boolean;
  tray?: boolean;
  library?: boolean;
};
type Edge = {
  id: string;
  a: string;
  b: string;
  kind: string;
  note?: string;
  revision?: number;
  inherited?: boolean;
  overridden?: boolean;
  hidden?: boolean;
};
type Scope = { campaign: number | null; setting: number | null; own: boolean };
const rows = <T>(sql: string, ...args: unknown[]) => db.prepare(sql).all(...args) as T[];
const ids = (sql: string, ...args: unknown[]) =>
  db
    .prepare(sql)
    .pluck()
    .all(...args) as number[];
function resolve(campaign: number | null, setting: number | null, focus?: string): Scope | null {
  if (!campaign && !setting && focus) {
    const [type, n] = focus.split(":");
    if (type === "campaign") campaign = Number(n);
    if (type === "session") campaign = ids("SELECT campaign_id FROM sessions WHERE id=?", n)[0];
    if (type === "scene" || type === "adventure") {
      const row = rows<{ campaign_id: number | null; setting_id: number | null }>(
        "SELECT campaign_id,setting_id FROM " + (type === "scene" ? "story_scenes" : "story_arcs") + " WHERE id=?",
        n,
      )[0];
      if (row) {
        campaign = row.campaign_id;
        setting = row.setting_id;
      }
    }
  }
  if (campaign) {
    const row = rows<{ setting_id: number | null; own_arc_transitions: number }>(
      "SELECT setting_id,own_arc_transitions FROM campaigns WHERE id=? AND role='gm' AND archived_at IS NULL",
      campaign,
    )[0];
    return row ? { campaign, setting: row.setting_id, own: !!row.own_arc_transitions } : null;
  }
  return setting && ids("SELECT id FROM settings WHERE id=?", setting).length
    ? { campaign: null, setting, own: false }
    : null;
}
type Dep = {
  id: number;
  campaign_id: number | null;
  source_id: number | null;
  from_key: string;
  to_key: string;
  kind: string;
  note: string;
  revision: number;
  hidden: number;
};
function dependencies({ campaign, setting }: Scope) {
  const list = rows<Dep>(
    "SELECT * FROM adventure_dependencies WHERE campaign_id=? OR (campaign_id IS NULL AND setting_id=?)",
    campaign,
    setting,
  );
  const replaced = new Set(list.map((r) => r.source_id));
  return list.filter((r) => !replaced.has(r.id));
}
const roles: Record<string, string> = {
  scene_location: "Место",
  scene_plot_characters: "Участник",
  scene_participants: "Участник",
  scene_obstacles: "Препятствие",
  scene_loot: "Добыча",
  scene_items: "Предмет",
  scene_consequences: "Последствие",
  mention: "Упоминает",
};
function graph(scope: Scope, load: Targets) {
  const { campaign: c, setting: s } = scope;
  const nodes = new Map<string, Node>(),
    edges: Edge[] = [],
    aliases: Record<string, string> = {};
  const add = (n: Node) => nodes.set(n.key, n);
  const connect = (a: string, b: string, kind: string, note = "", id = "edge:" + edges.length) => {
    if (a !== b) edges.push({ a, b, kind, note, id });
  };
  const arcKeys = new Map<number, string>(),
    sceneKeys = new Map<number, string>();
  const attached = new Set(ids("SELECT arc_id FROM campaign_adventures WHERE campaign_id=?", c));
  type Arc = {
    id: number;
    root: number;
    parent_id: number | null;
    campaign_id: number | null;
    is_default: number;
    name: string;
    description: string;
  };
  const arcs = rows<Arc>(
    `SELECT id,coalesce(source_arc_id,id) root,parent_id,campaign_id,is_default,name,description
 FROM story_arcs WHERE (setting_id=? AND campaign_id IS NULL OR campaign_id=?) AND archived_at IS NULL
 ORDER BY campaign_id IS NOT NULL,position,id`,
    s,
    c,
  );
  for (const a of arcs) {
    if (c && !a.is_default && !a.campaign_id && !attached.has(a.parent_id ?? a.root) && !attached.has(a.root)) continue;
    const key = (a.parent_id ? "h:" : "a:") + a.root;
    arcKeys.set(a.id, key);
    arcKeys.set(a.root, key);
    aliases["adventure:" + a.id] = key;
    if (!a.is_default)
      add({
        key,
        id: a.id,
        name: a.name,
        text: a.description,
        parent: a.parent_id ? "a:" + a.parent_id : undefined,
        own: !!a.campaign_id,
      });
  }
  const sessions = rows<{ id: number; date: string; title: string; status: string; num: number }>(
    `SELECT s.id,s.date,s.title,s.status,${SESSION_NUMBER_SQL} num FROM sessions s WHERE campaign_id=? AND s.archived_at IS NULL AND s.status NOT IN ('cancelled','rescheduled','waiting') AND s.rescheduled_to_id IS NULL ORDER BY date,start_time,id`,
    c,
  );
  for (const z of sessions)
    add({
      key: "session:" + z.id,
      id: z.id,
      name: "Сессия " + z.num + (z.title ? " · " + z.title : ""),
      date: z.date,
      status: z.status === "held" ? "Сыграна" : "План",
    });
  const meetings = rows<{ sid: number; scene: number; played: number }>(
    `SELECT session_id sid,scene_id scene,1 played FROM session_scenes WHERE session_id IN (SELECT id FROM sessions WHERE campaign_id=?)
 UNION ALL SELECT session_id,scene_id,0 FROM session_planned_scenes WHERE session_id IN (SELECT id FROM sessions WHERE campaign_id=?)`,
    c,
    c,
  );
  const used = new Set(meetings.map((m) => m.scene));
  type Scene = {
    id: number;
    root: number;
    arc_id: number;
    campaign_id: number | null;
    name: string;
    summary: string;
    subject_type: string;
    subject_id: number;
    library_scene_id: number | null;
  };
  const scenes = rows<Scene>(
    `SELECT x.id,coalesce(x.source_scene_id,x.id) root,x.arc_id,x.campaign_id,coalesce(l.name,x.name) name,coalesce(l.summary,x.summary) summary,coalesce(l.subject_type,x.subject_type) subject_type,coalesce(l.subject_id,x.subject_id) subject_id,x.library_scene_id
 FROM story_scenes x LEFT JOIN story_scenes l ON l.id=x.library_scene_id
 WHERE (x.setting_id=? AND x.campaign_id IS NULL OR x.campaign_id=?) AND x.archived_at IS NULL AND x.in_library=0 ORDER BY x.campaign_id IS NOT NULL,x.position,x.id`,
    s,
    c,
  );
  const effective = new Map<string, Scene>();
  for (const x of scenes) {
    if (c && !x.campaign_id && !arcKeys.has(x.arc_id) && !used.has(x.id)) continue;
    const key = "s:" + x.root;
    sceneKeys.set(x.id, key);
    sceneKeys.set(x.root, key);
    aliases["scene:" + x.id] = aliases["scene:" + x.root] = key;
    effective.set(key, x);
    const parent = arcKeys.get(x.arc_id);
    add({
      key,
      id: x.id,
      name: x.name,
      text: x.summary,
      parent: parent && nodes.has(parent) ? parent : undefined,
      own: !!x.campaign_id,
      library: !!x.library_scene_id,
    });
  }
  // У вставки из библиотеки содержимое берётся из заготовки до первой собственной правки.
  const uses = new Map<number, string[]>();
  for (const [key, x] of effective) {
    const source = x.library_scene_id ?? x.id;
    uses.set(source, [...(uses.get(source) ?? []), key]);
    if (x.subject_id) connect(key, x.subject_type + ":" + x.subject_id, "Предмет сцены");
  }
  for (const m of meetings)
    connect("session:" + m.sid, sceneKeys.get(m.scene) ?? "", "" + (m.played ? "Сыграна" : "В плане"));
  const doc = c ? readLines(c) : undefined;
  type Secret = {
    id: number;
    title: string;
    content: string;
    kind: string;
    arc_id: number;
    campaign_id: number;
    done: number;
    marked: number | null;
  };
  for (const t of rows<Secret>(
    `SELECT t.*,st.revealed done,st.revealed_session_id marked FROM story_secrets t LEFT JOIN campaign_secret_state st ON st.secret_id=t.id AND st.campaign_id=?
 WHERE t.campaign_id=? OR (t.campaign_id IS NULL AND t.arc_id IN (SELECT id FROM story_arcs WHERE setting_id=?)) ORDER BY t.position,t.id`,
    c,
    c,
    s,
  )) {
    if (!t.campaign_id && !arcKeys.has(t.arc_id)) continue;
    const parent = arcKeys.get(t.arc_id);
    if (t.kind === "thread") {
      add({
        key: "line:" + t.id,
        id: t.id,
        name: t.title,
        text: t.content,
        status: t.done ? "Завершённая" : "Активная",
        parent,
      });
    } else
      add({
        key: "t:" + t.id,
        id: t.id,
        name: t.title,
        text: t.content,
        parent,
        legacy: t.kind === "clue",
        marked: t.done ? (t.marked ?? -1) : null,
      });
  }
  for (const m of rows<{
    id: number;
    arc_id: number;
    scene_id: number;
    campaign_id: number;
    title: string;
    description: string;
    achieved: number;
    marked_session_id: number | null;
  }>(
    `SELECT m.*,st.achieved,st.marked_session_id FROM story_milestones m LEFT JOIN campaign_milestone_state st ON st.milestone_id=m.id AND st.campaign_id=? WHERE m.campaign_id=? OR (m.campaign_id IS NULL AND m.arc_id IN (SELECT id FROM story_arcs WHERE setting_id=?))`,
    c,
    c,
    s,
  )) {
    if (!m.campaign_id && !arcKeys.has(m.arc_id)) continue;
    add({
      key: "m:" + m.id,
      id: m.id,
      name: m.title,
      text: m.description,
      parent: sceneKeys.get(m.scene_id) ?? arcKeys.get(m.arc_id),
      marked: m.achieved ? (m.marked_session_id ?? -1) : null,
    });
  }
  const clues = rows<{
    id: number;
    root: number;
    scene_id: number;
    arc_id: number;
    text: string;
    how: string;
    target_type: string;
    target_id: number;
    found: number;
    marked_session_id: number | null;
  }>(
    `SELECT q.*,coalesce(q.source_clue_id,q.id) root,st.found,st.marked_session_id FROM story_clues q LEFT JOIN campaign_clue_state st ON st.clue_id=coalesce(q.source_clue_id,q.id) AND st.campaign_id=?
 WHERE q.proposed=0 AND (q.arc_id IN (SELECT id FROM story_arcs WHERE setting_id=?) OR q.scene_id IN (SELECT id FROM story_scenes WHERE campaign_id=? OR in_library=1)) ORDER BY q.position,q.id`,
    c,
    s,
    c,
  );
  for (const q of clues) {
    const sources = uses.get(q.scene_id) ?? [];
    const src = sources[0];
    if (q.scene_id ? !src : !arcKeys.has(q.arc_id)) continue;
    const key = "c:" + q.root;
    add({
      key,
      id: q.id,
      name: q.text || "Без названия",
      text: q.how,
      parent: src ?? arcKeys.get(q.arc_id),
      tray: !q.scene_id,
      library: nodes.get(src)?.library,
      marked: q.found ? (q.marked_session_id ?? -1) : null,
    });
    for (const extra of sources.slice(1)) connect(extra, key, "Источник");
    const target =
      q.target_type === "scene"
        ? sceneKeys.get(q.target_id)
        : q.target_type === "adventure"
          ? arcKeys.get(q.target_id)
          : "t:" + q.target_id;
    if (q.target_id && target) connect(key, target, "Указывает на");
  }
  const states = ["Активная", "Фоновая", "Спящая", "Завершённая", "В архиве"];
  for (const l of doc?.entries ?? []) {
    const key = "line:" + l.id,
      old = nodes.get(key);
    if (l.id > 0 && !old) continue;
    add({
      ...old,
      key,
      id: l.id,
      name: l.title ?? old?.name ?? "Без названия",
      text: l.now ?? old?.text,
      status: states[l.status],
    });
    for (const log of l.log ?? []) if (log.session) connect("session:" + log.session, key, "Ход линии", log.text);
  }
  const targets = load(s, c, null, "");
  for (const n of nodes.values()) {
    if (n.key.startsWith("line:")) {
      const line = doc?.entries.find((l) => l.id === n.id);
      for (const ref of line?.refs ?? (n.parent ? [n.parent] : [])) connect(n.key, ref, "Материал");
    } else if (n.parent) connect(n.parent, n.key, n.key.startsWith("c:") && !n.tray ? "Источник" : "Содержит");
    if (n.marked && n.marked > 0)
      connect(
        "session:" + n.marked,
        n.key,
        n.key.startsWith("c:") ? "Найдена" : n.key.startsWith("m:") ? "Достигнута" : "Раскрыта",
      );
  }
  for (const [a, b, note] of doc?.pairs ?? []) connect("line:" + a, "line:" + b, "Связано", note);
  if (c) {
    for (const [hero, lines] of Object.entries(readPartyLinks(c).motives))
      for (const [line, note] of Object.entries(lines)) connect("character:" + hero, "line:" + line, "Вовлечён", note);
    for (const [key, lines] of Object.entries(readWorldLinks(c).links))
      for (const line of lines) connect(key, "line:" + line, "Вовлечён");
  }
  for (const t of rows<{ id: number; from_scene_id: number; to_scene_id: number; label: string }>(
    "SELECT * FROM story_scene_transitions",
  )) {
    const b = sceneKeys.get(t.to_scene_id);
    if (b)
      for (const a of uses.get(t.from_scene_id) ?? [])
        connect(a, b, "Проход", t.label, nodes.get(a)?.library ? "library:" + a + ":" + t.id : "transition:" + t.id);
  }
  for (const t of rows<{ id: number; from_arc_id: number; to_arc_id: number; label: string }>(
    "SELECT * FROM story_arc_transitions WHERE campaign_id IS ?",
    scope.own ? c : null,
  )) {
    const a = arcKeys.get(t.from_arc_id),
      b = arcKeys.get(t.to_arc_id);
    if (a && b) connect(a, b, "Переход", t.label, "arc:" + t.id);
  }
  const ref = (key: string) => aliases[key] ?? key;
  for (const g of rows<{ id: number; a: string; b: string; section: string }>(
    `SELECT id,from_type||':'||from_id a,to_type||':'||to_id b,section FROM generic_links WHERE from_type IN ('scene','adventure','session','campaign') OR to_type IN ('scene','adventure','session')`,
  )) {
    const a = ref(g.a),
      b = ref(g.b);
    if (g.a.startsWith("scene:") && (g.section?.startsWith("scene_") || g.section === "mention")) {
      const from = Number(g.a.split(":")[1]);
      for (const node of uses.get(from) ?? [])
        connect(node, b, roles[g.section] ?? "Связь", "", "generic:" + g.id + ":" + node);
      continue;
    }
    if (!nodes.has(a) && !nodes.has(b)) continue;
    connect(a, b, roles[g.section] ?? "Связь", g.section && !roles[g.section] ? g.section : "", "generic:" + g.id);
  }
  for (const e of edges)
    for (const key of [e.a, e.b]) {
      const target = targets.get(key);
      if (target && !nodes.has(key) && !key.startsWith("line:"))
        add({ key, id: Number(key.split(":")[1]), name: target.name, text: target.blurb });
    }
  for (const d of dependencies(scope))
    edges.push({
      id: "dep:" + d.id,
      a: d.from_key,
      b: d.to_key,
      kind: d.kind,
      note: d.note,
      revision: d.revision,
      inherited: !!c && !d.campaign_id,
      overridden: !!d.source_id,
      hidden: !!d.hidden,
    });
  return {
    campaign: c,
    setting: s,
    aliases,
    nodes: [...nodes.values()],
    edges: edges.filter((e) => nodes.has(e.a) && nodes.has(e.b)),
    order: doc?.order ?? [],
    lines: doc,
  };
}

const context = z.object({
  campaign: z.coerce.number().int().positive().optional(),
  setting: z.coerce.number().int().positive().optional(),
  focus: z.string().optional(),
});
const edit = z.object({
  action: z.enum(["save", "remove", "restore"]),
  id: z.int().positive().optional(),
  revision: z.int().positive().optional(),
  a: z.string(),
  b: z.string(),
  kind: z.enum(["Требует", "Открывает", "Приводит к", "Исключает"]),
  note: z.string().max(8000),
});
export function adventureGraphRouter(load: Targets) {
  const router = Router();
  router.get("/", (req, res) => {
    const input = context.safeParse(req.query);
    if (!input.success) return res.status(400).json({ error: "Неверная область графа." });
    const scope = resolve(input.data.campaign ?? null, input.data.setting ?? null, input.data.focus);
    if (!scope) return res.status(404).json({ error: "Область графа не найдена." });
    res.json(graph(scope, load));
  });
  router.post("/", (req, res) => {
    const input = context.safeParse(req.query),
      parsed = edit.safeParse(req.body);
    if (!input.success || !parsed.success) return res.status(400).json({ error: "Проверьте параметры связи." });
    const scope = resolve(input.data.campaign ?? null, input.data.setting ?? null);
    if (!scope) return res.status(404).json({ error: "Область графа не найдена." });
    const { campaign: c, setting: s } = scope;
    const { action, id, revision, a, b, kind, note } = parsed.data;
    const result = db
      .transaction(() => {
        const data = graph(scope, load);
        const allowed = (k: string) => /^(line|[ashmct]):/.test(k) && data.nodes.some((n) => n.key === k);
        if (a === b || !allowed(a) || !allowed(b)) return "Выберите два сюжетных объекта этой области.";
        const old = id ? data.edges.find((e) => e.id === "dep:" + id) : undefined;
        if ((id && (!old || old.revision !== revision)) || (!id && action !== "save"))
          return "Связь изменилась. Обновите граф.";
        if (action === "restore" && !old?.overridden) return "Нет изменения кампании.";
        if (
          action === "save" &&
          data.edges.some(
            (e) =>
              !e.hidden &&
              e !== old &&
              kind === e.kind &&
              ((e.a === a && e.b === b) || (kind === "Исключает" && e.b === a && e.a === b)),
          )
        )
          return "Такая связь уже есть.";
        if (action === "restore" || (action === "remove" && old && !old.inherited && !old.overridden)) {
          db.prepare("DELETE FROM adventure_dependencies WHERE id=? AND campaign_id IS ?").run(id, c);
        } else {
          const hidden = action === "remove";
          const args = hidden && old ? [old.a, old.b, old.kind, old.note ?? "", 1] : [a, b, kind, note, 0];
          if (old && !old.inherited) {
            db.prepare(
              "UPDATE adventure_dependencies SET from_key=?,to_key=?,kind=?,note=?,hidden=?,revision=revision+1 WHERE id=? AND campaign_id IS ?",
            ).run(...args, id, c);
          } else
            db.prepare(
              "INSERT INTO adventure_dependencies(setting_id,campaign_id,source_id,from_key,to_key,kind,note,hidden) VALUES (?,?,?,?,?,?,?,?)",
            ).run(c ? null : s, c, old ? id : null, ...args);
        }
        return null;
      })
      .immediate();
    if (result) return res.status(409).json({ error: result });
    res.json({ ok: true });
  });
  return router;
}
