import { useState } from "react";
import { useResource, write, errorText } from "../../data/hooks";
import type { Handout } from "./profile";
import "../../media/stage.css";

type Entry = { revision: number; note: string; reply: string; editable: boolean };
type Preview = { recap: string; materials: Omit<Handout, "id">[] };
export function PlayerPreview({ pub }: { pub?: Preview }) {
  return (
    <>
      {pub?.recap ? <p className="prewrap">{pub.recap}</p> : <p>Пересказ пока не опубликован.</p>}
      {pub?.materials.map((a, i) => (
        <section key={i} className={a.design ? "mt-published mt-paper-" + a.design.paper : undefined}>
          <strong>{a.name}</strong>
          <p className="prewrap">{a.text}</p>
          {a.design?.images.map((src,j)=><img key={j} src={src} alt={a.name+" · "+(j+1)} />)}
        </section>
      ))}
    </>
  );
}
export function Participation({
  campaign,
  id,
  title,
  publication,
}: {
  campaign: number;
  id: number;
  title: string;
  publication?: Preview;
}) {
  const [open, show] = useState(false),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [saved, done] = useState(false);
  const path = "/player/campaigns/" + campaign + "/meetings/" + id;
  const { data, reload, error: issue } = useResource<Entry>(open ? path : null);
  return (
    <details className="card" onToggle={(e) => show(e.currentTarget.open)}>
      <summary>{title}</summary>
      <PlayerPreview pub={publication} />
      {data && (
        <form
          key={data.revision}
          className="stack"
          onChange={() => done(false)}
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            wait(true);
            fail("");
            try {
              await write.put(path, {
                revision: data.revision,
                expected: data.reply,
                reply: f.get("reply") ?? data.reply,
                note: f.get("note"),
              });
              await reload();
              done(true);
            } catch (err) {
              fail(errorText(err));
            } finally {
              wait(false);
            }
          }}
        >
          {data.editable && (
            <label>
              Участие
              <select name="reply" defaultValue={data.reply}>
                {!["Подтвердил", "Под вопросом", "Не придёт"].includes(data.reply) && (
                  <option value={data.reply}>{data.reply}</option>
                )}
                <option value="Подтвердил">Буду</option>
                <option value="Под вопросом">Не уверен</option>
                <option value="Не придёт">Не приду</option>
              </select>
            </label>
          )}
          <label>
            Личная заметка
            <textarea maxLength={20000} name="note" defaultValue={data.note} />
          </label>
          <button disabled={busy}>Сохранить</button>
          {saved && <small>Сохранено</small>}
        </form>
      )}
      {(issue || error) && <p role="alert">{issue || error}</p>}
    </details>
  );
}
