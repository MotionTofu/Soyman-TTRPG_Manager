import { randomUUID } from "../utils/uuid";
export const names = {
  image: "Изображение",
  album: "Альбом",
  audio: "Аудио",
  playlist: "Плейлист",
  battle: "Боевая тема",
  effects: "Панель эффектов",
  set: "Звуковой набор",
  section: "Раздел выдачи",
  article: "Статья",
  handout: "Раздатка",
  composition: "Композиция",
  cutscene: "Катсцена",
  production: "Постановка",
  collection: "Подборка",
  variant: "Вариант изображения",
};
export type Kind = keyof typeof names;
export const editable = [
  "album",
  "playlist",
  "effects",
  "handout",
  "composition",
  "production",
  "collection",
  "variant",
] as const;
export type NewKind = (typeof editable)[number];
export type Item = {
  key: string;
  comment?: string;
  role?: string;
  state?: string;
  hidden?: boolean;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  opacity?: number;
};
export type Meta = { key: string; tags: string; folder: string; project: string; note: string; ready: boolean };
export type Card = Meta & {
  name: string;
  kind: Kind;
  version: number;
  body: string;
  secret: string;
  mode: string;
  query: string;
  exclude: string[];
  items: Item[];
  filter: string;
  zoom: number;
  motion: boolean;
  effect: string;
  states: string[];
  threshold: number;
  rule: string;
  loop: boolean;
  shuffle: boolean;
  image?: string | null;
  missing?: boolean;
  external?: boolean;
  offline?: number;
  offlineUrl?: string | null;
  role?: string;
};
export type Stored = Omit<Card, "ready" | "image" | "external" | "role" | "missing"> & { kind: NewKind };
export type Source = Pick<Card, "key" | "kind" | "name"> & Partial<Card>;
export type Binding = { meeting: number | null; board: number | null; scene: number | null; key: string };
export type Catalog = {
  scopes?: { key: string; project: string }[];
  sources: Source[];
  meetings: { id: number; date: string; title: string; campaign_id: number; campaign: string }[];
  scenes: { id: number; name: string; meeting: number }[];
  projects: { name: string; key: string; parent: string | null }[];
  boards: { id: number; name: string; scope_type: string; scope_id: number }[];
  links: Binding[];
};
export type Block = {
  type: string;
  name: string;
  width: number;
  limit: number;
  source: string;
  list: boolean;
  follow: boolean;
};
export type Layout = { name: string; blocks: Block[] };
export type Doc = {
  cards: Stored[];
  favorites: string[];
  archive: string[];
  pins: string[];
  bag: string[];
  recent: string[];
  searches: string[];
  layout: number;
  layouts: Layout[];
  project: string;
  contextLayouts: { project: string; index: number }[];
  metadata: Meta[];
  links: Binding[];
};
export type Workspace = { revision: number; document: Doc | null };
export const sections = [
  "Продолжить работу",
  "Ближайшая встреча",
  "Под рукой",
  "Активные подборки",
  "Звук",
  "Недавно добавленные",
  "Избранное",
  "Мешок",
  "Неразобранное",
  "Для вдохновения",
  "Раздатки",
  "Катсцены",
  "Постановки",
  "Представления",
  "Материалы встречи",
  "Портреты",
  "Панель эффектов",
  "Состояние файлов",
  "Сохранённый поиск",
  "Подборка",
  "Недавно открытые",
  "Альбом",
  "Быстрые переходы",
  "Микшер",
];
export function block(n: number, width = 6): Block {
  return {
    type: sections[n],
    name: "",
    width,
    limit: [0, 3, 4].includes(n) ? 3 : 6,
    source: "",
    list: [3, 4, 14].includes(n),
    follow: true,
  };
}
export function presets(): Layout[] {
  return [
    "Рабочий стол",
    "Подготовка игры",
    "Визуальная мастерская",
    "Звуковая мастерская",
    "Режиссёрская",
    "Вдохновение",
    "Минималистичная",
  ].map((name, i) => ({
    name,
    blocks: [
      [0, 1, 2, 3, 4, 5],
      [1, 14, 10, 11, 12, 3, 17],
      [0, 13, 5, 21, 10, 8],
      [4, 23, 16, 6, 5],
      [12, 11, 13, 4, 10, 3],
      [9, 21, 6, 18, 7],
      [2, 20],
    ][i].map((n, j) =>
      block(
        n,
        [
          [8, 4, 12, 6, 6, 12],
          [4, 8, 6, 6, 6, 6, 12],
          [8, 4, 12, 6, 6, 12],
          [6, 6, 12, 6, 6],
          [6, 6, 6, 6, 6, 6],
          [6, 6, 6, 6, 12],
          [12, 12],
        ][i][j],
      ),
    ),
  }));
}
export function empty(): Doc {
  return {
    cards: [],
    favorites: [],
    archive: [],
    pins: [],
    bag: [],
    recent: [],
    searches: [],
    layout: 0,
    layouts: presets(),
    project: "",
    contextLayouts: [],
    metadata: [],
    links: [],
  };
}
export function create(kind: NewKind, name = "", items: Item[] = [], project = ""): Stored {
  return {
    kind,
    key: "media:" + randomUUID(),
    version: 0,
    name,
    project,
    items,
    body: "",
    secret: "",
    note: "",
    tags: "",
    folder: "",
    mode: "",
    query: "",
    exclude: [],
    zoom: 100,
    filter: "",
    effect: "",
    motion: false,
    states: kind === "production" ? ["Начало", "Тревога", "Финал"] : [],
    rule: "",
    threshold: 4,
    loop: false,
    shuffle: false,
  };
}
export const unique = <T>(a: T[]) => Array.from(new Set(a));
export const toggle = (a: string[], k: string) => (a.includes(k) ? a.filter((x) => x !== k) : [...a, k]);
export function reorder<T>(items: T[], index: number, delta: number) {
  const result = [...items];
  if (index + delta >= 0 && index + delta < items.length) result.splice(index + delta, 0, ...result.splice(index, 1));
  return result;
}
export function matches(c: Card, query: string) {
  const norm = (s: string) => s.toLowerCase().replaceAll("ё", "е");
  const hay = norm([c.name, c.tags, c.folder, c.note, c.body, c.role, names[c.kind]].join(" "));
  return (norm(query).match(/"[^"]+"|\S+/g) || []).every((token) => {
    const word = token.replace(/^-/, "").replaceAll('"', "");
    const hit = word.startsWith("#")
      ? norm(c.tags).split(/[ ,]+/).includes(word.slice(1))
      : word.startsWith("тип:")
        ? norm(names[c.kind]).includes(word.slice(4))
        : hay.includes(word);
    return token.startsWith("-") ? !hit : hit;
  });
}
export function model(doc: Doc, cat: Catalog) {
  const meta = new Map(doc.metadata.map((x) => [x.key, x]));
  const cards = new Map<string, Card>();
  for (const s of [...doc.cards, ...cat.sources]) {
    const m = meta.get(s.key);
    const c: Card = {
      version: 0,
      project: "",
      items: [],
      body: "",
      secret: "",
      note: "",
      tags: "",
      folder: "",
      mode: "",
      query: "",
      exclude: [],
      zoom: 100,
      filter: "",
      effect: "",
      motion: false,
      states: [],
      rule: "",
      threshold: 4,
      loop: false,
      shuffle: false,
      ready: true,
      ...s,
      ...m,
    };
    cards.set(c.key, c);
  }
  const all = [...cards.values()].filter((c) => !doc.archive.includes(c.key));
  const find = (k: string) => cards.get(k);
  const resolve = (keys: string[]) => keys.map(find).filter((x): x is Card => !!x);
  const items = (c: Card | Stored): Item[] => {
    if (c.kind !== "collection" || !c.mode) return c.items;
    const list = c.mode === "auto" ? [] : c.items;
    const skip = new Set([...list.map((i) => i.key), ...c.exclude]);
    return list.concat(
      c.query.trim()
        ? all
            .filter((x) => x.kind !== "collection" && !skip.has(x.key) && matches(x, c.query))
            .map((x) => ({ key: x.key }))
        : [],
    );
  };
  function deps(keys: string[]) {
    const seen = new Set<string>(),
      todo = [...keys];
    for (const k of todo) {
      if (seen.has(k)) continue;
      seen.add(k);
      const c = find(k);
      if (c) todo.push(...items(c).map((i) => i.key));
    }
    return [...seen];
  }
  const links = [...cat.links, ...doc.links];
  const meeting = (id: number) => unique(links.filter((l) => l.meeting === id).map((l) => l.key));
  function issue(k: string) {
    const c = find(k);
    return !c
      ? "Нет карточки"
      : c.missing
        ? "Нет файла"
        : !c.ready
          ? "Проверить"
          : deps([k]).some((key) => !find(key) || find(key)?.missing || !find(key)?.ready)
            ? "Проверить состав"
            : "";
  }
  function project(c: Card, p = doc.project) {
    return (
      !p ||
      c.project === p ||
      !!cat.scopes?.some((x) => x.key === c.key && x.project === p) ||
      (!!c.project && cat.projects.some((x) => x.key === p && x.parent === c.project))
    );
  }
  return { all, find, resolve, items, deps, links, meeting, issue, project, cat, doc };
}
export type Model = ReturnType<typeof model>;
export function metaOf(c: Card): Meta {
  return { key: c.key, project: c.project, tags: c.tags, folder: c.folder, note: c.note, ready: c.ready };
}
export function sourcePath(c: Card) {
  const id = c.key.split(":")[1];
  if (c.role === "catalog") return "/media?tab=storage";
  if (c.kind === "cutscene") return "/mastering/cutscenes/" + id;
  if (c.key.startsWith("library:")) return "/mastering?entry=" + encodeURIComponent(c.key.slice(8));
  if (c.kind === "section" || c.kind === "article") return "/campaigns/" + c.project.split(":")[1] + "?tab=Выдача";
  if (c.kind === "set") return "/media?tab=sound&set=" + id;
  if (c.kind === "battle") return "/sound-console";
  if (c.kind === "audio") return "/media?tab=sound&native=1&track=" + id;
  if (c.key.startsWith("album:")) return "/media?tab=gallery&album=" + id + "&where=" + c.project;
  if (c.key.startsWith("resource:")) return "/media?tab=gallery&native=1&q=" + encodeURIComponent(c.name);
  return "";
}
