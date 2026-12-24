/**
 * Места, которые судят барьеры каркаса — карточки (`check-entity-page.mjs`)
 * и списка (`check-list.mjs`).
 *
 * Метка у них общая — «каркас в обход намеренно», — и поэтому каждый барьер
 * обязан видеть места соседа: иначе причина, написанная для `<h1>` карточки,
 * прощала бы скелет списка строкой ниже, и наоборот. Места соседа обрывают
 * окно поиска метки (см. `reasonsFor` в `excuse.mjs`), но не судятся.
 *
 * Новое правило любого из двух барьеров заводится здесь — тогда второй
 * увидит его сам.
 */
export const FRAME_PLACES = {
  tabs: /className="tabs"/g,
  h1: /<h1[\s>]/g,
  toolbar: /className="res-toolbar"/g,
  errorCard: /3px solid var\(--status-cancelled\)/g,
  skeleton: /search-skeleton-pulse/g,
};

/** Все места каркаса в файле — как обрывы окна, без суждения. */
export function frameStops(text) {
  const stops = [];
  for (const re of Object.values(FRAME_PLACES)) {
    re.lastIndex = 0;
    for (let m; (m = re.exec(text)); ) stops.push({ index: m.index, stop: true });
  }
  return stops;
}

/** Первая вкладка по словарю: вместилище — «Обзор», сущность — «Досье».
 *  Ключи — для страниц, где вкладка задана ключом, а подпись отдельно. */
const DEFAULT_TABS = new Set(["Обзор", "Досье", "overview", "about"]);

/** Имена, которые словарь заменил, и чем. */
const RETIRED_TABS = [
  [/"Изображения"/g, "Галерея"],
  [/"Информация о [^"]*"/g, "Досье"],
];

/** Списки вкладок страницы: `const …TABS… = [ … ]` и `tabs={[ … ]}`. */
function tabLists(text) {
  const out = [];
  const open = /(?:const\s+\w*TABS\w*(?:\s*:\s*[^=]+)?\s*=\s*\[|tabs=\{\[)/g;
  let m;
  while ((m = open.exec(text))) {
    const start = m.index + m[0].length;
    let depth = 1;
    let i = start;
    for (; i < text.length && depth > 0; i++) {
      if (text[i] === "[") depth++;
      else if (text[i] === "]") depth--;
    }
    out.push({ start, body: text.slice(start, i - 1) });
  }
  return out;
}

export function tabViolations(text) {
  const hits = [];
  // 4–5. Словарь вкладок — только у страниц на каркасе.
  if (/\bEntityPage\b/.test(text)) {
    let m;
    const def = /useTabState(?:<[^>]*>)?\(\s*[^,]+,\s*"([^"]+)"/g;
    while ((m = def.exec(text))) {
      if (DEFAULT_TABS.has(m[1])) continue;
      hits.push({ index: m.index, what: `первая вкладка «${m[1]}» — словарь ждёт «Обзор» или «Досье»` });
    }
    for (const block of tabLists(text)) {
      for (const [re, instead] of RETIRED_TABS) {
        re.lastIndex = 0;
        let r;
        while ((r = re.exec(block.body))) {
          // Ключ псевдонима («"Изображения": "Галерея"») — не вкладка.
          if (/^\s*:/.test(block.body.slice(r.index + r[0].length))) continue;
          const at = block.start + r.index;
          hits.push({ index: at, what: `вкладка ${r[0]} — по словарю «${instead}»` });
        }
      }
    }
  }
  return hits;
}
