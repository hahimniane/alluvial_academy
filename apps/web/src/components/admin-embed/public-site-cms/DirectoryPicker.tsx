"use client";

import { useEffect, useRef, useState } from "react";
import { Dialog } from "@/components/admin-submissions/ui";
import { tr } from "@/lib/i18n";
import { DIRECTORY_DEBOUNCE_MS, directoryQueryReady, directorySubtitle, type DirectoryUser } from "@/lib/adminPublicSiteCms";
import { errorText, searchDirectoryUsers } from "./cmsIo";
import { BTN_TEXT, INPUT } from "./cmsUi";

/** DirectoryUserPickerDialog: debounced directory search; tapping a row picks it. */
export function DirectoryPicker({ onCancel, onPick }: { onCancel: () => void; onPick: (u: DirectoryUser) => void }) {
  const [text, setText] = useState("");
  const [results, setResults] = useState<DirectoryUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useRef(0);

  useEffect(() => {
    const id = ++run.current;
    const timer = window.setTimeout(async () => {
      if (!directoryQueryReady(text)) {
        setResults([]);
        setError(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const rows = await searchDirectoryUsers(text);
        if (id !== run.current) return;
        setResults(rows);
        setLoading(false);
      } catch (e) {
        if (id !== run.current) return;
        setLoading(false);
        setError(errorText(e));
      }
    }, DIRECTORY_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [text]);

  return (
    <Dialog
      title={tr("Link to a user")}
      onClose={onCancel}
      width="max-w-[480px]"
      footer={
        <button type="button" className={BTN_TEXT} onClick={onCancel}>
          {tr("Cancel")}
        </button>
      }
    >
      <div className="flex h-[440px] flex-col px-5 py-4">
        <label className="block">
          <span className="mb-1 block text-[13px] font-medium text-[#64748B]">{tr("Search by email or UID")}</span>
          <input
            className={INPUT}
            autoFocus
            value={text}
            placeholder={tr("Name, email, phone, or ID (2+ characters)")}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        {loading ? (
          <div className="mt-2 h-1 overflow-hidden rounded bg-[#DCE3F0]" role="progressbar" aria-label={tr("Loading")}>
            <div className="h-full w-1/3 animate-pulse bg-[#001E4E]" />
          </div>
        ) : null}
        {error ? <p className="mt-1.5 text-xs text-[#DC2626]">{error}</p> : null}
        <div className="mt-2 min-h-0 flex-1 overflow-y-auto">
          {results.length === 0 && !loading ? (
            <div className="grid h-full place-items-center">
              <p className="text-center text-sm text-[#64748B]">{tr("No matches. Try another email prefix or paste a full Firebase UID.")}</p>
            </div>
          ) : (
            <ul>
              {results.map((u) => (
                <li key={u.uid || u.docId}>
                  <button type="button" className="w-full rounded-lg px-3 py-2 text-left hover:bg-[#F1F5F9]" onClick={() => onPick(u)}>
                    <span className="block truncate text-sm text-[#0F172A]">{u.displayName}</span>
                    <span className="line-clamp-3 block whitespace-pre-line text-xs text-[#475569]">{directorySubtitle(u)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Dialog>
  );
}
