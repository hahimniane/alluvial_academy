"use client";

import { Calendar, Megaphone, Pin, Plus, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useEscape } from "@/components/admin-submissions/ui";
import { AnnouncementFeedbackAdmin } from "@/components/AnnouncementFeedback";
import { dateLocale, tr } from "@/lib/i18n";
import { ANNOUNCEMENT_BODY_MAX, ANNOUNCEMENT_ROLES, ANNOUNCEMENT_TITLE_MAX, type Announcement, type AnnouncementRole } from "@/lib/announcements";
import {
  AUDIENCE_LABELS,
  announcementAuthorName,
  announcementDraftProblem,
  announcementFacts,
  endOfChosenDay,
  isLongAnnouncement,
  showUntilBounds,
  type AnnouncementDraftProblem,
  type AnnouncementFact,
} from "@/lib/adminHome";
import type { SnackTone } from "../ui";
import { CardShell, EmptyNote } from "./ActionCards";
import { archiveAnnouncement, createAnnouncement, fetchAllPublishedAnnouncements } from "./adminHomeIo";

type Data = Record<string, unknown>;
type Say = (text: string, tone?: SnackTone) => void;
type Load = { state: "loading" } | { state: "error" } | { state: "ready"; items: Announcement[] };

const ACCENT = "#0386FF";

/** announcementDate: the locale's medium date ("Dec 7, 2026" / "7 déc. 2026"). */
function announcementDate(date: Date | null): string {
  if (!date) return "";
  return new Intl.DateTimeFormat(dateLocale(), { month: "short", day: "numeric", year: "numeric" }).format(date);
}

function audienceLabel(role: AnnouncementRole): string {
  return tr(`${AUDIENCE_LABELS[role]}|announcement audience`);
}

function factLabel(fact: AnnouncementFact): string {
  switch (fact.kind) {
    case "everyone":
      return tr("Everyone");
    case "audience":
      return fact.roles.map(audienceLabel).join(", ");
    case "pinned":
      return tr("Pinned");
    case "shownUntil":
      return tr("Shown until {date}", { date: announcementDate(fact.date) });
    case "ended":
      return tr("Ended {date}", { date: announcementDate(fact.date) });
  }
}

/** Admin home: the published announcements (newest first), "New announcement" and removing one. */
export function AnnouncementsAdminCard({ uid, userData, say }: { uid: string; userData: Data | null; say: Say }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [composing, setComposing] = useState(false);
  const [removing, setRemoving] = useState<Announcement | null>(null);

  useEffect(() => {
    let active = true;
    setLoad({ state: "loading" });
    fetchAllPublishedAnnouncements()
      .then((items) => active && setLoad({ state: "ready", items }))
      .catch(() => active && setLoad({ state: "error" }));
    return () => {
      active = false;
    };
  }, [reloadKey]);

  const reload = useCallback(() => setReloadKey((key) => key + 1), []);

  const toggle = (id: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const confirmRemove = async () => {
    const item = removing;
    setRemoving(null);
    if (!item) return;
    try {
      await archiveAnnouncement(item.id, uid);
      say(tr("Announcement removed."));
      reload();
    } catch {
      say(tr("The announcement could not be removed. Please try again."));
    }
  };

  const now = new Date();
  let list: React.ReactNode;
  if (load.state === "loading") {
    list = (
      <div className="py-2">
        <div className="h-0.5 w-full overflow-hidden rounded bg-[#DBEAFE]" role="progressbar" aria-label={tr("Loading")}>
          <div className="h-full w-1/3 animate-pulse bg-[#0386FF]" />
        </div>
      </div>
    );
  } else if (load.state === "error") {
    list = (
      <div className="flex items-center">
        <div className="min-w-0 flex-1">
          <EmptyNote text={tr("Could not load announcements.")} />
        </div>
        <button type="button" onClick={reload} className="min-h-10 rounded-full px-3 text-sm font-medium text-[#0386FF] hover:bg-[#0386FF]/[0.06]">
          {tr("Try Again|admin home")}
        </button>
      </div>
    );
  } else if (load.items.length === 0) {
    list = <EmptyNote text={tr("No announcements right now.")} />;
  } else {
    list = (
      <ul>
        {load.items.map((item) => (
          <AnnouncementTile key={item.id} item={item} expanded={expanded.has(item.id)} onToggle={() => toggle(item.id)} onRemove={() => setRemoving(item)} facts={announcementFacts(item, now)} />
        ))}
      </ul>
    );
  }

  return (
    <>
      <CardShell title={tr("Announcements")} icon={Megaphone} accent={ACCENT}>
        <button type="button" onClick={() => setComposing(true)} className="inline-flex min-h-10 items-center gap-2 rounded-full bg-[#0386FF] px-4 text-sm font-medium text-white hover:bg-[#0379E6]">
          <Plus size={18} aria-hidden />
          {tr("New announcement")}
        </button>
        <div className="mt-3">{list}</div>
      </CardShell>
      {composing ? (
        <NewAnnouncementDialog
          uid={uid}
          userData={userData}
          onClose={(posted) => {
            setComposing(false);
            if (posted) {
              say(tr("Announcement posted."));
              reload();
            }
          }}
        />
      ) : null}
      {removing ? <RemoveDialog onCancel={() => setRemoving(null)} onConfirm={() => void confirmRemove()} /> : null}
    </>
  );
}

/** AnnouncementTile with the admin's delete button and the facts row. */
function AnnouncementTile({ item, expanded, onToggle, onRemove, facts }: { item: Announcement; expanded: boolean; onToggle: () => void; onRemove: () => void; facts: AnnouncementFact[] }) {
  const long = isLongAnnouncement(item.body);
  const byline = [item.createdByName, announcementDate(item.createdAt)].filter(Boolean).join(" · ");
  return (
    <li className={`mb-2 rounded-xl border px-3 py-2.5 ${item.pinned ? "border-[#BFDBFE] bg-[#EFF6FF]" : "border-black/5 bg-[#F8FAFC]"}`}>
      <div className="flex items-start">
        {item.pinned ? <Pin size={14} className="mr-1.5 mt-0.5 shrink-0 text-[#0386FF]" aria-label={tr("Pinned")} /> : null}
        <p className="min-w-0 flex-1 text-sm font-bold text-[#0F172A]">{item.title}</p>
        <button type="button" onClick={onRemove} title={tr("Remove|announcement")} aria-label={tr("Remove|announcement")} className="-my-1.5 -mr-1.5 grid h-8 w-8 shrink-0 place-items-center rounded-full text-[#94A3B8] hover:bg-black/[0.05]">
          <Trash2 size={18} aria-hidden />
        </button>
      </div>
      {byline ? <p className="mt-0.5 text-xs font-semibold text-[#94A3B8]">{byline}</p> : null}
      {item.body ? <p className={`mt-1.5 whitespace-pre-line break-words text-[13px] leading-[1.45] text-[#334155] ${long && !expanded ? "line-clamp-4" : ""}`}>{item.body}</p> : null}
      {long ? (
        <button type="button" onClick={onToggle} className="mt-1 text-xs font-bold text-[#0386FF]">
          {expanded ? tr("Show less") : tr("Show more")}
        </button>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {facts.map((fact, index) => (
          <span key={index} className="rounded-full border border-[#E2E8F0] bg-white px-2 py-[3px] text-[11px] font-semibold text-[#475569]">
            {factLabel(fact)}
          </span>
        ))}
      </div>
      <AnnouncementFeedbackAdmin item={item} />
    </li>
  );
}

/** Material AlertDialog look: title, content, actions bottom-right. Escape and the scrim cancel. */
function AlertShell({ title, onCancel, children, actions, width = "max-w-[560px]" }: { title: string; onCancel: () => void; children: React.ReactNode; actions: React.ReactNode; width?: string }) {
  useEscape(onCancel);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <section role="dialog" aria-modal="true" aria-label={title} className={`flex max-h-[90vh] w-full ${width} flex-col rounded-[28px] bg-white shadow-xl`}>
        <h2 className="px-6 pt-6 text-2xl text-[#1D1B20]">{title}</h2>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-4">{children}</div>
        <div className="flex justify-end gap-2 px-6 pb-6 pt-6">{actions}</div>
      </section>
    </div>
  );
}

function RemoveDialog({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  return (
    <AlertShell
      title={tr("Remove this announcement?")}
      onCancel={onCancel}
      width="max-w-[400px]"
      actions={
        <>
          <button type="button" onClick={onCancel} className="min-h-10 rounded-full px-3 text-sm font-medium text-[#0386FF] hover:bg-[#0386FF]/[0.06]">
            {tr("Cancel")}
          </button>
          <button type="button" onClick={onConfirm} className="min-h-10 rounded-full bg-[#DC2626] px-6 text-sm font-medium text-white hover:bg-[#C81E1E]">
            {tr("Remove|announcement")}
          </button>
        </>
      }
    >
      <p className="text-sm text-[#49454F]">{tr("It will no longer show on anyone's dashboard.")}</p>
    </AlertShell>
  );
}

function problemText(problem: AnnouncementDraftProblem): string {
  switch (problem) {
    case "titleMissing":
      return tr("Add a title.");
    case "titleTooLong":
      return tr("The title can be up to {max} characters.", { max: ANNOUNCEMENT_TITLE_MAX });
    case "bodyMissing":
      return tr("Write a message.");
    case "bodyTooLong":
      return tr("The message can be up to {max} characters.", { max: ANNOUNCEMENT_BODY_MAX });
    case "noAudience":
      return tr("Choose at least one group.");
  }
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-8 w-[52px] shrink-0 rounded-full border-2 transition-colors ${checked ? "border-[#0386FF] bg-[#0386FF]" : "border-[#79747E] bg-[#E6E0E9]"}`}
    >
      <span className={`absolute top-1/2 -translate-y-1/2 rounded-full transition-all ${checked ? "left-[22px] h-6 w-6 bg-white" : "left-[6px] h-4 w-4 bg-[#79747E]"}`} />
    </button>
  );
}

/** NewAnnouncementDialog: title, message, audience, pin, end date and the phone-notification switch. */
function NewAnnouncementDialog({ uid, userData, onClose }: { uid: string; userData: Data | null; onClose: (posted: boolean) => void }) {
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [audience, setAudience] = useState<Set<AnnouncementRole>>(new Set(ANNOUNCEMENT_ROLES));
  const [pinned, setPinned] = useState(false);
  const [sendPush, setSendPush] = useState(false);
  const [showUntil, setShowUntil] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bounds] = useState(() => showUntilBounds(new Date()));

  const cancel = () => {
    if (!saving) onClose(false);
  };

  const post = async () => {
    const problem = announcementDraftProblem(title, message, audience);
    if (problem) {
      setError(problemText(problem));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await createAnnouncement({
        title,
        body: message,
        audience,
        pinned,
        expiresAt: showUntil ? endOfChosenDay(showUntil) : null,
        sendPush,
        uid,
        authorName: announcementAuthorName(userData),
      });
      onClose(true);
    } catch {
      setSaving(false);
      setError(tr("The announcement could not be posted. Please try again."));
    }
  };

  const pickDate = (value: string) => {
    if (value) setShowUntil(value);
  };

  const label = "text-[13px] font-bold text-[#334155]";
  const field = "w-full rounded border border-[#79747E] bg-white px-4 py-3 text-base text-[#1D1B20] outline-none focus:border-2 focus:border-[#0386FF]";
  return (
    <AlertShell
      title={tr("New announcement")}
      onCancel={cancel}
      actions={
        <>
          <button type="button" onClick={cancel} disabled={saving} className="min-h-10 rounded-full px-3 text-sm font-medium text-[#0386FF] hover:bg-[#0386FF]/[0.06] disabled:text-[#1D1B20]/40">
            {tr("Cancel")}
          </button>
          <button
            type="button"
            onClick={() => void post()}
            disabled={saving}
            className="inline-flex min-h-10 min-w-[84px] items-center justify-center rounded-full bg-[#0386FF] px-6 text-sm font-medium text-white hover:bg-[#0379E6] disabled:bg-[#1D1B20]/[0.12]"
          >
            {saving ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-label={tr("Loading")} /> : tr("Post|announcement")}
          </button>
        </>
      }
    >
      <div className="w-full">
        <label className="block">
          <span className="sr-only">{tr("Title")}</span>
          <input value={title} maxLength={ANNOUNCEMENT_TITLE_MAX} onChange={(e) => setTitle(e.target.value)} placeholder={tr("Title")} className={field} autoCapitalize="sentences" />
        </label>
        <p className="mt-1 text-right text-xs text-[#49454F]">
          {title.length}/{ANNOUNCEMENT_TITLE_MAX}
        </p>
        <label className="mt-2 block">
          <span className="sr-only">{tr("Message|announcement field")}</span>
          <textarea value={message} maxLength={ANNOUNCEMENT_BODY_MAX} onChange={(e) => setMessage(e.target.value)} placeholder={tr("Message|announcement field")} rows={4} className={`${field} min-h-[112px] resize-y`} autoCapitalize="sentences" />
        </label>
        <p className="mt-1 text-right text-xs text-[#49454F]">
          {message.length}/{ANNOUNCEMENT_BODY_MAX}
        </p>
        <p className={`mt-2 ${label}`}>{tr("Who sees it")}</p>
        <div className="flex flex-wrap gap-x-1">
          {ANNOUNCEMENT_ROLES.map((role) => (
            <label key={role} className="flex min-h-10 w-40 cursor-pointer items-center gap-3 text-sm text-[#1D1B20]">
              <input
                type="checkbox"
                checked={audience.has(role)}
                onChange={(e) =>
                  setAudience((current) => {
                    const next = new Set(current);
                    if (e.target.checked) next.add(role);
                    else next.delete(role);
                    return next;
                  })
                }
                className="h-[18px] w-[18px] accent-[#0386FF]"
              />
              {audienceLabel(role)}
            </label>
          ))}
        </div>
        <div className="flex items-center gap-4 py-2">
          <div className="min-w-0 flex-1">
            <p className={label}>{tr("Pin to the top")}</p>
            <p className="text-sm text-[#49454F]">{tr("Opens as a pop-up the first time each person sees it.")}</p>
          </div>
          <Switch checked={pinned} onChange={setPinned} label={tr("Pin to the top")} />
        </div>
        <div className="flex items-center gap-4 py-2">
          <Calendar size={24} className="shrink-0 text-[#49454F]" aria-hidden />
          <label className="relative min-w-0 flex-1 cursor-pointer">
            <p className={label}>{tr("Show until")}</p>
            <p className="text-sm text-[#49454F]">{showUntil ? announcementDate(endOfChosenDay(showUntil)) : tr("No end date")}</p>
            <input
              type="date"
              aria-label={tr("Show until")}
              min={bounds.min}
              max={bounds.max}
              value={showUntil ?? bounds.initial}
              onChange={(e) => pickDate(e.target.value)}
              onClick={(e) => {
                try {
                  e.currentTarget.showPicker();
                } catch {
                  // Older browsers open the picker on their own.
                }
              }}
              className="absolute inset-0 cursor-pointer opacity-0"
            />
          </label>
          {showUntil ? (
            <button type="button" onClick={() => setShowUntil(null)} title={tr("Remove end date")} aria-label={tr("Remove end date")} className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-[#49454F] hover:bg-black/[0.05]">
              <X size={22} aria-hidden />
            </button>
          ) : null}
        </div>
        <div className="flex items-center gap-4 py-2">
          <p className={`min-w-0 flex-1 ${label}`}>{tr("Send as a phone notification too")}</p>
          <Switch checked={sendPush} onChange={setSendPush} label={tr("Send as a phone notification too")} />
        </div>
        {error ? <p className="pt-1 text-[13px] font-semibold text-[#DC2626]">{error}</p> : null}
      </div>
    </AlertShell>
  );
}
