"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, CheckCircle2, CirclePause, Loader2, Undo2, X } from "lucide-react";
import { canLiftPause, pauseReasonLabel, type PauseRequest } from "@/lib/pauseRequests";
import { loadPauseRequestsForReview, reviewPauseRequest } from "@/lib/pauseRequestsClient";
import { safeTimezone, timezoneAbbreviation } from "@/lib/timezones";

/**
 * Teachers' requests to pause upcoming classes. Approving pauses exactly the
 * classes the request names (reviewClassPauseRequest); a paused class can be
 * put back while it is still ahead.
 */

function errorText(error: unknown, fallback: string) {
  if (error && typeof error === "object" && "message" in error) {
    const message = String((error as { message?: unknown }).message ?? "").trim();
    if (message) return message;
  }
  return fallback;
}

export function PauseRequestsDialog({
  adminTimezone,
  onClose,
  onChanged,
}: {
  adminTimezone: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const zone = safeTimezone(adminTimezone);
  const [pending, setPending] = useState<PauseRequest[] | null>(null);
  const [approved, setApproved] = useState<PauseRequest[]>([]);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [declining, setDeclining] = useState<{ id: string; reason: string } | null>(null);

  const refresh = useCallback(() => {
    loadPauseRequestsForReview()
      .then((rows) => {
        setPending(rows.pending);
        setApproved(rows.approved.filter((request) => canLiftPause(request)));
        setError("");
      })
      .catch((nextError) => {
        setPending([]);
        setApproved([]);
        setError(errorText(nextError, "Could not load pause requests."));
      });
  }, []);
  useEffect(refresh, [refresh]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const formatWhen = (start: Date | null, end: Date | null) => {
    if (!start) return "No time given";
    const day = new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", month: "short", day: "numeric", year: "numeric" }).format(start);
    const time = (date: Date) => new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(date);
    return `${day} • ${time(start)}${end ? ` – ${time(end)}` : ""} ${timezoneAbbreviation(zone, start)}`;
  };

  const run = async (id: string, action: () => Promise<string>) => {
    setBusyId(id);
    setError("");
    try {
      setToast(await action());
      setDeclining(null);
      refresh();
      onChanged();
    } catch (nextError) {
      setError(errorText(nextError, "Could not update this request."));
    } finally {
      setBusyId(null);
    }
  };

  const classCount = (count: number) => `${count} ${count === 1 ? "class" : "classes"}`;

  const approve = (request: PauseRequest) =>
    run(request.id, async () => {
      const result = await reviewPauseRequest({ requestId: request.id, decision: "approve" });
      const left = result.skipped ? ` ${classCount(result.skipped)} had already started or changed and stayed as scheduled.` : "";
      return `Paused ${classCount(result.pausedShiftIds.length)}.${left}`;
    });

  const decline = (request: PauseRequest, reason: string) =>
    run(request.id, async () => {
      await reviewPauseRequest({ requestId: request.id, decision: "decline", reason });
      return "Pause request declined.";
    });

  const lift = (request: PauseRequest) =>
    run(request.id, async () => {
      const result = await reviewPauseRequest({ requestId: request.id, decision: "resume" });
      return `${classCount(result.resumedShiftIds.length)} back on the schedule.`;
    });

  const card = (request: PauseRequest, actions: React.ReactNode) => (
    <li key={request.id} data-pause-request={request.id} className="rounded-xl border border-[#E2E8F0] p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[15px] font-bold text-[#1E293B]">{request.teacherName || "Teacher"}</p>
        <span className="shrink-0 rounded-md bg-[#FEF3C7] px-2 py-0.5 text-[11px] font-semibold text-[#92400E]">{pauseReasonLabel(request.reasonCategory)}</span>
      </div>
      <ul className="mt-2 grid gap-1.5">
        {request.classes.map((item) => (
          <li key={item.shiftId} className="rounded-lg bg-[#F1F5F9] px-2.5 py-2">
            <p className="text-[13px] font-semibold text-[#1E293B]">{formatWhen(item.start, item.end)}</p>
            <p className="text-xs text-[#475569]">{[item.title, item.studentNames.join(", ")].filter(Boolean).join(" • ")}</p>
          </li>
        ))}
      </ul>
      {request.notes ? <p className="mt-2 text-xs italic text-[#64748B]">{request.notes}</p> : null}
      {actions}
    </li>
  );

  return (
    <div className="fixed inset-0 z-[70] grid place-items-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Pause requests">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <header className="flex items-center gap-3 border-b border-[#E2E8F0] px-6 py-4">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#FEF3C7] text-[#B45309]">
            <CirclePause size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-bold text-[#1F2937]">Pause Requests</h2>
            <p className="text-xs text-[#64748B]">Times shown in {timezoneAbbreviation(zone)} ({zone})</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-full text-[#64748B] hover:bg-[#F1F5F9]">
            <X size={18} />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-6 py-4">
          {error ? <p className="mb-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-sm font-semibold text-[#991B1B]">{error}</p> : null}
          {pending === null ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-[#64748B]">
              <Loader2 size={16} className="animate-spin" /> Loading requests…
            </div>
          ) : (
            <>
              {pending.length === 0 ? (
                <div className="flex flex-col items-center gap-2 py-8 text-[#64748B]">
                  <CheckCircle2 size={40} className="text-[#10B981]" />
                  <p className="text-sm font-semibold">No pause requests waiting.</p>
                </div>
              ) : (
                <ul id="pause-requests-waiting" className="grid gap-3">
                  {pending.map((request) => {
                    const busy = busyId === request.id;
                    return card(
                      request,
                      declining?.id === request.id ? (
                        <div className="mt-3 grid gap-2">
                          <label className="text-xs font-semibold text-[#374151]">
                            Decline Reason
                            <textarea
                              value={declining.reason}
                              onChange={(event) => setDeclining({ ...declining, reason: event.target.value })}
                              rows={2}
                              placeholder="Explain why this request is declined..."
                              className="mt-1 block w-full rounded-lg border border-[#E2E8F0] p-2 text-sm"
                            />
                          </label>
                          <div className="flex gap-2">
                            <button type="button" disabled={busy} onClick={() => void decline(request, declining.reason.trim())} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#DC2626] px-3 text-xs font-semibold text-white disabled:opacity-60">
                              {busy ? <Loader2 size={14} className="animate-spin" /> : <X size={14} />} Decline
                            </button>
                            <button type="button" disabled={busy} onClick={() => setDeclining(null)} className="h-9 rounded-lg px-3 text-xs font-semibold text-[#64748B]">
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="mt-3 flex flex-wrap gap-2">
                          <button type="button" disabled={busy} onClick={() => void approve(request)} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#10B981] px-3 text-xs font-semibold text-white disabled:opacity-60">
                            {busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Approve &amp; Pause
                          </button>
                          <button type="button" disabled={busy} onClick={() => setDeclining({ id: request.id, reason: "" })} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#FECACA] px-3 text-xs font-semibold text-[#DC2626] disabled:opacity-60">
                            <X size={14} /> Decline
                          </button>
                        </div>
                      ),
                    );
                  })}
                </ul>
              )}
              {approved.length > 0 ? (
                <section className="mt-6">
                  <h3 className="text-sm font-bold text-[#1F2937]">Paused now</h3>
                  <p className="mt-0.5 text-xs text-[#64748B]">Approved requests with a class still ahead. Putting a class back returns it to the schedule.</p>
                  <ul id="pause-requests-approved" className="mt-3 grid gap-3">
                    {approved.map((request) => {
                      const busy = busyId === request.id;
                      return card(
                        { ...request, classes: request.classes.filter((item) => request.pausedShiftIds.includes(item.shiftId)) },
                        <div className="mt-3 flex flex-wrap items-center gap-3">
                          <button type="button" disabled={busy} onClick={() => void lift(request)} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#BFDBFE] px-3 text-xs font-semibold text-[#0386FF] disabled:opacity-60">
                            {busy ? <Loader2 size={14} className="animate-spin" /> : <Undo2 size={14} />} Put back on the schedule
                          </button>
                          {request.reviewedByName ? <span className="text-xs text-[#64748B]">Approved by {request.reviewedByName}</span> : null}
                        </div>,
                      );
                    })}
                  </ul>
                </section>
              ) : null}
            </>
          )}
        </div>
        {toast ? <p className="border-t border-[#BBF7D0] bg-[#F0FDF4] px-6 py-2.5 text-sm font-semibold text-[#166534]">{toast}</p> : null}
      </div>
    </div>
  );
}
