// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { EarningsSummary } from "./EarningsSummary";

afterEach(cleanup);

it("сохраняет дроби и обозначения, не приписывает рубли старым данным", () => {
  const { container, rerender } = render(<EarningsSummary totals={[
    { earned: 100.25, currency: "RUB" }, { earned: 100, currency: "USD" },
    { earned: 0.1 + 0.2, currency: "жетоны" }, { earned: 3, currency: null },
  ]} />);
  expect(Array.from(container.querySelectorAll(".stat-plate-value"), (el) => el.textContent))
    .toEqual(["100,25 RUB", "100 USD", "0,3 жетоны", "3 валюта не указана"]);
  rerender(<EarningsSummary />);
  expect(container.textContent).toContain("Обновите сервер");
  rerender(<EarningsSummary totals={[]} />);
  expect(container.textContent).toContain("Поступлений пока нет");
});
