import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useResource } from "../data/hooks";
import { MonthCalendar, type CalendarEvent } from "../components/MonthCalendar";
import { PageFrame } from "../components/PageFrame";
import { loadHideFinance } from "../financePrivacy";
import { reminderDueLabel } from "../data/sessions";
import type { ReminderDue } from "../types";

interface DashboardSession {
  id: number;
  campaign_id: number;
  campaign_name: string;
  date: string;
  title: string | null;
  start_time: string | null;
  status: "planned" | "held" | "cancelled";
}

interface UnpaidSession {
  currency?: string;
  session_id: number;
  campaign_id: number;
  campaign_name: string;
  date: string;
  title: string | null;
  expected: number;
  paid: number;
}

interface GmReminder {
  id: number;
  target_type: "player" | "campaign";
  target_id: number;
  message: string;
  created_at: string;
  due?: ReminderDue | null;
}

interface Dashboard {
  unpaidSessions: UnpaidSession[];
  reminders: GmReminder[];
  sessions: DashboardSession[];
}

// Player-role replacement for the GM's HomeCalendarPage — the GM version
// reads /calendar and /finance/summary, both gated to gm role (see
// server/src/services/playerAccess.ts), so a player account got a blank
// page there. This reads /player/dashboard instead, same endpoint
// player-app's Главная uses.
export function PlayerHomePage() {
  const state = useResource<Dashboard>("/player/dashboard");
  const dashboard = state.data;
  const error = state.error;
  const navigate = useNavigate();
  const [day, selectDay] = useState("");

  if (error && !dashboard) return <div className="card">Не загрузилось: {error} <button onClick={state.reload}>Повторить</button></div>;
  if (!dashboard) return <p className="muted">Загрузка…</p>;

  const { unpaidSessions, reminders, sessions } = dashboard;

  const listed = sessions.filter(s => day ? s.date === day : s.status === "planned")
    .sort((a,b) => (a.date + (a.start_time || "99")).localeCompare(b.date + (b.start_time || "99")));
  const events: CalendarEvent[] = sessions.map((s) => ({
    id: s.id,
    date: s.date,
    status: s.status,
    label: s.campaign_name,
    startTime: s.start_time,
  }));

  return (
    <PageFrame section="home" title="Главная">

      {reminders.length > 0 && (
        <div className="stack">
          {reminders.map((r) => (
            <div key={r.id} className="card" style={{ gap: 4, borderLeft: "1px solid var(--accent)" }}>
              <span className="muted">
                {r.target_type === "campaign" ? "Напоминание по кампании" : "Напоминание от мастера"}
                {r.due && ` · ${reminderDueLabel(r.due)}`}
              </span>
              <div style={{ whiteSpace: "pre-wrap" }}>{r.message}</div>
            </div>
          ))}
        </div>
      )}

      {(day || listed.length > 0) && <section className="card stack">
        <h3>{day ? day.split("-").reverse().join(".") : "Запланированные встречи"}</h3>
        {day && <button onClick={() => selectDay("")}>Все запланированные</button>}
        {!listed.length && <span>На этот день встреч нет.</span>}
        {listed.map(s => <Link className="meeting-time" key={s.id} to={"/campaigns/" + s.campaign_id}>
            <strong>{s.date.split("-").reverse().join(".")} · {s.start_time || "Время уточняется"}</strong>
            <span>{s.campaign_name}{s.status === "cancelled" ? " · отменена" : s.status === "held" ? " · проведена" : ""}</span>
          </Link>)}
      </section>}
      <MonthCalendar
        events={events}
        onDayClick={selectDay}
        onEventClick={(e) => {
          const s = sessions.find((s) => s.id === e.id);
          if (!s) return;
          navigate(`/campaigns/${s.campaign_id}`);
        }}
      />
      {events.length === 0 ? (
        <p className="muted">Пока нет сессий — календарь пуст.</p>
      ) : (
        events.filter((e) => e.status !== "cancelled").length === 0 && <p className="muted">Все сессии отменены — история в Архиве</p>
      )}

      {!loadHideFinance() && unpaidSessions.length > 0 && (
        <div className="stack">
          <strong>Не оплачено</strong>
          {unpaidSessions.map((s) => (
            <div key={s.session_id} className="card stack" style={{ gap: 4, borderLeft: "1px solid var(--accent)" }}>
              <Link to={`/campaigns/${s.campaign_id}`}>
                {s.date} — {s.campaign_name}
                {s.title && ` (${s.title})`}
              </Link>
              <span className="muted">
                Оплачено {s.paid} из {s.expected} {s.currency}
              </span>
            </div>
          ))}
        </div>
      )}
    </PageFrame>
  );
}
