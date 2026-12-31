import type Database from "better-sqlite3";

// История не сдвигается из-за переноса или отмены. Архивные игры с уже
// назначенным номером сохраняют его и при восстановлении.
const last =
  "(SELECT COALESCE(MAX(n.number),0) FROM session_numbers n JOIN sessions h ON h.id=n.session_id WHERE h.campaign_id=s.campaign_id)";
export const SESSION_NUMBER_SQL = `(CASE
 WHEN s.status='waiting' THEN NULL
 WHEN s.status='cancelled' THEN (SELECT COUNT(*) FROM sessions t WHERE t.campaign_id=s.campaign_id AND t.status='cancelled' AND t.archived_at IS NULL AND t.date<=s.date)
 WHEN s.status='held' THEN COALESCE((SELECT number FROM session_numbers WHERE session_id=s.id),
 (SELECT COUNT(*) FROM sessions t WHERE t.campaign_id=s.campaign_id AND t.status NOT IN ('cancelled','waiting') AND t.archived_at IS NULL AND t.date<=s.date))
 ELSE MAX(${last},(SELECT COUNT(*) FROM sessions t WHERE t.campaign_id=s.campaign_id AND t.status='held' AND t.archived_at IS NULL))
 + (SELECT COUNT(*) FROM sessions t WHERE t.campaign_id=s.campaign_id AND t.status='planned' AND t.archived_at IS NULL AND (t.date<s.date OR (t.date=s.date AND t.id<=s.id)))
 END)`;

export function freezeNumber(database: Database.Database, id: number) {
  database
    .prepare(
      `INSERT OR IGNORE INTO session_numbers(session_id,number)
 SELECT s.id,${last}+1 FROM sessions s WHERE s.id=? AND s.status='held'`,
    )
    .run(id);
}
