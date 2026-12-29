import { Router } from "express";
import { z } from "zod";
import { db } from "../db/db";
import { readLines, validMeeting } from "../services/campaignLines";
import { parsePcParticipation } from "../services/beingForce";

// За общим apiRoleGate. Не входит в DTO кампании, лист или выдачу игрокам.
export const partyRouter = Router();
const id = z.int().positive();
const line = z.int().refine((n) => n !== 0);
const text = z.string();
const extra = z.strictObject({ goal: text, later: text, help: text, end: text, job: text });
const shared = z.strictObject({ why_here: text.max(600), stake: text.max(600), why_now: text.max(600) });
const moment = z.strictObject({ session: id.nullable(), text });
const index = z.string().regex(/^[1-9]\d*$/);
const schema = z.strictObject({
  heroes: z.record(index, extra),
  moments: z.record(index, moment),
  motives: z.record(index, z.record(z.string().regex(/^-?[1-9]\d*$/), text)),
  journals: z.record(index, line),
});
const change = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("hero"), hero: id, before: shared, participation: shared, fields: extra }),
  z.strictObject({ kind: z.literal("moment"), hero: id, moment }),
  z.strictObject({ kind: z.literal("motive"), hero: id, line, reason: text.nullable() }),
  z.strictObject({ kind: z.literal("journal"), journal: id, line: line.nullable() }),
]);
const input = z.strictObject({ revision: z.int().nonnegative(), change });
function read(campaign: number) {
  const row = db.prepare("SELECT revision, document FROM campaign_party WHERE campaign_id=?").get(campaign) as
    { revision: number; document: string } | undefined;
  return {
    revision: row?.revision ?? 0,
    ...schema.parse(row ? JSON.parse(row.document) : { heroes: {}, moments: {}, motives: {}, journals: {} }),
  };
}

function ownsLine(campaign: number, key: number) {
  if (key < 0) return readLines(campaign).entries.some((l) => l.id === key);
  return !!db
    .prepare(
      `SELECT 1 FROM story_secrets s WHERE s.id=? AND s.kind='thread' AND
    (s.campaign_id=? OR (s.campaign_id IS NULL AND s.arc_id IN
      (SELECT arc_id FROM campaign_adventures WHERE campaign_id=? UNION
       SELECT a.id FROM story_arcs a JOIN campaigns c ON c.setting_id=a.setting_id WHERE c.id=? AND a.is_default=1)))`,
    )
    .get(key, campaign, campaign, campaign);
}
const invalid = { status: 400, error: "Проверьте героя, сессию, заметку и линию этой кампании." };
const conflict = {
  status: 409,
  error: "Данные изменились в другом окне. Скопируйте свой текст и откройте форму заново.",
};

function apply(campaign: number, { revision, change: c }: z.infer<typeof input>) {
  const { revision: current, ...doc } = read(campaign);
  if (current !== revision) return conflict;
  if (
    "hero" in c &&
    !db.prepare("SELECT 1 FROM characters WHERE id=? AND campaign_id=? AND archived_at IS NULL").get(c.hero, campaign)
  )
    return invalid;
  if ("line" in c && c.line !== null && !ownsLine(campaign, c.line)) return invalid;
  switch (c.kind) {
    case "hero": {
      // Общие поля по-прежнему принадлежат участию. Сверяем также изменения из досье.
      const row = db
        .prepare(
          "SELECT data FROM participations WHERE context_type='campaign' AND context_id=? AND entity_type='character' AND entity_id=?",
        )
        .get(campaign, c.hero) as { data: string } | undefined;
      const previous = parsePcParticipation(row?.data);
      const keys = ["why_here", "stake", "why_now"] as const;
      if (keys.some((k) => (previous[k] ?? "") !== c.before[k])) return conflict;
      const changed = keys.filter((k) => c.participation[k] !== c.before[k]);
      if (changed.length) {
        const raw = z.record(z.string(), z.unknown()).parse(row ? JSON.parse(row.data) : {});
        for (const k of changed) {
          const value = c.participation[k].trim();
          if (value) raw[k] = value;
          else delete raw[k];
        }
        db.prepare(
          `INSERT INTO participations(context_type,context_id,entity_type,entity_id,data)
          VALUES('campaign',?,'character',?,?) ON CONFLICT(context_type,context_id,entity_type,entity_id)
          DO UPDATE SET data=excluded.data, updated_at=datetime('now')`,
        ).run(campaign, c.hero, JSON.stringify(raw));
      }
      doc.heroes[c.hero] = c.fields;
      break;
    }
    case "moment":
      if (!validMeeting(campaign, c.moment.session)) return invalid;
      doc.moments[c.hero] = c.moment;
      break;
    case "motive": {
      const links = (doc.motives[c.hero] ??= {});
      if (c.reason === null) delete links[c.line];
      else links[c.line] = c.reason;
      break;
    }
    case "journal":
      if (
        !db
          .prepare("SELECT 1 FROM world_exploration_entries WHERE id=? AND campaign_id=? AND archived_at IS NULL")
          .get(c.journal, campaign)
      )
        return invalid;
      if (c.line === null) delete doc.journals[c.journal];
      else doc.journals[c.journal] = c.line;
  }
  db.prepare(
    `INSERT INTO campaign_party(campaign_id,revision,document) VALUES(?,?,?)
    ON CONFLICT(campaign_id) DO UPDATE SET revision=excluded.revision,document=excluded.document`,
  ).run(campaign, revision + 1, JSON.stringify(doc));
  return { revision: revision + 1, ...doc };
}
partyRouter
  .route("/:id/party")
  .all((req, res, next) => {
    if (
      !db.prepare("SELECT 1 FROM campaigns WHERE id=? AND role='gm' AND archived_at IS NULL").get(Number(req.params.id))
    )
      return res.status(404).json({ error: "Кампания не найдена" });
    next();
  })
  .get((req, res) => res.json(read(Number(req.params.id))))
  .put((req, res) => {
    const value = input.safeParse(req.body);
    if (!value.success) return res.status(400).json({ error: invalid.error });
    const result = db.transaction(apply).immediate(Number(req.params.id), value.data);
    if ("error" in result) return res.status(result.status).json({ error: result.error });
    res.json(result);
  });

export { read as readPartyLinks, apply as applyPartyLinks };
