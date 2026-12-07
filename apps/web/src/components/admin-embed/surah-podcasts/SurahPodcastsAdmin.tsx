"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, CloudUpload, FileText, Headphones, Library, NotebookText, Plus, RefreshCw, Search, SearchX, Video, type LucideIcon } from "lucide-react";
import { useLocale } from "@/lib/i18n";
import {
  adminVisibleItems,
  filteredSurahNumbers,
  groupBySurah,
  librarySubtitle,
  podcastText,
  surahByNumber,
  typeCounts,
  type PodcastItem,
  type SurahInfo,
} from "@/lib/adminSurahPodcasts";
import { AccessPrompt } from "../AccessPrompt";
import { useEmbeddedAdmin } from "../useEmbeddedAdmin";
import { AddContentDialog } from "./AddContentDialog";
import { ShareDialog } from "./ShareDialog";
import { DeleteDialog, SurahDetail } from "./SurahDetail";
import { deletePodcast, listPodcasts } from "./podcastIo";

/**
 * Surah Podcasts for admins, inside the Flutter dashboard (SurahPodcastScreen,
 * admin view): the "Surah Library" grid of surah folders, search, "Add
 * Content", and the surah's detail inline with players, share and delete.
 * Teachers and students keep the Flutter screen.
 */
export function SurahPodcastsAdmin() {
  const { access } = useEmbeddedAdmin("surahPodcasts");
  if (access !== "allowed") return <AccessPrompt access={access} screenTitle="Surah Podcasts" />;
  return <SurahPodcastsPage />;
}

type Snack = { text: string; error: boolean; id: number } | null;

function SurahPodcastsPage() {
  const fr = useLocale() === "fr";
  const words = podcastText(fr);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<PodcastItem[]>([]);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [adding, setAdding] = useState<{ surah: SurahInfo | null } | null>(null);
  const [sharing, setSharing] = useState<PodcastItem | null>(null);
  const [deleting, setDeleting] = useState<PodcastItem | null>(null);
  const [snack, setSnack] = useState<Snack>(null);
  const run = useRef(0);

  const say = useCallback((text: string, isError = false) => setSnack({ text, error: isError, id: Date.now() }), []);
  useEffect(() => {
    if (!snack) return;
    const timer = window.setTimeout(() => setSnack(null), 4000);
    return () => window.clearTimeout(timer);
  }, [snack]);

  // _loadData: the whole page waits; the open surah (if any) stays open.
  const load = useCallback(async () => {
    const mine = ++run.current;
    setLoading(true);
    try {
      const list = await listPodcasts();
      if (mine !== run.current) return;
      setItems(adminVisibleItems(list));
      setError(null);
    } catch {
      if (mine === run.current) setError("Failed to load content");
    } finally {
      if (mine === run.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const grouped = useMemo(() => groupBySurah(items), [items]);
  const numbers = useMemo(() => filteredSurahNumbers(grouped, search), [grouped, search]);

  const confirmDelete = async (item: PodcastItem) => {
    try {
      await deletePodcast(item.podcastId);
      say("Deleted successfully");
      void load();
    } catch {
      say("Failed to delete", true);
    }
  };

  const openPdf = (item: PodcastItem) => {
    let url: URL;
    try {
      url = new URL(item.downloadUrl);
    } catch {
      return;
    }
    try {
      window.open(url.toString(), "_blank", "noopener");
    } catch {
      say(words.openPdfFailed, true);
    }
  };

  let body;
  if (loading) {
    body = (
      <div className="grid min-h-screen place-items-center bg-[#F8FAFC]" role="status" aria-label="Loading">
        <div className="h-9 w-9 animate-spin rounded-full border-[3px] border-[#0E72ED]/20 border-t-[#0E72ED]" />
      </div>
    );
  } else if (error) {
    body = (
      <div className="grid min-h-screen place-items-center bg-[#F8FAFC] p-6">
        <div className="flex flex-col items-center rounded-2xl bg-white p-6 shadow-[0_4px_10px_rgba(0,0,0,0.04)]" role="alert">
          <span className="grid h-14 w-14 place-items-center rounded-2xl bg-[#EF4444]/10 text-[#EF4444]">
            <AlertCircle size={28} />
          </span>
          <p className="mt-4 text-[15px] font-semibold text-[#374151]">{error}</p>
          <button type="button" onClick={() => void load()} className="mt-4 inline-flex items-center gap-2 rounded-[10px] bg-[#0E72ED] px-6 py-3 text-sm text-white">
            <RefreshCw size={18} />
            {words.tryAgain}
          </button>
        </div>
      </div>
    );
  } else if (selected !== null && surahByNumber(selected)) {
    const surah = surahByNumber(selected)!;
    body = (
      <SurahDetail
        key={selected}
        surah={surah}
        items={grouped.get(selected) ?? []}
        text={words}
        onBack={() => setSelected(null)}
        onAdd={() => setAdding({ surah })}
        onShare={setSharing}
        onDelete={setDeleting}
        onOpenPdf={openPdf}
      />
    );
  } else {
    body = (
      <div className="relative min-h-screen bg-[#F8FAFC]">
        <header className="flex items-center px-5 pb-2 pt-6">
          <span className="mr-3.5 grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#0E72ED]/10 text-[#0E72ED]">
            <Library size={24} />
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="text-[22px] font-bold text-[#1E293B]">Surah Library</h1>
            <p className="text-[13px] text-[#64748B]">{librarySubtitle(items.length, grouped.size)}</p>
          </div>
          <button type="button" onClick={() => void load()} aria-label="Refresh" className="grid h-12 w-12 place-items-center rounded-full text-[#94A3B8] hover:bg-black/5">
            <RefreshCw size={22} />
          </button>
        </header>
        <div className="px-4 pb-3 pt-1">
          <label className="relative block">
            <Search size={20} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#94A3B8]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by surah name or number..."
              aria-label="Search by surah name or number..."
              className="h-12 w-full rounded-xl border border-[#E2E8F0] bg-white pl-11 pr-3.5 text-sm outline-none placeholder:text-[#94A3B8] focus:border-[1.5px] focus:border-[#0E72ED]"
            />
          </label>
        </div>
        {numbers.length === 0 && items.length === 0 ? (
          <EmptyState icon={CloudUpload} title="No content uploaded yet" subtitle="Upload audio, video, or text content for any surah." />
        ) : numbers.length === 0 ? (
          <EmptyState icon={SearchX} title="No results found" subtitle="Try a different search term." />
        ) : (
          <FolderGrid numbers={numbers} grouped={grouped} onOpen={setSelected} />
        )}
        <button
          type="button"
          onClick={() => setAdding({ surah: null })}
          className="fixed bottom-4 right-4 z-20 inline-flex h-14 items-center gap-3 rounded-2xl bg-[#0E72ED] pl-4 pr-5 text-sm font-semibold text-white shadow-[0_2px_6px_rgba(0,0,0,0.25)] hover:bg-[#0C63CF]"
        >
          <Plus size={24} />
          Add Content
        </button>
      </div>
    );
  }

  return (
    <>
      {body}
      {adding ? (
        <AddContentDialog
          preselected={adding.surah}
          onClose={(added) => {
            setAdding(null);
            if (added) void load();
          }}
        />
      ) : null}
      {sharing ? (
        <ShareDialog
          podcast={sharing}
          onClose={(shared) => {
            setSharing(null);
            if (shared) say("Shared with students successfully");
          }}
        />
      ) : null}
      {deleting ? (
        <DeleteDialog
          item={deleting}
          onClose={(confirmed) => {
            const item = deleting;
            setDeleting(null);
            if (confirmed) void confirmDelete(item);
          }}
        />
      ) : null}
      {snack ? (
        <div
          key={snack.id}
          role="status"
          aria-live="polite"
          className={`fixed bottom-6 left-1/2 z-[90] w-[min(560px,calc(100%-32px))] -translate-x-1/2 rounded-[10px] px-4 py-3 text-sm text-white shadow-xl ${snack.error ? "bg-[#EF4444]" : "bg-[#1E293B]"}`}
        >
          {snack.text}
        </div>
      ) : null}
    </>
  );
}

/** The Flutter window's width (the dashboard around this frame), for `_isWide` (> 600). */
function flutterWindowWidth() {
  try {
    return window.top?.innerWidth ?? window.innerWidth;
  } catch {
    return window.innerWidth;
  }
}

/**
 * SliverGridDelegateWithMaxCrossAxisExtent: columns = ceil(width / (max +
 * 12)), max 280 px and 1.1 wide:high on a wide window, else 200 px and 0.95.
 */
function FolderGrid({ numbers, grouped, onOpen }: { numbers: number[]; grouped: Map<number, PodcastItem[]>; onOpen: (n: number) => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [layout, setLayout] = useState({ columns: 1, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const wide = flutterWindowWidth() > 600;
      const max = wide ? 280 : 200;
      const ratio = wide ? 1.1 : 0.95;
      const width = el.clientWidth;
      const columns = Math.max(1, Math.ceil(width / (max + 12)));
      const cell = (width - 12 * (columns - 1)) / columns;
      setLayout({ columns, height: cell / ratio });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="px-4 pb-20 pt-1">
      <div ref={ref} className="grid gap-3" style={{ gridTemplateColumns: `repeat(${layout.columns}, minmax(0, 1fr))`, gridAutoRows: layout.height ? `${layout.height}px` : undefined }}>
        {numbers.map((n) => (
          <Folder key={n} number={n} items={grouped.get(n) ?? []} onOpen={() => onOpen(n)} />
        ))}
      </div>
    </div>
  );
}

function Folder({ number, items, onOpen }: { number: number; items: PodcastItem[]; onOpen: () => void }) {
  const surah = surahByNumber(number);
  if (!surah) return <div aria-hidden="true" />;
  const counts = typeCounts(items);
  return (
    <button type="button" onClick={onOpen} className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white p-3.5 text-left shadow-[0_4px_10px_rgba(0,0,0,0.04)] hover:bg-[#FBFCFE]">
      <span className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-xl bg-gradient-to-r from-[#1E3A5F] to-[#2E5A8F] text-base font-bold text-white">{number}</span>
      <span className="mt-2.5 block w-full truncate text-sm font-semibold text-[#111827]">{surah.nameEn}</span>
      <span className="block w-full truncate text-[13px] text-[#6B7280]">{surah.nameAr}</span>
      <span className="flex-1" />
      <span className="flex flex-wrap gap-x-1.5 gap-y-1">
        {counts.audio > 0 ? <Badge icon={Headphones} count={counts.audio} color="#0E72ED" /> : null}
        {counts.video > 0 ? <Badge icon={Video} count={counts.video} color="#7C3AED" /> : null}
        {counts.pdf > 0 ? <Badge icon={FileText} count={counts.pdf} color="#EF4444" /> : null}
        {counts.text > 0 ? <Badge icon={NotebookText} count={counts.text} color="#10B981" /> : null}
      </span>
    </button>
  );
}

function Badge({ icon: Icon, count, color }: { icon: LucideIcon; count: number; color: string }) {
  return (
    <span className="inline-flex items-center gap-[3px] rounded-md px-1.5 py-[3px] text-[11px] font-bold" style={{ backgroundColor: `${color}1A`, color }}>
      <Icon size={12} />
      {count}
    </span>
  );
}

function EmptyState({ icon: Icon, title, subtitle }: { icon: LucideIcon; title: string; subtitle: string }) {
  return (
    <div className="flex min-h-[calc(100vh-180px)] items-center justify-center p-8">
      <div className="flex flex-col items-center rounded-2xl bg-white p-7 text-center shadow-[0_4px_10px_rgba(0,0,0,0.04)]">
        <span className="grid h-16 w-16 place-items-center rounded-2xl bg-[#0E72ED]/[0.08] text-[#0E72ED]/50">
          <Icon size={32} />
        </span>
        <p className="mt-4 text-base font-semibold text-[#374151]">{title}</p>
        <p className="mt-1.5 text-sm text-[#6B7280]">{subtitle}</p>
      </div>
    </div>
  );
}
