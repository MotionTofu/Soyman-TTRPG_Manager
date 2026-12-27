import type { WorkbookAnswers } from "@shared/workbooks";
import type { SessionSummary } from "../../types";
import type { InstanceSummary } from "../workbooks/model";

export type WorkshopBook = InstanceSummary & { workshop?: boolean; sheetLinks?: { key: string; title: string }[] };
export const sections = { notes: "Заметки", tasks: "Задачи", rules: "Договорённости", reviews: "Пересмотр" };
export type Section = keyof typeof sections;
export type Row = { _id: string } & Record<string, string>;
export type MaterialLink = { key: string; title: string; kind: string; href?: string; line?: number };
export const rules = [
  ["Границы и безопасность", "Что оставляем за кадром? Как остановить сцену?"],
  ["Конфликты и секреты героев", "Как группа относится к тайнам и спорам между героями?"],
  ["Организация встреч", "Как подтверждаем встречу? Когда переносим?"],
  ["Если игрок пропускает встречу", "Кто принимает решения за его персонажа?"],
  ["Домашние правила", "Какие правила действуют именно за этим столом?"],
  ["Обратная связь", "Как и когда обсуждаем игру?"],
];
export const topics = [
  [
    "Во что мы играем?",
    "Сопоставить замысел с последними встречами",
    "На что уходит время за столом?",
    "Что хочется сохранить или изменить в замысле?",
    "Замысел из паспорта",
  ],
  [
    "Куда движется кампания?",
    "Обсудить выбор группы и ближайшие возможности",
    "К чему игроки возвращаются по собственной инициативе?",
    "Какой выбор им стоит предложить в ближайших встречах?",
    "Активные линии",
  ],
  [
    "Что происходит за столом?",
    "Разобрать затруднение или отзыв игрока",
    "Что произошло и как это восприняли участники?",
    "Что я хочу уточнить у группы?",
    "Договорённости об обратной связи",
  ],
  [
    "Что хочется изменить?",
    "Попробовать новый подход и оценить результат",
    "Что хотелось бы улучшить?",
    "Что попробую и как замечу разницу?",
    "Из наблюдений",
  ],
  [
    "Возвращение после паузы",
    "Вспомнить события и подготовить возвращение игроков",
    "О чём нужно напомнить с учётом знаний героев?",
    "С какого решения начнём следующую игру?",
    "План встречи",
  ],
  [
    "Как завершить кампанию?",
    "Отобрать важные вопросы и обдумать эпилоги",
    "Чем хотят закончить игроки? Что важно разрешить?",
    "Какие развязки возможны? Что оставим открытым?",
    "Ставки из паспорта",
  ],
];
export function rows(doc: WorkbookAnswers, key: Section): Row[] {
  const list = doc[key]?.items;
  return Array.isArray(list) ? list : [];
}
export function update(doc: WorkbookAnswers, key: Section, row: Row): WorkbookAnswers {
  const list = rows(doc, key);
  const items = list.some((r) => r._id === row._id)
    ? list.map((r) => (r._id === row._id ? { ...r, ...row } : r))
    : [row, ...list];
  return { ...doc, [key]: { ...doc[key], items } };
}
export function tags(r: Row) {
  return [
    ...new Set(
      (r.tags || "")
        .split(",")
        .map((s) => s.trim().replace(/^#/, ""))
        .filter(Boolean),
    ),
  ];
}
export function noteTitle(r: Row) {
  return r.title || r.body?.split("\n")[0]?.slice(0, 100) || "Без названия";
}
export const flag = (v: boolean) => (v ? "Да" : "");
export function dueSession(row: Row, sessions: SessionSummary[]) {
  return row.session
    ? sessions.find((s) => s.id === Number(row.session))
    : row.due
      ? sessions.find((s) => s.status !== "cancelled" && s.session_number === Number(row.due))
      : undefined;
}
export function groupKey(r: Row, sessions: SessionSummary[]) {
  const s = dueSession(r, sessions);
  return r.session ? "s:" + r.session : s ? "s:" + s.id : r.due || "";
}
export function nextMeeting(sessions: SessionSummary[], today: string) {
  const next = sessions
    .filter((s) => s.status === "planned" && s.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  const number =
    next?.session_number ??
    Math.max(0, ...sessions.filter((s) => s.status === "held").map((s) => s.session_number ?? 0)) + 1;
  return { next, number, key: next ? "s:" + next.id : String(number) };
}
export function dueLabel(row: Row, sessions: SessionSummary[], review = false) {
  const s = dueSession(row, sessions);
  if (s)
    return (review ? "После сессии" : "К сессии") + (s.session_number ? " №" + s.session_number : "") + " · " + s.date;
  if (row.session) return "Встреча недоступна" + (row.due ? " · №" + row.due : "");
  if (!row.due) return review ? "Без срока" : "Общие задачи";
  if (row.due === "На потом") return row.due;
  return (review ? "После сессии №" : "К сессии №") + row.due;
}
export function dueOrder(r: Row, sessions: SessionSummary[]) {
  return (
    dueSession(r, sessions)?.session_number ||
    Number(r.due) ||
    (r.due === "На потом" ? Infinity : Number.MAX_SAFE_INTEGER)
  );
}
