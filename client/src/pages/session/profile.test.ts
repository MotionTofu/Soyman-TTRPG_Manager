// @vitest-environment jsdom
import { it, expect } from "vitest";
import { datesFor, layout, previous, rows } from "./profile";
import type { SessionSummary } from "../../types";
import type { Game } from "../pult/game";
it("Повторы встреч не зависят от часового пояса", () => {
  expect(datesFor("2028-02-22", 7, 3)).toEqual(["2028-02-22", "2028-02-29", "2028-03-07"]);
  expect(datesFor("2028-02-22", 0, 4)).toHaveLength(1);
});
it("Продолжение учитывает выбранную игру и встречи одного дня", () => {
  const list = ["held", "planned", "waiting", "held", "held"].map((status, i) => ({
    id: i + 1,
    status,
    date: "2027-01-03",
  })) as SessionSummary[];
  expect(previous(list[3], list)?.id).toBe(1);
  expect(previous(list[3], list, -1)).toBeUndefined();
  expect(previous(list[3], list, 5)?.id).toBe(5);
});
it("Перестановка сцен в Пульте сохраняет место свободного эпизода и запас", () => {
  const l = layout();
  l.order = ["s1", "a", "s2"];
  const g = {
    doc: { cards: [{ id: "a", kind: "Сцена" }], marks: { planLayout: JSON.stringify(l) }, reserve: [1] },
    stage: { planned: [{ id: 2 }, { id: 1 }, { id: 3 }] },
  } as unknown as Game;
  expect(rows(g).map((x) => x.id)).toEqual(["s2", "a", "s1", "s3"]);
  expect(rows(g)[2].reserve).toBe(true);
});
