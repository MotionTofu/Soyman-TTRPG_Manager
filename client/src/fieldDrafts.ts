import { localProfile } from "./localProfile";

// Старые записи без владельца нельзя автоматически открыть в другом профиле.
const PREFIX = "rpgManagerFieldDraft:" + localProfile + ":";

export function loadFieldDraft(key: string): string | null {
  try {
    return localProfile ? localStorage.getItem(PREFIX + key) : null;
  } catch {
    return null;
  }
}

export function saveFieldDraft(key: string, text: string): boolean {
  if (!localProfile) return false;
  try {
    localStorage.setItem(PREFIX + key, text);
    return true;
  } catch {
    return false;
  }
}

export function clearFieldDraft(key: string, expected?: string): void {
  if (!localProfile || (expected !== undefined && expected !== loadFieldDraft(key))) return;
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {
    /* ignore */
  }
}
