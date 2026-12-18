import type Database from "better-sqlite3";

/** В старых профилях нет истории ставок и моментов поступления. Сохраняем
 * доступную оценку долга на дату перехода и исходные строки без изменений. */
export function migrateLedger(db: Database.Database) {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='money_entries'").get()) return;
  db.transaction(() => {
    db.exec(`
      CREATE TABLE money_commands (
        key TEXT PRIMARY KEY, campaign INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
        actor INTEGER NOT NULL, payload TEXT NOT NULL, result TEXT NOT NULL
      );
      CREATE TABLE money_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT, campaign INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
        command TEXT NOT NULL DEFAULT '', actor INTEGER NOT NULL DEFAULT 0,
        recorded TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        kind TEXT NOT NULL, day TEXT NOT NULL, unit TEXT NOT NULL, amount INTEGER NOT NULL,
        player INTEGER, meeting INTEGER, source INTEGER, target INTEGER,
        note TEXT NOT NULL DEFAULT '', terms TEXT NOT NULL DEFAULT '{}'
      );
      CREATE INDEX money_campaign ON money_entries(campaign,id);
      CREATE INDEX money_session ON money_entries(meeting,kind);
      CREATE INDEX money_player ON money_entries(player,kind);
      CREATE UNIQUE INDEX money_held ON money_entries(meeting) WHERE kind='held';
      CREATE UNIQUE INDEX money_month ON money_entries(campaign,player,substr(day,1,7)) WHERE kind='month';

      INSERT INTO money_entries(campaign,meeting,kind,day,unit,amount,note,terms)
      SELECT c.id,s.id,'booking',s.date,trim(coalesce(c.currency,'')),round(s.stake_override*100),
        'Согласованная цена места до перехода','{"model":"seat","policy":"attended"}'
      FROM sessions s JOIN campaigns c ON c.id=s.campaign_id
      WHERE s.status='planned' AND s.stake_override IS NOT NULL AND c.role='gm' AND coalesce(s.payment_override,c.payment_type)='paid';

      INSERT INTO money_entries(campaign,meeting,kind,day,unit,amount,note,terms)
      SELECT c.id,s.id,'held',s.date,trim(coalesce(c.currency,'')),round(coalesce(s.stake_override,c.session_rate,0)*100),
        'До перехода · ставка на момент переноса',
        json_object('model',CASE WHEN coalesce(s.payment_override,c.payment_type)<>'paid' THEN 'free'
          WHEN s.stake_override IS NULL AND c.rate_split='per_table' THEN 'present' ELSE 'seat' END)
      FROM sessions s JOIN campaigns c ON c.id=s.campaign_id
      WHERE s.status='held' AND c.role='gm' AND coalesce(s.payment_override,c.payment_type)='paid';

      INSERT INTO money_entries(campaign,meeting,player,kind,day,unit,amount,note)
      SELECT h.campaign,h.meeting,a.player_id,'charge',h.day,h.unit,
        CASE WHEN json_extract(h.terms,'$.model')='present'
          THEN cast(round(h.amount) AS INTEGER) / count(*) OVER(PARTITION BY h.meeting)
            + (row_number() OVER(PARTITION BY h.meeting ORDER BY a.player_id)
               <= cast(round(h.amount) AS INTEGER) % count(*) OVER(PARTITION BY h.meeting))
          ELSE h.amount END,
        'Оценка по прежним правилам'
      FROM money_entries h JOIN session_attendance a ON a.session_id=h.meeting
      WHERE h.kind='held' AND a.attended=1;

      INSERT INTO money_entries(campaign,meeting,player,kind,day,unit,amount,target,note)
      SELECT h.campaign,h.meeting,h.player,'discount',h.day,h.unit,min(h.amount,round(a.amount_forgiven*100)),h.id,'Прощено до перехода'
      FROM money_entries h JOIN session_attendance a ON a.session_id=h.meeting AND a.player_id=h.player
      WHERE h.kind='charge' AND a.amount_forgiven>0;

      INSERT INTO money_entries(campaign,meeting,player,kind,day,unit,amount,note)
      SELECT c.id,s.id,a.player_id,'receipt',s.date,trim(coalesce(c.currency,'')),round(a.amount_paid*100),
        'До перехода · дата поступления неизвестна'
      FROM session_attendance a JOIN sessions s ON s.id=a.session_id JOIN campaigns c ON c.id=s.campaign_id
      WHERE c.role='gm' AND a.amount_paid<>0;

      INSERT INTO money_entries(campaign,meeting,player,kind,day,unit,amount,source,target,note)
      SELECT r.campaign,r.meeting,r.player,'allocate',r.day,r.unit,
        min(r.amount,h.amount-coalesce(d.amount,0)),r.id,h.id,'Зачёт до перехода'
      FROM money_entries r JOIN money_entries h ON h.meeting=r.meeting AND h.player=r.player AND h.kind='charge'
      LEFT JOIN money_entries d ON d.target=h.id AND d.kind='discount'
      WHERE r.kind='receipt' AND r.amount>0 AND h.amount>coalesce(d.amount,0);

      INSERT INTO money_entries(campaign,player,kind,day,unit,amount,note)
      SELECT c.id,e.player_id,'gift',e.date,trim(coalesce(c.currency,'')),round(e.amount*100),'Сверх сессий · '||coalesce(e.comment,'')
      FROM campaign_extra_payments e JOIN campaigns c ON c.id=e.campaign_id WHERE c.role='gm';
    `);
  })();
}
