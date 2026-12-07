"use client";

/**
 * Firestore / Storage / callable work for the Public Site CMS, mirroring
 * PublicSiteCmsService. Pure shaping lives in @/lib/adminPublicSiteCms.
 */
import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  deleteDoc,
  type DocumentData,
  type QuerySnapshot,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { deleteObject, getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { auth, db, functions, storage } from "@/lib/firebase";
import {
  BUNDLED_STAFF_URL,
  CMS,
  DIRECTORY_MAX_RESULTS,
  DirectoryCollector,
  bySortOrder,
  cmsStoragePath,
  defaultTestimonialsToImport,
  DEFAULT_TESTIMONIAL_COUNT,
  directoryRowFromUserDoc,
  directoryTriesUid,
  landingContentType,
  leaderPoolEmployee,
  poolRows,
  shouldThrottleClaimSync,
  sniffImageContentType,
  staffImportRow,
  teacherPoolEmployee,
  teamMemberFromDoc,
  testimonialFromDoc,
  type CmsTestimonial,
  type DirectoryUser,
  type PoolEmployee,
  type TeamMember,
  type UploadKind,
} from "@/lib/adminPublicSiteCms";

type Data = Record<string, unknown>;

export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function requireUser() {
  const user = auth.currentUser;
  if (!user) throw new Error("Must be signed in");
  return user;
}

// --- syncPublicSiteAdminClaim -----------------------------------------------

let lastClaimSync: number | null = null;

/** Throttled to once per 50 minutes per page load; forced before each upload. Failures are ignored. */
export async function syncAdminClaim(force = false): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const now = Date.now();
  if (shouldThrottleClaimSync(lastClaimSync, now, force)) return;
  try {
    await httpsCallable(functions, "syncPublicSiteAdminClaim")();
    await user.getIdToken(true);
    lastClaimSync = now;
  } catch {
    // Storage rules also admit admins via users/*, so the upload may still work.
  }
}

/** Uploads one picked image and returns its download URL. */
export async function uploadCmsImage(kind: UploadKind, key: string, file: File): Promise<string> {
  const user = requireUser();
  await syncAdminClaim(true);
  await user.getIdToken(true);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const path = cmsStoragePath(user.uid, kind, key, Date.now(), file.name);
  const contentType = kind === "landing" ? landingContentType(file.name) : sniffImageContentType(bytes, file.name);
  const objectRef = ref(storage, path);
  await uploadBytes(objectRef, bytes, { contentType });
  return getDownloadURL(objectRef);
}

async function deleteStoredImage(url: unknown) {
  if (typeof url !== "string" || !url) return;
  try {
    await deleteObject(ref(storage, url));
  } catch {
    // Best effort: the file may already be gone.
  }
}

// --- Single docs ---------------------------------------------------------------

/** Reads one CMS doc; a missing doc or a failed read is treated as empty, as in Flutter. */
export async function readCmsDoc(collectionId: string, docId: string): Promise<Data | null> {
  try {
    const snap = await getDoc(doc(db, collectionId, docId));
    return snap.exists() ? (snap.data() as Data) : null;
  } catch {
    return null;
  }
}

export async function saveCmsDoc(collectionId: string, docId: string, data: Data): Promise<void> {
  requireUser();
  await setDoc(doc(db, collectionId, docId), { ...data, updatedAt: serverTimestamp() }, { merge: true });
}

// --- Team -----------------------------------------------------------------------

export async function loadTeam(): Promise<TeamMember[]> {
  try {
    const snap = await getDocs(collection(db, CMS.teamCollection));
    return bySortOrder(snap.docs.map((d) => teamMemberFromDoc(d.id, d.data())));
  } catch {
    return [];
  }
}

export const newTeamMemberId = (): string => doc(collection(db, CMS.teamCollection)).id;

export class CmsValidationError extends Error {
  constructor(readonly code: "duplicate_linked_user" | "linked_user_required" | "city_required") {
    super(code);
  }
}

/** saveTeamMember: duplicate linkedUserUid check, then merge. A cleared photo URL is removed. */
export async function saveTeamMember(id: string, data: Data, clearImageUrl: boolean): Promise<void> {
  requireUser();
  const link = String(data.linkedUserUid ?? "").trim();
  if (data.active === true && !link) throw new CmsValidationError("linked_user_required");
  if (!String(data.city ?? "").trim()) throw new CmsValidationError("city_required");
  if (link) {
    const dup = await getDocs(query(collection(db, CMS.teamCollection), where("linkedUserUid", "==", link), limit(8)));
    if (dup.docs.some((d) => d.id !== id)) throw new CmsValidationError("duplicate_linked_user");
  }
  const payload: Data = { ...data, updatedAt: serverTimestamp() };
  if (clearImageUrl) payload.imageUrl = deleteField();
  await setDoc(doc(db, CMS.teamCollection, id), payload, { merge: true });
}

export async function deleteTeamMember(id: string): Promise<void> {
  requireUser();
  let imageUrl: unknown = null;
  try {
    imageUrl = (await getDoc(doc(db, CMS.teamCollection, id))).data()?.imageUrl;
  } catch {
    imageUrl = null;
  }
  await deleteDoc(doc(db, CMS.teamCollection, id));
  await deleteStoredImage(imageUrl);
}

/** importBundledStaffJsonToFirestore: rows whose doc already exists are skipped. */
export async function importBundledStaff(): Promise<{ imported: number; skipped: number }> {
  requireUser();
  const response = await fetch(BUNDLED_STAFF_URL, { cache: "no-store" });
  if (!response.ok) throw new Error(`Unable to load ${BUNDLED_STAFF_URL} (${response.status})`);
  const decoded: unknown = await response.json();
  if (!Array.isArray(decoded)) throw new Error(`Expected a JSON array in ${BUNDLED_STAFF_URL}`);
  let imported = 0;
  let skipped = 0;
  for (const raw of decoded) {
    const row = staffImportRow(raw);
    if (!row) continue;
    const existing = await getDoc(doc(db, CMS.teamCollection, row.id));
    if (existing.exists()) {
      skipped += 1;
      continue;
    }
    await setDoc(doc(db, CMS.teamCollection, row.id), { ...row.data, updatedAt: serverTimestamp() }, { merge: true });
    imported += 1;
  }
  return { imported, skipped };
}

export async function readUserDoc(uid: string): Promise<Data | null> {
  const snap = await getDoc(doc(db, "users", uid));
  return snap.exists() ? (snap.data() as Data) : null;
}

// --- Directory search ------------------------------------------------------------

const mapDocs = (snap: QuerySnapshot<DocumentData>, map: (id: string, d: Data) => PoolEmployee) => snap.docs.map((d) => map(d.id, d.data()));

/** ShiftService.getAvailableTeachers: active teachers (retried without is_active when empty) plus secondary-role teachers. */
async function teacherPool(): Promise<PoolEmployee[]> {
  const users = collection(db, "users");
  let primary: PoolEmployee[] = [];
  let secondary: PoolEmployee[] = [];
  try {
    primary = mapDocs(await getDocs(query(users, where("user_type", "==", "teacher"), where("is_active", "==", true))), teacherPoolEmployee);
    if (primary.length === 0) primary = mapDocs(await getDocs(query(users, where("user_type", "==", "teacher"))), teacherPoolEmployee);
  } catch {
    // Same as Flutter: an empty primary list.
  }
  try {
    secondary = mapDocs(await getDocs(query(users, where("secondary_roles", "array-contains", "teacher"), where("is_active", "==", true))), teacherPoolEmployee);
  } catch {
    try {
      secondary = mapDocs(await getDocs(query(users, where("secondary_roles", "array-contains", "teacher"))), teacherPoolEmployee).filter((e) => e.isActive);
    } catch {
      secondary = [];
    }
  }
  const seen = new Set<string>();
  return [...primary, ...secondary].filter((e) => (seen.has(e.documentId) ? false : (seen.add(e.documentId), true)));
}

/** ShiftService.getAvailableLeaders: active admins, super admins and admin-teachers. */
async function leaderPool(): Promise<PoolEmployee[]> {
  const users = collection(db, "users");
  try {
    const [admins, supers, adminTeachers] = await Promise.all([
      getDocs(query(users, where("user_type", "==", "admin"), where("is_active", "==", true))),
      getDocs(query(users, where("user_type", "==", "super_admin"), where("is_active", "==", true))),
      getDocs(query(users, where("user_type", "==", "teacher"), where("is_admin_teacher", "==", true), where("is_active", "==", true))),
    ]);
    return [...mapDocs(admins, leaderPoolEmployee), ...mapDocs(supers, leaderPoolEmployee), ...mapDocs(adminTeachers, leaderPoolEmployee)];
  } catch {
    return [];
  }
}

/** searchDirectoryUsers: uid doc (20+ chars) → exact e-mail → e-mail prefix → teacher/leader pools. */
export async function searchDirectoryUsers(raw: string): Promise<DirectoryUser[]> {
  requireUser();
  const q = raw.trim();
  if (q.length < 2) return [];
  const qLower = q.toLowerCase();
  const users = collection(db, "users");
  const out = new DirectoryCollector();
  if (directoryTriesUid(q)) {
    try {
      const snap = await getDoc(doc(db, "users", q));
      if (snap.exists()) out.add(directoryRowFromUserDoc(snap.id, snap.data()));
    } catch {
      // Skip, as Flutter does.
    }
  }
  try {
    const exact = await getDocs(query(users, where("e-mail", "==", qLower), limit(DIRECTORY_MAX_RESULTS)));
    exact.docs.forEach((d) => out.add(directoryRowFromUserDoc(d.id, d.data())));
  } catch {
    // Skip.
  }
  try {
    const prefix = await getDocs(query(users, where("e-mail", ">=", qLower), where("e-mail", "<=", `${qLower}`), limit(DIRECTORY_MAX_RESULTS)));
    prefix.docs.forEach((d) => out.add(directoryRowFromUserDoc(d.id, d.data())));
  } catch {
    // Skip.
  }
  if (!out.full) {
    try {
      const [teachers, leaders] = await Promise.all([teacherPool(), leaderPool()]);
      poolRows(q, teachers, leaders).forEach((row) => out.add(row));
    } catch {
      // Skip.
    }
  }
  return out.out;
}

// --- Testimonials -------------------------------------------------------------------

export async function loadTestimonials(): Promise<CmsTestimonial[]> {
  try {
    const snap = await getDocs(collection(db, CMS.testimonialsCollection));
    return bySortOrder(snap.docs.map((d) => testimonialFromDoc(d.id, d.data())));
  } catch {
    return [];
  }
}

export const newTestimonialId = (): string => doc(collection(db, CMS.testimonialsCollection)).id;

export async function saveTestimonial(id: string, data: Data): Promise<void> {
  requireUser();
  if (!String(data.quote ?? "").trim() || !String(data.name ?? "").trim()) throw new Error("quote_and_name_required");
  const target = id ? doc(db, CMS.testimonialsCollection, id) : doc(collection(db, CMS.testimonialsCollection));
  await setDoc(target, { ...data, updatedAt: serverTimestamp() }, { merge: true });
}

export async function deleteTestimonial(id: string): Promise<void> {
  requireUser();
  let imageUrl: unknown = null;
  try {
    imageUrl = (await getDoc(doc(db, CMS.testimonialsCollection, id))).data()?.imageUrl;
  } catch {
    imageUrl = null;
  }
  await deleteDoc(doc(db, CMS.testimonialsCollection, id));
  await deleteStoredImage(imageUrl);
}

/** importDefaultTestimonials: one batch with the built-in quotes that are missing. */
export async function importDefaultTestimonials(): Promise<{ imported: number; skipped: number }> {
  requireUser();
  const existing = await getDocs(collection(db, CMS.testimonialsCollection));
  const rows = defaultTestimonialsToImport(existing.docs.map((d) => d.id));
  if (rows.length > 0) {
    const batch = writeBatch(db);
    rows.forEach((row) => batch.set(doc(db, CMS.testimonialsCollection, row.id), { ...row.data, updatedAt: serverTimestamp() }, { merge: true }));
    await batch.commit();
  }
  return { imported: rows.length, skipped: DEFAULT_TESTIMONIAL_COUNT - rows.length };
}
