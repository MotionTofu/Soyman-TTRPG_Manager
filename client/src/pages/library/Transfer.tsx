import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Modal } from "../../components/Modal";
import { useAction, useResource, write } from "../../data/hooks";
import { dataKeys } from "../../data/entities";
import type { SessionStage } from "../../types";
import type { State } from "../pult/game";
import { sceneKey, type Envelope } from "../session/profile";
import { flip, meetingName, snapshot, type Entry, type Meeting } from "./model";

export function Transfer({
  entries,
  meetings,
  current,
  close,
}: {
  entries: Entry[];
  meetings: Meeting[];
  current?: Meeting;
  close: () => void;
}) {
  const [id, select] = useState(current?.id || meetings[0]?.id),
    [skip, omit] = useState<string[]>([]),
    [scene, choose] = useState("");
  const path = "/sessions/" + id,
    profile = useResource<Envelope>(id ? path + "/profile" : null),
    stage = useResource<SessionStage>(id ? path + "/stage" : null);
  const cards = useResource<State>(id ? path + "/pult" : null).data?.document.cards || [];
  const run = useAction(),
    cache = useQueryClient(),
    navigate = useNavigate();
  const saved = profile.data?.document.materials || {};
  const selected = entries.filter((d) => !skip.includes(d.key) && !saved["library:" + d.key]);
  async function send() {
    if (!profile.data) return;
    const materials = { ...saved };
    for (const d of selected)
      materials["library:" + d.key] = {
        name: d.name.slice(0, 240),
        kind: d.kind,
        text: d.text.slice(0, 50000),
        ready: false,
        hidden: false,
        pinned: true,
        scenes: scene ? [scene] : [],
        library: snapshot(d),
      };
    const result = await run(
      () => write.put<Envelope>(path + "/profile", { revision: profile.data!.revision, patch: { materials } }),
      { affects: [{ path: path + "/profile" }], retry: false },
    );
    if (!result) {
      profile.reload();
      return;
    }
    cache.setQueryData(dataKeys.resource(path + "/profile"), result);
    close();
    navigate(path + "?tab=Материалы");
  }
  return (
    <Modal ariaLabel="На встречу" onClose={close}>
      <div className="ld-form stack">
        <h2>На встречу</h2>
        {!meetings.length ? (
          <p>Сначала запланируйте встречу в кампании.</p>
        ) : (
          <>
            <select
              aria-label="Встреча"
              value={id}
              onChange={(e) => {
                select(+e.target.value);
                omit([]);
                choose("");
              }}
            >
              {meetings.map((m) => (
                <option value={m.id} key={m.id}>
                  {meetingName(m)}
                </option>
              ))}
            </select>
            <select aria-label="Сцена" value={scene} onChange={(e) => choose(e.target.value)}>
              <option value="">Вся встреча</option>
              {stage.data?.planned.map((s) => (
                <option key={s.id} value={sceneKey(s.id)}>
                  {s.name}
                </option>
              ))}
              {cards
                .filter((c) => c.kind === "Сцена")
                .map((c) => (
                  <option value={c.id} key={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
            <p>
              План и прежние материалы сохранятся. Новые записи видит только Мастер. Для показа и публикации используйте
              «Материалы» встречи.
            </p>
            {profile.error || stage.error}
            <div className="ld-checks">
              {entries.map((d) =>
                saved["library:" + d.key] ? (
                  <small key={d.key}>Уже есть · {d.name}</small>
                ) : (
                  <label key={d.key}>
                    <input type="checkbox" checked={!skip.includes(d.key)} onChange={() => omit(flip(skip, d.key))} />
                    {d.name} · {d.kind}
                  </label>
                ),
              )}
            </div>
            <div className="ld-line">
              <button onClick={close}>Отмена</button>
              <button disabled={!profile.data || !selected.length} className="primary" onClick={() => void send()}>
                Добавить · {selected.length}
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
