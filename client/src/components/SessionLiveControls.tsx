import { errorText, useAction, useResource, write } from "../data/hooks";
import { sessionMoneyAffects, sessionPaths } from "../data/sessions";
import { useConfirm } from "../hooks/useConfirm";
import type { LiveSession, SessionDetail, SessionLiveMode } from "../types";
import "./SessionNotesChat.css";
import { showSaveError } from "../data/notices";
import { useNavigate } from "react-router-dom";
import { useState, type ReactNode } from "react";
import { Modal } from "./Modal";
import { useCombat } from "../combat/useCombat";
import { setCombatModeOpen } from "../combat/combatModeStore";
import { useSoundEngineOptional } from "../sound/engine";
import { useSessionSystemCode } from "./litm/pult/useLitmRibbon";

// «Начать» / «Завершить» (гриллинг 2026-09-28, Q38, Q45, Q46). Идёт одна
// сессия на всё приложение: по ней правая панель знает, куда писать ленту.
// «Завершить» — бывшее «Сохранить и завершить сессию» из карточки «Основных
// событий»: сессия становится проведённой, окно итога — по настройке Пульта.

export function SessionLiveControls({
  session,
  onFinished,
  pult,
  onStarted,
  startOnly = false,
}: {
  session: SessionDetail;
  onFinished?: () => void;
  /** Кнопка пульта в шапке сессии: встаёт перед «Начать», чтобы главная
   *  кнопка была последней (макет Roll-Prep, Q2). Кнопки — вида «Д». */
  pult?: ReactNode;
  onStarted?: () => void;
  startOnly?: boolean;
}) {
  const navigate = useNavigate();
  const state = useResource<{ suspended?: number; paused_at?: number }>(
    pult && session.status === "planned" ? "/sessions/" + session.id + "/pult" : null,
  ).data;
  const run = useAction();
  const [dialog, confirm] = useConfirm();
  const combat = useCombat(session.id);
  const sound = useSoundEngineOptional();
  // «Завершить» посреди боя (Q24, Q74): закончить бой или продолжить его в следующей сессии.
  const [battleAsk, setBattleAsk] = useState(false);
  // В LitM бой — конфликт «Вызовов» (Д33): переезжают лента, сцена и спотлайт.
  const litm = useSessionSystemCode(session.id) === "litm";
  const affects = [...sessionMoneyAffects(session.id, session.campaign_id), { path: sessionPaths.live() }];

  async function start(mode: SessionLiveMode) {
    if (mode === "rehearsal") {
      navigate("/sessions/" + session.id + "/live?trial=1");
      return;
    }
    try {
      await write.post("/sessions/" + session.id + "/live", { mode });
      await run(async () => true, { affects });
      onStarted?.();
    } catch (e) {
      const other = (e as { payload?: { live?: LiveSession } }).payload?.live;
      if (!other) {
        showSaveError(errorText(e));
        return;
      }
      if (
        await confirm({
          title: "Другая встреча ещё идёт",
          message:
            "Сессия №" +
            other.session_number +
            " · " +
            other.campaign_name +
            ". Сначала приостановите или завершите её.",
          confirmLabel: "К встрече",
        })
      )
        navigate("/sessions/" + other.id + "/live");
    }
  }

  async function finish() {
    if (pult && session.live_mode === "live") {
      navigate("/sessions/" + session.id + "/live?finish=1");
      return;
    }
    if (session.live_mode !== "rehearsal" && session.combat_active) {
      setBattleAsk(true);
      return;
    }
    await finishSession();
  }

  async function endBattleThenFinish() {
    setBattleAsk(false);
    await combat.stopCombat();
    await finishSession();
  }

  async function carryThenFinish() {
    setBattleAsk(false);
    const carried = await run(() => write.post(`/sessions/${session.id}/combat/carry`, {}), {
      affects: [{ kind: "session" }, { path: "/initiative-entries" }],
    });
    if (carried === undefined) return;
    setCombatModeOpen(session.id, false);
    sound?.exitCombat();
    await finishSession();
  }

  async function finishSession() {
    const rehearsal = session.live_mode === "rehearsal";
    const done = await run(() => write.post(`/sessions/${session.id}/live`, { mode: null }), {
      affects: rehearsal ? [] : affects,
    });
    if (done !== undefined && !rehearsal) onFinished?.();
  }

  if (pult && (state?.suspended || state?.paused_at))
    return (
      <div className="row">
        {pult}
        <button className="d-btn d-btn--primary" onClick={() => navigate("/sessions/" + session.id + "/live")}>
          Продолжить встречу
        </button>
      </div>
    );
  if (startOnly)
    return (
      <>
        {dialog}
        <button className="d-btn d-btn--primary" onClick={() => void start("live")}>
          Начать игру
        </button>
      </>
    );
  // Проведённую или отменённую не начинают: кнопка на странице такой сессии
  // была бы лишним органом управления.
  if (!session.live_mode && session.status !== "planned") return pult ? <>{pult}</> : null;
  // Кнопки «Д»: малые; главная (кислота) — только «Начать» в шапке сессии.
  // На Пульте «идёт» говорят часы, значок там лишний.
  const sm = "d-btn d-btn--sm";

  return (
    <div className="row session-live-controls">
      {dialog}
      {battleAsk && (
        <Modal onClose={() => setBattleAsk(false)}>
          <div className="stack">
            <h3 style={{ margin: 0 }}>{litm ? "Вызовы не закончены" : "Бой не закончен"}</h3>
            <p style={{ margin: 0 }}>
              Идёт {combat.battle ? <b>«{combat.battle.name}»</b> : litm ? "конфликт" : "бой"}
              {litm
                ? "."
                : `: раунд ${session.combat_round || 1}, в строю ${combat.aliveSorted.filter((e) => e.kind === "creature").length}.`}
            </p>
            <p style={{ margin: 0 }}>
              {combat.battle?.carry_target
                ? `Продолжить — ${litm ? "лента вызовов с пределами и статусами, сцена и спотлайт" : "бойцы со всеми хитами, эффектами и счётчиками"} переедут в сессию ${combat.battle.carry_target.number} (${new Date(`${combat.battle.carry_target.date}T00:00:00`).toLocaleDateString("ru-RU", { day: "numeric", month: "long" })}); её пульт откроется в ${litm ? "«Вызовах»" : "боевом режиме"}.`
                : `Следующей сессии кампании ещё нет — ${litm ? "конфликт" : "бой"} встанет в первую, которую заведёте, и её пульт откроется в ${litm ? "«Вызовах»" : "боевом режиме"}.`}
            </p>
            <div className="row" style={{ justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
              <button type="button" onClick={() => setBattleAsk(false)}>
                Отмена
              </button>
              <button type="button" onClick={() => void endBattleThenFinish()}>
                {litm ? "Закончить вызовы" : "Завершить бой"}
              </button>
              <button type="button" className="primary" autoFocus onClick={() => void carryThenFinish()}>
                {combat.battle?.carry_target
                  ? `Продолжить в сессии ${combat.battle.carry_target.number}`
                  : "Продолжить в следующей"}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {session.live_mode === "rehearsal" ? (
        <>
          {pult && <span className="session-live-controls__badge">Прогон</span>}
          <button type="button" className={sm} onClick={() => void finish()}>
            Закончить прогон
          </button>
          {pult}
        </>
      ) : session.live_mode ? (
        <>
          {pult && <span className="session-live-controls__badge">Идёт</span>}
          <button type="button" className={sm} onClick={() => void finish()}>
            Завершить
          </button>
          {pult}
        </>
      ) : pult ? (
        <>
          <button
            type="button"
            className={sm}
            title="Всё как в игре, но игроки ничего не видят, а после «Закончить прогон» вечер возвращается как был"
            onClick={() => void start("rehearsal")}
          >
            Тестовый прогон
          </button>
          {pult}
          <button type="button" className="d-btn d-btn--primary" onClick={() => void start("live")}>
            Начать
          </button>
        </>
      ) : (
        <>
          <button type="button" className={sm} onClick={() => void start("live")}>
            Начать
          </button>
          <button
            type="button"
            className={sm}
            title="Всё как в игре, но игроки ничего не видят, а после «Закончить прогон» вечер возвращается как был"
            onClick={() => void start("rehearsal")}
          >
            Тестовый прогон
          </button>
        </>
      )}
    </div>
  );
}

/**
 * Полоса прогона над любой страницей (Q43, Q47): напоминает, что правки
 * карточек сохранятся, а вечер — нет, и даёт закончить прогон откуда угодно.
 * Незакрытый прогон после перезапуска виден тут же — молча он не висит.
 */
export function RehearsalStrip() {
  const live = useResource<LiveSession | null>(sessionPaths.live()).data ?? null;
  const run = useAction();
  if (live?.live_mode !== "rehearsal") return null;
  return (
    <div className="rehearsal-strip" role="status">
      <span>
        Тестовый прогон · сессия №{live.session_number}, «{live.campaign_name}» · игроки не видят, правки карточек
        сохраняются
      </span>
      <button
        type="button"
        className="comp-mini"
        onClick={() => void run(() => write.post(`/sessions/${live.id}/live`, { mode: null }), { affects: [] })}
      >
        Закончить прогон
      </button>
    </div>
  );
}
