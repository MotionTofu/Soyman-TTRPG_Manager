// Никакие ответы, материалы и данные профиля не пишем в Cache Storage.
self.addEventListener("fetch", event => {
  if (event.request.mode !== "navigate" || event.request.method !== "GET") return;
  event.respondWith(fetch(event.request).catch(() => new Response(
    '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>SoyMan</title><h1>Нет связи с SoyMan</h1><p>Проверьте подключение и запуск сервера.</p><a href="/">Повторить вход</a></html>',
    {status:503,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}}
  )));
});
