"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Info,
  Loader2,
  Pause,
  Play,
  RefreshCw,
} from "lucide-react";
import {
  AUDIO_FORMAT_NOTICE,
  audioErrorText,
  clock,
  isWebFormatIssue,
  nextSpeed,
  speedLabel,
} from "@/lib/adminSurahPodcasts";

/**
 * PodcastPlayerWidget: a round play / pause button, a seek bar with elapsed
 * and total time (the stored duration until the file reports its own), and a
 * speed chip cycling 0.75x → 2.0x. M4A / WAV links show an amber notice until
 * played; a failed play shows a red banner with a retry button. Starting one
 * player pauses the others (see MediaGroup).
 */
export function PodcastAudioPlayer({
  url,
  durationSeconds,
}: {
  url: string;
  durationSeconds: number;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [duration, setDuration] = useState(durationSeconds);
  const [position, setPosition] = useState(0);
  const [speed, setSpeed] = useState(1.0);

  useEffect(() => {
    const a = audioRef.current;
    if (a) a.playbackRate = speed;
  }, [speed]);

  const toggle = async () => {
    const a = audioRef.current;
    if (!a) return;
    if (error) {
      setError("");
      setLoading(true);
    }
    if (!a.paused) {
      a.pause();
      return;
    }
    setLoading(true);
    try {
      if (a.error) a.load();
      await a.play();
      a.playbackRate = speed;
    } catch {
      setLoading(false);
      setError(audioErrorText(a.error?.code));
    }
  };

  const audio = (
    <audio
      ref={audioRef}
      src={url}
      preload="none"
      onPlay={() => setPlaying(true)}
      onPause={() => setPlaying(false)}
      onDurationChange={(e) => {
        const d = e.currentTarget.duration;
        if (Number.isFinite(d) && d > 0) setDuration(d);
      }}
      onTimeUpdate={(e) => {
        setPosition(e.currentTarget.currentTime);
        setLoading(false);
        setError("");
      }}
      onEnded={() => {
        setPlaying(false);
        setPosition(0);
      }}
      onError={(e) => {
        if (!loading && !playing) return;
        setLoading(false);
        setPlaying(false);
        setError(audioErrorText(e.currentTarget.error?.code));
      }}
      className="hidden"
    />
  );

  return (
    <>
      {audio}
      {body()}
    </>
  );

  function body() {
    if (error) {
      return (
        <div className="flex items-center gap-2.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-3">
          <AlertTriangle size={22} className="shrink-0 text-[#EF4444]" />
          <p className="min-w-0 flex-1 text-xs text-[#B91C1C]">{error}</p>
          <button
            type="button"
            onClick={() => void toggle()}
            aria-label="Retry"
            className="grid place-items-center rounded-md bg-[#EF4444]/10 p-1.5 text-[#EF4444]"
          >
            <RefreshCw size={18} />
          </button>
        </div>
      );
    }

    if (isWebFormatIssue(url) && !playing && position === 0 && !loading) {
      return (
        <div className="flex items-center gap-2.5 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3">
          <Info size={20} className="shrink-0 text-[#D97706]" />
          <p className="min-w-0 flex-1 text-xs text-[#92400E]">
            {AUDIO_FORMAT_NOTICE}
          </p>
          <button
            type="button"
            onClick={() => void toggle()}
            aria-label="Play"
            className="grid h-9 w-9 place-items-center rounded-full bg-[#0E72ED]/10 text-[#0E72ED]"
          >
            <Play size={22} fill="currentColor" />
          </button>
        </div>
      );
    }

    const progress =
      duration > 0 ? Math.min(1, Math.max(0, position / duration)) : 0;
    return (
      <div className="flex items-center gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5">
        <button
          type="button"
          onClick={() => void toggle()}
          aria-label={playing ? "Pause" : "Play"}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#0E72ED]/10 text-[#0E72ED]"
        >
          {loading ? (
            <Loader2 size={20} className="animate-spin" />
          ) : playing ? (
            <Pause size={28} fill="currentColor" />
          ) : (
            <Play size={28} fill="currentColor" />
          )}
        </button>
        <div className="min-w-0 flex-1">
          <input
            type="range"
            min={0}
            max={1000}
            value={Math.round(progress * 1000)}
            aria-label="Seek"
            onChange={(e) => {
              const a = audioRef.current;
              if (!a || duration <= 0) return;
              const next = (Number(e.target.value) / 1000) * duration;
              a.currentTime = next;
              setPosition(next);
            }}
            className="h-1 w-full cursor-pointer accent-[#0E72ED]"
          />
          <div className="mt-1 flex justify-between px-2 text-[11px] font-medium text-[#64748B]">
            <span>{clock(position)}</span>
            <span>{clock(duration)}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setSpeed((s) => nextSpeed(s))}
          aria-label="Playback speed"
          className="ml-1 rounded-md bg-[#0E72ED]/[0.08] px-2 py-1 text-[11px] font-bold text-[#0E72ED]"
        >
          {speedLabel(speed)}
        </button>
      </div>
    );
  }
}
