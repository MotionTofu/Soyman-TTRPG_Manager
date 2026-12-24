#!/usr/bin/env node
/**
 * Барьер каркаса списка/каталога.
 *
 * ЗАЧЕМ. Семь каталогов — Кампании, Сеттинги, Системы, Игроки, Ресурсы,
 * Архив, Карты — были согласованы по устройству, но расходились разметкой:
 * своя шапка, своя полоса групп, свой тулбар. А карточка ошибки загрузки и
 * скелет были переписаны вручную 29 и 35 раз по всему приложению. Теперь
 * каталоги собираются `components/ListPage.tsx`, а состояния живут в
 * `components/Loadable.tsx`.
 *
 * Почему механически: шапки карточек разошлись у людей, знавших про
 * остальные пятнадцать. Правило в документе проверяется только чтением, а
 * читают его не тогда, когда пишут новую страницу.
 *
 * ЧТО ЛОВИТСЯ.
 *
 *   1. каталог из списка ниже — без `<ListPage`;
 *   2. в каталоге своя полоса (`className="tabs"`) или свой тулбар
 *      (`className="res-toolbar"`) — у каркаса они уже есть, второй экземпляр
 *      и есть расхождение;
 *   3. по всему `src` — своя карточка ошибки (`3px solid
 *      var(--status-cancelled)`) или свой скелет (`search-skeleton-pulse`)
 *      вне `Loadable.tsx`.
 *
 * Тулбар `res-toolbar` в целом не запрещён: он же служит панелью
 * инструментов редактора карт и Мастерения. Запрещён второй тулбар внутри
 * каталога.
 *
 * ОТСТУПЛЕНИЕ С ПРИЧИНОЙ — та же метка, что у каркаса карточки:
 *
 *     {/* каркас в обход намеренно — <причина> *\/}
 *     // каркас в обход намеренно — <причина>
 *
 * Причина обязана быть непустой. Метка прощает одно место — первое
 * нарушение после себя, не дальше 400 знаков до него; «каталог без каркаса»
 * принимает метку откуда угодно после последнего нарушения-места.
 * Подробности — `excuse.mjs`.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, basename } from "node:path";
import { excuseMarker, reasonsFor } from "./excuse.mjs";
import { FRAME_PLACES, frameStops, tabViolations } from "./frame-places.mjs";

const SRC = new URL("../src", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

/** Каталоги, обязанные идти через каркас (решения Q52–Q59, 2026-09-18). */
const CATALOGUES = [
  "pages/CampaignsListPage.tsx",
  "pages/SettingsListPage.tsx",
  "pages/SystemsListPage.tsx",
  "pages/PlayersWorkspace.tsx",
  "pages/ResourcesListPage.tsx",
  "pages/ArchivePage.tsx",
  "pages/MapsListPage.tsx",
];

/** Где общие состояния живут по праву. */
const STATES_HOME = "components/Loadable.tsx";

const EXCUSE = excuseMarker("каркас в обход");

function lineOf(text, index) {
  return text.slice(0, index).split("\n").length;
}

const offenders = [];
const excused = [];

function scan(hits, text, rel, re, what) {
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text))) hits.push({ index: m.index, where: `${rel}:${lineOf(text, m.index)}  ${what}` });
}

/**
 * Все нарушения файла вместе и с местами барьера карточки: метка общая,
 * и прощает она одно место из любых.
 */
function report(text, hits) {
  const reasons = reasonsFor(text, [...hits, ...frameStops(text), ...tabViolations(text)], EXCUSE);
  hits.forEach(({ where }, i) => {
    if (reasons[i]) excused.push(`${where}\n      причина: ${reasons[i]}`);
    else offenders.push(where);
  });
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith(".tsx")) out.push(p);
  }
  return out;
}

const files = new Set(walk(SRC).map((p) => relative(SRC, p).replace(/\\/g, "/")));
for (const rel of CATALOGUES) {
  if (!files.has(rel)) offenders.push(`${rel}  каталог из списка не найден — переименован? поправьте CATALOGUES`);
}

for (const rel of files) {
  if (rel === STATES_HOME || basename(rel).endsWith(".test.tsx")) continue;
  const text = readFileSync(join(SRC, rel), "utf8");
  const hits = [];

  // 1–2. Каталоги.
  if (CATALOGUES.includes(rel)) {
    if (!/<ListPage\b/.test(text)) {
      hits.push({ index: text.length, whole: true, where: `${rel}  каталог без каркаса ListPage` });
    }
    scan(hits, text, rel, FRAME_PLACES.tabs, "своя полоса вкладок в каталоге");
    scan(hits, text, rel, FRAME_PLACES.toolbar, "свой тулбар в каталоге");
  }

  // 3. Состояния по всему src.
  scan(hits, text, rel, FRAME_PLACES.errorCard, "своя карточка ошибки");
  scan(hits, text, rel, FRAME_PLACES.skeleton, "свой скелет");

  report(text, hits);
}

if (excused.length) {
  console.log(`Мимо каркаса списка, но с названной причиной — ${excused.length}:\n`);
  for (const e of excused) console.log("  " + e);
  console.log("");
}

if (offenders.length) {
  console.error(`Каркас списка в обход — ${offenders.length} мест:\n`);
  for (const o of offenders) console.error("  " + o);
  console.error(`
Шапка, полоса вкладок и тулбар каталога живут в
client/src/components/ListPage.tsx; карточка ошибки и скелет — в
client/src/components/Loadable.tsx (LoadErrorCard, ListSkeleton, Loadable).

Если отступление осознанное — назовите причину строкой рядом:
  {/* каркас в обход намеренно — <причина> */}
Барьер пропустит и сохранит запись, зачем так сделано.`);
  process.exit(1);
}

console.log(
  `Каркас списка: в обход никто не идёт${excused.length ? ` (${excused.length} с причиной)` : ""}.`
);
