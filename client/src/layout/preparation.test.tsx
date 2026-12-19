// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { describeView, visit } from "./workViews";
import { profileScope } from "../localProfile";
import { useLocalDraft } from "../components/LocalDraft";
import { loadFieldDraft, saveFieldDraft } from "../fieldDrafts";
import { loadSideLayout, panelNarrow, saveSideLayout } from "./sideLayout";
import { readStyle, saveStyle } from "./workStyle";

vi.mock("../localProfile", async importOriginal => ({
  ...await importOriginal<typeof import("../localProfile")>(), localProfile: "test:gm:1",
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

it("разделяет владельцев, профили и роли даже при одном адресе", () => {
  const scope = (p: string, role = "gm", id = 1) =>
    profileScope("a." + btoa(JSON.stringify({profile:p.repeat(64),role,id})) + ".b");
  expect(new Set([scope("a"), scope("b"), scope("a","player"), scope("a","gm",2)]).size).toBe(4);
  expect(profileScope("invalid")).toBeNull();
  localStorage.setItem("rpgManagerFieldDraft:1", "старый профиль");
  expect(loadFieldDraft("1")).toBeNull();
});

it("возвращает разделы одного объекта раздельно, сохраняет встречу и исключает показ", () => {
  const first = describeView("/locations/7?tab=Карта")!;
  const second = describeView("/locations/7?tab=Связи")!;
  expect(first.object).toBe(second.object);
  expect(visit([first],second)).toHaveLength(2);
  expect(visit([first,second],first)).toHaveLength(2);
  let tabs = [describeView("/sessions/3/live")!];
  for (let i=1;i<=16;i++) tabs = visit(tabs,describeView("/locations/"+i)!);
  expect(tabs).toHaveLength(12);
  expect(tabs.at(-1)?.path).toBe("/sessions/3/live");
  expect(describeView("/sessions/3/live/show")).toBeNull();
  expect(describeView("//example.org")).toBeNull();
});

it("черновик после возврата не затирает правку с планшета", () => {
  const first = renderHook(() => useLocalDraft("card", {text:"север"}));
  act(() => first.result.current.write({text:"юг"}));
  first.unmount();
  const next = renderHook(() => useLocalDraft("card", {text:"восток"}));
  expect(next.result.current.initial?.text).toBe("юг");
  expect(next.result.current.conflict).toBe(true);
  saveFieldDraft("card", "более поздняя правка из другого окна");
  act(() => next.result.current.clear());
  expect(loadFieldDraft("card")).toContain("поздняя");
});

it("сообщает об отказе браузера при записи", () => {
  vi.spyOn(Storage.prototype,"setItem").mockImplementation(() => { throw Error("quota"); });
  expect(saveFieldDraft("card","текст")).toBe(false);
});

it("разделяет размер текста, плотность и область касания, запоминает образ", () => {
  const style = {...readStyle(), density: 1, text: 2, target: 1, guise: 2};
  expect(saveStyle(style)).toBe(true);
  expect(readStyle()).toEqual(style);
  expect(document.documentElement.dataset.text).toBe("2");
});
it("не переносит сворачивание панелей инструментов в досье", () => {
  const initial = loadSideLayout();
  expect(panelNarrow(initial, true)).toBe(true);
  expect(panelNarrow(initial, false)).toBe(false);
  saveSideLayout({ ...initial, toolNarrow: false, narrow: true });
  expect(panelNarrow(loadSideLayout(), true)).toBe(false);
  expect(panelNarrow(loadSideLayout(), false)).toBe(true);
});

it("даёт названия вкладкам с разными представлениями", () => {
  expect(describeView("/media?tab=catalog")?.label).toBe("Медиатека · Каталог");
  expect(describeView("/mastering?tab=workbooks")?.label).toContain("Тетради");
  expect(describeView("/workbooks/7?sheet=2")?.label).toContain("Лист 2");
});
