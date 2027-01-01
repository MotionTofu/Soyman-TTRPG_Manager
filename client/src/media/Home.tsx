import { useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { block, matches, presets, reorder, sections, type Layout, type Model, type Card, type Block } from "./model";
import { Button, Dialog, Row, Select, Tile, Mixer } from "./Controls";
import { mediaUrl, MEDIA_TABS } from "./routes";

export function Home({
  m,
  open,
  meeting,
  more,
  action,
}: {
  m: Model;
  open: (x: Card) => void;
  meeting: number;
  more: (ids: string[]) => void;
  action: (n: number) => void;
}) {
  const { doc: d, cat, all } = m,
    meet = cat.meetings.find((s) => s.id === meeting),
    keys = m.meeting(meeting),
    bad = keys.filter((k) => m.issue(k));
  const [seed, shuffle] = useState(0);
  const cards = (k: number, b: Block) => {
    const group = (...kinds: string[]) => all.filter((c) => kinds.includes(c.kind));
    const src = m.find(b.source);
    switch (k) {
      case 0:
        return m.resolve(d.recent).concat(all.filter((c) => !d.recent.includes(c.key)));
      case 2:
        return m.resolve(d.pins);
      case 3:
        return group("collection");
      case 4:
      case 23:
        return group("audio", "set", "playlist");
      case 6:
        return m.resolve(d.favorites);
      case 7:
        return m.resolve(d.bag);
      case 8:
        return all.filter((c) => !c.folder && !c.tags);
      case 9:
        return all.slice(seed, seed + 1);
      case 10:
        return group("section", "handout");
      case 11:
        return group("cutscene");
      case 12:
        return group("production");
      case 13:
        return group("composition");
      case 14:
        return m.resolve(keys);
      case 15:
        return all.filter((c) => matches(c, "портрет"));
      case 16:
        return group("effects", "audio").filter((c) => c.kind === "effects" || c.role === "stinger");
      case 18:
        return all.filter((c) => matches(c, b.source));
      case 19:
      case 21:
        return src ? m.resolve(m.items(src).map((i) => i.key)) : [];
      case 20:
        return m.resolve(d.recent);
      default:
        return group("image", "variant").slice().reverse();
    }
  };
  const list = (k: number, b: Block) =>
    cards(k, b)
      .filter((c) => !d.archive.includes(c.key))
      .sort((a, c) => (b.follow ? Number(m.project(c)) - Number(m.project(a)) : 0));
  function content(k: number, b: Block, ls: Card[]): ReactNode {
    if (k === 1)
      return meet ? (
        <div className="stack">
          <small>
            {meet.campaign} · {meet.date}
          </small>
          <h3>{meet.title || "Встреча №" + meeting}</h3>
          <strong>
            Готово {keys.length - bad.length} из {keys.length}
          </strong>
          <progress value={keys.length - bad.length} max={keys.length || 1} />
          {bad.slice(0, 2).map((key) => (
            <button
              type="button"
              className="mt-warning"
              key={key}
              onClick={() => {
                const card = m.find(key);
                if (card) open(card);
                else action(17);
              }}
            >
              {m.issue(key)} · {m.find(key)?.name || key}
            </button>
          ))}
          <Row>
            <Link className="d-btn" to={"/sessions/" + meeting + "?tab=Материалы"}>
              Материалы
            </Link>
            <Link className="d-btn" to={"/sessions/" + meeting + "/live"}>
              Пульт
            </Link>
          </Row>
        </div>
      ) : (
        <p>В этом проекте нет назначенных встреч.</p>
      );
    if (k === 23) return <Mixer />;
    if (k === 17)
      return <Button onClick={() => action(17)}>Хранилище · недоступно {all.filter((c) => c.missing).length}</Button>;
    if (k === 22)
      return (
        <Row>
          {MEDIA_TABS.slice(1)
            .filter((t) => t.id !== "catalog")
            .map((t) => (
              <Link className="d-btn" key={t.id} to={mediaUrl(t.id)}>
                {t.label}
              </Link>
            ))}
        </Row>
      );
    if (!ls.length)
      return <p className="muted">{k === 2 ? "Закрепите материалы для быстрого доступа." : "Пока нет материалов"}</p>;
    return (
      <div className={b.list ? "stack" : k === 0 ? "mt-cards mt-feature" : "mt-cards mt-mini"}>
        {ls.slice(0, b.limit).map((c) => (
          <Tile key={c.key} m={m} c={c} open={open} list={b.list} />
        ))}
      </div>
    );
  }
  return (
    <div className="mt-desk">
      {d.layouts[d.layout].blocks.map((b, j) => {
        const k = sections.indexOf(b.type),
          ls = list(k, b);
        return (
          <section key={j} className="mt-block" style={{ "--span": b.width } as CSSProperties}>
            <div className="mt-strip">
              <strong>{b.name || b.type}</strong>
              {k === 2 ? (
                <button type="button" onClick={() => action(2)}>
                  + Добавить
                </button>
              ) : k === 9 ? (
                <button type="button" onClick={() => shuffle((seed + 1) % Math.max(all.length, 1))}>
                  Другое
                </button>
              ) : [4, 23].includes(k) ? (
                <button type="button" onClick={() => action(4)}>
                  Звуковой пульт ↗
                </button>
              ) : ls.length > b.limit && ![1, 22, 17].includes(k) ? (
                <button type="button" onClick={() => more(ls.map((c) => c.key))}>
                  Все →
                </button>
              ) : null}
            </div>
            <div className="mt-pad">{content(k, b, ls)}</div>
          </section>
        );
      })}
    </div>
  );
}

export function Setup({
  m,
  close,
  save,
}: {
  m: Model;
  close: () => void;
  save: (l: Layout, copy: boolean, bind: boolean) => void;
}) {
  const d = m.doc,
    [l, set] = useState(d.layouts[d.layout]),
    [copy, duplicate] = useState(false),
    [bind, tie] = useState(d.contextLayouts.some((x) => x.project === d.project && x.index === d.layout)),
    [type, choose] = useState(sections[0]);
  const blocks = (blocks: Block[]) => set({ ...l, blocks });
  function update(i: number, patch: Partial<Block>) {
    blocks(l.blocks.map((b, j) => (i === j ? { ...b, ...patch } : b)));
  }
  return (
    <Dialog title="Настроить обзор" close={close}>
      <Row>
        <input aria-label="Имя раскладки" value={l.name} onChange={(e) => set({ ...l, name: e.target.value })} />
        <Button active onClick={() => save(l, copy, bind)} disabled={!l.name.trim()}>
          Готово
        </Button>
        <Button
          onClick={() => {
            duplicate(true);
            set({ ...l, name: l.name + " · копия" });
          }}
        >
          Создать копию
        </Button>
        <Button onClick={() => blocks([])}>С чистого листа</Button>
        <Button onClick={() => set(presets()[d.layout] || presets()[0])}>Сбросить</Button>
      </Row>
      <label>
        <input type="checkbox" checked={bind} onChange={(e) => tie(e.target.checked)} /> Открывать для текущего проекта
      </label>
      <Row>
        <Select label="Вид блока" value={type} set={choose} options={sections} />
        <Button onClick={() => blocks([...l.blocks, block(sections.indexOf(type))])}>Добавить виджет</Button>
      </Row>
      {l.blocks.map((b, i) => (
        <div className="mt-item stack" key={i}>
          <Row>
            <strong>{b.type}</strong>
            <Button title="Выше" onClick={() => blocks(reorder(l.blocks, i, -1))}>
              ↑
            </Button>
            <Button title="Ниже" onClick={() => blocks(reorder(l.blocks, i, 1))}>
              ↓
            </Button>
            <Button onClick={() => blocks([...l.blocks, b])}>Дублировать</Button>
            <Button onClick={() => blocks(l.blocks.filter((_, j) => i !== j))}>Убрать</Button>
          </Row>
          <Row>
            <input placeholder="Заголовок" value={b.name} onChange={(e) => update(i, { name: e.target.value })} />
            <Select
              label="Ширина"
              value={String(b.width)}
              options={[
                ["3", "¼"],
                ["4", "⅓"],
                ["6", "½"],
                ["8", "⅔"],
                ["12", "Весь ряд"],
              ]}
              set={(v) => update(i, { width: +v })}
            />
            <Select
              label="Количество"
              value={String(b.limit)}
              options={["1", "2", "3", "4", "5", "6", "8", "12"]}
              set={(v) => update(i, { limit: +v })}
            />
            <label>
              <input type="checkbox" checked={b.list} onChange={(e) => update(i, { list: e.target.checked })} /> Списком
            </label>
            <label>
              <input type="checkbox" checked={b.follow} onChange={(e) => update(i, { follow: e.target.checked })} />{" "}
              Учитывать проект
            </label>
          </Row>
          {b.type === sections[18] && (
            <input placeholder="Запрос" value={b.source} onChange={(e) => update(i, { source: e.target.value })} />
          )}
          {[sections[19], sections[21]].includes(b.type) && (
            <Select
              value={b.source}
              label="Источник"
              set={(v) => update(i, { source: v })}
              options={[
                ["", "Выберите источник"],
                ...m.all
                  .filter((c) => c.kind === (b.type === sections[19] ? "collection" : "album"))
                  .map((c) => [c.key, c.name]),
              ]}
            />
          )}
        </div>
      ))}
    </Dialog>
  );
}
