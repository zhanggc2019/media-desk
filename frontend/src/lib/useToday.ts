import { useEffect, useState } from "react";
import { dayKey } from "./utils";

export function useToday() {
  const [day, setDay] = useState(() => new Date());
  useEffect(() => {
    const syncDate = () => {
      const now = new Date();
      if (dayKey(day) !== dayKey(now)) setDay(now);
    };
    const next = new Date(day);
    next.setHours(24, 0, 0, 0);
    const timer = window.setTimeout(syncDate, next.getTime() - Date.now() + 50);
    document.addEventListener("visibilitychange", syncDate);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", syncDate);
    };
  }, [day]);
  return day;
}
