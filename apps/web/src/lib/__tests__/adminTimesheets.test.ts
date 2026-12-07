import test from "node:test";
import assert from "node:assert/strict";
import {
  INITIAL_FILTERS,
  applyFilters,
  approveUpdate,
  approveWithEditUpdate,
  auditHoursText,
  auditYearMonth,
  buildTimesheetRows,
  bulkApproveUpdate,
  calculatePayment,
  editRejectionUpdate,
  expandToWritableEntries,
  exportFileBase,
  exportRows,
  formatMinutesAsHhMm,
  formatSecondsAsHhMmSs,
  groupCounts,
  inGroup,
  needsAttention,
  parseDurationToSeconds,
  parseEntryDate,
  parseHhMmToMinutes,
  parseHoursToDecimal,
  pendingTriState,
  presetDateRange,
  reconcileSelection,
  rejectionFor,
  revertUpdate,
  shiftIdsToRead,
  statusCounts,
  sumChildrenMinutes,
  sumChildrenSeconds,
  teacherIdForName,
  teachersInGroup,
  toCsv,
  type FilterState,
  type TimesheetRow,
} from "../adminTimesheets.ts";

// Mirrors the Flutter tests in test/features/time_clock/ (controller, payment,
// bulk actions, hh:mm, groups) plus the repository's row building and the
// screen's writes. All names and ids are made up.

const TS = "<serverTimestamp>";
const DEL = "<delete>";
const S = { serverTimestamp: () => TS, deleteField: () => DEL };
const t = (en: string, vars?: Record<string, string | number>) => (vars ? en.replace(/\{(\w+)\}/g, (_, k) => String(vars[k])) : en);

const stamp = (d: Date) => {
  const ms = d.getTime();
  const seconds = Math.floor(ms / 1000);
  return { seconds, nanoseconds: (ms - seconds * 1000) * 1e6, toDate: () => new Date(ms) };
};

function row(p: Partial<TimesheetRow> & { documentId: string }): TimesheetRow {
  return {
    date: "Apr 10, 2026",
    subject: "Math",
    start: "9:00 AM",
    end: "10:00 AM",
    totalHours: "01:00",
    totalHoursIsText: true,
    description: "Class",
    status: "pending",
    teacherId: "t1",
    teacherName: "Teacher",
    teacherEmail: "",
    teacherPhone: "",
    hourlyRate: 4,
    paymentAmount: null,
    source: "manual",
    shiftTitle: null,
    shiftType: null,
    scheduledStartMicros: null,
    scheduledEndMicros: null,
    scheduledDurationMinutes: null,
    employeeNotes: null,
    managerNotes: null,
    clockInTimestamp: null,
    clockOutTimestamp: null,
    rejectionReason: null,
    isEdited: false,
    editApproved: false,
    originalData: null,
    previousStatus: null,
    editedAt: null,
    formCompleted: true,
    reportedHours: null,
    shiftId: null,
    isConsolidated: false,
    childEntries: null,
    rawDocumentData: null,
    ...p,
  };
}

const filters = (p: Partial<FilterState>): FilterState => ({ ...INITIAL_FILTERS, statusFilter: "All", ...p });
const iso = (raw: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};

/* ------------------------------------------------ controller (filters) -- */

const pair = [
  row({ documentId: "1", teacherName: "Alice", teacherId: "Alice", subject: "Karim", date: "2026-04-01" }),
  row({ documentId: "2", teacherName: "Bob", teacherId: "Bob", subject: "Meryem", status: "approved", date: "2026-04-10" }),
];

test("applies status + teacher + search together", () => {
  const out = applyFilters(pair, filters({ statusFilter: "Pending", teacherFilter: "Alice", searchQuery: "kar" }), iso);
  assert.deepEqual(out.map((r) => r.documentId), ["1"]);
});

test("filters by date range (a day of slack either side, as in Flutter)", () => {
  const out = applyFilters(pair, filters({ dateRange: { start: new Date(2026, 3, 5), end: new Date(2026, 3, 12) } }), iso);
  assert.deepEqual(out.map((r) => r.documentId), ["2"]);
});

test("an empty teacher filter shows every teacher", () => {
  assert.equal(applyFilters(pair, filters({ teacherFilter: null }), iso).length, 2);
});

test("presetDateRange thisMonth covers April 2026; weeks start Monday", () => {
  const ref = new Date(2026, 3, 17);
  const month = presetDateRange("thisMonth", ref);
  assert.deepEqual([month.start, month.end], [new Date(2026, 3, 1), new Date(2026, 3, 30)]);
  const week = presetDateRange("thisWeek", ref);
  assert.equal(week.start.getDay(), 1);
  assert.equal(week.start.getDate(), 13);
  const last = presetDateRange("lastWeek", ref);
  assert.equal(last.start.getDate(), 6);
  assert.equal(last.end.getDate(), 12);
});

test("editedOnly keeps unapproved edits", () => {
  const list = [row({ documentId: "a", isEdited: true }), row({ documentId: "b" })];
  assert.deepEqual(applyFilters(list, filters({ editedOnly: true }), iso).map((r) => r.documentId), ["a"]);
});

test("needsAttention keeps pending clock-ins without a form", () => {
  const list = [row({ documentId: "ok", source: "clock_in" }), row({ documentId: "bad", source: "clock_in", formCompleted: false })];
  assert.deepEqual(applyFilters(list, filters({ needsAttention: true }), iso).map((r) => r.documentId), ["bad"]);
  assert.equal(needsAttention(row({ documentId: "x", end: "--" })), true);
  assert.equal(needsAttention(row({ documentId: "y", status: "approved", end: "--" })), false);
});

test("search matches shift id, teacher email, normalized phone and ids", () => {
  const list = [row({ documentId: "timesheet-2048", teacherId: "teacher-1042", teacherName: "teacher-1042", teacherEmail: "person@example.com", teacherPhone: "+1 555 010 0199", shiftId: "shift_abc123" })];
  for (const q of ["abc12", "PERSON@EXAMPLE", "5550100199", "teacher-1042", "timesheet-2048"]) {
    assert.equal(applyFilters(list, filters({ searchQuery: q }), iso).length, 1, q);
  }
});

/* ------------------------------------------------------------- groups -- */

const cat = (id: string, category: string | null, children?: TimesheetRow[]) =>
  row({ documentId: id, teacherName: `Person ${id}`, rawDocumentData: children ? null : category === null ? {} : { shift_category: category }, isConsolidated: !!children, childEntries: children ?? null });
const mixed = [cat("a", "teaching"), cat("b", null), cat("c", "leadership"), cat("d", "meeting"), cat("e", null, [cat("e1", "leadership")])];

test("teaching and uncategorised timesheets are in the teachers area", () => {
  assert.deepEqual(inGroup(mixed, "teachers").map((r) => r.documentId), ["a", "b"]);
});

test("leadership, meetings and grouped leadership sessions are in the leaders area", () => {
  assert.deepEqual(inGroup(mixed, "leaders").map((r) => r.documentId), ["c", "d", "e"]);
  assert.deepEqual(groupCounts(mixed), { teachers: 2, leaders: 3 });
  assert.equal(applyFilters(mixed, filters({ group: "leaders" })).length, 3);
});

test("status counts and the teacher list follow the area", () => {
  const list = [row({ documentId: "1", teacherName: "zed" }), row({ documentId: "2", teacherName: "Amy", status: "approved" }), row({ documentId: "3", teacherName: "amy", status: "rejected", rawDocumentData: { shift_category: "leadership" } })];
  assert.deepEqual(statusCounts(list, "teachers"), { All: 2, Pending: 1, Approved: 1, Rejected: 0, Draft: 0 });
  assert.deepEqual(teachersInGroup(list, "teachers"), ["Amy", "zed"]);
});

/* ------------------------------------------------------------ payment -- */

test("parseHoursToDecimal supports HH:MM:SS and plain decimals", () => {
  assert.ok(Math.abs(parseHoursToDecimal("01:30:30") - 1.508) < 0.001);
  assert.equal(parseHoursToDecimal("2.5"), 2.5);
  assert.equal(parseHoursToDecimal("2.5 hrs"), 2.5);
  assert.equal(parseHoursToDecimal(""), 0);
});

test("calculatePayment prefers a stored amount above zero, else hours × rate", () => {
  assert.equal(calculatePayment(row({ documentId: "1", hourlyRate: 10, paymentAmount: 99 })), 99);
  assert.equal(calculatePayment(row({ documentId: "2", hourlyRate: 12, paymentAmount: 999, isEdited: true })), 999);
  assert.equal(calculatePayment(row({ documentId: "3", hourlyRate: 12, paymentAmount: 0, totalHours: "01:30" })), 18);
});

/* ------------------------------------------------------------- hh:mm -- */

test("parse HH:MM and HH:MM:SS to seconds; format round-trips", () => {
  assert.deepEqual(["00:03", "01:05", "00:00:12", "00:00:27", "00:03:10"].map(parseDurationToSeconds), [180, 3900, 12, 27, 190]);
  assert.equal(parseHhMmToMinutes("01:05"), 65);
  assert.equal(formatMinutesAsHhMm(65), "01:05");
  assert.equal(sumChildrenMinutes(["00:01", "00:02", "00:02"]), 5);
  assert.equal(sumChildrenSeconds(["00:00:12", "00:00:27", "00:03:10"]), 229);
  assert.equal(formatSecondsAsHhMmSs(229), "00:03:49");
});

/* ------------------------------------------------------- bulk actions -- */

test("expands grouped rows into writable sessions, each document once", () => {
  const a = row({ documentId: "a" });
  const b = row({ documentId: "b" });
  const grouped = row({ documentId: "consolidated_shift-1", isConsolidated: true, childEntries: [a, b] });
  assert.deepEqual(expandToWritableEntries([grouped, a]).map((r) => r.documentId), ["a", "b"]);
});

test("selection drops rows that left the view; header box is tri-state over pending rows", () => {
  const visible = [row({ documentId: "a" }), row({ documentId: "b" }), row({ documentId: "c", status: "approved" })];
  assert.deepEqual([...reconcileSelection(new Set(["a", "missing"]), visible)], ["a"]);
  assert.equal(pendingTriState(visible, new Set()), false);
  assert.equal(pendingTriState(visible, new Set(["a"])), null);
  assert.equal(pendingTriState(visible, new Set(["a", "b"])), true);
});

/* ------------------------------------------------------ row building -- */

const user = { first_name: "Test", last_name: "Teacher", hourly_rate: 10, email: "t@example.com" };
const users = new Map<string, Record<string, unknown> | null>([["u1", user]]);
const base = (p: Record<string, unknown>) => ({ teacher_id: "u1", date: "Nov 03, 2026", student_name: "Student A", start_time: "9:00 AM", end_time: "10:00 AM", total_hours: "01:00", status: "pending", ...p });
const day = (h: number, m = 0) => stamp(new Date(Date.UTC(2026, 10, 3, h, m)));

test("a plain document becomes one row with the teacher's name and rate", () => {
  const rows = buildTimesheetRows([{ id: "d1", data: base({}) }], users, new Map());
  assert.equal(rows.length, 1);
  assert.equal(rows[0].teacherName, "Test Teacher");
  assert.equal(rows[0].hourlyRate, 10);
  assert.equal(rows[0].source, "manual");
  assert.equal(calculatePayment(rows[0]), 10);
});

test("rate: timesheet, then teacher, then 4", () => {
  assert.equal(buildTimesheetRows([{ id: "d", data: base({ hourly_rate: 7 }) }], users, new Map())[0].hourlyRate, 7);
  assert.equal(buildTimesheetRows([{ id: "d", data: base({ teacher_id: "nobody" }) }], users, new Map())[0].hourlyRate, 4);
});

test("a document failing one of Flutter's explicit casts is left out", () => {
  const rows = buildTimesheetRows(
    [
      { id: "ok", data: base({}) },
      { id: "bad-source", data: base({ source: 5 }) },
      { id: "bad-rate", data: base({ hourly_rate: "5" }) },
      { id: "bad-duration", data: base({ scheduled_duration_minutes: 60.5 }) },
      { id: "bad-original", data: base({ original_data: "x" }) },
    ],
    users,
    new Map(),
  );
  assert.deepEqual(rows.map((r) => r.documentId), ["ok"]);
});

test("a non-text value in a text field is kept and shown, as the Flutter web build does; such hours price at 0", () => {
  const [r] = buildTimesheetRows([{ id: "n", data: base({ total_hours: 2, date: undefined, student_name: undefined }) }], users, new Map());
  assert.equal(r.totalHours, "2");
  assert.equal(r.date, "");
  assert.equal(calculatePayment(r), 0);
  assert.equal(calculatePayment({ ...r, paymentAmount: 3 }), 3);
});

test("only rows missing their schedule look the shift up", () => {
  const docs = [
    { id: "a", data: base({ shift_id: "s1" }) },
    { id: "b", data: base({ shift_id: "s2", scheduled_start: day(14), scheduled_end: day(15), scheduled_duration_minutes: 60 }) },
    { id: "c", data: base({ shift_id: " s3 ", total_hours: 5 }) },
  ];
  assert.deepEqual(shiftIdsToRead(docs, users), ["s1", "s3"]);
});

test("sessions of one shift become one grouped row priced by the shift aggregator", () => {
  const shift = { shift_start: day(14), shift_end: day(15), hourly_rate: 10 };
  const docs = [
    { id: "x2", data: base({ shift_id: "s1", start_time: "9:40 AM", total_hours: "00:20", clock_in_timestamp: day(14, 40), clock_out_timestamp: day(15, 0), status: "approved" }) },
    { id: "x1", data: base({ shift_id: "s1", start_time: "9:00 AM", end_time: "9:30 AM", total_hours: "00:30", clock_in_timestamp: day(14, 0), clock_out_timestamp: day(14, 30) }) },
  ];
  const rows = buildTimesheetRows(docs, users, new Map([["s1", shift]]));
  assert.equal(rows.length, 1);
  const g = rows[0];
  assert.equal(g.documentId, "consolidated_s1");
  assert.equal(g.subject, "Student A (2 sessions)");
  assert.equal(g.status, "pending");
  assert.equal(g.totalHours, "00:50:00");
  assert.ok(Math.abs((g.paymentAmount ?? 0) - 50 / 6) < 1e-9);
  assert.equal(g.source, null);
  assert.deepEqual(g.childEntries?.map((c) => c.documentId), ["x1", "x2"]);
  assert.equal(g.start, "9:00 AM");
  assert.equal(g.end, "10:00 AM");
});

test("a grouped row whose shift was not looked up sums its sessions' own hours and pay", () => {
  const docs = [
    { id: "y1", data: base({ shift_id: "s9", scheduled_start: day(14), scheduled_end: day(15), scheduled_duration_minutes: 60, total_hours: "00:30", payment_amount: 5 }) },
    { id: "y2", data: base({ shift_id: "s9", scheduled_start: day(14), scheduled_end: day(15), scheduled_duration_minutes: 60, total_hours: "00:15:30", status: "rejected" }) },
  ];
  const rows = buildTimesheetRows(docs, users, new Map([["s9", { hourly_rate: 999 }]]));
  assert.equal(rows[0].totalHours, "00:45:30");
  assert.equal(rows[0].paymentAmount, 5);
  assert.equal(rows[0].status, "pending");
});

test("grouped status: pending beats draft beats rejected beats approved", () => {
  const g = (statuses: string[]) =>
    buildTimesheetRows(
      statuses.map((status, i) => ({ id: `z${i}`, data: base({ shift_id: "s", scheduled_start: day(1), scheduled_end: day(2), scheduled_duration_minutes: 60, status }) })),
      users,
      new Map(),
    )[0].status;
  assert.equal(g(["approved", "approved"]), "approved");
  assert.equal(g(["approved", "rejected"]), "rejected");
  assert.equal(g(["rejected", "draft"]), "draft");
  assert.equal(g(["draft", "pending"]), "pending");
});

test("a shift found only in the archive still fills the schedule", () => {
  const archived = new Map([["old", { shift_start: day(14), shift_end: day(15, 30) }]]);
  const r = buildTimesheetRows([{ id: "a", data: base({ shift_id: "old" }) }], users, archived)[0];
  assert.equal(r.scheduledDurationMinutes, 90);
});

test("rows sort by date string, newest first (as text, as in Flutter)", () => {
  const rows = buildTimesheetRows([{ id: "1", data: base({ date: "Nov 03, 2026" }) }, { id: "2", data: base({ date: "Nov 10, 2026" }) }, { id: "3", data: base({ date: "Dec 01, 2026" }) }], users, new Map());
  assert.deepEqual(rows.map((r) => r.documentId), ["2", "1", "3"]);
});

/* -------------------------------------------------------------- dates -- */

test("parseEntryDate reads the six stored formats", () => {
  const now = new Date(2026, 5, 1);
  assert.deepEqual(parseEntryDate("Nov 03, 2026", now), new Date(2026, 10, 3));
  assert.deepEqual(parseEntryDate("Tue 11/03/2026", now), new Date(2026, 10, 3));
  assert.deepEqual(parseEntryDate("Tue 11/03", now), new Date(2026, 10, 3));
  assert.deepEqual(parseEntryDate("11/03/2026", now), new Date(2026, 10, 3));
  assert.deepEqual(parseEntryDate("11/03", now), new Date(2026, 10, 3));
  assert.deepEqual(parseEntryDate("2026-11-03", now), new Date(2026, 10, 3));
  assert.equal(parseEntryDate("soon", now), null);
});

/* ------------------------------------------------------------- writes -- */

test("single approve writes status, approved_at, payment_amount, updated_at", () => {
  assert.deepEqual(approveUpdate(12.5, S), { status: "approved", approved_at: TS, payment_amount: 12.5, updated_at: TS });
});

test("approving an edit clears the edit fields; an incomplete row stays pending", () => {
  const edited = row({ documentId: "e", isEdited: true });
  assert.deepEqual(approveWithEditUpdate(edited, 4, S), {
    status: "approved",
    approved_at: TS,
    payment_amount: 4,
    updated_at: TS,
    edit_approved: true,
    edit_approved_at: TS,
    is_edited: false,
    original_data: DEL,
    employee_notes: DEL,
  });
  const incomplete = row({ documentId: "e", isEdited: true, end: "" });
  assert.equal(approveWithEditUpdate(incomplete, 4, S).status, "pending");
  assert.equal(approveWithEditUpdate(incomplete, 4, S).approved_at, null);
});

test("bulk approve: plain rows get four fields, edited rows the edit fields too", () => {
  assert.deepEqual(bulkApproveUpdate(row({ documentId: "p" }), 4, S), { status: "approved", approved_at: TS, payment_amount: 4, updated_at: TS });
  assert.deepEqual(bulkApproveUpdate(row({ documentId: "p", totalHours: "00:00" }), 0, S), { status: "pending", approved_at: null, payment_amount: 0, updated_at: TS });
  assert.equal(bulkApproveUpdate(row({ documentId: "e", isEdited: true }), 4, S).edit_approved, true);
  assert.equal(bulkApproveUpdate(row({ documentId: "e", isEdited: true, editApproved: true }), 4, S).edit_approved, undefined);
});

test("rejecting a plain document", () => {
  assert.deepEqual(rejectionFor({ status: "pending" }, "Too short", S), {
    update: { status: "rejected", rejected_at: TS, rejection_reason: "Too short", updated_at: TS },
    editDeclined: false,
  });
  assert.equal(rejectionFor(null, "r", S).editDeclined, false);
});

test("rejecting a document with a stored edit declines the edit and restores it", () => {
  const original = { clock_in_timestamp: "IN", clock_out_timestamp: "OUT", start_time: "9:00 AM", end_time: "10:00 AM", total_hours: "01:00", payment_amount: 4, effective_end_timestamp: "EFF" };
  const { update, editDeclined } = rejectionFor({ original_data: original, previous_status: "approved" }, "Wrong", S);
  assert.equal(editDeclined, true);
  assert.deepEqual(update, {
    clock_in_timestamp: "IN",
    clock_out_timestamp: "OUT",
    start_time: "9:00 AM",
    end_time: "10:00 AM",
    total_hours: "01:00",
    is_edited: false,
    edit_approved: false,
    original_data: DEL,
    edit_reverted_at: TS,
    updated_at: TS,
    edit_rejection_reason: "Wrong",
    rejection_reason: DEL,
    rejected_at: DEL,
    effective_end_timestamp: "EFF",
    payment_amount: 4,
    status: "approved",
  });
  const bare = editRejectionUpdate({ original_data: {} }, "r", S);
  assert.equal(bare.status, "pending");
  assert.equal(bare.effective_end_timestamp, DEL);
  assert.equal(bare.start_time, null);
  assert.equal("payment_amount" in bare, false);
});

test("revert restores the original times and keeps the status", () => {
  assert.deepEqual(revertUpdate({ start_time: "9:00 AM", total_pay: 3 }, S), {
    clock_in_timestamp: null,
    clock_out_timestamp: null,
    start_time: "9:00 AM",
    end_time: null,
    total_hours: null,
    is_edited: false,
    edit_approved: false,
    original_data: DEL,
    edit_reverted_at: TS,
    updated_at: TS,
    total_pay: 3,
  });
  assert.equal(revertUpdate({ effective_end_timestamp: null }, S).effective_end_timestamp, null);
  assert.equal("effective_end_timestamp" in revertUpdate({}, S), false);
});

/* ------------------------------------------------- audit and export -- */

test("audit column: month from the date range, else the first row; '—' without an audit", () => {
  const rows = [row({ documentId: "1", date: "Oct 30, 2026", teacherName: "Amy", teacherId: "u-amy" })];
  assert.equal(auditYearMonth(filters({ dateRange: { start: new Date(2026, 10, 1), end: new Date(2026, 10, 30) } }), rows, rows), "2026-11");
  assert.equal(auditYearMonth(filters({}), rows, rows), "2026-10");
  assert.equal(teacherIdForName(rows, "amy"), "u-amy");
  assert.equal(teacherIdForName(rows, null), null);
  assert.equal(auditHoursText({ totalWorkedHours: 12.345 }), "12.35");
  assert.equal(auditHoursText(null), "—");
});

test("export: seven columns sorted by teacher then date; file names", () => {
  const rows = [
    row({ documentId: "1", teacherName: "Bob", date: "Nov 03, 2026", hourlyRate: 10 }),
    row({ documentId: "2", teacherName: "Amy", date: "Nov 05, 2026", status: "approved", source: "clock_in", paymentAmount: 7.5 }),
    row({ documentId: "3", teacherName: "Amy", date: "Nov 01, 2026" }),
  ];
  assert.deepEqual(exportRows(rows, t), [
    ["Amy", "2026-11-01", "Math", "01:00", "4.00", "manual", "Pending"],
    ["Amy", "2026-11-05", "Math", "01:00", "7.50", "clock_in", "Approved"],
    ["Bob", "2026-11-03", "Math", "01:00", "10.00", "manual", "Pending"],
  ]);
  const now = new Date(2026, 11, 7);
  assert.equal(exportFileBase(filters({ statusFilter: "Pending" }), now), "timesheet_export_pending_2026-12-07");
  assert.equal(exportFileBase(filters({ dateRange: { start: new Date(2026, 10, 1), end: new Date(2026, 10, 30) } }), now), "timesheet_export_2026-11-01_to_2026-11-30_2026-12-07");
  assert.equal(toCsv(["a", "b"], [["x,y", 'q"']]), 'a,b\r\n"x,y","q"""');
});
