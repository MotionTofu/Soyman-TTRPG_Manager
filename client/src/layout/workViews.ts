export interface WorkView {
  path: string;
  object: string;
  label: string;
  top: number;
}

const sections: Record<string, string> = {
  sessions: "Встреча", campaigns: "Кампания", scenes: "Сцена", locations: "Локация",
  settings: "Сеттинг", workbooks: "Тетрадь", library: "Библиотека", mastering: "Книги",
  media: "Медиатека", canvas: "Холст", graph: "Связи", maps: "Карты", beings: "Существо",
  adventures: "Приключение", artifacts: "Артефакт", communities: "Сообщество", workbench: "Верстак",
};

export function describeView(path: string): WorkView | null {
  const [base, query] = path.split("?");
  if (base === "/") return { path, object: "/", label: "Главная", top: 0 };
  const match = /^\/([a-z]+)(?:\/(\d+|world|adventures))?(\/live)?$/.exec(base);
  if (!match || !Object.hasOwn(sections, match[1]) || (match[3] && match[1] !== "sessions")) return null;
  const [, section, id, live] = match;
  const params = new URLSearchParams(query);
  const object = "/" + section + (id ? "/" + id : "");
  const title = live ? "Пульт" : sections[section];
  const titles: Record<string,string> = { overview:"Обзор",sound:"Звук",handouts:"Раздатки",views:"Представления",cutscenes:"Катсцены",productions:"Постановки",collections:"Подборки",storage:"Хранилище",catalog: "Каталог", workbooks: "Тетради", gallery: "Галерея", audio: "Звук", books: "Книги" };
  const tab = params.get("tab");
  const detail = tab ? (Object.hasOwn(titles, tab) ? titles[tab] : tab)
    : params.has("sheet") ? "Лист " + params.get("sheet")
    : params.has("free_id") ? "Доска " + params.get("free_id") : null;
  return { path, object, label: title + (id && Number(id) ? " №" + id : "") + (detail ? " · " + detail : ""), top: 0 };
}

// Один объект может быть открыт на разных вкладках досье или листах тетради.
export function visit(views: WorkView[], next: WorkView) {
  const existing = views.find(v => v.path === next.path);
  const rest = views.filter(v => v.path !== next.path);
  if (rest.length >= 12) {
    const index = rest.findIndex(v => !v.object.startsWith("/sessions/"));
    rest.splice(Math.max(0, index), 1);
  }
  return [existing ?? next, ...rest];
}
