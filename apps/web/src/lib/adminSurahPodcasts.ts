/**
 * Pure rules for the admin Surah Podcasts page, a line-for-line port of the
 * Flutter admin path: `SurahPodcastScreen` (admin view), `SurahDetailScreen`
 * with role admin, `UploadPodcastDialog`, `AssignPodcastDialog`,
 * `PodcastPlayerWidget` and `SurahPodcastService`
 * (lib/features/surah_podcast/…). No Firebase here, so every rule is
 * unit-tested; the component does the reads and writes with the field maps
 * built below.
 *
 * Flutter shows these screens in hard-coded English except four strings that
 * go through app_*.arb; those come from `podcastText` (same French as
 * app_fr.arb).
 */

import { searchFieldsOfMap, appSearchMatches } from "./appSearch.ts";

type Data = Record<string, unknown>;

// ─── Surahs (constants/surah_data.dart) ────────────────────────────────────

export type SurahInfo = { number: number; nameEn: string; nameAr: string; ayahCount: number };

const SURAH_ROWS: [number, string, string, number][] = [
  [1, "Al-Fatiha", "الفاتحة", 7],
  [2, "Al-Baqarah", "البقرة", 286],
  [3, "Aal-E-Imran", "آل عمران", 200],
  [4, "An-Nisa", "النساء", 176],
  [5, "Al-Ma'idah", "المائدة", 120],
  [6, "Al-An'am", "الأنعام", 165],
  [7, "Al-A'raf", "الأعراف", 206],
  [8, "Al-Anfal", "الأنفال", 75],
  [9, "At-Tawbah", "التوبة", 129],
  [10, "Yunus", "يونس", 109],
  [11, "Hud", "هود", 123],
  [12, "Yusuf", "يوسف", 111],
  [13, "Ar-Ra'd", "الرعد", 43],
  [14, "Ibrahim", "إبراهيم", 52],
  [15, "Al-Hijr", "الحجر", 99],
  [16, "An-Nahl", "النحل", 128],
  [17, "Al-Isra", "الإسراء", 111],
  [18, "Al-Kahf", "الكهف", 110],
  [19, "Maryam", "مريم", 98],
  [20, "Taha", "طه", 135],
  [21, "Al-Anbiya", "الأنبياء", 112],
  [22, "Al-Hajj", "الحج", 78],
  [23, "Al-Mu'minun", "المؤمنون", 118],
  [24, "An-Nur", "النور", 64],
  [25, "Al-Furqan", "الفرقان", 77],
  [26, "Ash-Shu'ara", "الشعراء", 227],
  [27, "An-Naml", "النمل", 93],
  [28, "Al-Qasas", "القصص", 88],
  [29, "Al-Ankabut", "العنكبوت", 69],
  [30, "Ar-Rum", "الروم", 60],
  [31, "Luqman", "لقمان", 34],
  [32, "As-Sajdah", "السجدة", 30],
  [33, "Al-Ahzab", "الأحزاب", 73],
  [34, "Saba", "سبأ", 54],
  [35, "Fatir", "فاطر", 45],
  [36, "Ya-Sin", "يس", 83],
  [37, "As-Saffat", "الصافات", 182],
  [38, "Sad", "ص", 88],
  [39, "Az-Zumar", "الزمر", 75],
  [40, "Ghafir", "غافر", 85],
  [41, "Fussilat", "فصلت", 54],
  [42, "Ash-Shura", "الشورى", 53],
  [43, "Az-Zukhruf", "الزخرف", 89],
  [44, "Ad-Dukhan", "الدخان", 59],
  [45, "Al-Jathiyah", "الجاثية", 37],
  [46, "Al-Ahqaf", "الأحقاف", 35],
  [47, "Muhammad", "محمد", 38],
  [48, "Al-Fath", "الفتح", 29],
  [49, "Al-Hujurat", "الحجرات", 18],
  [50, "Qaf", "ق", 45],
  [51, "Adh-Dhariyat", "الذاريات", 60],
  [52, "At-Tur", "الطور", 49],
  [53, "An-Najm", "النجم", 62],
  [54, "Al-Qamar", "القمر", 55],
  [55, "Ar-Rahman", "الرحمن", 78],
  [56, "Al-Waqi'ah", "الواقعة", 96],
  [57, "Al-Hadid", "الحديد", 29],
  [58, "Al-Mujadila", "المجادلة", 22],
  [59, "Al-Hashr", "الحشر", 24],
  [60, "Al-Mumtahanah", "الممتحنة", 13],
  [61, "As-Saff", "الصف", 14],
  [62, "Al-Jumu'ah", "الجمعة", 11],
  [63, "Al-Munafiqun", "المنافقون", 11],
  [64, "At-Taghabun", "التغابن", 18],
  [65, "At-Talaq", "الطلاق", 12],
  [66, "At-Tahrim", "التحريم", 12],
  [67, "Al-Mulk", "الملك", 30],
  [68, "Al-Qalam", "القلم", 52],
  [69, "Al-Haqqah", "الحاقة", 52],
  [70, "Al-Ma'arij", "المعارج", 44],
  [71, "Nuh", "نوح", 28],
  [72, "Al-Jinn", "الجن", 28],
  [73, "Al-Muzzammil", "المزمل", 20],
  [74, "Al-Muddathir", "المدثر", 56],
  [75, "Al-Qiyamah", "القيامة", 40],
  [76, "Al-Insan", "الإنسان", 31],
  [77, "Al-Mursalat", "المرسلات", 50],
  [78, "An-Naba", "النبأ", 40],
  [79, "An-Nazi'at", "النازعات", 46],
  [80, "Abasa", "عبس", 42],
  [81, "At-Takwir", "التكوير", 29],
  [82, "Al-Infitar", "الانفطار", 19],
  [83, "Al-Mutaffifin", "المطففين", 36],
  [84, "Al-Inshiqaq", "الانشقاق", 25],
  [85, "Al-Buruj", "البروج", 22],
  [86, "At-Tariq", "الطارق", 17],
  [87, "Al-A'la", "الأعلى", 19],
  [88, "Al-Ghashiyah", "الغاشية", 26],
  [89, "Al-Fajr", "الفجر", 30],
  [90, "Al-Balad", "البلد", 20],
  [91, "Ash-Shams", "الشمس", 15],
  [92, "Al-Layl", "الليل", 21],
  [93, "Ad-Duha", "الضحى", 11],
  [94, "Ash-Sharh", "الشرح", 8],
  [95, "At-Tin", "التين", 8],
  [96, "Al-Alaq", "العلق", 19],
  [97, "Al-Qadr", "القدر", 5],
  [98, "Al-Bayyinah", "البينة", 8],
  [99, "Az-Zalzalah", "الزلزلة", 8],
  [100, "Al-Adiyat", "العاديات", 11],
  [101, "Al-Qari'ah", "القارعة", 11],
  [102, "At-Takathur", "التكاثر", 8],
  [103, "Al-Asr", "العصر", 3],
  [104, "Al-Humazah", "الهمزة", 9],
  [105, "Al-Fil", "الفيل", 5],
  [106, "Quraysh", "قريش", 4],
  [107, "Al-Ma'un", "الماعون", 7],
  [108, "Al-Kawthar", "الكوثر", 3],
  [109, "Al-Kafirun", "الكافرون", 6],
  [110, "An-Nasr", "النصر", 3],
  [111, "Al-Masad", "المسد", 5],
  [112, "Al-Ikhlas", "الإخلاص", 4],
  [113, "Al-Falaq", "الفلق", 5],
  [114, "An-Nas", "الناس", 6],
];

export const ALL_SURAHS: SurahInfo[] = SURAH_ROWS.map(([number, nameEn, nameAr, ayahCount]) => ({ number, nameEn, nameAr, ayahCount }));

/** `getSurahByNumber`: null outside 1…114. */
export function surahByNumber(n: number): SurahInfo | null {
  if (!Number.isInteger(n) || n < 1 || n > 114) return null;
  return ALL_SURAHS[n - 1];
}

/** The surah picker's item text: "1. Al-Fatiha (الفاتحة)". */
export const surahOptionLabel = (s: SurahInfo) => `${s.number}. ${s.nameEn} (${s.nameAr})`;

// ─── Item (SurahPodcastItem.fromFirestore) ─────────────────────────────────

export type MediaType = "audio" | "video" | "pdf" | "text";

export type PodcastItem = {
  podcastId: string;
  surahNumber: number;
  surahNameEn: string;
  surahNameAr: string;
  language: string;
  title: string;
  description: string;
  storagePath: string;
  downloadUrl: string;
  fileSizeBytes: number;
  durationSeconds: number;
  uploadedBy: string;
  uploadedByName: string;
  status: string;
  mediaType: string;
  textContent: string;
  createdAt: Date | null;
  updatedAt: Date | null;
};

/** Dart `value?.toString() ?? fallback`. */
const text = (value: unknown, fallback: string) => (value === null || value === undefined ? fallback : String(value));

/** Dart `(value as num?)?.toInt() ?? 0` (toInt truncates). */
const int = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : 0);

/** A Firestore Timestamp (or anything with toDate) → Date; anything else → null. */
function timestamp(value: unknown): Date | null {
  if (value && typeof value === "object" && typeof (value as { toDate?: unknown }).toDate === "function") {
    const d = (value as { toDate: () => Date }).toDate();
    return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
  }
  return null;
}

export function parsePodcast(id: string, data: Data): PodcastItem {
  return {
    podcastId: id,
    surahNumber: int(data.surahNumber),
    surahNameEn: text(data.surahNameEn, ""),
    surahNameAr: text(data.surahNameAr, ""),
    language: text(data.language, "en"),
    title: text(data.title, ""),
    description: text(data.description, ""),
    storagePath: text(data.storagePath, ""),
    downloadUrl: text(data.downloadUrl, ""),
    fileSizeBytes: int(data.fileSizeBytes),
    durationSeconds: int(data.durationSeconds),
    uploadedBy: text(data.uploadedBy, ""),
    uploadedByName: text(data.uploadedByName, ""),
    status: text(data.status, "active"),
    mediaType: text(data.mediaType, "audio"),
    textContent: text(data.textContent, ""),
    createdAt: timestamp(data.createdAt),
    updatedAt: timestamp(data.updatedAt),
  };
}

export const isAudio = (i: Pick<PodcastItem, "mediaType">) => i.mediaType === "audio";
export const isVideo = (i: Pick<PodcastItem, "mediaType">) => i.mediaType === "video";
export const isPdf = (i: Pick<PodcastItem, "mediaType">) => i.mediaType === "pdf";
export const isText = (i: Pick<PodcastItem, "mediaType">) => i.mediaType === "text";

/** `listPodcasts` reads at most this many documents, ordered by surahNumber. */
export const LIST_LIMIT = 100;

/** The fallback query (no orderBy) sorts the items by surah number. */
export const sortBySurah = (items: PodcastItem[]) => [...items].sort((a, b) => a.surahNumber - b.surahNumber);

/**
 * The admin list: only `status == 'active'` items, unless none is active while
 * some exist — then everything is shown.
 */
export function adminVisibleItems(items: PodcastItem[]): PodcastItem[] {
  const active = items.filter((i) => i.status === "active");
  if (active.length === 0 && items.length > 0) return items;
  return active;
}

/** `_groupedBySurah`: items per surah number, in list order. */
export function groupBySurah(items: PodcastItem[]): Map<number, PodcastItem[]> {
  const map = new Map<number, PodcastItem[]>();
  for (const item of items) map.set(item.surahNumber, [...(map.get(item.surahNumber) ?? []), item]);
  return map;
}

/**
 * `_filteredSurahNumbers`: surah numbers ascending; a non-empty query (not
 * trimmed) keeps surahs whose English name (case-insensitive), Arabic name or
 * number contains it. Unknown surah numbers never match a search.
 */
export function filteredSurahNumbers(grouped: Map<number, PodcastItem[]>, query: string): number[] {
  let numbers = [...grouped.keys()].sort((a, b) => a - b);
  if (query.length > 0) {
    const q = query.toLowerCase();
    numbers = numbers.filter((n) => {
      const surah = surahByNumber(n);
      if (!surah) return false;
      return surah.nameEn.toLowerCase().includes(q) || surah.nameAr.includes(q) || String(n).includes(q);
    });
  }
  return numbers;
}

/** The library header: "{items} items across {surahs} surahs" (never singular in Flutter). */
export const librarySubtitle = (itemCount: number, surahCount: number) => `${itemCount} items across ${surahCount} surahs`;

export type TypeCounts = { audio: number; video: number; pdf: number; text: number };

export function typeCounts(items: PodcastItem[]): TypeCounts {
  return {
    audio: items.filter(isAudio).length,
    video: items.filter(isVideo).length,
    pdf: items.filter(isPdf).length,
    text: items.filter(isText).length,
  };
}

/** Detail sections, in Flutter's order: Audio, Video, PDF, Text (other media types are not listed). */
export function detailSections(items: PodcastItem[]) {
  return [
    { key: "audio" as const, title: "Audio", items: items.filter(isAudio) },
    { key: "video" as const, title: "Video", items: items.filter(isVideo) },
    { key: "pdf" as const, title: "PDF", items: items.filter(isPdf) },
    { key: "text" as const, title: "Text", items: items.filter(isText) },
  ].filter((s) => s.items.length > 0);
}

/** `formattedDuration`: mm:ss (minutes are not wrapped into hours). */
export function formattedDuration(seconds: number) {
  const m = Math.trunc(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** `formattedFileSize`: B, KB or MB with one decimal. */
export function formattedFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** `_languageBadge`: EN / FR / AR, anything else upper-cased. */
export const languageLabel = (lang: string) => lang.toUpperCase();

/** The delete dialog's noun: "Delete video" / "Delete PDF" / "Delete text" / "Delete audio". */
export function deleteTypeLabel(i: Pick<PodcastItem, "mediaType">) {
  if (isVideo(i)) return "video";
  if (isPdf(i)) return "PDF";
  if (isText(i)) return "text";
  return "audio";
}

const PODCAST_FOLDER = "surah_podcasts/";

/**
 * `podcastStoragePathToDelete`: the Storage object a podcast document owns,
 * or null when it has none (text items) or names something outside the
 * podcast folder (storage.rules only lets admins delete directly under
 * `surah_podcasts/`).
 */
export function podcastStoragePathToDelete(data: Data | undefined): string | null {
  const path = typeof data?.storagePath === "string" ? data.storagePath.trim() : "";
  if (!path.startsWith(PODCAST_FOLDER)) return null;
  const name = path.slice(PODCAST_FOLDER.length);
  return name && !name.includes("/") ? path : null;
}

/**
 * `deletePodcast` order: the item and its assignments first (if that fails,
 * nothing is lost and the error reaches the page), then the stored file, best
 * effort — a file already gone or a refused delete never blocks the item.
 */
export async function deletePodcastInOrder(p: {
  storagePath: string | null;
  deleteDocs: () => Promise<void>;
  deleteFile: (path: string) => Promise<void>;
}): Promise<{ fileDeleted: boolean }> {
  await p.deleteDocs();
  if (!p.storagePath) return { fileDeleted: false };
  try {
    await p.deleteFile(p.storagePath);
    return { fileDeleted: true };
  } catch {
    return { fileDeleted: false };
  }
}

/** The detail header: "2. Al-Baqarah" over "البقرة · 286 Ayahs". */
export const detailTitle = (s: SurahInfo) => `${s.number}. ${s.nameEn}`;
export const detailSubtitle = (s: SurahInfo) => `${s.nameAr} · ${s.ayahCount} Ayahs`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** `DateFormat.yMMMd()` with no locale set (en_US): "Dec 7, 2026", browser local time. */
export const yMMMd = (d: Date) => `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;

/** The four strings Flutter localizes on this path (app_en.arb / app_fr.arb). */
export function podcastText(fr: boolean) {
  return fr
    ? { noContent: "Aucun contenu pour le moment", openPdf: "Ouvrir le PDF", openPdfFailed: "Impossible d'ouvrir le PDF", tryAgain: "Réessayer" }
    : { noContent: "No content yet", openPdf: "Open PDF", openPdfFailed: "Could not open PDF", tryAgain: "Try Again" };
}

// ─── Audio player (PodcastPlayerWidget) ────────────────────────────────────

export const SPEEDS = [0.75, 1.0, 1.25, 1.5, 2.0];

/** Next speed in the cycle 0.75 → 1.0 → 1.25 → 1.5 → 2.0 → 0.75. */
export function nextSpeed(current: number) {
  const index = SPEEDS.indexOf(current);
  return SPEEDS[(index + 1) % SPEEDS.length];
}

/** Dart `'${double}x'`: whole numbers keep ".0" ("1.0x", "2.0x"). */
export const speedLabel = (speed: number) => `${Number.isInteger(speed) ? speed.toFixed(1) : String(speed)}x`;

/** `_formatDuration`: mm:ss, or hh:mm:ss from an hour. */
export function clock(seconds: number) {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const h = Math.floor(total / 3600);
  const m = Math.floor(total / 60) % 60;
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** M4A / WAV links get the amber "may not play on web" notice until played. */
export function isWebFormatIssue(url: string) {
  const lower = url.toLowerCase();
  return lower.includes(".m4a") || lower.includes(".wav");
}

export const AUDIO_FORMAT_NOTICE = "M4A/WAV may not play on web. Use the mobile app or upload MP3.";
export const AUDIO_FORMAT_ERROR = "This audio format is not supported on web. Try MP3 format or use the mobile app.";
export const AUDIO_PLAY_ERROR = "Failed to play audio";

/** A browser media error code 3/4 (decode / unsupported source) is Flutter's "Format error". */
export const audioErrorText = (mediaErrorCode: number | null | undefined) =>
  mediaErrorCode === 3 || mediaErrorCode === 4 ? AUDIO_FORMAT_ERROR : AUDIO_PLAY_ERROR;

// ─── Add content (UploadPodcastDialog + SurahPodcastService) ───────────────

export const MEDIA_TABS: { type: MediaType; label: string }[] = [
  { type: "audio", label: "Audio" },
  { type: "video", label: "Video" },
  { type: "pdf", label: "PDF" },
  { type: "text", label: "Text" },
];

export const LANGUAGES = [
  { value: "en", label: "English" },
  { value: "fr", label: "French" },
  { value: "ar", label: "Arabic" },
];

export function allowedExtensions(mediaType: MediaType): string[] {
  if (mediaType === "video") return ["mp4", "webm", "mov"];
  if (mediaType === "pdf") return ["pdf"];
  return ["mp3", "m4a", "wav"];
}

export function maxFileSizeBytes(mediaType: MediaType) {
  if (mediaType === "video") return 500 * 1024 * 1024;
  if (mediaType === "pdf") return 50 * 1024 * 1024;
  return 100 * 1024 * 1024;
}

export function maxFileSizeLabel(mediaType: MediaType) {
  if (mediaType === "video") return "500 MB";
  if (mediaType === "pdf") return "50 MB";
  return "100 MB";
}

export const tooLargeText = (mediaType: MediaType) => `File is too large. Maximum size is ${maxFileSizeLabel(mediaType)}.`;

/** The drop zone's second line before a file is picked: "MP3, M4A, WAV · Max 100 MB". */
export const fileHint = (mediaType: MediaType) =>
  `${allowedExtensions(mediaType).map((e) => e.toUpperCase()).join(", ")} · Max ${maxFileSizeLabel(mediaType)}`;

/** After a pick: the size in MB, one decimal. */
export const pickedSizeText = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

export const pickPrompt = (mediaType: MediaType) => `Tap to select ${mediaType} file`;

/** The title filled in when a surah is chosen (only while the title is empty, or when the dialog opens on a surah). */
export const defaultTitle = (s: SurahInfo) => `Introduction to Surah ${s.nameEn}`;

export function canUpload(p: { surah: SurahInfo | null; title: string; uploading: boolean; mediaType: MediaType; textContent: string; hasFile: boolean }) {
  if (!p.surah || !p.title.trim()) return false;
  if (p.uploading) return false;
  if (p.mediaType === "text") return p.textContent.trim().length > 0;
  return p.hasFile;
}

export function uploadButtonLabel(uploading: boolean, mediaType: MediaType) {
  if (uploading) return "Saving...";
  return mediaType === "text" ? "Save" : "Upload";
}

/** "Uploading... 42%" (Dart toStringAsFixed(0) rounds half away from zero). */
export const uploadingText = (progress: number) => `Uploading... ${(progress * 100).toFixed(0)}%`;

/** Dart `fileName.split('.').last.toLowerCase()`: the whole name when it has no dot. */
export const extensionOf = (fileName: string) => (fileName.split(".").pop() ?? "").toLowerCase();

/** `uploadPodcast`'s object path: surah_podcasts/{podcastId}_surah{n}.{ext}. */
export const storagePathFor = (podcastId: string, surahNumber: number, fileName: string) =>
  `surah_podcasts/${podcastId}_surah${surahNumber}.${extensionOf(fileName)}`;

/** `_mimeTypeForExtension`. */
export function mimeTypeForExtension(ext: string) {
  switch (ext) {
    case "mp3":
      return "audio/mpeg";
    case "m4a":
      return "audio/mp4";
    case "wav":
      return "audio/wav";
    case "mp4":
      return "video/mp4";
    case "webm":
      return "video/webm";
    case "mov":
      return "video/quicktime";
    case "pdf":
      return "application/pdf";
    default:
      return "application/octet-stream";
  }
}

/** The type the duration probe is given: video/{ext} or audio/{ext} (PDFs are not probed). */
export const probeMimeType = (mediaType: MediaType, ext: string) => (mediaType === "video" ? `video/${ext}` : `audio/${ext}`);

/** Dart string interpolation of a value read with `??` (only null falls through). */
const interp = (value: unknown) => (value === null || value === undefined ? "null" : String(value));
const pick = (data: Data, a: string, b: string) => (data[a] ?? data[b] ?? "");

/** `_extractDisplayName`: first + last, else `name`, else "Admin" (no user document → "Admin"). */
export function uploaderName(userData: Data | null) {
  if (!userData) return "Admin";
  const full = `${interp(pick(userData, "first_name", "firstName"))} ${interp(pick(userData, "last_name", "lastName"))}`.trim();
  if (full) return full;
  return userData.name === null || userData.name === undefined ? "Admin" : String(userData.name);
}

/** The share dialog's teacherName: first + last, else "Teacher". */
export function sharerName(userData: Data | null) {
  const data = userData ?? {};
  const full = `${interp(pick(data, "first_name", "firstName"))} ${interp(pick(data, "last_name", "lastName"))}`.trim();
  return full || "Teacher";
}

export type UploadMeta = {
  surah: SurahInfo;
  language: string;
  title: string;
  description: string;
  uploadedBy: string;
  uploadedByName: string;
};

/** The surah_podcasts document `uploadPodcast` writes (audio / video / PDF). */
export function fileDocFields<T>(
  meta: UploadMeta & { storagePath: string; downloadUrl: string; fileSizeBytes: number; durationSeconds: number; mediaType: MediaType },
  serverTime: T,
) {
  return {
    surahNumber: meta.surah.number,
    surahNameEn: meta.surah.nameEn,
    surahNameAr: meta.surah.nameAr,
    language: meta.language,
    title: meta.title,
    description: meta.description,
    storagePath: meta.storagePath,
    downloadUrl: meta.downloadUrl,
    fileSizeBytes: meta.fileSizeBytes,
    durationSeconds: meta.durationSeconds,
    mediaType: meta.mediaType,
    uploadedBy: meta.uploadedBy,
    uploadedByName: meta.uploadedByName,
    status: "active",
    createdAt: serverTime,
    updatedAt: serverTime,
  };
}

/** The surah_podcasts document `saveTextContent` writes. */
export function textDocFields<T>(meta: UploadMeta & { textContent: string }, serverTime: T) {
  return {
    surahNumber: meta.surah.number,
    surahNameEn: meta.surah.nameEn,
    surahNameAr: meta.surah.nameAr,
    language: meta.language,
    title: meta.title,
    description: meta.description,
    textContent: meta.textContent,
    storagePath: "",
    downloadUrl: "",
    fileSizeBytes: 0,
    durationSeconds: 0,
    mediaType: "text",
    uploadedBy: meta.uploadedBy,
    uploadedByName: meta.uploadedByName,
    status: "active",
    createdAt: serverTime,
    updatedAt: serverTime,
  };
}

// ─── Share with Students (AssignPodcastDialog + assignPodcast) ─────────────

export type ShareStudent = { id: string; name: string; email: string; phone: string; studentCode: string; kioskCode: string };

const list = (value: unknown): string[] => (Array.isArray(value) ? value.map((v) => String(v)) : []);

/**
 * `getStudentsForTeacher`: every student of the signed-in user's scheduled or
 * active classes, first-seen name from the class's `student_names` (else
 * "Student"), contact fields from the user document, sorted by name.
 */
export function studentsFromShifts(shifts: Data[], userDocs: Record<string, Data | undefined>): ShareStudent[] {
  const names = new Map<string, string>();
  for (const shift of shifts) {
    const ids = list(shift.student_ids);
    const shiftNames = list(shift.student_names);
    ids.forEach((id, i) => {
      if (!names.has(id)) names.set(id, i < shiftNames.length ? shiftNames[i] : "Student");
    });
  }
  const out = [...names.entries()].map(([id, name]) => {
    const data = userDocs[id] ?? {};
    return {
      id,
      name,
      email: text(data.email ?? data["e-mail"], ""),
      phone: text(data.phone_number ?? data.phoneNumber ?? data.mobile_phone ?? data.mobilePhone ?? data.phone, ""),
      studentCode: text(data.student_code ?? data.studentCode, ""),
      kioskCode: text(data.kiosk_code ?? data.kioskCode, ""),
    };
  });
  return out.sort((a, b) => (a.name === b.name ? 0 : a.name < b.name ? -1 : 1));
}

/** `_filteredStudents`: AppSearch.matchesMap over the student map. */
export function filterStudents(students: ShareStudent[], query: string) {
  if (!query) return students;
  return students.filter((s) => appSearchMatches(query, searchFieldsOfMap(s as unknown as Data)));
}

export const selectedCountText = (selected: number, total: number) => `${selected} of ${total} selected`;

/** Select All adds every listed student; when the count equals the list length it clears instead. */
export function toggleSelectAll(selected: Set<string>, students: ShareStudent[]): Set<string> {
  if (selected.size === students.length) return new Set();
  const next = new Set(selected);
  for (const s of students) next.add(s.id);
  return next;
}

export const selectAllLabel = (selected: number, total: number) => (selected === total ? "Deselect All" : "Select All");
export const shareButtonLabel = (saving: boolean, selected: number) => (saving ? "Saving..." : `Share (${selected})`);

/** An existing podcast_assignments row for (podcast, teacher) is updated with these fields. */
export function assignmentUpdateFields<T>(studentIds: string[], serverTime: T) {
  return { studentIds, classId: null, active: true, assignedAt: serverTime };
}

/** Otherwise a new row is added with these fields. */
export function assignmentCreateFields<T>(
  p: { podcast: Pick<PodcastItem, "podcastId" | "surahNumber" | "surahNameEn" | "title">; teacherId: string; teacherName: string; studentIds: string[] },
  serverTime: T,
) {
  return {
    podcastId: p.podcast.podcastId,
    surahNumber: p.podcast.surahNumber,
    surahNameEn: p.podcast.surahNameEn,
    podcastTitle: p.podcast.title,
    teacherId: p.teacherId,
    teacherName: p.teacherName,
    studentIds: p.studentIds,
    classId: null,
    active: true,
    assignedAt: serverTime,
  };
}

/** `getAssignedStudentIds`: the first active row's studentIds. */
export const assignedStudentIds = (rows: Data[]) => (rows.length ? list(rows[0].studentIds) : []);

/** Dart error interpolation, `'$prefix: $e'` — an Error shows its message. */
export function errorText(prefix: string, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return `${prefix}: ${message}`;
}
