import { Children, type ReactNode } from "react";

// В старых формах подтверждение идёт первым, отмена последней.
// Сначала показываем дополнительные команды, затем пару
// «Отмена» и подтверждение. Порядок Tab совпадает с визуальным.
export function LegacyFormActions({ children, className = "row" }: { children: ReactNode; className?: string }) {
  const [confirm, ...rest] = Children.toArray(children);
  const cancel = rest.pop();
  return <div className={className + " profile-actions"}>
    {rest.length > 0 && <div className="wiki-row profile-extra">{rest}</div>}
    {cancel}
    {confirm}
  </div>;
}
