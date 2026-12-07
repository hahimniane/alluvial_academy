"use client";

import { collection, limit, onSnapshot, orderBy, query } from "firebase/firestore";
import { Bot, Check, CircleUser, ClipboardCheck, Search, Settings, User } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { db } from "@/lib/firebase";
import { getLocale } from "@/lib/localeStore";
import { tr } from "@/lib/i18n";
import {
  DECISION_ENTITY_FILTERS,
  DECISION_HISTORY_COLLECTION,
  DECISION_HISTORY_LIMIT,
  decisionActionLabel,
  decisionActor,
  decisionDateLabel,
  decisionEventFromMap,
  decisionTechnicalDetails,
  matchesDecisionEvent,
  readableEntityLabel,
  type DecisionEvent,
} from "@/lib/decisionHistory";
import { AccessPrompt } from "./AccessPrompt";
import { useEmbeddedAdmin } from "./useEmbeddedAdmin";

/** Decision history (DecisionHistoryScreen) inside the Flutter dashboard. */
export function DecisionHistoryAdmin() {
  const { access } = useEmbeddedAdmin("decisionHistory");
  if (access !== "allowed") return <AccessPrompt access={access} screenTitle={tr("Decision history")} />;
  return <DecisionHistory />;
}

function DecisionHistory() {
  const [events, setEvents] = useState<DecisionEvent[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [entity, setEntity] = useState("all");

  useEffect(() => {
    const q = query(collection(db, DECISION_HISTORY_COLLECTION), orderBy("recorded_at", "desc"), limit(DECISION_HISTORY_LIMIT));
    return onSnapshot(
      q,
      (snap) => {
        setFailed(false);
        setEvents(snap.docs.map((d) => decisionEventFromMap(d.data(), d.id)));
      },
      () => setFailed(true),
    );
  }, []);

  const shown = useMemo(() => (events ?? []).filter((event) => matchesDecisionEvent(event, search, entity)), [events, search, entity]);

  return (
    <main className="flex h-screen flex-col bg-[#F8FAFC] text-[#0F172A]">
      <header className="border-b border-[#E2E8F0] bg-white px-6 pb-[18px] pt-[22px]">
        <div className="flex items-center gap-3">
          <ClipboardCheck size={28} className="shrink-0 text-[#4F46E5]" aria-hidden />
          <div className="min-w-0">
            <h1 className="text-[22px] font-extrabold text-[#0F172A]">{tr("Decision history")}</h1>
            <p className="text-[13px] text-[#64748B]">
              {tr("See who made critical changes across administration, classes, finance, reviews, and operations.")}
            </p>
          </div>
        </div>
        <label className="mt-4 flex items-center gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 focus-within:border-[#4F46E5]">
          <Search size={20} className="text-[#64748B]" aria-hidden />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tr("Search by person, email, ID, record, or action")}
            aria-label={tr("Search by person, email, ID, record, or action")}
            className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-[#94A3B8]"
          />
        </label>
        <div className="mt-3 flex flex-wrap gap-2" role="radiogroup">
          {DECISION_ENTITY_FILTERS.map((filter) => {
            const selected = entity === filter.value;
            return (
              <button
                key={filter.value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setEntity(filter.value)}
                className={`inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-sm font-semibold ${selected ? "bg-[#E0E7FF] text-[#3730A3]" : "bg-white text-[#475569] hover:bg-[#F1F5F9]"}`}
              >
                {selected ? <Check size={16} aria-hidden /> : null}
                {tr(filter.label)}
              </button>
            );
          })}
        </div>
      </header>
      <section className="min-h-0 flex-1 overflow-y-auto">
        {failed ? (
          <p className="p-6 text-center text-sm text-[#B91C1C]">{tr("Decision history could not be loaded.")}</p>
        ) : events === null ? (
          <div className="grid h-full place-items-center" role="status" aria-label={tr("Loading")}>
            <span className="h-9 w-9 animate-spin rounded-full border-4 border-[#E0E7FF] border-t-[#4F46E5]" />
          </div>
        ) : shown.length === 0 ? (
          <div className="grid h-full place-items-center">
            <p className="text-sm text-[#64748B]">{tr("No matching decisions found.")}</p>
          </div>
        ) : (
          <ul className="space-y-2.5 p-5">
            {shown.map((event) => (
              <li key={event.id} className="rounded-[14px] border border-[#E2E8F0] bg-white">
                <EventTile event={event} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}

function EventTile({ event }: { event: DecisionEvent }) {
  const actor = decisionActor(event);
  const isSystem = actor.kind === "system";
  const actorName = actor.kind === "person" ? actor.name : actor.kind === "system" ? tr("System automation") : tr("Unknown person");
  const entityLabel = readableEntityLabel(event);
  const details = decisionTechnicalDetails(event);
  const tooltip = details.length ? `${tr("Technical details")}: ${details.join(" · ")}` : tr("Technical details");
  const dateLabel = decisionDateLabel(event.recordedAt, getLocale() === "fr" ? "fr" : "en");
  const role = event.actorRole.trim();
  return (
    <div className="flex items-start gap-2.5 px-3.5 py-[11px]">
      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#EEF2FF] text-[#4F46E5]">
        {isSystem ? <Bot size={15} aria-hidden /> : <User size={15} aria-hidden />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-bold text-[#1E293B]">{tr(decisionActionLabel(event.action))}</p>
        {entityLabel ? <p className="mt-[3px] truncate text-xs font-semibold text-[#334155]">{entityLabel}</p> : null}
        <p className="mt-1 flex min-w-0 items-center gap-1 text-xs text-[#475569]" title={tooltip}>
          {isSystem ? <Settings size={14} className="shrink-0 text-[#64748B]" aria-hidden /> : <CircleUser size={14} className="shrink-0 text-[#64748B]" aria-hidden />}
          <span className="truncate">{tr("By {actor}", { actor: actorName })}</span>
        </p>
        {role && !isSystem ? <p className="pl-[18px] pt-px text-[10px] text-[#94A3B8]">{role}</p> : null}
      </div>
      {dateLabel ? <p className="shrink-0 text-end text-[10px] text-[#64748B]">{dateLabel}</p> : null}
    </div>
  );
}
