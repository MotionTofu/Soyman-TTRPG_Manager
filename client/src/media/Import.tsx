import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import { mediaUrl } from "./routes";
import { Button, Dialog, Row, Select } from "./Controls";
import type { Catalog } from "./model";

export function Import({
  catalog,
  local,
  close,
  done,
}: {
  catalog: Catalog;
  local: boolean;
  close: () => void;
  done: (keys: string[]) => void;
}) {
  const [files, choose] = useState<File[]>([]),
    [busy, wait] = useState(false),
    [tags, set] = useState(""),
    [role, assign] = useState("ambient"),
    [album, pick] = useState(""),
    [error, fail] = useState(""),
    [progress, count] = useState(0);
  const audio = (f: File) => f.type.startsWith("audio/") || /\.(mp3|wav|ogg|flac|m4a|opus)$/i.test(f.name);
  async function upload() {
    if (busy) return;
    fail("");
    wait(true);
    count(0);
    const keys: string[] = [];
    try {
      for (const f of files) {
        const form = new FormData(),
          sound = audio(f);
        form.set("name", f.name.replace(/\.[^.]+$/, "") || f.name);
        form.set("scope", "global");
        form.set("type", sound ? "link" : "image");
        form.set("category", sound ? "audio" : "image");
        form.set("file", f);
        form.set("tags", tags);
        if (!sound && album) form.set("album_id", album);
        const added = await api.post<{ id: number }>("/resources", form, { timeoutMs: 120000 });
        keys.push("resource:" + added.id);
        count(keys.length);
        if (sound) await api.put("/sounds/" + added.id, { audio_role: role });
      }
      done(keys);
    } catch (e) {
      choose(files.slice(keys.length));
      fail("Загружено · " + keys.length + ". " + String(e));
    } finally {
      wait(false);
    }
  }
  return (
    <Dialog
      title="Импорт"
      close={() => {
        if (!busy) close();
      }}
    >
      <input
        aria-label="Изображения и звуки"
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp,image/avif,audio/*"
        multiple
        disabled={busy}
        onChange={(e) => {
          choose(Array.from(e.target.files || []));
          count(0);
          fail("");
        }}
      />
      {files.some((f) => audio(f)) && (
        <label>
          Роль звуков
          <Select
            label="Роль"
            value={role}
            set={assign}
            options={[
              ["ambient", "Эмбиент"],
              ["weather", "Погода"],
              ["background", "Бэкграунд"],
              ["stinger", "Стингеры"],
            ]}
          />
        </label>
      )}
      {files.some((f) => !audio(f)) && (
        <label>
          Альбом изображений
          <Select
            label="Альбом"
            value={album}
            set={pick}
            options={[
              ["", "Без альбома"],
              ...catalog.sources.filter((c) => c.key.startsWith("album:")).map((c) => [c.key.slice(6), c.name]),
            ]}
          />
        </label>
      )}
      <label>
        Теги
        <input value={tags} onChange={(e) => set(e.target.value)} />
      </label>
      {files.map((f, i) => (
        <span key={i}>
          {f.name} · {Math.ceil(f.size / 1024)} КБ
        </span>
      ))}
      {error && <p role="alert">{error}</p>}
      <Button active disabled={busy || !files.length} onClick={() => void upload()}>
        {busy ? "Загружено · " + progress : "Импортировать · " + files.length}
      </Button>
      {!busy && (
        <Row>
          <Link className="d-btn" to={mediaUrl("gallery", "native=1&upload=1&album=loose")}>
            По ссылке
          </Link>
          {local && (
            <Link className="d-btn" to={mediaUrl("catalog")}>
              Подключить папку
            </Link>
          )}
        </Row>
      )}
    </Dialog>
  );
}
