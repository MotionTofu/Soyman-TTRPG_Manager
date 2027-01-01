import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import { useResource } from "../data/hooks";
import { randomUUID } from "../utils/uuid";
import type { Envelope, Publication, Handout } from "../pages/session/profile";
import { getAuthToken } from "../api/client";
import { useGalleryImage } from "./galleryImages";
import type { Layer } from "./projection";
import { names, metaOf, sourcePath, type Card, type Model, type Stored, type Meta, type Binding } from "./model";
import { Button, Dialog, Listen, Row, Select, Project, Tile } from "./Controls";
import { Stage, SendFrame } from "./Stage";
import { projectFrame } from "./projection";

async function snapshot(layer: Layer) {
  if (!layer.url.startsWith("/files/")) throw Error("Сначала поместите изображение в хранилище.");
  const res = await fetch(layer.url, { headers: { Authorization: "Bearer " + getAuthToken() }, redirect: "error" });
  if (!res.ok) throw Error("Изображение недоступно");
  const bitmap = await createImageBitmap(await res.blob());
  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("Не удалось создать снимок");
    ctx.filter =
      layer.filter === "mono"
        ? "grayscale(1)"
        : layer.filter === "old"
          ? "sepia(0.75)"
          : layer.filter === "night"
            ? "brightness(0.62) saturate(0.72) hue-rotate(15deg)"
            : "none";
    const zoom = layer.zoom / 100;
    ctx.drawImage(
      bitmap,
      (canvas.width * (1 - zoom)) / 2,
      (canvas.height * (1 - zoom)) / 2,
      canvas.width * zoom,
      canvas.height * zoom,
    );
    return canvas.toDataURL("image/webp", 0.82);
  } finally {
    bitmap.close();
  }
}
function Illustration({
  layer,
  index,
  chosen,
  busy,
  toggle,
}: {
  layer: Layer;
  index: number;
  chosen?: string;
  busy: boolean;
  toggle: () => void;
}) {
  const url = useGalleryImage(layer.url);
  return (
    <label>
      <input type="checkbox" checked={!!chosen} disabled={busy || !layer.url.startsWith("/files/")} onChange={toggle} />
      Иллюстрация {index + 1} {url && <img src={chosen || url} width="100" alt="" />}
      {!layer.url.startsWith("/files/") && " · сначала скопируйте в хранилище"}
    </label>
  );
}
function Publish({ c, meeting, close, m }: { m: Model; c: Card; meeting: number; close: () => void }) {
  const [id, set] = useState(meeting),
    [reveal, show] = useState(false),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const [images, choose] = useState<Record<number, string>>({});
  const layers = projectFrame(m, c).layers;
  const path = "/sessions/" + id + "/profile",
    query = useResource<Envelope>(id ? path : null);
  const pub = query.data?.publication,
    text = [c.body, reveal ? c.secret : ""].filter(Boolean).join("\n\n");
  const key = "media-" + c.key;
  const design = { paper: c.mode || "letter", images: Object.values(images) };
  async function toggleImage(i: number) {
    if (images[i]) {
      const next = { ...images };
      delete next[i];
      choose(next);
      return;
    }
    wait(true);
    fail("");
    try {
      choose({ ...images, [i]: await snapshot(layers[i]) });
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  async function publish(revoke = false) {
    if (!pub || busy) return;
    wait(true);
    try {
      const materials: Handout[] = pub.materials.filter((x) => x.id !== key);
      if (!revoke) materials.push({ id: key, name: c.name, text, design });
      await api.put<Publication>(path + "/publication", { revision: pub.revision, recap: pub.recap, materials });
      query.reload();
      close();
    } catch (e) {
      fail(String(e));
      query.reload();
    } finally {
      wait(false);
    }
  }
  return (
    <Dialog title="Публикация для игроков" close={close}>
      <Select
        label="Встреча"
        value={String(id)}
        set={(v) => set(+v)}
        options={[
          ["0", "Выберите встречу"],
          ...m.cat.meetings.map((x) => [String(x.id), x.campaign + " · " + x.date + " · " + (x.title || x.id)]),
        ]}
      />
      <section className={"mt-published mt-paper-" + design.paper}>
        <strong>{c.name}</strong>
        <p className="prewrap">{text}</p>
        {design.images.map((image, i) => (
          <img key={i} src={image} alt={c.name} />
        ))}
      </section>
      {layers.map((layer, i) => (
        <Illustration
          layer={layer}
          key={i}
          index={i}
          chosen={images[i]}
          busy={busy}
          toggle={() => void toggleImage(i)}
        />
      ))}
      {c.secret && (
        <label>
          <input type="checkbox" checked={reveal} onChange={(e) => show(e.target.checked)} /> Включить скрытый фрагмент
        </label>
      )}
      <p>Игроки с доступом к встрече увидят снимок выше. Оригиналы и заметки Мастера останутся в Медиатеке.</p>
      <Row>
        <Button
          active
          disabled={!pub || busy || (!text.trim() && !design.images.length)}
          onClick={() => void publish()}
        >
          Подтвердить публикацию
        </Button>
        {pub?.materials.some((x) => x.id === key) && (
          <Button disabled={busy} onClick={() => void publish(true)}>
            Отозвать публикацию
          </Button>
        )}
      </Row>
      {(error || query.error) && <p role="alert">{error || query.error}</p>}
    </Dialog>
  );
}
type Props = {
  m: Model;
  c: Card;
  meeting: number;
  open: (x: Card) => void;
  close: () => void;
  edit: (c: Stored) => void;
  saveMeta: (x: Meta) => void;
  act: (s: string, keys: string[]) => void;
  unlink: (l: Binding) => void;
  error: string;
};
export function Detail({ m, c, meeting, open, close, edit, saveMeta, act, unlink, error }: Props) {
  const [meta, set] = useState(metaOf(c)),
    [versions, history] = useState(false),
    [publish, release] = useState(false),
    [state, select] = useState(c.states[0] || ""),
    [reveal, show] = useState(false),
    [clock, count] = useState(0),
    [trial, test] = useState(false),
    [paused, pause] = useState(false),
    [log, record] = useState<string[]>([]),
    [index, slide] = useState(0),
    [info, details] = useState(false),
    [view, mode] = useState("Список");
  const stored = m.doc.cards.find((x) => x.key === c.key),
    own = stored && { ...stored, tags: c.tags, folder: c.folder, project: c.project, note: c.note },
    items = m.items(c),
    refs = m.all.filter((x) => x.key !== c.key && m.items(x).some((i) => i.key === c.key)),
    path = sourcePath(c);
  const past = useResource<Stored[]>(versions ? "/media/versions/" + c.key : null);
  const boardUrl = (id: number | null) => {
    const b = m.cat.boards.find((x) => x.id === id);
    return (
      "/canvas?" +
      (b?.scope_type === "free" ? "free_id=" : b?.scope_type === "arc" ? "arc=" : "view=map&" + b?.scope_type + "=") +
      (b?.scope_id || id)
    );
  };
  const entry = items[index] && m.find(items[index].key);
  const album = c.kind === "album";
  const visual = ["album", "image", "variant", "handout", "production", "composition"].includes(c.kind);
  const audio = ["audio", "battle", "set", "effects", "playlist"].includes(c.kind);
  const frame = projectFrame(m, album && entry ? entry : c, state, reveal);
  const actOne = (a: string) => act(a, [c.key]);
  const next = c.states[c.states.indexOf(state) + 1];
  const change = (x: string) => {
    select(x);
    record((a) => [x, ...a]);
  };
  const automatic = (n: number) => {
    count(n);
    record((a) => ["Часы · " + n, ...a]);
    if (n >= c.threshold && clock < c.threshold && next && c.rule === "auto") change(next);
  };
  return (
    <Dialog title={c.name} close={close}>
      {error && <p role="alert">{error}</p>}
      {!trial && <Row>
        <strong>
          {names[c.kind]} · {m.issue(c.key) || "Готово"}
        </strong>
        {own && (
          <Button active onClick={() => edit(own)}>
            Изменить
          </Button>
        )}
        {path && (
          <Link className="d-btn" to={path}>
            Открыть источник ↗
          </Link>
        )}
        {c.kind === "image" && <Button onClick={() => actOne("variant")}>Создать вариант</Button>}
        {own && (
          <Button onClick={() => edit({ ...own, key: "media:" + randomUUID(), version: 0, name: c.name + " · копия" })}>
            Копия
          </Button>
        )}
        <Button onClick={() => actOne("favorites")} active={m.doc.favorites.includes(c.key)}>
          ★ Избранное
        </Button>
        <Button onClick={() => actOne("pins")} active={m.doc.pins.includes(c.key)}>
          Под рукой
        </Button>
        <Button onClick={() => actOne("bag")} active={m.doc.bag.includes(c.key)}>
          Мешок
        </Button>
      </Row>}
      {visual && (
        <>
          <Stage frame={frame} />
          <Row>
            {album && items.length > 0 && (
              <>
                <Button onClick={() => slide((index + items.length - 1) % items.length)}>←</Button>
                {index + 1} / {items.length}
                <Button onClick={() => slide((index + 1) % items.length)}>→</Button>
              </>
            )}
            {c.states.map((s) => (
              <Button key={s} disabled={paused} active={s === state} onClick={() => change(s)}>
                {s}
              </Button>
            ))}
            {c.secret && <Button onClick={() => show(!reveal)}>{reveal ? "Скрыть часть" : "Открыть фрагмент"}</Button>}
            {c.kind === "production" && (
              <Button
                active={trial}
                onClick={() => {
                  test(!trial);
                  select(c.states[0] || "");
                  record([]);
                  count(0);
                  pause(false);
                }}
              >
                {trial ? "Завершить прогон" : "Пробный прогон"}
              </Button>
            )}
          </Row>
          {trial ? (
            <div className="mt-item stack">
              <strong>Изолированный прогон · часы {clock}/6</strong>
              <Row>
                {[0, 1, 2, 3, 4, 5, 6].map((n) => (
                  <Button key={n} disabled={paused} active={clock === n} onClick={() => automatic(n)}>
                    {n}
                  </Button>
                ))}
                <Button onClick={() => pause(!paused)}>{paused ? "Продолжить" : "Пауза"}</Button>
                {clock >= c.threshold && next && c.rule === "ask" && (
                  <Button disabled={paused} onClick={() => change(next)}>
                    Перейти · {next}
                  </Button>
                )}
              </Row>
              {log.slice(0, 5).join(" · ")}
            </div>
          ) : (
            <SendFrame frame={frame} />
          )}
        </>
      )}
      {audio && <Listen m={m} c={c} />}
      {c.kind === "production" &&
        !paused &&
        items
          .filter((i) => !i.hidden && (!i.state || i.state === state))
          .map((i) => m.find(i.key))
          .filter((x): x is Card => !!x && ["set", "audio", "playlist", "battle", "effects"].includes(x.kind))
          .map((x, i) => (
            <details key={i}>
              <summary>{x.name}</summary>
              <Listen m={m} c={x} previewOnly={trial} />
            </details>
          ))}
      {!visual && c.body && <p className="prewrap">{c.body}</p>}
      {c.note && <p className="prewrap">Только Мастеру · {c.note}</p>}
      {!trial && (
        <Row>
          <Button active onClick={() => actOne("meeting")}>
            На встречу
          </Button>
          <Button onClick={() => actOne("board")}>На Холст</Button>
          <Button onClick={() => actOne("collection")}>В подборку</Button>
          {c.kind === "handout" && <Button onClick={() => release(true)}>Публикация</Button>}
          {c.kind === "collection" && items.length > 0 && (
            <Button
              onClick={() =>
                act(
                  "meeting",
                  items.map((i) => i.key),
                )
              }
            >
              Всю подборку на встречу
            </Button>
          )}
          <Button onClick={() => saveMeta({ ...meta, ready: !c.ready })}>
            {c.ready ? "Вернуть в работу" : "Отметить готовым"}
          </Button>
        </Row>
      )}
      {items.length > 0 && (
        <>
          <Row>
            <strong>Состав · {items.length}</strong>
            <Select label="Представление" value={view} set={mode} options={["Список", "Галерея", "Подготовка"]} />
          </Row>
          <div className={view === "Галерея" ? "mt-cards" : "stack"}>
            {items.map((item, i) => {
              const x = m.find(item.key);
              if (!x) return <p key={i}>Недоступно · {item.key}</p>;
              if (trial && (item.hidden || (item.state && item.state !== state))) return null;
              return (
                <div key={i}>
                  <Tile
                    m={m}
                    c={x}
                    list={view !== "Галерея"}
                    open={trial ? () => record((a) => ["Реплика · " + x.name, ...a]) : open}
                  />
                  {item.comment && <p>{item.comment}</p>}
                  {view === "Подготовка" && !trial && (
                    <Button onClick={() => act("meeting", [x.key])}>На встречу</Button>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
      {!trial && (
        <>
          <Row>
            <Button onClick={() => details(!info)}>Сведения и теги</Button>
            {own && <Button onClick={() => history(!versions)}>Версии · {own.version}</Button>}
            <Button onClick={() => actOne("archive")}>
              {m.doc.archive.includes(c.key) ? "Вернуть" : "В архив Медиатеки"}
            </Button>
          </Row>
          {info && (
            <div className="stack">
              <Project m={m} value={meta.project} set={(project) => set({ ...meta, project })} />
              <label>
                Теги
                <input value={meta.tags} onChange={(e) => set({ ...meta, tags: e.target.value })} />
              </label>
              <label>
                Папка
                <input value={meta.folder} onChange={(e) => set({ ...meta, folder: e.target.value })} />
              </label>
              <label>
                Личная заметка
                <textarea value={meta.note} onChange={(e) => set({ ...meta, note: e.target.value })} />
              </label>
              <Button onClick={() => saveMeta(meta)}>Сохранить сведения</Button>
            </div>
          )}
          {versions &&
            past.data?.map((x) => (
              <Row key={x.version}>
                <span>
                  №{x.version} · {x.name}
                </span>
                {x.version !== c.version && (
                  <Button onClick={() => edit({ ...x, version: c.version })}>Открыть для восстановления</Button>
                )}
              </Row>
            ))}
          <details>
            <summary>Где используется</summary>
            <Row>
              {refs.map((r) => (
                <Button key={r.key} onClick={() => open(r)}>
                  {r.name}
                </Button>
              ))}
            </Row>
            {m.links
              .filter((l) => l.key === c.key)
              .map((l, i) => (
                <Row key={i}>
                  {l.meeting ? (
                    <Link to={"/sessions/" + l.meeting + "?tab=Материалы"}>
                      {m.cat.meetings.find((s) => s.id === l.meeting)?.title || "Встреча №" + l.meeting} ·{" "}
                      {m.cat.scenes.find((s) => s.id === l.scene)?.name || "Вся встреча"}
                    </Link>
                  ) : (
                    <Link to={boardUrl(l.board)}>
                      {m.cat.boards.find((b) => b.id === l.board)?.name || "Доска №" + l.board}
                    </Link>
                  )}
                  {m.doc.links.includes(l) && <Button onClick={() => unlink(l)}>Отвязать</Button>}
                </Row>
              ))}
          </details>
        </>
      )}
      {publish && <Publish m={m} c={c} meeting={meeting} close={() => release(false)} />}
    </Dialog>
  );
}
