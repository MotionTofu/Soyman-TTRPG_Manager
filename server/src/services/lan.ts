import net from "node:net";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import type { Server } from "node:http";
import type { Express } from "express";
import { requireAdmin, needsSetup } from "./auth";
import { getActiveStorage } from "./storages";

function interfaces() {
  return Object.values(os.networkInterfaces()).flatMap(entries => entries ?? [])
    .filter(n => !n.internal && n.family === "IPv4" && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address))
    .map(n => n.address);
}

let listener: net.Server | undefined;
const clients = new Set<net.Socket>();
const preference = () => path.join(process.env.CONFIG_DIR || path.join(__dirname,"../../config"),"lan.json");
let persistent = false;
export function activeLan() {
  const current = listener?.address();
  return current && typeof current !== "string" ? current : null;
}
export function disableLan() {
  listener?.close();
  listener = undefined;
  persistent = false;
  for (const socket of clients) socket.destroy();
}

export function forgetLan() {
  disableLan();
  try { fs.rmSync(preference(), { force: true }); return true; }
  catch { console.warn("Проверьте права на lan.json перед перезапуском"); return false; }
}

// Разрешение принадлежит установке и профилю. Ни архив, ни перенос базы
// не должны открывать порт. При исчезновении адреса другой не выбирается.
export function installLan(app: Express, http: Server) {
  const state = () => ({ addresses: interfaces(), active: activeLan(), persistent });
  function connect(address: string, remember: boolean, done: (ok:boolean)=>void) {
    const local = http.address();
    if (!interfaces().includes(address) || !local || typeof local === "string" || listener || needsSetup()) return done(false);
    const profile = getActiveStorage().id;
    const server = net.createServer(socket => {
      if (server !== listener) return socket.destroy();
      clients.add(socket);
      socket.once("close", () => clients.delete(socket));
      http.emit("connection", socket);
    });
    listener = server;
    server.on("error", () => {
      if (listener === server) disableLan();
      done(false);
    });
    server.listen(local.port, address, () => {
      try {
        if (listener !== server || getActiveStorage().id !== profile) return done(false);
        if (remember) fs.writeFileSync(preference(),JSON.stringify({profile,address}),{mode:0o600});
        else fs.rmSync(preference(),{force:true});
        persistent = remember;
        done(true);
      } catch { disableLan(); done(false); }
    });
  }
  http.once("listening", () => {
    try {
      if (process.env.SOYMAN_CONTAINER_LISTEN === "1" || !fs.existsSync(preference())) return;
      const saved = JSON.parse(fs.readFileSync(preference(),"utf8"));
      if (saved.profile === getActiveStorage().id)
        connect(saved.address,true,ok=>{ if (!ok) console.warn("Сохранённый адрес LAN недоступен"); });
    } catch { console.warn("Не удалось восстановить разрешение LAN"); }
  });
  app.use("/api/lan", requireAdmin(), (req, res, next) => {
    if (req.socket.remoteAddress !== "127.0.0.1" || req.get("x-forwarded-for") || req.get("forwarded")) return res.sendStatus(403);
    next();
  });
  app.get("/api/lan", (_req, res) => res.json(state()));
  app.put("/api/lan", (req, res) => {
    const address = req.body?.address;
    if (address === null) {
      if (!forgetLan()) return res.status(500).json({error:"LAN отключена до перезапуска. Удалите lan.json вручную."});
      return res.json(state());
    }
    if (!interfaces().includes(address)) return res.sendStatus(400);
    connect(address,req.body.persistent===true,ok=>{
      if (res.headersSent) return;
      if (ok) res.json(state());
      else res.status(409).json({error:"Не удалось открыть выбранный адрес"});
    });
  });
  http.once("close", disableLan);
}
