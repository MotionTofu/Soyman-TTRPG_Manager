import { Router } from "express";
import { z } from "zod";
import { isGalleryResource } from "@soyman/shared";
import { catalogAvailable } from "./catalog";
import { db } from "../db/db";
import { requireAuth, type AuthedRequest } from "../services/auth";
import { isVaultPath, toFileUrl } from "../services/filesystem";
import { isMissing } from "../services/fileHealth";

export const mediaRouter = Router();
mediaRouter.use(requireAuth("gm"));

const id = z.int().positive(),
  key = z
    .string()
    .regex(/^[a-zA-Z]+:[a-zA-Z0-9:_-]+$/)
    .max(250);
const keys = z.array(key).max(50000),
  title = z.string().max(300),
  text = z.string().max(50000);
const step = z
  .object({
    key,
    role: title.optional(),
    x: z.number().min(0).max(100).optional(),
    y: z.number().min(0).max(100).optional(),
    width: z.number().min(1).max(300).optional(),
    opacity: z.number().min(0).max(100).optional(),
    state: title.optional(),
    comment: text.optional(),
    hidden: z.boolean().optional(),
  })
  .strict();
const card = z
  .object({
    key,
    version: z.int().nonnegative(),
    name: title.trim().min(1),
    kind: z.enum(["handout", "playlist", "effects", "composition", "production", "collection", "variant", "album"]),
    tags: title,
    folder: title,
    project: title,
    body: text,
    secret: text,
    note: text,
    items: z.array(step).max(5000),
    query: title,
    mode: title,
    exclude: keys,
    filter: title,
    zoom: z.number().min(1).max(300),
    motion: z.boolean(),
    effect: title,
    states: z.array(title).max(50),
    threshold: z.int().min(1).max(12),
    rule: title,
    loop: z.boolean(),
    shuffle: z.boolean(),
  })
  .strict();
const layout = z
  .object({
    name: title,
    blocks: z
      .array(
        z
          .object({
            type: title,
            name: title,
            width: z.int().min(1).max(12),
            limit: z.int().min(1).max(60),
            source: title,
            list: z.boolean(),
            follow: z.boolean(),
          })
          .strict(),
      )
      .max(60),
  })
  .strict();
const doc = z
  .object({
    cards: z.array(card).max(10000),
    favorites: keys,
    pins: keys,
    archive: keys,
    recent: keys,
    bag: keys,
    searches: z.array(title).max(100),
    layouts: z.array(layout).min(1).max(60),
    layout: z.int().nonnegative(),
    project: title,
    contextLayouts: z.array(z.object({ project: title, index: z.int().nonnegative() })).max(500),
    metadata: z
      .array(z.object({ key, tags: title, folder: title, project: title, note: text, ready: z.boolean() }).strict())
      .max(50000),
    links: z
      .array(z.object({ key, meeting: id.nullable(), scene: id.nullable(), board: id.nullable() }).strict())
      .max(50000),
  })
  .strict();
type Doc = z.infer<typeof doc>;
function read(user: number) {
  const row = db.prepare("SELECT revision,document FROM media_workspaces WHERE user_id=?").get(user) as
    { revision: number; document: string } | undefined;
  return { revision: row?.revision ?? 0, document: row ? (JSON.parse(row.document) as Doc) : null };
}
mediaRouter.get("/", (req: AuthedRequest, res) => res.json(read(req.user!.id)));
mediaRouter.get("/versions/:key", (req: AuthedRequest, res) => {
  const rows = db
    .prepare("SELECT snapshot FROM media_versions WHERE user_id=? AND card_key=? ORDER BY version DESC")
    .all(req.user!.id, req.params.key) as { snapshot: string }[];
  res.json(rows.map((x) => JSON.parse(x.snapshot)));
});
mediaRouter.put("/", (req: AuthedRequest, res) => {
  const parsed = z.object({ revision: z.int().nonnegative(), document: doc }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Проверьте поля и длину записей Медиатеки" });
  const user = req.user!.id,
    { revision, document: d } = parsed.data;
  const cards = new Map(d.cards.map((c) => [c.key, c]));
  if (
    d.layout >= d.layouts.length ||
    cards.size !== d.cards.length ||
    d.cards.some((c) => !c.key.startsWith("media:") || c.items.some((i) => i.key === c.key))
  )
    return res.status(400).json({ error: "Проверьте раскладку и состав материалов" });
  const result = db
    .transaction(() => {
      const old = read(user);
      if (old.revision !== revision) return null;
      const previous = new Map(old.document?.cards.map((c) => [c.key, c]));
      for (const k of previous.keys()) if (!cards.has(k)) return null;
      const known = new Set(old.document?.links.map((l) => JSON.stringify(l)));
      for (const l of d.links) {
        if (known.has(JSON.stringify(l))) continue;
        if (
          l.board
            ? l.meeting || l.scene || !db.prepare("SELECT 1 FROM canvas_boards WHERE id=?").get(l.board)
            : !l.meeting ||
              !db
                .prepare(
                  "SELECT 1 FROM sessions s JOIN campaigns c ON c.id=s.campaign_id WHERE s.id=? AND c.role='gm' AND s.archived_at IS NULL AND c.archived_at IS NULL",
                )
                .get(l.meeting) ||
              (l.scene &&
                !db
                  .prepare("SELECT 1 FROM session_planned_scenes WHERE session_id=? AND scene_id=?")
                  .get(l.meeting, l.scene))
        )
          return null;
      }
      for (const c of d.cards) if (c.version !== (previous.get(c.key)?.version ?? 0)) return null;
      const insert = db.prepare("INSERT INTO media_versions(user_id,card_key,version,snapshot) VALUES(?,?,?,?)");
      for (const c of d.cards) {
        if (JSON.stringify(previous.get(c.key)) === JSON.stringify(c)) continue;
        c.version++;
        insert.run(user, c.key, c.version, JSON.stringify(c));
      }
      db.prepare(
        "INSERT INTO media_workspaces(user_id,revision,document) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision,document=excluded.document",
      ).run(user, revision + 1, JSON.stringify(d));
      return { revision: revision + 1, document: d };
    })
    .immediate();
  if (!result)
    return res.status(409).json({ error: "Данные изменились. Обновите Медиатеку и проверьте выбранные связи." });
  res.json(result);
});

type Source = {
  key: string;
  kind: string;
  name: string;
  project?: string;
  items?: {
    key: string;
    comment?: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    hidden?: boolean;
  }[];
  tags?: string;
  image?: string | null;
  missing?: boolean;
  folder?: string;
  body?: string;
  role?: string;
  external?: boolean;
  offline?: number;
  offlineUrl?: string | null;
  url?: string;
};
function rows<T>(sql: string) {
  return db.prepare(sql).all() as T[];
}
const project = (c: number | null, s: number | null) => (c ? "campaign:" + c : s ? "setting:" + s : "");
const img = (path: string | null) => (path && isVaultPath(path) ? toFileUrl(path) : null);
mediaRouter.get("/catalog", (req: AuthedRequest, res) => {
  const copies = new Map(
    rows<{ resource_id: number; file_path: string; revision: number }>(
      "SELECT resource_id,file_path,revision FROM media_offline",
    ).map((r) => [r.resource_id, r]),
  );
  const sources: Source[] = [];
  const index = new Map<string, Source>();
  const add = (s: Source) => {
    const copy = s.key.startsWith("resource:") && copies.get(Number(s.key.slice(9)));
    if (copy && s.external) {
      s.offline = copy.revision;
      s.offlineUrl = !isMissing(copy.file_path) ? img(copy.file_path) : null;
      if (s.offlineUrl) {
        s.missing = false;
        if (s.kind === "image") s.image = s.offlineUrl;
      }
    }
    sources.push(s);
    index.set(s.key, s);
  };
  const attach = (owner: string, key: string, comment?: string) => {
    const s = index.get(owner);
    if (s) (s.items ??= []).push({ key, comment });
  };
  for (const a of rows<{ id: number; name: string; setting_id: number; campaign_id: number }>(
    "SELECT id,name,setting_id,campaign_id FROM albums ORDER BY position,id",
  )) {
    add({ key: "album:" + a.id, kind: "album", name: a.name, project: project(a.campaign_id, a.setting_id) });
  }
  const external = rows<{
    id: number;
    name: string;
    tags: string;
    source: string;
    member: string;
    kind: string;
    digest: string;
  }>(
    "SELECT r.id,r.name,r.tags,e.source,e.member,e.digest,s.kind FROM catalog_entries e JOIN resources r ON r.id=e.resource_id JOIN catalog_sources s ON s.id=e.source WHERE r.archived_at IS NULL AND r.type='external'",
  );
  for (const entry of external) {
    const kind = /\.(?:png|webp|jpe?g|avif|gif)$/i.test(entry.name)
      ? "image"
      : /\.(?:wav|ogg|mp3|m4a|flac|opus)$/i.test(entry.name)
        ? "audio"
        : null;
    if (kind)
      add({
        key: "resource:" + entry.id,
        kind,
        name: entry.name,
        tags: entry.tags || "",
        external: true,
        missing: !catalogAvailable(entry),
        role: "catalog",
      });
  }
  const folders = new Map(
    rows<{ resource_id: number; name: string }>(
      "SELECT i.resource_id,f.name FROM sound_folder_items i JOIN sound_folders f ON f.id=i.folder_id",
    ).map((x) => [x.resource_id, x.name]),
  );
  for (const r of rows<{
    id: number;
    name: string;
    category: string;
    file_path: string | null;
    link_url: string | null;
    audio_role: string;
    setting_id: number;
    campaign_id: number;
    tags: string;
    album_id: number;
    session_id: number;
  }>(
    `SELECT id,name,category,file_path,link_url,audio_role,setting_id,campaign_id,tags,album_id,session_id FROM resources WHERE archived_at IS NULL AND type NOT IN ('statblock_template','pdf_notes','external') ORDER BY position,id`,
  )) {
    const audio = r.category === "audio";
    if (
      !audio &&
      !isGalleryResource(r.category, r.file_path || r.link_url || r.name) &&
      r.category !== "map" &&
      r.category !== "image"
    )
      continue;
    const key = "resource:" + r.id;
    add({
      key,
      name: r.name,
      kind: audio ? "audio" : "image",
      tags: r.tags || "",
      role: r.audio_role,
      project: project(r.campaign_id, r.setting_id) || index.get("album:" + r.album_id)?.project,
      folder: folders.get(r.id) || index.get("album:" + r.album_id)?.name,
      image: audio
        ? null
        : img(r.file_path) || (!r.file_path && /^https?:\/\//i.test(r.link_url || "") ? r.link_url : null),
      missing: isMissing(r.file_path),
      external: !!r.file_path && !isVaultPath(r.file_path),
    });
    if (r.album_id) attach("album:" + r.album_id, key);
  }
  for (const r of rows<{ id: number; name: string; scope: string; setting_id: number }>(
    "SELECT id,name,scope,setting_id FROM playlists",
  )) {
    add({
      key: "playlist:" + r.id,
      name: r.name,
      kind: r.scope === "battle" ? "battle" : "playlist",
      project: project(null, r.setting_id),
    });
  }
  for (const i of rows<{ playlist_id: number; resource_id: number; custom_name: string }>(
    "SELECT playlist_id,resource_id,custom_name FROM playlist_items ORDER BY position,id",
  ))
    attach("playlist:" + i.playlist_id, "resource:" + i.resource_id, i.custom_name || "");
  for (const s of rows<{
    id: number;
    name: string;
    setting_id: number;
    campaign_id: number;
    battle_playlist_id: number;
    background_playlist_id?: number;
  }>("SELECT * FROM sound_sets")) {
    const key = "set:" + s.id;
    add({ key, name: s.name, kind: "set", project: project(s.campaign_id, s.setting_id) });
    if (s.background_playlist_id) attach(key, "playlist:" + s.background_playlist_id, "Фоновый плейлист");
    if (s.battle_playlist_id) attach(key, "playlist:" + s.battle_playlist_id, "Боевая тема");
  }
  for (const i of rows<{ set_id: number; resource_id: number; role: string }>(
    "SELECT set_id,resource_id,role FROM sound_set_items ORDER BY position,id",
  ))
    attach("set:" + i.set_id, "resource:" + i.resource_id, i.role);
  for (const s of rows<{ id: number; name: string; campaign_id: number }>(
    "SELECT s.id,s.name,s.campaign_id FROM campaign_player_sections s JOIN campaigns c ON c.id=s.campaign_id WHERE c.role='gm' AND c.archived_at IS NULL",
  )) {
    add({ key: "section:" + s.id, kind: "section", name: s.name, project: "campaign:" + s.campaign_id });
  }
  for (const a of rows<{ id: number; section_id: number; title: string }>(
    "SELECT id,section_id,title FROM campaign_player_articles ORDER BY position,id",
  )) {
    const section = index.get("section:" + a.section_id);
    if (section) {
      add({ key: "article:" + a.id, name: a.title || "Статья", kind: "article", project: section.project });
      attach(section.key, "article:" + a.id);
    }
  }
  for (const g of rows<{ id: number; owner_type: string; owner_id: number; caption: string; image_path: string }>(
    "SELECT id,owner_type,owner_id,caption,image_path FROM gallery_images ORDER BY position,id",
  )) {
    const section = g.owner_type === "campaign_player_section" ? index.get("section:" + g.owner_id) : undefined;
    if (g.owner_type === "campaign_player_section" && !section) continue;
    add({
      key: "gallery:" + g.id,
      name: g.caption || "Иллюстрация №" + g.id,
      kind: "image",
      project: section?.project,
      image: img(g.image_path),
      missing: isMissing(g.image_path),
    });
    if (section) attach(section.key, "gallery:" + g.id);
  }
  for (const c of rows<{ id: number; name: string; description: string }>(
    "SELECT id,name,description FROM cutscenes WHERE archived_at IS NULL",
  ))
    add({ key: "cut:" + c.id, name: c.name, kind: "cutscene", body: c.description });
  for (const type of ["campaign", "scene"]) {
    const layers = rows<{
      id: number;
      owner: number;
      name: string;
      image_path: string;
      owner_name: string;
      x_pct: number;
      y_pct: number;
      w_pct: number;
      h_pct: number;
      visible_on_enter: number;
    }>(
      `SELECT l.*,l.${type}_id owner,o.name owner_name FROM ${type}_presentation_layers l JOIN ${type === "campaign" ? "campaigns" : "story_scenes"} o ON o.id=l.${type}_id ORDER BY l.position,l.id`,
    );
    for (const l of layers) {
      const key = type + "view:" + l.owner,
        layer = type + "layer:" + l.id;
      if (!index.has(key))
        add({
          key,
          name: l.owner_name,
          kind: "composition",
          project: type === "campaign" ? "campaign:" + l.owner : "",
        });
      add({
        key: layer,
        name: l.name || l.owner_name,
        kind: "image",
        image: img(l.image_path),
        missing: isMissing(l.image_path),
      });
      const owner = index.get(key)!;
      (owner.items ??= []).push({
        key: layer,
        x: l.x_pct,
        y: l.y_pct,
        width: l.w_pct,
        height: l.h_pct,
        hidden: !l.visible_on_enter,
      });
    }
  }
  const library = db.prepare("SELECT document FROM library_workspaces WHERE user_id=?").get(req.user!.id) as
    { document: string } | undefined;
  if (library)
    for (const card of JSON.parse(library.document).cards || []) {
      if (!card.archived && key.safeParse("library:" + card.key).success)
        add({ key: "library:" + card.key, kind: "article", name: card.name, body: card.text, folder: "Библиотека" });
    }
  const meetings = rows(
    `SELECT s.id,s.title,s.date,s.campaign_id,c.name campaign FROM sessions s JOIN campaigns c ON c.id=s.campaign_id WHERE s.archived_at IS NULL AND c.archived_at IS NULL AND c.role='gm' AND s.status IN ('planned','held') ORDER BY s.live_mode IS NOT NULL DESC,s.status='planned' DESC,CASE WHEN s.status='planned' THEN s.date END,s.date DESC,s.id`,
  );
  const scenes = rows(
    "SELECT p.session_id meeting,s.id,s.name FROM session_planned_scenes p JOIN story_scenes s ON s.id=p.scene_id",
  );
  const boards = rows("SELECT id,name,scope_type,scope_id FROM canvas_boards WHERE archived_at IS NULL");
  const scopes = rows(
    "SELECT owner_type||':'||owner_id key,'setting:'||setting_id project FROM resource_setting_links UNION SELECT 'cut:'||cutscene_id,'campaign:'||campaign_id FROM campaign_cutscenes",
  );
  const projects = rows(
    `SELECT 'campaign:'||id key,name,'setting:'||setting_id parent FROM campaigns WHERE role='gm' AND archived_at IS NULL UNION ALL SELECT 'setting:'||id,name,NULL FROM settings WHERE archived_at IS NULL UNION ALL SELECT 'arc:'||id,name,'setting:'||setting_id FROM story_arcs WHERE archived_at IS NULL`,
  );
  const links = rows(
    `SELECT 'cut:'||cutscene_id key,session_id meeting,NULL scene,NULL board FROM session_cutscenes UNION SELECT 'resource:'||id,session_id,NULL,NULL FROM resources WHERE session_id IS NOT NULL UNION SELECT 'playlist:'||id,session_id,NULL,NULL FROM playlists WHERE session_id IS NOT NULL`,
  );
  res.json({ sources, meetings, scenes, boards, projects, links, scopes });
});
