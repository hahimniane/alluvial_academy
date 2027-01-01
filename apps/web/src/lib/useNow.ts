"use client";

import { useEffect, useState } from "react";
import { syncServerClock, trueNow } from "./serverClock";

/**
 * The current time, kept current, and corrected for a computer whose clock
 * is wrong (see serverClock).
 *
 * A page that works out "which class can be clocked into" once, when it
 * loads, goes on showing that answer for as long as it stays open: a teacher
 * who opened the Time Clock five minutes early saw no class to clock into,
 * and still saw none when the class began. This ticks on a short interval and
 * again the moment the tab is looked at, since browsers slow the timers of a
 * tab in the background.
 */
export function useNow(intervalMs = 15_000): Date {
  const [now, setNow] = useState(() => trueNow());
  useEffect(() => {
    let alive = true;
    const tick = () => {
      if (alive) setNow(trueNow());
    };
    const measure = (force: boolean) => {
      void syncServerClock(force).then(tick);
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      tick();
      // Back from sleep or from another tab: the computer's clock may have moved.
      measure(true);
    };
    const onFocus = () => {
      tick();
      measure(false);
    };
    measure(false);
    const timer = window.setInterval(tick, intervalMs);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
    };
  }, [intervalMs]);
  return now;
}
