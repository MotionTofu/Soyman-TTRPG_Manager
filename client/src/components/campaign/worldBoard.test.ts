// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { extras, indexWorld, toKey, testRecord, type Board } from "./worldBoard";
import type { EntityRecord } from "../../entityRecords";
import type { SettingEntry } from "../../types";
const board: Board = {
  local: { 1: { name: "Лампа", description: "У вдовы", type: "artifact" } },
  entries: [1],
  states: {},
  pins: [],
  links: {},
  revision: 1,
};
const row: EntityRecord = {
  id: 1,
  campaign_id: 6,
  owner_type: "campaign",
  owner_id: 6,
  owner_name: "Лампа",
  aspect: "world:local:1",
  text: "Горит",
  status: "established",
  certainty: "known",
  known_to: "some",
  known_note: "Энн",
  function: "",
  basis: "",
  session_id: null,
  replaces_id: null,
  replaced_by: null,
  source: "manual",
  source_note_id: null,
  created_at: "",
  updated_at: "",
};
describe("Мир кампании", () => {
  it("разделяет статью, локальный объект и предмет с одним номером", () => {
    const items = extras(board, [
      { id: 1, title: "Лампа", fields: {}, content: "Закон", category: "world_truth" } as SettingEntry,
    ]);
    expect(items.map((o) => o.key)).toEqual(["local:1", "entry:1"]);
    expect(toKey({ ...row, owner_type: "artifact", owner_id: 1, aspect: "note" })).toBe("artifact:1");
    expect(toKey({ ...row, aspect: "world-state:entry:1" })).toBe("entry:1");
    expect(extras(board, [])[1].missing).toBe(true);
  });
  it("сводка показывает только установленное и известное, не теряя остальные записи", () => {
    const data: EntityRecord[] = [
      { ...row, id: 7, status: "discarded" },
      { ...row, id: 6, certainty: "reported" },
      { ...row, id: 5, status: "draft" },
      { ...row, id: 4, status: "assumption" },
      { ...row, id: 3, certainty: "rumor" },
      { ...row, id: 2, certainty: "disputed" },
      row,
    ];
    const result = indexWorld(data);
    expect(result.current(extras(board, [])[0])).toBe(row);
    expect(result.chains).toHaveLength(6);
    expect(testRecord(data[2], "draft")).toBe(true);
    expect(testRecord(data[4], "rumor")).toBe(true);
    expect(testRecord({ ...data[4], status: "draft" }, "rumor")).toBe(false);
  });
  it("не возвращает старое утверждение в сводку после замены предположением", () => {
    const result = indexWorld([
      { ...row, id: 2, status: "assumption", replaces_id: 1 },
      { ...row, replaced_by: 2 },
    ]);
    expect(result.current(extras(board, [])[0])).toBeUndefined();
    expect(result.chains[0].history[0].known_note).toBe("Энн");
  });
});
