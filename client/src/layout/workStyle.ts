import { localProfile } from "../localProfile";

export const choices = {
  text: ["Обычный", "Крупный", "Очень крупный"],
  density: ["Обычная", "Плотная", "Свободная"],
  target: ["По устройству", "Крупные"],
  decor: ["Фирменное", "Сдержанное"],
  motion: ["Как в системе", "Сократить"],
  guise: ["Сыщик", "Маг", "Пират", "Агент", "Менять при запуске"],
};
export type WorkStyle = Record<keyof typeof choices, number>;
const key = "soyman:style:1:" + localProfile;
export function readStyle(): WorkStyle {
  let stored: Record<string, number> | undefined;
  try { stored = JSON.parse(localStorage.getItem(key) ?? "null"); } catch { /* defaults */ }
  return Object.fromEntries(Object.entries(choices).map(([field, options]) => {
    const value = stored?.[field] ?? 0;
    return [field, Number.isInteger(value) && options[value] ? value : 0];
  })) as WorkStyle;
}
export function applyStyle(style: WorkStyle) {
  const root = document.documentElement;
  for (const [field, value] of Object.entries(style)) root.dataset[field] = String(value);
}
export function saveStyle(style: WorkStyle) {
  applyStyle(style);
  try { localStorage.setItem(key, JSON.stringify(style)); return true; } catch { return false; }
}
export function reducedMotion() {
  return document.documentElement.dataset.motion === "1" || !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}
