import { Link } from "react-router-dom";
import { useResource } from "../../data/hooks";
import type { SessionDetail } from "../../types";
import { availableBoards, boardList, type Index, type Meta } from "./model";

export function SessionBoardLink({ session }: { session: SessionDetail }) {
  const meta = useResource<Meta[]>("/canvas/studio/index");
  const matches = meta.data?.filter((m) => m.session === session.id);
  const ix = useResource<Index>(matches?.length ? "/canvas/index" : null);
  if (!matches?.length || !ix.data) return null;
  const catalog = availableBoards(ix.data, boardList(ix.data), matches);
  // Сначала последняя изменённая доска этой встречи. Архивные пропускаем.
  const board = matches.map((m) => catalog.get(m.scope)).find((b) => b && b.campaign === session.campaign_id);
  if (!board) return null;
  const panel = session.live_mode === "live" ? "live" : session.status === "held" ? "results" : "plan";
  return (
    <Link className="d-btn d-btn--sm" to={"/canvas" + board.url + "&panel=" + panel} title={board.name}>
      Холст
    </Link>
  );
}
