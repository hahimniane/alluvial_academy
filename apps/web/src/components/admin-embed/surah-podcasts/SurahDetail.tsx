"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, CalendarDays, Clock, ExternalLink, FileText, FolderOpen, HardDrive, Headphones, MoreHorizontal, NotebookText, Plus, Share2, Trash2, Video, type LucideIcon } from "lucide-react";
import { ParentRecordingPlayer } from "@/components/ParentRecordingPlayer";
import {
  deleteTypeLabel,
  detailSections,
  detailSubtitle,
  detailTitle,
  formattedDuration,
  formattedFileSize,
  languageLabel,
  yMMMd,
  type PodcastItem,
  type SurahInfo,
} from "@/lib/adminSurahPodcasts";
import { MediaGroup } from "./MediaGroup";
import { PodcastAudioPlayer } from "./PodcastAudioPlayer";

const SECTION_ICONS: Record<"audio" | "video" | "pdf" | "text", LucideIcon> = { audio: Headphones, video: Video, pdf: FileText, text: NotebookText };

export type DetailText = { noContent: string; openPdf: string };

/**
 * SurahDetailScreen as an admin sees it, inline in the page: back, "n. Name",
 * "Arabic · N Ayahs", an add button; then Audio, Video, PDF and Text sections
 * (each card with its language badge and a ⋯ menu: Share with Students,
 * Delete), or the empty card with "Add Content".
 */
export function SurahDetail({
  surah,
  items,
  text,
  onBack,
  onAdd,
  onShare,
  onDelete,
  onOpenPdf,
}: {
  surah: SurahInfo;
  items: PodcastItem[];
  text: DetailText;
  onBack: () => void;
  onAdd: () => void;
  onShare: (item: PodcastItem) => void;
  onDelete: (item: PodcastItem) => void;
  onOpenPdf: (item: PodcastItem) => void;
}) {
  const sections = detailSections(items);
  return (
    <div className="flex min-h-screen flex-col bg-[#F8FAFC]">
      <header className="flex items-center gap-1 border-b border-[#E2E8F0] bg-white p-2">
        <button type="button" onClick={onBack} aria-label="Back" className="grid h-12 w-12 place-items-center rounded-full text-[#1E293B] hover:bg-black/5">
          <ArrowLeft size={24} />
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="text-[17px] font-bold text-[#1E293B]">{detailTitle(surah)}</h1>
          <p className="text-xs text-[#64748B]">{detailSubtitle(surah)}</p>
        </div>
        <button type="button" onClick={onAdd} aria-label="Add content" title="Add content" className="grid h-12 w-12 place-items-center rounded-full text-[#0E72ED] hover:bg-black/5">
          <Plus size={24} />
        </button>
      </header>
      {items.length === 0 ? (
        <div className="flex flex-1 items-center justify-center p-8">
          <div className="flex flex-col items-center rounded-2xl bg-white p-7 text-center shadow-[0_4px_10px_rgba(0,0,0,0.04)]">
            <span className="grid h-16 w-16 place-items-center rounded-2xl bg-[#0E72ED]/[0.08] text-[#0E72ED]/50">
              <FolderOpen size={32} />
            </span>
            <p className="mt-4 text-base font-semibold text-[#374151]">{text.noContent}</p>
            <p className="mt-1.5 text-sm text-[#6B7280]">Add audio, video, PDF, or text content for this surah.</p>
            <button type="button" onClick={onAdd} className="mt-4 inline-flex items-center gap-2 rounded-[10px] bg-[#0E72ED] px-5 py-3 text-sm font-semibold text-white">
              <Plus size={18} />
              Add Content
            </button>
          </div>
        </div>
      ) : (
        <MediaGroup className="px-4 pb-6 pt-3">
          {sections.map((section, index) => {
            const Icon = SECTION_ICONS[section.key];
            return (
              <section key={section.key} className={index < sections.length - 1 ? "mb-5" : ""}>
                <div className="mb-2 flex items-center gap-2.5">
                  <span className="rounded-[10px] bg-[#1E3A5F]/[0.08] p-2 text-[#1E3A5F]">
                    <Icon size={18} />
                  </span>
                  <h2 className="text-base font-bold text-[#1E3A5F]">{`${section.title} (${section.items.length})`}</h2>
                </div>
                {section.items.map((item) => (
                  <ItemCard key={item.podcastId} item={item} openPdfText={text.openPdf} onShare={onShare} onDelete={onDelete} onOpenPdf={onOpenPdf} />
                ))}
              </section>
            );
          })}
        </MediaGroup>
      )}
    </div>
  );
}

function ItemCard({
  item,
  openPdfText,
  onShare,
  onDelete,
  onOpenPdf,
}: {
  item: PodcastItem;
  openPdfText: string;
  onShare: (item: PodcastItem) => void;
  onDelete: (item: PodcastItem) => void;
  onOpenPdf: (item: PodcastItem) => void;
}) {
  const menu = <ActionMenu onShare={() => onShare(item)} onDelete={() => onDelete(item)} />;
  const card = "mb-2.5 rounded-[14px] border border-[#E2E8F0] bg-white shadow-[0_2px_8px_rgba(0,0,0,0.03)]";
  const titleText = <h3 className="text-sm font-semibold text-[#111827]">{item.title}</h3>;

  if (item.mediaType === "video") {
    return (
      <article className={card}>
        <div className="flex items-center gap-1 px-3.5 pb-2 pt-3.5">
          <div className="min-w-0 flex-1">{titleText}</div>
          <LanguageBadge lang={item.language} />
          {menu}
        </div>
        {item.description ? <p className="line-clamp-2 px-3.5 pb-1.5 text-xs text-[#6B7280]">{item.description}</p> : null}
        <div className="px-3.5 pb-2.5">
          <MetaRow item={item} />
        </div>
        <div className="px-2.5 pb-2.5">
          <ParentRecordingPlayer url={item.downloadUrl} title={item.title} />
        </div>
      </article>
    );
  }

  if (item.mediaType === "text") {
    return (
      <article className={`${card} p-3.5`}>
        <div className="flex items-center gap-1">
          <span className="mr-1.5 rounded-lg bg-[#10B981]/10 p-1.5 text-[#10B981]">
            <NotebookText size={18} />
          </span>
          <div className="min-w-0 flex-1">{titleText}</div>
          <LanguageBadge lang={item.language} />
          {menu}
        </div>
        <div className="mt-2.5 whitespace-pre-wrap rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-sm leading-[1.6] text-[#374151]">{item.textContent}</div>
        {item.createdAt ? <p className="mt-2 text-[11px] text-[#94A3B8]">{`Added ${yMMMd(item.createdAt)}`}</p> : null}
      </article>
    );
  }

  if (item.mediaType === "pdf") {
    return (
      <article className={`${card} p-3.5`}>
        <div className="flex items-center gap-1">
          <span className="mr-1.5 rounded-lg bg-[#EF4444]/10 p-1.5 text-[#EF4444]">
            <FileText size={18} />
          </span>
          <div className="min-w-0 flex-1">
            {titleText}
            {item.description ? <p className="truncate text-xs text-[#6B7280]">{item.description}</p> : null}
          </div>
          <LanguageBadge lang={item.language} />
          {menu}
        </div>
        <MetaRow item={item} />
        <button type="button" onClick={() => onOpenPdf(item)} className="mt-2.5 inline-flex w-full items-center justify-center gap-2 rounded-[10px] bg-[#EF4444] py-3 text-sm font-semibold text-white">
          <ExternalLink size={18} />
          {openPdfText}
        </button>
      </article>
    );
  }

  // Audio (and the Audio section only lists audio items).
  return (
    <article className={`${card} p-3.5`}>
      <div className="flex items-center gap-1">
        <div className="min-w-0 flex-1">{titleText}</div>
        <LanguageBadge lang={item.language} />
        {menu}
      </div>
      {item.description ? <p className="mt-1 line-clamp-2 text-xs text-[#6B7280]">{item.description}</p> : null}
      <MetaRow item={item} />
      <div className="mt-2.5">
        <PodcastAudioPlayer url={item.downloadUrl} durationSeconds={item.durationSeconds} />
      </div>
    </article>
  );
}

/** `_metaRow`: nothing when both length and size are 0; else length, size and the date added. */
function MetaRow({ item }: { item: PodcastItem }) {
  if (item.durationSeconds === 0 && item.fileSizeBytes === 0) return null;
  return (
    <div className="mt-1.5 flex items-center text-[11px] text-[#94A3B8]">
      {item.durationSeconds > 0 ? (
        <Meta icon={Clock} className="mr-3">
          {formattedDuration(item.durationSeconds)}
        </Meta>
      ) : null}
      {item.fileSizeBytes > 0 ? <Meta icon={HardDrive}>{formattedFileSize(item.fileSizeBytes)}</Meta> : null}
      {item.createdAt ? (
        <Meta icon={CalendarDays} className="ml-3">
          {yMMMd(item.createdAt)}
        </Meta>
      ) : null}
    </div>
  );
}

function Meta({ icon: Icon, className = "", children }: { icon: LucideIcon; className?: string; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 ${className}`}>
      <Icon size={13} />
      {children}
    </span>
  );
}

function LanguageBadge({ lang }: { lang: string }) {
  return <span className="rounded bg-[#10B981]/10 px-1.5 py-[3px] text-[10px] font-bold text-[#10B981]">{languageLabel(lang)}</span>;
}

/** The ⋯ popup menu: Share with Students, Delete. */
function ActionMenu({ onShare, onDelete }: { onShare: () => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative ml-1">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-label="More options" aria-haspopup="menu" aria-expanded={open} className="grid h-9 w-9 place-items-center rounded-full text-[#94A3B8] hover:bg-black/5">
        <MoreHorizontal size={20} />
      </button>
      {open ? (
        <div role="menu" className="absolute right-0 top-10 z-30 min-w-[220px] overflow-hidden rounded-xl bg-white py-1 shadow-[0_8px_24px_rgba(0,0,0,0.14)]">
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onShare();
            }}
            className="flex w-full items-center gap-2.5 px-4 py-3 text-left text-sm text-[#111827] hover:bg-black/5"
          >
            <Share2 size={18} className="text-[#0E72ED]" />
            Share with Students
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onDelete();
            }}
            className="flex w-full items-center gap-2.5 px-4 py-3 text-left text-sm text-[#EF4444] hover:bg-black/5"
          >
            <Trash2 size={18} />
            Delete
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** The delete confirmation: "Delete {type}", the title in quotes, Cancel / Delete. */
export function DeleteDialog({ item, onClose }: { item: PodcastItem; onClose: (confirmed: boolean) => void }) {
  return (
    <div className="fixed inset-0 z-[80] grid place-items-center bg-black/50 p-4" role="alertdialog" aria-modal="true" aria-label={`Delete ${deleteTypeLabel(item)}`}>
      <div className="w-full max-w-[400px] rounded-2xl bg-white p-6 shadow-2xl">
        <h2 className="text-xl font-bold text-[#0F172A]">{`Delete ${deleteTypeLabel(item)}`}</h2>
        <p className="mt-4 text-sm text-[#475569]">{`Are you sure you want to delete "${item.title}"?`}</p>
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={() => onClose(false)} className="rounded-lg px-4 py-2.5 text-sm text-[#6B7280] hover:bg-black/5">
            Cancel
          </button>
          <button type="button" onClick={() => onClose(true)} className="rounded-[10px] bg-[#EF4444] px-5 py-2.5 text-sm text-white">
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}
