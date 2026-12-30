import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { write, useAfterWrite } from "../../data/hooks";
import { dataKeys } from "../../data/entities";
import { empty, type Saved, type Sheet } from "./model";

export type Edit = (action: (d: Sheet) => void, record?: boolean) => void;
// Очередь всегда отправляет последнюю полную версию дополнений, не доску-источник.
// Если окно отстало, оставляем его копию доступной для экспорта или дублирования.
export function useSheet(path: string, initial: Saved, kind: string) {
  const client = useQueryClient(),
    notify = useAfterWrite();
  const [doc, setDoc] = useState(() => initial.document ?? empty(kind)),
    [error, fail] = useState(""),
    [busy, setBusy] = useState(false);
  const state = useRef({
    doc,
    revision: initial.revision,
    pending: false,
    sending: false,
    past: [] as Sheet[],
    future: [] as Sheet[],
  });
  const s = state.current;
  async function flush() {
    if (s.sending || !s.pending) return;
    s.sending = true;
    setBusy(true);
    fail("");
    try {
      while (s.pending) {
        const next = s.doc;
        const result = await write.put<{ revision: number }>(path, { revision: s.revision, document: next });
        s.revision = result.revision;
        s.pending = s.doc !== next;
        client.setQueryData(dataKeys.resource(path), { revision: s.revision, document: next });
      }
      notify([{ path: "/canvas/studio/index" }]);
    } catch (e) {
      fail(String(e));
    } finally {
      s.sending = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!s.pending && initial.revision > s.revision && initial.document) {
      s.revision = initial.revision;
      s.doc = initial.document;
      s.past = [];
      s.future = [];
      setDoc(s.doc);
    }
  }, [initial, s]);
  useEffect(() => {
    const guard = (e: BeforeUnloadEvent) => {
      if (s.pending) e.preventDefault();
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [s]);
  function put(d: Sheet) {
    s.doc = d;
    s.pending = true;
    setDoc(d);
    void flush();
  }
  const edit: Edit = (action, record = true) => {
    const next = structuredClone(s.doc);
    action(next);
    if (record) s.past = [...s.past.slice(-39), s.doc];
    else s.past = [];
    s.future = [];
    put(next);
  };
  function history(back: boolean) {
    const item = (back ? s.past : s.future).pop();
    if (!item) return;
    (back ? s.future : s.past).push(s.doc);
    put(item);
  }
  return { doc, busy, error, flush, edit, history, undo: s.past.length > 0, redo: s.future.length > 0 };
}
