# Нарушения дизайн-системы в main на 25 декабря 2026 года

Статус `needs-triage`. Проверки из `3edd6084` и обновлённые проверки дают
один и тот же список нарушений. Общий `npm run lint` в клиенте прерывается
на кегле. Остальные проверки запускались отдельно.

| Проверка в client/scripts | Где исправить |
|---|---|
| `check-type-scale.mjs` | 24 размера шрифта в `components/workbench/workbench.css` и один в `pages/maps-d.css` (Ди26) заданы в пикселях вне шкалы. |
| `check-spacing.mjs` | Отступы и обводки вне шкалы в `components/workbench/workbench.css` (42), `layout/search-panel.css` (19), `pages/maps-d.css` (9), `components/litm/litm-book.css` (6), `components/litm/pult/litm-pult.css` (1) и `maps/workspace/workspace-editor.css` (1). |
| `check-entity-page.mjs` | В `pages/MapPacksPage.tsx` два собственных заголовка h1 на строках 724 и 742. |
| `check-inline-styles.mjs` | В `pages/StoragesSettingsPage.tsx` 109 вхождений при лимите 106, в `pages/WorkbenchPage.tsx` 8 при лимите 0. |
| `check-page-frame.mjs` | `MapPacksPage.tsx` уже использует общий каркас и осталась в списке исключений. В `WorkbenchPage.tsx` каркаса нет, причина исключения не указана. |

Пути к исходникам даны от `client/src`. Перенос проверок не меняет облик
этих экранов. Замена размеров, заголовков и каркасов требует отдельной
визуальной проверки каждой страницы. При исправлении сверить макеты,
перенести повторяющиеся стили в классы и проверить результат через
`npm run lint` и на стенде.
