/**
 * Firestore / Storage reads and writes of the admin Surah Podcasts page, the
 * same queries, paths and fields as SurahPodcastService
 * (lib/features/surah_podcast/services/surah_podcast_service.dart). Field maps
 * come from lib/adminSurahPodcasts.ts so they are unit-tested.
 */
import {
  addDoc,
  collection,
  doc,

  getDoc,
  getDocs,
  getDocsFromServer,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { deleteObject, getDownloadURL, ref as storageRef, uploadBytesResumable } from "firebase/storage";
import { auth, db, storage } from "@/lib/firebase";
import { getCurrentUserRecord, rolesForUserRecord } from "@/lib/userRoles";
import {
  LIST_LIMIT,
  assignedStudentIds,
  assignmentCreateFields,
  assignmentUpdateFields,
  deletePodcastInOrder,
  extensionOf,
  fileDocFields,
  mimeTypeForExtension,
  parsePodcast,
  podcastStoragePathToDelete,
  sharerName,
  sortBySurah,
  storagePathFor,
  studentsFromShifts,
  textDocFields,
  uploaderName,
  type MediaType,
  type PodcastItem,
  type ShareStudent,
  type SurahInfo,
} from "@/lib/adminSurahPodcasts";

const PODCASTS = "surah_podcasts";
const ASSIGNMENTS = "podcast_assignments";

type Data = Record<string, unknown>;

/**
 * `listPodcasts()`: up to 100 documents ordered by surahNumber from the
 * server; if that query fails, the same 100 without orderBy (server, then
 * cache) sorted by surah; if that fails too, nothing.
 */
export async function listPodcasts(): Promise<PodcastItem[]> {
  try {
    const snap = await getDocsFromServer(query(collection(db, PODCASTS), orderBy("surahNumber"), limit(LIST_LIMIT)));
    return snap.docs.map((d) => parsePodcast(d.id, d.data()));
  } catch {
    try {
      let snap;
      try {
        snap = await getDocsFromServer(query(collection(db, PODCASTS), limit(LIST_LIMIT)));
      } catch {
        snap = await getDocs(query(collection(db, PODCASTS), limit(LIST_LIMIT)));
      }
      return sortBySurah(snap.docs.map((d) => parsePodcast(d.id, d.data())));
    } catch {
      return [];
    }
  }
}

async function currentUserData(): Promise<{ uid: string; data: Data | null }> {
  const user = auth.currentUser;
  if (!user) throw new Error("Not authenticated");
  const data = await getCurrentUserRecord(user).catch(() => null);
  return { uid: user.uid, data };
}

function assertAdmin(data: Data | null, message: string) {
  const roles = data ? rolesForUserRecord(data) : new Set<string>();
  if (!roles.has("admin") && !roles.has("super_admin")) throw new Error(message);
}

/** `uploadPodcast`: file to surah_podcasts/{id}_surah{n}.{ext}, then the document. */
export async function uploadPodcastFile(p: {
  file: File;
  surah: SurahInfo;
  language: string;
  title: string;
  description: string;
  durationSeconds: number;
  mediaType: MediaType;
  onProgress: (progress: number) => void;
}): Promise<void> {
  const { uid, data } = await currentUserData();
  assertAdmin(data, "Only admins can upload podcasts");
  const podcastId = crypto.randomUUID();
  const storagePath = storagePathFor(podcastId, p.surah.number, p.file.name);
  const task = uploadBytesResumable(storageRef(storage, storagePath), p.file, { contentType: mimeTypeForExtension(extensionOf(p.file.name)) });
  task.on("state_changed", (s) => {
    if (s.totalBytes > 0) p.onProgress(s.bytesTransferred / s.totalBytes);
  });
  const done = await task;
  const downloadUrl = await getDownloadURL(done.ref);
  await setDoc(
    doc(db, PODCASTS, podcastId),
    fileDocFields(
      {
        surah: p.surah,
        language: p.language,
        title: p.title,
        description: p.description,
        storagePath,
        downloadUrl,
        fileSizeBytes: p.file.size,
        durationSeconds: p.durationSeconds,
        mediaType: p.mediaType,
        uploadedBy: uid,
        uploadedByName: uploaderName(data),
      },
      serverTimestamp(),
    ),
  );
}

/** `saveTextContent`: a text-only document, no file. */
export async function saveTextContent(p: { surah: SurahInfo; language: string; title: string; description: string; textContent: string }): Promise<void> {
  const { uid, data } = await currentUserData();
  assertAdmin(data, "Only admins can add content");
  const podcastId = crypto.randomUUID();
  await setDoc(
    doc(db, PODCASTS, podcastId),
    textDocFields({ surah: p.surah, language: p.language, title: p.title, description: p.description, textContent: p.textContent, uploadedBy: uid, uploadedByName: uploaderName(data) }, serverTimestamp()),
  );
}

/**
 * `deletePodcast`: nothing if the document is gone; every assignment of the
 * item and the item in one batch, then the stored file (a missing file or a
 * refused delete is ignored).
 */
export async function deletePodcast(podcastId: string): Promise<void> {
  const ref = doc(db, PODCASTS, podcastId);
  const snap = await getDoc(ref);
  if (!snap.exists()) return;
  await deletePodcastInOrder({
    storagePath: podcastStoragePathToDelete(snap.data()),
    deleteDocs: async () => {
      const assignments = await getDocs(query(collection(db, ASSIGNMENTS), where("podcastId", "==", podcastId)));
      const batch = writeBatch(db);
      for (const a of assignments.docs) batch.delete(a.ref);
      batch.delete(ref);
      await batch.commit();
    },
    deleteFile: (path) => deleteObject(storageRef(storage, path)),
  });
}

/** `getStudentsForTeacher(uid)` + `getAssignedStudentIds(podcastId, uid)`, as the share dialog loads them. */
export async function loadShareStudents(podcastId: string): Promise<{ students: ShareStudent[]; assigned: string[] }> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Not authenticated");
  const [students, assigned] = await Promise.all([studentsForTeacher(uid), assignedIds(podcastId, uid)]);
  return { students, assigned };
}

async function studentsForTeacher(uid: string): Promise<ShareStudent[]> {
  try {
    const shifts = await getDocs(query(collection(db, "teaching_shifts"), where("teacher_id", "==", uid), where("status", "in", ["scheduled", "active"])));
    const shiftData = shifts.docs.map((d) => d.data());
    const ids = [...new Set(studentsFromShifts(shiftData, {}).map((s) => s.id))];
    const users = await Promise.all(ids.map((id) => getDoc(doc(db, "users", id))));
    const byId: Record<string, Data | undefined> = {};
    users.forEach((u, i) => {
      byId[ids[i]] = u.exists() ? u.data() : undefined;
    });
    return studentsFromShifts(shiftData, byId);
  } catch {
    return [];
  }
}

async function assignedIds(podcastId: string, uid: string): Promise<string[]> {
  try {
    const snap = await getDocs(
      query(collection(db, ASSIGNMENTS), where("podcastId", "==", podcastId), where("teacherId", "==", uid), where("active", "==", true), limit(1)),
    );
    return assignedStudentIds(snap.docs.map((d) => d.data()));
  } catch {
    return [];
  }
}

/** `assignPodcast`: update this sharer's row for the item, or add one. */
export async function sharePodcast(podcast: PodcastItem, studentIds: string[]): Promise<void> {
  const { uid, data } = await currentUserData();
  if (studentIds.length === 0) throw new Error("No students selected");
  const existing = await getDocs(query(collection(db, ASSIGNMENTS), where("podcastId", "==", podcast.podcastId), where("teacherId", "==", uid), limit(1)));
  if (!existing.empty) {
    await updateDoc(existing.docs[0].ref, assignmentUpdateFields(studentIds, serverTimestamp()));
  } else {
    await addDoc(collection(db, ASSIGNMENTS), assignmentCreateFields({ podcast, teacherId: uid, teacherName: sharerName(data), studentIds }, serverTimestamp()));
  }
}

