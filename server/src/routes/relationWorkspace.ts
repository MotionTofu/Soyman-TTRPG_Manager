import { cardBlurb } from "../services/cardBlurb";
import { Router } from "express";
import { z } from "zod";
import {
  linkId,
  linkKind,
  linkPeer,
  structureChoices,
  structureLabels,
  type LinkFields,
  type LinkTarget,
} from "@soyman/shared";
import { db } from "../db/db";
import { requireKind } from "../db/entityKinds";
import { entityName } from "../services/entityNames";
import { readLines } from "../services/campaignLines";
import { toFileUrl } from "../services/filesystem";
import { composeLinks, layers, legacyLinks, versionOf, writeLayer, type StoredLink } from "../services/relationLayers";
import { readWorldLinks, applyWorldLinks } from "./campaignWorldBoard";
import { readPartyLinks, applyPartyLinks } from "./campaignParty";
import { graphCache } from "./links";
import { adventureGraphRouter } from "./adventureGraph";

export const relationWorkspace = Router();
relationWorkspace.use("/adventure-graph", adventureGraphRouter(loadTargets));
const tables = Object.fromEntries(
  ["being", "community", "location", "artifact", "character"].map((kind) => [kind, requireKind(kind).table]),
);
const context = z.object({
  self: z.string().regex(/^(character|being|location|artifact|community):[1-9]\d*$/),
  campaign: z.coerce.number().int().positive().nullish(),
});
const fields = z.strictObject({
  label: z.string(),
  tone: z.enum(["positive", "neutral", "negative", "mixed"]).nullable(),
  description: z.string(),
  visibility: z.union([z.literal(-1), z.literal(0), z.literal(1), z.literal(2)]),
  mutual: z.boolean(),
  structure: z.string().optional(),
  line: z.string().optional(),
  event: z.string().optional(),
});
const changeSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("add"),
    items: z
      .array(z.strictObject({ from: z.string(), to: z.string(), fields }))
      .min(1)
      .max(500),
    replace: z.array(z.string()).optional(),
  }),
  z.strictObject({
    action: z.enum(["edit", "end", "restore", "revert", "delete"]),
    key: z.string(),
    version: z.string(),
    fields: fields.optional(),
  }),
]);
class Problem extends Error {
  constructor(
    message = "Проверьте участников и параметры связи.",
    readonly status = 400,
  ) {
    super(message);
  }
}
const conflict = () => new Problem("Связи изменились. Обновите список перед сохранением.", 409);
const pairTables: Record<string, [string, string, string, string, string]> = {
  member: ["being_communities", "being_id", "community_id", "being", "community"],
  habitat: ["being_locations", "being_id", "location_id", "being", "location"],
  base: ["community_locations", "community_id", "location_id", "community", "location"],
};
function structure(self: string | null, campaign: number | null) {
  const links: StoredLink[] = [];
  function add(code: string, from: string, to: string, description = "", suffix = "", mutual = false) {
    if (self && from !== self && to !== self) return;
    const key = "s:" + code + ":" + from + ":" + to + suffix;
    links.push({
      key,
      from,
      to,
      structure: code,
      mutual,
      description,
      label: structureLabels[code],
      visibility: 0,
      tone: null,
      origin: code === "line" ? "campaign" : "setting",
      version: versionOf([key, description, mutual]),
    });
  }
  const type = self ? linkKind(self) : "",
    id = self ? linkId(self) : 0;
  for (const [code, [table, x, y, a, b]] of Object.entries(pairTables)) {
    if (self && type !== a && type !== b) continue;
    const pairs = db
      .prepare(`SELECT ${x} x,${y} y FROM ${table} WHERE (${type === a ? x : y}=? OR ? IS NULL)`)
      .all(id, self) as {
      x: number;
      y: number;
    }[];
    for (const p of pairs) add(code, a + ":" + p.x, b + ":" + p.y);
  }
  for (const kind of ["community", "location"]) {
    if (self && type !== kind) continue;
    const rows = db
      .prepare(
        `SELECT id,parent_id FROM ${tables[kind]} WHERE parent_id IS NOT NULL AND (id=? OR parent_id=? OR ? IS NULL)`,
      )
      .all(id, id, self) as { id: number; parent_id: number }[];
    for (const row of rows)
      add(kind === "location" ? "inside" : "parent", kind + ":" + row.id, kind + ":" + row.parent_id);
  }
  if (!self || type === "location") {
    const exits = db
      .prepare("SELECT * FROM location_exits WHERE from_location_id=? OR to_location_id=? OR ? IS NULL")
      .all(id, id, self) as {
      id: number;
      from_location_id: number;
      to_location_id: number;
      how: string;
      one_way: number;
    }[];
    for (const e of exits)
      add("exit", "location:" + e.from_location_id, "location:" + e.to_location_id, e.how, ":" + e.id, !e.one_way);
  }
  const items = db
    .prepare(
      "SELECT id,owner_type,owner_id,location_id FROM artifacts WHERE (owner_type=? AND owner_id=?) OR (id=? AND ?='artifact') OR (location_id=? AND ?='location') OR ? IS NULL",
    )
    .all(type, id, id, type, id, type, self) as {
    id: number;
    owner_type: string;
    owner_id: number;
    location_id: number;
  }[];
  for (const item of items) {
    if (item.owner_type && item.owner_id) add("owner", item.owner_type + ":" + item.owner_id, "artifact:" + item.id);
    if (item.location_id) add("place", "artifact:" + item.id, "location:" + item.location_id);
  }
  if (campaign) {
    if (!self) {
      for (const [hero, lines] of Object.entries(readPartyLinks(campaign).motives))
        for (const [line, reason] of Object.entries(lines)) add("line", "character:" + hero, "line:" + line, reason);
      for (const [key, lines] of Object.entries(readWorldLinks(campaign).links))
        for (const line of lines) add("line", key, "line:" + line);
    } else if (type === "character") {
      const party = readPartyLinks(campaign);
      for (const [line, reason] of Object.entries(party.motives[id] ?? {})) add("line", self, "line:" + line, reason);
    } else {
      for (const line of readWorldLinks(campaign).links[self] ?? []) add("line", self, "line:" + line);
    }
  }
  return links;
}

function read({ self, campaign: requested }: z.infer<typeof context>) {
  const type = linkKind(self),
    id = linkId(self);
  const own = db
    .prepare(`SELECT ${type === "character" ? "campaign_id" : "setting_id"} FROM ${tables[type]} WHERE id=?`)
    .pluck()
    .get(id) as number | null | undefined;
  if (own === undefined) throw new Problem("Профиль не найден.", 404);
  const campaign = type === "character" ? own : (requested ?? null);
  if (requested && requested !== campaign) throw new Problem();
  const camp = campaign
    ? (db.prepare("SELECT setting_id,name FROM campaigns WHERE id=?").get(campaign) as
        { setting_id: number | null; name: string } | undefined)
    : null;
  if (campaign && (!camp || (type !== "character" && camp.setting_id !== own))) throw new Problem();
  const setting = camp?.setting_id ?? (type === "character" ? null : own);
  const targets = loadTargets(setting, campaign, self, type);
  const owner = targets.get(self);
  if (!owner) throw new Problem("Профиль не найден.", 404);
  const base = legacyLinks(self).filter((r) => {
    const peer = linkPeer(r, self),
      kind = linkKind(peer);
    if (kind === "character" || type === "character" || kind === "campaign_event")
      r.origin = campaign ? "campaign" : "personal";
    if (kind === "character" && type !== "character") {
      const peerCampaign = db.prepare("SELECT campaign_id FROM characters WHERE id=?").pluck().get(linkId(peer));
      if (peerCampaign !== undefined && peerCampaign !== campaign) return false;
    }
    if (kind === "campaign_event" && !targets.has(peer)) {
      const ownerId = db
        .prepare("SELECT campaign_id FROM campaign_calendar_events WHERE id=?")
        .pluck()
        .get(linkId(peer));
      if (ownerId !== undefined && ownerId !== campaign) return false;
    }
    return true;
  });
  const rows = composeLinks([...base, ...structure(self, campaign)], layers(campaign, self));
  for (const r of rows) {
    const key = linkPeer(r, self);
    if (!targets.has(key)) {
      const kind = linkKind(key),
        name = entityName(kind, linkId(key));
      targets.set(key, {
        key,
        type: kind,
        name: name ?? "Удалённая сущность",
        missing: !name || kind !== "compendium_entry",
      });
    }
  }
  const contextName =
    camp?.name ?? (setting ? String(db.prepare("SELECT name FROM settings WHERE id=?").pluck().get(setting)) : "");
  const suggestions = [...new Set(rows.filter((r) => r.tone && r.label).map((r) => r.label))];
  return { self: owner, campaign, setting, context: contextName, targets: [...targets.values()], rows, suggestions };
}

function details(r: StoredLink): LinkFields {
  const { label, tone, description, visibility, mutual, event, line, structure, ended } = r;
  return { label, tone, description, visibility, mutual, event, line, structure, ended };
}

function changeLine(campaign: number, from: string, to: string, reason: string | null) {
  const line = linkId(to);
  if (linkKind(from) === "character") {
    const result = applyPartyLinks(campaign, {
      revision: readPartyLinks(campaign).revision,
      change: { kind: "motive", hero: linkId(from), line, reason },
    });
    if ("error" in result) throw new Problem(result.error);
  } else {
    const doc = readWorldLinks(campaign);
    const lines = (doc.links[from] ?? []).filter((n) => n !== line);
    if (reason !== null) lines.push(line);
    const result = applyWorldLinks(campaign, { revision: doc.revision, change: { kind: "links", key: from, lines } });
    if ("error" in result) throw new Problem("Сначала подключите объект в «Мире» кампании.");
  }
}

function apply(scope: z.infer<typeof context>, change: z.infer<typeof changeSchema>) {
  const data = read(scope),
    { campaign, rows } = data;
  const targets = new Map(data.targets.map((t) => [t.key, t]));
  const self = scope.self;
  function target(key: string) {
    if (!targets.has(key) && /^compendium_entry:[1-9]\d*$/.test(key)) {
      const name = entityName("compendium_entry", linkId(key));
      if (name) targets.set(key, { key, name, type: "compendium_entry" });
    }
    return targets.get(key);
  }
  function itemLinks(item: string) {
    // У локального предмета нет профиля и строки в таблице предметов сеттинга.
    if (linkKind(item) === "local") return composeLinks([], layers(campaign, item));
    return read({ self: item, campaign }).rows;
  }
  function validate(f: LinkFields, old?: StoredLink) {
    if (f.visibility === -1 && old?.visibility !== -1) throw new Problem();
    if (
      f.event &&
      f.event !== old?.event &&
      (!targets.has(f.event) || !["setting_event", "campaign_event"].includes(linkKind(f.event)))
    )
      throw new Problem();
    if (f.line && f.line !== old?.line && (!targets.has(f.line) || linkKind(f.line) !== "line")) throw new Problem();
    if (!f.structure && (!f.tone || (!f.label.trim() && (!old || old.label.trim()))))
      throw new Problem("Укажите характер отношения.");
    if (f.structure && f.tone !== null) throw new Problem();
    if (!old && f.structure && f.label !== structureLabels[f.structure]) throw new Problem();
  }
  function update(r: StoredLink, f: LinkFields) {
    if (!campaign && r.legacy && (r.label !== f.label || r.tone !== f.tone || r.description !== f.description)) {
      db.prepare("UPDATE entity_relations SET label=?,tone=?,description=? WHERE id=?").run(
        f.label,
        f.tone ?? "neutral",
        f.description,
        r.legacy,
      );
    }
    if (!campaign && r.key.startsWith("s:exit:") && f.description !== r.description) {
      db.prepare("UPDATE location_exits SET how=? WHERE id=?").run(f.description, Number(r.key.split(":").at(-1)));
    }
    if (campaign && r.structure === "line" && linkKind(r.from) === "character" && f.description !== r.description)
      changeLine(campaign, r.from, r.to, f.description);
    const layer = r.layer && layers(campaign, r.from).find((x) => x.id === r.layer && x.campaign_id === campaign);
    writeLayer(campaign, r.from, r.to, f, r.key, layer ? layer.id : undefined);
  }

  if (change.action !== "add") {
    const r = rows.find((x) => x.key === change.key);
    if (!r || r.version !== change.version) throw conflict();
    if (
      r.ended &&
      (change.action === "restore" || (change.action === "revert" && !r.base?.ended)) &&
      (r.structure === "owner" || r.structure === "place")
    ) {
      const item = r.structure === "owner" ? r.to : r.from;
      if (itemLinks(item).some((x) => x.structure === r.structure && !x.ended))
        throw new Problem("Сначала завершите действующую связь в профиле предмета.", 409);
    }
    if (change.action === "revert") {
      if (r.origin !== "changed" || !campaign || !r.layer) throw new Problem();
      db.prepare("DELETE FROM relation_layers WHERE id=? AND campaign_id=?").run(r.layer, campaign);
    } else if (change.action === "delete") {
      if (campaign && r.origin !== "campaign") throw new Problem();
      if (r.key.startsWith("s:")) throw new Problem("Измените связь в исходном профиле.");
      if (r.legacy) {
        if (campaign) throw new Problem("Прежнюю связь можно завершить в этой кампании.");
        if (db.prepare("SELECT 1 FROM relation_layers WHERE campaign_id IS NOT NULL AND source_key=?").get(r.key))
          throw new Problem("Эта связь изменена в кампании. Её можно завершить, сохранив изменения.");
        db.prepare("DELETE FROM entity_relations WHERE id=?").run(r.legacy);
      } else {
        if (
          !campaign &&
          db.prepare("SELECT 1 FROM relation_layers WHERE campaign_id IS NOT NULL AND source_key=?").get(r.key)
        )
          throw new Problem("Эта связь изменена в кампании. Её можно завершить, сохранив изменения.");
        db.prepare("DELETE FROM relation_layers WHERE id=? AND campaign_id IS ?").run(r.layer, campaign);
      }
    } else if (change.action === "edit") {
      const f = change.fields;
      if (!f || f.structure !== r.structure || f.mutual !== r.mutual || (f.structure && f.label !== r.label))
        throw new Problem();
      validate(f, r);
      if (
        f.label !== r.label &&
        rows.some((x) => x.key !== r.key && !x.ended && x.from === r.from && x.to === r.to && x.label === f.label)
      )
        throw new Problem("Такое отношение уже есть.");
      update(r, { ...f, ended: r.ended });
    } else {
      if (r.key.startsWith("s:") && (!campaign || r.structure === "line"))
        throw new Problem("Измените связь в исходном профиле.");
      update(r, { ...details(r), ended: change.action === "end" });
    }
    return { changed: 1, skipped: 0 };
  }

  let changed = 0,
    skipped = 0;
  const seen = rows.filter((x) => !x.ended);
  for (const { from, to, fields: f } of change.items) {
    const a = target(from),
      b = target(to);
    if (!a || !b || a.missing || b.missing || from === to || (self !== from && self !== to)) throw new Problem();
    validate(f);
    const code = f.structure;
    if (code && (!structureChoices(a, b).some((c) => c.code === code && c.from === from && c.to === to) || f.mutual))
      throw new Problem();
    if (
      seen.some(
        (x) =>
          ((x.from === from && x.to === to) || ((x.mutual || f.mutual) && x.from === to && x.to === from)) &&
          x.structure === code &&
          x.label.trim().toLowerCase() === f.label.trim().toLowerCase(),
      )
    ) {
      skipped++;
      continue;
    }
    const x = linkId(from),
      y = linkId(to);
    const pair = code && pairTables[code];
    let source: string | null = null;
    if (code === "owner" || code === "place") {
      const item = code === "owner" ? to : from;
      const prev = itemLinks(item).filter((r) => !r.ended && r.structure === code);
      for (const row of prev) {
        if (!change.replace?.includes(row.version))
          throw new Problem(
            "У предмета уже есть владелец или место хранения. Подтвердите замену в профиле предмета.",
            409,
          );
        if (campaign) update(row, { ...details(row), ended: true });
      }
    }
    if (code === "line" && campaign) {
      changeLine(campaign, from, to, f.description);
      source = "s:line:" + from + ":" + to;
    } else if (!campaign && pair && pair[3] === linkKind(from) && pair[4] === linkKind(to)) {
      const [table, l, r] = pair;
      db.prepare(`INSERT INTO ${table}(${l},${r}) VALUES(?,?)`).run(x, y);
      source = "s:" + code + ":" + from + ":" + to;
    } else if (!campaign && code === "owner" && ["being", "community"].includes(a.type)) {
      db.prepare("UPDATE artifacts SET owner_type=?,owner_id=? WHERE id=?").run(a.type, x, y);
      source = "s:owner:" + from + ":" + to;
    } else if (!campaign && code === "place") {
      db.prepare("UPDATE artifacts SET location_id=? WHERE id=?").run(y, x);
      source = "s:place:" + from + ":" + to;
    } else if (!campaign && code === "exit") {
      const ins = db
        .prepare("INSERT INTO location_exits(from_location_id,to_location_id,one_way,how) VALUES(?,?,1,?)")
        .run(x, y, f.description);
      source = "s:exit:" + from + ":" + to + ":" + ins.lastInsertRowid;
    } else if (!campaign && (code === "inside" || code === "parent")) {
      throw new Problem("Измените вложенность в профиле, чтобы переместить и папку объекта.");
    } else if (!campaign && ![a.type, b.type].includes("entry")) {
      const ins = db
        .prepare(
          "INSERT INTO entity_relations(from_type,from_id,to_type,to_id,label,tone,description) VALUES(?,?,?,?,?,?,?)",
        )
        .run(a.type, x, b.type, y, f.label, f.tone ?? "neutral", f.description);
      source = "r:" + ins.lastInsertRowid;
    }
    // Если поле убрали в прежнем редакторе и затем вернули, старое пояснение
    // снова привязывается к тому же факту. Не заменяем его пустой формой.
    const existing =
      source?.startsWith("s:") &&
      db.prepare("SELECT 1 FROM relation_layers WHERE campaign_id IS ? AND source_key=?").get(campaign, source);
    if (!existing) writeLayer(campaign, from, to, f, source);
    seen.push({ from, to, ...f, key: "", origin: campaign ? "campaign" : "setting", version: "" });
    changed++;
  }
  return { changed, skipped };
}

relationWorkspace.get("/workspace", (req, res) => {
  const scope = context.safeParse(req.query);
  if (!scope.success) return res.status(400).json({ error: "Неверный профиль" });
  try {
    res.json(read(scope.data));
  } catch (e) {
    if (e instanceof Problem) return res.status(e.status).json({ error: e.message });
    throw e;
  }
});
relationWorkspace.post("/workspace", (req, res) => {
  const body = context.extend({ change: changeSchema }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "Проверьте поля связи." });
  try {
    const result = db.transaction(() => apply(body.data, body.data.change))();
    graphCache.clear();
    res.json(result);
  } catch (e) {
    if (e instanceof Problem) return res.status(e.status).json({ error: e.message });
    throw e;
  }
});

function loadTargets(setting: number | null, campaign: number | null, self: string | null, type: string) {
  const targets = new Map<string, LinkTarget & { blurb?: string; spot?: boolean }>();
  function load(kind: string, sql: string, ...args: unknown[]) {
    const data = db.prepare(sql).all(...args) as {
      id: number;
      name: string;
      avatar?: string;
      archived_at?: string;
      detail?: string;
      role?: string;
    }[];
    for (const r of data) {
      const key = kind + ":" + r.id;
      if (r.archived_at && key !== self) continue;
      targets.set(key, {
        key,
        type: kind,
        ...(!self ? { blurb: cardBlurb(r.detail), spot: r.role === "spot" } : {}),
        name: r.name || "Без названия",
        avatar: r.avatar ? toFileUrl(r.avatar) : undefined,
      });
    }
  }
  if (self && !setting && type === "character") {
    for (const [kind, table] of Object.entries(tables))
      if (kind !== "character")
        load(kind, `SELECT id,name,avatar_image_path avatar,archived_at FROM ${table} ORDER BY name`);
  }
  if (setting) {
    for (const [kind, table] of Object.entries(tables))
      if (kind !== "character")
        load(
          kind,
          `SELECT id,name,avatar_image_path avatar,archived_at,description detail${kind === "location" ? ",role" : ""} FROM ${table} WHERE setting_id=? ORDER BY name`,
          setting,
        );
    load(
      "entry",
      "SELECT id,title name,content detail FROM setting_entries WHERE category!='notes' AND setting_id=?",
      setting,
    );
    load(
      "setting_event",
      "SELECT id,title name,description detail FROM setting_calendar_events WHERE setting_id=? AND NOT EXISTS (SELECT 1 FROM campaign_hidden_events WHERE campaign_id=? AND event_id=setting_calendar_events.id)",
      setting,
      campaign,
    );
  }
  if (campaign) {
    load(
      "character",
      "SELECT id,character_name name,avatar_image_path avatar,archived_at,backstory detail FROM characters WHERE campaign_id=?",
      campaign,
    );
    load(
      "campaign_event",
      "SELECT id,title name,description detail FROM campaign_calendar_events WHERE campaign_id=?",
      campaign,
    );
    load(
      "line",
      `SELECT id,title name FROM story_secrets WHERE kind='thread' AND
      (campaign_id=? OR (campaign_id IS NULL AND arc_id IN (SELECT arc_id FROM campaign_adventures WHERE campaign_id=?
        UNION SELECT a.id FROM story_arcs a JOIN campaigns c ON c.setting_id=a.setting_id WHERE c.id=? AND a.is_default=1)))`,
      campaign,
      campaign,
      campaign,
    );
    for (const line of readLines(campaign).entries) {
      const key = "line:" + line.id;
      if (line.title && (line.id < 0 || targets.has(key))) targets.set(key, { key, type: "line", name: line.title });
    }
    for (const [n, obj] of Object.entries(readWorldLinks(campaign).local)) {
      const key = "local:" + n;
      targets.set(key, { key, type: obj.type, name: obj.name, local: true });
    }
  } else if (type === "character") {
    load(
      "character",
      "SELECT id,character_name name,avatar_image_path avatar,archived_at,backstory detail FROM characters WHERE campaign_id IS NULL",
    );
  }
  return targets;
}

// Общая выборка для графа. Состав и приоритет слоёв те же, что в карточке,
// но за один проход по таблицам, без запроса workspace на каждый узел.
const graphScope = z.object({
  campaign: z.coerce.number().int().positive().optional(),
  setting: z.coerce.number().int().positive().optional(),
  focus: context.shape.self.optional(),
  personal: z.literal("1").optional(),
});
function worldGraph(query: z.infer<typeof graphScope>) {
  let campaign = query.campaign ?? null,
    setting = query.setting ?? null;
  const focus = query.focus;
  if (focus) {
    const type = linkKind(focus);
    const own = db
      .prepare(
        "SELECT " + (type === "character" ? "campaign_id" : "setting_id") + " FROM " + tables[type] + " WHERE id=?",
      )
      .pluck()
      .get(linkId(focus)) as number | null | undefined;
    if (own === undefined) throw new Problem("Объект не найден.", 404);
    if (type === "character") {
      if (campaign && campaign !== own) throw new Problem();
      campaign = own;
    } else if (!campaign) setting = own;
  }
  if (campaign) {
    const row = db.prepare("SELECT setting_id FROM campaigns WHERE id=?").get(campaign) as
      { setting_id: number | null } | undefined;
    if (!row) throw new Problem("Кампания не найдена.", 404);
    setting = row.setting_id;
  } else if (setting && !db.prepare("SELECT 1 FROM settings WHERE id=?").get(setting))
    throw new Problem("Сеттинг не найден.", 404);
  if (!setting && !campaign && !focus && !query.personal) throw new Problem("Выберите мир.");
  const targets = loadTargets(setting, campaign, null, !campaign && !setting ? "character" : "");
  const board = campaign ? readWorldLinks(campaign) : null;
  const relations = legacyLinks(undefined, true);
  for (const r of relations) {
    if ([r.from, r.to].some((k) => ["character", "campaign_event"].includes(linkKind(k))))
      r.origin = campaign ? "campaign" : "personal";
  }
  const base = [...relations, ...structure(null, campaign)];
  const data = composeLinks(base, layers(campaign));
  const mentions = db
    .prepare(
      "SELECT id,from_type||':'||from_id AS src,to_type||':'||to_id AS dest FROM generic_links WHERE section='mention'",
    )
    .all() as { id: number; src: string; dest: string }[];
  for (const m of mentions) {
    if (
      !["being", "location", "community", "character", "artifact", "setting_event", "campaign_event", "entry"].includes(
        linkKind(m.src),
      )
    )
      continue;
    data.push({
      key: "m:" + m.id,
      from: m.src,
      to: m.dest,
      label: "Упоминает",
      tone: null,
      description: "",
      mutual: false,
      visibility: 0,
      version: "",
      origin: "setting",
      structure: "mention",
    });
  }
  // Для кампании без сеттинга берём только привязанные объекты из справочника миров.
  const related = new Set<string>();
  for (const r of data) {
    for (const [a, b] of [
      [r.from, r.to],
      [r.to, r.from],
    ])
      if (
        targets.has(a) &&
        !targets.has(b) &&
        (linkKind(b) === "compendium_entry" ||
          (!setting && ["being", "location", "community", "artifact"].includes(linkKind(b))))
      )
        related.add(b);
  }
  for (const key of related) {
    const name = entityName(linkKind(key), linkId(key));
    if (name) targets.set(key, { key, name, type: linkKind(key) });
  }
  const rows = data.filter((r) => targets.has(r.from) && targets.has(r.to) && r.from !== r.to);
  const nodes = [...targets.values()].map((t) =>
    t.local ? { ...t, blurb: cardBlurb(board?.local[linkId(t.key)]?.description) } : t,
  );
  return { campaign, setting, nodes, rows, pins: board?.pins ?? [] };
}
relationWorkspace.get("/world-graph", (req, res) => {
  const parsed = graphScope.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: "Неверный контекст графа." });
  try {
    res.json(worldGraph(parsed.data));
  } catch (e) {
    if (e instanceof Problem) return res.status(e.status).json({ error: e.message });
    throw e;
  }
});
