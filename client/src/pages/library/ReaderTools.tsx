import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { LibraryBook } from "../../components/mastering/libraryTypes";
import { Modal } from "../../components/Modal";
import { useWorkspace } from "./workspace";
import { newCard, split } from "./model";

export function ReaderTools({ book, page }: { book: LibraryBook; page?: number }) {
  const store = useWorkspace(),
    [open, show] = useState(false),
    [fragment, select] = useState(""),
    [kind, choose] = useState("Цитата"),
    [after, set] = useState("");
  const saved = useRef("");
  const selection = () => {
    saved.current = window.getSelection()?.toString().trim() || "";
  };
  const label = book.title + (page ? " · с. " + page : "");
  return (
    <>
      <button
        type="button"
        onPointerDown={selection}
        onClick={() => {
          select(saved.current);
          choose(saved.current ? "Цитата" : "Закладка");
          show(true);
        }}
      >
        Фрагмент
      </button>
      {open && (
        <Modal ariaLabel="Фрагмент источника" onClose={() => show(false)}>
          <form
            className="ld-form stack"
            onSubmit={async (e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget),
                c = newCard(kind);
              c.name = (kind + " · " + label).slice(0, 240);
              c.page = page;
              c.source = book.key;
              c.text = fragment || label;
              c.comment = String(data.get("comment") || "");
              c.color = String(data.get("color"));
              if (
                await store.save((d) => {
                  d.cards.unshift(c);
                  d.meta[c.key] = { tags: split(String(data.get("tags"))), scope: d.scope };
                  if (data.has("quick")) d.quick.unshift(c.key);
                  const set = d.sets.find((s) => s.id === data.get("set"));
                  if (set) {
                    set.ids.unshift(c.key);
                    if (set.mode === "Автоматическая") set.mode = "Смешанная";
                  }
                })
              ) {
                show(false);
                set(c.key);
              }
            }}
          >
            <h2>{label}</h2>
            <select value={kind} aria-label="Вид фрагмента" onChange={(e) => choose(e.target.value)}>
              {["Цитата", "Выделение", "Закладка", "Комментарий"].map((l) => (
                <option key={l}>{l}</option>
              ))}
            </select>
            <label>
              Фрагмент
              <textarea
                value={fragment}
                required={kind === "Цитата" || kind === "Выделение"}
                maxLength={50000}
                onChange={(e) => select(e.target.value)}
              />
            </label>
            <label>
              Личный комментарий
              <textarea name="comment" maxLength={50000} />
            </label>
            <select aria-label="Цвет" name="color">
              {["Важное", "Правило", "Вопрос", "Идея", "Вдохновение"].map((l) => (
                <option key={l}>{l}</option>
              ))}
            </select>
            <input name="tags" placeholder="Теги через запятую" />
            <select name="set" aria-label="Подборка">
              <option value="">Без подборки</option>
              {store.state.sets
                .filter((s) => !s.archived)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
            <label>
              <input type="checkbox" name="quick" /> Под рукой
            </label>
            {store.error}
            <div className="ld-line">
              <button type="button" onClick={() => show(false)}>
                Отмена
              </button>
              <button className="primary" disabled={!store.ready || store.busy}>
                Сохранить
              </button>
            </div>
          </form>
        </Modal>
      )}
      {after && (
        <Modal ariaLabel="Фрагмент сохранён" onClose={() => set("")}>
          <div className="stack">
            <h2>Фрагмент сохранён</h2>
            <button onClick={() => set("")}>Читать дальше</button>
            <Link to={"/mastering?entry=" + encodeURIComponent(after)}>Открыть запись и создать памятку</Link>
          </div>
        </Modal>
      )}
    </>
  );
}
