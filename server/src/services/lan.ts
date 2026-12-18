import net from "node:net";
import os from "node:os";
import type { Server } from "node:http";
import type { Express } from "express";
import { requireAdmin } from "./auth";

function interfaces() {
  return Object.values(os.networkInterfaces()).flatMap(entries => entries ?? [])
    .filter(n => !n.internal && n.family === "IPv4" && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address))
    .map(n => n.address);
}

let listener: net.Server | undefined;
const clients = new Set<net.Socket>();
export function disableLan() {
  listener?.close();
  listener = undefined;
  for (const socket of clients) socket.destroy();
}

// Локальный порт остаётся доступен при отключении LAN. Второй вход передаёт
// соединения тому же HTTP-серверу, включая обработчик upgrade Socket.IO.
export function installLan(app: Express, http: Server) {
  const state = () => ({ addresses: interfaces(), active: listener?.address() ?? null });
  app.use("/api/lan", requireAdmin(), (req, res, next) => {
    if (req.socket.remoteAddress !== "127.0.0.1") return res.sendStatus(403);
    next();
  });
  app.get("/api/lan", (_req, res) => res.json(state()));
  app.put("/api/lan", (req, res) => {
    const address = req.body?.address;
    if (address === null) {
      disableLan();
      return res.json(state());
    }
    const local = http.address();
    if (!interfaces().includes(address) || !local || typeof local === "string") return res.sendStatus(400);
    if (listener) return res.sendStatus(409);
    const server = net.createServer(socket => {
      clients.add(socket);
      socket.once("close", () => clients.delete(socket));
      http.emit("connection", socket);
    });
    listener = server;
    server.on("error", () => {
      if (listener === server) disableLan();
      if (!res.headersSent) res.status(409).json({ error: "Не удалось открыть выбранный адрес" });
    });
    server.listen(local.port, address, () => res.json(state()));
  });
  http.once("close", disableLan);
}
