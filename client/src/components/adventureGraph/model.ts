import type { Lines } from "../campaign/lines";
import { bundle, type Node } from "../worldGraph/model";
import { arrange, type Box } from "../worldGraph/layout";
import { DETAIL_ROUTES } from "../../entityTypes";
import { categories } from "../relationModel";

export type RecordNode = {
  key: string;
  id: number;
  name: string;
  text?: string;
  parent?: string;
  status?: string;
  date?: string;
  marked?: number | null;
  own?: boolean;
  legacy?: boolean;
  tray?: boolean;
  library?: boolean;
};
export type Relation = {
  a: string;
  b: string;
  kind: string;
  note?: string;
  id: string;
  revision?: number;
  inherited?: boolean;
  overridden?: boolean;
  hidden?: boolean;
};
export type Data = {
  setting: number | null;
  campaign: number | null;
  nodes: RecordNode[];
  edges: Relation[];
  aliases: Record<string, string>;
  order: number[];
  lines?: Lines;
};
export const views = ["Окружение", "Сюжет", "Прохождение", "Расследование"];
export const dependencies = ["Открывает", "Требует", "Приводит к", "Исключает"];
export const labels: Record<string, string> = {
  ...categories,
  a: "Приключение",
  h: "Глава",
  s: "Сцена",
  line: "Линия",
  m: "Веха",
  t: "Тайна",
  c: "Улика",
  session: "Сессия",
  local: "Объект кампании",
};
export const keyOf = (k: string) => k.split("@")[0];
export const kind = (k: string) => k.split(":")[0];
export const peer = (r: Relation, k: string) => (r.a === k ? r.b : r.a);
export const unique = <T>(a: T[]) => Array.from(new Set(a));
export const toggle = (a: string[], k: string) => (a.includes(k) ? a.filter((t) => t !== k) : [...a, k]);
export const symmetric = (k: string) => ["Исключает", "Связано"].includes(k);
export const road = (k: string) =>
  ["Открывает", "Приводит к", "Переход", "Проход", "Источник", "Указывает на"].includes(k);
export const defaults = {
  depth: 1,
  group: "Всё",
  direction: "Оба направления",
  opened: [] as string[],
  closed: [] as string[],
  detail: 1,
  cross: false,
  loose: false,
  lines: "В работе",
  period: 5,
  start: "",
  end: "",
  track: "",
  plans: true,
  unknown: true,
  knowledge: "Все сведения",
  goal: "",
  audit: false,
  omit: [] as string[],
  mentions: false,
  labels: true,
};
export type Options = typeof defaults;
export function status(n: RecordNode) {
  return (
    n.status ??
    (
      {
        t: n.marked ? "Раскрыта" : "Не раскрыта",
        c: n.marked ? "Найдена" : "Не найдена",
        m: n.marked ? "Достигнута" : "Впереди",
      } as Record<string, string>
    )[kind(n.key)] ??
    ""
  );
}
export function profile(n: RecordNode, d: Data) {
  const t = kind(n.key),
    c = d.campaign,
    q = c ? "?campaign=" + c : "";
  if (t === "s") return "/scenes/" + n.id + q;
  if (t === "a" || t === "h") return "/adventures/" + n.id + q;
  if (t === "session") return "/sessions/" + n.id;
  if (t === "entry") return "/settings/" + d.setting + "?tab=Мир&entry=" + n.id;
  if (t === "local") return "/campaigns/" + c + "?tab=Мир%20кампании&world=" + n.key;
  if (t === "line" && c) return "/campaigns/" + c + "?tab=Сюжет&line=" + n.id;
  if (["c", "t", "m", "line"].includes(t)) {
    const p = d.nodes.find((x) => x.key === n.parent);
    if (p && ["s", "a", "h"].includes(kind(p.key))) return profileParent(p, q);
    return c ? "/campaigns/" + c + "?tab=Сюжет" : "";
  }
  return DETAIL_ROUTES[t]
    ? DETAIL_ROUTES[t] + "/" + n.id + (["being", "location", "community", "artifact"].includes(t) ? q : "")
    : "";
}
const profileParent = (n: RecordNode, q: string) => (kind(n.key) === "s" ? "/scenes/" : "/adventures/") + n.id + q;

export function indexGraph(data: Data) {
  const map = new Map(data.nodes.map((n) => [n.key, n]));
  const links = new Map<string, Relation[]>(),
    children = new Map<string, string[]>();
  const edges = data.edges.filter((e) => !e.hidden);
  for (const e of edges)
    for (const k of [e.a, e.b]) {
      const a = links.get(k) ?? [];
      a.push(e);
      links.set(k, a);
    }
  for (const n of data.nodes)
    if (n.parent) {
      const a = children.get(n.parent) ?? [];
      a.push(n.key);
      children.set(n.parent, a);
    }
  const at = (k: string) => links.get(keyOf(k)) ?? [];
  const parentKeys = (k: string) => {
    const a: string[] = [];
    let p = map.get(k)?.parent;
    while (p && map.has(p) && !a.includes(p)) {
      a.push(p);
      p = map.get(p)?.parent;
    }
    return a;
  };
  const direct = (k: string) =>
    unique(
      at(k)
        .map((e) => peer(e, k))
        .filter((t) => kind(t) === "line"),
    );
  const lines = (k: string) => unique([k, ...parentKeys(k)].flatMap(direct));
  const sessions = data.nodes.filter((n) => kind(n.key) === "session");
  const ordered = data.nodes
    .filter((n) => kind(n.key) === "line")
    .sort((x, y) => (data.order.indexOf(x.id) + 1 || Infinity) - (data.order.indexOf(y.id) + 1 || Infinity));
  const preferred =
    ordered.find((n) => n.status === "Активная") ??
    [...sessions]
      .reverse()
      .filter((n) => n.status === "Сыграна")
      .map((n) => at(n.key).find((e) => e.kind === "Сыграна")?.b)
      .map((k) => (k ? map.get(parentKeys(k).at(-1) ?? k) : undefined))
      .find(Boolean) ??
    map.get(sessions.at(-1)?.key ?? "") ??
    data.nodes[0];
  return { map, at, edges, parentKeys, children, lines, direct, sessions, ordered, preferred, data };
}
export type Index = ReturnType<typeof indexGraph>;
export function paths(g: Index, start: string, end: string, forward: boolean) {
  if (!start || !end || start === end) return [];
  const result: string[][] = [];
  // Ограничиваем число вариантов у промежуточного узла, чтобы не перебирать все перестановки циклов.
  const queue = [[start]],
    seen = new Map<string, number>();
  for (let i = 0; i < queue.length && result.length < 4; i++) {
    const path = queue[i],
      u = path.at(-1)!;
    for (const v of unique(
      g
        .at(u)
        .filter((e) => e.kind !== "Упоминает" && (!forward || (e.a === u && road(e.kind))))
        .map((e) => peer(e, u)),
    )) {
      if (path.includes(v)) continue;
      if (v === end) {
        result.push([...path, v]);
        if (result.length === 4) break;
        continue;
      }
      if ((seen.get(v) ?? 0) >= 4) continue;
      seen.set(v, (seen.get(v) ?? 0) + 1);
      queue.push([...path, v]);
    }
  }
  return result;
}
export function audit(g: Index) {
  const issues: { key: string; text: string }[] = [];
  for (const n of g.data.nodes) {
    const k = n.key,
      at = g.at(k),
      say = (text: string) => issues.push({ key: k, text });
    if (kind(k) === "c") {
      if (!at.some((e) => e.kind === "Источник")) say("Не размещена в сцене");
      if (!at.some((e) => e.kind === "Указывает на")) say("Нет цели");
    }
    if (kind(k) === "t" && !n.legacy) {
      const clues = at.filter((e) => e.kind === "Указывает на");
      if (clues.length < 2) say(clues.length ? "Одна улика" : "Нет улик");
      else if (new Set(clues.map((e) => g.map.get(e.a)?.parent)).size === 1) say("Один источник");
    }
  }
  const stack = new Set<string>(),
    done = new Set<string>();
  function visit(k: string) {
    if (stack.has(k)) {
      issues.push({ key: k, text: "Цикл условий" });
      return;
    }
    if (done.has(k)) return;
    stack.add(k);
    for (const r of g.at(k)) if (r.a === k && r.kind === "Требует") visit(r.b);
    stack.delete(k);
    done.add(k);
  }
  for (const n of g.data.nodes) visit(n.key);
  return issues;
}
type Path = { keys: string[]; forward: boolean };
export function project(g: Index, mode: number, center: string, sel: string, o: Options, path?: Path) {
  const extra = new Map<string, number>(),
    open: string[] = [],
    muted = new Set<string>(),
    visible = new Set<string>(),
    headings: string[] = [],
    bands: string[][] = [];
  let links: Relation[] = [];
  const allow = (k: string) => g.map.has(keyOf(k)) && !o.omit.includes(kind(k));
  const put = (k: string) => {
    if (allow(k)) visible.add(k);
  };
  const valid = g.edges.filter((e) => allow(e.a) && allow(e.b) && (o.mentions || e.kind !== "Упоминает"));
  const band = (ks: string[]) => {
    const row = unique(ks.filter(allow));
    bands.push(row);
    row.forEach(put);
  };
  if (path) {
    path.keys.forEach((k) => visible.add(k));
    links = g.edges.filter((e) =>
      path.keys.some((a, i) => {
        const b = path.keys[i + 1];
        return path.forward
          ? a === e.a && b === e.b && road(e.kind)
          : (a === e.a && b === e.b) || (a === e.b && b === e.a);
      }),
    );
  } else if (mode === 0) {
    const scope = (k: string) =>
      g.at(k).filter((e) => {
        const t = peer(e, k);
        if (!allow(t) || (!o.mentions && e.kind === "Упоминает")) return false;
        if (
          !symmetric(e.kind) &&
          ((o.direction === "Входящие" && e.b !== k) || (o.direction === "Исходящие" && e.a !== k))
        )
          return false;
        switch (o.group) {
          case "По сюжету":
            return /^(line|[ashm]):/.test(t);
          case "Кто и где":
            return !/^(line|session|[ashmct]):/.test(t);
          case "Что дальше":
            return e.a === k && (road(e.kind) || dependencies.includes(e.kind));
          case "Тайны и улики":
            return /^[ct]:/.test(t);
          default:
            return true;
        }
      });
    if (g.map.has(center)) visible.add(center);
    const expanded = new Set<string>();
    const expand = (k: string) => {
      if (expanded.has(k) || !visible.has(k)) return;
      expanded.add(k);
      const peers = unique(scope(k).map((e) => peer(e, k)));
      for (const t of peers.slice(0, o.opened.includes(k) ? undefined : 8)) put(t);
    };
    for (let i = 0; i < o.depth; i++) [...visible].forEach(expand);
    o.opened.forEach(expand);
    for (const k of visible) {
      const count = unique(scope(k).map((e) => peer(e, k))).filter((t) => !visible.has(t)).length;
      if (count) extra.set(k, count);
      if (o.opened.includes(k)) open.push(k);
    }
    const included = new Set([...expanded].flatMap((k) => scope(k)));
    links = valid.filter((e) => included.has(e));
  } else if (mode === 1) {
    const lines = g.ordered
      .filter(
        (n) =>
          o.lines === "Все линии" ||
          (o.lines === "Активные" ? n.status === "Активная" : ["Активная", "Фоновая"].includes(n.status ?? "")),
      )
      .map((n) => n.key);
    band(lines);
    if (o.cross) {
      const shared = g.data.nodes
        .filter((n) => g.direct(n.key).filter((l) => lines.includes(l)).length > 1)
        .map((n) => n.key);
      for (const k of ["a", "s", "other"])
        band(shared.filter((t) => (k === "other" ? !["s", "a"].includes(kind(t)) : kind(t) === k)));
    } else {
      const roots = g.data.nodes.filter((n) => kind(n.key) === "a").map((n) => n.key);
      const loose = g.data.nodes.filter((n) => !g.map.has(n.parent ?? "") && /^[hsmct]:/.test(n.key)).map((n) => n.key);
      const linked = new Set(lines.flatMap((k) => g.at(k).flatMap((e) => [peer(e, k), ...g.parentKeys(peer(e, k))])));
      let next = [...roots, ...loose].filter((k) =>
        o.loose
          ? !linked.has(k)
          : ((!lines.length || !linked.size) && (kind(k) === "a" || !roots.length)) ||
            linked.has(k) ||
            g.parentKeys(sel).includes(k) ||
            sel === k,
      );
      const forced = new Set(g.parentKeys(sel));
      if (!o.loose)
        for (const key of linked)
          if (!g.parentKeys(key).length && !next.includes(key) && kind(key) !== "line") next.push(key);
      const seen = new Set<string>();
      while (next.length) {
        band(next);
        const lower: string[] = [];
        for (const k of next) {
          seen.add(k);
          const kids = (g.children.get(k) ?? []).filter((t) => !seen.has(t) && allow(t) && kind(t) !== "line");
          if (!kids.length) continue;
          if (
            !o.closed.includes(k) &&
            (o.opened.includes(k) ||
              forced.has(k) ||
              kids.some((t) => (o.detail >= 2 && kind(k) !== "s") || (o.detail >= 1 && kind(t) === "h")))
          ) {
            const shown =
              o.opened.includes(k) || o.detail >= 2
                ? kids
                : kids.filter((t) => forced.has(t) || t === sel || kind(t) === "h");
            if (shown.length === kids.length) open.push(k);
            else extra.set(k, kids.length - shown.length);
            lower.push(...shown);
          } else extra.set(k, kids.length);
        }
        next = unique(lower).filter((k) => !seen.has(k));
      }
    }
    links = valid;
  } else if (mode === 2) {
    const held = g.sessions.filter((n) => n.status === "Сыграна");
    const sessions = (
      o.period < 0
        ? held
        : o.period
          ? held.slice(-o.period)
          : held.filter((n) => (!o.start || n.date! >= o.start) && (!o.end || n.date! <= o.end))
    ).concat(o.plans ? g.sessions.filter((n) => n.status === "План") : []);
    const last = new Map<string, string>();
    for (const z of sessions) {
      const row = [z.key];
      headings.push(z.date + (z.status === "План" ? " · План" : ""));
      const thread = new Set<string>();
      for (const e of g.at(z.key)) {
        const k = peer(e, z.key);
        if (!allow(k) || (!o.mentions && e.kind === "Упоминает")) continue;
        const planned = e.kind === "В плане";
        if (planned && z.status !== "План") continue;
        const id = k + "@" + z.id;
        if (kind(k) !== "line") row.push(id);
        else thread.add(k);
        links.push({ ...e, a: z.key, b: id });
        const assoc = g.lines(k);
        assoc.forEach((l) => thread.add(l));
        if (o.track && !assoc.includes(o.track) && k !== o.track) muted.add(id);
      }
      for (const l of thread) {
        const k = l + "@" + z.id;
        row.push(k);
        if (o.track && o.track !== l) muted.add(k);
        const prev = last.get(l);
        if (prev) links.push({ id: "trace:" + k, a: prev, b: k, kind: "Ход линии" });
        last.set(l, k);
      }
      band(row);
    }
    const past = g.data.nodes.filter((n) => n.marked === -1).map((n) => n.key);
    if (o.unknown && past.length) {
      headings.push("Без сессии");
      band(past);
    }
  } else {
    const clues = g.data.nodes
      .filter(
        (n) =>
          kind(n.key) === "c" &&
          (o.knowledge === "Все сведения" || !!n.marked === (o.knowledge === "Известное партии")) &&
          (!o.goal || g.at(n.key).some((e) => e.kind === "Указывает на" && e.b === o.goal)),
      )
      .map((n) => n.key);
    const src = clues.flatMap((k) =>
      g
        .at(k)
        .filter((e) => e.kind === "Источник")
        .map((e) => e.a),
    );
    const goals = clues
      .flatMap((k) =>
        g
          .at(k)
          .filter((e) => e.kind === "Указывает на")
          .map((e) => e.b),
      )
      .filter((k) => o.knowledge !== "Известное партии" || g.map.get(k)?.marked);
    if (!o.goal)
      goals.push(
        ...g.data.nodes
          .filter(
            (n) =>
              kind(n.key) === "t" &&
              (o.knowledge === "Все сведения" || !!n.marked === (o.knowledge === "Известное партии")),
          )
          .map((n) => n.key),
      );
    band(src);
    band(clues);
    band(goals.filter((t) => !src.includes(t)));
    headings.push("Источники", "Улики", "Цели");
    links = valid.filter((e) => ["Источник", "Указывает на"].includes(e.kind));
  }
  links = links.filter((e) => visible.has(e.a) && visible.has(e.b));
  const nodes: Node[] = [...visible].map((key) => ({ key, type: kind(key), name: g.map.get(keyOf(key))!.name }));
  const edges = bundle(
    links.map((e) => ({
      key: e.id,
      from: e.a,
      to: e.b,
      label: e.kind,
      description: e.note ?? "",
      origin: "campaign",
      visibility: 0,
      version: "",
      mutual: symmetric(e.kind),
      tone: null,
    })),
  );
  const layout: typeof arrange = (keys, edges, view, k, width, height, positions) => {
    if (!bands.length) return arrange(keys, edges, view, k, width, height, positions);
    const horizontal = mode === 1;
    const columns = Math.max(1, ...bands.map((r) => r.length));
    const step = mode === 2 ? 164 : 202;
    const w = Math.max(width, (horizontal ? columns : bands.length) * step),
      h = Math.max(height, (horizontal ? bands.length : columns) * 109 + 54);
    const boxes: Record<string, Box> = {};
    bands.forEach((row, i) =>
      row.forEach((key, j) => {
        const pos = positions[key];
        const x = horizontal ? (w * (j + 0.5)) / row.length : (w * (i + 0.5)) / bands.length;
        const y = horizontal ? (h * (i + 0.5)) / bands.length : 40 + ((h - 40) * (j + 0.5)) / columns;
        boxes[key] = {
          x: pos ? Math.max(step / 2, Math.min(w - step / 2, pos.x * w)) : x,
          y: pos ? Math.max(50, Math.min(h - 50, pos.y * h)) : y,
          w: step - 36,
          h: 68,
        };
      }),
    );
    return { boxes, w, h };
  };
  return { nodes, edges, links, extra, open, headings, muted, layout };
}
