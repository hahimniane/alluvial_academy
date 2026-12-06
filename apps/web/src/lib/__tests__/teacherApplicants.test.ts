import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_TEACHER_STATUS_FILTER,
  TEACHER_EXPORT_HEADERS,
  TEACHER_STATUS_ACTIONS,
  TEACHER_STATUS_FILTERS,
  exportFileStamp,
  filterTeacherApplications,
  formatExportDateTime,
  isIslamicStudiesProgram,
  normalizeTeacherApplication,
  parseApplicationDate,
  statusTone,
  statusUpdateFields,
  teacherApplicantsCutoverAllows,
  teacherExportRows,
  type TeacherApplicationRow,
} from "../teacherApplicants.ts";

const ts = (iso: string) => ({ toDate: () => new Date(iso) });
const NOW = new Date(2026, 11, 6, 12, 0, 0);

const row = (id: string, status: string, submitted: Date): TeacherApplicationRow =>
  normalizeTeacherApplication(id, { first_name: "A", last_name: id, status, submitted_at: { toDate: () => submitted } }, NOW);

test("filters and actions keep the Flutter order; Pending is the default (TA-010, TA-031)", () => {
  assert.deepEqual(TEACHER_STATUS_FILTERS, ["All", "Pending", "Reviewed", "Approved", "Rejected"]);
  assert.equal(DEFAULT_TEACHER_STATUS_FILTER, "Pending");
  assert.deepEqual(
    TEACHER_STATUS_ACTIONS.map((a) => a.value),
    ["Reviewed", "Approved", "Rejected", "Pending"],
  );
});

test("normalize reads snake_case first, camelCase second, like the model", () => {
  const app = normalizeTeacherApplication(
    "x1",
    {
      first_name: "Aisha",
      lastName: "Camel",
      email: "a@test.invalid",
      phoneNumber: "+1 555",
      current_location: "Conakry",
      teaching_programs: ["islamic_studies", "english"],
      englishSubjects: ["Reading"],
      languages: ["French", "Pular"],
      tajwid_level: "Advanced",
      interestReason: "Because",
      submitted_at: ts("2026-11-02T10:00:00Z"),
    },
    NOW,
  );
  assert.equal(app.fullName, "Aisha Camel");
  assert.equal(app.phoneNumber, "+1 555");
  assert.equal(app.currentLocation, "Conakry");
  assert.deepEqual(app.englishSubjects, ["Reading"]);
  assert.equal(app.tajwidLevel, "Advanced");
  assert.equal(app.quranMemorization, null, "missing optional fields stay null so the row is hidden");
  assert.equal(app.interestReason, "Because");
  assert.equal(app.status, "pending", "missing status defaults to pending");
  assert.equal(app.submittedAt.toISOString(), "2026-11-02T10:00:00.000Z");
});

test("english subjects: missing field is null, empty list stays empty", () => {
  assert.equal(normalizeTeacherApplication("a", {}, NOW).englishSubjects, null);
  assert.deepEqual(normalizeTeacherApplication("a", { english_subjects: [] }, NOW).englishSubjects, []);
});

test("submitted date: Timestamp, ISO string, or 'now' when unreadable", () => {
  assert.equal(parseApplicationDate("2026-10-01T08:00:00Z")?.toISOString(), "2026-10-01T08:00:00.000Z");
  assert.equal(parseApplicationDate("not a date"), null);
  assert.equal(parseApplicationDate(42), null);
  assert.equal(normalizeTeacherApplication("a", { submitted_at: "garbage" }, NOW).submittedAt, NOW);
  assert.equal(normalizeTeacherApplication("a", {}, NOW).submittedAt, NOW);
});

test("status filter is case-insensitive; All keeps everything (TA-010)", () => {
  const apps = [row("1", "pending", NOW), row("2", "Pending", NOW), row("3", "Approved", NOW), row("4", "weird", NOW)];
  assert.deepEqual(filterTeacherApplications(apps, "Pending", null).map((a) => a.id), ["1", "2"]);
  assert.deepEqual(filterTeacherApplications(apps, "Approved", null).map((a) => a.id), ["3"]);
  assert.equal(filterTeacherApplications(apps, "All", null).length, 4);
  assert.equal(filterTeacherApplications(apps, "Rejected", null).length, 0);
});

test("date range keeps whole local days, start and end inclusive (TA-020)", () => {
  const apps = [
    row("before", "pending", new Date(2026, 10, 30, 23, 59)),
    row("startMidnight", "pending", new Date(2026, 11, 1, 0, 0)),
    row("middle", "pending", new Date(2026, 11, 2, 15, 0)),
    row("endLate", "pending", new Date(2026, 11, 3, 23, 59, 59)),
    row("after", "pending", new Date(2026, 11, 4, 0, 0)),
  ];
  const kept = filterTeacherApplications(apps, "All", { start: "2026-12-01", end: "2026-12-03" }).map((a) => a.id);
  assert.deepEqual(kept, ["startMidnight", "middle", "endLate"]);
  // status and range combine
  assert.equal(filterTeacherApplications(apps, "Approved", { start: "2026-12-01", end: "2026-12-03" }).length, 0);
  // a broken range is ignored rather than hiding everything
  assert.equal(filterTeacherApplications(apps, "All", { start: "", end: "2026-12-03" }).length, 5);
});

test("status pill buckets, unknown is grey (TA-030)", () => {
  assert.equal(statusTone("Pending"), "pending");
  assert.equal(statusTone("reviewed"), "reviewed");
  assert.equal(statusTone("APPROVED"), "approved");
  assert.equal(statusTone("Rejected"), "rejected");
  assert.equal(statusTone("archived"), "other");
});

test("status write matches the Flutter update field for field (TA-031)", () => {
  const server = { sentinel: true };
  assert.deepEqual(statusUpdateFields("Approved", "admin1", server), {
    status: "Approved",
    reviewed_by: "admin1",
    reviewed_at: server,
  });
  assert.deepEqual(statusUpdateFields("Rejected", "admin1", server, "note"), {
    status: "Rejected",
    reviewed_by: "admin1",
    reviewed_at: server,
    review_notes: "note",
  });
  assert.equal("review_notes" in statusUpdateFields("Rejected", "a", server, ""), false);
});

test("islamic studies block only for the exact program id (TA-071)", () => {
  assert.equal(isIslamicStudiesProgram({ teachingPrograms: ["islamic_studies"] }), true);
  assert.equal(isIslamicStudiesProgram({ teachingPrograms: ["Islamic Studies"] }), false);
  assert.equal(isIslamicStudiesProgram({ teachingPrograms: [] }), false);
});

test("export: same headers, rows from the filtered list, local yyyy-MM-dd HH:mm:ss (TA-050)", () => {
  assert.deepEqual(TEACHER_EXPORT_HEADERS, [
    "ID", "Name", "Email", "Phone", "Location", "Nationality", "Programs", "Languages", "Status", "Submitted At",
  ]);
  const app = normalizeTeacherApplication(
    "id9",
    {
      first_name: "B",
      last_name: "C",
      email: "b@test.invalid",
      phone_number: "1",
      current_location: "L",
      nationality: "N",
      teaching_programs: ["english", "adlam"],
      languages: ["English"],
      status: "Reviewed",
      submitted_at: { toDate: () => new Date(2026, 0, 5, 7, 8, 9) },
    },
    NOW,
  );
  assert.deepEqual(teacherExportRows([app]), [
    ["id9", "B C", "b@test.invalid", "1", "L", "N", "english, adlam", "English", "Reviewed", "2026-01-05 07:08:09"],
  ]);
  assert.equal(formatExportDateTime(new Date(2026, 11, 31, 23, 0, 0)), "2026-12-31 23:00:00");
  assert.equal(exportFileStamp(new Date(2026, 1, 3)), "20260203");
});

test("cutover switch fails closed (mirrors the Dart allows)", () => {
  assert.equal(teacherApplicantsCutoverAllows(null, "u"), false);
  assert.equal(teacherApplicantsCutoverAllows({}, "u"), false);
  assert.equal(teacherApplicantsCutoverAllows({ mode: "off", adminIds: ["u"] }, "u"), false);
  assert.equal(teacherApplicantsCutoverAllows({ mode: "weird" }, "u"), false);
  assert.equal(teacherApplicantsCutoverAllows({ mode: "allowlist" }, "u"), false);
  assert.equal(teacherApplicantsCutoverAllows({ mode: "allowlist", adminIds: ["x"] }, "u"), false);
  assert.equal(teacherApplicantsCutoverAllows({ mode: "allowlist", adminIds: ["u"] }, "u"), true);
  assert.equal(teacherApplicantsCutoverAllows({ mode: " ALL " }, "u"), true);
  assert.equal(teacherApplicantsCutoverAllows({ mode: "all" }, ""), false);
});
