import crypto from "node:crypto";
import { accountRole } from "@soyman/shared";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { getSigningSecret } from "./signingSecret";
import type { NextFunction, Request, Response } from "express";
import { db } from "../db/db";

// Auth is always on — local desktop and hosted deployments alike. The first
// launch with no gm account shows a one-time "create GM account" setup form
// in the client (see routes/auth.ts /status + /setup) instead of requiring
// ADMIN_USERNAME/ADMIN_PASSWORD env vars.

// Same default as storages.ts's CONFIG_DIR — the secret must survive both
// restarts and storage switches, or every restart would log everyone out.
// JWT_SECRET env still wins (hosted deployments set it explicitly).
const JWT_SECRET = getSigningSecret();

export interface AuthUser {
  id: number;
  username: string;
  role: "gm" | "player";
  playerId: number | null;
  // Права администратора — независимо от `role` (она остаётся "gm", то есть
  // обычный мастерский доступ у такого аккаунта тоже есть). Единственное, что
  // закрыто этим флагом, — смена роли у чужих учёток. Флаг получает первый
  // мастер, заведённый первым запуском (см. POST /auth/setup).
  isAdmin: boolean;
  tokenVersion: number;
  jti?: string;
  exp?: number;
  trusted?: boolean;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

function profileId() {
  return crypto.createHash("sha256").update(db.name).digest("hex");
}

export function signToken(user: AuthUser, options: { remember?: boolean; label?: string } = {}): string {
  const trusted = options.remember === true;
  const jti = crypto.randomUUID();
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + (trusted ? 30 * 86400 : 12 * 3600);
  db.prepare("DELETE FROM login_devices WHERE expires <= unixepoch()").run();
  db.prepare("INSERT INTO login_devices(id,user_id,expires,label,trusted,version) VALUES(?,?,?,?,?,?)")
    .run(jti, user.id, exp, options.label?.slice(0,160) || "SoyMan", Number(trusted), user.tokenVersion);
  return jwt.sign({ ...user, jti, iat, exp, trusted, profile: profileId() }, JWT_SECRET);
}

// Старые бессрочные пропуска требуют повторного входа. Удаление пользователя,
// смена профиля и недоступная база всегда закрывают доступ.
export function verifyToken(token: string): AuthUser | null {
  try {
    const payload = jwt.verify(token, JWT_SECRET) as AuthUser & { profile: string };
    if (payload.profile !== profileId() || !payload.jti || !payload.exp || !accountRole(payload.role)) return null;
    const valid = db.prepare(
      "SELECT 1 FROM users u JOIN login_devices d ON d.user_id=u.id " +
      "WHERE d.id=? AND d.expires>unixepoch() AND u.id=? AND u.username=? AND u.role=? " +
      "AND u.player_id IS ? AND u.is_admin=? AND u.token_version=? AND d.version=u.token_version"
    ).get(payload.jti, payload.id, payload.username, payload.role, payload.playerId, Number(payload.isAdmin), payload.tokenVersion);
    return valid ? payload : null;
  } catch {
    return null;
  }
}

// Reads the bearer token (if any) and attaches req.user — never rejects on
// its own, so it can also be used where auth is optional. requireAuth below
// is what actually enforces a role.
export function attachUser(req: AuthedRequest, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) {
    const user = verifyToken(header.slice("Bearer ".length));
    if (user) req.user = user;
  }
  next();
}

// role omitted = any authenticated user; role='gm'|'player' = that role only.
export function requireAuth(role?: "gm" | "player") {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ error: "authentication required" });
    if (role && req.user.role !== role) return res.status(403).json({ error: "forbidden" });
    next();
  };
}

// Gates the "change another account's role" endpoint — narrower than
// requireAuth("gm"), since every gm account can already do everything else a
// gm can do, but only the seeded admin/admin account can hand out the gm
// label itself.
export function requireAdmin() {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ error: "authentication required" });
    if (!req.user.isAdmin) return res.status(403).json({ error: "forbidden" });
    next();
  };
}

// Whether the one-time first-run setup is still needed (no gm account yet).
// Exposed via GET /api/auth/status so the client can show the "create GM
// account" form instead of a login form no one could pass.
export function needsSetup(): boolean {
  return !db.prepare("SELECT id FROM users WHERE role = 'gm'").get();
}

// Called once at startup. Headless/hosted deployments can still seed the
// first GM login from ADMIN_USERNAME/ADMIN_PASSWORD env vars; interactive
// installs go through the client's first-run setup screen instead (see
// routes/auth.ts POST /setup). No-op once a gm account exists.
export async function bootstrapGmAccount(): Promise<void> {
  if (!needsSetup()) return;
  const username = process.env.ADMIN_USERNAME;
  const password = process.env.ADMIN_PASSWORD;
  if (!username || !password) return;
  const passwordHash = await hashPassword(password);
  // Права администратора — этой же учётке: она первая и единственная, и
  // отдельного аккаунта с известным паролем в приложении больше нет.
  db.prepare(
    "INSERT INTO users (username, password_hash, role, is_admin) VALUES (?, ?, 'gm', 1)"
  ).run(username, passwordHash);
  console.log(`[auth] Bootstrapped gm account "${username}".`);
}
