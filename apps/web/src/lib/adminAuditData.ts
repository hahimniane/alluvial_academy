"use client";

/**
 * Firestore reads and writes of the Audits page. Same queries and write
 * shapes as lib/features/audit/services/teacher_audit_service.dart and
 * admin_audit_service.dart. Teacher audit writes (review, evaluation,
 * disputes, generation) run in the Flutter frame around the page.
 */

import { collection, doc, documentId, getDoc, getDocs, limit, orderBy, query, setDoc, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "@/lib/firebase";
import {
  availableYearMonths,
  mergeMonthAudits,
  monthsBetween,
  parseAdminAudit,
  parseTeacherAudit,
  unresolvedAdminIds,
  withResolvedNames,
  type AdminAudit,
  type CeoFieldsWrite,
  type PeriodMode,
  type TeacherAudit,
} from "@/lib/adminAudit";

import { classPresence, fullestPresence, presenceEventOf, type ClassPresence, type MissedClass, type PresenceEvent } from "@/lib/auditPresence";

type Data = Record<string, unknown>;

const TEACHER_AUDITS = "teacher_audits";
const ADMIN_AUDITS = "admin_audits";

/** getAuditsForMonth: yearMonth == ym, by overallScore desc. */
async function monthAudits(ym: string): Promise<TeacherAudit[]> {
  const snap = await getDocs(query(collection(db, TEACHER_AUDITS), where("yearMonth", "==", ym), orderBy("overallScore", "desc")));
  return snap.docs.map((d) => parseTeacherAudit(d.data(), d.id));
}

/** The months a period loads (OptimizedAuditLoader.loadAuditsOptimized). */
export async function periodYearMonths(mode: PeriodMode, startYm: string, endYm: string): Promise<string[]> {
  if (mode === "all_time") {
    const snap = await getDocs(collection(db, TEACHER_AUDITS));
    return availableYearMonths(snap.docs.map((d) => d.get("yearMonth")));
  }
  if (mode === "one_month") return [startYm];
  return monthsBetween(startYm, endYm);
}

/** getAuditsForYearMonths. */
export async function loadTeacherAudits(months: readonly string[]): Promise<TeacherAudit[]> {
  if (months.length === 0) return [];
  if (months.length === 1) return monthAudits(months[0]);
  return mergeMonthAudits(await Promise.all(months.map(monthAudits)));
}

/**
 * What the Zoom room recorded for each missed class of one teacher
 * (class_presence_events/{shiftId}/events, written by the hub bot). A class
 * that cannot be read is left out.
 */
export async function loadMissedClassPresence(teacherId: string, classes: readonly MissedClass[]): Promise<Record<string, ClassPresence>> {
  const out: Record<string, ClassPresence> = {};
  await Promise.all(
    classes.map(async (c) => {
      try {
        const records = await Promise.all(
          [c.shiftId, ...(c.sameHourShiftIds ?? [])].map(async (shiftId) => {
            const snap = await getDocs(collection(db, "class_presence_events", shiftId, "events"));
            const events = snap.docs.map((d) => presenceEventOf(d.data())).filter((e): e is PresenceEvent => e !== null);
            return classPresence(events, teacherId, c.startMs, c.endMs);
          }),
        );
        out[c.shiftId] = fullestPresence(records);
      } catch {
        // Nothing is shown for this class.
      }
    }),
  );
  return out;
}

/** The latest run of the pay check (one document a run), or null when it has never run or cannot be read. */
export async function loadLatestPayCheck(): Promise<Data | null> {
  try {
    const snap = await getDocs(query(collection(db, "pay_integrity_reports"), orderBy("ranAt", "desc"), limit(1)));
    return snap.empty ? null : snap.docs[0].data();
  } catch {
    return null;
  }
}

export async function loadTeacherAudit(id: string): Promise<TeacherAudit | null> {
  const snap = await getDoc(doc(db, TEACHER_AUDITS, id));
  return snap.exists() ? parseTeacherAudit(snap.data(), snap.id) : null;
}

async function usersById(ids: readonly string[]): Promise<Record<string, Data>> {
  const out: Record<string, Data> = {};
  const unique = [...new Set(ids.filter(Boolean))];
  for (let i = 0; i < unique.length; i += 10) {
    const snap = await getDocs(query(collection(db, "users"), where(documentId(), "in", unique.slice(i, i + 10))));
    for (const d of snap.docs) out[d.id] = d.data();
  }
  return out;
}

const firstText = (...values: unknown[]): string => {
  for (const v of values) if (v !== null && v !== undefined) return String(v);
  return "";
};

/**
 * Extra search fields per teacher (OptimizedTeacherLoader's map: phone,
 * student and kiosk codes). Read for the audited teachers only.
 */
export async function loadTeacherSearchData(teacherIds: readonly string[]): Promise<Record<string, Data>> {
  const users = await usersById(teacherIds);
  const out: Record<string, Data> = {};
  for (const [id, u] of Object.entries(users)) {
    const name = `${firstText(u.first_name)} ${firstText(u.last_name)}`.trim();
    const email = firstText(u["e-mail"], u.email);
    if (!name && !email) continue;
    out[id] = {
      id,
      name: name || email.split("@")[0],
      email,
      phone: firstText(u.phone_number, u.phoneNumber, u.mobile_phone, u.mobilePhone, u.phone),
      studentCode: firstText(u.student_code, u.studentCode),
      kioskCode: firstText(u.kiosk_code, u.kioskCode),
    };
  }
  return out;
}

/** AdminAuditService.loadAdminAudits, names resolved from users when missing. */
export async function loadAdminAudits(ym: string): Promise<AdminAudit[]> {
  const snap = await getDocs(query(collection(db, ADMIN_AUDITS), where("yearMonth", "==", ym)));
  const audits = snap.docs.map((d) => parseAdminAudit(d.data(), d.id));
  const missing = unresolvedAdminIds(audits);
  if (missing.length === 0) return audits;
  return withResolvedNames(audits, await usersById(missing));
}

export async function loadAdminAudit(id: string): Promise<AdminAudit | null> {
  const snap = await getDoc(doc(db, ADMIN_AUDITS, id));
  return snap.exists() ? parseAdminAudit(snap.data(), snap.id) : null;
}

/** AdminAuditService.updateCeoWrittenFields (merge; computed fields untouched). */
export async function saveCeoFields(id: string, write: CeoFieldsWrite): Promise<void> {
  await setDoc(doc(db, ADMIN_AUDITS, id), write, { merge: true });
}

/** AdminAuditService.setLeaderPayApproved: the server locks (or reopens) the final pay. */
export async function setLeaderPayApproved(id: string, approve: boolean): Promise<void> {
  await httpsCallable(functions, "approveLeaderPay")({ audit_id: id, approve });
}

/** The message a callable error carries (FirebaseFunctionsException.message). */
export function callableMessage(e: unknown): string {
  if (e && typeof e === "object" && "message" in e && typeof (e as { message: unknown }).message === "string") {
    return (e as { message: string }).message;
  }
  return String(e);
}

function firstTitle(d: Data | undefined, keys: readonly string[]): string | null {
  if (!d) return null;
  for (const k of keys) {
    const v = d[k] === null || d[k] === undefined ? "" : String(d[k]).trim();
    if (v && v !== "Untitled Form") return v;
  }
  return null;
}

/**
 * AdminAuditFormTitleResolver.resolveTitles: template, then legacy form, then
 * a sample response. Ids without a title are left out (shown as the id).
 */
export async function resolveFormTitles(rawIds: Iterable<string>): Promise<Record<string, string>> {
  const ids = [...new Set([...rawIds].map((s) => s.trim()).filter((id) => id && id !== "_unknown"))];
  const out: Record<string, string> = {};
  for (let i = 0; i < ids.length; i += 12) {
    await Promise.all(
      ids.slice(i, i + 12).map(async (id) => {
        try {
          const t = await getDoc(doc(db, "form_templates", id));
          const tName = t.exists() ? firstTitle(t.data(), ["name", "title", "formName", "label"]) : null;
          if (tName) return void (out[id] = tName);
          const f = await getDoc(doc(db, "form", id));
          const fName = f.exists() ? firstTitle(f.data(), ["title", "formTitle", "name", "form_name"]) : null;
          if (fName) return void (out[id] = fName);
          for (const field of ["formId", "templateId"]) {
            try {
              const snap = await getDocs(query(collection(db, "form_responses"), where(field, "==", id), limit(1)));
              const name = snap.empty ? null : firstTitle(snap.docs[0].data(), ["formTitle", "form_title", "title", "name"]);
              if (name) return void (out[id] = name);
            } catch {
              // Next field.
            }
          }
        } catch {
          // Shown as the id.
        }
      }),
    );
  }
  return out;
}
