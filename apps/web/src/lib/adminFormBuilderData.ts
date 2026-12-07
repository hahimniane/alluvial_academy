"use client";

/**
 * Firestore and Storage reads and writes behind Admin → Form Builder. Same
 * collections, fields and batch as the Flutter screens
 * (docs/migrations/admin-forms, F-1xx).
 */
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  serverTimestamp,
  updateDoc,
  writeBatch,
  type Unsubscribe,
} from "firebase/firestore";
import { getDownloadURL, ref, uploadBytesResumable } from "firebase/storage";
import { db, storage } from "@/lib/firebase";
import {
  PUBLIC_LINK_FIELD,
  canonicalRoles,
  duplicateTemplateData,
  formConfigField,
  formImagePath,
  imageContentType,
  safeFileName,
  templateEditUpdate,
  toTemplateRow,
  versioningPlan,
  type FieldDef,
  type Frequency,
  type TemplateRow,
} from "@/lib/adminFormBuilder";

type Data = Record<string, unknown>;

const TEMPLATES = "form_templates";

/** Every form_templates document, live (F-102). */
export function watchTemplates(onRows: (rows: TemplateRow[]) => void, onError: () => void): Unsubscribe {
  return onSnapshot(
    collection(db, TEMPLATES),
    (snap) => onRows(snap.docs.map((d) => toTemplateRow(d.id, d.data()))),
    () => onError(),
  );
}

/** One template, live (the share dialog's switch and notes). */
export function watchTemplate(id: string, onData: (data: Data | null) => void): Unsubscribe {
  return onSnapshot(
    doc(db, TEMPLATES, id),
    (snap) => onData(snap.exists() ? snap.data() : null),
    () => onData(null),
  );
}

export async function duplicateTemplate(row: TemplateRow) {
  await addDoc(collection(db, TEMPLATES), { ...duplicateTemplateData(row), createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
}

export async function setTemplateActive(id: string, active: boolean) {
  await updateDoc(doc(db, TEMPLATES, id), { isActive: active, updatedAt: serverTimestamp() });
}

export async function deleteTemplate(id: string) {
  await deleteDoc(doc(db, TEMPLATES, id));
}

export async function saveAudience(id: string, selected: Iterable<string>): Promise<string[]> {
  const roles = canonicalRoles(selected);
  await updateDoc(doc(db, TEMPLATES, id), { allowedRoles: roles, updatedAt: serverTimestamp() });
  return roles;
}

export async function setPublicLink(id: string, value: boolean) {
  await updateDoc(doc(db, TEMPLATES, id), { [PUBLIC_LINK_FIELD]: value, updatedAt: serverTimestamp() });
}

export async function saveTemplateEdit(id: string, name: string, description: string, fields: FieldDef[]) {
  await updateDoc(doc(db, TEMPLATES, id), { ...templateEditUpdate(name, description, fields), updatedAt: serverTimestamp() });
}

/**
 * FormTemplateService.saveTemplateWithVersioning: one batch that deactivates
 * the active templates with the same name, adds the new version and, for
 * scheduled forms, points settings/form_config at it (F-139).
 */
export async function saveNewTemplateVersion(templateData: Data, frequency: Frequency, uid: string | null): Promise<{ id: string; replaced: number }> {
  const snap = await getDocs(collection(db, TEMPLATES));
  const plan = versioningPlan(
    snap.docs.map((d) => ({ id: d.id, data: d.data() })),
    String(templateData.name ?? ""),
  );
  const batch = writeBatch(db);
  for (const id of plan.deactivateIds) batch.update(doc(db, TEMPLATES, id), { isActive: false });
  const newRef = doc(collection(db, TEMPLATES));
  batch.set(newRef, {
    ...templateData,
    version: plan.version,
    isActive: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: uid,
  });
  const configField = formConfigField(frequency);
  if (configField) {
    batch.set(doc(db, "settings", "form_config"), { [configField]: newRef.id, lastUpdated: serverTimestamp() }, { merge: true });
  }
  await batch.commit();
  return { id: newRef.id, replaced: plan.deactivateIds.length };
}

/** Image block upload to form_images/{uid}/…; resolves with the download URL (F-135). */
export function uploadFormImage(file: File, uid: string, onProgress: (fraction: number) => void): Promise<string> {
  const name = safeFileName(file.name);
  const task = uploadBytesResumable(ref(storage, formImagePath(uid, Date.now(), file.name)), file, {
    contentType: imageContentType(name),
    customMetadata: { uploadedBy: uid, usage: "form_builder_image_block" },
  });
  return new Promise((resolve, reject) => {
    task.on(
      "state_changed",
      (s) => {
        if (s.totalBytes > 0) onProgress(s.bytesTransferred / s.totalBytes);
      },
      reject,
      () => {
        getDownloadURL(task.snapshot.ref).then(resolve, reject);
      },
    );
  });
}
