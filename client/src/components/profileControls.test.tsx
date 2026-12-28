// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LegacyFormActions } from "./LegacyFormActions";
import { Modal } from "./Modal";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("ставит дополнительные действия перед отменой и подтверждением в любой форме", () => {
  const confirm = vi.fn();
  const close = vi.fn();
  const form = (title: string) => <Modal ariaLabel={title} onClose={close}>
    <LegacyFormActions>
      <button onClick={confirm}>Создать</button>
      <button>Создать и перейти</button>
      <button onClick={close}>Отмена</button>
    </LegacyFormActions>
  </Modal>;
  render(form("Создание"));
  const here = screen.getByRole("dialog");
  const order = (root: HTMLElement) => within(root).getAllByRole("button").map(b => b.textContent).filter(Boolean);
  expect(order(here)).toEqual(["Создать и перейти", "Отмена", "Создать"]);
  fireEvent.click(within(here).getByText("Создать"));
  expect(confirm).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
});

it("даёт открытому списку обработать Escape до закрытия формы", () => {
  const close = vi.fn();
  render(
    <Modal onClose={close}>
      <select aria-label="Шаблон"><option>Статья</option></select>
    </Modal>
  );
  const dialog = screen.getByRole("dialog");
  const select = screen.getByRole("combobox");
  // В jsdom нет открытого системного меню.
  vi.stubGlobal("CSS", { supports: () => true });
  const query = vi.spyOn(dialog, "querySelector").mockReturnValueOnce(select);
  fireEvent.keyDown(select, { key: "Escape" });
  expect(query).toHaveBeenCalledWith("select:open");
  expect(close).not.toHaveBeenCalled();
  query.mockReturnValueOnce(null);
  fireEvent.keyDown(select, { key: "Escape" });
  expect(close).toHaveBeenCalledOnce();
});
