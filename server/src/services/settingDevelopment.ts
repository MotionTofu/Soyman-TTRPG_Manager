import type { WorkbookField, WorkbookSheet, WorkbookTemplate } from "@soyman/shared";

// Отдельный шаблон. setting-design и пользовательские тетради остаются на своих версиях.
function list(key: string, title: string, columns: Record<string, string>): WorkbookSheet {
  return {
    key, title,
    fields: [{
      key: "items", type: "table", label: title, optional: true,
      columns: Object.entries(columns).map(([field, label]): WorkbookField => ({ key: field, type: "text", label })),
    }],
  };
}

export const developmentTemplate: WorkbookTemplate = {
  format: "soyman-workbook", schemaVersion: 1, key: "setting-development", version: 1,
  title: "Разработка сеттинга", practical: true,
  sheets: [
    list("ideas", "Развить идею", { topic: "Тема", source: "Запись мира", question: "Вопрос", text: "Ответ" }),
    list("checks", "Проверить связность", { first: "Первая запись", second: "Вторая запись", question: "Что проверить", solution: "Решение" }),
    list("hooks", "Найти возможности для игры", { source: "Запись мира", text: "Выбор героев" }),
    { key: "primer", title: "Подготовить вводную", fields: [{ key: "text", type: "text", label: "Вводная для игроков", optional: true }] },
    list("review", "Редактура", { date: "Дата", text: "Что изменилось и почему" }),
  ],
};

// При совпадении ключа с импортированным шаблоном реестр выдаёт другую версию.
// Редактировать из «Разработки» можно только экземпляр нашей структуры.
const shape = JSON.stringify({ ...developmentTemplate, version: 0 });
export function isDevelopmentTemplate(template: WorkbookTemplate | null) {
  return template?.key === developmentTemplate.key && JSON.stringify({ ...template, version: 0 }) === shape;
}
