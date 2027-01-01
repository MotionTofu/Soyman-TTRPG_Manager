import type { LibraryBook } from "../../components/mastering/libraryTypes";
import type { Resource } from "../../types";
export const root = "/book-library/workspace";
import { randomUUID } from "../../utils/uuid";
export const uid = () => "l" + randomUUID();
export type Block = { id: string; kind: string; label: string; value: string };
export type Snapshot = { key: string; version: number; blocks?: Block[]; page?: number; source?: string };
export type Card = Snapshot & {
  name: string;
  kind: string;
  text: string;
  url?: string;
  comment?: string;
  color?: string;
  archived?: boolean;
};
export type Entry = Card & {
  book?: LibraryBook;
  resource?: Resource;
  origin?: boolean;
  tags: string[];
  scope: string;
  fav: boolean;
  shelf: number | null;
};
export type Meta = {
  tags?: string[];
  shelf?: number | null;
  fav?: boolean;
  alias?: string;
  scope?: string;
  kind?: string;
  files?: string[];
};
export type Filter = {
  q: string;
  kind: string;
  tags: string;
  mode: string;
  scope?: string;
  only?: boolean;
  fav?: boolean;
};
export type Collection = {
  id: string;
  name: string;
  mode: string;
  ids: string[];
  exclude: string[];
  done: string[];
  filter: Filter;
  sections: string[];
  section: Record<string, string>;
  comments: Record<string, string>;
  archived?: boolean;
  pinned?: boolean;
};
export type Widget = {
  name: string;
  width: number;
  count: number;
  title: string;
  view: string;
  source: string;
  query: string;
};
export type Layout = { name: string; blocks: Widget[] };
export type Desk = {
  cards: Card[];
  meta: Record<string, Meta>;
  sets: Collection[];
  quick: string[];
  queue: string[];
  inbox: string[];
  recent: string[];
  searches: (Filter & { name: string })[];
  layouts: Layout[];
  layout: number;
  scope: string;
  view: string;
  session: number | null;
  memo: string;
  compare: string[];
};
export type Response = { revision: number; document: Desk | null };
export type SourceNote = { id: string; source: string; quote: string; body: string; page: number | null };
export type Meeting = {
  id: number;
  title: string | null;
  date: string;
  status: string;
  live_mode: string | null;
  campaign_id: number;
  campaign: string;
};
export type Sources = {
  meetings: Meeting[];
  notes: SourceNote[];
  adventures?: { id: number; name: string; setting: string }[];
};
export const views = ["Обложки", "Карточки", "Список"];
export const names = [
  "Продолжить работу",
  "Ближайшая встреча",
  "Под рукой",
  "Активные подборки",
  "Последние заметки",
  "Тетради в работе",
  "Недавно открытые",
  "Недавно добавленные",
  "Избранное",
  "Хочу прочитать",
  "Книжная полка",
  "Быстрая заметка",
  "Неразобранное",
  "Памятки",
  "Материалы кампании",
  "Мешок",
  "Может пригодиться",
  "Для вдохновения",
  "Подборка",
  "Сохранённый поиск",
  "Упражнения",
  "Цитаты",
  "Генераторы",
  "Материалы приключения",
  "Материалы сеттинга",
  "Подраздел",
  "Быстрые переходы",
  "Рабочее пространство",
];
export function widget(i: number, width = 6): Widget {
  return {
    name: names[i],
    title: "",
    width,
    count: [3, 5, 8, 3, 4, 4][i] || 6,
    view: [6, 7, 8, 9, 10].includes(i) ? views[0] : views[2],
    source: "",
    query: "",
  };
}
export const presets = () =>
  ["Рабочий стол", "Читальный зал", "Подготовка игры", "Изучение", "Минималистичная"].map((name, i) => ({
    name,
    blocks: [
      [0, 1, 2, 3, 4, 5, 6, 7],
      [0, 9, 8, 10, 7],
      [1, 2, 14, 3, 13, 11, 15, 4, 16],
      [0, 20, 3, 5, 4, 21, 9, 6],
      [0, 2, 6],
    ][i].map((k, j) => widget(k, [[4, 2, 6, 6, 3, 3], [], [4, 2, 6, 3, 3, 3, 3], [4, 2, 6, 3, 3, 3, 3], []][i][j])),
  }));
export function initial(): Desk {
  return {
    cards: [],
    meta: {},
    sets: [],
    quick: [],
    queue: [],
    recent: [],
    inbox: [],
    searches: [],
    layouts: presets(),
    layout: 0,
    scope: "",
    view: views[0],
    session: null,
    memo: "",
    compare: [],
  };
}
export const blank = (): Filter => ({ q: "", kind: "", tags: "", mode: "Любой" });
export const split = (s: string) =>
  Array.from(
    new Set(
      s
        .split(/[,;\n]+/)
        .map((x) => x.trim().replace(/^#/, ""))
        .filter(Boolean),
    ),
  );
export const flip = (a: string[], k: string) => (a.includes(k) ? a.filter((x) => x !== k) : [k, ...a]);
export const normalize = (s: string) => s.toLocaleLowerCase("ru").replace(/ё/g, "е");
export function match(d: Entry, f: Filter) {
  const text = normalize(
    [
      d.name,
      d.text,
      d.comment,
      d.kind,
      d.book?.system_name,
      d.book?.section_name,
      d.tags.join(" "),
      d.blocks?.map((b) => b.label + " " + b.value).join(" "),
    ].join(" "),
  );
  const tokens = normalize(f.q).match(/"[^"]+"|\S+/g) || [];
  const tags = d.tags.map(normalize),
    wanted = split(normalize(f.tags)),
    has = (k: string) => tags.includes(k);
  return (
    (!f.kind || d.kind === f.kind) &&
    (!f.only || !f.scope || d.scope === f.scope) &&
    (!f.fav || d.fav) &&
    (!wanted.length ||
      (f.mode === "Все" ? wanted.every(has) : f.mode === "Кроме" ? !wanted.some(has) : wanted.some(has))) &&
    tokens.every((t) =>
      t.startsWith("#")
        ? has(t.slice(1))
        : t.startsWith("-")
          ? !text.includes(t.slice(1))
          : text.includes(t.replaceAll('"', "")),
    )
  );
}
export function collect(c: Collection, entries: Entry[]) {
  const auto = c.mode === "Ручная" ? [] : entries.filter((e) => match(e, c.filter)).map((e) => e.key);
  return [...new Set([...c.ids, ...auto])].filter((k) => !c.exclude.includes(k));
}
export const kindList = [
  "Книга",
  "Статья",
  "Заметка",
  "Памятка",
  "Ссылка",
  "Документ",
  "Тетрадь",
  "Предмет",
  "Закладка",
  "Цитата",
  "Выделение",
  "Комментарий",
];
export const isNote = (d: Entry) => ["Заметка", "Цитата", "Комментарий", "Выделение", "Закладка"].includes(d.kind);
export function snapshot(d: Entry): Snapshot {
  return { key: d.key, version: d.version, source: d.source, page: d.page, blocks: d.blocks };
}
export const newCard = (kind: string): Card => ({ key: uid(), kind, name: "", version: 0, text: "" });
export const meetingName = (s: Meeting) => [s.campaign, s.date, s.title].filter(Boolean).join(" · ");
