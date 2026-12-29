import { it, expect } from "vitest";
import type { LinkRow } from "@shared/relations";
import { bundle, canStart, defaults, filterRows, groups, paths, environment, source, type World } from "./model";
import { arrange, routeWire } from "./layout";
const node = (key: string) => ({ key, type: key.split(":")[0], name: key });
const [a, b, c, d, e] = ["character:1", "being:1", "community:1", "location:2", "line:-1"];
const row = (from: string, to: string, extra: Partial<LinkRow> = {}): LinkRow => ({
  key: from + to,
  from,
  to,
  origin: "setting",
  label: "Доверие",
  description: "",
  tone: "positive",
  mutual: false,
  visibility: 0,
  version: "a",
  ...extra,
});
const rows = [
  row(a, b),
  row(b, a),
  row(b, c, { structure: "member", tone: null }),
  row(c, d, { structure: "base", tone: null }),
  row(d, e, { structure: "line", origin: "campaign", tone: null }),
  row(a, e, { ended: true, origin: "changed" }),
  row(d, a, { structure: "mention", tone: null }),
];
const world: World = { nodes: [a, b, c, d, e].map(node), campaign: 12, setting: 9, pins: [d], rows };
it("собирает встречные связи, раскрывает одну ветвь и не добавляет завершённые и упоминания", () => {
  const edges = bundle(filterRows(world, defaults, new Set(), false, a));
  expect(edges).toHaveLength(4);
  expect(edges[0].rows).toHaveLength(2);
  expect(environment(edges, a, 1, [], false).keys).toEqual([a, b]);
  expect(environment(edges, a, 1, [b], false).keys).toEqual([a, b, c]);
  expect(environment(edges, a, 2, [], false).keys).toEqual([a, b, c]);
  expect(filterRows(world, defaults, new Set(), true, a)).toEqual([rows[4], rows[5]]);
  expect(filterRows(world, { ...defaults, preset: "В фокусе" }, new Set(), false, a)).toEqual([rows[3], rows[4]]);
});
it("находит несколько путей, учитывает направление и взаимность", () => {
  const edges = bundle([row(a, b), row(c, b), row(a, d), row(d, c, { mutual: true })]);
  expect(paths(edges, a, c, false)).toEqual([
    [a, b, c],
    [a, d, c],
  ]);
  expect(paths(edges, a, c, true)).toEqual([[a, d, c]]);
  expect(paths(edges, c, a, true)).toEqual([]);
});
it("не дублирует узлы и оставляет переходы между группами", () => {
  const g = groups(new Map(world.nodes.map((n) => [n.key, n])), rows.slice(0, 5));
  expect([...g.nodes.values()].flatMap((n) => n.members).sort()).toEqual([a, b, c, d, e].sort());
  expect(g.nodes.get("group:" + c)?.members).toEqual([b, c]);
  expect(g.edges.some((r) => r.rows.length === 2)).toBe(true);
  expect(source("local:4", world)).toContain("world=local:4");
  expect(source(e, world)).toContain("line=-1");
});
it("разводит карточки восьми соседей и строит конечные координаты стрелок", () => {
  for (let count = 1; count <= 8; count++) {
    const others = Array.from({ length: count }, (_, i) => "being:" + i);
    const edges = bundle(others.map((k) => row(a, k)));
    const { boxes, w, h } = arrange([a, ...others], edges, "Окружение", a, 320, 350, {});
    for (const [k, p] of Object.entries(boxes)) {
      for (const [j, q] of Object.entries(boxes))
        if (k !== j)
          expect(
            Math.abs(p.x - q.x) >= (p.w + q.w) / 2 || Math.abs(p.y - q.y) >= (p.h + q.h) / 2,
            k + " " + j + " " + count,
          ).toBe(true);
      if (k !== a) expect(routeWire(boxes, w, h, a, k, 0).path).not.toContain("NaN");
    }
  }
});

it("объединяет всех участников сообщества, даже если у них есть общее место", () => {
  const others = ["being:2", "being:3", b];
  const grouped = groups(
    new Map([...others, c, d].map((k) => [k, node(k)])),
    others.flatMap((k) => [row(k, d, { structure: "habitat" }), row(k, c, { structure: "member" })]),
  );
  expect(grouped.nodes.get("group:" + c)?.members?.sort()).toEqual([...others, c].sort());
  expect(grouped.edges[0].rows).toHaveLength(3);
});
it("вне сеттинга начинает редактирование со стороны героя", () => {
  expect(canStart(world, b)).toBe(true);
  expect(canStart({ ...world, setting: null }, b)).toBe(false);
  expect(canStart({ ...world, setting: null }, a)).toBe(true);
  expect(canStart(world, e)).toBe(false);
});
