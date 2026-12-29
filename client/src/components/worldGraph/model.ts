import { linkId, linkKind, linkPeer, type LinkTarget, type LinkRow } from "@shared/relations";
import { DETAIL_ROUTES } from "../../entityTypes";
import { categories } from "../relationModel";

export type Node = LinkTarget & { blurb?: string; spot?: boolean; members?: string[] };
export type World = { campaign: number | null; setting: number | null; nodes: Node[]; rows: LinkRow[]; pins: string[] };
export type Edge = { key: string; from: string; to: string; rows: LinkRow[] };
export const views = ["Окружение", "Обзор", "Путь", "Изменения"] as const;
export type View = (typeof views)[number];
export const presets = ["Основное", "Отношения", "Устройство мира", "Сюжет", "Партия", "В фокусе", "Все связи"];
export const defaults = {
  preset: presets[0],
  omit: [] as string[],
  tone: "",
  status: "",
  mentions: false,
  spots: false,
};
export type Filters = typeof defaults;
export const pair = (a: string, b: string) => (a < b ? a + "|" + b : b + "|" + a);
export const editable = (k: string) => /^(character|being|location|artifact|community):[1-9]\d*$/.test(k);
export function canStart(world: World, k: string) {
  // Вне сеттинга объекты справочника доступны только со стороны героя.
  return editable(k) && (!!world.setting || linkKind(k) === "character");
}
export function source(k: string, world: World) {
  const kind = linkKind(k),
    id = linkId(k);
  if (kind === "local") return "/campaigns/" + world.campaign + "?tab=Мир%20кампании&world=" + k;
  if (kind === "entry") return "/settings/" + world.setting + "?tab=Мир&entry=" + id;
  if (kind === "line") return "/campaigns/" + world.campaign + "?tab=Сюжет&line=" + id;
  const route = DETAIL_ROUTES[kind];
  return route
    ? route + "/" + id + (editable(k) && kind !== "character" ? "?campaign=" + (world.campaign ?? "base") : "")
    : "";
}
export const mention = (r: LinkRow) => r.structure === "mention";
export const change = (r: LinkRow) => (r.ended ? "ended" : r.origin);
export function filterRows(world: World, f: Filters, hidden: Set<string>, diff: boolean, center: string) {
  const muted = new Set(
    world.nodes
      .filter((n) => hidden.has(n.key) || f.omit.includes(n.type) || (n.spot && !f.spots && n.key !== center))
      .map((n) => n.key),
  );
  const pins = new Set(world.pins);
  return world.rows.filter((r) => {
    if (muted.has(r.from) || muted.has(r.to)) return false;
    if (diff && (mention(r) || r.origin === "setting" || r.origin === "personal")) return false;
    if ((f.status && change(r) !== f.status) || (f.tone && f.tone !== r.tone)) return false;
    if (!diff && r.ended && f.preset !== "Все связи" && f.status !== "ended") return false;
    if (mention(r) && !f.mentions) return false;
    switch (f.preset) {
      case "Отношения":
        return !!r.tone;
      case "Устройство мира":
        return !!r.structure && !mention(r);
      case "Сюжет":
        return !!r.event || !!r.line || [r.from, r.to].some((k) => /^(line|campaign_event|setting_event):/.test(k));
      case "Партия":
        return [r.from, r.to].some((k) => k.startsWith("character:"));
      case "В фокусе":
        return pins.has(r.from) || pins.has(r.to);
      default:
        return true;
    }
  });
}
export function bundle(rows: LinkRow[], group?: (k: string) => string) {
  const map = new Map<string, Edge>();
  for (const r of rows) {
    const from = group ? group(r.from) : r.from,
      to = group ? group(r.to) : r.to;
    if (from === to) continue;
    const key = pair(from, to);
    const edge = map.get(key) ?? { key, from, to, rows: [] };
    edge.rows.push(r);
    map.set(key, edge);
  }
  return [...map.values()];
}
export function neighbours(edges: Edge[], key: string) {
  return edges.filter((e) => e.from === key || e.to === key).map((e) => linkPeer(e, key));
}
export function environment(edges: Edge[], center: string, steps: number, open: string[], cross: boolean) {
  const nodes = new Set<string>([center]),
    shown = new Set<string>();
  const expand = (k: string) => {
    if (!nodes.has(k) || shown.has(k)) return;
    shown.add(k);
    neighbours(edges, k).forEach((n) => nodes.add(n));
  };
  for (let i = 0; i < steps; i++) [...nodes].forEach(expand);
  open.forEach(expand);
  const extra = new Map<string, number>();
  nodes.forEach((k) => extra.set(k, neighbours(edges, k).filter((n) => !nodes.has(n)).length));
  return {
    keys: [...nodes],
    extra,
    edges: edges.filter((e) => nodes.has(e.from) && nodes.has(e.to) && (cross || shown.has(e.from) || shown.has(e.to))),
  };
}
export function groups(nodes: Map<string, Node>, rows: LinkRow[]) {
  const owner = new Map<string, string>(),
    grouped = new Map<string, Node>();
  const priority = ["member", "leads", "parent", "base", "habitat", "inside", "place", "works"];
  const assigned = new Set<string>();
  for (const code of priority)
    for (const r of rows) {
      if (r.ended || r.structure !== code || assigned.has(r.from) || owner.has(r.from)) continue;
      if (owner.has(r.to)) continue;
      owner.set(r.from, r.to);
      assigned.add(r.to);
    }
  const group = (k: string) => "group:" + (owner.get(k) ?? (assigned.has(k) ? k : "type:" + nodes.get(k)!.type));
  const active = new Set(rows.flatMap((r) => [r.from, r.to]));
  for (const k of active) {
    const n = nodes.get(k)!,
      key = group(k),
      anchor = nodes.get(key.slice(6));
    if (!grouped.has(key))
      grouped.set(key, {
        key,
        name: anchor?.name ?? categories[n.type] ?? n.type,
        type: anchor?.type ?? n.type,
        members: [],
      });
    grouped.get(key)!.members!.push(k);
  }
  return { nodes: grouped, edges: bundle(rows, group) };
}
// Поиск в ширину, без перебора всех простых путей в большом мире.
// Для альтернатив временно исключаем одно звено уже найденной цепочки.
export function paths(edges: Edge[], from: string, to: string, directed: boolean) {
  if (!from || !to || from === to) return [];
  const adj = new Map<string, Set<string>>();
  function add(a: string, b: string) {
    if (!adj.has(a)) adj.set(a, new Set());
    adj.get(a)!.add(b);
  }
  for (const e of edges)
    for (const r of e.rows) {
      add(r.from, r.to);
      if (r.mutual || !directed) add(r.to, r.from);
    }
  function shortest(block: string) {
    const prev = new Map([[from, ""]]),
      queue = [from];
    for (const a of queue) {
      if (a === to) {
        const p: string[] = [];
        for (let k = a; k; k = prev.get(k)!) p.unshift(k);
        return p;
      }
      for (const b of adj.get(a) ?? []) {
        if (!prev.has(b) && pair(a, b) !== block) {
          queue.push(b);
          prev.set(b, a);
        }
      }
    }
    return [];
  }
  const best = shortest("");
  if (!best.length) return [];
  const found = [best];
  for (let i = 0; i < found.length && found.length < 5; i++) {
    const path = found[i];
    for (let j = 1; j < path.length && found.length < 5; j++) {
      const next = shortest(pair(path[j - 1], path[j]));
      if (next.length && !found.some((p) => p.join() === next.join())) found.push(next);
    }
  }
  return found.sort((a, b) => a.length - b.length);
}
export function loadLocal<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem("soyman:world:v1:" + key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}
export function storeLocal(key: string, value: unknown) {
  try {
    localStorage.setItem("soyman:world:v1:" + key, JSON.stringify(value));
  } catch {
    /* В приватном режиме работаем до закрытия страницы. */
  }
}
