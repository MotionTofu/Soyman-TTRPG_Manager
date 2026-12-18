import { isBusyEditing, notifyDataChanged } from "../dataSync";
import { reportRequest, setJournalSender } from "../data/journal";
import { queryClient } from "../data/queryClient";

const BASE = "/api";
const TOKEN_KEY = "rpgManagerAuthToken";

// Auth is always on — every deployment (local desktop included) logs in and
// carries a bearer token; LoginGate.tsx shows the login/setup form on 401.
let token: string | null = sessionStorage.getItem(TOKEN_KEY) ?? localStorage.getItem(TOKEN_KEY);
let onUnauthorized: (() => void) | null = null;

// Другое окно («Новое окно» — в нём регистрируется/входит другой мастер
// или тот же) сменило токен в localStorage, а наш токен в памяти застыл на
// значении, прочитанном при загрузке модуля. Если это не слушать, окно,
// открытое до входа, продолжает слать запросы без токена: чтения тихо
// отдают пустоту, любая запись отвечает 401, и на экране не меняется
// ничего — работа теряется без предупреждения (П0.6).
// storage-событие приходит только в *другие* окна того же адреса, поэтому
// собственный вход/выход этот слушатель не заденет (setAuthToken в этом же
// окне storage не порождает).
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key !== TOKEN_KEY || sessionStorage.getItem(TOKEN_KEY)) return;
    const next = localStorage.getItem(TOKEN_KEY);
    if (next === token) return;
    token = next;
    // Токен сменился — перезагружаемся, чтобы страницы перечитали юзера и
    // сбросили кеш currentUser (как LoginScreen и делает на входе). Но не
    // под руками: если в этом окне печатают, дожидаемся возврата фокуса,
    // иначе потеряем тот самый недописанный текст, который и защищаем.
    if (isBusyEditing() || !document.hasFocus()) {
      window.addEventListener("focus", () => window.location.reload(), { once: true });
    } else {
      window.location.reload();
    }
  });
}

// Отправщик журнала — прямым fetch, мимо request(): иначе отправка записей
// сама порождала бы записи, а при упавшем сервере — бесконечно.
setJournalSender(async (entries) => {
  const res = await fetch(`${BASE}/client-journal`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : undefined),
    },
    body: JSON.stringify({ entries }),
  });
  if (!res.ok) throw new Error(`журнал: ${res.status}`);
});

export function getAuthToken(): string | null {
  return token;
}
export function setAuthToken(next: string | null, remember = !!localStorage.getItem(TOKEN_KEY)): void {
  token = next;
  sessionStorage.removeItem(TOKEN_KEY);
  if (!remember || !next) localStorage.removeItem(TOKEN_KEY);
  if (next) (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, next);
}
export function setUnauthorizedHandler(fn: (() => void) | null): void {
  onUnauthorized = fn;
}

// /files URLs теперь подписываются сервером короткоживущим HMAC ?sig=&exp= (60с)
// — клиент больше не клеит ?token= (JWT 7д) в URL, чтобы не светить токен в
// логах/Referer/History (audit P0 C-01, server/src/index.ts signFileUrls).
// withFileTokens оставлен как identity для совместимости — прямой <img src>
// без заголовка всё равно получит уже подписанный URL из JSON.
function withFileTokens<T>(value: T): T {
  return value;
}

/**
 * Правка мимо слоя данных (страница ещё не переведена, docs/adr/0001): что она
 * задела, неизвестно. Другим окнам уходит безадресный сигнал — они перечитают
 * всё, — а кэш слоя в этом окне помечается устаревшим целиком по той же
 * причине. Без второго переведённая страница, открытая следом за такой
 * правкой, до 30 секунд показывала бы старое.
 */
function announceUnaddressedWrite(): void {
  notifyDataChanged();
  void queryClient.invalidateQueries();
}

/**
 * `broadcast: false` — не объявлять правку другим окнам. Так пишет слой данных
 * (data/hooks.ts): он шлёт сигнал сам и с адресатом, а безадресный сигнал
 * транспорта заставил бы другое окно перечитать всё.
 */
type RequestOptions = RequestInit & { timeoutMs?: number; broadcast?: boolean; responseType?: "text" };

async function request<T>(path: string, options?: RequestOptions): Promise<T> {
  const method = (options?.method ?? "GET").toUpperCase();
  const { timeoutMs: rawTimeout, broadcast = true, responseType, ...rest } = (options ?? {}) as RequestOptions;
  const timeoutMs = rawTimeout ?? 10000;
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (rest.signal) {
    rest.signal.addEventListener("abort", onExternalAbort, { once: true });
  }
  // Журнал медленных запросов и ошибок (data/journal.ts): транспорт сообщает о
  // каждом запросе, в журнал попадают только те, что шли дольше секунды или
  // закончились ошибкой. Так он работает для всех страниц сразу, в том числе
  // ещё не переведённых на слой данных.
  const started = performance.now();
  const report = (status: number | null, error?: string, aborted?: boolean) =>
    reportRequest({ method, path, status, durationMs: performance.now() - started, error, aborted });
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...rest,
      signal: controller.signal,
      headers: {
        ...(rest.body && !(rest.body instanceof FormData)
          ? { "Content-Type": "application/json" }
          : undefined),
        ...(token ? { Authorization: `Bearer ${token}` } : undefined),
        ...(rest.headers as Record<string, string> | undefined),
      },
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") {
      if (timedOut) {
        report(null, `таймаут ${timeoutMs} мс`);
        throw new Error(`Сервер не отвечает (таймаут ${Math.round(timeoutMs / 1000)} с) — попробуйте ещё раз`);
      }
      report(null, "отменён", true);
      throw e;
    }
    report(null, (e as Error).message || "сеть недоступна");
    throw e;
  } finally {
    clearTimeout(timeout);
    if (rest.signal) rest.signal.removeEventListener("abort", onExternalAbort);
  }
  if (res.status === 401) onUnauthorized?.();
  if (!res.ok) {
    // The server's error handler returns { error: "message" }; surface just
    // that instead of the raw "500 …: {json}" so UI shows a clean message.
    const text = await res.text();
    // Неизвестный путь Express отвечает HTML-страницей, а не JSON: без этой
    // проверки разметка целиком уезжала в текст ошибки на экране и в журнал.
    const isHtml = /^\s*<(!doctype|html)/i.test(text);
    let message = text && !isHtml ? text : `${res.status} ${res.statusText}`.trim();
    try {
      const parsed = JSON.parse(text);
      if (parsed?.error) message = parsed.error;
    } catch {
      /* not JSON — keep the raw text */
    }
    report(res.status, message);
    // Structured failures (e.g. 409 decision codes with a match payload)
    // travel on the error for callers that branch on them; message-only
    // readers like errorText() are unaffected.
    const failure = new Error(message) as Error & { status: number; payload: unknown };
    failure.status = res.status;
    try {
      failure.payload = JSON.parse(text);
    } catch {
      failure.payload = null;
    }
    throw failure;
  }
  report(res.status);
  // Любая удачная правка — повод остальным окнам приложения обновиться: они
  // работают с той же базой, но своей копией уже загруженных данных.
  if (method !== "GET" && broadcast) announceUnaddressedWrite();
  // A successful bodyless DELETE is complete; parsing JSON would report a failure after the server committed.
  if (res.status === 204) return (responseType === "text" ? "" : undefined) as T;
  return responseType === "text" ? await res.text() as T : withFileTokens(await res.json());
}

export const api = {
  getText: (path: string, options?: RequestOptions) => request<string>(path, { ...options, responseType: "text" }),
  get: <T>(path: string, options?: RequestOptions) => request<T>(path, options),
  post: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>(path, {
      method: "POST",
      body: body instanceof FormData ? body : JSON.stringify(body ?? {}),
      ...options,
    }),
  put: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>(path, { method: "PUT", body: JSON.stringify(body ?? {}), ...options }),
  del: <T>(path: string, options?: RequestOptions) => request<T>(path, { method: "DELETE", ...options }),
};

// A handful of delete routes (gallery images, a location's map) can respond
// 409 { needsChoice: true } when the file being removed is the *last*
// remaining link to its content anywhere in the vault (see
// server/src/services/vaultDedup.ts) — everywhere else, deletion just
// proceeds normally. Returns false if the user backs out entirely (nothing
// was deleted); throws on a real server error.
//
// Задетое объявляет вызывающий — через слой данных (`afterWrite`): отсюда
// раньше уходил безадресный сигнал, и другие окна перечитывали всё.
export async function deleteFileWithChoice(path: string): Promise<boolean> {
  const doDelete = (mode?: "forever" | "archive") =>
    fetch(`${BASE}${path}${mode ? `?mode=${mode}` : ""}`, {
      method: "DELETE",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });

  let res = await doDelete();
  if (res.status === 409) {
    const toArchive = confirm(
      "Это последняя копия этого файла в хранилище.\n\nOK — отправить в архив (файл останется доступен на странице «Архив»).\nОтмена — выбрать «удалить навсегда»."
    );
    if (toArchive) {
      res = await doDelete("archive");
    } else {
      const forever = confirm("Удалить файл НАВСЕГДА без возможности восстановления?");
      if (!forever) return false;
      res = await doDelete("forever");
    }
  }
  if (!res.ok) throw new Error(await res.text());
  return true;
}
