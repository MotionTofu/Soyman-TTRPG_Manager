import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { dataKeys } from "../../data/entities";
import { errorText, useResource, write } from "../../data/hooks";
import { initial, root, type Desk, type Response } from "./model";

export function useWorkspace() {
  const query = useResource<Response>(root),
    cache = useQueryClient(),
    lock = useRef(false);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const state = query.data?.document ?? initial();
  async function save(change: (draft: Desk) => void) {
    if (!query.data || lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const document = structuredClone(state);
      change(document);
      const result = await write.put<Response>(root, { revision: query.data.revision, document });
      cache.setQueryData(dataKeys.resource(root), result);
      return true;
    } catch (e) {
      setError(errorText(e));
      query.reload();
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { state, save, error: error || query.error, busy, ready: !!query.data, loading: query.loading };
}
export type Store = ReturnType<typeof useWorkspace>;
