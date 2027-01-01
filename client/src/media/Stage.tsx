import { useEffect, useRef, useState } from "react";
import { useCurrentUser } from "../api/currentUser";
import { randomUUID } from "../utils/uuid";
import { openPlayerDisplayWindow } from "../components/presentation/playerDisplayWindow";
import { useGalleryImage } from "./galleryImages";
import type { Layer, Frame } from "./projection";
import "./stage.css";

function LayerImage({ layer: l }: { layer: Layer }) {
  const url = useGalleryImage(l.url);
  if (!url) return null;
  return (
    <img
      alt=""
      src={url}
      className={"mt-layer mt-filter-" + l.filter}
      style={
        {
          "--mx": l.x + "%",
          "--my": l.y + "%",
          "--mw": l.width + "%",
          blockSize: l.height != null ? l.height + "%" : undefined,
          objectFit: l.height != null ? "contain" : undefined,
          "--ma": l.alpha / 100,
          "--mz": l.zoom / 100,
        } as React.CSSProperties
      }
    />
  );
}
export function Stage({ frame }: { frame: Frame }) {
  return (
    <div className={"mt-stage mt-fx-" + frame.effect + (frame.motion ? " mt-motion" : "")}>
      {frame.layers.map((l, i) => (
        <LayerImage key={l.url + i} layer={l} />
      ))}
      {frame.paper ? (
        <div className={"mt-paper mt-paper-" + frame.paper}>
          <strong>{frame.title}</strong>
          <p>{frame.text}</p>
        </div>
      ) : frame.text ? (
        <p className="mt-caption">{frame.text}</p>
      ) : null}
    </div>
  );
}
type Message = { type: "ping" | "hello" | "hide" | "show" | "bye"; id: string; frame?: Frame };
function channel(id: number) {
  return new BroadcastChannel("soyman:media-display:" + id);
}
export function MediaReceiver({ enabled }: { enabled: boolean }) {
  const { user } = useCurrentUser();
  const [frame, setFrame] = useState<Frame>();
  const id = user?.id;
  useEffect(() => {
    if (!id || !enabled || typeof BroadcastChannel === "undefined") return;
    const ch = channel(id),
      screen = new URLSearchParams(location.search).get("windowId") || randomUUID();
    const hello = () => ch.postMessage({ type: "hello", id: screen });
    ch.onmessage = ({ data: d }: { data: Message }) => {
      if (d.type === "ping") hello();
      else if (d.id === screen) {
        if (d.type === "show") setFrame(d.frame);
        if (d.type === "hide") setFrame(undefined);
      }
    };
    hello();
    const timer = setInterval(hello, 1500);
    return () => {
      clearInterval(timer);
      ch.postMessage({ type: "bye", id: screen });
      ch.close();
    };
  }, [id, enabled]);
  return enabled && frame ? (
    <div className="mt-projection">
      <Stage frame={frame} />
    </div>
  ) : null;
}
export function SendFrame({ frame }: { frame: Frame }) {
  const { user } = useCurrentUser(),
    id = user?.id;
  const [screens, setScreens] = useState<string[]>([]),
    [to, select] = useState(""),
    [error, fail] = useState("");
  const ref = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    if (!id || typeof BroadcastChannel === "undefined") return;
    const ch = channel(id),
      seen = new Map<string, number>();
    ref.current = ch;
    ch.onmessage = ({ data: d }: { data: Message }) => {
      if (d.type === "bye") seen.delete(d.id);
      else if (d.type === "hello") seen.set(d.id, Date.now());
      else return;
      setScreens([...seen.keys()]);
    };
    ch.postMessage({ type: "ping" });
    const timer = setInterval(() => {
      for (const [k, t] of seen)
        if (Date.now() - t > 5500) {
          seen.delete(k);
          setScreens([...seen.keys()]);
        }
    }, 1500);
    return () => {
      clearInterval(timer);
      ch.close();
      ref.current = null;
    };
  }, [id]);
  return (
    <div className="mt-row">
      <button
        className="d-btn"
        onClick={async () => {
          const r = await openPlayerDisplayWindow(null);
          fail(r.ok ? "" : r.reason);
        }}
      >
        Открыть экран игроков
      </button>
      <select
        aria-label="Подключённый экран"
        value={screens.includes(to) ? to : ""}
        onChange={(e) => select(e.target.value)}
      >
        <option value="">Выберите экран</option>
        {screens.map((s, i) => (
          <option key={s} value={s}>
            Экран {i + 1} · {s.slice(-5)}
          </option>
        ))}
      </select>
      <button
        className="d-btn d-btn--primary"
        disabled={!screens.includes(to)}
        onClick={() => ref.current?.postMessage({ type: "show", id: to, frame })}
      >
        Показать игрокам
      </button>
      <button
        className="d-btn"
        disabled={!screens.includes(to)}
        onClick={() => ref.current?.postMessage({ type: "hide", id: to })}
      >
        Снять показ
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
