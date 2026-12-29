import { createHash } from "node:crypto";
import { linkId, linkKind, type LinkFields, type LinkRow } from "@soyman/shared";
import { db } from "../db/db";

export type StoredLink = LinkRow & { section?: string | null; legacy?: number; layer?: number };
type Layer = {
  id: number;
  campaign_id: number | null;
  source_key: string | null;
  from_key: string;
  to_key: string;
  document: string;
  revision: number;
};
export function versionOf(row: unknown) {
  return createHash("sha256").update(JSON.stringify(row)).digest("hex").slice(0, 24);
}
export function legacyLinks(self?: string, includeSections = false): StoredLink[] {
  const filter = self
    ? "WHERE (from_type=@type AND from_id=@id) OR (to_type=@type AND to_id=@id)"
    : includeSections
      ? ""
      : "WHERE section IS NULL";
  const stmt = db.prepare(`SELECT * FROM entity_relations ${filter} ORDER BY id DESC`);
  const rows = (self ? stmt.all({ type: linkKind(self), id: linkId(self) }) : stmt.all()) as {
    id: number;
    from_type: string;
    from_id: number;
    to_type: string;
    to_id: number;
    tone: LinkFields["tone"];
    label: string;
    description: string;
    section: string | null;
  }[];
  return rows.map((r) => ({
    key: "r:" + r.id,
    legacy: r.id,
    section: r.section,
    version: versionOf(r),
    from: r.from_type + ":" + r.from_id,
    to: r.to_type + ":" + r.to_id,
    origin: "setting",
    label: r.label,
    tone: r.tone,
    description: r.description,
    visibility: -1,
    mutual: false,
  }));
}
export function layers(campaign: number | null, self?: string) {
  const sql =
    "SELECT * FROM relation_layers WHERE (campaign_id IS NULL OR campaign_id=@campaign)" +
    (self ? " AND (from_key=@self OR to_key=@self)" : "") +
    " ORDER BY campaign_id,id";
  return db.prepare(sql).all({ campaign, self }) as Layer[];
}
export function composeLinks(base: StoredLink[], extra: Layer[]) {
  const map = new Map(base.map((r) => [r.key, r]));
  for (const layer of extra) {
    const key = layer.source_key ?? "n:" + layer.id;
    const prev = map.get(key);
    // Удалённый первоисточник не должен возрождаться от оставшегося дополнения.
    if (layer.source_key && (!prev || prev.from !== layer.from_key || prev.to !== layer.to_key)) continue;
    const info = JSON.parse(layer.document) as LinkFields;
    const changed = !!layer.campaign_id && !!prev && prev.origin === "setting";
    const merged: StoredLink = {
      ...prev,
      ...info,
      key,
      from: layer.from_key,
      to: layer.to_key,
      layer: layer.id,
      origin: changed ? "changed" : layer.campaign_id ? "campaign" : (prev?.origin ?? "setting"),
      version: versionOf([prev?.version, layer.id, layer.revision]),
    };
    if (changed) merged.base = prev;
    if (prev?.structure === "line" && linkKind(prev.from) === "character") merged.description = prev.description;
    if (prev?.structure === "exit" && !layer.campaign_id) {
      merged.description = prev.description;
      merged.mutual = prev.mutual;
    }
    if (prev?.legacy && !layer.campaign_id) {
      // Правка прежним редактором также видна здесь.
      merged.label = prev.label;
      merged.description = prev.description;
      if (!merged.structure) merged.tone = prev.tone;
    }
    map.set(key, merged);
  }
  return [...map.values()];
}
export function effectiveOpinions(campaign: number | null, self?: string) {
  return composeLinks(legacyLinks(self), layers(campaign, self)).filter((r) => !r.ended);
}
export function writeLayer(
  campaign: number | null,
  from: string,
  to: string,
  fields: LinkFields,
  source: string | null,
  layer?: number,
) {
  const json = JSON.stringify(fields);
  if (layer) {
    const result = db
      .prepare("UPDATE relation_layers SET document=?,revision=revision+1 WHERE id=? AND campaign_id IS ?")
      .run(json, layer, campaign);
    if (result.changes !== 1) throw Error("Недоступная версия связи");
    return;
  }
  db.prepare(
    "INSERT INTO relation_layers(campaign_id,relation_id,source_key,from_key,to_key,document) VALUES(?,?,?,?,?,?)",
  ).run(campaign, source?.startsWith("r:") ? linkId(source) : null, source, from, to, json);
}
