import type { ReactNode } from "react";
import { Modal } from "../Modal";
import { NavIcon } from "../NavIcons";

export function Tabs({ values, value, change }: { values: string[]; value: string; change: (s: string) => void }) {
  return (
    <div className="cs-tabs">
      {values.map((x) => (
        <button type="button" key={x} aria-pressed={x === value} onClick={() => change(x)}>
          {x}
        </button>
      ))}
    </div>
  );
}
export function Dialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  return (
    <Modal ariaLabel={title} className="cs-dialog" wide onClose={close} closeOnBackdropClick={false}>
      <div className="cs-row">
        <h2>{title}</h2>
        <button className="cs-icon" aria-label="Закрыть" onClick={close}>
          <NavIcon name="close" />
        </button>
      </div>
      {children}
    </Modal>
  );
}
