// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ActionMenu } from "./ActionMenu";
import { Modal } from "./Modal";

afterEach(cleanup);

function Example() {
  const [dialog, setDialog] = useState(false);
  return <>
    <ActionMenu className="library-menu">
      <summary>Ещё</summary>
      <div><button onClick={() => setDialog(true)}>Заметка</button></div>
    </ActionMenu>
    <button>Другая команда</button>
    {dialog && <Modal onClose={() => setDialog(false)}><input /></Modal>}
  </>;
}

async function openMenu() {
  const trigger = screen.getByText("Ещё");
  const item = screen.getByText("Заметка");
  fireEvent.click(trigger);
  await waitFor(() => expect(item.parentElement?.style.maxHeight).not.toBe(""));
  item.focus();
  return { trigger, item, menu: trigger.closest("details")! };
}

it("закрывает список клавишей Escape и возвращает фокус на кнопку", async () => {
  render(<Example />);
  const { menu, item, trigger } = await openMenu();
  fireEvent.keyDown(item, { key: "Escape" });
  expect(menu.open).toBe(false);
  expect(document.activeElement).toBe(trigger);
});

it.each(["pointerdown", "focusin"])("закрывает список по %s снаружи", async action => {
  render(<Example />);
  const { menu } = await openMenu();
  const outside = screen.getByText("Другая команда");
  if (action === "pointerdown") fireEvent.pointerDown(outside);
  else outside.focus();
  expect(menu.open).toBe(false);
});

it("при отмене диалога восстанавливает фокус на видимом триггере", async () => {
  render(<Example />);
  const { menu, item, trigger } = await openMenu();
  fireEvent.click(item);
  expect(menu.open).toBe(false);
  const input = screen.getByRole("textbox");
  expect(document.activeElement).toBe(input);
  fireEvent.keyDown(input, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(trigger);
});
