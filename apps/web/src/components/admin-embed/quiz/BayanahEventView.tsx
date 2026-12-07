"use client";

import { collection, doc, limit, onSnapshot, orderBy, query } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { ArrowLeft, CheckCircle2, Circle, DoorOpen, Eye, EyeOff, Pencil, Play, Plus, SkipForward, Sparkles, SquareStop, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { db, functions } from "@/lib/firebase";
import {
  BAYANAH_CALLABLES,
  BAYANAH_EVENTS,
  BAYANAH_LEADERBOARD_LIMIT,
  answersHidden,
  autoRevealDelayMs,
  bayanahEventFromDoc,
  bayanahPlayerFromDoc,
  bayanahQuestionFromDoc,
  callableMessage,
  canRevealNow,
  questionOpen,
  questionSummary,
  revealShare,
  secondsLeft,
  type BayanahEvent,
  type BayanahPlayer,
  type BayanahQuestion,
} from "@/lib/adminBayanah";
import { closeFlutterRoute } from "../flutterBridge";
import { SnackView, useSnack } from "../ui";
import { BayanahAiDraftDialog } from "./BayanahAiDraftDialog";
import { BayanahQuestionDialog } from "./BayanahQuestionDialog";
import { INK, TEAL } from "./BayanahAdmin";
import { MaterialSwitch, Spinner } from "./ui";

const call = (name: string, data: Record<string, unknown>) => httpsCallable(functions, name)(data);

/**
 * One event (BayanahEventScreen): questions on the left, host controls and the
 * leaderboard on the right; one column under 880 px. Shown full screen by
 * Flutter; Back asks Flutter to close it ([onBack] when shown in-page).
 */
export function BayanahEventView({ eventId, onBack }: { eventId: string; onBack: (() => void) | null }) {
  const { snack, say } = useSnack();
  const [event, setEvent] = useState<BayanahEvent | null>(null);
  const [questions, setQuestions] = useState<BayanahQuestion[]>([]);
  const [players, setPlayers] = useState<BayanahPlayer[]>([]);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [autoReveal, setAutoReveal] = useState(true);
  const [manualHide, setManualHide] = useState<boolean | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [editing, setEditing] = useState<{ existing: BayanahQuestion | null } | null>(null);
  const [drafting, setDrafting] = useState(false);
  /** The timer last used: new questions (and AI drafts) start there. */
  const lastDurationMs = useRef(20000);
  const [wide, setWide] = useState(true);

  useEffect(() => {
    const ref = doc(db, BAYANAH_EVENTS, eventId);
    const stopEvent = onSnapshot(ref, (snap) => setEvent(bayanahEventFromDoc(snap.id, snap.data() ?? {})), () => undefined);
    const stopQuestions = onSnapshot(
      query(collection(ref, "questions"), orderBy("order")),
      (snap) => setQuestions(snap.docs.map((d) => bayanahQuestionFromDoc(d.id, d.data()))),
      () => undefined,
    );
    const stopPlayers = onSnapshot(
      query(collection(ref, "players"), orderBy("total_points", "desc"), limit(BAYANAH_LEADERBOARD_LIMIT)),
      (snap) => setPlayers(snap.docs.map((d) => bayanahPlayerFromDoc(d.id, d.data()))),
      () => undefined,
    );
    return () => {
      stopEvent();
      stopQuestions();
      stopPlayers();
    };
  }, [eventId]);

  // Repaint once a second so the countdown and the Reveal button stay honest.
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, []);

  useEffect(() => {
    const measure = () => setWide(window.innerWidth > 880);
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  // Automatic reveal: armed once per open question, cancelled when it closes
  // or the switch goes off. Errors are ignored (the server may refuse).
  const autoTimer = useRef<number | null>(null);
  const armedFor = useRef<string | null>(null);
  useEffect(() => {
    const cancel = () => {
      if (autoTimer.current !== null) window.clearTimeout(autoTimer.current);
      autoTimer.current = null;
    };
    const q = event?.currentQuestion ?? null;
    const delay = event ? autoRevealDelayMs(event, Date.now()) : null;
    if (!q || delay === null || !autoReveal) {
      // Turning the switch off forgets the question, so turning it back on re-arms.
      cancel();
      armedFor.current = null;
      return;
    }
    // Once per question: a refused reveal is not retried.
    if (armedFor.current === q.questionId) return;
    armedFor.current = q.questionId;
    cancel();
    autoTimer.current = window.setTimeout(() => {
      autoTimer.current = null;
      void call(BAYANAH_CALLABLES.reveal, { eventId }).catch(() => undefined);
    }, delay);
  }, [event, autoReveal, eventId]);
  useEffect(
    () => () => {
      if (autoTimer.current !== null) window.clearTimeout(autoTimer.current);
    },
    [],
  );

  const run = useCallback(
    async (action: () => Promise<void>) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      try {
        await action();
      } catch (error) {
        say(callableMessage(error, "Something went wrong"));
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [say],
  );

  const back = () => {
    if (onBack) onBack();
    else closeFlutterRoute();
  };

  const hidden = answersHidden(event?.status ?? "draft", manualHide);

  // Wide: the card fills the column down to the bottom, as in Flutter (the
  // extra bottom padding keeps the last row clear of the floating buttons).
  const questionsPanel = (
    <Panel className={wide ? "flex flex-col pb-20" : ""}>
      {questions.length === 0 ? (
        <p className={`py-7 text-center text-[#64748B] ${wide ? "my-auto" : ""}`}>No questions yet — add your first one.</p>
      ) : (
        <>
          <p className="mb-2 font-extrabold" style={{ color: INK }}>
            {questions.length} questions
          </p>
          {questions.map((q) => (
            <QuestionRow
              key={q.id}
              question={q}
              hidden={hidden}
              onEdit={() => setEditing({ existing: q })}
              onDelete={() => void run(() => call(BAYANAH_CALLABLES.deleteQuestion, { eventId, questionId: q.id }).then(() => undefined))}
            />
          ))}
        </>
      )}
    </Panel>
  );

  return (
    <main className="flex h-screen flex-col bg-[#F8FAFC] text-[#1D1B20]">
      <header className="flex h-14 shrink-0 items-center bg-white pr-1">
        <button type="button" onClick={back} title="Back" aria-label="Back" className="ml-2 grid h-10 w-10 shrink-0 place-items-center rounded-full text-[#1D1B20] hover:bg-black/5">
          <ArrowLeft size={24} />
        </button>
        <h1 className="ml-6 min-w-0 flex-1 truncate text-lg font-extrabold">{event?.title ?? "Bayanah"}</h1>
        {event ? (
          <>
            <button
              type="button"
              onClick={() => setManualHide(!hidden)}
              title={hidden ? "Answers hidden — safe to share your screen" : "Answers visible — hide before sharing your screen"}
              aria-label={hidden ? "Answers hidden — safe to share your screen" : "Answers visible — hide before sharing your screen"}
              className="grid h-10 w-10 place-items-center rounded-full hover:bg-black/5"
              style={{ color: hidden ? TEAL : "#DC2626" }}
            >
              {hidden ? <EyeOff size={24} /> : <Eye size={24} />}
            </button>
            <span className="pr-3 text-base font-black" style={{ color: TEAL }}>
              Code {event.joinCode}
            </span>
          </>
        ) : null}
      </header>

      <section className={`min-h-0 flex-1 overflow-y-auto ${wide ? "" : "pb-24"}`}>
        {event === null ? (
          <div className="grid h-full place-items-center" role="status" aria-label="Loading">
            <Spinner size={36} className="border-[4px] border-[#0386FF]" />
          </div>
        ) : wide ? (
          <div className="flex min-h-full items-start gap-4 p-4">
            <div className="flex min-w-0 flex-[3] self-stretch">{questionsPanel}</div>
            <div className="min-w-0 flex-[2]">
              <HostPanel event={event} players={players} busy={busy} now={now} autoReveal={autoReveal} setAutoReveal={setAutoReveal} run={run} eventId={eventId} say={say} />
            </div>
          </div>
        ) : (
          <div className="space-y-4 p-4">
            <HostPanel event={event} players={players} busy={busy} now={now} autoReveal={autoReveal} setAutoReveal={setAutoReveal} run={run} eventId={eventId} say={say} />
            {questionsPanel}
          </div>
        )}
      </section>

      <div className="fixed bottom-4 right-4 z-40 flex gap-2.5">
        <Fab color="#7C3AED" onClick={() => setDrafting(true)} icon={<Sparkles size={24} />}>
          Draft with AI
        </Fab>
        <Fab color={TEAL} onClick={() => setEditing({ existing: null })} icon={<Plus size={24} />}>
          Add question
        </Fab>
      </div>

      {editing ? (
        <BayanahQuestionDialog
          eventId={eventId}
          existing={editing.existing}
          defaultDurationMs={lastDurationMs.current}
          onDurationChosen={(ms) => {
            lastDurationMs.current = ms;
          }}
          onClose={(saved) => {
            setEditing(null);
            if (saved) say("Question saved");
          }}
        />
      ) : null}
      {drafting ? (
        <BayanahAiDraftDialog
          eventId={eventId}
          durationMs={lastDurationMs.current}
          onClose={(added) => {
            setDrafting(false);
            if (added !== null && added > 0) say(`Added ${added} questions`);
          }}
        />
      ) : null}
      <SnackView snack={snack} />
    </main>
  );
}

function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`w-full rounded-2xl border border-[#E2E8F0] bg-white p-3.5 ${className}`}>{children}</div>;
}

function Fab({ color, onClick, icon, children }: { color: string; onClick: () => void; icon: ReactNode; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-14 items-center gap-3 rounded-2xl px-4 text-sm font-medium text-white shadow-[0_3px_6px_rgba(0,0,0,0.2)] hover:brightness-110"
      style={{ backgroundColor: color }}
    >
      {icon}
      {children}
    </button>
  );
}

function QuestionRow({ question: q, hidden, onEdit, onDelete }: { question: BayanahQuestion; hidden: boolean; onEdit: () => void; onDelete: () => void }) {
  return (
    <div className="mb-2 flex items-center rounded-xl border border-[#F1F5F9] bg-[#FAFAF9] p-3">
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#ECFEFF] text-xs" style={{ color: TEAL }}>
        {q.order + 1}
      </span>
      <span className="w-2.5" />
      {q.imageUrl ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={q.imageUrl} alt="" className="h-[34px] w-[46px] shrink-0 rounded-lg object-cover" onError={(e) => (e.currentTarget.style.display = "none")} />
          <span className="w-2.5" />
        </>
      ) : null}
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 font-bold">{q.question}</span>
        <span className={`mt-0.5 block text-[11.5px] text-[#64748B] ${hidden ? "italic" : ""}`}>{questionSummary(q, hidden)}</span>
      </span>
      <button type="button" onClick={onEdit} title="Edit" aria-label="Edit" className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-[#49454F] hover:bg-black/5">
        <Pencil size={18} />
      </button>
      <button type="button" onClick={onDelete} title="Delete" aria-label="Delete" className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-[#DC2626] hover:bg-black/5">
        <Trash2 size={18} />
      </button>
    </div>
  );
}

type HostProps = {
  event: BayanahEvent;
  players: BayanahPlayer[];
  busy: boolean;
  now: number;
  autoReveal: boolean;
  setAutoReveal: (v: boolean) => void;
  run: (action: () => Promise<void>) => Promise<void>;
  eventId: string;
  say: (text: string) => void;
};

function HostButton({ children, onClick, disabled, color, icon }: { children: ReactNode; onClick: () => void; disabled: boolean; color: string; icon: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex min-h-8 w-full items-center justify-center gap-2 rounded-full px-6 text-sm font-medium text-white disabled:bg-[#1D1B20]/10 disabled:text-[#1D1B20]/40"
      style={disabled ? undefined : { backgroundColor: color }}
    >
      {icon}
      {children}
    </button>
  );
}

function HostPanel({ event: e, players, busy, now, autoReveal, setAutoReveal, run, eventId, say }: HostProps) {
  const live = e.status === "live";
  const open = questionOpen(e);
  const revealable = canRevealNow(e, now);
  const left = secondsLeft(e, now);
  const q = e.currentQuestion;
  return (
    <div className="space-y-3">
      <Panel>
        <div className="flex items-center">
          <p className="flex-1 font-extrabold" style={{ color: INK }}>
            Host controls
          </p>
          <p className="font-bold" style={{ color: TEAL }}>
            {e.playerCount} joined
          </p>
        </div>
        <div className="mt-2.5">
          {e.status === "draft" || e.status === "ended" ? (
            <HostButton
              color={TEAL}
              disabled={busy || e.questionCount === 0}
              onClick={() => void run(() => call(BAYANAH_CALLABLES.setStatus, { eventId, status: "lobby" }).then(() => undefined))}
              icon={<DoorOpen size={18} aria-hidden />}
            >
              {e.questionCount === 0 ? "Add a question first" : "Open lobby"}
            </HostButton>
          ) : null}
          {e.status === "lobby" ? (
            <HostButton
              color="#16A34A"
              disabled={busy}
              onClick={() => void run(() => call(BAYANAH_CALLABLES.nextQuestion, { eventId }).then(() => undefined))}
              icon={<Play size={18} aria-hidden />}
            >
              Start first question
            </HostButton>
          ) : null}
          {live ? (
            <>
              <div className="flex items-center">
                <p className="flex-1 font-extrabold">{q === null ? "Ready" : `Question ${q.index + 1} of ${q.total}`}</p>
                {open && left !== null ? (
                  <span
                    className="rounded-full px-2.5 py-[3px] text-[11.5px] font-extrabold"
                    style={left > 0 ? { backgroundColor: "#DCFCE7", color: "#166534" } : { backgroundColor: "#FEE2E2", color: "#B91C1C" }}
                  >
                    {left > 0 ? `${left}s left` : "time's up"}
                  </span>
                ) : null}
              </div>
              {q !== null ? <p className="mt-1.5 text-[13px]">{q.question}</p> : null}
              {q?.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={q.imageUrl} alt="" className="mt-2 h-[120px] rounded-[10px] object-contain" onError={(ev) => (ev.currentTarget.style.display = "none")} />
              ) : null}
              <label className="mt-2.5 flex items-center gap-3">
                <MaterialSwitch checked={autoReveal} onChange={setAutoReveal} label="Reveal automatically when time is up" />
                <span className="flex-1 text-[12.5px]">Reveal automatically when time is up</span>
              </label>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  disabled={busy || !open || !revealable}
                  onClick={() => void run(() => call(BAYANAH_CALLABLES.reveal, { eventId }).then(() => undefined))}
                  className="inline-flex min-h-8 flex-1 items-center justify-center gap-2 rounded-full border border-[#79747E] px-4 text-sm font-medium text-[#0386FF] disabled:border-[#1D1B20]/10 disabled:text-[#1D1B20]/40"
                >
                  <Eye size={18} aria-hidden />
                  {revealable ? "Reveal" : "Reveal (wait)"}
                </button>
                <div className="flex-1">
                  <HostButton
                    color={TEAL}
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const res = await call(BAYANAH_CALLABLES.nextQuestion, { eventId });
                        const finished = (res.data as { finished?: unknown } | null)?.finished === true;
                        if (finished) say("Game finished 🎉");
                      })
                    }
                    icon={<SkipForward size={18} aria-hidden />}
                  >
                    Next
                  </HostButton>
                </div>
              </div>
              {e.reveal !== null ? (
                <div className="mt-2.5">
                  {(q?.options ?? []).map((option, i) => {
                    const { count, share } = revealShare(e.reveal!, i);
                    const correct = i === e.reveal!.correctIndex;
                    return (
                      <div key={i} className="mb-1.5 flex items-center">
                        {correct ? (
                          <CheckCircle2 size={15} className="shrink-0 fill-[#16A34A] text-white" aria-label="Correct answer" />
                        ) : (
                          <Circle size={15} className="shrink-0 text-[#CBD5E1]" aria-hidden />
                        )}
                        <span className="ml-1.5 min-w-0 flex-1 text-xs">{option}</span>
                        <span className="h-1.5 w-[90px] overflow-hidden bg-[#F1F5F9]">
                          <span className="block h-full" style={{ width: `${share * 100}%`, backgroundColor: correct ? "#16A34A" : "#94A3B8" }} />
                        </span>
                        <span className="ml-1.5 text-[11px] font-bold">{count}</span>
                      </div>
                    );
                  })}
                </div>
              ) : null}
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(() => call(BAYANAH_CALLABLES.setStatus, { eventId, status: "ended" }).then(() => undefined))}
                className="mt-2 inline-flex min-h-8 items-center gap-2 rounded-full px-3 text-sm font-medium text-[#0386FF] hover:bg-black/5 disabled:text-[#1D1B20]/40"
              >
                <SquareStop size={18} aria-hidden />
                End game
              </button>
            </>
          ) : null}
        </div>
      </Panel>
      <Panel>
        <p className="mb-2 font-extrabold" style={{ color: INK }}>
          Leaderboard
        </p>
        {players.length === 0 ? (
          <p className="text-[#64748B]">Nobody has joined yet.</p>
        ) : (
          players.map((p, i) => (
            <div key={p.uid} className="mb-1.5 flex items-center">
              <span className="w-[22px] shrink-0 font-extrabold" style={{ color: i + 1 <= 3 ? TEAL : "#94A3B8" }}>
                {i + 1}
              </span>
              <span className="min-w-0 flex-1 truncate font-semibold">{p.displayName}</span>
              {p.bonusPoints > 0 ? (
                <span className="mr-1.5 text-[10.5px] font-bold text-[#B45309]" title="Head start from playing this month">
                  +{p.bonusPoints}
                </span>
              ) : null}
              <span className="font-black" style={{ color: INK }}>
                {p.totalPoints}
              </span>
            </div>
          ))
        )}
      </Panel>
    </div>
  );
}
