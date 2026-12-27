import type { WorkbookTemplate, WorkbookSheet, WorkbookField } from "@soyman/shared";

function sheet(key: string, title: string, labels: Record<string, string>): WorkbookSheet {
  return {
    key,
    title,
    fields: [
      {
        key: "items",
        type: "table",
        label: title,
        optional: true,
        columns: Object.entries(labels).map(([key, label]): WorkbookField => ({ key, label, type: "text" })),
      },
    ],
  };
}
const link = { link: "Связь с кампанией" };
const due = { session: "Идентификатор сессии", due: "Номер встречи или срок" };
export const workshopTemplate: WorkbookTemplate = {
  format: "soyman-workbook",
  schemaVersion: 1,
  key: "campaign-workshop",
  version: 1,
  title: "Мастерская кампании",
  practical: true,
  sheets: [
    sheet("notes", "Заметки", {
      title: "Заголовок",
      body: "Запись",
      tags: "Теги",
      ...link,
      pin: "Закреплено",
      archive: "В архиве",
    }),
    sheet("tasks", "Задачи", {
      title: "Задача",
      body: "Подробности",
      ...due,
      ...link,
      note: "Исходная заметка",
      done: "Выполнено",
    }),
    sheet("rules", "Договорённости", { title: "Тема", body: "Договорённость" }),
    sheet("reviews", "Пересмотр", {
      topic: "Тема",
      title: "Название",
      seen: "Наблюдения",
      action: "Следующий шаг",
      ...due,
      ...link,
      result: "Результат",
      done: "Завершено",
    }),
  ],
};
// Ключ может совпадать у импортированного шаблона с другим набором полей.
const shape = JSON.stringify({ ...workshopTemplate, version: 0 });
export function isWorkshopTemplate(t: WorkbookTemplate | null) {
  return t?.key === workshopTemplate.key && JSON.stringify({ ...t, version: 0 }) === shape;
}
