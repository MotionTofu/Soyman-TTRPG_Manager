// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LoginScreen } from "./LoginScreen";

vi.mock("./ParticleField", () => ({ ParticleField: () => null }));
vi.mock("./SoyMan", () => ({ SoyManResponsive: () => null }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("помощь при утрате доступа различает роли и только читает статус установки", async () => {
  const fetchStatus = vi.fn(async () => Response.json({ needsSetup: false }));
  vi.stubGlobal("fetch", fetchStatus);
  const { container } = render(<LoginScreen />);
  const button = await screen.findByRole("button", { name: /Справка/ });
  expect(container.textContent).not.toMatch(/сброс.*удаление|удали(те)? app\.db/i);
  fireEvent.click(button);
  expect(button.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByText("Игроку.").parentElement?.textContent).toContain("Попросите мастера");
  expect(screen.getByText("Владельцу сервера.").parentElement?.textContent).toContain("скопируйте");
  expect(container.textContent).toContain("Сохраните исходную базу app.db");
  expect(container.textContent).not.toMatch(/сброс.*через удаление|удали(те)? app\.db/i);
  fireEvent.click(button);
  expect(screen.queryByText("Владельцу сервера.")).toBeNull();
  expect(fetchStatus).toHaveBeenCalledTimes(1);
  expect(fetchStatus.mock.calls[0]).toContain("/api/auth/status");
});

it("общий компьютер не запоминает доступ по умолчанию, показ пароля доступен с клавиатуры", async () => {
  localStorage.setItem("loginRemember","1");
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ needsSetup:false })));
  render(<LoginScreen />);
  expect((await screen.findByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  expect(screen.getByRole("button", { name:"Показать" }).tabIndex).toBe(0);
  localStorage.removeItem("loginRemember");
});
