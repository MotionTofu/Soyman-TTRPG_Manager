import { describe, expect, it } from "vitest";
import { items, topics, updateRow } from "./development";

describe("Разработка сеттинга", () => {
  it("оставляет другие листы, заметки и дополнительные поля строк при записи решения", () => {
    const first = { _id: "a", question: "Сроки?", firstId: "8", secondId: "9", extra: "Поле из тетради" };
    const next = { _id: "b", question: "Что остаётся?" };
    const answers = { checks: { items: [next,first], other: "Сохранить" }, primer: { text: "Вводная" }, _notes: { notes: ["Текст"] } };
    const updated = updateRow(answers,"checks",{ _id: "a", solution: "До заката" });
    expect(updated).toEqual({ ...answers, checks: { other: "Сохранить", items: [{ ...first, solution: "До заката" },next] } });
    expect(items(answers,"checks")).toEqual([next,first]);
    expect(items(updated,"hooks")).toEqual([]);
  });

  it("различает ответы на один вопрос о разных записях", () => {
    const a = { _id: "one", sourceId: "1", question: topics[0][1], text: "Старый обычай" };
    const b = { ...a, _id: "two", sourceId: "2", text: "Новый обычай" };
    const doc = updateRow(updateRow({},"ideas",a),"ideas",b);
    expect(items(doc,"ideas")).toEqual([b,a]);
    expect(topics).toHaveLength(8);
    expect(topics.every(group => group.length > 2)).toBe(true);
  });
});
