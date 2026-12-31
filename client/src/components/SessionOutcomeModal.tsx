import { useEffect, useState } from "react";
import { Modal } from "./Modal";
import { useConfirm } from "../hooks/useConfirm";
import { loadHideFinance } from "../financePrivacy";
import { errorText, useAfterWrite, useEntity, write } from "../data/hooks";
import { showSaveError } from "../data/notices";
import { Link } from "react-router-dom";
import { sessionMoneyAffects } from "../data/sessions";
import type { SessionDetail } from "../types";

interface Props {
  sessionId: number;
  onClose: () => void;
  onSaved?: () => void;
}

export function SessionOutcomeModal({ sessionId, onClose, onSaved }: Props) {
  const stored = useEntity<SessionDetail>("session", sessionId);
  // При открытии один раз копируем отметки из кэша в форму.
  // Перечитывание посреди заполнения набранное не затирает.
  const [session, setSession] = useState<SessionDetail | null>(null);
  const [saving, setSaving] = useState(false);
  const [external,skip]=useState(false);
  const [bill,setBill]=useState<number[]>([]);
  const [dialog, confirm] = useConfirm();
  const afterWrite = useAfterWrite();
  const hideFinance = loadHideFinance();

  useEffect(() => {
    if (session || !stored.data) return;
    setSession(stored.data);
  }, [stored.data, session]);

  const loading = (session == null && stored.error == null);

  const held = session?.status === "held";

  const manual=session?.price?.policy==="manual";
  const late=session?.price?.policy==="late";

  function updateField(
    playerId: number,
    field: "attended",
    value: number
  ) {
    if (!session) return;
    setSession({
      ...session,
      attendance: session.attendance.map((a) =>
        a.player_id === playerId ? { ...a, [field]: value } : a
      ),
    });
  }

  async function persist(status: "held"|"cancelled") {
    if (!session || saving) return;
    setSaving(true);
    const affects = [...sessionMoneyAffects(sessionId, session.campaign_id), ...(status === "cancelled" ? [{ path: "/archive" }] : [])];
    try {
      if (status==="cancelled") await write.put(`/sessions/${sessionId}`,{status});
      else await write.put(`/sessions/${sessionId}`, {status,bill,external,
        ...(session.price ? {participants:session.attendance.filter(a=>a.attended&&a.eligible!==0).map(a=>a.player_id), revision:session.price.revision} : {})});
      afterWrite(affects);
      onClose();
      onSaved?.();
    } catch (e) {
      afterWrite(affects);
      showSaveError(`Итог сессии не сохранился: ${errorText(e)}`);
    } finally {
      setSaving(false);
    }
  }

  async function handleNotHeld() {
    const ok = await confirm({
      title: "Игра не состоялась?",
      message: "Встреча останется в отменённых. Восстановить её можно в профиле.",
      confirmLabel: "Не состоялась",
      cancelLabel: "Назад",
      danger: true,
    });
    if (ok) await persist("cancelled");
  }

  return (
    <Modal onClose={onClose}>
      {dialog}
      <div className="stack session-outcome-modal" style={{ gap: 12 }}>
        <h3 style={{ margin: 0 }}>
          {held ? "Оплата и итоги" : "Сессия состоялась?"}
          {session ? ` — ${session.date}` : ""}
        </h3>

        {loading && <div className="muted" style={{ fontSize: "var(--fs-meta)" }}>Загрузка…</div>}

        {session?.live_mode && <Link to={"/sessions/"+session.id+"/live"} onClick={onClose}>Завершить игру в Пульте →</Link>}
        {!loading && session && !session.live_mode && (
          <>
            {!hideFinance && session.price && session.price.model!=="free" && (
              <p>{session.price.model==="month" ? "За месяц начисляйте отдельно." :
                `Ставка ${session.price.amount/100} ${session.price.unit || "без валюты"}.`}
                {" "}<Link to={`/campaigns/${session.campaign_id}?tab=Оплата`} onClick={onClose}>Начисления и платежи →</Link>
              </p>
            )}
            {!held&&session.price&&!session.price.booked&&<label><input type="checkbox" checked={external} onChange={e=>skip(e.target.checked)}/> Уже рассчитались вне приложения</label>}
            {session.attendance.length === 0 && (
              <div className="muted" style={{ fontSize: "var(--fs-meta)" }}>
                В составе кампании нет игроков.
              </div>
            )}

            {session.attendance.length > 0 && (
              <table className="session-attendance-table">
                <thead>
                  <tr>
                    <th>Игрок</th>
                    <th>
                      <label className="sp-check-head" title="Отметить/снять всех">
                        <input
                          type="checkbox" disabled={held}
                          checked={session.attendance.every((a) => !!a.attended)}
                          onChange={() => {
                            const all = session.attendance.every((a) => !!a.attended);
                            const next = session.attendance.map((a) => ({ ...a, attended: all ? 0 : 1 }));
                            setSession({ ...session, attendance: next });
                          }}
                        />
                        Пришёл
                      </label>
                    </th>
                    {(manual || late) && !held && <th>{manual?"Начислить":"Поздняя отмена"}</th>}
                  </tr>
                </thead>
                <tbody>
                  {session.attendance.map((a) => {
                    return (
                      <tr key={a.player_id}>
                        <td data-label="Игрок">
                          {a.name}
                        </td>
                        <td data-label="Пришёл">
                          <input
                            type="checkbox" disabled={held||a.eligible===0}
                            aria-label={`Пришёл · ${a.name}`}
                            checked={!!a.attended}
                            onChange={(e) => updateField(a.player_id, "attended", e.target.checked ? 1 : 0)}
                          />
                        </td>
                        {(manual || late) && !held && <td><input type="checkbox" aria-label={`Начислить · ${a.name}`}
                          disabled={external||a.eligible===0} checked={bill.includes(a.player_id)} onChange={e=>setBill(e.target.checked ? [...bill,a.player_id] : bill.filter(p=>p!==a.player_id))} /></td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}

          </>
        )}

        {(
          <div className="row" style={{ justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
            <button onClick={onClose} disabled={saving}>Отмена</button>
            {!held && (
              <button className="danger" disabled={loading || !session || saving || !!session.live_mode} onClick={handleNotHeld}>
                Не состоялась
              </button>
            )}
            <button
              className="primary"
              disabled={loading || !session || saving || !!session.live_mode}
              onClick={() => held ? onClose() : persist("held")}
            >
              {held ? "Закрыть" : !external&&session?.price?.amount ? "Подтвердить проведение и расчёт" : "Состоялась"}
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
