// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import type { Campaign, RosterPlayer } from "../../types";
import { Ledger } from "./Ledger";

const api = vi.hoisted(() => ({ post: vi.fn(), refresh: vi.fn() }));
vi.mock("../../data/hooks", () => ({
  useAfterWrite: () => api.refresh,
  errorText: String,
  useResource: (path: string) => ({
    data: path === "/app-settings" ? { base_currency: "EUR" } : {
      entries: [], meetings: [], roster: [3, 5], revision: "start", rows: [],
    },
  }),
  write: { post: api.post },
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function open() {
  const campaign = { id: 8, currency: "RUB", session_rate: 200 } as Campaign;
  const roster = [{ id: 3, name: "Аня" }, { id: 5, name: "Саша" }] as RosterPlayer[];
  return render(<Ledger campaign={campaign} roster={roster} />);
}

it("при потере ответа повторяет исходную команду вместе с ревизией и ключом", async () => {
  api.post.mockRejectedValueOnce(new TypeError("fetch")).mockResolvedValueOnce({});
  const ui = open();
  fireEvent.change(ui.getByLabelText("Плательщик"), { target: { value: "3" } });
  fireEvent.change(ui.getByLabelText("Сумма"), { target: { value: "120.03" } });
  fireEvent.click(ui.getByText("Записать"));
  fireEvent.click(await ui.findByText("Повторить команду"));
  await ui.findByText(/Записано/);
  const [first, second] = api.post.mock.calls;
  expect(first).toEqual(second);
  expect(first[1]).toMatchObject({ player: 3, kind: "receipt", amount: 12003, revision: "start", command_id: expect.any(String) });
});

it("решение об оплате за месяц принимает мастер для отмеченных игроков", async () => {
  api.post.mockResolvedValueOnce({});
  const ui = open();
  fireEvent.change(ui.getByLabelText("Операция"), { target: { value: "month" } });
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(ui.getByLabelText(/Саша/));
  fireEvent.click(ui.getByText("Подтвердить за месяц"));
  await ui.findByText(/Записано/);
  expect(api.post.mock.calls[0][1]).toMatchObject({ players: [5], kind: "month" });
});
