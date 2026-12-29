import { useEffect, useState, type ReactNode } from "react";
import { useResource } from "../../data/hooks";
import { useIsMobile } from "../../hooks/useIsMobile";
import type { EntityRelation, RelationEntityType, SearchResult } from "../../types";
import { SEARCH_DRAG_MIME } from "../LinkDropZone";
import { EntityMenuButton } from "../PageContextMenu";
import { RelationsTab } from "../RelationsTab";
import { GraphNeighbourhoodLink } from "../GraphNeighbourhoodLink";
import { linkPeer, linkKind, linkId, type LinkWorkspace } from "@shared/relations";
import { DETAIL_ROUTES } from "../../entityTypes";
import { droppedTarget, origins, workspacePath } from "../relationModel";
import { ProfileEntityLink } from "./ProfileParts";
import { RelationGlyph } from "../RelationGlyph";
import { RELATION_TONE_LABELS } from "../../relations";

export interface ProfileLinkRow {
  key: string;
  type: string;
  id: number;
  name: string;
  note?: ReactNode;
  tone?: string;
  to?: string;
  actions?: { label: string; danger?: boolean; onClick: () => void }[];
}
export interface ProfileLinkGroup {
  title: string;
  rows: ProfileLinkRow[];
}

export function profileRelationGroups(type: string, relations: EntityRelation[], groups: ProfileLinkGroup[]) {
  const map = new Map(groups.map((g) => [g.title, [...g.rows]]));
  const groupOf = (other: string) =>
    type === "artifact"
      ? "С кем · что"
      : type === "location"
        ? "Отношения"
        : other === "location"
          ? "Где"
          : type === "being" && other === "artifact"
            ? "Что"
            : "С кем";
  for (const r of relations) {
    const title = groupOf(r.other_type);
    const rows = map.get(title) ?? [];
    rows.push({
      key: `relation:${r.id}`,
      type: r.other_type,
      id: r.other_id,
      name: r.other_name ?? "Удалённая сущность",
      note: [r.label, r.description].filter(Boolean).join(" · "),
      tone: RELATION_TONE_LABELS[r.tone],
    });
    map.set(title, rows);
  }
  return [...map].map(([title, rows]) => ({ title, rows })).filter((g) => g.rows.length > 0);
}

export function ProfileLinks({
  type,
  id,
  campaign,
  groups = [],
  tools,
  children,
  onEntityDrop,
  editRequest = 0,
}: {
  type: RelationEntityType;
  campaign?: number;
  id: number;
  name: string;
  settingId: number;
  groups?: ProfileLinkGroup[];
  tools?: ReactNode;
  children?: ReactNode;
  onEntityDrop?: (entity: SearchResult) => boolean;
  editRequest?: number;
}) {
  const self = type + ":" + id;
  const data = useResource<LinkWorkspace>(workspacePath(self, campaign)).data;
  const [selected, select] = useState<string>();
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (editRequest) setEditing(true);
  }, [editRequest]);
  const [dropped, setDropped] = useState<SearchResult | undefined>();
  const adventures =
    useResource<{
      adventures: {
        id: number;
        name: string;
        goal: string;
        scenes: { id: number; name: string; role: string; tactic: string }[];
      }[];
    }>(type === "being" || type === "community" ? `/participations/entity/${type}/${id}` : null).data?.adventures ?? [];
  const mobile = useIsMobile();
  const campaignScenes = new Set(adventures.flatMap((a) => a.scenes.map((s) => s.id)));
  const enriched = groups.map((g) => ({
    ...g,
    rows: g.rows.filter((r) => r.type !== "scene" || !campaignScenes.has(r.id)),
  }));
  const adventureRows = adventures.map((a) => ({
    key: `adventure:${a.id}`,
    type: "adventure",
    id: a.id,
    name: a.name,
    note: (
      <>
        {a.goal}
        {a.scenes.map((s) => (
          <span key={s.id}>
            {" "}
            · <ProfileEntityLink type="scene" id={s.id} name={s.name} />
            {s.role && ` — ${s.role}`}
            {s.tactic && ` · ${s.tactic}`}
          </span>
        ))}
      </>
    ),
  }));
  if (adventureRows.length) {
    const group = enriched.find((g) => g.title === "В приключениях");
    if (group) group.rows.push(...adventureRows);
    else enriched.push({ title: "В приключениях", rows: adventureRows });
  }
  const targets = new Map(data?.targets.map((t) => [t.key, t]));
  const visible = enriched.map((g) => ({ ...g, rows: g.rows.map((r) => ({ ...r })) }));
  const links: ProfileLinkRow[] = [];
  for (const r of data?.rows ?? []) {
    const peer = linkPeer(r, self),
      target = targets.get(peer);
    if (!target) continue;
    const kind = linkKind(peer),
      otherId = linkId(peer);
    if (r.key.startsWith("s:") && r.structure !== "exit") {
      const existing = visible.flatMap((g) => g.rows).find((t) => t.type === kind && t.id === otherId);
      if (existing) {
        if (campaign)
          existing.actions = [
            {
              label: "Править связь",
              onClick: () => {
                select(peer);
                setEditing(true);
              },
            },
          ];
        if (r.ended) for (const g of visible) g.rows = g.rows.filter((t) => t !== existing);
        else if (r.origin === "changed") existing.note = r.label + " · Изменено";
        continue;
      }
    }
    const path = DETAIL_ROUTES[kind];
    const to =
      path && !target.missing
        ? path +
          "/" +
          otherId +
          (["being", "location", "community", "artifact"].includes(kind) ? "?campaign=" + (campaign ?? "base") : "")
        : undefined;
    if (!r.ended)
      links.push({
        to,
        key: "relation:" + r.key,
        type: kind,
        id: otherId,
        name: target.name,
        tone: r.tone ? RELATION_TONE_LABELS[r.tone] : undefined,
        note: [r.mutual ? "↔" : r.from === self ? "→" : "←", r.label, r.description, campaign && origins[r.origin]]
          .filter(Boolean)
          .join(" "),
        actions: [
          {
            label: "Править связь",
            onClick: () => {
              select(peer);
              setEditing(true);
            },
          },
        ],
      });
  }
  if (links.length) visible.push({ title: "Связи", rows: links });
  return (
    <div
      className="profile-links"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(SEARCH_DRAG_MIME)) e.preventDefault();
      }}
      onDrop={(e) => {
        if (e.defaultPrevented) return;
        const raw = e.dataTransfer.getData(SEARCH_DRAG_MIME);
        if (!raw) return;
        e.preventDefault();
        try {
          const entity = JSON.parse(raw) as SearchResult;
          if (!campaign && onEntityDrop?.(entity)) return;
          setDropped(entity);
          setEditing(true);
        } catch {
          /* Чужой формат не меняет связи. */
        }
      }}
    >
      <div className="profile-links__head">
        <h2 className="d-plate">Связи</h2>
        <GraphNeighbourhoodLink type={type} id={id} campaign={campaign} />
        <button type="button" className="d-btn d-btn--sm" onClick={() => setEditing(true)}>
          + Связь
        </button>
      </div>
      {visible
        .filter((g) => g.rows.length)
        .map((g, index) => (
          <details key={`${g.title}:${mobile}`} className="profile-link-group" open={!mobile || index === 0}>
            <summary>
              <span className="d-plate">{g.title}</span>
              <span className="d-note">{g.rows.length}</span>
            </summary>
            {g.rows.map((r) => (
              <div key={r.key} className="profile-link-row">
                <RelationGlyph type={targets.get(r.type + ":" + r.id)?.type ?? r.type} name={r.name} />
                {r.key.startsWith("relation:") && !r.to ? (
                  <span>{r.name}</span>
                ) : (
                  <ProfileEntityLink type={r.type} id={r.id} name={r.name} to={r.to} />
                )}
                <span className="profile-link-row__note">{r.note}</span>
                {r.tone ? <span className="profile-link-row__tone">{r.tone}</span> : <span aria-hidden="true" />}
                {r.key.startsWith("relation:") && !r.to ? (
                  <button className="d-btn d-btn--sm" onClick={r.actions?.[0]?.onClick}>
                    Править связь
                  </button>
                ) : (
                  <EntityMenuButton
                    entity={{ type: r.type, id: r.id, name: r.name }}
                    local={
                      r.actions ??
                      (r.key.startsWith("relation:")
                        ? [{ label: "Править связь", onClick: () => setEditing(true) }]
                        : undefined)
                    }
                  />
                )}
              </div>
            ))}
          </details>
        ))}
      {!visible.some((g) => g.rows.length) && (
        <p className="muted">Добавьте связь или перетащите сущность в окно выбора.</p>
      )}
      {children}
      {editing && (
        <RelationsTab
          key={self + ":" + campaign}
          self={self}
          campaign={campaign}
          tools={tools}
          initialPeer={selected}
          initialTarget={dropped ? droppedTarget(targets, dropped, self) : undefined}
          onClose={() => {
            setEditing(false);
            setDropped(undefined);
            select(undefined);
          }}
        />
      )}
    </div>
  );
}
