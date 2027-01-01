import { useState, type ReactNode } from "react";
import { NavIcon, type NavIconName } from "../components/NavIcons";
import { Modal } from "../components/Modal";
import { useGalleryImage } from "./galleryImages";
import { matches, names, unique, toggle, type Model, type Card, type Kind, type Binding } from "./model";
import { useResource } from "../data/hooks";
import { useSoundPreview } from "../sound/useSoundPreview";
import { useAudioOwnership } from "../sound/audioOwnership";
import type { SoundButton } from "../sound/types";
import { useAudioPlayer } from "../audioPlayer";
import { useSoundEngineOptional } from "../sound/engine";
import { openSecondWindow } from "../electronApi";

export function Row({ children }: { children: ReactNode }) {
  return <div className="mt-row">{children}</div>;
}
export function Button({
  children,
  onClick,
  active,
  disabled,
  title,
}: {
  children: ReactNode;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      className={"d-btn" + (active ? " d-btn--primary mt-active" : "")}
      onClick={onClick}
      disabled={disabled}
      title={title}
    >
      {children}
    </button>
  );
}
export function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  return (
    <Modal ariaLabel={title} wide closeOnBackdropClick={false} onClose={close} className="mt-dialog">
      <div className="mt-top">
        <h2>{title}</h2>
        <Button onClick={close}>Закрыть</Button>
      </div>
      <div className="mt-content stack">{children}</div>
    </Modal>
  );
}
export function Select({
  value,
  set,
  options,
  label,
}: {
  value: string;
  set: (v: string) => void;
  options: (string | string[])[];
  label: string;
}) {
  return (
    <select value={value} onChange={(e) => set(e.target.value)} aria-label={label}>
      {options.map((o) => {
        const [k, v] = typeof o === "string" ? [o, o] : o;
        return (
          <option key={k} value={k}>
            {v}
          </option>
        );
      })}
    </select>
  );
}
export function Project({ m, value, set }: { m: Model; value: string; set: (v: string) => void }) {
  return (
    <Select
      label="Проект"
      value={value}
      set={set}
      options={[
        ["", "Все проекты"],
        ...m.cat.projects.map((x) => [
          x.key,
          (x.key.startsWith("campaign:") ? "Кампания" : x.key.startsWith("setting:") ? "Сеттинг" : "Приключение") +
            " · " +
            x.name,
        ]),
      ]}
    />
  );
}
const icons: Record<Kind, NavIconName> = {
  image: "image",
  variant: "image",
  album: "folder",
  handout: "document",
  article: "book",
  audio: "volume",
  battle: "swords",
  set: "sliders",
  playlist: "repeatPlaylist",
  cutscene: "play",
  section: "document",
  composition: "canvas",
  production: "navCockpit",
  effects: "sliders",
  collection: "library",
};
export function Thumb({ m, c }: { m: Model; c: Card }) {
  const url = useGalleryImage(c.image || m.resolve(m.deps([c.key])).find((x) => x.image)?.image);
  return url ? (
    <img className="mt-photo" alt="" loading="lazy" src={url} />
  ) : (
    <span className={"mt-placeholder mt-" + c.kind}>
      <NavIcon name={icons[c.kind]} />
      <span>{names[c.kind]}</span>
    </span>
  );
}
export function Tile({
  m,
  c,
  open,
  list,
  checked,
  select,
}: {
  m: Model;
  c: Card;
  open: (x: Card) => void;
  list?: boolean;
  checked?: boolean;
  select?: () => void;
}) {
  const issue = m.issue(c.key);
  return (
    <article className={"mt-tile" + (list ? " mt-list" : "") + (checked ? " mt-mark" : "")}>
      <button className="mt-entry" onClick={() => open(c)} type="button">
        <Thumb m={m} c={c} />
        <span>
          <strong>{c.name}</strong>
          <small className={issue ? "mt-warn" : ""}>
            {issue ||
              [names[c.kind], c.folder || c.tags || (c.items.length ? m.items(c).length + " мат." : "")]
                .filter(Boolean)
                .join(" · ")}
          </small>
        </span>
      </button>
      {select && <input type="checkbox" checked={!!checked} aria-label={"Выбрать " + c.name} onChange={select} />}
    </article>
  );
}
export function Picker({
  m,
  close,
  apply,
  allowed,
  exclude,
}: {
  m: Model;
  close: () => void;
  apply: (ids: string[]) => void;
  allowed?: Kind[];
  exclude?: string;
}) {
  const [q, query] = useState(""),
    [mode, filter] = useState(""),
    [selection, pick] = useState<string[]>([]),
    [n, more] = useState(30);
  const list = m.all.filter(
    (c) =>
      c.key !== exclude &&
      (!allowed || allowed.includes(c.kind)) &&
      matches(c, q) &&
      (!mode ||
        (mode === "bag"
          ? m.doc.bag.includes(c.key)
          : mode === "favorites"
            ? m.doc.favorites.includes(c.key)
            : c.kind === mode)),
  );
  return (
    <Dialog title="Выбор материалов" close={close}>
      <Row>
        <input type="search" value={q} placeholder="Название или #тег" onChange={(e) => query(e.target.value)} />
        <Select
          label="Отбор"
          value={mode}
          set={filter}
          options={[
            ["", "Все материалы"],
            ["bag", "Мешок"],
            ["favorites", "Избранное"],
            ...(allowed || (Object.keys(names) as Kind[])).map((k) => [k, names[k]]),
          ]}
        />
        <Button onClick={() => apply(selection)} active disabled={!selection.length}>
          Добавить · {selection.length}
        </Button>
      </Row>
      <div className="mt-cards">
        {list.slice(0, n).map((c) => (
          <Tile
            key={c.key}
            c={c}
            m={m}
            checked={selection.includes(c.key)}
            open={() => pick(toggle(selection, c.key))}
          />
        ))}
      </div>
      {!list.length && <p>Материалов по этому запросу нет.</p>}
      {n < list.length && <Button onClick={() => more(n + 30)}>Показать ещё</Button>}
    </Dialog>
  );
}
export function Assign({
  m,
  ids,
  save,
  close,
  board,
  meeting,
}: {
  m: Model;
  ids: string[];
  save: (l: Binding[]) => void;
  close: () => void;
  board: boolean;
  meeting: number;
}) {
  const [target, set] = useState(meeting),
    [scene, setScene] = useState(0),
    [deps, expand] = useState(false);
  const keys = deps ? m.deps(ids) : ids;
  const incoming = unique(keys)
    .map((key) => ({ key, meeting: board ? null : target, scene: scene || null, board: board ? target : null }))
    .filter(
      (l) =>
        !m.links.some((x) => x.key === l.key && x.meeting === l.meeting && x.scene === l.scene && x.board === l.board),
    );
  return (
    <Dialog title={board ? "На Холст" : "Материалы встречи"} close={close}>
      <Select
        value={String(target)}
        label="Назначение"
        set={(v) => {
          set(+v);
          setScene(0);
        }}
        options={[
          ["0", board ? "Выберите доску" : "Выберите встречу"],
          ...(board
            ? m.cat.boards.map((b) => [String(b.id), b.name || "Доска №" + b.id])
            : m.cat.meetings.map((x) => [String(x.id), x.campaign + " · " + x.date + " · " + (x.title || "№" + x.id)])),
        ]}
      />
      {!board && (
        <Select
          label="Сцена"
          value={String(scene)}
          set={(v) => setScene(+v)}
          options={[
            ["0", "Вся встреча"],
            ...m.cat.scenes.filter((s) => s.meeting === target).map((s) => [String(s.id), s.name]),
          ]}
        />
      )}
      <label>
        <input type="checkbox" checked={deps} onChange={(e) => expand(e.target.checked)} /> Включить состав и
        зависимости
      </label>
      <Button active disabled={!target || !incoming.length} onClick={() => save(incoming)}>
        Добавить по ссылке · {incoming.length}
      </Button>
      {keys.map((k) => (
        <span key={k}>
          {m.find(k)?.name || k} · {m.issue(k) || "Готово"}
        </span>
      ))}
    </Dialog>
  );
}
export function Mixer() {
  const engine = useSoundEngineOptional();
  if (!engine) return null;
  return (
    <div className="stack">
      {(["master", "background", "ambient", "weather", "stinger"] as const).map((k, i) => (
        <label className="mt-row" key={k}>
          {["Общий", "Фон", "Эмбиент", "Погода", "Стингеры"][i]}
          <input
            type="range"
            min="0"
            max="1"
            step=".01"
            value={engine.state.volumes[k]}
            onChange={(e) => engine.setVolume(k, +e.target.value)}
          />
          {Math.round(100 * engine.state.volumes[k])}%
        </label>
      ))}
      <Button onClick={() => engine.setSilence(!engine.state.silence)}>
        {engine.state.silence ? "Вернуть звук" : "Тишина"}
      </Button>
    </div>
  );
}
export function Listen({ m, c, previewOnly = false }: { m: Model; c: Card; previewOnly?: boolean }) {
  const engine = useSoundEngineOptional(),
    player = useAudioPlayer();
  const sounds = useResource<SoundButton[]>("/sounds").data;
  const preview = useSoundPreview(),
    owner = useAudioOwnership();
  const [queue, set] = useState<SoundButton[]>([]);
  const trackKeys = c.kind === "playlist" || c.kind === "battle" ? c.items.map((x) => x.key) : m.deps([c.key]);
  const tracks = trackKeys
    .map((k): SoundButton | undefined => {
      if (!k.startsWith("resource:")) return;
      const id = Number(k.slice(9)),
        original = sounds?.find((x) => x.resource_id === id);
      const card = m.find(k);
      if (card?.kind !== "audio" || !card.offlineUrl) return original;
      return {
        resource_id: id,
        name: card.name,
        role: null,
        icon: null,
        icon_url: null,
        pinned: false,
        ...original,
        src: card.offlineUrl,
        missing: false,
      };
    })
    .filter((x): x is SoundButton => !!x);
  const start = (a: SoundButton[]) => {
    const [first, ...rest] = a;
    set(rest);
    if (first) preview.toggle(first);
  };
  const list = () => {
    const a = tracks.filter((x) => !x.missing && x.src);
    return c.shuffle ? [...a].sort(() => Math.random() - 0.5) : a;
  };
  function live() {
    preview.stop();
    set([]);
    if (c.kind === "set") {
      void engine?.setSet(Number(c.key.split(":")[1]));
      return;
    }
    if (c.kind === "battle") {
      engine?.enterCombat(Number(c.key.split(":")[1]));
      return;
    }
    const first = tracks[0];
    if (!first) return;
    if (c.kind === "audio" && first.role === "ambient") return engine?.playAmbient(first.resource_id);
    if (c.kind === "audio" && first.role === "weather") return engine?.playWeather(first.resource_id);
    if (c.kind === "audio" && first.role === "stinger") return engine?.fireStinger(first.resource_id);
    const songs = tracks.flatMap((t) => (t.src && !t.missing ? [{ id: t.resource_id, src: t.src, name: t.name }] : []));
    if (songs.length) {
      player.setRepeatMode(c.loop ? "playlist" : "off");
      player.setShuffleMode(c.shuffle);
      player.playPlaylist(songs);
    }
  }
  return (
    <div className="stack">
      {engine && !previewOnly && (
        <details>
          <summary>Управление звуком игры</summary>
          <Row>
            {c.kind === "effects" ? (
              tracks
                .filter((t) => t.role === "stinger")
                .map((t) => (
                  <Button
                    key={t.resource_id}
                    disabled={!!owner || t.missing}
                    onClick={() => engine.fireStinger(t.resource_id)}
                  >
                    {t.name}
                  </Button>
                ))
            ) : (
              <Button disabled={!!owner || (!list().length && c.kind !== "set")} onClick={live}>
                Запустить на пульте
              </Button>
            )}
            {c.kind === "battle" && <Button onClick={() => engine.exitCombat()}>Завершить бой</Button>}
          </Row>
          <Mixer />
        </details>
      )}
      <Row>
        {!previewOnly && <Button onClick={() => openSecondWindow("/sound-console")}>Звуковой пульт</Button>}
        {tracks.length > 1 && (
          <Button disabled={owner?.scope === "all"} onClick={() => start(list())}>
            По порядку
          </Button>
        )}
        <Button
          onClick={() => {
            set([]);
            preview.stop();
          }}
        >
          Стоп
        </Button>
        <label>
          Прослушивание{" "}
          <input
            aria-label="Громкость"
            type="range"
            min="0"
            max="1"
            step=".01"
            value={preview.volume}
            onChange={(e) => preview.setVolume(+e.target.value)}
          />
        </label>
      </Row>
      <audio
        ref={preview.audioRef}
        preload="none"
        onPause={preview.onPause}
        onVolumeChange={preview.onVolumeChange}
        onError={preview.onError}
        onEnded={() => {
          preview.stop();
          start(queue.length ? queue : c.loop ? list() : []);
        }}
      />
      <Row>
        {tracks.map((t, i) => (
          <Button
            key={i}
            active={preview.playingId === t.resource_id}
            disabled={!t.src || t.missing || owner?.scope === "all"}
            onClick={() => start([t])}
          >
            {preview.playingId === t.resource_id ? "Ⅱ " : "▶ "}
            {t.name}
          </Button>
        ))}
      </Row>
      {preview.error && <p role="alert">{preview.error}</p>}
    </div>
  );
}
