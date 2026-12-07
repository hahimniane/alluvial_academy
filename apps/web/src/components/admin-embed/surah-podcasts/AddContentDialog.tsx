"use client";

import { useRef, useState } from "react";
import { AlertCircle, CheckCircle2, CloudUpload, FileAudio, FileText, FileVideo, Headphones, Loader2, NotebookPen, Plus, Save, Timer, Video, X, type LucideIcon } from "lucide-react";
import {
  ALL_SURAHS,
  LANGUAGES,
  MEDIA_TABS,
  allowedExtensions,
  canUpload,
  clock,
  defaultTitle,
  errorText,
  extensionOf,
  fileHint,
  maxFileSizeBytes,
  pickPrompt,
  pickedSizeText,
  probeMimeType,
  surahByNumber,
  surahOptionLabel,
  tooLargeText,
  uploadButtonLabel,
  uploadingText,
  type MediaType,
  type SurahInfo,
} from "@/lib/adminSurahPodcasts";
import { saveTextContent, uploadPodcastFile } from "./podcastIo";

const TAB_ICONS: Record<MediaType, LucideIcon> = { audio: Headphones, video: Video, pdf: FileText, text: NotebookPen };

const FIELD =
  "w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-3.5 text-sm text-[#0F172A] outline-none focus:border-[1.5px] focus:border-[#0E72ED]";
const LABEL = "mb-1 block text-xs font-medium text-[#64748B]";

/** detectMediaDurationFromBytes: the browser's media element reads the length; 0 on error or after 15 s. */
function detectDuration(file: File, mimeType: string): Promise<number> {
  return new Promise((resolve) => {
    let settled = false;
    const url = URL.createObjectURL(new Blob([file], { type: mimeType }));
    const media = document.createElement(mimeType.startsWith("video/") ? "video" : "audio");
    const finish = (value: number) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      media.removeAttribute("src");
      resolve(value);
    };
    media.preload = "metadata";
    media.onloadedmetadata = () => finish(Number.isFinite(media.duration) ? Math.round(media.duration) : 0);
    media.onerror = () => finish(0);
    window.setTimeout(() => finish(0), 15_000);
    media.src = url;
  });
}

/**
 * UploadPodcastDialog: "Add Surah Content" — Audio / Video / PDF / Text tabs,
 * surah, language, title, description, then a file (with its detected length)
 * or the text itself. Closes with `true` after a save.
 */
export function AddContentDialog({ preselected, onClose }: { preselected: SurahInfo | null; onClose: (added: boolean) => void }) {
  const [surah, setSurah] = useState<SurahInfo | null>(preselected);
  const [language, setLanguage] = useState("en");
  const [mediaType, setMediaType] = useState<MediaType>("audio");
  const [title, setTitle] = useState(preselected ? defaultTitle(preselected) : "");
  const [description, setDescription] = useState("");
  const [textContent, setTextContent] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [duration, setDuration] = useState(0);
  const [detecting, setDetecting] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pickRun = useRef(0);

  const ready = canUpload({ surah, title, uploading, mediaType, textContent, hasFile: file !== null });

  const pickFile = async (picked: File | undefined) => {
    if (!picked) return;
    if (picked.size > maxFileSizeBytes(mediaType)) {
      setError(tooLargeText(mediaType));
      return;
    }
    const run = ++pickRun.current;
    setFile(picked);
    setError(null);
    setDuration(0);
    if (mediaType !== "pdf") {
      setDetecting(true);
      const seconds = await detectDuration(picked, probeMimeType(mediaType, extensionOf(picked.name)));
      if (run !== pickRun.current) return;
      setDuration(seconds);
      setDetecting(false);
    }
  };

  const upload = async () => {
    if (!ready || !surah) return;
    setUploading(true);
    setProgress(0);
    setError(null);
    try {
      if (mediaType === "text") {
        await saveTextContent({ surah, language, title: title.trim(), description: description.trim(), textContent: textContent.trim() });
      } else if (file) {
        await uploadPodcastFile({ file, surah, language, title: title.trim(), description: description.trim(), durationSeconds: duration, mediaType, onProgress: setProgress });
      }
      onClose(true);
    } catch (e) {
      setUploading(false);
      setError(errorText("Upload failed", e));
    }
  };

  const FileIcon = file ? CheckCircle2 : mediaType === "video" ? FileVideo : mediaType === "pdf" ? FileText : FileAudio;

  return (
    <div className="fixed inset-0 z-[80] grid place-items-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Add Surah Content">
      <div className="max-h-[calc(100vh-32px)] w-full max-w-[540px] overflow-y-auto rounded-[20px] bg-white p-6 shadow-2xl">
        <div className="flex items-center gap-3.5">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#0E72ED]/10 text-[#0E72ED]">
            <Plus size={24} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-xl font-bold text-[#1E293B]">Add Surah Content</h2>
            <p className="text-[13px] text-[#64748B]">Audio, video, PDF, or text content</p>
          </div>
          <button type="button" disabled={uploading} onClick={() => onClose(false)} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-full text-[#94A3B8] hover:bg-black/5 disabled:opacity-50">
            <X size={22} />
          </button>
        </div>

        <div className="mt-6 flex gap-1 rounded-xl bg-[#F1F5F9] p-1" role="tablist">
          {MEDIA_TABS.map((tab) => {
            const Icon = TAB_ICONS[tab.type];
            const selected = mediaType === tab.type;
            return (
              <button
                key={tab.type}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => {
                  if (uploading) return;
                  pickRun.current += 1;
                  setMediaType(tab.type);
                  setFile(null);
                  setError(null);
                  setDuration(0);
                  setDetecting(false);
                }}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-[10px] py-2.5 text-[13px] transition-colors ${selected ? "bg-white font-semibold text-[#0E72ED] shadow-[0_1px_4px_rgba(0,0,0,0.06)]" : "font-medium text-[#94A3B8]"}`}
              >
                <Icon size={16} />
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="mt-5 grid gap-4">
          <label>
            <span className={LABEL}>Select Surah</span>
            <select
              value={surah?.number ?? ""}
              onChange={(e) => {
                const next = surahByNumber(Number(e.target.value));
                setSurah(next);
                if (next && title === "") setTitle(defaultTitle(next));
              }}
              className={FIELD}
            >
              {surah ? null : <option value="" disabled hidden />}
              {ALL_SURAHS.map((s) => (
                <option key={s.number} value={s.number}>
                  {surahOptionLabel(s)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className={LABEL}>Language</span>
            <select value={language} onChange={(e) => setLanguage(e.target.value)} className={FIELD}>
              {LANGUAGES.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className={LABEL}>Title</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} className={FIELD} />
          </label>
          <label>
            <span className={LABEL}>Description (optional)</span>
            <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} className={`${FIELD} resize-none`} />
          </label>

          {mediaType === "text" ? (
            <textarea
              rows={8}
              value={textContent}
              onChange={(e) => setTextContent(e.target.value)}
              placeholder="Enter text content..."
              aria-label="Enter text content..."
              className={`${FIELD} resize-none leading-normal`}
            />
          ) : (
            <div>
              <input
                ref={inputRef}
                type="file"
                className="hidden"
                accept={allowedExtensions(mediaType).map((e) => `.${e}`).join(",")}
                onChange={(e) => {
                  void pickFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => inputRef.current?.click()}
                className={`flex w-full flex-col items-center rounded-xl border-[1.5px] p-5 text-center ${file ? "border-[#10B981]/40 bg-[#10B981]/5" : "border-[#E2E8F0] bg-[#F8FAFC]"}`}
              >
                <FileIcon size={36} className={file ? "text-[#10B981]" : "text-[#94A3B8]"} />
                <span className={`mt-2 text-sm font-semibold ${file ? "text-[#10B981]" : "text-[#475569]"}`}>{file ? file.name : pickPrompt(mediaType)}</span>
                <span className="mt-1 text-xs text-[#94A3B8]">{file ? pickedSizeText(file.size) : fileHint(mediaType)}</span>
              </button>
              {file ? (
                <div className="mt-3 flex items-center gap-2.5 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5">
                  <Timer size={18} className="text-[#64748B]" />
                  {detecting ? (
                    <span className="flex items-center gap-2 text-[13px] text-[#64748B]">
                      <Loader2 size={14} className="animate-spin text-[#0E72ED]" />
                      Detecting duration...
                    </span>
                  ) : duration > 0 ? (
                    <span className="text-[13px] font-semibold text-[#1E293B]">{`Duration: ${clock(duration)}`}</span>
                  ) : (
                    <span className="text-[13px] text-[#94A3B8]">Duration could not be detected</span>
                  )}
                </div>
              ) : null}
            </div>
          )}
        </div>

        <div className="mt-4">
          {uploading && mediaType !== "text" ? (
            <div className="mb-3">
              <div className="h-1.5 overflow-hidden rounded bg-[#0E72ED]/10">
                <div className="h-full bg-[#0E72ED]" style={{ width: `${Math.round(progress * 100)}%` }} />
              </div>
              <p className="mt-2 text-center text-[13px] text-[#64748B]">{uploadingText(progress)}</p>
            </div>
          ) : null}
          {error ? (
            <div className="mb-3 flex items-center gap-2 rounded-[10px] border border-[#EF4444]/20 bg-[#EF4444]/[0.06] p-3" role="alert">
              <AlertCircle size={18} className="shrink-0 text-[#EF4444]" />
              <p className="text-[13px] text-[#EF4444]">{error}</p>
            </div>
          ) : null}
          <div className="flex justify-end gap-3">
            <button type="button" disabled={uploading} onClick={() => onClose(false)} className="rounded-lg px-5 py-3.5 text-sm font-semibold text-[#6B7280] hover:bg-black/5 disabled:opacity-50">
              Cancel
            </button>
            <button
              type="button"
              disabled={!ready}
              onClick={() => void upload()}
              className="inline-flex items-center gap-2 rounded-[10px] bg-[#0E72ED] px-6 py-3.5 text-sm font-semibold text-white disabled:bg-[#0E72ED]/40 disabled:text-white/70"
            >
              {mediaType === "text" ? <Save size={20} /> : <CloudUpload size={20} />}
              {uploadButtonLabel(uploading, mediaType)}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
