import { useRef } from "react";
import { calendarDay, clockTime } from "@shared/firstMeeting";
import { write } from "./hooks";

interface Meeting {
  campaign_id: number;
  date: string;
  start_time: string | null;
  status?: string;
  profile?: {title:string; format:string; place:string; duration:number; message:string; series:string};
  payment_override?: string | null;
  stake_override?: number;
}

// Ключ живёт до подтверждения всей формы (включая повторяющиеся даты).
// getRandomValues доступен и в браузере телефона через HTTP в LAN.
export function useMeetingCommand() {
  const keys = useRef(new Map<string,string>());
  return {
    async submit(body: Meeting) {
      if (!calendarDay(body.date) || !clockTime(body.start_time)) throw new Error("Проверьте дату и время");
      const signature = JSON.stringify(body);
      let key = keys.current.get(signature);
      if (!key) {
        key = crypto.getRandomValues(new Uint32Array(4)).join("-");
        keys.current.set(signature, key);
      }
      return write.post<{ id: number }>("/sessions", { ...body, command_id: key });
    },
    complete() { keys.current.clear(); },
  };
}
