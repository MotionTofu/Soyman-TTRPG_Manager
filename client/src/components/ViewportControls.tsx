import type { ReactNode } from "react";

// Меняет только камеру. Координаты, шаг и ограничения остаются у редактора.
export function ViewportControls({ out, into, fit, children, className = "" }: {
  out: () => void;
  into: () => void;
  fit: () => void;
  children?: ReactNode;
  className?: string;
}) {
  return <div role="group" aria-label="Масштаб рабочего поля" className={className + " viewport-controls"}>
    <button type="button" aria-label="Уменьшить" onClick={out}>−</button>
    {children}
    <button type="button" aria-label="Увеличить" onClick={into}>+</button>
    <button type="button" onClick={fit}>Вписать</button>
  </div>;
}
