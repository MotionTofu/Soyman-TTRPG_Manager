/** Локальный календарный день без часового пояса. Неверный старый текст остаётся в БД. */
export function calendarDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const day = new Date(value + "T00:00:00Z");
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

export function clockTime(value: unknown) {
  return value == null || value === "" || (typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value));
}

export interface CurrencyTotal { earned: number; currency: string | null }
export function currencyTotal(earned: unknown, currency: unknown): CurrencyTotal | null {
  if (typeof earned !== "number" || !Number.isFinite(earned)) return null;
  if (currency !== null && typeof currency !== "string") return null;
  return { earned, currency: currency?.trim() || null };
}

export function accountRole(value: unknown): value is "gm" | "player" {
  return value === "gm" || value === "player";
}

export function profile(value: unknown): value is { id: string; dbDir: string; vaultRoot: string } {
  return !!value && typeof value === "object" && ["id","dbDir","vaultRoot"].every(key => {
    const field = (value as Record<string, unknown>)[key];
    return typeof field === "string" && field.trim() && !field.includes("\0");
  });
}

export function commandKey(value: unknown) {
  return value === undefined || (typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value));
}

export function backupVersion(version: unknown) {
  return version === undefined || version === 1;
}
