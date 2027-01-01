import { Link } from "react-router-dom";
import { useResource } from "../data/hooks";
import { unique, type Workspace, type Catalog } from "./model";
import { mediaUrl } from "./routes";

export function LinkedMedia({
  meeting,
  board,
  scene,
  readOnly,
}: {
  meeting?: number;
  board?: number;
  scene?: number;
  readOnly?: boolean;
}) {
  const doc = useResource<Workspace>("/media").data?.document;
  const src = useResource<Catalog>("/media/catalog", { staleMs: 30000 }).data;
  const linked = unique(
    [...(doc?.links || []), ...(src?.links || [])]
      .filter((l) => (board ? l.board === board : l.meeting === meeting) && (!scene || !l.scene || l.scene === scene))
      .map((l) => l.key),
  );
  const query = new URLSearchParams(board ? { board: String(board) } : { meeting: String(meeting) });
  const map = new Map([...(doc?.cards || []), ...(src?.sources || [])].map((c) => [c.key, c]));
  if (readOnly)
    return (
      <div>
        {linked.map((k) => (
          <p key={k}>{map.get(k)?.name || "Недоступно"}</p>
        ))}
      </div>
    );
  return (
    <details>
      <summary>Медиатека · {linked.length}</summary>
      <div className="stack">
        {linked.map((k) => (
          <Link key={k} to={mediaUrl("overview", new URLSearchParams([...query, ["card", k]]))}>
            {map.get(k)?.name || "Недоступно"}
          </Link>
        ))}
        <Link className="d-btn" to={mediaUrl("overview", query)}>
          Открыть материалы
        </Link>
      </div>
    </details>
  );
}
