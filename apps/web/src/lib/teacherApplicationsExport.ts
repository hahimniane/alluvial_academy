/**
 * The teacher sheet of the Student Applicants Excel export
 * (StudentApplicantsAdmin). Moved here unchanged from the old
 * TeacherApplicantsAdmin draft so that export keeps its exact columns and
 * its 150 most recent applications.
 */
import { collection, getDocs, limit, orderBy, query, Timestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";
import type { ExportTeacher } from "@/lib/applicantExport";

export async function loadTeacherApplications(): Promise<ExportTeacher[]> {
  const snap = await getDocs(query(collection(db, "teacher_applications"), orderBy("submitted_at", "desc"), limit(150)));
  return snap.docs.map((docSnap) => normalizeExportTeacher(docSnap.id, docSnap.data() as Record<string, unknown>));
}

function normalizeExportTeacher(id: string, data: Record<string, unknown>): ExportTeacher {
  const firstName = stringValue(data.first_name ?? data.firstName);
  const lastName = stringValue(data.last_name ?? data.lastName);
  const fullName = [firstName, lastName].filter(Boolean).join(" ") || stringValue(data.email) || "Applicant";
  return {
    id,
    fullName,
    email: stringValue(data.email),
    phoneNumber: stringValue(data.phone_number ?? data.phoneNumber),
    currentLocation: stringValue(data.current_location ?? data.currentLocation),
    gender: stringValue(data.gender),
    nationality: stringValue(data.nationality),
    currentStatus: stringValue(data.current_status ?? data.currentStatus),
    teachingPrograms: stringArray(data.teaching_programs ?? data.teachingPrograms),
    englishSubjects: stringArray(data.english_subjects ?? data.englishSubjects),
    languages: stringArray(data.languages),
    timeDiscipline: stringValue(data.time_discipline ?? data.timeDiscipline),
    scheduleBalance: stringValue(data.schedule_balance ?? data.scheduleBalance),
    tajwidLevel: stringValue(data.tajwid_level ?? data.tajwidLevel),
    quranMemorization: stringValue(data.quran_memorization ?? data.quranMemorization),
    arabicProficiency: stringValue(data.arabic_proficiency ?? data.arabicProficiency),
    interestReason: stringValue(data.interest_reason ?? data.interestReason),
    electricityAccess: stringValue(data.electricity_access ?? data.electricityAccess),
    teachingComfort: stringValue(data.teaching_comfort ?? data.teachingComfort),
    availabilityStart: stringValue(data.availability_start ?? data.availabilityStart),
    teachingDevice: stringValue(data.teaching_device ?? data.teachingDevice),
    internetAccess: stringValue(data.internet_access ?? data.internetAccess),
    status: stringValue(data.status) || "pending",
    submittedAt: dateValue(data.submitted_at ?? data.submittedAt),
  };
}

function stringArray(value: unknown) {
  return Array.isArray(value) ? value.map((item) => stringValue(item)).filter(Boolean) : [];
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function dateValue(value: unknown) {
  if (value instanceof Timestamp) return value.toDate();
  if (typeof value === "string") return new Date(value);
  return null;
}
