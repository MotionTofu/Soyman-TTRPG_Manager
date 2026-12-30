import { useResource, write } from "../../data/hooks";
import type { Data } from "../adventureGraph/model";
import type { World } from "../worldGraph/model";
import type { Materials, Sheet } from "./model";

export function useLibrary(campaign: number, setting: number, player: boolean) {
  const query = campaign ? "campaign=" + campaign : setting ? "setting=" + setting : "";
  const url = "/entity-relations/adventure-graph?" + query;
  const graph = useResource<Data>(query && !player ? url : null);
  const world = useResource<World>(query ? "/entity-relations/world-graph?" + query : null);
  const materials = useResource<Materials>("/canvas/studio/materials?setting=" + setting + "&campaign=" + campaign, {
    pollMs: campaign ? 30000 : undefined,
  });
  return { url, graph, world, materials };
}

export async function makeBoard(name: string, owner: string, d: Sheet) {
  const [owner_type, id] = owner.split(":");
  const b = await write.post<{ id: number }>("/canvas/free-boards", {
    name,
    document: d,
    owner_type: owner_type || null,
    owner_id: Number(id) || null,
  });
  return "/canvas?free_id=" + b.id;
}
