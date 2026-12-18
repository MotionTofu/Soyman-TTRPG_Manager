import { expect, it } from "vitest";
import { calendarDay, clockTime, currencyTotal, accountRole, profile, commandKey, backupVersion } from "./firstMeeting";

it("день, время и старые даты без автоматического переноса на март", () => {
  expect(calendarDay("2028-02-29")).toBe(true);
  for (const raw of ["2026-02-29","2026-02-31","2026-13-01","0000-01-01","2026-2-1",null]) expect(calendarDay(raw)).toBe(false);
  expect(clockTime("23:59")).toBe(true);
  expect(clockTime("24:00")).toBe(false);
  expect(clockTime(null)).toBe(true);
});
it("сумма сохраняет неизвестную единицу и не присваивает рубли старой записи", () => {
  expect(currencyTotal(0.25,"талер")).toEqual({ earned: 0.25, currency: "талер" });
  expect(currencyTotal(100," ")).toEqual({ earned: 100, currency: null });
  expect(currencyTotal(100,null)?.currency).toBeNull();
  for (const raw of [Infinity, NaN, "100", null]) expect(currencyTotal(raw,"RUB")).toBeNull();
});
it("технический флаг старой учётки не задаёт игровую роль", () => {
  expect(accountRole("player")).toBe(true);
  expect(accountRole("admin")).toBe(false);
  expect(accountRole("gm")).toBe(true);
});
it("реестр принимает старый default, требует обе привязки", () => {
  const entry = { id: "default", dbDir: "D:/data", vaultRoot: "D:/files" };
  expect(profile(entry)).toBe(true);
  expect(profile({ ...entry, id: "test-2" })).toBe(true);
  expect(profile({ ...entry, vaultRoot: "" })).toBe(false);
});
it("повтор команды отличается от старого вызова без ключа", () => {
  expect(commandKey("session-12345")).toBe(true);
  expect(commandKey("")).toBe(false);
  expect(commandKey(undefined)).toBe(true);
});
it("архив v1, неизвестный формат и старый ZIP без манифеста", () => {
  expect(backupVersion(1)).toBe(true);
  expect(backupVersion(2)).toBe(false);
  expect(backupVersion(undefined)).toBe(true);
});
