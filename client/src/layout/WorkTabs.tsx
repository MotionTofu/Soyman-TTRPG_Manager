import { useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { localProfile } from "../localProfile";
import { describeView, visit, type WorkView } from "./workViews";

const key = "soyman:views:1:" + localProfile;
function load(): WorkView[] {
  try {
    const list: WorkView[] = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    return list.filter(v => typeof v.path === "string" && describeView(v.path)?.object === v.object &&
      typeof v.label === "string" && Number.isFinite(v.top)).slice(0, 12);
  } catch { return []; }
}

export function WorkTabs() {
  const { pathname, search } = useLocation();
  const path = pathname + search;
  const [views, setViews] = useState(load);
  const dialog = useRef<HTMLDialogElement>(null);
  const current = describeView(path);
  const meeting = views.find(v => v.object.startsWith("/sessions/") && v.path !== path &&
    (v.object !== current?.object || v.path.split("?")[0] !== pathname));
  useLayoutEffect(() => {
    const next = describeView(path);
    if (!next) return;
    const main = document.querySelector<HTMLElement>("main.app-content");
    if (!main) return;
    dialog.current?.close();
    const previous = load().find(v => v.path === path);
    setViews(all => visit(all, next));
    let top = previous?.top ?? 0;
    // При прямом возврате данные и заголовок могут появиться после каркаса.
    let waiting = top > 0;
    function restore() {
      if (!main || !waiting) return;
      if (main.scrollHeight - main.clientHeight >= top) {
        main.scrollTop = top;
        waiting = false;
      }
    }
    function remember() {
      if (main && (!waiting || main.scrollTop > 0)) {
        top = main.scrollTop;
        waiting = false;
      }
    }
    if (!waiting) main.scrollTop = 0;
    restore();
    main.addEventListener("scroll", remember);
    function title() {
      const heading = main?.querySelector("h1")?.textContent?.trim().slice(0, 80);
      if (!heading || !next || next.object.startsWith("/sessions/")) return;
      const sheet = main?.querySelector(".wb-tab[aria-current=page] .wb-tab__title")?.textContent?.trim();
      const label = sheet ? heading + " · " + sheet : [heading, ...next.label.split(" · ").slice(1)].join(" · ");
      setViews(all => all.map(v => v.path === path && v.label !== label ? { ...v, label } : v));
    }
    const observer = new MutationObserver(() => {
      restore();
      title();
      if (!waiting && main.querySelector("h1")) observer.disconnect();
    });
    observer.observe(main, { childList: true, subtree: true });
    title();
    const timer = window.setTimeout(() => observer.disconnect(), 5000);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
      main.removeEventListener("scroll", remember);
      setViews(all => all.map(v => v.path === path ? { ...v, top } : v));
    };
  }, [path]);
  useLayoutEffect(() => {
    try { sessionStorage.setItem(key, JSON.stringify(views)); } catch { /* вкладки доступны до перезагрузки */ }
  }, [views]);
  if (!current) return null;
  return <nav className="work-tabs" aria-label="Подготовка игры">
    {meeting && <Link className="work-return" to={meeting.path} title={meeting.label}>
      ← {meeting.path.split("?")[0].endsWith("/live") ? "К сцене" : "К встрече"}
    </Link>}
    <button type="button" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>Вкладки · {views.length}</button>
    <div className="work-recent">
      {views.filter(v => v.path !== meeting?.path).slice(0, 4).map(v =>
        <Link key={v.path} to={v.path} title={v.label} aria-current={path === v.path ? "page" : undefined}>
          {v.label}
        </Link>)}
    </div>
    <dialog ref={dialog} aria-label="Рабочие вкладки">
      <div className="work-row"><strong>Рабочие вкладки</strong>
        <button type="button" onClick={() => dialog.current?.close()}>Закрыть</button>
      </div>
      <details>
        <summary>Как вернуться к подготовке</summary>
        <p>Откройте встречу, затем найдите материал через поиск. Для возврата нажмите «К встрече» или «К сцене». Разные разделы одного досье открываются отдельно.</p>
        <p>Здесь остаются 12 последних представлений в этой вкладке браузера. Постоянные ссылки можно закрепить через быстрый доступ. Закрытие ссылки сохраняет локальный черновик, если редактор подтвердил его запись.</p>
      </details>
      {views.map(v => <div key={v.path} className="work-row">
        {v.path === path ? <strong aria-current="page">{v.label}</strong> : <>
          <Link to={v.path} onClick={() => dialog.current?.close()}>{v.label}</Link>
          <button type="button" aria-label={"Убрать вкладку " + v.label}
            onClick={() => setViews(all => all.filter(item => item.path !== v.path))}>×</button>
        </>}
      </div>)}
    </dialog>
  </nav>;
}
