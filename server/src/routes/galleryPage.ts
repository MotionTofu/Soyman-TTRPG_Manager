import type { Response } from "express";
import type { AuthedRequest } from "../services/auth";
import { db } from "../db/db";
import { isGalleryResource } from "@soyman/shared";
import { isVaultPath, toFileUrl } from "../services/filesystem";

const visible = "r.archived_at IS NULL AND r.type <> 'statblock_template' AND (r.type <> 'pdf_notes' OR d.author_user_id = @viewer)";
const from = " FROM resources r LEFT JOIN pdf_note_documents d ON d.markdown_resource_id=r.id ";
const image = "CASE WHEN r.category IN ('image','map') THEN 1 ELSE gallery_image(r.category,coalesce(r.file_path,r.link_url,r.name)) END";
function register() {
  db.function("gallery_image", { deterministic: true }, (category: unknown, name: unknown) =>
    Number(isGalleryResource(category as string | null, String(name))));
}

export function resourceTotals(req: AuthedRequest, res: Response) {
  register();
  res.json(db.prepare(`SELECT count(*) total, coalesce(sum(${image}),0) gallery ${from} WHERE ${visible}`).get({ viewer: req.user!.id }));
}

type Photo = { type: string; id: number; file_path: string | null; album_id: number | null };
function photo(r: Photo) {
  return { ...r, file_url: r.type!=="pdf_notes" && r.file_path && isVaultPath(r.file_path) ? toFileUrl(r.file_path) : null };
}

export function galleryPage(req: AuthedRequest, res: Response) {
  register();
  const [, kind, id] = /^(setting|campaign):(\d+)$/.exec(String(req.query.where)) ?? [];
  const owner = Number(id);
  const album = Number(req.query.album) || 0;
  const q = String(req.query.q ?? "").trim().toLowerCase();
  const page = Math.max(0, Math.trunc(Number(req.query.page)) || 0);
  const base = `${from} LEFT JOIN albums a ON a.id=r.album_id WHERE ${visible} AND ${image}`;
  const args = { viewer: req.user!.id, owner: owner || 0, album, q };
  const owners = db.prepare(`SELECT DISTINCT r.setting_id, r.campaign_id ${base}`).all(args) as { setting_id: number; campaign_id: number }[];
  const keys = new Set<string>();
  for (const r of owners) {
    if (r.setting_id) keys.add("setting:" + r.setting_id);
    if (r.campaign_id) keys.add("campaign:" + r.campaign_id);
  }
  for (const r of db.prepare(`SELECT DISTINCT l.setting_id ${base.replace(" WHERE ", " JOIN resource_setting_links l ON l.owner_id=r.id AND l.owner_type='resource' WHERE ")}`).all(args) as {setting_id:number}[]) keys.add("setting:" + r.setting_id);
  const filter = !owner ? "" : kind === "campaign"
    ? " AND (CASE WHEN a.id IS NULL THEN r.campaign_id ELSE a.campaign_id END)=@owner"
    : " AND (a.setting_id=@owner OR (a.id IS NULL AND (r.setting_id=@owner OR r.id IN (SELECT owner_id FROM resource_setting_links WHERE owner_type='resource' AND setting_id=@owner))))";
  const selected = q ? "instr(lower_u(r.name || ' ' || coalesce(r.tags,'')),@q)>0" : album ? "a.id=@album" : "a.id IS NULL";
  const counts = db.prepare(`SELECT count(*) total,count(*) FILTER(WHERE a.id IS NULL) loose,count(*) FILTER(WHERE ${selected}) hits ${base}${filter}`).get(args) as {total:number;loose:number;hits:number};
  const offset = Math.min(page, Math.max(0, Math.ceil(counts.hits / 120) - 1)) * 120;
  const rows = db.prepare(`SELECT r.* ${base}${filter} AND ${selected} ORDER BY r.id DESC LIMIT 120 OFFSET @offset`).all({...args,offset}) as Photo[];
  const covers = db.prepare(`SELECT * FROM (SELECT r.id,r.name,r.type,r.file_path,r.link_url,r.album_id,
    count(*) OVER (PARTITION BY a.id) AS amount,row_number() OVER (PARTITION BY a.id ORDER BY r.id DESC) AS seq
    ${base} AND a.id IS NOT NULL) WHERE seq<=3`).all(args) as Photo[];
  res.json({ ...counts, page: offset / 120, owners: [...keys], covers: covers.map(photo), rows: rows.map(photo) });
}
