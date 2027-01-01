import { useState, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import { dataKeys } from "../data/entities";
import { useResource } from "../data/hooks";
import { Button, Select, Row } from "./Controls";
import { toggle, type Model } from "./model";

type Info = { sources: { id: string; label: string }[]; history: { id: number; action: string; created_at: string }[] };
type Changes = { missing: string[]; changed: string[]; added: string[] };
function Inspector() {
  const [source, select] = useState(""),
    [watch, observe] = useState(false),
    [iteration, refresh] = useState(0),
    [result, set] = useState<Changes>(),
    [error, fail] = useState("");
  const info = useResource<Info>("/catalog/storage");
  useEffect(() => {
    if (!source) return;
    let active = true,
      timer: number | undefined;
    const inspect = async () => {
      try {
        const result = await api.get<Changes>("/catalog/inspect/" + source);
        if (active) {
          set(result);
          fail("");
        }
      } catch (e) {
        if (active) {
          set(undefined);
          fail(String(e));
        }
      } finally {
        if (active && watch) timer = window.setTimeout(inspect, 60000);
      }
    };
    void inspect();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [source, watch, iteration]);
  return (
    <div className="stack">
      <Row>
        <Select
          label="Проверяемый источник"
          value={source}
          options={[["", "Выберите источник"], ...(info.data?.sources || []).map((x) => [x.id, x.label])]}
          set={(v) => {
            select(v);
            observe(false);
            fail("");
            set(undefined);
          }}
        />
        <Button disabled={!source} onClick={() => refresh(iteration + 1)}>
          Проверить
        </Button>
        <Button disabled={!source} active={watch} onClick={() => observe(!watch)}>
          {watch ? "Остановить наблюдение" : "Следить за папкой"}
        </Button>
      </Row>
      {watch && <small>Проверка раз в минуту, пока открыто Хранилище. Изменения не применяются автоматически.</small>}
      {(error || info.error) && <p role="alert">{error || info.error}</p>}
      {result && (
        <div>
          {(["added", "changed", "missing"] as const).map((k, i) => (
            <details key={k}>
              <summary>
                {["Новые", "Изменены", "Отсутствуют"][i]} · {result[k].length}
              </summary>
              {result[k].map((x) => (
                <p key={x}>{x}</p>
              ))}
            </details>
          ))}
        </div>
      )}
      <details>
        <summary>История операций</summary>
        <Button onClick={() => info.reload()}>Обновить</Button>
        {info.data?.history.map((x) => (
          <p key={x.id}>
            {x.created_at} UTC · {x.action}
          </p>
        ))}
        {!info.data?.history.length && <p>Операций пока нет.</p>}
      </details>
    </div>
  );
}
export function Storage({ m, meeting, local }: { m: Model; meeting: number; local: boolean }) {
  const [id, select] = useState(meeting),
    [keys, pick] = useState<string[]>([]),
    [busy, wait] = useState(false),
    [msg, status] = useState("");
  const cache = useQueryClient();
  const files = m
    .resolve(m.deps(id ? m.meeting(id) : m.all.map((c) => c.key)))
    .filter((c) => c.kind === "audio" || c.kind === "image");
  const external = files.filter((c) => c.external && c.key.startsWith("resource:"));
  const chosen = external.filter((c) => keys.includes(c.key));
  async function copy() {
    if (
      !chosen.length ||
      !window.confirm(
        "Скопировать в хранилище выбранные файлы (" +
          chosen.length +
          ")? Исходные ссылки сохранятся. Для ранее скопированных файлов обновится версия.",
      )
    )
      return;
    wait(true);
    const errors: string[] = [];
    for (const c of chosen) {
      try {
        await api.post("/catalog/offline", { id: Number(c.key.slice(9)), revision: c.offline || 0, confirm: true });
      } catch (e) {
        errors.push(c.name + " · " + String(e));
      }
    }
    pick([]);
    wait(false);
    status("Готово · " + (chosen.length - errors.length) + " из " + chosen.length + " " + errors.join(" · "));
    for (const key of ["/media/catalog", "/catalog/storage", "/sounds"])
      void cache.invalidateQueries({ queryKey: dataKeys.resource(key) });
  }
  return (
    <div className="mt-item stack">
      <Row>
        <strong>
          Доступно офлайн ·{" "}
          {
            files.filter(
              (c) =>
                c.offlineUrl || (!c.external && !c.missing && (c.kind === "audio" || c.image?.startsWith("/files/"))),
            ).length
          }{" "}
          / {files.length}
        </strong>
        <Select
          label="Проверить встречу"
          value={String(id)}
          options={[
            ["0", "Все материалы"],
            ...m.cat.meetings.map((x) => [String(x.id), x.campaign + " · " + x.date + " · " + (x.title || x.id)]),
          ]}
          set={(x) => {
            select(Number(x));
            pick([]);
            status("");
          }}
        />
      </Row>
      <details>
        <summary>Внешние файлы · {external.length}</summary>
        {external.map((c) => (
          <p key={c.key}>
            <label>
              {local && (
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={keys.includes(c.key)}
                  onChange={() => pick(toggle(keys, c.key))}
                />
              )}{" "}
              {c.name} · {c.offlineUrl ? "Копия №" + c.offline : c.missing ? "Нет файла" : "Только оригинал"}
            </label>
          </p>
        ))}
        {local && (
          <Row>
            <Button disabled={busy} onClick={() => pick(external.filter((c) => !c.missing).map((c) => c.key))}>
              Выбрать доступные
            </Button>
            <Button disabled={busy || !chosen.length} onClick={() => void copy()}>
              Подготовить офлайн · {chosen.length}
            </Button>
          </Row>
        )}
      </details>
      {msg && <p role="status">{msg}</p>}
      {local && <Inspector />}
    </div>
  );
}
