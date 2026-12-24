"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Badge,
  BookOpen,
  Cake,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  CloudSun,
  Clock,
  Code2,
  FunctionSquare,
  GraduationCap,
  Globe2,
  Languages,
  Link2,
  Mail,
  Mars,
  MinusCircle,
  MoonStar,
  Phone,
  PlusCircle,
  School,
  Send,
  Sun,
  UserRound,
  Users,
  UsersRound,
  Venus,
  Trash2,
} from "lucide-react";
import { trackEvent } from "@/lib/analytics";
import {
  completeEnrollmentDraft,
  currentEnrollmentDraftId,
  draftHasSignal,
  saveEnrollmentDraft,
  type EnrollmentDraftPayload,
} from "@/lib/enrollmentDrafts";
import { checkParentIdentity, submitEnrollment } from "@/lib/forms";
import {
  CLASS_TYPES,
  SESSION_MINUTES,
  TIME_BLOCKS,
  blockById,
  blockRangeLabel,
  hoursMatchSessions,
  normalizeBlock,
  normalizeClassType,
  sessionFitsBlock,
  sessionLabel,
  weeklyHoursFor,
  trackById,
} from "@/lib/enrollmentDomain";
import { MAX_HOURS_PER_WEEK, MIN_HOURS_PER_WEEK, clampHoursPerWeek } from "@/lib/enrollmentHours";
import {
  fallbackPricing,
  loadPublicMarketingBundle,
  type PublicSitePlanPricing,
  type PublicSitePricingDoc,
} from "@/lib/publicSiteCms";
import { usePublicT } from "@/lib/publicI18n";

type PublicT = ReturnType<typeof usePublicT>;
type Status = "idle" | "saving" | "success" | "error";
type LinkedParent = {
  userId?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
};
/**
 * One thing a student studies: the subject, how long each class is, how many a
 * week, and when. A student can take several, and each is scheduled and staffed
 * on its own — Quran on Monday evenings with one teacher, Adlam on Saturday
 * mornings with another.
 */
type ProgramDraft = {
  subjectId: string;
  specificLanguage: string;
  level: string;
  classType: string;
  hoursPerWeek: number;
  /** Explicit question now — it used to be derived from hoursPerWeek. */
  sessionMinutes: number;
  sessionsPerWeek: number;
  timeOfDayPreference: string;
  preferredDays: string[];
};

type StudentDraft = {
  name: string;
  age: string;
  gender: string;
  programs: ProgramDraft[];
};
type PricingPlans = Record<string, PublicSitePlanPricing>;

const subjectOptions = [
  {
    id: "islamic",
    subject: "Religious Studies (Quran, Arabic, etc...)",
    label: "Religious Studies",
    shortLabel: "Religious Studies",
    body: "Arabic, Quran, Tawhid, Hadith, Tafsir",
    icon: MoonStar,
    trackId: "islamic",
    color: "#3B82F6",
  },
  {
    id: "group",
    subject: "Group Classes (weekend / small group)",
    label: "Group Classes",
    shortLabel: "Group Classes",
    body: "Weekend / small group",
    icon: UsersRound,
    trackId: "group",
    color: "#7C3AED",
  },
  {
    id: "languages",
    subject: "AfroLanguages (Pular, Mandingo, Swahili, Wolof, etc...)",
    label: "AfroLanguages",
    shortLabel: "AfroLanguages",
    body: "Pular, Mandingo, Swahili, Wolof",
    icon: Languages,
    trackId: "tutoring",
    color: "#F59E0B",
  },
  {
    id: "english",
    subject: "English",
    label: "English",
    shortLabel: "English",
    body: "Reading, writing, grammar, vocabulary",
    icon: Languages,
    trackId: "tutoring",
    color: "#3B82F6",
  },
  {
    id: "french",
    subject: "French",
    label: "French",
    shortLabel: "French",
    body: "Conversation, grammar, writing",
    icon: Languages,
    trackId: "tutoring",
    color: "#6366F1",
  },
  {
    id: "adlam",
    subject: "Adlam",
    label: "Adlam",
    shortLabel: "Adlam",
    body: "Reading and writing Fulani with Adlam",
    icon: Languages,
    trackId: "adlam",
    color: "#8B5CF6",
  },
  {
    id: "entrepreneurship",
    subject: "Entrepreneurship",
    label: "Entrepreneurship",
    shortLabel: "Entrepreneurship",
    body: "Business foundations",
    icon: Badge,
    trackId: "tutoring",
    color: "#0EA5E9",
  },
  {
    id: "coding",
    subject: "Coding",
    label: "Coding",
    shortLabel: "Coding",
    body: "Web, mobile, and software",
    icon: Code2,
    trackId: "tutoring",
    color: "#111827",
  },
  {
    id: "after-school",
    subject: "After School Tutoring (Math, Science, Physics, etc...)",
    label: "After School Tutoring",
    shortLabel: "Tutoring",
    body: "Math, science, physics, and more",
    icon: FunctionSquare,
    trackId: "tutoring",
    color: "#10B981",
  },
  {
    id: "adult-literacy",
    subject: "Adult Literacy (Reading and Writing English & French, etc...)",
    label: "Adult Literacy",
    shortLabel: "Adult Literacy",
    body: "Reading and writing English & French",
    icon: BookOpen,
    trackId: "tutoring",
    color: "#F59E0B",
  },
] as const;

const steps = [
  { title: "Who's enrolling", icon: Badge },
  { title: "Student details", icon: UserRound },
  { title: "Program & pricing", icon: BookOpen },
  { title: "Schedule", icon: CalendarDays },
  { title: "Contact & review", icon: Mail },
] as const;

const roles = [
  { value: "Student", title: "Student", subtitle: "I'm signing up for myself.", icon: GraduationCap },
  { value: "Parent", title: "Parent", subtitle: "I'm enrolling one or more children.", icon: UsersRound },
  { value: "Guardian", title: "Guardian", subtitle: "I'm responsible for a learner's enrollment.", icon: UserRound },
] as const;
const trackOptions = [
  { id: "islamic", title: "Religious Studies", icon: MoonStar },
  { id: "adlam", title: "Adlam", icon: Languages },
  { id: "tutoring", title: "Tutoring & Literacy", icon: School },
  { id: "group", title: "Group Classes", icon: UsersRound },
] as const;
const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const languages = ["English", "French", "Arabic", "Other"];
const CLASS_TYPE_ICONS: Record<string, typeof UserRound> = {
  "One-on-One": UserRound,
  "Exclusive Family Class": Users,
  "With Other Students": UsersRound,
};
const classTypes = CLASS_TYPES.map((type) => ({
  value: type.value,
  label: type.label,
  hint: type.hint,
  icon: CLASS_TYPE_ICONS[type.value] ?? UserRound,
}));
const africanLanguages = ["Pular", "Mandingo", "Swahili", "Wolof", "Hausa", "Yoruba", "Adlam", "Amharic", "Other"];

const initialContact = {
  email: "",
  phoneNumber: "",
  countryCode: "US",
  countryName: "United States",
  city: "",
  whatsAppNumber: "",
  parentName: "",
  preferredLanguage: "English",
  schedulingNotes: "",
};

export function ProgramsOverview() {
  const t = usePublicT();
  const searchParams = useSearchParams();
  const initialCategory = searchParams.get("category") ?? "";
  const initialTrack = searchParams.get("track") ?? "";
  const initialSubjectName = searchParams.get("subject") ?? "";
  const requestedHours = Number(searchParams.get("hours") ?? 1);
  const initialSubject = resolveInitialSubject(initialCategory, initialSubjectName, initialTrack);
  const initialHours = Number.isFinite(requestedHours) ? clampHoursPerWeek(requestedHours) : MIN_HOURS_PER_WEEK;
  const initialStudentCount = searchParams.get("students") === "multiple" ? 2 : 1;

  const [step, setStep] = useState(0);
  const [role, setRole] = useState("");
  const [students, setStudents] = useState<StudentDraft[]>(
    Array.from({ length: initialStudentCount }, () => makeStudentDraft(initialSubject?.id ?? "", initialHours)),
  );
  const [activeStudentIndex, setActiveStudentIndex] = useState(0);
  const [applyProgramToAll, setApplyProgramToAll] = useState(true);
  const [preferredLanguage, setPreferredLanguage] = useState("");
  const [contact, setContact] = useState({ ...initialContact });
  const [parentIdentifier, setParentIdentifier] = useState("");
  const [linkedParent, setLinkedParent] = useState<LinkedParent | null>(null);
  const [checkingParent, setCheckingParent] = useState(false);
  const [parentLookupMessage, setParentLookupMessage] = useState("");
  const [showDetailedSlots, setShowDetailedSlots] = useState(true);
  const [customStart, setCustomStart] = useState("17:00");
  const [customEnd, setCustomEnd] = useState("18:00");
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState("");
  const [pricing, setPricing] = useState<PublicSitePricingDoc>(fallbackPricing);

  useEffect(() => {
    let active = true;
    loadPublicMarketingBundle().then((bundle) => {
      if (active) setPricing(bundle.pricing);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (status === "success") {
      document.body.dataset.enrollmentSuccess = "true";
    } else {
      delete document.body.dataset.enrollmentSuccess;
    }
    return () => {
      delete document.body.dataset.enrollmentSuccess;
    };
  }, [status]);

  useEffect(() => {
    trackEvent("enrollment_form_viewed", {
      initial_track: initialTrack || undefined,
      initial_subject: initialSubject?.id ?? undefined,
    });
  }, []);

  useEffect(() => {
    if (status === "success") return;
    const payload: EnrollmentDraftPayload = {
      step,
      stepTitle: steps[step]?.title ?? "",
      role,
      preferredLanguage,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
      // One draft entry per program, matching what will be submitted.
      students: students.flatMap((student) =>
        student.programs.map((program) => {
          const subject = subjectFor(program.subjectId);
          return {
            name: student.name,
            age: student.age,
            gender: student.gender,
            subject: subject?.label ?? "",
            level: program.level,
            classType: program.classType,
            hoursPerWeek: program.hoursPerWeek,
            preferredDays: program.preferredDays,
          };
        }),
      ),
      contact: {
        email: contact.email,
        phoneNumber: contact.phoneNumber,
        whatsAppNumber: contact.whatsAppNumber,
        parentName: contact.parentName,
        city: contact.city,
        countryName: contact.countryName,
      },
    };
    if (!draftHasSignal(payload)) return;
    const timer = setTimeout(() => {
      void saveEnrollmentDraft(payload);
    }, 1500);
    return () => clearTimeout(timer);
  }, [step, role, students, contact, preferredLanguage, status]);

  const isParentGuardian = role === "Parent" || role === "Guardian";
  const primaryStudent = students[0];
  const activeStudent = students[activeStudentIndex] ?? primaryStudent;
  const primarySubject = subjectFor(primaryStudent.programs[0]?.subjectId ?? "");
  // One line per student per program: each is scheduled and staffed separately.
  const summaryLines = students.flatMap((student, index) =>
    student.programs.map((program) => {
      const subject = subjectFor(program.subjectId);
      return {
        title: student.name.trim() || t("Student {number}", { number: index + 1 }),
        // Program and hours only — the monthly figure is settled with the family.
        detail: `${subject ? subjectDisplayName(t, subject.shortLabel) : "—"} · ${t("{hours} hrs/wk", { hours: program.hoursPerWeek })}`,
      };
    }),
  );
  const totalHours = students.reduce(
    (sum, student) => sum + student.programs.reduce((inner, program) => inner + program.hoursPerWeek, 0),
    0,
  );
  const programStudents = applyProgramToAll || students.length === 1 ? [primaryStudent] : students;
  const stepOneIncomplete = step === 1 && students.some((student) => !student.name.trim() || !student.age.trim());
  const stepTwoIncomplete = step === 2 && (
    !preferredLanguage ||
    programStudents.some((student) =>
      student.programs.some((program) => {
        const subject = subjectFor(program.subjectId);
        if (!subject) return true;
        if (subject.id === "languages" && !program.specificLanguage) return true;
        if (!program.level || !program.classType) return true;
        // Continue is blocked while hours and sessions disagree.
        return !hoursMatchSessions(program.hoursPerWeek, program.sessionsPerWeek, program.sessionMinutes);
      }),
    )
  );
  const stepThreeIncomplete =
    step === 3 &&
    students.some((student) =>
      student.programs.some(
        (program) =>
          program.preferredDays.length === 0 ||
          !blockById(program.timeOfDayPreference) ||
          !sessionFitsBlock(blockById(program.timeOfDayPreference), program.sessionMinutes),
      ),
    );
  const submitDisabled = status === "saving" || (step === 0 && !role) || stepOneIncomplete || stepTwoIncomplete || stepThreeIncomplete;

  const updateContact = (name: string, value: string) => {
    setContact((current) => ({ ...current, [name]: value }));
  };

  const updateStudent = (index: number, patch: Partial<StudentDraft>) => {
    setStudents((current) => current.map((student, studentIndex) => {
      if (studentIndex !== index) return student;
      return { ...student, ...patch };
    }));
  };

  /**
   * Programs edited on student 0 are mirrored to every sibling while
   * "customise per student" is off, so switching it on can never reveal a
   * sibling that was never set up.
   */
  const updateProgram = (studentIndex: number, programIndex: number, patch: Partial<ProgramDraft>) => {
    setStudents((current) =>
      current.map((student, index) => {
        const mirrored = applyProgramToAll && studentIndex === 0;
        if (index !== studentIndex && !mirrored) return student;
        const programs = student.programs.map((program, pIndex) =>
          pIndex === programIndex ? { ...program, ...patch } : program,
        );
        return { ...student, programs };
      }),
    );
  };

  const setProgramSubject = (studentIndex: number, programIndex: number, subjectId: string) => {
    const subject = subjectFor(subjectId);
    updateProgram(studentIndex, programIndex, {
      subjectId,
      specificLanguage: "",
      level: "",
      // Group Classes only exist as a group, so the class type follows the track.
      classType: subject?.id === "group" ? "With Other Students" : "",
    });
  };

  const addProgram = (studentIndex: number) => {
    setStudents((current) =>
      current.map((student, index) => {
        const mirrored = applyProgramToAll && studentIndex === 0;
        if (index !== studentIndex && !mirrored) return student;
        const template = student.programs[0];
        return {
          ...student,
          programs: [...student.programs, makeProgramDraft(template?.subjectId ?? "islamic", 1)],
        };
      }),
    );
  };

  const removeProgram = (studentIndex: number, programIndex: number) => {
    setStudents((current) =>
      current.map((student, index) => {
        const mirrored = applyProgramToAll && studentIndex === 0;
        if (index !== studentIndex && !mirrored) return student;
        if (student.programs.length <= 1) return student;
        return { ...student, programs: student.programs.filter((_, i) => i !== programIndex) };
      }),
    );
  };

  const addStudent = () => {
    setStudents((current) => {
      // A new sibling starts from student 0's programs so the two are already
      // in step; nothing is discarded when the toggle is switched on.
      const template = current[0];
      const next = [
        ...current,
        {
          name: "",
          age: "",
          gender: "",
          programs: template.programs.map((program) => ({
            ...program,
            preferredDays: [...program.preferredDays],
          })),
        },
      ];
      setActiveStudentIndex((currentIndex) => Math.min(currentIndex, next.length - 1));
      return next;
    });
  };

  const removeLastStudent = () => {
    setStudents((current) => {
      if (current.length <= 1) return current;
      const next = current.slice(0, -1);
      setActiveStudentIndex(Math.min(activeStudentIndex, next.length - 1));
      return next;
    });
  };

  const toggleDay = (studentIndex: number, programIndex: number, day: string) => {
    const program = students[studentIndex]?.programs[programIndex];
    if (!program) return;
    const nextDays = program.preferredDays.includes(day)
      ? program.preferredDays.filter((item) => item !== day)
      : [...program.preferredDays, day];
    updateProgram(studentIndex, programIndex, { preferredDays: nextDays });
  };

  async function onParentLookup() {
    const identifier = parentIdentifier.trim();
    if (!identifier) {
      setParentLookupMessage(t("Please enter an email or kiosque code to link account."));
      return;
    }
    setCheckingParent(true);
    setParentLookupMessage("");
    try {
      const result = await checkParentIdentity(identifier);
      if (result.found) {
        const parent = result as LinkedParent & { found: boolean };
        setLinkedParent(parent);
        const fullName = [parent.firstName, parent.lastName].filter(Boolean).join(" ").trim();
        setContact((current) => ({
          ...current,
          parentName: fullName || current.parentName,
          email: parent.email || current.email,
          phoneNumber: parent.phone || current.phoneNumber,
        }));
        setParentLookupMessage(t("Account linked successfully."));
      } else {
        setParentLookupMessage(t("No parent account found with that email or kiosque code."));
      }
    } catch {
      setParentLookupMessage(t("Could not verify account right now. Please try again."));
    } finally {
      setCheckingParent(false);
    }
  }

  function validateStep(form: HTMLFormElement) {
    setError("");
    if (!form.reportValidity()) return false;
    if (step === 0 && !role) return fail(t("Please select who you are (Student, Parent, or Guardian)."));
    if (step === 1) {
      const missingIndex = students.findIndex((student) => !student.name.trim());
      if (missingIndex >= 0) return fail(t("Please enter name for Student {number}.", { number: missingIndex + 1 }));
    }
    if (step === 2) {
      for (let index = 0; index < students.length; index += 1) {
        const student = students[index];
        const who = student.name.trim() || t("Student {number}", { number: index + 1 });
        for (let p = 0; p < student.programs.length; p += 1) {
          const program = student.programs[p];
          const which = student.programs.length > 1 ? t("{who}, program {number}", { who, number: p + 1 }) : who;
          const subject = subjectFor(program.subjectId);
          if (!subject) return fail(t("Please select a program for {which}.", { which }));
          if (subject.id === "languages" && !program.specificLanguage) {
            return fail(t("Please select a specific language for {which}.", { which }));
          }
          if (!program.level) return fail(t("Please select a level for {which}.", { which }));
          if (!program.classType) return fail(t("Please select a class type for {which}.", { which }));
          if (!hoursMatchSessions(program.hoursPerWeek, program.sessionsPerWeek, program.sessionMinutes)) {
            return fail(t("{which}: sessions and weekly hours don't match yet.", { which }));
          }
        }
      }
    }
    if (step === 3) {
      for (let index = 0; index < students.length; index += 1) {
        const student = students[index];
        const who = student.name.trim() || t("Student {number}", { number: index + 1 });
        for (let p = 0; p < student.programs.length; p += 1) {
          const program = student.programs[p];
          const which = student.programs.length > 1 ? t("{who}, program {number}", { who, number: p + 1 }) : who;
          if (program.preferredDays.length === 0) return fail(t("{which}: please select at least one preferred day.", { which }));
          const block = blockById(program.timeOfDayPreference);
          if (!block) return fail(t("{which}: please choose a part of the day.", { which }));
          if (!sessionFitsBlock(block, program.sessionMinutes)) {
            return fail(
              t("{which}: a {duration} session doesn't fit inside {block}.", {
                which,
                duration: t(sessionLabel(program.sessionMinutes)),
                block: t(block.label).toLowerCase(),
              }),
            );
          }
        }
      }
    }
    if (step === 4) {
      if (isParentGuardian && !linkedParent && !contact.parentName.trim()) {
        return fail(t("Please enter the parent or guardian name."));
      }
    }
    return true;
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!validateStep(form)) return;
    if (step < 4) {
      trackEvent("enrollment_step_completed", { step, step_title: steps[step]?.title });
      if (step === 0) setActiveStudentIndex(0);
      setStep((current) => current + 1);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    setStatus("saving");
    try {
      await submitEnrollment({
        role,
        guardianId: linkedParent?.userId,
        parentName: contact.parentName,
        email: contact.email,
        phoneNumber: contact.phoneNumber,
        countryCode: contact.countryCode,
        countryName: contact.countryName,
        city: contact.city,
        whatsAppNumber: contact.whatsAppNumber,
        preferredLanguage,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
        schedulingNotes: contact.schedulingNotes,
        sourceDraftId: currentEnrollmentDraftId(),
        pricingPlanId: primarySubject ? legacyPlanForTrack(primarySubject.trackId) : undefined,
        pricingPlanLabel: primarySubject ? pricingLabelForTrack(primarySubject.trackId) : undefined,
        trackId: primarySubject?.trackId ?? "tutoring",
        hoursPerWeek: primaryStudent.programs[0]?.hoursPerWeek ?? 1,
        pricingPlans: pricing.plans,
        // One enrollment per student per program. Each needs its own teacher,
        // its own broadcast and its own schedule, and every reader downstream
        // already expects exactly one program per enrollment.
        students: students.flatMap((student) =>
          student.programs.map((program) => {
            const subject = subjectFor(program.subjectId);
            return {
              name: student.name,
              age: student.age,
              gender: student.gender,
              subject: subject?.subject ?? "",
              specificLanguage: subject?.id === "languages" ? program.specificLanguage : undefined,
              level: program.level,
              classType: program.classType,
              sessionDuration: sessionLabel(program.sessionMinutes),
              sessionMinutes: program.sessionMinutes,
              sessionsPerWeek: program.sessionsPerWeek,
              hoursPerWeek: program.hoursPerWeek,
              timeOfDayPreference: program.timeOfDayPreference,
              preferredDays: program.preferredDays,
              trackId: subject?.trackId ?? "tutoring",
            };
          }),
        ),
      });
      trackEvent("enrollment_submitted", {
        students: students.length,
        programs: students.reduce((sum, student) => sum + student.programs.length, 0),
        track: primarySubject?.trackId ?? "tutoring",
        role,
      });
      void completeEnrollmentDraft();
      setStatus("success");
    } catch {
      trackEvent("enrollment_submit_failed", { step });
      setStatus("error");
    }
  }

  function fail(message: string) {
    setError(message);
    return false;
  }

  if (status === "success") {
    return (
      <section className="flex min-h-screen items-center justify-center bg-white px-8 py-12 text-center">
        <div className="flex max-w-[760px] flex-col items-center">
          <div className="rounded-full bg-[#10B981]/10 p-6">
            <CheckCircle2 size={80} className="text-[#10B981]" strokeWidth={2.4} />
          </div>
          <h1 className="mt-8 text-[32px] font-extrabold leading-tight text-[#111827]">{t("Request Received")}</h1>
          <p className="mt-4 text-lg leading-[1.6] text-[#6B7280]">{t("Thank You For Your Interest In")}</p>
          <Link href="/" className="alluwal-button alluwal-button-primary mt-12 min-h-[52px] px-8 text-base font-semibold">
            {t("Back To Home")}
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section className="bg-[#F8FAFC] px-2 py-2 md:px-3">
      <div className="mx-auto flex min-h-[calc(100vh-104px)] max-w-[640px] flex-col">
        <StepBar currentStep={step} />
        <form onSubmit={onSubmit} className="mt-1 flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl bg-white shadow-sm">
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 md:px-4">
            {step === 0 ? (
              <StepCard title={t("Who's enrolling")} subtitle={t("Student, parent, or guardian — and how many children if applicable.")}>
                <div className="grid gap-1.5">
                  {roles.map(({ value, title, subtitle, icon: Icon }) => (
                    <button
                      key={value}
                      type="button"
                      className={`flex w-full items-center gap-3 rounded-xl border px-3.5 py-3 text-left transition ${
                        role === value ? "border-[#4F46E5] bg-[#EEF2FF]" : "border-[#E2E8F0] bg-[#F8FAFC]"
                      }`}
                      onClick={() => setRole(value)}
                    >
                      <Icon size={22} className={role === value ? "text-[#4338CA]" : "text-slate-500"} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-bold text-slate-900">{t(title)}</span>
                        <span className="mt-0.5 block text-[11px] leading-4 text-slate-500">{t(subtitle)}</span>
                      </span>
                      {role === value ? <CheckCircle2 size={20} className="text-[#4F46E5]" /> : null}
                    </button>
                  ))}
                </div>

                {isParentGuardian ? (
                  <div className="mt-2 rounded-xl border border-[#BFDBFE] bg-[#F0F9FF] px-3.5 py-3">
                    <div className="flex items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] font-bold text-slate-900">{t("Children")}</p>
                        <p className="text-[11px] leading-4 text-slate-500">{t("You can add multiple students in this enrollment.")}</p>
                      </div>
                      <button
                        type="button"
                        aria-label={t("Remove student")}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-full text-slate-500 disabled:text-slate-300"
                        onClick={removeLastStudent}
                        disabled={students.length <= 1}
                      >
                        <MinusCircle size={22} />
                      </button>
                      <span className="w-7 text-center text-xl font-black text-slate-900">{students.length}</span>
                      <button
                        type="button"
                        aria-label={t("Add student")}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-full text-slate-600"
                        onClick={addStudent}
                      >
                        <PlusCircle size={22} />
                      </button>
                    </div>
                  </div>
                ) : null}

                {isParentGuardian ? (
                  <ParentLookup
                    identifier={parentIdentifier}
                    onIdentifierChange={setParentIdentifier}
                    onLookup={onParentLookup}
                    checking={checkingParent}
                    linkedParent={linkedParent}
                    message={parentLookupMessage}
                    onUnlink={() => {
                      setLinkedParent(null);
                      setParentIdentifier("");
                      setParentLookupMessage("");
                    }}
                  />
                ) : null}
              </StepCard>
            ) : null}

            {step === 1 ? (
              <StepCard
                title={isParentGuardian ? t("Student's Information") : t("Your Information")}
                subtitle={t("Names, ages, and genders for each learner.")}
              >
                {students.length > 1 ? (
                  <StudentTabs
                    students={students}
                    activeIndex={activeStudentIndex}
                    onSelect={setActiveStudentIndex}
                  />
                ) : null}
                <StudentProfileFields
                  student={activeStudent}
                  index={activeStudentIndex}
                  isSelfEnrollment={!isParentGuardian}
                  onChange={(patch) => updateStudent(activeStudentIndex, patch)}
                />
                <div className="mt-4 rounded-xl border border-[#BAE6FD] bg-[#F0F9FF] px-3.5 py-3">
                  <p className="text-[12px] font-bold text-slate-900">{t("Stay in touch while you apply (optional)")}</p>
                  <p className="mt-0.5 text-[11px] leading-4 text-slate-500">
                    {t("Leave an email or WhatsApp number and our team can help you finish enrolling if you get interrupted.")}
                  </p>
                  <div className="mt-2.5 grid gap-3 sm:grid-cols-2">
                    <IconField
                      label={t("Email")}
                      name="earlyEmail"
                      value={contact.email}
                      placeholder={t("your@email.com")}
                      icon={<Mail size={17} />}
                      onChange={(value) => updateContact("email", value)}
                      type="email"
                    />
                    <IconField
                      label={t("WhatsApp / phone")}
                      name="earlyWhatsApp"
                      value={contact.whatsAppNumber}
                      placeholder="+1 555 000 0000"
                      icon={<Phone size={17} />}
                      onChange={(value) => updateContact("whatsAppNumber", value)}
                    />
                  </div>
                </div>
              </StepCard>
            ) : null}

            {step === 2 ? (
              <StepCard title={t("Program Details")} subtitle={students.length > 1 && !applyProgramToAll ? t("Each student can have a separate program and hours.") : t("Choose a program track, class preferences, and weekly hours.")}>
                {isParentGuardian && students.length > 1 ? (
                  <label className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-bold text-slate-800">
                    {t("Customize per student")}
                    <input
                      type="checkbox"
                      checked={!applyProgramToAll}
                      onChange={(event) => setApplyProgramToAll(!event.target.checked)}
                      className="h-5 w-5 accent-[#4F46E5]"
                    />
                  </label>
                ) : null}
                {(() => {
                  const editingIndex = applyProgramToAll || students.length === 1 ? 0 : activeStudentIndex;
                  const student = students[editingIndex] ?? primaryStudent;
                  const scope =
                    applyProgramToAll && students.length > 1
                      ? t("All children")
                      : students.length > 1
                        ? student.name.trim() || t("Student {number}", { number: editingIndex + 1 })
                        : "";
                  const addProgramName = applyProgramToAll && students.length > 1 ? "" : scope || student.name.trim();
                  return (
                    <div className="grid gap-3">
                      {!applyProgramToAll && students.length > 1 ? (
                        <StudentTabs students={students} activeIndex={activeStudentIndex} onSelect={setActiveStudentIndex} />
                      ) : null}
                      {scope ? <p className="text-sm font-black text-slate-900">{scope}</p> : null}
                      {student.programs.map((program, programIndex) => (
                        <ProgramEditor
                          key={programIndex}
                          program={program}
                          studentIndex={editingIndex}
                          programIndex={programIndex}
                          programCount={student.programs.length}
                          onSubjectChange={(subjectId) => setProgramSubject(editingIndex, programIndex, subjectId)}
                          onProgramChange={(patch) => updateProgram(editingIndex, programIndex, patch)}
                          onRemove={() => removeProgram(editingIndex, programIndex)}
                          preferredLanguage={preferredLanguage}
                          onPreferredLanguageChange={setPreferredLanguage}
                          pricingPlans={pricing.plans}
                        />
                      ))}
                      <button
                        type="button"
                        onClick={() => addProgram(editingIndex)}
                        className="w-full rounded-lg border-[1.5px] border-dashed border-[#BFDBFE] bg-[#FAFBFC] px-3 py-2.5 text-[11px] font-semibold text-[#3B82F6] hover:bg-[#EFF6FF]"
                      >
                        {addProgramName
                          ? t("+ Add another program for {name}", { name: addProgramName })
                          : applyProgramToAll && students.length > 1
                            ? t("+ Add another program for All children")
                            : t("+ Add another program for this student")}
                      </button>
                    </div>
                  );
                })()}
              </StepCard>
            ) : null}

            {step === 3 ? (
              <StepCard title={t("Schedule Preferences")} subtitle={t("Choose the days and the part of the day that suit you. We confirm exact times with you afterwards.")}>
                {students.length > 1 ? (
                  <StudentTabs students={students} activeIndex={activeStudentIndex} onSelect={setActiveStudentIndex} />
                ) : null}
                <div className="grid gap-3">
                  {activeStudent.programs.map((program, programIndex) => (
                    <ScheduleEditor
                      key={programIndex}
                      program={program}
                      studentName={activeStudent.name}
                      onProgramChange={(patch) => updateProgram(activeStudentIndex, programIndex, patch)}
                      onDayToggle={(day) => toggleDay(activeStudentIndex, programIndex, day)}
                    />
                  ))}
                </div>
              </StepCard>
            ) : null}

            {step === 4 ? (
              <StepCard title={t("Contact & review")} subtitle={t("Review your selections, enter contact details, then submit.")} centerHeader>
                <ReviewPanel
                  students={students}
                  onEditStep={setStep}
                />
                <ContactPanel
                  isParentGuardian={isParentGuardian}
                  linkedParent={linkedParent}
                  contact={contact}
                  onChange={updateContact}
                />
              </StepCard>
            ) : null}

            {error ? <p className="mt-3 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700">{error}</p> : null}
            {status === "error" ? <p className="mt-3 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700">{t("We could not submit the enrollment request. Please try again.")}</p> : null}
            {step <= 3 ? (
              <div className="mt-2">
                {step >= 1 ? (
                  <EnrollmentInlineSummary
                    students={students.length}
                    totalHours={totalHours}
                  />
                ) : null}
                {step >= 2 ? <EnrollmentSelectionSummary lines={summaryLines} /> : null}
                <EnrollmentActions
                  step={step}
                  status={status}
                  disabled={submitDisabled}
                  onPrevious={() => setStep((current) => current - 1)}
                />
              </div>
            ) : null}
            {step === 4 ? (
              <div className="mt-3">
                <EnrollmentActions
                  step={step}
                  status={status}
                  disabled={submitDisabled}
                  onPrevious={() => setStep((current) => current - 1)}
                />
              </div>
            ) : null}
          </div>
        </form>
      </div>
    </section>
  );
}

function StepBar({ currentStep }: { currentStep: number }) {
  const t = usePublicT();
  return (
    <div className="overflow-x-auto bg-gradient-to-r from-[#0F172A] to-[#1E293B] px-2 py-1.5">
      <div className="flex min-w-max items-center justify-center">
        {steps.map(({ title, icon: Icon }, index) => {
          const complete = index < currentStep;
          const current = index === currentStep;
          return (
            <div key={title} className="flex items-center">
              {index > 0 ? <span className={`mx-1 h-0.5 w-6 rounded ${index <= currentStep ? "bg-emerald-500" : "bg-slate-700"}`} /> : null}
              <div className="flex min-w-[68px] flex-col items-center px-1">
                <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-bold ${
                  complete ? "bg-emerald-500 text-white" : current ? "bg-amber-500 text-white shadow" : "bg-slate-700 text-slate-400"
                }`}>
                  {complete ? <Check size={13} /> : current ? <Icon size={13} /> : index + 1}
                </span>
                <span className={`mt-0.5 whitespace-nowrap text-[8.5px] ${current ? "font-bold text-white" : "text-slate-400"}`}>{t(title)}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function EnrollmentActions({
  step,
  status,
  disabled,
  onPrevious,
}: {
  step: number;
  status: Status;
  disabled: boolean;
  onPrevious: () => void;
}) {
  const t = usePublicT();
  const isFirstStep = step === 0;
  const compactActions = step <= 4;
  const isFinalStep = step >= 4;
  const previousLabel = step <= 4 ? t("Back") : t("Previous");
  const actionLabel = status === "saving" ? t("Submitting...") : isFinalStep ? t("Submit Request") : t("Continue");

  return (
    <div className={`flex items-center gap-3 ${compactActions ? "justify-start" : "justify-between"}`}>
      {isFirstStep ? null : (
        <button type="button" className="alluwal-button alluwal-button-light min-h-[42px]" onClick={onPrevious}>
          <ChevronLeft size={18} />
          {previousLabel}
        </button>
      )}
      <button
        type="submit"
        className={`alluwal-button min-h-[42px] min-w-[160px] ${isFirstStep ? "w-full md:w-auto" : ""} ${
          disabled
            ? "cursor-not-allowed bg-[#CBD5E1] text-[#94A3B8] shadow-none hover:translate-y-0"
            : "alluwal-button-primary"
        }`}
        disabled={disabled}
      >
        {actionLabel}
        {isFinalStep ? <Send size={18} /> : <ChevronRight size={18} />}
      </button>
    </div>
  );
}

function EnrollmentInlineSummary({ students, totalHours }: { students: number; totalHours: number }) {
  const t = usePublicT();
  return (
    <div className="mb-2 border-t border-slate-200 pt-2">
      <div className="flex items-center justify-between text-[11px] text-slate-500">
        <span>{students > 1 ? t("{count} students", { count: students }) : t("{count} student", { count: students })} · {t("{hours} hrs/wk", { hours: totalHours })}</span>
        <span className="h-0.5 w-3 rounded bg-emerald-500" aria-hidden="true" />
      </div>
    </div>
  );
}

function EnrollmentSelectionSummary({ lines }: { lines: { title: string; detail: string }[] }) {
  const t = usePublicT();
  return (
    <div className="mb-2 rounded-t-md border-t border-slate-200 bg-[#F8FAFC] px-3 py-2">
      <p className="text-[11px] font-bold text-[#4F46E5]">{t("Your selections")}</p>
      <div className="mt-2 grid gap-1">
        {lines.map((line) => (
          <div key={line.title} className="text-[11px] leading-4">
            <p className="font-bold text-slate-900">{line.title}</p>
            <p className="text-slate-500">{line.detail}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function StepCard({
  title,
  subtitle,
  children,
  centerHeader = false,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
  centerHeader?: boolean;
}) {
  return (
    <div className={centerHeader ? "text-center" : undefined}>
      <h1 className="text-[14px] font-black leading-tight text-slate-900">{title}</h1>
      <p className="mt-0.5 text-[11px] leading-4 text-slate-500">{subtitle}</p>
      <span className={`mt-1.5 block h-0.5 w-7 rounded bg-[#2563EB] ${centerHeader ? "mx-auto" : ""}`} />
      <div className={`mt-1.5 ${centerHeader ? "text-left" : ""}`}>{children}</div>
    </div>
  );
}

function IconField({
  label,
  name,
  value,
  placeholder,
  icon,
  onChange,
  required,
  type = "text",
  min,
  max,
}: {
  label: string;
  name: string;
  value: string;
  placeholder: string;
  icon: React.ReactNode;
  onChange: (value: string) => void;
  required?: boolean;
  type?: string;
  min?: number;
  max?: number;
}) {
  return (
    <label className="grid gap-1.5">
      <span className="text-[12px] font-bold text-slate-700">{label}</span>
      <span className="flex min-h-[39px] items-center gap-3 rounded-xl border border-[#CBD5E1] bg-white px-3 text-slate-500 shadow-[0_1px_3px_rgba(15,23,42,0.03)] focus-within:border-[#3B82F6] focus-within:ring-2 focus-within:ring-blue-100">
        <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center text-[#64748B]">{icon}</span>
        <input
          name={name}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          required={required}
          type={type}
          min={min}
          max={max}
          placeholder={placeholder}
          className="min-h-[37px] flex-1 border-0 bg-transparent p-0 text-[13px] font-medium text-slate-900 outline-none placeholder:text-[#94A3B8]"
        />
      </span>
    </label>
  );
}

function GenderSegment({ name, value, onChange }: { name: string; value: string; onChange: (value: string) => void }) {
  const t = usePublicT();
  const options = [
    { value: "Male", icon: Mars },
    { value: "Female", icon: Venus },
  ] as const;

  return (
    <div className="grid gap-1.5">
      <p className="text-[12px] font-bold text-slate-700">{t("Gender")}</p>
      <input type="hidden" name={name} value={value} />
      <div className="inline-flex w-fit overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#FAFBFC] shadow-[0_1px_4px_rgba(15,23,42,0.02)]">
        {options.map(({ value: optionValue, icon: Icon }, index) => {
          const selected = value === optionValue;
          return (
            <button
              key={optionValue}
              type="button"
              aria-pressed={selected}
              className={`inline-flex min-h-[32px] items-center gap-2 px-4 text-[12px] font-semibold transition ${
                selected ? "bg-[#3B82F6] text-white" : "bg-white text-slate-500 hover:bg-slate-50"
              } ${index > 0 ? "border-l border-[#E2E8F0]" : ""}`}
              onClick={() => onChange(selected ? "" : optionValue)}
            >
              <Icon size={14} />
              {t(optionValue)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Three stacked cards, each with the sentence that explains it.
 *
 * These were a horizontal segmented control, which put "With other students on
 * the platform" into a column narrow enough to wrap onto five lines on a phone
 * — and this form is mostly filled in on phones. Stacking also gives each
 * option room for its hint, which is the part that actually tells a parent
 * whether their child will be alone with the teacher.
 */
function ProgramClassTypeSegment({
  name,
  value,
  onChange,
}: {
  name: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const t = usePublicT();
  return (
    <div className="grid gap-1.5">
      <p className="text-[11px] font-semibold text-slate-700">{t("Class Type")}</p>
      <input type="hidden" name={name} value={value} />
      <div className="grid gap-1.5">
        {classTypes.map(({ value: optionValue, label, hint, icon: Icon }) => {
          const selected = value === optionValue;
          return (
            <button
              key={optionValue}
              type="button"
              aria-pressed={selected}
              onClick={() => onChange(selected ? "" : optionValue)}
              className={`flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left transition ${
                selected
                  ? "border-2 border-[#4F46E5] bg-[#EEF2FF]"
                  : "border-[1.5px] border-[#E2E8F0] bg-[#FAFBFC] hover:bg-slate-50"
              }`}
            >
              <Icon size={15} className={`mt-px shrink-0 ${selected ? "text-[#4F46E5]" : "text-[#64748B]"}`} />
              <span className="min-w-0">
                <span className={`block text-[11px] font-semibold ${selected ? "text-[#4F46E5]" : "text-[#475569]"}`}>
                  {t(label)}
                </span>
                <span className="mt-0.5 block text-[10px] font-medium leading-[1.25] text-[#64748B]">{t(hint)}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ParentLookup({
  identifier,
  onIdentifierChange,
  onLookup,
  checking,
  linkedParent,
  message,
  onUnlink,
}: {
  identifier: string;
  onIdentifierChange: (value: string) => void;
  onLookup: () => void;
  checking: boolean;
  linkedParent: LinkedParent | null;
  message: string;
  onUnlink: () => void;
}) {
  const t = usePublicT();
  return (
    <div className={`mt-3 rounded-2xl border p-4 ${linkedParent ? "border-emerald-200 bg-emerald-50" : "border-blue-100 bg-blue-50"}`}>
      <div className="flex items-start gap-3">
        <span className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${linkedParent ? "bg-emerald-100 text-emerald-700" : "bg-blue-100 text-blue-700"}`}>
          {linkedParent ? <CheckCircle2 size={20} /> : <Link2 size={20} />}
        </span>
        <div className="min-w-0 flex-1">
          <p className={`text-sm font-bold ${linkedParent ? "text-emerald-800" : "text-blue-900"}`}>{linkedParent ? t("Account linked") : t("Already have a child enrolled?")}</p>
          <p className="mt-0.5 text-[11px] leading-4 text-slate-500">{t("Link your account to manage all students together.")}</p>
        </div>
      </div>
      {linkedParent ? (
        <div className="mt-3 flex items-center justify-between rounded-xl bg-white p-3 text-sm">
          <span className="font-bold text-slate-900">{[linkedParent.firstName, linkedParent.lastName].filter(Boolean).join(" ") || linkedParent.email || t("Linked parent")}</span>
          <button type="button" className="text-xs font-bold text-slate-500" onClick={onUnlink}>{t("Unlink")}</button>
        </div>
      ) : (
        <div className="mt-3 flex gap-2">
          <input
            value={identifier}
            onChange={(event) => onIdentifierChange(event.target.value)}
            className="field-input min-h-[42px] flex-1"
            placeholder={t("Email or kiosque code")}
            aria-label={t("Parent email or kiosque code")}
          />
          <button type="button" className="alluwal-button alluwal-button-primary min-h-[42px]" onClick={onLookup} disabled={checking}>
            {checking ? t("Checking...") : t("Link|verb")}
          </button>
        </div>
      )}
      {message ? <p className="mt-2 text-xs font-semibold text-slate-600">{message}</p> : null}
    </div>
  );
}

function StudentTabs({ students, activeIndex, onSelect }: { students: StudentDraft[]; activeIndex: number; onSelect: (index: number) => void }) {
  const t = usePublicT();
  return (
    <div className="mb-3 flex gap-2 overflow-x-auto pb-1">
      {students.map((student, index) => (
        <button
          key={index}
          type="button"
          className={`inline-flex shrink-0 items-center rounded-full border px-3 py-2 text-xs font-black ${
            activeIndex === index ? "border-[#4F46E5] bg-[#EEF2FF] text-[#4338CA]" : "border-slate-200 bg-white text-slate-600"
          }`}
          onClick={() => onSelect(index)}
        >
          {student.name || t("Student {number}", { number: index + 1 })}
        </button>
      ))}
    </div>
  );
}

function StudentProfileFields({
  student,
  index,
  isSelfEnrollment,
  onChange,
}: {
  student: StudentDraft;
  index: number;
  isSelfEnrollment: boolean;
  onChange: (patch: Partial<StudentDraft>) => void;
}) {
  const t = usePublicT();
  const nameLabel = isSelfEnrollment && index === 0 ? t("Full Name") : t("Student {number} name", { number: index + 1 });
  const namePlaceholder = isSelfEnrollment && index === 0 ? t("Enter your full name") : t("Student {number} full name", { number: index + 1 });

  return (
    <div className="grid gap-4">
      <IconField
        label={nameLabel}
        name={index === 0 ? "name" : `student${index + 1}Name`}
        value={student.name}
        placeholder={namePlaceholder}
        icon={<UserRound size={17} />}
        onChange={(value) => onChange({ name: value })}
        required
      />
      <div className="grid items-start gap-3 sm:grid-cols-[1fr_1fr]">
        <IconField
          label={t("Age")}
          name={index === 0 ? "age" : `student${index + 1}Age`}
          value={student.age}
          placeholder={t("Years")}
          icon={<Cake size={17} />}
          onChange={(value) => onChange({ age: value })}
          required
          type="number"
          min={1}
          max={99}
        />
        <GenderSegment
          name={index === 0 ? "gender" : `student${index + 1}Gender`}
          value={student.gender}
          onChange={(value) => onChange({ gender: value })}
        />
      </div>
    </div>
  );
}

function ProgramEditor({
  program,
  studentIndex,
  programIndex,
  programCount,
  onSubjectChange,
  onProgramChange,
  onRemove,
  preferredLanguage,
  onPreferredLanguageChange,
  pricingPlans,
}: {
  program: ProgramDraft;
  studentIndex: number;
  programIndex: number;
  programCount: number;
  onSubjectChange: (subjectId: string) => void;
  onProgramChange: (patch: Partial<ProgramDraft>) => void;
  onRemove: () => void;
  preferredLanguage: string;
  onPreferredLanguageChange: (value: string) => void;
  pricingPlans: PricingPlans;
}) {
  const t = usePublicT();
  const subject = subjectFor(program.subjectId);
  const levels = levelsForSubject(subject?.id ?? "");
  const selectedTrackId = subject?.trackId ?? "";
  // Field names must stay unique across every student and program on the page.
  const fieldName = (base: string) =>
    studentIndex === 0 && programIndex === 0
      ? base
      : `student${studentIndex + 1}Program${programIndex + 1}${base[0].toUpperCase()}${base.slice(1)}`;

  return (
    <div className="overflow-hidden rounded-lg border-[1.5px] border-[#E2E8F0]">
      <div className="flex items-center gap-2 border-b-[1.5px] border-[#E2E8F0] bg-[#FAFBFC] px-2.5 py-2">
        <p className="text-[11px] font-bold text-slate-800">
          {programCount > 1 ? t("Program {number}", { number: programIndex + 1 }) : t("Program details")}
        </p>
        <span className="flex-1" />
        <span className="text-[10px] font-medium text-[#64748B]">
          {program.sessionsPerWeek} × {t(sessionLabel(program.sessionMinutes))} · {t("{hours} hrs/wk", { hours: program.hoursPerWeek })}
        </span>
        {programCount > 1 ? (
          <button
            type="button"
            onClick={onRemove}
            aria-label={t("Remove program {number}", { number: programIndex + 1 })}
            className="grid h-6 w-6 shrink-0 place-items-center rounded text-[#94A3B8] hover:bg-[#FEE2E2] hover:text-[#DC2626]"
          >
            <Trash2 size={14} />
          </button>
        ) : null}
      </div>

      <div className="grid gap-4 p-3">
        <EnrollmentSubCard title={t("1. Choose a Program")}>
          <p className="mb-2 text-[11px] font-semibold text-slate-700">{t("Select a learning track")}</p>
          <TrackSelector
            selectedTrackId={selectedTrackId}
            onTrackSelected={(trackId) => onSubjectChange(defaultSubjectIdForTrack(trackId))}
          />
        </EnrollmentSubCard>

        <EnrollmentSubCard title={t("2. Class Preferences")}>
          <div className="grid gap-3">
            {subject?.id === "languages" ? (
              <SelectField
                label={t("Specific Language")}
                name={fieldName("specificLanguage")}
                value={program.specificLanguage}
                onChange={(_, value) => onProgramChange({ specificLanguage: value })}
                options={africanLanguages.map((value) => ({ value, label: languageDisplayName(t, value) }))}
                required
              />
            ) : null}
            {subject ? (
              <SelectField
                label={subject.id === "after-school" ? t("Grade Level") : t("Proficiency Level")}
                name={fieldName("level")}
                value={program.level}
                onChange={(_, value) => onProgramChange({ level: value })}
                options={levels.map((value) => ({ value, label: t(value) }))}
                required
              />
            ) : null}
            <ProgramClassTypeSegment
              name={fieldName("classType")}
              value={program.classType}
              onChange={(value) => onProgramChange({ classType: value })}
            />
            {/* One language for the whole family — it is how we speak to them,
                not a property of any single class. */}
            {studentIndex === 0 && programIndex === 0 ? (
              <SelectField
                label={t("Preferred Language")}
                name="preferredLanguage"
                value={preferredLanguage}
                onChange={(_, value) => onPreferredLanguageChange(value)}
                options={languages.map((value) => ({ value, label: languageDisplayName(t, value) }))}
                required
              />
            ) : null}
          </div>
        </EnrollmentSubCard>

        <EnrollmentSubCard title={t("3. Pricing & Hours")}>
          <SessionShapeFields program={program} onProgramChange={onProgramChange} />
          <HoursSummary program={program} trackId={subject?.trackId ?? ""} />
        </EnrollmentSubCard>
      </div>
    </div>
  );
}

/**
 * How long each class is, and how many a week. These used to be inferred from
 * weekly hours, which is what produced a single four-hour "slot" for a family
 * asking for 4 hrs/week. Asking directly is what makes the slot maths work.
 *
 * The two numbers are reconciled, never silently corrected: families reason
 * about price in hours per week, so we say what does not add up and offer the
 * fix rather than moving their number for them.
 */
function SessionShapeFields({
  program,
  onProgramChange,
}: {
  program: ProgramDraft;
  onProgramChange: (patch: Partial<ProgramDraft>) => void;
}) {
  const t = usePublicT();
  // Hours per week follow from these two answers. A family that picks 2-hour
  // classes four times a week has said "8 hours"; asking them to type it again
  // and then warning them when the numbers disagree was friction, not safety.
  const setShape = (sessionMinutes: number, sessionsPerWeek: number) =>
    onProgramChange({
      sessionMinutes,
      sessionsPerWeek,
      hoursPerWeek: clampHoursPerWeek(weeklyHoursFor(sessionsPerWeek, sessionMinutes)),
    });

  return (
    <div className="grid gap-2.5 pb-3">
      <div>
        <p className="mb-1.5 text-[13px] font-bold text-slate-800">{t("How long is each class?")}</p>
        <div className="flex flex-wrap gap-1.5">
          {SESSION_MINUTES.map((minutes) => {
            const selected = program.sessionMinutes === minutes;
            return (
              <button
                key={minutes}
                type="button"
                aria-pressed={selected}
                onClick={() => setShape(minutes, program.sessionsPerWeek)}
                className={`min-h-[32px] rounded-lg px-2.5 py-1.5 text-[12px] font-semibold transition ${
                  selected
                    ? "bg-gradient-to-r from-[#3B82F6] to-[#2563EB] text-white"
                    : "bg-[#F1F5F9] text-[#64748B] hover:bg-slate-200"
                }`}
              >
                {t(sessionLabel(minutes))}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <p className="mb-1.5 text-[13px] font-bold text-slate-800">{t("How many classes a week?")}</p>
        <div className="inline-flex items-center gap-3 rounded-lg border-[1.5px] border-[#E2E8F0] bg-[#FAFBFC] px-2.5 py-2">
          <button
            type="button"
            aria-label={t("Fewer classes per week")}
            onClick={() => setShape(program.sessionMinutes, Math.max(1, program.sessionsPerWeek - 1))}
            className="text-[#3B82F6] disabled:text-[#CBD5E1]"
            disabled={program.sessionsPerWeek <= 1}
          >
            <MinusCircle size={19} />
          </button>
          <span className="min-w-[1.5rem] text-center text-[13px] font-bold text-slate-800">
            {program.sessionsPerWeek}
          </span>
          <button
            type="button"
            aria-label={t("More classes per week")}
            onClick={() => setShape(program.sessionMinutes, Math.min(14, program.sessionsPerWeek + 1))}
            className="text-[#3B82F6] disabled:text-[#CBD5E1]"
            disabled={program.sessionsPerWeek >= 14}
          >
            <PlusCircle size={19} />
          </button>
        </div>
      </div>
    </div>
  );
}

function HoursSummary({
  program,
  trackId,
}: {
  program: ProgramDraft;
  trackId: string;
}) {
  const t = usePublicT();
  const hours = weeklyHoursFor(program.sessionsPerWeek, program.sessionMinutes);
  return (
    <div className="rounded-xl border border-slate-200 bg-[#FAFBFC] p-3">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[11px] font-bold text-slate-700">{t("Hours per week")}</span>
        <span className="text-sm font-black text-slate-900">
          {program.sessionsPerWeek} × {t(sessionLabel(program.sessionMinutes))} = {hours} {hours === 1 ? t("hr") : t("hrs")}
        </span>
      </div>
      {trackId ? (
        // No monthly total here. Rates are negotiated with the family, and a
        // hard number at this step reads as a bill and puts people off before
        // anyone has spoken to them.
        <p className="mt-2 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[10px] font-semibold text-slate-600">
          {t("We’ll confirm pricing with you after this — schedules and rates are flexible.")}
        </p>
      ) : null}
    </div>
  );
}

function EnrollmentSubCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-[0_2px_4px_rgba(15,23,42,0.02)]">
      <div className="border-b border-slate-200 bg-[#F8FAFC] px-4 py-3">
        <h2 className="text-sm font-bold text-slate-800">{title}</h2>
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

function TrackSelector({
  selectedTrackId,
  onTrackSelected,
}: {
  selectedTrackId: string;
  onTrackSelected: (trackId: string) => void;
}) {
  const t = usePublicT();
  return (
    <div className="flex flex-wrap gap-1.5">
      {trackOptions.map(({ id, title, icon: Icon }) => {
        const selected = selectedTrackId === id;
        const accessibleLabel = id === "islamic" ? "Religious Studies" : title;
        return (
          <button
            key={id}
            type="button"
            aria-label={t(accessibleLabel)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-bold transition ${
              selected
                ? "border-[#4F46E5] bg-gradient-to-r from-[#4F46E5] to-[#6366F1] text-white"
                : "border-slate-200 bg-[#F1F5F9] text-slate-700"
            }`}
            onClick={() => onTrackSelected(id)}
          >
            <Icon size={14} />
            {t(title)}
          </button>
        );
      })}
    </div>
  );
}

function ScheduleEditor({
  program,
  studentName,
  onProgramChange,
  onDayToggle,
}: {
  program: ProgramDraft;
  studentName: string;
  onProgramChange: (patch: Partial<ProgramDraft>) => void;
  onDayToggle: (day: string) => void;
}) {
  const t = usePublicT();
  const subject = subjectFor(program.subjectId);
  // Only this class type takes the timetable out of the family's hands.
  const placedInGroup = program.classType === "With Other Students";

  return (
    <div className="grid gap-3.5 rounded-lg border-[1.5px] border-[#E2E8F0] p-3">
      <div className="flex items-center gap-2">
        <span
          className="h-2.5 w-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: trackById(subject?.trackId ?? "")?.color ?? "#94A3B8" }}
        />
        <p className="min-w-0 flex-1 truncate text-[11px] font-bold text-slate-800">
          {subject ? subjectDisplayName(t, subject.shortLabel) : t("Program")}
        </p>
        <span className="shrink-0 rounded bg-[#EEF2FF] px-1.5 py-0.5 text-[10px] font-bold text-[#4338CA]">
          {program.sessionsPerWeek} × {t(sessionLabel(program.sessionMinutes))}
        </span>
      </div>

      {placedInGroup ? (
        <div className="flex items-start gap-2 rounded-lg border-[1.5px] border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-2">
          <Users size={15} className="mt-px shrink-0 text-[#1D4ED8]" />
          <div>
            <p className="text-[11px] font-semibold text-[#1D4ED8]">
              {studentName.trim()
                ? t("We'll place {name} in a group", { name: studentName.trim() })
                : t("We'll place this student in a group")}
            </p>
            <p className="mt-0.5 text-[10px] font-medium leading-[1.3] text-[#1E40AF]">
              {t("Group classes run on a set timetable. Tell us the days and part of the day that suit you and we'll find the closest group.")}
            </p>
          </div>
        </div>
      ) : null}

      <ChipGroup title={t("Which days work best?")} items={days} selected={program.preferredDays} onToggle={onDayToggle} />
      <TimeOfDayCards
        value={program.timeOfDayPreference}
        onChange={(value) => onProgramChange({ timeOfDayPreference: value })}
      />
      <ScheduleConfirmationLine program={program} />
    </div>
  );
}

/**
 * Replaces the slot grid parents used to pick from. They give a window; we say
 * back exactly what we will book inside it, or that the session cannot fit.
 */
function ScheduleConfirmationLine({ program }: { program: ProgramDraft }) {
  const t = usePublicT();
  const block = blockById(program.timeOfDayPreference);
  const sessionMinutes = program.sessionMinutes;
  const dayList = program.preferredDays.map((day) => t(day)).join(", ");

  if (!block || program.preferredDays.length === 0) return null;

  if (!sessionFitsBlock(block, sessionMinutes)) {
    return (
      <div className="flex items-start gap-2 rounded-lg border-[1.5px] border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-2">
        <AlertCircle size={15} className="mt-px shrink-0 text-[#B45309]" />
        <p className="text-[10px] font-medium leading-[1.3] text-[#92400E]">
          {t("A {duration} session doesn't fit inside {block} ({range}). Choose a shorter session or another part of the day.", {
            duration: t(sessionLabel(sessionMinutes)),
            block: t(block.label).toLowerCase(),
            range: blockRangeLabel(block),
          })}
        </p>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-2 rounded-lg border-[1.5px] border-[#E2E8F0] bg-[#FAFBFC] px-2.5 py-2">
      <Clock size={15} className="mt-px shrink-0 text-[#64748B]" />
      <p className="text-[10px] font-medium leading-[1.3] text-[#64748B]">
        {t("We'll book {count} × {duration} somewhere between {range} on {days}, and confirm the exact times with you.", {
          count: program.sessionsPerWeek,
          duration: t(sessionLabel(sessionMinutes)),
          range: blockRangeLabel(block),
          days: dayList,
        })}
      </p>
    </div>
  );
}

function ReviewPanel({
  students,
  onEditStep,
}: {
  students: StudentDraft[];
  onEditStep: (step: number) => void;
}) {
  const t = usePublicT();
  const enrollmentRows: [string, string][] = [];
  const scheduleRows: [string, string][] = [];
  const single = students.length === 1 && students[0].programs.length === 1;

  students.forEach((student, index) => {
    const who = student.name.trim() || t("Student {number}", { number: index + 1 });
    enrollmentRows.push([t("Student {number}", { number: index + 1 }), `${who}${student.age ? `, ${student.age}` : ""}`]);

    student.programs.forEach((program, programIndex) => {
      const subject = subjectFor(program.subjectId);
      // One row per program, named so two programs for the same child are
      // told apart at a glance.
      const label = student.programs.length > 1 ? t("{who} · program {number}", { who, number: programIndex + 1 }) : t("{who} program", { who });

      if (single) {
        if (subject) enrollmentRows.push([t("Program"), subjectDisplayName(t, subject.shortLabel)]);
        if (program.level) enrollmentRows.push([t("Level"), t(program.level)]);
        if (program.classType) enrollmentRows.push([t("Format"), t(classTypeReviewLabel(program.classType))]);
        if (program.hoursPerWeek > 0) enrollmentRows.push([t("Hours/week"), `${program.hoursPerWeek}h`]);
      } else {
        enrollmentRows.push([
          label,
          `${subject ? subjectDisplayName(t, subject.shortLabel) : t("Program?")} · ${t(program.level) || "—"} · ${t(classTypeReviewLabel(program.classType)) || "—"} · ${program.hoursPerWeek}h`,
        ]);
      }

      const prefix = single ? "" : `${label} — `;
      if (program.preferredDays.length > 0) scheduleRows.push([`${prefix}${t("Days")}`, program.preferredDays.map((day) => t(day)).join(", ")]);
      const reviewBlock = blockById(program.timeOfDayPreference);
      if (reviewBlock) {
        scheduleRows.push([`${prefix}${t("Window")}`, `${t(reviewBlock.label)} (${blockRangeLabel(reviewBlock)})`]);
      }
      scheduleRows.push([
        `${prefix}${t("Sessions")}`,
        `${program.sessionsPerWeek} × ${t(sessionLabel(program.sessionMinutes))} · ${t("{hours} hrs/wk", { hours: program.hoursPerWeek })}`,
      ]);
    });
  });

  return (
    <div className="grid gap-1.5">
      <ReviewSection title={t("Enrollment Details")} icon="📋" action={() => onEditStep(1)} rows={enrollmentRows} />
      {scheduleRows.length > 0 ? (
        <ReviewSection title={t("Schedule")} icon="📅" action={() => onEditStep(3)} rows={scheduleRows} />
      ) : null}
    </div>
  );
}

function ReviewSection({ title, icon, rows, action }: { title: string; icon: string; rows: [string, string][]; action: () => void }) {
  const t = usePublicT();
  return (
    <section className="rounded-[10px] border border-[#334155] bg-gradient-to-br from-[#1E293B] to-[#0F172A] p-[11px]">
      <div className="flex items-center justify-between">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="text-sm" aria-hidden="true">{icon}</span>
          <h2 className="truncate text-[10px] font-black uppercase tracking-[0.08em] text-[#94A3B8]">{title}</h2>
        </div>
        <button type="button" className="rounded-lg bg-[#334155] px-2 py-1 text-[10px] font-semibold text-[#F59E0B]" onClick={action}>{t("Edit")}</button>
      </div>
      <div className="mt-2 grid gap-1">
        {rows.map(([label, value]) => (
          <div key={`${title}-${label}`} className="grid grid-cols-[2fr_3fr] gap-2 text-[11px] leading-4">
            <span className="text-[#94A3B8]">{label}</span>
            <span className="text-right font-semibold text-white">{value}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function ContactPanel({
  isParentGuardian,
  linkedParent,
  contact,
  onChange,
}: {
  isParentGuardian: boolean;
  linkedParent: LinkedParent | null;
  contact: typeof initialContact;
  onChange: (name: string, value: string) => void;
}) {
  const t = usePublicT();
  return (
    <div className="mt-4 rounded-2xl border border-[#334155] bg-gradient-to-br from-[#0F172A] to-[#1E293B] p-[18px] shadow-[0_8px_22px_rgba(0,0,0,0.12)]">
      <h2 className="text-lg font-bold text-white">{t("Your contact info")}</h2>
      <p className="mt-1.5 text-xs font-medium leading-5 text-[#94A3B8]">
        {t("We use this to confirm enrollment and reach you about scheduling.")}
      </p>

      <div className="mt-4 grid gap-4">
        {isParentGuardian ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <DarkField
              label={t("Parent / guardian name")}
              name="parentName"
              value={contact.parentName}
              onChange={onChange}
              required={!linkedParent}
              placeholder={t("As on ID or school records")}
              disabled={Boolean(linkedParent)}
            />
            <DarkField label={t("Email")} name="email" value={contact.email} onChange={onChange} required type="email" placeholder={t("your@email.com")} disabled={Boolean(linkedParent)} />
          </div>
        ) : (
          <DarkField label={t("Email")} name="email" value={contact.email} onChange={onChange} required type="email" placeholder={t("your@email.com")} />
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <DarkField label={t("Whatsapp Number")} name="whatsAppNumber" value={contact.whatsAppNumber} onChange={onChange} placeholder={t("Whatsapp Number")} />
          <DarkField label={t("Phone Number")} name="phoneNumber" value={contact.phoneNumber} onChange={onChange} required placeholder={t("Phone Number")} />
        </div>

        <div className="grid gap-3 sm:grid-cols-[90px_2fr_1fr]">
          <DarkField label={t("Code")} name="countryCode" value={contact.countryCode} onChange={onChange} required placeholder="US" />
          <DarkField label={t("Select Country")} name="countryName" value={contact.countryName} onChange={onChange} required placeholder={t("Select Country")} />
          <DarkField label={t("City")} name="city" value={contact.city} onChange={onChange} required placeholder={t("City")} />
        </div>

        <DarkTextarea
          label={t("Scheduling notes (optional)")}
          name="schedulingNotes"
          value={contact.schedulingNotes}
          onChange={(value) => onChange("schedulingNotes", value)}
          placeholder={t("e.g. prefer after 4pm weekdays, avoid Fridays...")}
        />
      </div>
    </div>
  );
}

function DarkField({
  label,
  name,
  value,
  onChange,
  required,
  type = "text",
  placeholder,
  disabled,
}: {
  label: string;
  name: string;
  value: string;
  onChange: (name: string, value: string) => void;
  required?: boolean;
  type?: string;
  placeholder?: string;
  disabled?: boolean;
}) {
  return (
    <label className="grid gap-1.5">
      <span className="text-[12px] font-bold text-[#CBD5E1]">
        {label}{required ? <span className="ml-1 text-red-300">*</span> : null}
      </span>
      <input
        name={name}
        value={value}
        onChange={(event) => onChange(name, event.target.value)}
        required={required}
        type={type}
        placeholder={placeholder}
        disabled={disabled}
        className="min-h-[46px] rounded-xl border border-[#CBD5E1] bg-white px-3 text-[13px] font-medium text-slate-900 outline-none placeholder:text-[#94A3B8] focus:border-[#3B82F6] focus:ring-2 focus:ring-blue-100 disabled:bg-slate-100 disabled:text-slate-500"
      />
    </label>
  );
}

function DarkTextarea({
  label,
  name,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  /** Without a name the field is invisible to autofill, form tooling and tests. */
  name: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <label className="grid gap-1.5">
      <span className="text-[12px] font-bold text-[#CBD5E1]">{label}</span>
      <textarea
        name={name}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="min-h-24 resize-y rounded-xl border border-[#CBD5E1] bg-white px-3 py-3 text-[13px] font-medium text-slate-900 outline-none placeholder:text-[#94A3B8] focus:border-[#3B82F6] focus:ring-2 focus:ring-blue-100"
      />
    </label>
  );
}

function ChipGroup({
  title,
  items,
  selected,
  onToggle,
  tone = "blue",
}: {
  title?: string;
  items: string[];
  selected: string[];
  onToggle: (value: string) => void;
  tone?: "blue" | "green";
}) {
  const t = usePublicT();
  return (
    <div>
      {title ? <p className="mb-2 text-[13px] font-bold text-slate-800">{title}</p> : null}
      <div className="flex flex-wrap gap-1.5">
        {items.map((item) => (
          <button
            key={item}
            type="button"
            className={`rounded-lg px-3 py-2 text-xs font-semibold transition ${
              selected.includes(item)
                ? tone === "green"
                  ? "bg-gradient-to-r from-[#10B981] to-[#059669] text-white"
                  : "bg-gradient-to-r from-[#3B82F6] to-[#2563EB] text-white"
                : "bg-[#F1F5F9] text-slate-500 hover:bg-slate-200"
            }`}
            onClick={() => onToggle(item)}
          >
            {t(item)}
          </button>
        ))}
      </div>
    </div>
  );
}

const BLOCK_ICONS: Record<string, typeof Sun> = {
  Morning: Sun,
  Afternoon: CloudSun,
  Evening: MoonStar,
  Night: MoonStar,
  "Late night": Clock,
};

function TimeOfDayCards({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = usePublicT();
  return (
    <div>
      <p className="mb-1.5 text-[13px] font-bold text-slate-800">{t("Preferred Time of Day")}</p>
      <div className="flex flex-wrap gap-1.5">
        {TIME_BLOCKS.map((block) => {
          const Icon = BLOCK_ICONS[block.id] ?? Clock;
          const selected = value === block.id;
          return (
            <button
              key={block.id}
              type="button"
              className="inline-flex min-h-[32px] flex-col items-start gap-0.5 rounded-lg border px-2.5 py-1.5 text-left shadow-[0_1px_2px_rgba(15,23,42,0.02)] transition"
              style={{
                borderColor: selected ? block.color : "#E2E8F0",
                borderWidth: selected ? 2 : 1.5,
                color: selected ? block.color : "#475569",
                background: selected ? `${block.color}18` : "#FAFBFC",
              }}
              onClick={() => onChange(selected ? "" : block.id)}
            >
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold">
                <Icon size={15} />
                {t(block.label)}
              </span>
              <span className="text-[9px] font-medium text-[#94A3B8]">{blockRangeLabel(block)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Field({
  label,
  name,
  value,
  onChange,
  required,
  type = "text",
}: {
  label: string;
  name: string;
  value: string;
  onChange: (name: string, value: string) => void;
  required?: boolean;
  type?: string;
}) {
  return (
    <label className="field-label">
      <span>{label}{required ? <span className="ml-1 text-red-600">*</span> : null}</span>
      <input name={name} value={value} onChange={(event) => onChange(name, event.target.value)} required={required} type={type} className="field-input" />
    </label>
  );
}

function SelectField({
  label,
  name,
  value,
  onChange,
  options,
  required,
}: {
  label: string;
  name: string;
  value: string;
  onChange: (name: string, value: string) => void;
  options: { value: string; label: string }[];
  required?: boolean;
}) {
  const t = usePublicT();
  return (
    <label className="field-label mt-3">
      <span>{label}{required ? <span className="ml-1 text-red-600">*</span> : null}</span>
      <select name={name} value={value} onChange={(event) => onChange(name, event.target.value)} required={required} className="field-input">
        <option value="">{t("Select an option")}</option>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  );
}

function makeProgramDraft(subjectId: string, hours: number): ProgramDraft {
  return {
    subjectId,
    specificLanguage: "",
    level: "",
    classType: "",
    hoursPerWeek: hours,
    // Session length is its own question now. Default to one hour and let
    // sessions-per-week follow the hours the family already chose, so the two
    // start out agreeing instead of tripping the reconcile warning on arrival.
    sessionMinutes: 60,
    sessionsPerWeek: Math.max(1, Math.round(hours)),
    timeOfDayPreference: "",
    preferredDays: [],
  };
}

function makeStudentDraft(subjectId: string, hours: number): StudentDraft {
  return { name: "", age: "", gender: "", programs: [makeProgramDraft(subjectId, hours)] };
}

function resolveInitialSubject(category: string, subjectName: string, track: string) {
  const bySubject = subjectOptions.find((item) => item.subject === subjectName || item.id === normalizeSubjectId(subjectName));
  if (bySubject) return bySubject;
  const byCategory = subjectOptions.find((item) => item.id === normalizeSubjectId(category));
  if (byCategory) return byCategory;
  const byTrack = subjectOptions.find((item) => item.trackId === track);
  return byTrack ?? null;
}

function subjectFor(subjectId: string) {
  return subjectOptions.find((item) => item.id === subjectId) ?? null;
}

/**
 * Every track needs a case here. A track with no entry falls through to
 * Religious Studies, which means the chip lights up while a different program
 * is stored — silently, with nothing on screen to say so.
 */
function defaultSubjectIdForTrack(trackId: string) {
  if (trackId === "group") return "group";
  if (trackId === "tutoring") return "after-school";
  if (trackId === "adlam") return "adlam";
  return "islamic";
}

function levelsForSubject(subjectId: string) {
  if (subjectId === "after-school") return ["Elementary School", "Middle School", "High School", "University"];
  return ["Beginner", "Intermediate", "Advanced"];
}

function classTypeReviewLabel(value: string) {
  if (value === "One-on-One") return "1-on-1";
  return value;
}

/** What a subject is called on screen. The stored subject stays English. */
function subjectDisplayName(t: PublicT, shortLabel: string) {
  return t(`${shortLabel}|subject`);
}

/** What a language is called on screen. The stored language stays English. */
function languageDisplayName(t: PublicT, language: string) {
  return t(`${language}|language`);
}





function formatClockInput(value: string) {
  const [hourRaw, minuteRaw] = value.split(":");
  const hour = Number(hourRaw);
  const minute = Number(minuteRaw);
  const period = hour >= 12 ? "PM" : "AM";
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h}:${String(minute).padStart(2, "0")} ${period}`;
}

function hourlyRate(trackId: string, hours: number, pricingPlans?: PricingPlans) {
  const plan = pricingPlans?.[trackId];
  if (trackId === "islamic") {
    const threshold = numberValue(plan?.islamicDiscountThreshold, 4);
    return hours > threshold
      ? numberValue(plan?.islamicDiscountUsd ?? plan?.islamicHr5PlusUsd, 6.99)
      : numberValue(plan?.islamicBaseUsd ?? plan?.islamicHrUnder5Usd, 8.5);
  }
  if (trackId === "group") return numberValue(plan?.groupHourlyUsd ?? plan?.hourlyUsd, 2.5);
  const threshold = numberValue(plan?.tutoringDiscountThreshold, 4);
  return hours > threshold
    ? numberValue(plan?.tutoringDiscountUsd ?? plan?.tutoringHr4PlusUsd, 9.99)
    : numberValue(plan?.tutoringBaseUsd ?? plan?.tutoringHrUnder4Usd, 11.99);
}

function monthlyEstimateRaw(trackId: string, hours: number, pricingPlans?: PricingPlans) {
  return hourlyRate(trackId, hours, pricingPlans) * hours * (trackId === "group" ? 4.33 : 4);
}

function monthlyEstimate(trackId: string, hours: number, pricingPlans?: PricingPlans) {
  return `$${monthlyEstimateRaw(trackId, hours, pricingPlans).toFixed(0)}/mo`;
}

function numberValue(value: unknown, fallback: number) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function legacyPlanForTrack(trackId: string) {
  if (trackId === "islamic") return "islamic_1_4";
  if (trackId === "group") return "islamic_weekend";
  return "tutoring_1_3";
}

function pricingLabelForTrack(trackId: string) {
  if (trackId === "islamic") return "Islamic & AdLam";
  if (trackId === "group") return "Group Classes";
  return "Tutoring & Literacy";
}

function normalizeSubjectId(value: string) {
  const trimmed = value.trim();
  if (trimmed === "English") return "english";
  if (trimmed === "French") return "french";
  if (trimmed === "Adlam") return "adlam";
  const lower = trimmed.toLowerCase();
  if (lower === "english") return "english";
  if (lower === "french") return "french";
  if (lower === "adlam") return "adlam";
  if (lower === "adult-literacy") return "adult-literacy";
  if (lower === "afterschool" || lower === "after-school") return "after-school";
  if (lower.includes("group")) return "group";
  if (lower.includes("islamic") || lower.includes("quran") || lower.includes("arabic")) return "islamic";
  if (lower.includes("afro") || lower.includes("adlam") || lower.includes("language")) return "languages";
  if (lower.includes("entrepreneur")) return "entrepreneurship";
  if (lower.includes("coding") || lower.includes("programming")) return "coding";
  if (lower.includes("math") || lower.includes("science") || lower.includes("after school")) return "after-school";
  return lower;
}
