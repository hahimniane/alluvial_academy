import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALL_SURAHS,
  adminVisibleItems,
  allowedExtensions,
  assignedStudentIds,
  assignmentCreateFields,
  assignmentUpdateFields,
  audioErrorText,
  canUpload,
  clock,
  defaultTitle,
  deletePodcastInOrder,
  deleteTypeLabel,
  detailSections,
  detailSubtitle,
  detailTitle,
  errorText,
  extensionOf,
  fileDocFields,
  fileHint,
  filterStudents,
  filteredSurahNumbers,
  formattedDuration,
  formattedFileSize,
  groupBySurah,
  isWebFormatIssue,
  languageLabel,
  librarySubtitle,
  maxFileSizeBytes,
  mimeTypeForExtension,
  nextSpeed,
  parsePodcast,
  pickPrompt,
  pickedSizeText,
  podcastText,
  probeMimeType,
  selectAllLabel,
  selectedCountText,
  shareButtonLabel,
  sharerName,
  sortBySurah,
  speedLabel,
  storagePathFor,
  studentsFromShifts,
  surahByNumber,
  surahOptionLabel,
  textDocFields,
  toggleSelectAll,
  tooLargeText,
  typeCounts,
  uploadButtonLabel,
  uploaderName,
  uploadingText,
  yMMMd,
  type PodcastItem,
  podcastStoragePathToDelete,
} from "../adminSurahPodcasts.ts";

const ts = (iso: string) => ({ toDate: () => new Date(iso) });
const item = (id: string, over: Record<string, unknown> = {}): PodcastItem => parsePodcast(id, { surahNumber: 1, title: id, ...over });

test("surah table mirrors surah_data.dart", () => {
  assert.equal(ALL_SURAHS.length, 114);
  assert.deepEqual(surahByNumber(1), { number: 1, nameEn: "Al-Fatiha", nameAr: "الفاتحة", ayahCount: 7 });
  assert.equal(surahByNumber(5)?.nameEn, "Al-Ma'idah");
  assert.equal(surahByNumber(114)?.nameEn, "An-Nas");
  assert.equal(surahByNumber(0), null);
  assert.equal(surahByNumber(115), null);
  assert.equal(surahOptionLabel(surahByNumber(112)!), "112. Al-Ikhlas (الإخلاص)");
  assert.equal(detailTitle(surahByNumber(2)!), "2. Al-Baqarah");
  assert.equal(detailSubtitle(surahByNumber(2)!), "البقرة · 286 Ayahs");
});

test("parsePodcast applies Flutter's defaults", () => {
  const p = parsePodcast("p1", {});
  assert.equal(p.surahNumber, 0);
  assert.equal(p.language, "en");
  assert.equal(p.status, "active");
  assert.equal(p.mediaType, "audio");
  assert.equal(p.title, "");
  assert.equal(p.createdAt, null);
  const q = parsePodcast("p2", { surahNumber: 3.9, fileSizeBytes: 2048, status: "archived", mediaType: "pdf", createdAt: ts("2026-12-01T10:00:00Z"), title: 7 });
  assert.equal(q.surahNumber, 3);
  assert.equal(q.status, "archived");
  assert.equal(q.title, "7");
  assert.equal(q.createdAt?.toISOString(), "2026-12-01T10:00:00.000Z");
  assert.equal(parsePodcast("p3", { createdAt: "2026-01-01" }).createdAt, null);
});

test("admin list shows active items, or everything when none is active", () => {
  const a = item("a", { status: "active" });
  const b = item("b", { status: "archived" });
  assert.deepEqual(adminVisibleItems([a, b]).map((i) => i.podcastId), ["a"]);
  assert.deepEqual(adminVisibleItems([b]).map((i) => i.podcastId), ["b"]);
  assert.deepEqual(adminVisibleItems([]), []);
});

test("grouping, search and subtitle", () => {
  const items = [item("x", { surahNumber: 112 }), item("y", { surahNumber: 2 }), item("z", { surahNumber: 112, mediaType: "video" }), item("w", { surahNumber: 0 })];
  const grouped = groupBySurah(items);
  assert.equal(grouped.size, 3);
  assert.deepEqual(filteredSurahNumbers(grouped, ""), [0, 2, 112]);
  assert.deepEqual(filteredSurahNumbers(grouped, "IKHL"), [112]);
  assert.deepEqual(filteredSurahNumbers(grouped, "البقرة"), [2]);
  assert.deepEqual(filteredSurahNumbers(grouped, "11"), [112]);
  assert.deepEqual(filteredSurahNumbers(grouped, "2"), [2, 112]);
  // Not trimmed, as in Flutter.
  assert.deepEqual(filteredSurahNumbers(grouped, " "), []);
  assert.equal(librarySubtitle(1, 1), "1 items across 1 surahs");
  assert.deepEqual(typeCounts(grouped.get(112)!), { audio: 1, video: 1, pdf: 0, text: 0 });
  assert.deepEqual(sortBySurah([item("b", { surahNumber: 9 }), item("a", { surahNumber: 1 })]).map((i) => i.podcastId), ["a", "b"]);
});

test("detail sections are Audio, Video, PDF, Text, empty ones hidden", () => {
  const sections = detailSections([item("t", { mediaType: "text" }), item("a"), item("o", { mediaType: "image" })]);
  assert.deepEqual(sections.map((s) => `${s.title} (${s.items.length})`), ["Audio (1)", "Text (1)"]);
});

test("labels and formats", () => {
  assert.equal(formattedDuration(0), "00:00");
  assert.equal(formattedDuration(3725), "62:05");
  assert.equal(formattedFileSize(500), "500 B");
  assert.equal(formattedFileSize(1536), "1.5 KB");
  assert.equal(formattedFileSize(5 * 1024 * 1024 + 100000), "5.1 MB");
  assert.equal(languageLabel("fr"), "FR");
  assert.equal(languageLabel("wo"), "WO");
  assert.equal(deleteTypeLabel({ mediaType: "video" }), "video");
  assert.equal(deleteTypeLabel({ mediaType: "pdf" }), "PDF");
  assert.equal(deleteTypeLabel({ mediaType: "text" }), "text");
  assert.equal(deleteTypeLabel({ mediaType: "audio" }), "audio");
  assert.equal(yMMMd(new Date(2026, 11, 7)), "Dec 7, 2026");
  assert.equal(podcastText(true).noContent, "Aucun contenu pour le moment");
  assert.equal(podcastText(false).openPdfFailed, "Could not open PDF");
});

test("audio player rules", () => {
  assert.deepEqual([0.75, 1, 1.25, 1.5, 2].map(nextSpeed), [1, 1.25, 1.5, 2, 0.75]);
  assert.deepEqual([0.75, 1, 1.25, 1.5, 2].map(speedLabel), ["0.75x", "1.0x", "1.25x", "1.5x", "2.0x"]);
  assert.equal(clock(65), "01:05");
  assert.equal(clock(3725), "01:02:05");
  assert.equal(clock(Number.NaN), "00:00");
  assert.equal(isWebFormatIssue("https://x/a.M4A?t=1"), true);
  assert.equal(isWebFormatIssue("https://x/a.mp3"), false);
  assert.match(audioErrorText(4), /not supported on web/);
  assert.equal(audioErrorText(2), "Failed to play audio");
});

test("upload dialog rules", () => {
  assert.deepEqual(allowedExtensions("audio"), ["mp3", "m4a", "wav"]);
  assert.deepEqual(allowedExtensions("video"), ["mp4", "webm", "mov"]);
  assert.deepEqual(allowedExtensions("pdf"), ["pdf"]);
  assert.equal(maxFileSizeBytes("video"), 500 * 1024 * 1024);
  assert.equal(tooLargeText("pdf"), "File is too large. Maximum size is 50 MB.");
  assert.equal(fileHint("audio"), "MP3, M4A, WAV · Max 100 MB");
  assert.equal(pickPrompt("video"), "Tap to select video file");
  assert.equal(pickedSizeText(1572864), "1.5 MB");
  assert.equal(defaultTitle(surahByNumber(1)!), "Introduction to Surah Al-Fatiha");
  const s = surahByNumber(1)!;
  assert.equal(canUpload({ surah: null, title: "t", uploading: false, mediaType: "audio", textContent: "", hasFile: true }), false);
  assert.equal(canUpload({ surah: s, title: "  ", uploading: false, mediaType: "audio", textContent: "", hasFile: true }), false);
  assert.equal(canUpload({ surah: s, title: "t", uploading: true, mediaType: "audio", textContent: "", hasFile: true }), false);
  assert.equal(canUpload({ surah: s, title: "t", uploading: false, mediaType: "audio", textContent: "", hasFile: false }), false);
  assert.equal(canUpload({ surah: s, title: "t", uploading: false, mediaType: "audio", textContent: "", hasFile: true }), true);
  assert.equal(canUpload({ surah: s, title: "t", uploading: false, mediaType: "text", textContent: " ", hasFile: false }), false);
  assert.equal(canUpload({ surah: s, title: "t", uploading: false, mediaType: "text", textContent: "x", hasFile: false }), true);
  assert.equal(uploadButtonLabel(false, "text"), "Save");
  assert.equal(uploadButtonLabel(false, "pdf"), "Upload");
  assert.equal(uploadButtonLabel(true, "pdf"), "Saving...");
  assert.equal(uploadingText(0.425), "Uploading... 43%");
  assert.equal(extensionOf("Talk.Final.MP3"), "mp3");
  assert.equal(extensionOf("noext"), "noext");
  assert.equal(storagePathFor("uuid-1", 36, "yasin.M4A"), "surah_podcasts/uuid-1_surah36.m4a");
  assert.equal(mimeTypeForExtension("mov"), "video/quicktime");
  assert.equal(mimeTypeForExtension("ogg"), "application/octet-stream");
  assert.equal(probeMimeType("video", "mp4"), "video/mp4");
  assert.equal(probeMimeType("audio", "wav"), "audio/wav");
});

test("uploader and sharer names", () => {
  assert.equal(uploaderName(null), "Admin");
  assert.equal(uploaderName({ first_name: "Ada", last_name: "Lane" }), "Ada Lane");
  assert.equal(uploaderName({ firstName: "Bo" }), "Bo");
  assert.equal(uploaderName({ name: "Cy Moss" }), "Cy Moss");
  assert.equal(uploaderName({}), "Admin");
  assert.equal(sharerName(null), "Teacher");
  assert.equal(sharerName({ first_name: "Ada", last_name: "Lane" }), "Ada Lane");
  assert.equal(sharerName({ name: "Cy" }), "Teacher");
});

test("document fields match SurahPodcastService field for field", () => {
  const surah = surahByNumber(36)!;
  const meta = { surah, language: "fr", title: "T", description: "D", uploadedBy: "u1", uploadedByName: "Ada Lane" };
  assert.deepEqual(fileDocFields({ ...meta, storagePath: "surah_podcasts/x_surah36.mp3", downloadUrl: "https://u", fileSizeBytes: 10, durationSeconds: 61, mediaType: "audio" }, "TS"), {
    surahNumber: 36,
    surahNameEn: "Ya-Sin",
    surahNameAr: surah.nameAr,
    language: "fr",
    title: "T",
    description: "D",
    storagePath: "surah_podcasts/x_surah36.mp3",
    downloadUrl: "https://u",
    fileSizeBytes: 10,
    durationSeconds: 61,
    mediaType: "audio",
    uploadedBy: "u1",
    uploadedByName: "Ada Lane",
    status: "active",
    createdAt: "TS",
    updatedAt: "TS",
  });
  assert.deepEqual(textDocFields({ ...meta, textContent: "Body" }, "TS"), {
    surahNumber: 36,
    surahNameEn: "Ya-Sin",
    surahNameAr: surah.nameAr,
    language: "fr",
    title: "T",
    description: "D",
    textContent: "Body",
    storagePath: "",
    downloadUrl: "",
    fileSizeBytes: 0,
    durationSeconds: 0,
    mediaType: "text",
    uploadedBy: "u1",
    uploadedByName: "Ada Lane",
    status: "active",
    createdAt: "TS",
    updatedAt: "TS",
  });
});

test("share dialog rules and assignment fields", () => {
  const students = studentsFromShifts(
    [
      { student_ids: ["s2", "s1"], student_names: ["Zed Roe"] },
      { student_ids: ["s1", "s3"], student_names: ["Ada Lane", "Bo Kim"] },
    ],
    { s1: { email: "ada@example.com", student_code: "C1" }, s3: { "e-mail": "bo@example.com", phone_number: "+1 555 010 0000", kioskCode: "K3" } },
  );
  assert.deepEqual(students.map((s) => [s.id, s.name]), [
    ["s3", "Bo Kim"],
    ["s1", "Student"],
    ["s2", "Zed Roe"],
  ]);
  assert.equal(students[0].email, "bo@example.com");
  assert.equal(students[1].studentCode, "C1");
  assert.deepEqual(filterStudents(students, "zed").map((s) => s.id), ["s2"]);
  assert.deepEqual(filterStudents(students, "ada@").map((s) => s.id), ["s1"]);
  assert.deepEqual(filterStudents(students, "k3").map((s) => s.id), ["s3"]);
  assert.deepEqual(filterStudents(students, "5550100000").map((s) => s.id), ["s3"]);
  assert.equal(selectedCountText(2, 3), "2 of 3 selected");
  assert.equal(selectAllLabel(3, 3), "Deselect All");
  assert.equal(selectAllLabel(1, 3), "Select All");
  assert.deepEqual([...toggleSelectAll(new Set(["s1"]), students)].sort(), ["s1", "s2", "s3"]);
  assert.deepEqual([...toggleSelectAll(new Set(["s1", "s2", "s3"]), students)], []);
  // An already-shared id outside the list still counts, as in Flutter.
  assert.deepEqual([...toggleSelectAll(new Set(["s1", "old", "s2"]), students)], []);
  assert.equal(shareButtonLabel(false, 2), "Share (2)");
  assert.equal(shareButtonLabel(true, 2), "Saving...");
  assert.deepEqual(assignedStudentIds([{ studentIds: ["a", "b"] }, { studentIds: ["c"] }]), ["a", "b"]);
  assert.deepEqual(assignedStudentIds([]), []);
  assert.deepEqual(assignmentUpdateFields(["a"], "TS"), { studentIds: ["a"], classId: null, active: true, assignedAt: "TS" });
  assert.deepEqual(assignmentCreateFields({ podcast: item("p9", { surahNumber: 1, surahNameEn: "Al-Fatiha", title: "Intro" }), teacherId: "u1", teacherName: "Teacher", studentIds: ["a"] }, "TS"), {
    podcastId: "p9",
    surahNumber: 1,
    surahNameEn: "Al-Fatiha",
    podcastTitle: "Intro",
    teacherId: "u1",
    teacherName: "Teacher",
    studentIds: ["a"],
    classId: null,
    active: true,
    assignedAt: "TS",
  });
  assert.equal(errorText("Upload failed", new Error("boom")), "Upload failed: boom");
});

test("delete: the file an item owns, only directly under surah_podcasts/", () => {
  assert.equal(podcastStoragePathToDelete({ storagePath: "surah_podcasts/abc_surah2.mp4" }), "surah_podcasts/abc_surah2.mp4");
  assert.equal(podcastStoragePathToDelete({ storagePath: "" }), null);
  assert.equal(podcastStoragePathToDelete({}), null);
  assert.equal(podcastStoragePathToDelete(undefined), null);
  for (const path of ["profile_pictures/x.png", "surah_podcasts/", "surah_podcasts/nested/x.mp3", "other/surah_podcasts/x.mp3"]) {
    assert.equal(podcastStoragePathToDelete({ storagePath: path }), null, path);
  }
});

test("delete: documents first, then the file", async () => {
  const calls: string[] = [];
  const result = await deletePodcastInOrder({
    storagePath: "surah_podcasts/a.mp3",
    deleteDocs: async () => void calls.push("docs"),
    deleteFile: async (path) => void calls.push(`file:${path}`),
  });
  assert.deepEqual(calls, ["docs", "file:surah_podcasts/a.mp3"]);
  assert.deepEqual(result, { fileDeleted: true });
});

test("delete: a missing or refused file never blocks deleting the item", async () => {
  const calls: string[] = [];
  const result = await deletePodcastInOrder({
    storagePath: "surah_podcasts/gone.mp3",
    deleteDocs: async () => void calls.push("docs"),
    deleteFile: async () => {
      throw Object.assign(new Error("Object does not exist"), { code: "storage/object-not-found" });
    },
  });
  assert.deepEqual(calls, ["docs"]);
  assert.deepEqual(result, { fileDeleted: false });
});

test("delete: text items delete no file", async () => {
  let fileCalls = 0;
  await deletePodcastInOrder({ storagePath: null, deleteDocs: async () => {}, deleteFile: async () => void fileCalls++ });
  assert.equal(fileCalls, 0);
});

test("delete: when the documents cannot be deleted the file is kept and the error reaches the page", async () => {
  let fileCalls = 0;
  await assert.rejects(
    deletePodcastInOrder({
      storagePath: "surah_podcasts/a.mp3",
      deleteDocs: async () => {
        throw new Error("permission-denied");
      },
      deleteFile: async () => void fileCalls++,
    }),
    /permission-denied/,
  );
  assert.equal(fileCalls, 0);
});
