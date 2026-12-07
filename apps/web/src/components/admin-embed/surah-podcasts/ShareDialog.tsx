"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Check, Loader2, Search, Share2, Users, X } from "lucide-react";
import {
  errorText,
  filterStudents,
  selectAllLabel,
  selectedCountText,
  shareButtonLabel,
  toggleSelectAll,
  type PodcastItem,
  type ShareStudent,
} from "@/lib/adminSurahPodcasts";
import { loadShareStudents, sharePodcast } from "./podcastIo";

/**
 * AssignPodcastDialog: "Share with Students" — the students of the signed-in
 * user's own scheduled or active classes, already-shared ones ticked, search,
 * Select All / Deselect All, "Share (n)". Closes with `true` after a save.
 */
export function ShareDialog({ podcast, onClose }: { podcast: PodcastItem; onClose: (shared: boolean) => void }) {
  const [students, setStudents] = useState<ShareStudent[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  useEffect(() => {
    let live = true;
    loadShareStudents(podcast.podcastId)
      .then(({ students: list, assigned }) => {
        if (!live) return;
        setStudents(list);
        setSelected(new Set(assigned));
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (!live) return;
        setLoading(false);
        setError(e instanceof Error && e.message === "Not authenticated" ? "Not authenticated" : "Failed to load students");
      });
    return () => {
      live = false;
    };
  }, [podcast.podcastId]);

  const visible = useMemo(() => filterStudents(students, search), [students, search]);

  const share = async () => {
    if (selected.size === 0) return;
    setSaving(true);
    setError(null);
    try {
      await sharePodcast(podcast, [...selected]);
      onClose(true);
    } catch (e) {
      setSaving(false);
      setError(errorText("Failed to save", e));
    }
  };

  return (
    <div className="fixed inset-0 z-[80] grid place-items-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Share with Students">
      <div className="flex h-[560px] max-h-[calc(100vh-32px)] w-full max-w-[480px] flex-col rounded-[20px] bg-white p-6 shadow-2xl">
        <div className="flex items-center gap-3.5">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#0E72ED]/10 text-[#0E72ED]">
            <Share2 size={22} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-bold text-[#1E293B]">Share with Students</h2>
            <p className="truncate text-[13px] text-[#64748B]">{podcast.title}</p>
          </div>
          <button type="button" disabled={saving} onClick={() => onClose(false)} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-full text-[#94A3B8] hover:bg-black/5 disabled:opacity-50">
            <X size={22} />
          </button>
        </div>

        <label className="relative mt-5 block">
          <Search size={20} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#94A3B8]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search students..."
            aria-label="Search students..."
            className="h-12 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] pl-11 pr-3.5 text-sm outline-none placeholder:text-[#94A3B8] focus:border-[1.5px] focus:border-[#0E72ED]"
          />
        </label>

        {!loading && students.length > 0 ? (
          <div className="mt-3 flex items-center justify-between">
            <span className="text-[13px] text-[#64748B]">{selectedCountText(selected.size, students.length)}</span>
            <button type="button" onClick={() => setSelected((s) => toggleSelectAll(s, students))} className="rounded-md px-2 py-1.5 text-[13px] font-semibold text-[#0E72ED] hover:bg-[#0E72ED]/5">
              {selectAllLabel(selected.size, students.length)}
            </button>
          </div>
        ) : null}

        <div className="mt-1 min-h-0 flex-1 overflow-y-auto">
          {loading ? (
            <div className="grid h-full place-items-center">
              <Loader2 size={32} className="animate-spin text-[#0E72ED]" />
            </div>
          ) : students.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <span className="grid h-14 w-14 place-items-center rounded-2xl bg-[#0E72ED]/[0.08] text-[#0E72ED]/50">
                <Users size={28} />
              </span>
              <p className="mt-3 text-[15px] font-semibold text-[#374151]">No students found</p>
              <p className="mt-1 text-[13px] text-[#6B7280]">No students in your assigned classes.</p>
            </div>
          ) : (
            visible.map((s) => {
              const on = selected.has(s.id);
              return (
                <label key={s.id} className={`mb-1 flex cursor-pointer items-center gap-3 rounded-[10px] px-1 py-2 ${on ? "bg-[#0E72ED]/[0.04]" : ""}`}>
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={(e) =>
                      setSelected((current) => {
                        const next = new Set(current);
                        if (e.target.checked) next.add(s.id);
                        else next.delete(s.id);
                        return next;
                      })
                    }
                    className="h-[18px] w-[18px] rounded accent-[#0E72ED]"
                  />
                  <span className={`text-sm text-[#111827] ${on ? "font-semibold" : ""}`}>{s.name}</span>
                </label>
              );
            })
          )}
        </div>

        {error ? (
          <div className="mt-2 flex items-center gap-2 rounded-lg border border-[#EF4444]/20 bg-[#EF4444]/[0.06] p-2.5" role="alert">
            <AlertCircle size={16} className="shrink-0 text-[#EF4444]" />
            <p className="text-[13px] text-[#EF4444]">{error}</p>
          </div>
        ) : null}

        <div className="mt-4 flex justify-end gap-3">
          <button type="button" disabled={saving} onClick={() => onClose(false)} className="rounded-lg px-5 py-3.5 text-sm font-semibold text-[#6B7280] hover:bg-black/5 disabled:opacity-50">
            Cancel
          </button>
          <button
            type="button"
            disabled={selected.size === 0 || saving}
            onClick={() => void share()}
            className="inline-flex items-center gap-2 rounded-[10px] bg-[#0E72ED] px-6 py-3.5 text-sm font-semibold text-white disabled:bg-[#0E72ED]/40 disabled:text-white/70"
          >
            {saving ? <Loader2 size={18} className="animate-spin" /> : <Check size={20} />}
            {shareButtonLabel(saving, selected.size)}
          </button>
        </div>
      </div>
    </div>
  );
}
