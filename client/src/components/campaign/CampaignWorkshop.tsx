import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { dataKeys } from "../../data/entities";
import { useAction, useResource, useEntity, write } from "../../data/hooks";
import { campaignPaths } from "../../data/campaigns";
import type {
  CampaignDetail,
  CampaignMaterial,
  CampaignGrouped,
  StorySecret,
  SessionSummary,
  SessionDetail,
  CampaignAdventureTree,
} from "../../types";
import { randomUUID } from "../../utils/uuid";
import { stripMentions } from "../../mentions";
import { useAuthenticatedFileUrl } from "../../utils/fileUrl";
import { isSafeImageUrl } from "../../utils/safeUrl";
import { sessionLabel } from "../../sessionLabel";
import { SESSION_PASSPORT_FIELDS } from "../sessionPaperFields";
import { WORKBOOK_AFFECTS, type WorkbookInstance } from "../workbooks/model";
import { ProjectWorkbooks } from "../workbooks/ProjectWorkbooks";
import { linePath, readLines, materials, kinds, type Lines } from "./lines";
import { target } from "./overview";
import { WorkshopDialog, type Editing } from "./WorkshopDialog";
import {
  rows,
  update,
  sections,
  nextMeeting,
  tags,
  topics,
  flag,
  noteTitle,
  rules,
  dueLabel,
  dueOrder,
  groupKey,
  type Section,
  type Row,
  type WorkshopBook,
  type MaterialLink,
} from "./workshop";
import "./workshop.css";

type Props = {
  campaign: CampaignDetail;
  sessions: SessionSummary[];
  overview: () => void;
  openLine: (id: number) => void;
};
function BookLinks({ books }: { books: WorkshopBook[] }) {
  return (
    <>
      {books.map((b) => (
        <div key={b.id} className="ws-book">
          <Link to={"/workbooks/" + b.id}>{b.title} ↗</Link>
          <details className="wiki-details">
            <summary>
              {b.template_title} · Листы ({b.sheets})
            </summary>
            <div className="wiki-row">
              {b.sheetLinks?.map((s) => (
                <Link key={s.key} to={"/workbooks/" + b.id + "?sheet=" + encodeURIComponent(s.key)}>
                  {s.title}
                </Link>
              ))}
            </div>
          </details>
        </div>
      ))}
    </>
  );
}
function AdventureBook({ id, title }: { id: number; title: string }) {
  const books = useResource<WorkshopBook[]>("/workbooks/instances?project_type=adventure&project_id=" + id);
  return (
    <details className="wiki-details">
      <summary>Тетрадь приключения · {title}</summary>
      {books.error ? (
        <p role="alert">{books.error}</p>
      ) : !books.data ? (
        <p>Открываем тетради…</p>
      ) : books.data.length ? (
        <BookLinks books={books.data} />
      ) : (
        <ProjectWorkbooks type="adventure" id={id} inline />
      )}
    </details>
  );
}
const listPath = (id: number) => "/workbooks/instances?project_type=campaign&project_id=" + id;
export function CampaignWorkshop(props: Props) {
  const { campaign: c } = props;
  const list = useResource<WorkshopBook[]>(listPath(c.id));
  const [params] = useSearchParams();
  const [chosen, select] = useState<number>();
  const books = list.data?.filter((b) => b.workshop) ?? [];
  const old = list.data?.filter((b) => !b.workshop) ?? [];
  const selected = books.find((b) => b.id === chosen) ?? books[0];
  const path = selected ? "/workbooks/instances/" + selected.id : null;
  const fetched = useResource<WorkbookInstance>(path);
  const legacy = params.get("tab") === "Тетрадь",
    sheet = legacy && params.get("sheet");
  const previous = sheet && old.find((b) => b.sheetLinks?.some((s) => s.key === sheet));
  const tree = useResource<CampaignAdventureTree[]>(campaignPaths.tree(c.id));
  const error = list.error || fetched.error;
  const arcs = tree.data?.filter((a) => !a.is_default);
  return (
    <section className="ws">
      {books.length > 1 && (
        <label>
          Мастерская{" "}
          <select value={selected.id} onChange={(e) => select(Number(e.target.value))}>
            {books.map((b) => (
              <option key={b.id} value={b.id}>
                {b.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {previous && (
        <Link className="wiki-link" to={"/workbooks/" + previous.id + "?sheet=" + encodeURIComponent(sheet)}>
          Открыть прежний лист · {previous.sheetLinks?.find((s) => s.key === sheet)?.title} ↗
        </Link>
      )}
      {error && <p role="alert">{error}</p>}
      {!list.data && !error ? (
        <p>Открываем Мастерскую…</p>
      ) : (
        list.data && (
          <Desk
            {...props}
            key={chosen ?? "main"}
            tree={tree.data ?? []}
            selected={selected?.id}
            fetched={fetched.data}
          />
        )
      )}
      {c.type === "oneshot" && (
        <div className="ws-old">
          {tree.error ? (
            <p role="alert">{tree.error}</p>
          ) : arcs?.length ? (
            arcs.map((a) => <AdventureBook key={a.id} id={a.id} title={a.name} />)
          ) : (
            <p className="muted">Тетрадь приключения появится после его добавления в «Сюжет».</p>
          )}
        </div>
      )}
      {!!old.length && (
        <details className="wiki-details ws-old" open={legacy || undefined}>
          <summary>Прежние тетради · {old.length}</summary>
          <BookLinks books={old} />
        </details>
      )}
    </section>
  );
}

function Desk({
  campaign: c,
  sessions,
  overview,
  openLine,
  tree,
  fetched,
  selected,
}: Props & { tree: CampaignAdventureTree[]; fetched?: WorkbookInstance; selected?: number }) {
  const [saved, setSaved] = useState<WorkbookInstance>();
  const book =
    saved && (!selected || saved.id === selected) && (!fetched || saved.revision > fetched.revision) ? saved : fetched;
  const answers = book?.answers ?? {};
  const notes = rows(answers, "notes"),
    tasks = rows(answers, "tasks"),
    agreements = rows(answers, "rules"),
    reviews = rows(answers, "reviews");
  const [tab, setTab] = useState<Section>("notes");
  const [quick, setQuick] = useState("");
  const [q, query] = useState("");
  const [tag, setTag] = useState("");
  const [archive, setArchive] = useState(false);
  const [edit, show] = useState<Editing>();
  const [busy, working] = useState(false);
  const [error, warn] = useState("");
  const run = useAction(),
    client = useQueryClient();
  const meeting = nextMeeting(sessions, new Date().toLocaleDateString("sv"));
  const next = meeting.next;
  const session = useEntity<SessionDetail>("session", next?.id ?? null).data;
  const plan: Record<string, string> = { ...session?.passport, idea_notes: session?.idea_notes ?? "" };
  const prep = next
    ? SESSION_PASSPORT_FIELDS.map((f) => plan[f.key])
        .filter(Boolean)
        .join("\n")
    : !sessions.some((s) => s.status === "held")
      ? c.passport?.first_prep
      : "";
  const cover = c.thumbnail_image_url || c.background_image_url;
  const img = cover && isSafeImageUrl(cover) ? cover : null;
  const auth = useAuthenticatedFileUrl(img?.startsWith("/files/") ? img : null);
  const src = img?.startsWith("/files/") ? auth : img;
  const catalog = useResource<CampaignMaterial[]>(
    c.setting_id ? "/campaigns/" + c.id + "/passport/materials?setting=" + c.setting_id : null,
  );
  const stories = useResource<Lines>(linePath(c.id));
  const secrets = useResource<CampaignGrouped<StorySecret>>(campaignPaths.secrets(c.id));
  const lines = readLines(stories.data, secrets.data);
  const links: MaterialLink[] = [
    ...lines.map((l) => ({ key: "line:" + l.id, kind: "Сюжетная линия", title: stripMentions(l.title), line: l.id })),
    ...sessions.map((s) => ({
      key: "session:" + s.id,
      kind: "Встреча",
      title: sessionLabel(s) + " · " + s.date,
      href: "/sessions/" + s.id,
    })),
    ...Array.from(materials(c.id, tree, [], [], []).values(), (m) => ({
      key: m.key,
      kind: kinds[m.kind],
      title: stripMentions(m.title),
      href: m.href,
    })),
    ...(catalog.data ?? []).flatMap((m) => {
      const [kind, path] = target(m.ref, c.setting_id!);
      if (kind === "Приключение" && tree.some((a) => a.id === Number(m.ref.split(":")[1]))) return [];
      return [
        {
          key: "setting:" + c.setting_id + ":" + m.ref,
          title: stripMentions(m.name),
          kind,
          href: path.replace("campaign=base", "campaign=" + c.id),
        },
      ];
    }),
  ];
  const index = new Map(links.map((l) => [l.key, l]));
  const ruleFor = (i: number) => agreements.find((r) => r._id === "rule-" + i);
  const context = [
    c.passport?.promise,
    lines
      .filter((l) => l.status === 0)
      .map((l) => l.title)
      .join(", "),
    ruleFor(5)?.body,
    notes.find((n) => tags(n).includes("наблюдение") && !n.archive)?.body,
    prep,
    c.passport?.stakes,
  ].map((s) => stripMentions(s ?? ""));
  const active = tasks.filter((t) => !t.done);
  const done = tasks.filter((t) => t.done);
  const taskGroups = [
    ...new Set(
      [...active].sort((a, b) => dueOrder(a, sessions) - dueOrder(b, sessions)).map((r) => groupKey(r, sessions)),
    ),
  ];
  const pending = reviews.filter((r) => !r.done).sort((a, b) => dueOrder(a, sessions) - dueOrder(b, sessions));
  const recent = reviews.filter((r) => r.done);
  const allTags = [...new Set(notes.filter((n) => !!n.archive === archive).flatMap(tags))];
  const filtered = notes.filter(
    (n) =>
      !!n.archive === archive &&
      (!tag || tags(n).includes(tag)) &&
      [n.title, n.tags, n.body, index.get(n.link)?.title].join(" ").toLowerCase().includes(q.trim().toLowerCase()),
  );
  const fresh = (section: Section, row?: Row, values: Record<string, string> = {}, base = book): Editing => ({
    section,
    existing: !!row,
    row: row ?? { _id: randomUUID(), ...values },
    book: base?.id,
    revision: base?.revision ?? 0,
  });
  function open(section: Section, row?: Row, values?: Record<string, string>) {
    warn("");
    show(fresh(section, row, values));
  }
  function reset() {
    query("");
    setTag("");
  }
  async function save(section: Section, row: Row, follow?: "tasks" | "reviews") {
    if (busy) return;
    if (edit && (edit.book !== book?.id || edit.revision !== (book?.revision ?? 0))) {
      warn("Тетрадь изменилась. Скопируйте свой текст и откройте запись заново.");
      return;
    }
    const nextAnswers = update(answers, section, row);
    working(true);
    warn("");
    try {
      const result = await run(
        () =>
          book
            ? write.put<WorkbookInstance>("/workbooks/instances/" + book.id, {
                answers: nextAnswers,
                revision: book.revision,
              })
            : write.post<WorkbookInstance>("/workbooks/projects/campaign/" + c.id + "/workshop", {
                answers: nextAnswers,
              }),
        { affects: WORKBOOK_AFFECTS, retry: false },
      );
      if (!result) {
        warn("Не удалось сохранить. Ввод остался в форме.");
        return;
      }
      client.setQueryData(dataKeys.resource("/workbooks/instances/" + result.id), result);
      setSaved(result);
      if (follow) {
        const values: Record<string, string> =
          follow === "tasks"
            ? { title: noteTitle(row), note: row._id }
            : { topic: topics[3][0], title: row.title ?? "", seen: row.body ?? "" };
        show(fresh(follow, undefined, { ...values, link: row.link ?? "" }, result));
        return;
      }
      if (edit && !edit.existing) setTab(section);
      if (section === "notes" && (!edit?.existing || edit.row.archive !== row.archive)) {
        reset();
        setArchive(false);
      }
      if (!edit && section === "notes" && !notes.some((n) => n._id === row._id)) setQuick("");
      show(undefined);
    } finally {
      working(false);
    }
  }
  if (selected && !book) return <p>Открываем Мастерскую…</p>;

  function material(r: Row) {
    if (!r.link) return null;
    const m = index.get(r.link);
    return !m ? (
      <small className="muted">Связь недоступна</small>
    ) : m.line ? (
      <button className="wiki-link" onClick={() => openLine(m.line!)}>
        {m.title} ↗
      </button>
    ) : (
      <Link to={m.href!}>{m.title} ↗</Link>
    );
  }
  function head(title: string, extra?: ReactNode) {
    return (
      <div className="ws-heading">
        <h3>{title}</h3>
        {extra}
      </div>
    );
  }
  function noteGroup(title: string, list: Row[]) {
    if (!list.length) return null;
    return (
      <>
        {head(title, <small>{list.length}</small>)}
        {list.map((n) => (
          <div key={n._id} className="ws-note">
            <button
              className="ws-pin"
              aria-label={n.pin ? "Открепить" : "Закрепить"}
              aria-pressed={!!n.pin}
              disabled={busy}
              onClick={() => save("notes", { ...n, pin: flag(!n.pin) })}
            >
              {n.pin ? "★" : "☆"}
            </button>
            <div>
              <button className="ws-text" onClick={() => open("notes", n)}>
                {n.title && <b>{n.title}</b>}
                <span>{n.body || (!n.title ? "Без названия" : "")}</span>
              </button>
              <div className="ws-meta">
                {tags(n).map((t) => (
                  <button key={t} className="wiki-link" onClick={() => setTag(tag === t ? "" : t)}>
                    #{t}
                  </button>
                ))}
                {material(n)}
              </div>
            </div>
          </div>
        ))}
      </>
    );
  }
  function task(r: Row, side = false) {
    const n = notes.find((x) => x._id === r.note);
    return (
      <div key={r._id} className="ws-task">
        <input
          aria-label={r.title}
          type="checkbox"
          className="d-check"
          checked={!!r.done}
          disabled={busy}
          onChange={() => save("tasks", { ...r, done: flag(!r.done) })}
        />
        <div>
          <button className="ws-text" onClick={() => open("tasks", r)}>
            {r.title || "Без названия"}
          </button>
          {!side && (
            <div className="ws-meta">
              {material(r)}
              {n && (
                <button className="wiki-link" onClick={() => open("notes", n)}>
                  Из заметки · {noteTitle(n)}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }
  function review(r: Row) {
    return (
      <button className="ws-text ws-item" key={r._id} onClick={() => open("reviews", r)}>
        <small>{r.done ? "Разобрано" : dueLabel(r, sessions, true)}</small>
        {r.title || r.topic || "Без названия"}
      </button>
    );
  }
  const soon = active.filter((r) => groupKey(r, sessions) === meeting.key);
  const reminders = (
    <>
      {head(
        "К пересмотру",
        tab !== "reviews" && (
          <button className="wiki-link" onClick={() => setTab("reviews")}>
            Все темы ↗
          </button>
        ),
      )}
      {pending.length ? pending.map(review) : <p className="muted">Нет отложенных вопросов.</p>}
    </>
  );
  const tabNames = Object.entries(sections).map(([k, t]) => [
    k,
    t + (k === "tasks" && active.length ? " · " + active.length : ""),
  ]);
  const newTask = () => open("tasks", undefined, { due: String(meeting.number), session: next ? String(next.id) : "" });
  return (
    <div className="plot">
      <div className="wiki-row plot-tools">
        <h2>Мастерская</h2>
        <span className="muted ws-lock">Только Мастеру</span>
        <button className="d-btn" disabled={busy} onClick={newTask}>
          + Задача
        </button>
        <button className="d-btn d-btn--primary" disabled={busy} onClick={() => open("notes")}>
          + Заметка
        </button>
      </div>
      <div className="plot-tabs">
        {tabNames.map(([k, t]) => (
          <button key={k} aria-pressed={k === tab} onClick={() => setTab(k as Section)}>
            {t}
          </button>
        ))}
      </div>
      <select
        className="plot-phone"
        aria-label="Раздел Мастерской"
        value={tab}
        onChange={(e) => setTab(e.target.value as Section)}
      >
        {tabNames.map(([k, t]) => (
          <option key={k} value={k}>
            {t}
          </option>
        ))}
      </select>
      {error && !edit && <p role="alert">{error}</p>}
      <div className="ws-layout">
        <div>
          {tab === "notes" && (
            <>
              <form
                className="ws-quick"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (quick.trim()) void save("notes", { _id: randomUUID(), body: quick.trim() });
                }}
              >
                <textarea
                  aria-label="Быстрая запись"
                  disabled={busy}
                  placeholder="Записать мысль…"
                  rows={2}
                  value={quick}
                  onChange={(e) => setQuick(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit();
                  }}
                />
                <button className="d-btn d-btn--sm" disabled={busy || !quick.trim()}>
                  Записать →
                </button>
              </form>
              <div className="wiki-row ws-filter">
                <input
                  type="search"
                  aria-label="Поиск по заметкам"
                  placeholder="Поиск по заметкам…"
                  value={q}
                  onChange={(e) => query(e.target.value)}
                />
                <select aria-label="Теги" value={tag} onChange={(e) => setTag(e.target.value)}>
                  <option value="">Все теги</option>
                  {allTags.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
                <button
                  className="wiki-link"
                  onClick={() => {
                    reset();
                    setArchive(!archive);
                  }}
                >
                  {archive ? "Все заметки" : "Архив"}
                </button>
              </div>
              {archive ? (
                noteGroup("Архив", filtered)
              ) : (
                <>
                  {noteGroup(
                    "Закреплено",
                    filtered.filter((n) => n.pin),
                  )}
                  {noteGroup(
                    "Последние записи",
                    filtered.filter((n) => !n.pin),
                  )}
                </>
              )}
              {!filtered.length && (
                <p className="muted">
                  {q || tag ? (
                    <>
                      Совпадений нет.{" "}
                      <button className="wiki-link" onClick={reset}>
                        Сбросить фильтры
                      </button>
                    </>
                  ) : archive ? (
                    "В архиве пока нет записей."
                  ) : (
                    "Запишите первую идею в поле выше. Заголовок можно добавить позже."
                  )}
                </p>
              )}
            </>
          )}
          {tab === "tasks" && (
            <>
              {!active.length && (
                <p>
                  Открытых задач нет.{" "}
                  <button className="wiki-link" onClick={newTask}>
                    Создать задачу
                  </button>
                </p>
              )}
              {taskGroups.map((k) => {
                const group = active.filter((t) => groupKey(t, sessions) === k);
                return (
                  <div key={k} className="ws-group">
                    {head(dueLabel(group[0], sessions))}
                    {group.map((t) => task(t))}
                  </div>
                );
              })}
              {!!done.length && (
                <details className="wiki-details">
                  <summary>Выполненные · {done.length}</summary>
                  {done.map((t) => task(t))}
                </details>
              )}
            </>
          )}
          {tab === "rules" && (
            <>
              {head(
                "Правила нашей группы",
                <button className="d-btn d-btn--sm" onClick={() => open("rules")}>
                  + Добавить
                </button>,
              )}
              {[
                ...rules.map(([title], i) => ruleFor(i) ?? { _id: "rule-" + i, title, body: "" }),
                ...agreements.filter((r) => !rules.some((_, i) => r._id === "rule-" + i)),
              ].map((r) => (
                <button
                  key={r._id}
                  className="ws-text ws-item"
                  onClick={() =>
                    open(
                      "rules",
                      agreements.find((a) => a._id === r._id),
                      r,
                    )
                  }
                >
                  <b>{r.title || "Договорённость"}</b>
                  {r.body || "＋"}
                </button>
              ))}
            </>
          )}
          {tab === "reviews" && (
            <>
              {head("Что хочется обдумать?")}
              {topics.map(([title, hint]) => (
                <button
                  className="ws-text ws-item"
                  key={title}
                  onClick={() => open("reviews", undefined, { topic: title })}
                >
                  <b>{title}</b>
                  <span>{hint}</span>
                </button>
              ))}
            </>
          )}
        </div>
        <div className="ws-side">
          {tab === "notes" && (
            <>
              {src && <img src={src} alt="" className="ws-cover" />}
              {head(
                "К сессии №" + meeting.number,
                <button className="wiki-link" onClick={() => setTab("tasks")}>
                  Все задачи ↗
                </button>,
              )}
              {soon.length ? (
                soon.map((t) => task(t, true))
              ) : (
                <p>
                  Открытых задач нет.{" "}
                  <button className="wiki-link" onClick={newTask}>
                    Добавить задачу
                  </button>
                </p>
              )}
            </>
          )}
          {tab === "tasks" && (
            <>
              {head(next ? sessionLabel(next) : "План встречи")}
              <p>{stripMentions(prep || "Здесь появится план встречи.")}</p>
              {next ? (
                <Link to={"/sessions/" + next.id + "?tab=Подготовка"}>К подготовке ↗</Link>
              ) : (
                <button className="wiki-link" onClick={overview}>
                  В «Обзор» ↗
                </button>
              )}
            </>
          )}
          {tab === "rules" ? (
            <>
              {head(
                "Из паспорта",
                <button className="wiki-link" onClick={overview}>
                  В обзор ↗
                </button>,
              )}
              <p>
                {[c.passport?.format, c.passport?.regularity, c.passport?.horizon].filter(Boolean).join(" · ") ||
                  "Параметры пока не заданы."}
              </p>
              {head("Нулевая сессия")}
              <p>Выберите тему и запишите только то, о чём договорились.</p>
              <details className="wiki-details">
                <summary>Вопросы для обсуждения</summary>
                {rules.map(([, hint]) => (
                  <p key={hint}>{hint}</p>
                ))}
              </details>
              <p className="muted">Личные причины указывать не нужно. Записи доступны только Мастеру.</p>
            </>
          ) : (
            reminders
          )}
          {tab === "reviews" && recent.length > 0 && (
            <>
              {head("Предыдущие пересмотры")}
              {recent.map(review)}
            </>
          )}
        </div>
      </div>
      {edit && (
        <WorkshopDialog
          key={edit.row._id}
          draft={edit}
          busy={busy}
          links={links}
          notes={notes}
          tasks={tasks}
          sessions={sessions}
          context={context}
          error={error}
          cancel={() => {
            show(undefined);
            warn("");
          }}
          open={open}
          save={(row, follow) => save(edit.section, row, follow)}
        />
      )}
    </div>
  );
}
