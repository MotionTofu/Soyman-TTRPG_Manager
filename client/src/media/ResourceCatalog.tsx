import { addToBag } from "../bag";
import { useViewField } from "../hooks/useViewField";
import { useState } from "react";
import { getAuthToken } from "../api/client";
import { useResource, write } from "../data/hooks";

const labels = { managed: "В хранилище", folder: "Подключённая папка", single: "Внешний файл", external: "Внешний ресурс", link: "Ссылка" };
type Card = {
  id: number; name: string; kind: keyof typeof labels; source?: string; member?: string;
  available: boolean; label?: string; primary_id?: number; url?: string;
};

export function ResourceCatalog() {
  const [query, search] = useViewField<string>("catalog:query", "");
  const [page, go] = useState(0);
  const [expanded, expand] = useState(false);
  const [path, setPath] = useState("");
  const [source, bind] = useState<Card>();
  const [primary, pick] = useState<Card>();
  const [alias, merge] = useState<Card>();
  const [message, report] = useState("");
  const [busy, pending] = useState(false);
  const state = useResource<{items:Card[]; more:boolean}>("/catalog?page=" + page + "&expanded=" + Number(expanded) + "&q=" + encodeURIComponent(query));
  async function act(run: () => Promise<string>) {
    report("");
    pending(true);
    try {
      report(await run());
      state.reload();
    } catch (e) { report(String(e)); }
    finally { pending(false); }
  }
  function connect(rescan = false) {
    void act(async () => {
      const result = await write.post<{added:number}>("/catalog/connect", {path,source:source?.source,rescan}, {timeoutMs:300000});
      bind(undefined);
      setPath("");
      go(0);
      search("");
      return "Привязка проверена. Новых карточек — " + result.added;
    });
  }
  return <div className="media-gallery catalog">
    <form className="stack" onSubmit={e=>{ e.preventDefault(); connect(); }}>
      <strong>{source ? "Новый путь · " + source.label : "Подключить файл или папку"}</strong>
      <span>Укажите путь в разрешённой папке на этом компьютере. Оригиналы остаются на носителе и требуют отдельной копии.</span>
      <label className="media-gallery__search"><input aria-label="Путь к оригиналу" value={path} required onChange={e=>setPath(e.target.value)} /></label>
      <div className="media-chips">
        <button className="d-btn" disabled={busy}>{source ? "Проверить и привязать" : "Подключить"}</button>
        {source?.kind==="folder" && <button className="d-btn" disabled={busy || !path} type="button" onClick={()=>connect(true)}>Проверить и добавить новые файлы</button>}
        {source && <button className="d-btn" type="button" onClick={()=>bind(undefined)}>Отмена</button>}
      </div>
    </form>
    <div role="status">{busy ? "Проверяю файлы…" : message || state.error}</div>
    <label className="media-gallery__search"><input type="search" aria-label="Поиск по каталогу" placeholder="Название, путь или метка" value={query} onChange={e=>{search(e.target.value);go(0);}} /></label>
    <label><input type="checkbox" checked={expanded} onChange={e=>{expand(e.target.checked);go(0);}} /> Показать объединённые карточки</label>
    {primary && <div className="stack">
      <strong>Основная карточка · {primary.name} №{primary.id}</strong>
      {alias ? <>
        <span>Объединить с «{alias.name}» №{alias.id}? Ссылки, права и подписи сохранятся. Файлы останутся на месте.</span>
        <button className="d-btn" disabled={busy} onClick={()=>void act(async()=>{
          await write.post("/catalog/merge",{primary:primary.id,alias:alias.id});
          merge(undefined);pick(undefined);return "Карточки объединены";
        })}>Подтвердить объединение</button>
      </> : <span>Выберите вторую карточку с тем же содержимым и областью доступа.</span>}
      <button className="d-btn" onClick={()=>{pick(undefined);merge(undefined);}}>Отмена</button>
    </div>}
    {state.data?.items.map(card=><article key={card.id} className="stack">
      <strong>{card.name} · №{card.id}{card.primary_id && " → №" + card.primary_id}</strong>
      <span>{labels[card.kind]} · {[card.label,card.member].filter(Boolean).join(" / ")} {card.kind!=="link" && (card.available?"Доступен":"Оригинал недоступен")}</span>
      <div className="media-chips">
        {card.available && <button className="d-btn" aria-label={"В мешок · " + card.name} onClick={() => {
          const result = addToBag({ type: "resource", id: card.id, title: card.name });
          report({ ok: "В мешке · " + card.name, duplicate: "Уже в мешке", full: "Мешок заполнен", invalid: "Не удалось добавить карточку" }[result]);
        }}>В мешок</button>}
        {card.available && (card.url || card.source) && <button className="d-btn" disabled={busy} onClick={()=>void act(async()=>{
          const response=await fetch(card.url || "/api/catalog/"+card.id+"/file",{headers:{Authorization:"Bearer "+getAuthToken()}});
          if(!response.ok) throw Error("Оригинал изменился или недоступен");
          const a=document.createElement("a");
          a.href=URL.createObjectURL(await response.blob());
          a.download=card.name;
          a.click();
          setTimeout(()=>URL.revokeObjectURL(a.href),60000);
          return "Файл получен";
        })}>Скачать</button>}
        {card.source && <button className="d-btn" onClick={()=>{bind(card);setPath("");document.querySelector<HTMLInputElement>(".catalog form input")?.focus();}}>Привязать заново</button>}
        {card.primary_id ? <button className="d-btn" disabled={busy} onClick={()=>void act(async()=>{
          await write.del("/catalog/merge/"+card.id);return "Карточки разделены";
        })}>Разделить</button> : (card.source || card.url) && <button className="d-btn" disabled={card.id===primary?.id} onClick={()=>primary ? merge(card) : pick(card)}>{primary ? "Выбрать вторую" : "Объединить"}</button>}
      </div>
    </article>)}
    {!state.loading && !state.data?.items.length && <span>Нет подходящих карточек</span>}
    <nav className="media-chips" aria-label="Страницы каталога">
      <button className="d-btn" disabled={!page} onClick={()=>go(page-1)}>Назад</button>
      <span>Страница {page+1}</span>
      <button className="d-btn" disabled={!state.data?.more} onClick={()=>go(page+1)}>Далее</button>
    </nav>
  </div>;
}
