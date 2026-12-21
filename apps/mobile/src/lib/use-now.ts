import { useEffect, useState } from "react";

const MINUTE_MS = 60_000;
/** A smaller difference is not worth another render (a screen that has only just opened). */
const MIN_STEP_MS = 1000;

/** Current time, re-rendering every `intervalMs` so countdowns stay live. */
export const useNow = (intervalMs = MINUTE_MS): number => {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = () => {
      const at = Date.now();
      setNow((shown) => (at - shown < MIN_STEP_MS ? shown : at));
    };
    // Paused screens keep the time they were last shown at, so catch up as soon as they resume.
    const catchUp = setTimeout(tick, 0);
    const timer = setInterval(tick, intervalMs);
    return () => {
      clearTimeout(catchUp);
      clearInterval(timer);
    };
  }, [intervalMs]);
  return now;
};
