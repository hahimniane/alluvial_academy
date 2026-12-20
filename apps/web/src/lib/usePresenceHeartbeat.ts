import { useEffect } from "react";
import { doc, serverTimestamp, updateDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { PRESENCE_INTERVAL_MS, presenceWriteDue } from "@/lib/parentWeb";

/**
 * Mark the person online every minute while the area is open, and
 * offline when the tab is hidden or closed — the presence-only update the
 * Flutter dashboard makes, with the same 20-second floor between writes.
 * Chat shows these as the online dot.
 */
export function usePresenceHeartbeat(uid: string) {
  useEffect(() => {
    if (!uid) return;
    let last: number | null = null;
    let timer: number | null = null;
    const write = (online: boolean) => {
      const now = Date.now();
      if (!presenceWriteDue(last, now)) return;
      last = now;
      void updateDoc(doc(db, "users", uid), { is_online: online, last_seen: serverTimestamp() }).catch(() => {});
    };
    const start = () => {
      if (timer !== null) window.clearInterval(timer);
      write(true);
      timer = window.setInterval(() => write(true), PRESENCE_INTERVAL_MS);
    };
    const stop = () => {
      if (timer !== null) window.clearInterval(timer);
      timer = null;
      write(false);
    };
    const onVisibility = () => (document.visibilityState === "visible" ? start() : stop());
    start();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", stop);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }, [uid]);
}
