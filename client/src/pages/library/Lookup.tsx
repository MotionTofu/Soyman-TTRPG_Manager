import { useState } from "react";
import { Link } from "react-router-dom";
import { useResource } from "../../data/hooks";
import type { Material } from "../session/profile";
import type { Game } from "../pult/game";
import { MeetingAid, Aid } from "./Aid";
import { normalize, root, type Response } from "./model";

export function LibraryLookup({ query, g, materials = [] }: { query?: string; g?: Game; materials?: Material[] }) {
  const [value, set] = useState("");
  const q = normalize((query ?? value).trim());
  const doc = useResource<Response>(q ? root : null).data?.document;
  const matches = (a: string) => normalize(a).includes(q);
  const session = materials.filter((x) => matches(x.name + " " + x.text));
  const cards =
    doc?.cards
      ?.filter(
        (x) =>
          !x.archived &&
          !materials.some((m) => m.library?.key === x.key) &&
          matches(
            [
              x.name,
              x.text,
              x.comment,
              doc.meta[x.key]?.tags?.join(" "),
              x.blocks?.map((b) => b.label + " " + b.value).join(" "),
            ].join(" "),
          ),
      )
      .slice(0, 8) || [];
  if (!g && !cards.length) return null;
  return (
    <div className="stack">
      {g && (
        <input
          type="search"
          placeholder="Поиск по встрече и Библиотеке…"
          value={value}
          onChange={(e) => set(e.target.value)}
        />
      )}
      {q && (
        <>
          {g &&
            session.map((x, j) => (
              <details key={j}>
                <summary>{x.name} · Встреча</summary>
                <p>{x.text}</p>
                <MeetingAid item={x} g={g} />
              </details>
            ))}
          {cards.map((x) =>
            g ? (
              <details key={x.key}>
                <summary>
                  {x.name} · {x.kind}
                </summary>
                <p>{x.text}</p>
                {x.blocks && <Aid blocks={x.blocks} />}
                <Link to={"/mastering?entry=" + encodeURIComponent(x.key) + "&target=" + g.sessionId}>К материалу</Link>
              </details>
            ) : (
              <Link key={x.key} to={"/mastering?entry=" + encodeURIComponent(x.key)}>
                {x.name} · {x.kind}
              </Link>
            ),
          )}
          <Link to={"/mastering?q=" + encodeURIComponent(q) + (g ? "&target=" + g.sessionId : "")}>
            Искать по всей Библиотеке →
          </Link>
        </>
      )}
    </div>
  );
}
