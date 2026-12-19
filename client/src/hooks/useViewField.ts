import { useState } from "react";
import { localProfile } from "../localProfile";

// Только фильтры текущего окна. При смене объекта читаем его собственное значение.
export function useViewField<T extends string>(field: string, fallback: T) {
  const key = "soyman:view:" + localProfile + ":" + field;
  function read() {
    try { return (localProfile && sessionStorage.getItem(key) || fallback) as T; }
    catch { return fallback; }
  }
  const [entry, setEntry] = useState(() => ({ key, value: read() }));
  if (entry.key !== key) setEntry({ key, value: read() });
  function change(value: T) {
    setEntry({ key, value });
    if (!localProfile) return;
    try {
      if (value === fallback) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, value);
    } catch { /* фильтр действует до закрытия страницы */ }
  }
  return [entry.value, change] as const;
}
