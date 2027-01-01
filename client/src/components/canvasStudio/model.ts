import { randomUUID } from "../../utils/uuid";
import type { CanvasBoard } from "../../types";
import { labels, kind, profile, status, type Data, type Relation } from "../adventureGraph/model";
import { source, type World } from "../worldGraph/model";

export type Point = { x: number; y: number };
export type Card = {
  id: string;
  type: string;
  name: string;
  text: string;
  value?: number;
  max?: number;
  image?: string;
  path?: Point[];
  color?: string;
  libraryKey?: string;
  parent?: string;
};
export type Item = Card & {
  url?: string;
  ref?: number;
  status?: string;
  origin?: string;
  fixed?: boolean;
  missing?: boolean;
};
export type Wire = {
  id: string;
  a: string;
  b: string;
  kind: string;
  note: string;
  shape: "default" | "straight" | "step";
  effect?: string;
};
export type Connection = Wire & { origin?: string; relation?: Relation };
export type Sheet = {
  kind: string;
  pinned: boolean;
  cards: Card[];
  edges: Wire[];
  positions: Record<string, Point>;
  hidden: string[];
  folded: string[];
  groups: Record<string, string>;
  sizes: Record<string, "small" | "normal" | "large">;
  plan: string[];
  session: number | null;
  drafts: { session: number | null; text: string; done: boolean }[];
  found: string[];
  notes: Record<string, string>;
};
export type Saved = { revision: number; document: Sheet | null };
export type Meta = {
  scope: string;
  kind: string;
  pinned: number;
  session: number | null;
  count: number;
  titles: string;
  arc_name?: string;
  setting_id?: number;
  updated_at: string;
};
type Named = { id: number; name: string };
export type Index = {
  free: (Named & { scope_id: number; nodes: number; owner_type: string | null; owner_id: number | null })[];
  campaigns: (Named & { setting_id: number | null; role: string })[];
  all_settings: Named[];
  settings: (Named & { adventures: (Named & { chapter_count: number; scene_count: number })[] })[];
};
export type Meeting = {
  id: number;
  title: string;
  number: number;
  date: string;
  status: string;
  live_mode: string | null;
};
export type Materials = {
  sessions: Meeting[];
  materials: { id: string; name: string }[];
  checks: {
    id: number;
    what: string;
    difficulty: string;
    scene: number;
    on_success: string;
    on_failure: string;
    outcome: number | null;
    label: string;
    consequence: string;
    target_type: string;
    target_id: number;
  }[];
};
export type Board = {
  scope: string;
  name: string;
  kind: string;
  campaign: number;
  setting: number;
  url: string;
  query: string;
  info: string;
  arc?: number;
  free?: number;
  player?: boolean;
};
export const names: Record<string, string> = {
  ...labels,
  s: "Сцена",
  line: "Сюжетная линия",
  check: "Проверка",
  choice: "Выбор",
  condition: "Условие",
  outcome: "Исход",
  effect: "Последствие",
  lead: "Зацепка",
  deduction: "Вывод",
  theory: "Версия партии",
  rumor: "Слух",
  party: "Партия",
  npc: "Персонаж",
  note: "Заметка",
  sticker: "Заметка",
  todo: "Задачи",
  text: "Текст",
  frame: "Рамка",
  shape: "Фигура",
  pin: "Метка",
  image: "Изображение",
  map: "Карта",
  resource: "Документ",
  sound_set: "Атмосфера",
  playlist: "Плейлист",
  bundle: "Набор",
  pack: "Комплект",
  clock: "Часы угрозы",
  counter: "Счётчик",
  table: "Таблица",
  timeline: "Шкала времени",
  bookmark: "Закладка",
  route: "Маршрут",
  draw: "Рисунок",
};
export const sections: Record<string, string[]> = {
  Сценарий: ["a", "h", "s", "line", "m", "check", "choice", "condition", "outcome", "effect"],
  Мир: [
    "character",
    "npc",
    "being",
    "party",
    "location",
    "community",
    "artifact",
    "setting_event",
    "campaign_event",
    "entry",
    "local",
  ],
  Расследование: ["t", "c", "lead", "deduction", "theory", "rumor"],
  Материалы: ["image", "map", "resource", "sound_set", "playlist", "bundle", "pack"],
  Инструменты: ["clock", "counter", "table", "timeline", "todo", "bookmark"],
  Оформление: ["note", "text", "frame", "shape", "pin", "draw"],
};
export const section = (k: string) => Object.keys(sections).find((x) => sections[x].includes(k)) || "Другое";
export const uid = () => "local:" + randomUUID();
export const empty = (kind = "Свободная"): Sheet => ({
  kind,
  pinned: false,
  session: null,
  cards: [],
  edges: [],
  positions: {},
  groups: {},
  sizes: {},
  notes: {},
  plan: [],
  drafts: [],
  found: [],
  hidden: [],
  folded: [],
});
export const grid = (i: number, columns = 3) => ({ x: (i % columns) * 330, y: Math.floor(i / columns) * 242 });
export const toggle = (a: string[], k: string) => (a.includes(k) ? a.filter((x) => x !== k) : [...a, k]);
export function newCard(type: string, name = names[type], text = ""): Card {
  return { id: uid(), type, name, text, ...(["clock", "counter"].includes(type) ? { value: 0, max: 6 } : {}) };
}
export function wire(a: string, b: string, kind = "Нить", note = ""): Wire {
  return { a, b, id: uid(), kind, note, shape: "default" };
}
export const templates: Record<string, string[]> = {
  "Подготовка игры": ["s", "check", "s", "todo", "clock", "effect", "note", "map", "resource"],
  Расследование: ["s", "c", "theory", "s", "c", "t", "s", "c", "deduction"],
  "Сюжетная линия": ["line", "a", "a", "m", "h", "effect"],
  "Структура приключения": ["a", "h", "h", "s", "s", "s"],
  "Карта мира": ["character", "location", "community", "being", "map", "artifact", "setting_event", "entry", "note"],
  "Материалы к игре": ["map", "resource", "image", "sound_set", "todo", "pack", "bundle", "table", "timeline"],
};
export function template(name: string) {
  const d = empty(name);
  d.cards = (templates[name] ?? []).map((t, i) => newCard(t, names[t] + " " + (i + 1)));
  const pairs: Record<string, [number, number, string][]> = {
    "Подготовка игры": [
      [0, 1, "Проверка"],
      [1, 2, "Успех"],
      [1, 4, "Провал"],
      [4, 5, "Последствие"],
    ],
    Расследование: [
      [0, 1, "Источник"],
      [3, 4, "Источник"],
      [6, 7, "Источник"],
      [1, 5, "Указывает на"],
      [4, 5, "Указывает на"],
      [7, 8, "Указывает на"],
      [8, 5, "Подтверждает"],
      [4, 2, "Противоречит"],
    ],
    "Структура приключения": [
      [0, 1, "Глава"],
      [0, 2, "Глава"],
      [1, 3, "Сцена"],
      [1, 4, "Сцена"],
      [2, 5, "Сцена"],
      [3, 4, "Переход"],
    ],
    "Сюжетная линия": [
      [0, 1, "Материал"],
      [1, 2, "Открывает"],
      [0, 3, "Веха"],
      [1, 4, "Глава"],
      [2, 5, "Последствие"],
    ],
    "Карта мира": [
      [0, 1, "Связано"],
      [1, 2, "Связано"],
      [1, 4, "Место"],
      [4, 5, "Место"],
      [4, 7, "Статья"],
    ],
    "Материалы к игре": [
      [0, 1, "Нить"],
      [1, 2, "Нить"],
      [4, 5, "Нить"],
    ],
  };
  d.edges = (pairs[name] ?? []).map(([a, b, t]) => wire(d.cards[a].id, d.cards[b].id, t));
  d.cards.forEach((c, i) => (d.positions[c.id] = grid(i)));
  return d;
}
export function boardList(ix: Index): Board[] {
  const out: Board[] = [];
  for (const x of ix.free) {
    const campaign = x.owner_type === "campaign" ? x.owner_id || 0 : 0,
      owner = ix.campaigns.find((c) => c.id === campaign);
    const setting = owner?.setting_id || (x.owner_type === "setting" ? x.owner_id || 0 : 0);
    out.push({
      scope: "free:" + x.scope_id,
      free: x.scope_id,
      kind: "Свободная",
      name: x.name,
      campaign,
      setting,
      url: "?free_id=" + x.scope_id,
      query: "free_id=" + x.scope_id,
      info: owner?.name || ix.all_settings.find((s) => s.id === setting)?.name || "Без привязки",
    });
  }
  for (const x of ix.campaigns)
    out.push({
      scope: "campaign:" + x.id,
      kind: "Кампания",
      name: x.name,
      campaign: x.id,
      setting: x.setting_id || 0,
      url: "?campaign=" + x.id + "&view=map",
      query: "campaign_id=" + x.id,
      info: "Приключения и линии",
    });
  for (const x of ix.all_settings)
    out.push({
      scope: "setting:" + x.id,
      kind: "Мир",
      name: x.name,
      campaign: 0,
      setting: x.id,
      url: "?setting=" + x.id + "&view=map",
      query: "setting_id=" + x.id,
      info: "Схема сеттинга",
    });
  for (const s of ix.settings)
    for (const a of s.adventures)
      out.push({ ...arcBoard(a.id, s.id, 0), name: a.name, info: s.name + " · сцен " + a.scene_count });
  return out;
}
export function availableBoards(ix: Index, list: Board[], meta: Meta[]) {
  const catalogByScope = new Map(list.map((b) => [b.scope, b]));
  for (const m of meta) {
    if (!m.arc_name || !m.setting_id || catalogByScope.has(m.scope)) continue;
    const [, arc, owner] = m.scope.split(":");
    const campaign = ix.campaigns.find((c) => c.id === Number(owner));
    if (owner && !campaign) continue;
    const context = campaign?.name || ix.all_settings.find((s) => s.id === m.setting_id)?.name;
    if (context)
      catalogByScope.set(m.scope, {
        ...arcBoard(Number(arc), m.setting_id, campaign?.id || 0),
        name: m.arc_name,
        info: context,
      });
  }
  return catalogByScope;
}
export function arcBoard(arc: number, setting: number, campaign: number): Board {
  return {
    scope: "arc:" + arc + (campaign ? ":" + campaign : ""),
    kind: "Приключение",
    name: "Приключение",
    arc,
    campaign,
    setting,
    url: "?setting=" + setting + "&arc=" + arc + (campaign ? "&campaign=" + campaign : ""),
    query: "arc_id=" + arc + (campaign ? "&campaign_id=" + campaign : ""),
    info: "",
  };
}
const rename: Record<string, string> = {
  scene: "s",
  adventure: "a",
  chapter: "h",
  secret: "t",
  clue: "c",
  sticker: "note",
};
export function canonical(key: string, g?: Data) {
  const [t, n] = key.split(":");
  return g?.aliases[key] ?? (rename[t] ? rename[t] + ":" + n : key);
}
const edgeLabels: Record<string, string> = {
  transition: "Переход",
  outcome: "Исход",
  cast: "Участник",
  member: "В составе",
  thread: "Нить",
  check: "Проверка",
  story: "Переход",
  clue: "Улика",
  clue_proposed: "Предложение",
};
export function catalog(g?: Data, w?: World, m?: Materials, base?: CanvasBoard) {
  const items = new Map<string, Item>(),
    wires: Connection[] = [],
    placed: Record<string, Point> = {};
  const add = (a: string, b: string, k: string, note = "", origin = "Сценарий", relation?: Relation) => {
    if (a !== b) wires.push({ a, b, kind: k, id: "ref:" + wires.length, note, shape: "default", origin, relation });
  };
  for (const n of w?.nodes ?? [])
    items.set(n.key, {
      id: n.key,
      type: kind(n.key),
      name: n.name,
      text: n.blurb ?? "",
      url: source(n.key, w!),
      ref: Number(n.key.split(":")[1]),
      origin: n.local ? "Кампания" : "Мир",
    });
  for (const r of w?.rows ?? [])
    if (!r.ended && r.structure !== "mention") add(r.from, r.to, r.label || "Связано", r.description, "Мир");
  if (g) {
    for (const n of g.nodes)
      if (kind(n.key) !== "session") {
        const existing = items.get(n.key);
        items.set(n.key, {
          ...existing,
          id: n.key,
          type: kind(n.key),
          name: n.name,
          text: n.text || existing?.text || "",
          ref: n.id,
          url: profile(n, g) || existing?.url,
          parent: n.parent,
          status: status(n),
          origin: n.own ? "Кампания" : (existing?.origin ?? "Сценарий"),
        });
      }
    for (const r of g.edges) if (!r.hidden) add(r.a, r.b, r.kind, r.note, "Сценарий", r);
  }
  for (const x of m?.materials ?? []) {
    const t = kind(x.id),
      ref = Number(x.id.split(":")[1]);
    items.set(x.id, {
      id: x.id,
      type: t,
      name: x.name,
      text: "",
      ref,
      origin: "Библиотека",
      url:
        t === "map"
          ? "/maps/" + ref
          : t === "resource"
            ? "/mastering?tab=misc&resource=" + ref
            : t === "playlist" || t === "sound_set"
              ? "/sound-console"
              : "",
    });
  }
  for (const k of m?.checks ?? []) {
    const parent = canonical("scene:" + k.scene, g),
      id = "check:" + k.id;
    if (!items.has(parent)) continue;
    if (!items.has(id)) {
      items.set(id, {
        id,
        type: "check",
        name: k.what || "Проверка",
        text: [k.difficulty, k.on_success, k.on_failure].filter(Boolean).join(" · "),
        parent,
        origin: "Сценарий",
        url: items.get(parent)?.url,
      });
      add(parent, id, "Проверка");
    }
    if (k.outcome) {
      const o = "outcome:" + k.outcome;
      items.set(o, {
        id: o,
        type: "outcome",
        name: k.label || "Исход",
        text: k.consequence,
        parent: id,
        origin: "Сценарий",
        url: items.get(parent)?.url,
      });
      add(id, o, k.label || "Исход", k.consequence);
      if (k.target_id) add(o, canonical(k.target_type + ":" + k.target_id, g), "Переход");
    }
  }
  for (const n of base?.nodes ?? []) {
    const id = canonical(n.key, g),
      type = kind(id);
    const raw = n as unknown as Record<string, Record<string, string>>;
    const x = raw[n.node_type] ?? raw.entity ?? raw.event ?? {};
    const old = items.get(id);
    items.set(id, {
      ...old,
      id,
      type,
      name: old?.name || x.name || x.title || x.what || names[type] || type,
      text: old?.text || x.summary || x.text || x.description || x.note || "",
      image: x.file_url,
      origin: old?.origin || "Доска",
      fixed: true,
      ref: old?.ref || n.node_id,
    });
    placed[id] = { x: n.x, y: n.y };
  }
  for (const e of base?.edges ?? []) {
    const a = canonical(e.source, g),
      b = canonical(e.target, g);
    if (
      !wires.some(
        (r) =>
          r.a === a &&
          r.b === b &&
          (r.kind === edgeLabels[e.kind] || (e.kind === "transition" && r.kind === "Проход") || e.kind === "cast"),
      )
    )
      add(
        a,
        b,
        e.kind === "outcome" ? e.label.split(" — ").at(-1) || "Исход" : edgeLabels[e.kind] || e.kind,
        e.kind === "outcome" ? "" : e.label,
        "Доска",
      );
  }
  for (const t of base?.threads ?? []) add("pin:" + t.from_pin_id, "pin:" + t.to_pin_id, "Нить", t.label, "Доска");
  if (base?.campaign_map) {
    for (const n of g?.nodes ?? [])
      if (kind(n.key) === "line" && n.status !== "Завершённая") placed[n.key] = { x: 0, y: 0 };
  }
  const fixed: Record<string, Point> = {};
  for (const n of base?.nodes ?? [])
    if (n.placed || base?.free) {
      const k = canonical(n.key, g);
      fixed[k] = placed[k];
    }
  return { items, wires, placed: arrange(Object.keys(placed), wires, fixed) };
}
export type Catalog = ReturnType<typeof catalog>;
export function compose(d: Sheet, lib: Catalog) {
  const cards = new Map(lib.items),
    pos = { ...lib.placed, ...d.positions };
  for (const x of d.cards) cards.set(x.id, x.libraryKey ? {...x,url:"/mastering?entry="+encodeURIComponent(x.libraryKey)} : x);
  const visible = new Set(Object.keys(pos).filter((id) => !d.hidden.includes(id) && !d.folded.includes(d.groups[id])));
  for (const id of Object.keys(pos))
    if (!cards.has(id)) cards.set(id, { id, type: kind(id), name: "Источник недоступен", text: id, missing: true });
  const wires: Connection[] = [...d.edges, ...lib.wires].filter((e) => visible.has(e.a) && visible.has(e.b));
  return { cards, pos, visible, wires };
}
export type SceneMap = ReturnType<typeof compose>;
export function bindCard(d: Sheet, id: string, ref: string) {
  const c = d.cards.find((x) => x.id === id);
  if (!c || !d.positions[id] || id === ref) return;
  d.cards = d.cards.filter((x) => x.id !== id);
  d.positions[ref] = d.positions[id];
  delete d.positions[id];
  d.notes[ref] = [d.notes[ref], c.name, c.text, d.notes[id]].filter(Boolean).join("\n");
  delete d.notes[id];
  if (d.sizes[id]) {
    d.sizes[ref] = d.sizes[id];
    delete d.sizes[id];
  }
  if (d.groups[id]) {
    d.groups[ref] = d.groups[id];
    delete d.groups[id];
  }
  for (const e of d.edges) {
    if (e.a === id) e.a = ref;
    if (e.b === id) e.b = ref;
  }
  d.hidden = d.hidden.filter((k) => k !== ref);
  for (const list of ["plan", "found"] as const)
    d[list] = Array.from(new Set(d[list].map((k) => (k === id ? ref : k))));
}
export function audit(board: SceneMap) {
  const issues: { id: string; message: string }[] = [];
  for (const id of board.visible) {
    const c = board.cards.get(id)!,
      out = board.wires.filter((e) => e.a === id),
      all = board.wires.filter((e) => e.a === id || e.b === id);
    if (c.missing) issues.push({ id, message: "Ссылка недоступна" });
    else if (["check", "choice"].includes(c.type) && out.length < 2)
      issues.push({ id, message: "Нужна ещё одна ветвь" });
    else if (c.type === "c" && !out.length) issues.push({ id, message: "Куда указывает улика?" });
    else if (c.type === "t" && !all.some((e) => board.cards.get(e.a)?.type === "c"))
      issues.push({ id, message: "Нет прямой улики" });
    else if (c.type === "s" && !all.length) issues.push({ id, message: "Сцена без связей" });
  }
  return issues;
}
export type Size = { width: number; height: number };
export type Box = Point & Size;
export type Bounds = Record<string, Box>;
const defaultSize = { width: 230, height: 150 };
const frameMin = { width: 340, height: 240 };
export const frameInset = { x: 22, y: 78 };

// До первого замера оставляем место под содержимое, включая максимальную высоту изображения.
export function initialSize(c: Item | undefined, size: string): Size {
  if (!c) return defaultSize;
  if (c.path) return { width: Math.max(4, ...c.path.map((p) => p.x)), height: Math.max(4, ...c.path.map((p) => p.y)) };
  if (c.type === "frame") return frameMin;
  const width = size === "large" ? 310 : size === "small" ? 180 : 230;
  const title = 28 * Math.ceil(c.name.length / Math.floor((width - 32) / 16));
  const content =
    size === "small"
      ? 0
      : (c.image ? 244 : 0) + (c.text ? (size === "large" ? 210 : 76) : 0) + (c.value != null ? 24 : 0);
  return { width, height: Math.max(150, 100 + title + content) };
}

// Измерения хранятся только в редакторе. Координаты на доске не зависят от масштаба камеры.
export function boardBounds(view: SceneMap, d: Sheet, measured: Record<string, Size>, depth: string): Bounds {
  const bounds: Bounds = {};
  const children = new Map<string, string[]>();
  for (const id of view.visible) {
    const parent = d.groups[id];
    if (parent) {
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent)!.push(id);
    }
  }
  function box(id: string): Box {
    if (bounds[id]) return bounds[id];
    const c = view.cards.get(id);
    const frame = c?.type === "frame" && !d.folded.includes(id);
    const size = frame ? frameMin : (measured[id] ?? initialSize(c, d.sizes[id] || depth));
    const rect = { ...view.pos[id], ...size };
    bounds[id] = rect;
    if (frame) {
      let right = rect.x + frameMin.width,
        bottom = rect.y + frameMin.height;
      for (const child of children.get(id) ?? []) {
        const b = box(child);
        rect.x = Math.min(rect.x, b.x - frameInset.x);
        rect.y = Math.min(rect.y, b.y - frameInset.y);
        right = Math.max(right, b.x + b.width + frameInset.x);
        bottom = Math.max(bottom, b.y + b.height + frameInset.x);
      }
      rect.width = right - rect.x;
      rect.height = bottom - rect.y;
    }
    return rect;
  }
  for (const id of view.visible) box(id);
  return bounds;
}

function intersects(a: Box, b: Box) {
  const gap = 20;
  return (
    a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap
  );
}

export function place(
  d: Sheet,
  ids: string[],
  base: Record<string, Point>,
  at?: Point & { exact?: boolean },
  bounds: Bounds = {},
  sizeFor?: (id: string) => Size,
) {
  const used = Object.entries({ ...base, ...d.positions }).map(([id, p]) => bounds[id] ?? { ...p, ...defaultSize });
  let index = 0;
  for (const id of ids) {
    d.hidden = d.hidden.filter((x) => x !== id);
    if (d.positions[id] || base[id]) continue;
    if (at?.exact) {
      d.positions[id] = { x: at.x, y: at.y };
      continue;
    }
    const candidate = { x: 0, y: 0, ...(sizeFor?.(id) ?? defaultSize) };
    do {
      const offset = grid(index++);
      candidate.x = (at?.x ?? 0) + offset.x;
      candidate.y = (at?.y ?? 0) + offset.y;
    } while (used.some((b) => intersects(candidate, b)));
    d.positions[id] = { x: candidate.x, y: candidate.y };
    used.push(candidate);
  }
}
const valid = new Set([
  "s",
  "choice",
  "check",
  "condition",
  "outcome",
  "effect",
  "route",
  "clock",
  "counter",
  "c",
  "lead",
  "t",
]);

function isRoute(board: SceneMap, e: Connection) {
  return (
    valid.has(board.cards.get(e.b)?.type ?? "") &&
    !["Нить", "Связано", "Исключает", "Материал", "Противоречит"].includes(e.kind)
  );
}
export function exits(board: SceneMap, id: string) {
  return board.wires.filter((e) => e.a === id && isRoute(board, e));
}

// Привязка наброска к сцене меняет ключ карточки и порядок ключей в positions.
export function runStartId(board: SceneMap, d: Sheet, selected?: string) {
  if (selected && board.visible.has(selected)) return selected;
  const planned = d.plan.find((k) => board.visible.has(k));
  if (planned) return planned;
  const from = new Set<string>(),
    to = new Set<string>();
  for (const e of board.wires)
    if (isRoute(board, e)) {
      from.add(e.a);
      to.add(e.b);
    }
  const scenes = [...board.visible]
    .filter((k) => board.cards.get(k)?.type === "s")
    .sort((a, b) => board.pos[a].x - board.pos[b].x || board.pos[a].y - board.pos[b].y);
  return (
    scenes.find((k) => from.has(k) && !to.has(k)) ||
    scenes.find((k) => from.has(k)) ||
    scenes[0] ||
    [...board.visible][0] ||
    ""
  );
}
export function planDiff(d: Sheet, board: SceneMap, existing: number[]) {
  const ids = new Set(existing);
  return d.plan
    .map((key) => board.cards.get(key))
    .filter(
      (x): x is Item => !!x && x.type === "s" && !!x.ref && !ids.has(x.ref) && !ids.has(Number(x.id.split(":")[1])),
    );
}

// Только вычисляемые координаты. Уже расставленные карточки имеют приоритет.
// Связанные уровни идут слева направо, циклы не растягивают схему.
export function arrange(ids: string[], edges: Connection[], fixed: Record<string, Point> = {}, bounds: Bounds = {}) {
  const positions = { ...fixed };
  const next = new Map(ids.map((k) => [k, [] as string[]])),
    incoming = new Set<string>();
  for (const e of edges)
    if (next.has(e.a) && next.has(e.b) && !["Нить", "Связано"].includes(e.kind)) {
      next.get(e.a)!.push(e.b);
      incoming.add(e.b);
    }
  const depth = new Map<string, number>(),
    queue = ids.filter((k) => !incoming.has(k) && next.get(k)?.length);
  for (const id of queue) depth.set(id, 0);
  for (let i = 0; i < queue.length; i++) {
    const a = queue[i];
    for (const k of next.get(a)!)
      if (!depth.has(k)) {
        depth.set(k, (depth.get(a) ?? 0) + 1);
        queue.push(k);
      }
  }
  const cols = Math.max(3, Math.ceil(Math.sqrt(ids.length)));
  let free = 0;
  const levels = new Map<number, string[]>();
  for (const k of ids)
    if (!positions[k]) {
      const x = depth.get(k) ?? free++ % cols;
      const level = levels.get(x) ?? [];
      level.push(k);
      levels.set(x, level);
    }
  const used = Object.entries(positions).map(([k, p]) => ({
    ...p,
    width: bounds[k]?.width ?? 265,
    height: bounds[k]?.height ?? 188,
  }));
  let left = 0;
  for (const [x, level] of [...levels].sort(([a], [b]) => a - b)) {
    left = Math.max(left, x * 394);
    let y = -(level.length - 1) * 126;
    let step = 394;
    for (const id of level) {
      const width = bounds[id]?.width ?? 265,
        height = bounds[id]?.height ?? 188;
      while (used.some((b) => intersects({ x: left, y, width, height }, b))) y += 252;
      positions[id] = { x: left, y };
      used.push({ x: left, y, width, height });
      step = Math.max(step, width + 60);
      y += Math.max(252, height + 40);
    }
    left += step;
  }
  return positions;
}

// Раскладываем рамку вместе с содержимым, не разрывая группу.
export function arrangeBoard(view: SceneMap, d: Sheet, bounds: Bounds) {
  function root(id: string) {
    const seen = new Set<string>();
    while (bounds[d.groups[id]] && !seen.has(id)) {
      seen.add(id);
      id = d.groups[id];
    }
    return id;
  }
  const ids = [...view.visible].filter((k) => root(k) === k);
  const links = view.wires.map((e) => ({ ...e, a: root(e.a), b: root(e.b) })).filter((e) => e.a !== e.b);
  const layout = arrange(ids, links, {}, bounds);
  const result: Record<string, Point> = {};
  for (const [id, p] of Object.entries(view.pos)) {
    const group = root(id);
    if (!layout[group]) continue;
    result[id] = { x: p.x + layout[group].x - bounds[group].x, y: p.y + layout[group].y - bounds[group].y };
  }
  return result;
}
