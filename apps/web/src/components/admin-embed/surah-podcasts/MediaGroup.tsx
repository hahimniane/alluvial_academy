"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * One player at a time, as SurahDetailScreen does with `_currentlyPlayingId` /
 * `shouldPause`: when any audio or video inside starts, every other one pauses.
 */
export function MediaGroup({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const onPlay = (event: Event) => {
      const started = event.target;
      root.querySelectorAll<HTMLMediaElement>("audio, video").forEach((media) => {
        if (media !== started && !media.paused) media.pause();
      });
    };
    root.addEventListener("play", onPlay, true);
    return () => root.removeEventListener("play", onPlay, true);
  }, []);
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
