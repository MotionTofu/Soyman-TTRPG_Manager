import { useState } from "react";
import { clearFieldDraft, loadFieldDraft, saveFieldDraft } from "../fieldDrafts";

import { LocalDraft } from "./DraftNotice";

type Fields = Record<string, string>;
type Snapshot = { base: Fields; fields: Fields };

function recover(key: string | undefined, values: Fields): Snapshot | null {
  if (!key) return null;
  try {
    const raw = loadFieldDraft(key);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (Object.keys(values).every(k => typeof data.base[k] === "string" && typeof data.fields[k] === "string")) {
      return data;
    }
  } catch { /* повреждённая копия не заменяет оригинал */ }
  return null;
}

// На сервер уходит вся карточка. При изменении исходника до возврата
// показываем обе версии и не разрешаем затереть новую одним нажатием.
export function useLocalDraft(key: string | undefined, values: Fields) {
  const [restored] = useState(() => recover(key, values));
  const [snapshot, setSnapshot] = useState<Snapshot | null>(restored);
  const [stored, setStored] = useState(true);
  const changed = snapshot && Object.keys(values).filter(k => snapshot.base[k] !== values[k] && snapshot.fields[k] !== values[k]);
  function write(fields: Fields, base = snapshot?.base ?? values) {
    if (!key) return;
    const next = { base, fields };
    setSnapshot(next);
    setStored(saveFieldDraft(key, JSON.stringify(next)));
  }
  function clear() {
    if (key && snapshot) clearFieldDraft(key, JSON.stringify(snapshot));
    setSnapshot(null);
  }
  const conflict = !!changed?.length;
  return { initial: restored?.fields, write, clear, conflict, notice: snapshot && <>
    <LocalDraft stored={stored} restored={snapshot === restored} />
    {conflict && <div role="alert" className="draft-note">
      <strong>Исходный текст изменился. Сейчас на сервере</strong>
      {changed.map(k => <p key={k}>{values[k] || "Пусто"}</p>)}
      <button type="button" onClick={() => write(snapshot.fields, values)}>Оставить мою версию всей карточки</button>
    </div>}
  </> };
}
