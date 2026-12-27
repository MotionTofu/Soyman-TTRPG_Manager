import { describe, expect, it } from "vitest";
import type { SessionSummary } from "../../types";
import { update, rows, tags, groupKey, dueLabel, nextMeeting, dueSession } from "./workshop";

describe("Мастерская кампании", () => {
  it("при правке сохраняет прочие листы, заметки на полях, неизвестные поля и ключи строк", () => {
    const data = {
      notes: {
        items: [
          { _id: "a", body: "Мысль", extra: "Ответ из библиотеки" },
          { _id: "b", body: "Другая" },
        ],
        old: "Раньше",
      },
      _notes: { notes: [{ id: "id", body: "На полях" }] },
      tasks: { items: [{ _id: "t", note: "a" }] },
    };
    const next = update(data, "notes", { _id: "a", body: "Уточнение" });
    expect(next).toEqual({
      ...data,
      notes: { ...data.notes, items: [{ ...data.notes.items[0], body: "Уточнение" }, data.notes.items[1]] },
    });
    expect(data.notes.items[0].body).toBe("Мысль");
    expect(rows(update(next, "notes", { _id: "c", body: "Запись" }), "notes").map((r) => r._id)).toEqual([
      "c",
      "a",
      "b",
    ]);
    expect(tags({ _id: "a", tags: " #идея, , идея, встреча " })).toEqual(["идея", "встреча"]);
  });
  const sessions = [
    { id: 1, session_number: 1, date: "2026-01-03", status: "held" },
    { id: 2, session_number: 2, date: "2026-01-10", status: "cancelled" },
    { id: 3, session_number: 2, date: "2026-01-17", status: "planned" },
  ] as SessionSummary[];
  it("номер заранее работает и без даты, после назначения совпадает с сессией, пропуская отменённые", () => {
    const future = { _id: "n", due: "2" };
    const before = sessions.slice(0, 2);
    expect(groupKey(future, before)).toEqual(nextMeeting(before, "2026-01-04").key);
    expect(dueSession(future, before)).toBeUndefined();
    expect(dueSession(future, sessions)?.id).toBe(3);
    expect(groupKey(future, sessions)).toEqual(nextMeeting(sessions, "2026-01-04").key);
    expect(dueLabel(future, sessions, true)).toContain("После сессии №2");
  });
  it("ссылку на конкретную встречу не подменяет совпадением номера", () => {
    const fixed = { _id: "n", session: "3", due: "2" };
    expect(dueSession(fixed, sessions.slice(0, 2))).toBeUndefined();
    expect(dueLabel(fixed, [])).toContain("недоступна");
    expect(groupKey({ _id: "n", due: "На потом" }, sessions)).not.toBe(groupKey({ _id: "m" }, sessions));
  });
});
