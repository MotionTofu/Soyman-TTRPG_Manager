import { it, expect } from "vitest";
import { indexGraph, project, paths, audit, defaults, profile, type Data } from "./model";

const data: Data = {
  campaign: 7,
  setting: 2,
  aliases: { "scene:42": "s:1" },
  order: [],
  nodes: [
    { key: "a:1", id: 1, name: "А" },
    { key: "h:2", id: 2, name: "Глава", parent: "a:1" },
    { key: "s:1", id: 42, name: "Спуск", parent: "h:2" },
    { key: "line:-1", id: -1, name: "Петля", status: "Активная" },
    { key: "line:-2", id: -2, name: "Шахта", status: "Фоновая" },
    { key: "c:2", id: 2, name: "Письмо", parent: "s:1", marked: 1 },
    { key: "t:3", id: 3, name: "Тайна" },
    { key: "s:4", id: 4, name: "Развязка" },
    { key: "m:1", id: 1, name: "Веха", marked: -1 },
    ...Array.from({ length: 6 }, (_, i) => ({
      key: "session:" + (i + 1),
      id: i + 1,
      name: "Сессия",
      date: "2026-10-0" + (i + 1),
      status: "Сыграна",
    })),
  ],
  edges: [
    ["line:-1", "a:1", "Материал"],
    ["line:-2", "a:1", "Материал"],
    ["a:1", "h:2", "Содержит"],
    ["h:2", "s:1", "Содержит"],
    ["s:1", "c:2", "Источник"],
    ["c:2", "t:3", "Указывает на"],
    ["t:3", "s:4", "Открывает"],
    ["s:4", "m:1", "Требует"],
    ["session:1", "s:1", "Сыграна"],
    ["session:6", "s:1", "Сыграна"],
  ].map(([a, b, kind], id) => ({ a, b, kind, id: String(id) })),
};
const g = indexGraph(data);
const show = (mode: number, o = {}) => project(g, mode, "s:1", "s:1", { ...defaults, ...o }).nodes.map((n) => n.key);
it("один материал на пересечении двух линий, ссылка с контекстом версии", () => {
  expect(show(1, { cross: true })).toEqual(["line:-1", "line:-2", "a:1"]);
  expect(profile(g.map.get("s:1")!, data)).toBe("/scenes/42?campaign=7");
  expect(show(0)).toContain("c:2");
});
it("различает повторные появления сцены и старую отметку без даты", () => {
  expect(show(2)).not.toContain("s:1@1");
  expect(show(2, { period: -1 })).toEqual(expect.arrayContaining(["s:1@1", "s:1@6", "m:1"]));
});
it("находка не раскрывает цель, предупреждения не меняют данные", () => {
  expect(show(3, { knowledge: "Известное партии" })).toContain("c:2");
  expect(show(3, { knowledge: "Известное партии" })).not.toContain("t:3");
  expect(audit(g)).toContainEqual({ key: "t:3", text: "Одна улика" });
  expect(g.map.get("t:3")?.marked).toBeUndefined();
});
it("маршрут не обходит стрелки и не превращает условия в переходы", () => {
  expect(paths(g, "s:1", "s:4", true)[0]).toEqual(["s:1", "c:2", "t:3", "s:4"]);
  expect(paths(g, "s:4", "s:1", true)).toEqual([]);
  expect(paths(g, "s:4", "s:1", false)).toHaveLength(1);
  expect(paths(g, "s:4", "m:1", true)).toEqual([]);
});
