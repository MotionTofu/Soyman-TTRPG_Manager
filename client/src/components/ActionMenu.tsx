import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

// Сохраняем нативную навигацию summary → команды. Верхний слой браузера
// позволяет выйти из обрезающей панели и не спорить с нижней навигацией.
export function ActionMenu({ className, children }: { className: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    const menu = ref.current;
    const trigger = menu?.querySelector("summary");
    const panel = menu?.querySelector(":scope > div");
    if (!open || !menu?.open || !trigger || !(panel instanceof HTMLElement)) return;

    const position = () => {
      const anchor = trigger.getBoundingClientRect();
      const gap = 8;
      const width = document.documentElement.clientWidth;
      const height = document.documentElement.clientHeight;
      const above = anchor.top - gap;
      const below = height - anchor.bottom - gap;
      const up = below < panel.scrollHeight && above > below;
      panel.style.maxHeight = Math.max(0, up ? above : below) + "px";
      const left = Math.min(anchor.right - panel.offsetWidth, width - gap - panel.offsetWidth);
      panel.style.left = Math.max(gap, left) + "px";
      panel.style.top = (up ? anchor.top - panel.offsetHeight : anchor.bottom) + "px";
    };
    const closeOutside = (event: Event) => {
      if (event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
    };
    panel.popover = "manual";
    panel.showPopover?.();
    position();
    document.addEventListener("pointerdown", closeOutside, true);
    document.addEventListener("focusin", closeOutside);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      panel.hidePopover?.();
      document.removeEventListener("pointerdown", closeOutside, true);
      document.removeEventListener("focusin", closeOutside);
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [open]);

  function dismiss() {
    const menu = ref.current;
    if (!menu?.open) return;
    menu.querySelector("summary")?.focus({ preventScroll: true });
    menu.open = false;
  }

  return <details ref={ref} className={className + " action-menu"}
    onToggle={event => setOpen(event.currentTarget.open)}
    onKeyDown={event => {
      if (event.key !== "Escape" || !event.currentTarget.open) return;
      event.stopPropagation();
      event.preventDefault();
      dismiss();
    }}
    onClickCapture={event => {
      // До открытия модалки её триггером должен стать доступный summary.
      if (event.target instanceof Element && event.currentTarget.contains(event.target) &&
          event.target.closest("button:enabled, a[href]")) dismiss();
    }}>
    {children}
  </details>;
}
