"use client";

import { collection, limit, onSnapshot, orderBy, query } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { ChevronRight, CirclePlus, Plus, Trophy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { db, functions } from "@/lib/firebase";
import {
  BAYANAH_CALLABLES,
  BAYANAH_EVENTS,
  BAYANAH_EVENT_LIST_LIMIT,
  bayanahDateRange,
  bayanahDateString,
  bayanahEventFromDoc,
  bayanahStatusColor,
  createEventPayload,
  type BayanahEvent,
} from "@/lib/adminBayanah";
import { AccessPrompt } from "../AccessPrompt";
import { openFlutterScreen } from "../flutterBridge";
import { useEmbeddedAdmin } from "../useEmbeddedAdmin";
import { BayanahEventView } from "./BayanahEventView";
import { FilledBtn, Modal, Spinner, TextBtn } from "./ui";

export const TEAL = "#0E7490";
export const INK = "#0F172A";

/**
 * Bayanah Live (BayanahAdminScreen) inside the Flutter dashboard. The Flutter
 * screen is English only, and so is this page. `view=event&eventId=…` is one
 * event (BayanahEventScreen), which Flutter opens full screen.
 */
export function BayanahAdmin() {
  const { access } = useEmbeddedAdmin("bayanah");
  const [route, setRoute] = useState<{ view: "list" | "event"; eventId: string } | null>(null);

  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    setRoute({ view: search.get("view") === "event" ? "event" : "list", eventId: search.get("eventId") ?? "" });
  }, []);

  if (access !== "allowed" || route === null) return <AccessPrompt access={access === "allowed" ? "checking" : access} screenTitle="Bayanah live game" />;
  if (route.view === "event") return <BayanahEventView eventId={route.eventId} onBack={null} />;
  return <BayanahList />;
}

function BayanahList() {
  const [events, setEvents] = useState<BayanahEvent[] | null>(null);
  const [creating, setCreating] = useState(false);
  // Only when Flutter cannot open the event full screen (no frame bridge).
  const [inPage, setInPage] = useState<string | null>(null);

  useEffect(() => {
    const q = query(collection(db, BAYANAH_EVENTS), orderBy("created_at", "desc"), limit(BAYANAH_EVENT_LIST_LIMIT));
    // StreamBuilder: an error leaves the last list (empty at first).
    return onSnapshot(
      q,
      (snap) => setEvents(snap.docs.map((d) => bayanahEventFromDoc(d.id, d.data()))),
      () => setEvents((prev) => prev ?? []),
    );
  }, []);

  const openEvent = (eventId: string) => {
    if (!openFlutterScreen("bayanahEvent", { eventId })) setInPage(eventId);
  };

  if (inPage) return <BayanahEventView eventId={inPage} onBack={() => setInPage(null)} />;

  return (
    <main className="flex h-screen flex-col bg-[#F8FAFC] text-[#1D1B20]">
      <header className="flex h-16 shrink-0 items-center bg-white pl-4 pr-1">
        <h1 className="flex-1 truncate text-[22px] font-extrabold">Bayanah live game</h1>
        <button
          type="button"
          onClick={() => setCreating(true)}
          title="New event"
          aria-label="New event"
          className="grid h-12 w-12 place-items-center rounded-full text-[#49454F] hover:bg-black/5"
        >
          <CirclePlus size={24} />
        </button>
      </header>
      <section className="min-h-0 flex-1 overflow-y-auto">
        {events === null ? (
          <div className="grid h-full place-items-center" role="status" aria-label="Loading">
            <Spinner size={36} className="border-[4px] border-[#0386FF]" />
          </div>
        ) : events.length === 0 ? (
          <div className="grid h-full place-items-center">
            <div className="flex flex-col items-center text-center">
              <Trophy size={48} style={{ color: TEAL }} aria-hidden />
              <p className="mt-2.5 text-base font-extrabold">No Bayanah events yet</p>
              <p className="mt-1 text-[#64748B]">Create one, add your questions, then run it on the day.</p>
              <button
                type="button"
                onClick={() => setCreating(true)}
                className="mt-3.5 inline-flex min-h-10 items-center gap-2 rounded-full px-6 text-sm font-medium text-white"
                style={{ backgroundColor: TEAL }}
              >
                <Plus size={18} aria-hidden />
                Create event
              </button>
            </div>
          </div>
        ) : (
          <ul className="space-y-2.5 p-4">
            {events.map((e) => (
              <li key={e.id}>
                <EventCard event={e} onOpen={() => openEvent(e.id)} />
              </li>
            ))}
          </ul>
        )}
      </section>
      {creating ? <CreateEventDialog onClose={() => setCreating(false)} /> : null}
    </main>
  );
}

function StatusChip({ text, color }: { text: string; color: string }) {
  return (
    <span className="rounded-full px-2 py-0.5 text-[11px] font-extrabold" style={{ color, backgroundColor: `${color}1F` }}>
      {text}
    </span>
  );
}

function EventCard({ event: e, onOpen }: { event: BayanahEvent; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-center gap-4 rounded-2xl border border-[#E2E8F0] bg-white px-4 py-2 text-left hover:bg-[#F8FAFC]">
      <span className="min-w-0 flex-1 py-2">
        <span className="block text-base font-extrabold" style={{ color: INK }}>
          {e.title}
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-x-2.5 text-sm text-[#49454F]">
          <StatusChip text={e.status.toUpperCase()} color={bayanahStatusColor(e.status)} />
          <span className="font-bold">Code {e.joinCode}</span>
          <span>{e.questionCount} questions</span>
          <span>{e.playerCount} players</span>
          {e.eventDate !== null ? <span>{e.eventDate}</span> : null}
        </span>
      </span>
      <ChevronRight size={24} className="shrink-0 text-[#49454F]" aria-hidden />
    </button>
  );
}

function StartOption({ selected, onTap, title, subtitle }: { selected: boolean; onTap: () => void; title: string; subtitle: string }) {
  return (
    <button type="button" role="radio" aria-checked={selected} onClick={onTap} className="flex w-full items-start gap-2.5 rounded-[10px] py-1.5 text-left hover:bg-black/[0.03]">
      <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border-2" style={{ borderColor: selected ? TEAL : "#94A3B8" }}>
        {selected ? <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: TEAL }} /> : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-bold">{title}</span>
        <span className="block text-xs text-[#64748B]">{subtitle}</span>
      </span>
    </button>
  );
}

function CreateEventDialog({ onClose }: { onClose: () => void }) {
  const [title, setTitle] = useState("Bayanah Competition");
  const [date, setDate] = useState<string>(() => bayanahDateString(new Date()));
  const [bonusEnabled, setBonusEnabled] = useState(true);
  const dateInput = useRef<HTMLInputElement>(null);
  const range = bayanahDateRange(new Date());

  const create = () => {
    onClose();
    // Flutter awaits the call after the dialog closes; a failure shows nothing.
    void httpsCallable(functions, BAYANAH_CALLABLES.createEvent)(createEventPayload(title, date, bonusEnabled)).catch(() => undefined);
  };

  return (
    <Modal
      onDismiss={onClose}
      title="New Bayanah event"
      radius="rounded-[18px]"
      width="max-w-[400px]"
      actions={
        <>
          <TextBtn onClick={onClose}>Cancel</TextBtn>
          <FilledBtn onClick={create} color={TEAL}>
            Create
          </FilledBtn>
        </>
      }
    >
      <label className="relative block">
        <span className="absolute -top-2 left-3 bg-white px-1 text-xs text-[#49454F]">Title</span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} className="h-14 w-full rounded border border-[#79747E] px-4 text-base outline-none focus:border-2 focus:border-[#0386FF]" />
      </label>
      <div className="mt-3 flex items-center">
        <span>Event day</span>
        <span className="flex-1" />
        <span className="relative">
          <TextBtn
            onClick={() => {
              const input = dateInput.current;
              if (!input) return;
              try {
                input.showPicker();
              } catch {
                input.focus();
              }
            }}
          >
            {date || "Pick a date"}
          </TextBtn>
          <input
            ref={dateInput}
            type="date"
            aria-label="Event day"
            min={range.min}
            max={range.max}
            value={date}
            onChange={(e) => {
              // Flutter's picker cannot clear the date; an emptied field keeps the last pick.
              if (e.target.value) setDate(e.target.value);
            }}
            className="pointer-events-none absolute bottom-0 right-0 h-px w-px opacity-0"
            tabIndex={-1}
          />
        </span>
      </div>
      <hr className="my-2.5 border-[#CAC4D0]" />
      <p className="font-bold">Starting points</p>
      <div className="mt-1 space-y-1.5" role="radiogroup" aria-label="Starting points">
        <StartOption
          selected={bonusEnabled}
          onTap={() => setBonusEnabled(true)}
          title="Head start from the monthly quiz"
          subtitle="Players who did this month's quiz begin with those points."
        />
        <StartOption selected={!bonusEnabled} onTap={() => setBonusEnabled(false)} title="Everyone starts at 0" subtitle="A clean game — only points won here count." />
      </div>
    </Modal>
  );
}
