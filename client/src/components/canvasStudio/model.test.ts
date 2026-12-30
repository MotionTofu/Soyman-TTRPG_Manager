import { expect, it } from "vitest";
import {
  arrange,
  arrangeBoard,
  boardBounds,
  initialSize,
  newCard,
  bindCard,
  runStartId,
  canonical,
  catalog,
  compose,
  empty,
  exits,
  place,
  planDiff,
  template,
  templates,
  wire,
} from "./model";
import type { Data } from "../adventureGraph/model";
it("держит новую раскладку отдельно от исходного приключения и его копии", () => {
  const g: Data = {
    campaign: 7,
    setting: 4,
    aliases: { "scene:45": "s:3", "scene:3": "s:3" },
    order: [],
    nodes: [{ key: "s:3", id: 45, name: "Копия", own: true }],
    edges: [],
  };
  const d = empty(),
    lib = catalog(g);
  place(d, [canonical("scene:45", g), "s:3"], {});
  expect(Object.keys(d.positions)).toEqual(["s:3"]);
  d.plan = ["s:3"];
  const board = compose(d, lib);
  expect(planDiff(d, board, [3])).toHaveLength(0);
  expect(planDiff(d, board, [45])).toHaveLength(0);
  expect(planDiff(d, board, [])[0].ref).toBe(45);
  expect(lib.placed).toEqual({});
});
it("сохраняет точку щелчка рядом с карточками, а при авторасстановке ищет свободное место", () => {
  const d = empty();
  const base = { "s:1": { x: -256, y: 0 } };
  const point = { x: -10.25, y: 18.5 };
  place(d, ["note"], base, { ...point, exact: true });
  place(d, ["text"], base, { x: 0, y: 0, exact: true });
  place(d, ["auto"], base, point);
  expect(d.positions.note).toEqual(point);
  expect(d.positions.text).toEqual({ x: 0, y: 0 });
  expect(d.positions.auto.x).toBeGreaterThan(275);
});
it("оставляет сохранённые позиции и разводит карточки ветвей, в том числе в цикле", () => {
  const edges = [
    wire("s:1", "check:1", "Проверка"),
    wire("s:1", "s:2", "Переход"),
    wire("check:1", "s:2", "Успех"),
    wire("check:1", "s:1", "Провал"),
  ];
  const fixed = { "s:1": { x: 0, y: 0 } },
    p = arrange(["s:1", "s:2", "check:1"], edges, fixed);
  expect(p["s:1"]).toEqual(fixed["s:1"]);
  for (const [id, a] of Object.entries(p))
    for (const [other, b] of Object.entries(p))
      if (id !== other) expect(Math.abs(a.x - b.x) >= 285 || Math.abs(a.y - b.y) >= 208).toBe(true);
});
it("при добавлении учитывает высоту существующего изображения и нового, не двигая соседей", () => {
  const d = empty();
  d.positions.left = { x: 0, y: 0 };
  d.positions.right = { x: 330, y: 470 };
  const bounds = {
    left: { ...d.positions.left, width: 310, height: 410 },
    right: { ...d.positions.right, width: 310, height: 315 },
  };
  const image = { ...newCard("image"), image: "photo", text: "Описание" };
  place(d, [image.id], {}, { x: 0, y: 240 }, bounds, () => initialSize(image, "large"));
  expect(d.positions[image.id]).toEqual({ x: 660, y: 240 });
  expect(d.positions.left).toEqual({ x: 0, y: 0 });
  expect(d.positions.right).toEqual({ x: 330, y: 470 });
});
it("рамка учитывает новый размер вложенной карточки и при раскладке остаётся с ней", () => {
  const d = empty();
  const group = newCard("frame"),
    image = newCard("image"),
    other = newCard("note");
  d.cards.push(group, image, other);
  d.groups[image.id] = group.id;
  d.positions[group.id] = { x: 0, y: 0 };
  d.positions[image.id] = { x: 180, y: 110 };
  d.positions[other.id] = { x: 200, y: 10 };
  const view = compose(d, catalog());
  const bounds = boardBounds(view, d, { [image.id]: { width: 310, height: 410 } }, "large");
  expect(bounds[group.id]).toEqual({ x: 0, y: 0, width: 512, height: 542 });
  const result = arrangeBoard(view, d, bounds);
  expect(result[image.id].x - result[group.id].x).toBe(180);
  expect(result[image.id].y - result[group.id].y).toBe(110);
  expect(result[other.id].x - result[group.id].x).toBeGreaterThan(512);
  expect(d.positions[other.id].x).toBe(200);
});
it("заготовки не содержат ссылок на демонстрационные сущности, каждый выход имеет цель", () => {
  for (const t of Object.keys(templates)) {
    const d = template(t),
      v = compose(d, catalog());
    expect(v.wires).toHaveLength(d.edges.length);
    expect([...v.visible].every((k) => k.startsWith("local:"))).toBe(true);
    expect(d.session).toBeNull();
  }
  const d = template("Подготовка игры");
  d.edges.push(wire(d.cards[1].id, d.cards[0].id));
  expect(exits(compose(d, catalog()), d.cards[1].id).map((e) => e.kind)).toEqual(["Успех", "Провал"]);
});

it("привязка сцены сохраняет заметки, позицию, развилку и старт прогона", () => {
  const d = template("Подготовка игры");
  const [first, check, next] = d.cards;
  const point = d.positions[first.id];
  first.text = "Шорох";
  d.notes[first.id] = "Вход";
  d.plan = [first.id];
  bindCard(d, first.id, "s:45");
  const v = compose(
    d,
    catalog({
      campaign: 1,
      setting: 2,
      aliases: {},
      order: [],
      nodes: [{ key: "s:45", id: 45, name: "Шахта", own: true }],
      edges: [],
    }),
  );
  expect(v.pos["s:45"]).toEqual(point);
  expect(v.visible.has(first.id)).toBe(false);
  expect(d.notes["s:45"]).toBe(first.name + "\nШорох\nВход");
  expect(exits(v, "s:45")[0].b).toBe(check.id);
  expect(exits(v, check.id).map((x) => x.kind)).toEqual(["Успех", "Провал"]);
  expect(d.plan).toEqual(["s:45"]);
  d.plan = [];
  expect(runStartId(v, d, first.id)).toBe("s:45");
  d.plan = [next.id];
  expect(runStartId(v, d)).toBe(next.id);
  expect(runStartId(v, d, "s:45")).toBe("s:45");
});
