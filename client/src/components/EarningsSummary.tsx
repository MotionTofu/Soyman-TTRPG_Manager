import type { CurrencyTotal } from "@shared/firstMeeting";
export type { CurrencyTotal } from "@shared/firstMeeting";

const amount = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 10 });

export function EarningsSummary({ totals }: { totals?: CurrencyTotal[] }) {
  // У старого сервера нет сведений о единицах измерения.
  if (!totals) return <div className="stat-plate stat-plate-lead">Обновите сервер для сводки по валютам.</div>;
  if (!totals.length) return <div className="stat-plate stat-plate-lead">Поступлений пока нет</div>;
  return (
    <div className="stat-plate stat-plate-lead">
      {totals.map(({ earned, currency }, index) => (
        <span className="stat-plate-value" key={currency ?? index}>
          {amount.format(earned)}{" "}
          <span className="stat-plate-unit">{currency ?? "валюта не указана"}</span>
        </span>
      ))}
      <span className="stat-plate-label">Заработано по валютам</span>
    </div>
  );
}
