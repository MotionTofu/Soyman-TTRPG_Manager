// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { answersOf, isPartySheet, buckets, filterJournals, involved, type Journal, type Party } from "./party";
import type { Character, RosterPlayer } from "../../types";
import type { WorkbookField } from "@shared/workbooks";

describe("Партия кампании", () => {
  it("различает тёзок и сохраняет в истории героев вне состава", () => {
    const roster = [
      { id: 1, name: "Алексей" },
      { id: 2, name: "Алексей", roster_status: "left" },
    ] as RosterPlayer[];
    const heroes = ["active", "temporary", "reserve", "gone", "dead", "active", "active"].map((status, i) => ({
      id: i,
      player_id: i < 5 ? 1 : i - 3,
      status,
    })) as Character[];
    expect(buckets(heroes, roster).map((g) => g.map((h) => h.id))).toEqual([[0, 1], [2], [3, 4, 5, 6]]);
  });
  it("совмещает фильтры автора, встречи и текста, включая записи без встречи", () => {
    const first: Journal = {
      id: 1,
      campaign_id: 1,
      player_id: 1,
      character_id: 2,
      name: "Маяк",
      description: "",
      kind: "",
      position: 0,
      folder_path: null,
      created_at: "2026-03-03",
    };
    const rows = [
      first,
      { ...first, id: 2, name: "", description: "Старый маяк", session_id: 7 },
      { ...first, id: 3, player_id: 2, character_id: null },
    ];
    expect(filterJournals(rows, "1:2", "0", " маяК ")).toEqual([rows[0]]);
    expect(filterJournals(rows, "1:2", "7", "маяк")).toEqual([rows[1]]);
    expect(filterJournals(rows, "2:0", "", "")).toEqual([rows[2]]);
  });
  it("узнаёт лист партии в разных версиях, не подставляя посторонний третий урок", () => {
    const sheet = (key: string, title = "") => isPartySheet({ key, title, fields: [] });
    expect(sheet("heroes")).toBe(true);
    expect(sheet("party")).toBe(true);
    expect(sheet("lesson-03", "Лист 3. Матрица PC и группы")).toBe(true);
    expect(sheet("lesson-03", "Случайные встречи")).toBe(false);
  });
  it("показывает ответы с подписями исходного листа, не меняя строки", () => {
    const fields = [
      {
        key: "rows",
        label: "Герой",
        columns: [{ key: "text", label: "Желание" }],
        rows: [{ key: "one", label: "Первый" }],
      },
    ] as WorkbookField[];
    const values = { rows: [{ _id: "one", text: "Домой" }, { text: " " }, { text: "В море" }] };
    expect(answersOf(fields, values)).toEqual([
      ["Первый · Желание", "Домой"],
      ["Герой 3 · Желание", "В море"],
    ]);
    expect(values.rows[1].text).toBe(" ");
  });
  it("связь без пояснения отличается от отсутствия связи", () => {
    const data = { motives: { 1: { "-5": "" } } } as unknown as Party;
    expect(involved(data, 1, -5)).toBe(true);
    expect(involved(data, 2, -5)).toBe(false);
  });
});
