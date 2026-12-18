import { db } from "../db/db";
import { signToken, type AuthUser } from "../services/auth";

// Проверка токена требует настоящей строки пользователя даже в тестах роутеров.
export function fixtureToken(user: AuthUser) {
  if (user.playerId) db.prepare("INSERT OR IGNORE INTO players(id,name) VALUES(?,'Test')").run(user.playerId);
  db.prepare("INSERT OR IGNORE INTO users(id,username,password_hash,role,player_id,is_admin) VALUES(?,?,'test',?,?,?)")
    .run(user.id, user.username, user.role, user.playerId, Number(user.isAdmin));
  return signToken(user);
}
