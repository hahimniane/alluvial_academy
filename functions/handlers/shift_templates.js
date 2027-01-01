const subjectRate = require('../utils/subject_rate');
const functions = require('firebase-functions');
const admin = require('firebase-admin');
const {onCall} = require('firebase-functions/v2/https');
const {onSchedule} = require('firebase-functions/v2/scheduler');
const {onDocumentDeleted, onDocumentDeletedWithAuthContext} = require('firebase-functions/v2/firestore');
const {DateTime} = require('luxon');
const {isDeepStrictEqual} = require('util');

const PROJECT_ID = process.env.GCP_PROJECT || process.env.GCLOUD_PROJECT || process.env.PROJECT_ID || '';
const TEMPLATE_COLLECTION = 'shift_templates';
const SHIFTS_COLLECTION = 'teaching_shifts';
const DEFAULT_MAX_DAYS_AHEAD = 10;

const _truthy = (value) =>
  value === true ||
  value === 1 ||
  value === '1' ||
  (typeof value === 'string' && value.toLowerCase() === 'true');

const _isAdminRole = (data) => {
  if (!data) return false;
  const role = (data.role || data.user_type || data.userType || '').toString().trim().toLowerCase();
  return (
    role === 'admin' ||
    role === 'super_admin' ||
    _truthy(data.is_admin) ||
    _truthy(data.isAdmin) ||
    _truthy(data.is_super_admin) ||
    _truthy(data.isSuperAdmin) ||
    _truthy(data.is_admin_teacher) ||
    _truthy(data.isAdminTeacher)
  );
};

const _isAdminUid = async (uid) => {
  if (!uid) return false;
  const doc = await admin.firestore().collection('users').doc(uid).get();
  if (!doc.exists) return false;
  return _isAdminRole(doc.data());
};

const _isTemplatesEnabledProject = () => {
  const id = (PROJECT_ID || '').toString().trim().toLowerCase();
  if (!id) return false;
  if (id === 'alluwal-dev' || id.includes('alluwal-dev') || id.endsWith('-dev') || id.includes('demo')) {
    return true;
  }
  if (id === 'alluwal-academy' || id.includes('alluwal-academy')) {
    return true;
  }
  return false;
};

const _assertTemplatesEnabledOrThrow = () => {
  if (_isTemplatesEnabledProject()) return;
  throw new functions.https.HttpsError(
    'failed-precondition',
    `Shift templates are not enabled for this project. (projectId=${PROJECT_ID || 'unknown'})`,
  );
};

const _normalizeTimezone = (timezone) => {
  const tz = (timezone || '').toString().trim();
  if (!tz) return 'UTC';
  const test = DateTime.now().setZone(tz);
  if (test.isValid) return tz;
  return 'UTC';
};

const _parseHHmm = (value) => {
  const raw = (value || '').toString().trim();
  const match = raw.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) {
    throw new functions.https.HttpsError('invalid-argument', `Invalid time format (expected HH:mm): "${raw}"`);
  }
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    throw new functions.https.HttpsError('invalid-argument', `Invalid time value: "${raw}"`);
  }
  return {hour, minute};
};

const _toJsDate = (value) => {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (typeof value.toDate === 'function') return value.toDate();
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return null;
};

const _toTimestamp = (value) => {
  const date = _toJsDate(value);
  if (!date) return null;
  return admin.firestore.Timestamp.fromDate(date);
};

const _toTimestampInTimezone = (value, timezone) => {
  if (!value) return null;

  // Firestore Timestamp (admin/sdk) or Timestamp-like
  if (typeof value.toDate === 'function') {
    const date = value.toDate();
    if (!date || Number.isNaN(date.getTime())) return null;
    return admin.firestore.Timestamp.fromDate(date);
  }

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return admin.firestore.Timestamp.fromDate(value);
  }

  if (typeof value === 'string') {
    const raw = value.trim();
    // Date-only values are treated as calendar days in the admin timezone.
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      const dt = DateTime.fromISO(raw, {zone: timezone}).startOf('day');
      if (!dt.isValid) return null;
      return admin.firestore.Timestamp.fromDate(dt.toJSDate());
    }
  }

  return _toTimestamp(value);
};

const _dateKey = (dt) => dt.toISODate();

const _matchesRecurrence = ({day, recurrence, adminTimezone}) => {
  const type = (recurrence?.type || 'none').toString().trim().toLowerCase();
  if (type === 'none') return false;

  const excludedWeekdays = Array.isArray(recurrence?.excludedWeekdays) ? recurrence.excludedWeekdays : [];
  if (excludedWeekdays.includes(day.weekday)) return false;

  const excludedDates = Array.isArray(recurrence?.excludedDates) ? recurrence.excludedDates : [];
  if (excludedDates.length > 0) {
    const excludedKeys = new Set(
      excludedDates
        .map((d) => _toJsDate(d))
        .filter(Boolean)
        .map((d) => _dateKey(DateTime.fromJSDate(d, {zone: adminTimezone}).startOf('day'))),
    );
    if (excludedKeys.has(_dateKey(day))) return false;
  }

  switch (type) {
    case 'daily':
      return true;
    case 'weekly': {
      const selected = Array.isArray(recurrence?.selectedWeekdays) ? recurrence.selectedWeekdays : [];
      return selected.includes(day.weekday);
    }
    case 'monthly': {
      const selectedDays = Array.isArray(recurrence?.selectedMonthDays) ? recurrence.selectedMonthDays : [];
      return selectedDays.includes(day.day);
    }
    case 'yearly': {
      const selectedMonths = Array.isArray(recurrence?.selectedMonths) ? recurrence.selectedMonths : [];
      return selectedMonths.includes(day.month);
    }
    default:
      return false;
  }
};


/**
 * A template can be paused for a PERIOD (a student travels, a Ramadan break)
 * instead of switched off entirely. The template stays active — the generator
 * simply skips days inside the window, so generation resumes by itself the day
 * after `pause_end` with no cron and no admin action.
 */
const _isDayPaused = ({day, template, adminTimezone}) => {
  const startRaw = _toJsDate(template.pause_start);
  const endRaw = _toJsDate(template.pause_end);
  if (!startRaw && !endRaw) return false;
  const dayKey = _dateKey(day);
  if (startRaw) {
    const startKey = _dateKey(DateTime.fromJSDate(startRaw, {zone: adminTimezone}).startOf('day'));
    if (dayKey < startKey) return false;
  }
  if (endRaw) {
    const endKey = _dateKey(DateTime.fromJSDate(endRaw, {zone: adminTimezone}).startOf('day'));
    if (dayKey > endKey) return false;
  }
  return true;
};

const _hasConflictingShift = async ({teacherId, shiftStartUtc, shiftEndUtc, ignoreShiftId = null}) => {
  const db = admin.firestore();

  const startUtc = DateTime.fromJSDate(shiftStartUtc, {zone: 'utc'});
  const startOfDay = startUtc.startOf('day');
  const rangeStart = startOfDay.minus({days: 1}).toJSDate();
  const rangeEnd = startOfDay.plus({days: 2}).toJSDate(); // end of day +1

  let docs = [];
  try {
    const snap = await db
      .collection(SHIFTS_COLLECTION)
      .where('teacher_id', '==', teacherId)
      .where('shift_start', '>=', admin.firestore.Timestamp.fromDate(rangeStart))
      .where('shift_start', '<', admin.firestore.Timestamp.fromDate(rangeEnd))
      .get();
    docs = snap.docs;
  } catch (err) {
    const missingIndex =
      err?.code === 9 && typeof err?.message === 'string' && err.message.toLowerCase().includes('index');
    if (!missingIndex) throw err;
    const snap = await db.collection(SHIFTS_COLLECTION).where('teacher_id', '==', teacherId).get();
    docs = snap.docs;
  }

  for (const doc of docs) {
    if (ignoreShiftId && doc.id === ignoreShiftId) continue;
    const data = doc.data() || {};
    const existingStart = _toJsDate(data.shift_start);
    const existingEnd = _toJsDate(data.shift_end);
    if (!existingStart || !existingEnd) continue;

    const overlaps = shiftStartUtc < existingEnd && shiftEndUtc > existingStart;
    if (overlaps) return true;
  }
  return false;
};

// Returns a skip reason when an existing generated shift must be left
// untouched by regeneration, or null when it's safe to overwrite/recreate.
const _shouldSkipRegenerationForExistingShift = (existingData, {now = Date.now()} = {}) => {
  if (!existingData) return null;
  if (existingData.teacher_modified || existingData.teacher_modified_at) {
    return 'teacher_modified';
  }
  if (existingData.admin_modified || existingData.admin_modified_at) {
    return 'admin_modified';
  }
  // A class that is offered, or that another teacher took over, no longer
  // matches its template on purpose. Regenerating it would hand it back to
  // the template's teacher and move the pay with it.
  if (existingData.is_published === true || existingData.claimed_via_shift_trade === true) {
    return 'shift_trade';
  }
  // Handed to a substitute (the Reassign button records who it came from).
  // Rewriting it would put the original teacher back on a class somebody
  // else taught, and the substitute's clock-in would then belong to nobody.
  if (
    existingData.original_teacher_id ||
    existingData.reassigned_at ||
    existingData.reassigned_by ||
    existingData.shift_trade_from_teacher_id
  ) {
    return 'reassigned';
  }
  const status = (existingData.status || '').toString().trim().toLowerCase();
  if (status === 'deleted') {
    return 'deleted';
  }
  if ([
    'completed',
    'fullycompleted',
    'partiallycompleted',
    'inprogress',
    'cancelled',
    'active',
    'missed',
  ].includes(status)) {
    return 'terminal_state';
  }
  // A class that has already started is a record of what happened, whatever
  // its status says: the template only ever describes classes still to come.
  const start = _toJsDate(existingData.shift_start);
  if (start && start.getTime() <= now) {
    return 'already_started';
  }
  return null;
};

/**
 * Why the generator must not create a class on this time slot, or null when
 * it may go on to the conflict check.
 *
 * `already_started`: a template describes classes still to come. The nightly
 * run starts its walk at "today" in the admin's timezone, so most of today is
 * already behind it. A slot left empty earlier in the day (the class was
 * deleted, or the class that occupied the slot was moved away) used to be
 * filled in after the fact; the class then had no clock-in, because it did not
 * exist while it was supposed to be taught, and the teacher was marked as
 * having missed it.
 *
 * `first_class_holds_slot`: the first class of a series is its own document
 * (`base_shift_id`), not a generated one, and only the conflict check kept the
 * generator off its slot. Once an admin moved that class to another time the
 * slot looked free and a copy of the class appeared on the old time.
 */
const _slotSkipReason = ({shiftStartMs, nowMs, baseShiftStartMs = null, baseShiftExists = false}) => {
  if (!(shiftStartMs > nowMs)) return 'already_started';
  if (baseShiftExists && baseShiftStartMs !== null && shiftStartMs === baseShiftStartMs) {
    return 'first_class_holds_slot';
  }
  return null;
};

const _buildGeneratedShiftId = ({templateId, shiftStartUtc}) => {
  const seconds = Math.floor(shiftStartUtc.toSeconds());
  // Avoid double tpl_ prefix if the templateId already has it
  const prefix = templateId.startsWith('tpl_') ? '' : 'tpl_';
  return `${prefix}${templateId}_${seconds}`;
};

const _generateAutoName = (teacherName, subject, studentNames) => {
  let subjectName = subject || '';
  switch (subject) {
    case 'quranStudies': subjectName = 'Quran'; break;
    case 'hadithStudies': subjectName = 'Hadith'; break;
    case 'fiqh': subjectName = 'Fiqh'; break;
    case 'arabicLanguage': subjectName = 'Arabic'; break;
    case 'islamicHistory': subjectName = 'Islamic History'; break;
    case 'aqeedah': subjectName = 'Aqeedah'; break;
    default:
      if (subjectName.length > 0) {
        subjectName = subjectName.charAt(0).toUpperCase() + subjectName.slice(1);
      }
      break;
  }
  
  if (!studentNames || studentNames.length === 0) {
    return `${teacherName} - ${subjectName}`;
  } else if (studentNames.length === 1) {
    return `${teacherName} - ${subjectName} - ${studentNames[0]}`;
  } else if (studentNames.length <= 3) {
    return `${teacherName} - ${subjectName} - ${studentNames.join(', ')}`;
  } else {
    return `${teacherName} - ${subjectName} - ${studentNames.slice(0, 2).join(', ')} +${studentNames.length - 2} more`;
  }
};

const _isTeachingCategory = (category) =>
  String(category || 'teaching').trim().toLowerCase() === 'teaching';

// A class is taught in a subject: every audit, invoice and report groups hours
// by it, and a template saved without one generates subject-less shifts for
// months. Non-teaching categories (meetings, leadership, training) carry none.
const _assertTeachingSubjectOrThrow = ({category, subject}) => {
  if (!_isTeachingCategory(category)) return;
  if (String(subject ?? '').trim()) return;
  throw new functions.https.HttpsError('invalid-argument', 'Pick a subject for this class.');
};

const _defaultVideoProviderForCategory = (category) =>
  String(category || 'teaching').trim().toLowerCase() === 'teaching'
    ? 'zoom'
    : 'realtimekit';

// Would saving `generated` over `existing` change anything a reader can see?
// Compares only the fields the generator owns (so hub ids, attendance and
// other fields added later never force a rewrite) and ignores the two
// timestamps every generation stamps fresh. Timestamps compare by instant.
const GENERATED_SHIFT_VOLATILE_FIELDS = new Set(['created_at', 'last_modified']);
const _comparableShiftValue = (value) => {
  if (value === undefined) return null;
  if (value === null || typeof value !== 'object') return value;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value.toDate === 'function') return value.toDate().getTime();
  if (value instanceof Date) return value.getTime();
  if (Array.isArray(value)) return value.map(_comparableShiftValue);
  const out = {};
  for (const key of Object.keys(value).sort()) out[key] = _comparableShiftValue(value[key]);
  return out;
};
const _generatedShiftUnchanged = (existing, generated) => {
  if (!existing || !generated) return false;
  for (const key of Object.keys(generated)) {
    if (GENERATED_SHIFT_VOLATILE_FIELDS.has(key)) continue;
    if (!isDeepStrictEqual(
      _comparableShiftValue(existing[key]),
      _comparableShiftValue(generated[key]),
    )) return false;
  }
  return true;
};

const _buildGeneratedShiftData = ({templateId, shiftId, template, shiftStartUtc, shiftEndUtc}) => {
  const category = template.category || template.shift_category || 'teaching';
  const videoProvider = (
    template.video_provider ||
    template.videoProvider ||
    _defaultVideoProviderForCategory(category)
  ).toString().trim().toLowerCase();

  let autoName = template.auto_generated_name;
  if (!autoName) {
    autoName = _generateAutoName(template.teacher_name, template.subject, template.student_names || []);
  }

  return {
    id: shiftId,
    teacher_id: template.teacher_id,
    teacher_name: template.teacher_name,
    student_ids: template.student_ids || [],
    student_names: template.student_names || [],
    shift_start: admin.firestore.Timestamp.fromDate(shiftStartUtc.toJSDate()),
    shift_end: admin.firestore.Timestamp.fromDate(shiftEndUtc.toJSDate()),
    admin_timezone: template.admin_timezone || 'UTC',
    teacher_timezone: template.teacher_timezone || 'UTC',
    subject: template.subject,
    subject_id: template.subject_id || null,
    subject_display_name: template.subject_display_name || null,
    auto_generated_name: autoName,
    custom_name: template.custom_name || null,
    hourly_rate: template.hourly_rate ?? null,
    status: 'scheduled',
    created_by_admin_id: template.created_by_admin_id || null,
    created_by_name: template.created_by_name || null,
    created_by_email: template.created_by_email || null,
    created_at: admin.firestore.Timestamp.now(),
    last_modified: admin.firestore.Timestamp.now(),
    recurrence: template.recurrence || 'none',
    enhanced_recurrence: template.enhanced_recurrence || {type: 'none'},
    recurrence_end_date: template.recurrence_end_date || null,
    recurrence_settings: template.recurrence_settings || null,
    recurrence_series_id: template.recurrence_series_id || null,
    series_created_at: template.series_created_at || null,
    notes: template.notes || null,
    shift_category: category,
    leader_role: template.leader_role || null,
    video_provider: videoProvider,
    livekit_room_name: videoProvider === 'livekit' ? `shift_${shiftId}` : null,
    realtimekit_recording_enabled: template.realtimekit_recording_enabled === true,
    generated_from_template: true,
    template_id: templateId,
  };
};

// Rolling window materialization (dev only):
// Generates upcoming shifts for templates, capped by max_days_ahead.
const _generateShiftsForTemplate = async ({templateId, template: rawTemplate}) => {
  const db = admin.firestore();

  // No class is created without a subject: a subject-less template is skipped
  // (and says why) until an admin picks one.
  let template = rawTemplate;
  if (_isTeachingCategory(template.category || template.shift_category)) {
    if (!subjectRate.hasSubject(template)) {
      console.warn(`[shift_templates] ${templateId} has no subject; not generating classes`);
      await db.collection('shift_templates').doc(templateId)
        .set({generation_blocked_reason: 'no_subject', generation_blocked_at: admin.firestore.FieldValue.serverTimestamp()}, {merge: true})
        .catch((e) => console.error(`[shift_templates] could not flag ${templateId}`, e));
      return {created: 0, skippedNoSubject: true};
    }
    if (template.generation_blocked_reason) {
      await db.collection('shift_templates').doc(templateId)
        .set({generation_blocked_reason: admin.firestore.FieldValue.delete(), generation_blocked_at: admin.firestore.FieldValue.delete()}, {merge: true})
        .catch((e) => console.error(`[shift_templates] could not unflag ${templateId}`, e));
    }
    if (!(Number(template.hourly_rate) > 0)) {
      template = {...template, hourly_rate: (await subjectRate.resolveSubjectRate(db, template)).rate};
    }
  }

  const adminTimezone = _normalizeTimezone(template.admin_timezone || 'UTC');
  const {hour: startHour, minute: startMinute} = _parseHHmm(template.start_time);
  const durationMinutes = Number(template.duration_minutes || 0);
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
    throw new functions.https.HttpsError('invalid-argument', 'duration_minutes must be a positive number');
  }

  const nowAdminDay = DateTime.now().setZone(adminTimezone).startOf('day');
  const maxDaysAhead = Number(template.max_days_ahead || DEFAULT_MAX_DAYS_AHEAD);
  const horizonExclusive = nowAdminDay.plus({days: maxDaysAhead});

  const baseShiftStart = _toJsDate(template.base_shift_start);
  const baseStartDay = baseShiftStart
    ? DateTime.fromJSDate(baseShiftStart, {zone: adminTimezone}).startOf('day')
    : null;

  const recurrence = template.enhanced_recurrence || {type: 'none'};
  const endDateValue = recurrence.endDate || template.recurrence_end_date;
  const endDate = _toJsDate(endDateValue);
  const endDay = endDate ? DateTime.fromJSDate(endDate, {zone: adminTimezone}).startOf('day') : null;

  let created = 0;
  let skippedConflicts = 0;
  let skippedTeacherModified = 0;
  let skippedAdminModified = 0;
  let skippedDeleted = 0;
  let skippedTerminalState = 0;
  let skippedNotStarted = 0;
  let skippedOutsideEndDate = 0;
  let skippedNoMatch = 0;
  let skippedPaused = 0;
  let skippedUnchanged = 0;
  let skippedAlreadyStarted = 0;
  let skippedFirstClassHoldsSlot = 0;

  const nowMs = Date.now();
  const baseShiftId = (template.base_shift_id || '').toString().trim();
  const baseShiftStartMs = baseShiftStart ? baseShiftStart.getTime() : null;
  // Read at most once, and only when a slot actually lands on the first
  // class's original time.
  let baseShiftExists = null;

  let batch = db.batch();
  let pendingWrites = 0;

  for (let cursor = nowAdminDay; cursor < horizonExclusive; cursor = cursor.plus({days: 1})) {
    const day = cursor.startOf('day');

    if (baseStartDay && day < baseStartDay) {
      skippedNotStarted += 1;
      continue;
    }

    if (endDay && day > endDay) {
      skippedOutsideEndDate += 1;
      continue;
    }

    if (!_matchesRecurrence({day, recurrence, adminTimezone})) {
      skippedNoMatch += 1;
      continue;
    }

    if (_isDayPaused({day, template, adminTimezone})) {
      skippedPaused += 1;
      continue;
    }

    // Per-day time slots: use slot for this weekday if present
    let dayStartHour = startHour;
    let dayStartMinute = startMinute;
    let dayDurationMinutes = durationMinutes;
    const weekdaySlots = recurrence.weekdayTimeSlots;
    if (Array.isArray(weekdaySlots) && weekdaySlots.length > 0) {
      const slot = weekdaySlots.find((s) => s && Number(s.weekday) === day.weekday);
      if (slot) {
        dayStartHour = Number(slot.start_hour);
        dayStartMinute = Number(slot.start_minute);
        const endH = Number(slot.end_hour);
        const endM = Number(slot.end_minute);
        dayDurationMinutes = (endH * 60 + endM) - (dayStartHour * 60 + dayStartMinute);
        if (dayDurationMinutes <= 0) dayDurationMinutes += 24 * 60; // cross-midnight
      }
    }

    const shiftStart = day.set({hour: dayStartHour, minute: dayStartMinute, second: 0, millisecond: 0});
    const shiftEnd = shiftStart.plus({minutes: dayDurationMinutes});
    const shiftStartUtc = shiftStart.toUTC();
    const shiftEndUtc = shiftEnd.toUTC();

    const generatedShiftId = _buildGeneratedShiftId({templateId, shiftStartUtc});
    const shiftRef = db.collection(SHIFTS_COLLECTION).doc(generatedShiftId);

    const shiftStartMs = shiftStartUtc.toMillis();
    if (
      baseShiftExists === null &&
      baseShiftId &&
      baseShiftId !== generatedShiftId &&
      baseShiftStartMs !== null &&
      shiftStartMs === baseShiftStartMs &&
      shiftStartMs > nowMs
    ) {
      baseShiftExists = (await db.collection(SHIFTS_COLLECTION).doc(baseShiftId).get()).exists;
    }
    const slotSkip = _slotSkipReason({
      shiftStartMs,
      nowMs,
      baseShiftStartMs,
      baseShiftExists: baseShiftExists === true,
    });
    if (slotSkip === 'already_started') {
      skippedAlreadyStarted += 1;
      continue;
    }
    if (slotSkip === 'first_class_holds_slot') {
      skippedFirstClassHoldsSlot += 1;
      continue;
    }

    // Check the deterministic slot doc first so admin/teacher edits are never
    // overwritten (and so conflict checks don't mask those skip reasons).
    const existingShift = await shiftRef.get();
    if (existingShift.exists) {
      const existingData = existingShift.data() || {};
      const skipReason = _shouldSkipRegenerationForExistingShift(existingData);
      if (skipReason === 'teacher_modified') {
        console.log(`[shift_templates] Skipping shift ${generatedShiftId}: teacher-modified`);
        skippedTeacherModified += 1;
        continue;
      }
      if (skipReason === 'admin_modified') {
        console.log(`[shift_templates] Skipping shift ${generatedShiftId}: admin-modified`);
        skippedAdminModified += 1;
        continue;
      }
      if (skipReason === 'shift_trade') {
        console.log(`[shift_templates] Skipping shift ${generatedShiftId}: offered or traded`);
        skippedTeacherModified += 1;
        continue;
      }
      if (skipReason === 'deleted') {
        console.log(`[shift_templates] Skipping shift ${generatedShiftId}: marked deleted`);
        skippedDeleted += 1;
        continue;
      }
      if (skipReason === 'reassigned') {
        console.log(`[shift_templates] Skipping shift ${generatedShiftId}: taught by a substitute`);
        skippedTeacherModified += 1;
        continue;
      }
      if (skipReason) {
        skippedTerminalState += 1;
        continue;
      }
    }

    const hasConflict = await _hasConflictingShift({
      teacherId: template.teacher_id,
      shiftStartUtc: shiftStartUtc.toJSDate(),
      shiftEndUtc: shiftEndUtc.toJSDate(),
      ignoreShiftId: generatedShiftId,
    });

    if (hasConflict) {
      skippedConflicts += 1;
      continue;
    }

    const shiftData = _buildGeneratedShiftData({
      templateId,
      shiftId: generatedShiftId,
      template,
      shiftStartUtc,
      shiftEndUtc,
    });

    // Re-saving a shift the template already produced, unchanged, is not a
    // no-op: every write fans out to five triggers that re-run the Zoom hub
    // guardrails and provisioning. Thousands of these every midnight were
    // most of that hour's Firestore bill. Only write when something differs.
    if (existingShift.exists &&
        _generatedShiftUnchanged(existingShift.data() || {}, shiftData)) {
      skippedUnchanged += 1;
      continue;
    }

    batch.set(shiftRef, shiftData, {merge: true});
    created += 1;
    pendingWrites += 1;

    if (pendingWrites >= 450) {
      await batch.commit();
      batch = db.batch();
      pendingWrites = 0;
    }
  }

  if (pendingWrites > 0) {
    await batch.commit();
  }

  if (created === 0 && skippedNoMatch === maxDaysAhead) {
    // Help distinguish misconfigured templates from legitimate "no shifts in window" scenarios.
    console.log(`[shift_templates] Template ${templateId}: no matching days in window.`);
  }

  await db
    .collection(TEMPLATE_COLLECTION)
    .doc(templateId)
    .set(
      {
        last_generated_date: nowAdminDay.toISODate(),
        last_modified: admin.firestore.FieldValue.serverTimestamp(),
      },
      {merge: true},
    );

  return {created, skippedConflicts, skippedTeacherModified, skippedAdminModified, skippedDeleted, skippedTerminalState, skippedNotStarted, skippedOutsideEndDate, skippedNoMatch, skippedPaused, skippedUnchanged, skippedAlreadyStarted, skippedFirstClassHoldsSlot};
};

// Remove legacy generated shifts so the dev UI doesn't show duplicates.
// Safe-guard: only deletes docs that were marked `generated_from_template: true`
// and are still in non-terminal states (scheduled/missed).
/** Shared predicate: may cleanup delete this generated shift? */
const _cleanupCandidateFilter = (data, {templateId = null, now = Date.now()} = {}) => {
  if (!data) return false;
  if (templateId && (data.template_id || '').toString() !== templateId) return false;
  const status = (data.status || '').toString().trim().toLowerCase();
  if (status !== 'scheduled' && status !== 'missed') return false;
  const start = _toJsDate(data.shift_start);
  if (!start || start.getTime() <= now) return false;
  return true;
};

const _cleanupGeneratedShifts = async ({templateId = null} = {}) => {
  const db = admin.firestore();
  // Scope the read to the one template when we have it — an unscoped read
  // pulls every generated shift in the collection into memory and OOM-kills
  // the 256MiB container once the collection is large (seen at ~9k shifts).
  let query = db.collection(SHIFTS_COLLECTION).where('generated_from_template', '==', true);
  if (templateId) {
    query = query.where('template_id', '==', templateId);
  }
  const snap = await query.get();
  const docs = snap.docs;

  // Cleanup only ever removes classes that have NOT STARTED yet. A class that
  // already happened is a record — a missed one carries attendance history, a
  // finished one carries pay — and regeneration/deactivation must never reach
  // backwards into it.
  const cutoff = Date.now();
  const candidates = docs.filter((doc) => _cleanupCandidateFilter(doc.data(), {templateId, now: cutoff}));

  if (candidates.length === 0) return {deleted: 0};

  let deleted = 0;
  for (let i = 0; i < candidates.length; i += 450) {
    const chunk = candidates.slice(i, i + 450);
    const batch = db.batch();
    for (const doc of chunk) {
      batch.delete(doc.ref);
    }
    await batch.commit();
    deleted += chunk.length;
  }

  return {deleted};
};

const createShiftTemplate = onCall({memory: '512MiB'}, async (request) => {
  _assertTemplatesEnabledOrThrow();

  if (!request.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Authentication required');
  }

  const uid = request.auth.uid;
  const isAdmin = await _isAdminUid(uid);
  if (!isAdmin) {
    throw new functions.https.HttpsError('permission-denied', 'Admin access required');
  }

  const data = request.data || {};
  const teacherId = (data.teacher_id || '').toString().trim();
  const baseShiftId = (data.base_shift_id || '').toString().trim();
  if (!teacherId || !baseShiftId) {
    throw new functions.https.HttpsError('invalid-argument', 'teacher_id and base_shift_id are required');
  }
  _assertTeachingSubjectOrThrow({category: data.category, subject: data.subject});

  const adminTimezone = _normalizeTimezone(data.admin_timezone || 'UTC');
  const teacherTimezone = _normalizeTimezone(data.teacher_timezone || 'UTC');

  const baseShiftStart = _toTimestamp(data.base_shift_start);
  const baseShiftEnd = _toTimestamp(data.base_shift_end);
  if (!baseShiftStart || !baseShiftEnd) {
    throw new functions.https.HttpsError(
      'invalid-argument',
      'base_shift_start and base_shift_end are required (ISO timestamps)',
    );
  }

  const recurrenceInput = data.enhanced_recurrence || {};
  const templateRecurrence = {
    type: (recurrenceInput.type || 'none').toString().trim().toLowerCase(),
    endDate: _toTimestampInTimezone(recurrenceInput.endDate, adminTimezone),
    excludedDates: Array.isArray(recurrenceInput.excludedDates)
      ? recurrenceInput.excludedDates.map((d) => _toTimestampInTimezone(d, adminTimezone)).filter(Boolean)
      : [],
    excludedWeekdays: Array.isArray(recurrenceInput.excludedWeekdays)
      ? recurrenceInput.excludedWeekdays.map((n) => Number(n)).filter((n) => Number.isInteger(n))
      : [],
    selectedWeekdays: Array.isArray(recurrenceInput.selectedWeekdays)
      ? recurrenceInput.selectedWeekdays.map((n) => Number(n)).filter((n) => Number.isInteger(n))
      : [],
    selectedMonthDays: Array.isArray(recurrenceInput.selectedMonthDays)
      ? recurrenceInput.selectedMonthDays.map((n) => Number(n)).filter((n) => Number.isInteger(n))
      : [],
    selectedMonths: Array.isArray(recurrenceInput.selectedMonths)
      ? recurrenceInput.selectedMonths.map((n) => Number(n)).filter((n) => Number.isInteger(n))
      : [],
  };

  if (!['daily', 'weekly', 'monthly', 'yearly'].includes(templateRecurrence.type)) {
    throw new functions.https.HttpsError(
      'invalid-argument',
      `Unsupported recurrence type "${templateRecurrence.type}"`,
    );
  }
  if (templateRecurrence.type === 'weekly' && templateRecurrence.selectedWeekdays.length === 0) {
    throw new functions.https.HttpsError('invalid-argument', 'weekly recurrence requires selectedWeekdays');
  }
  if (templateRecurrence.type === 'monthly' && templateRecurrence.selectedMonthDays.length === 0) {
    throw new functions.https.HttpsError('invalid-argument', 'monthly recurrence requires selectedMonthDays');
  }
  if (templateRecurrence.type === 'yearly' && templateRecurrence.selectedMonths.length === 0) {
    throw new functions.https.HttpsError('invalid-argument', 'yearly recurrence requires selectedMonths');
  }

  const templateId = baseShiftId;
  const templateRef = admin.firestore().collection(TEMPLATE_COLLECTION).doc(templateId);

  const templateDoc = {
    teacher_id: teacherId,
    teacher_name: (data.teacher_name || '').toString().trim(),
    student_ids: Array.isArray(data.student_ids) ? data.student_ids : [],
    student_names: Array.isArray(data.student_names) ? data.student_names : [],
    start_time: (data.start_time || '').toString().trim(),
    end_time: (data.end_time || '').toString().trim(),
    duration_minutes: Number(data.duration_minutes || 0),
    admin_timezone: adminTimezone,
    teacher_timezone: teacherTimezone,
    enhanced_recurrence: templateRecurrence,
    recurrence: (data.recurrence || 'none').toString().trim().toLowerCase(),
    recurrence_series_id: data.recurrence_series_id || null,
    series_created_at: _toTimestamp(data.series_created_at),
    recurrence_end_date:
      _toTimestampInTimezone(data.recurrence_end_date, adminTimezone) || templateRecurrence.endDate || null,
    recurrence_settings: data.recurrence_settings || null,
    subject: (data.subject || '').toString().trim(),
    subject_id: data.subject_id || null,
    subject_display_name: data.subject_display_name || null,
    hourly_rate: data.hourly_rate ?? null,
    auto_generated_name: data.auto_generated_name || null,
    custom_name: data.custom_name || null,
    notes: data.notes || null,
    category: (data.category || 'teaching').toString().trim(),
    leader_role: data.leader_role || null,
    video_provider: (
      data.video_provider ||
      _defaultVideoProviderForCategory(data.category || 'teaching')
    ).toString().trim().toLowerCase(),
    realtimekit_recording_enabled: data.realtimekit_recording_enabled === true,
    created_by_admin_id: data.created_by_admin_id || uid,
    created_by_name: data.created_by_name || null,
    created_by_email: data.created_by_email || null,
    created_at: admin.firestore.FieldValue.serverTimestamp(),
    last_modified: admin.firestore.FieldValue.serverTimestamp(),
    is_active: true,
    last_generated_date: null,
    max_days_ahead: Number(data.max_days_ahead || DEFAULT_MAX_DAYS_AHEAD),
    base_shift_id: baseShiftId,
    base_shift_start: baseShiftStart,
    base_shift_end: baseShiftEnd,
  };

  // Validate time fields early (gives clearer errors).
  _parseHHmm(templateDoc.start_time);
  _parseHHmm(templateDoc.end_time);
  if (!Number.isFinite(templateDoc.duration_minutes) || templateDoc.duration_minutes <= 0) {
    throw new functions.https.HttpsError('invalid-argument', 'duration_minutes must be a positive number');
  }

  // A class pays its subject's rate unless one was set; a class with no rate
  // pays $0 for every hour taught.
  if (_isTeachingCategory(templateDoc.category) && !(Number(templateDoc.hourly_rate) > 0)) {
    templateDoc.hourly_rate = (await subjectRate.resolveSubjectRate(admin.firestore(), templateDoc)).rate;
  }

  await templateRef.set(templateDoc, {merge: true});

  // Best-effort cleanup of any legacy materialized shifts for this template.
  let deleted = 0;
  try {
    const result = await _cleanupGeneratedShifts({templateId});
    deleted = result.deleted;
  } catch (err) {
    console.warn(`[shift_templates] Failed to cleanup generated shifts for template ${templateId}:`, err);
  }

  let generated = null;
  try {
    generated = await _generateShiftsForTemplate({templateId, template: templateDoc});
  } catch (err) {
    console.warn(`[shift_templates] Failed to generate shifts for template ${templateId}:`, err);
  }

  return {templateId, cleanup_deleted: deleted, generated};
});

const generateShiftsForTemplateCallable = onCall(async (request) => {
  _assertTemplatesEnabledOrThrow();

  if (!request.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Authentication required');
  }

  const uid = request.auth.uid;
  const isAdmin = await _isAdminUid(uid);
  if (!isAdmin) {
    throw new functions.https.HttpsError('permission-denied', 'Admin access required');
  }

  const templateId = (request.data?.templateId || request.data?.template_id || '').toString().trim();
  if (!templateId) {
    throw new functions.https.HttpsError('invalid-argument', 'templateId is required');
  }

  const doc = await admin.firestore().collection(TEMPLATE_COLLECTION).doc(templateId).get();
  if (!doc.exists) {
    throw new functions.https.HttpsError('not-found', 'Template not found');
  }

  const template = doc.data() || {};
  if (template.is_active === false) {
    return {templateId, cleanup_deleted: 0, skippedInactive: true};
  }

  const result = await _generateShiftsForTemplate({templateId, template});
  return {templateId, generated: result};
});

/**
 * Nightly generation.
 *
 * This ran on the 60s default and timed out every night, silently: Cloud Run
 * returned 504, the templates it had not reached yet were simply not
 * generated, and because the query came back in document-id order the SAME
 * tail was dropped every time. 148 of 308 active templates had not generated
 * for over a fortnight, the oldest since March, and their classes never
 * appeared for anyone.
 *
 * Two things keep that from recurring. The timeout is now sized for the work,
 * and templates are processed stalest-first, so a run that does run out of
 * time still advances the ones furthest behind instead of re-doing the same
 * prefix. The summary line reports how many were left, so a partial run is
 * visible rather than silent.
 */
const generateDailyShifts = onSchedule({
  schedule: '0 0 * * *',
  timeZone: 'Etc/UTC',
  timeoutSeconds: 1800,
  memory: '512MiB',
}, async () => {
  if (!_isTemplatesEnabledProject()) {
    console.log(
      `[shift_templates] Skipping daily generation on disabled project (${PROJECT_ID || 'unknown'}).`,
    );
    return;
  }

  const db = admin.firestore();

  const templatesSnap = await db
    .collection(TEMPLATE_COLLECTION)
    .where('is_active', '==', true)
    .get();

  if (templatesSnap.empty) {
    console.log('[shift_templates] No active templates found for daily generation.');
    return;
  }

  let created = 0;
  let skipped = 0;
  let processed = 0;
  const teacherShiftCounts = new Map(); // teacherId -> { name, shiftsCreated }

  // Stalest first. Ordering in the query would drop templates that have no
  // last_generated_date at all, which are precisely the ones never generated,
  // so it is done here instead. An empty date sorts first for the same reason.
  const orderedTemplates = [...templatesSnap.docs].sort((a, b) => {
    const left = (a.data() || {}).last_generated_date || '';
    const right = (b.data() || {}).last_generated_date || '';
    return String(left).localeCompare(String(right));
  });

  for (const doc of orderedTemplates) {
    const templateId = doc.id;
    const template = doc.data() || {};
    try {
      const result = await _generateShiftsForTemplate({templateId, template});
      const shiftsCreated = result.created || 0;
      created += shiftsCreated;
      skipped += (result.skippedConflicts || 0) + (result.skippedNoMatch || 0);

      // Track teacher if shifts were created
      if (shiftsCreated > 0) {
        const teacherId = template.teacher_id;
        const teacherName = template.teacher_name || 'Unknown Teacher';
        if (teacherShiftCounts.has(teacherId)) {
          const existing = teacherShiftCounts.get(teacherId);
          existing.shiftsCreated += shiftsCreated;
        } else {
          teacherShiftCounts.set(teacherId, {
            name: teacherName,
            shiftsCreated: shiftsCreated,
          });
        }
      }
    } catch (err) {
      console.error(`[shift_templates] Failed daily generation for ${templateId}:`, err);
    }
    processed += 1;
  }

  const unreached = orderedTemplates.length - processed;
  console.log(
    `[shift_templates] Daily generation done. created=${created} skipped=${skipped} ` +
      `processed=${processed}/${orderedTemplates.length} unreached=${unreached}`,
  );
  if (unreached > 0) {
    console.error(
      `[shift_templates] ${unreached} templates were not reached this run — their classes were not generated.`,
    );
  }

  // Send email report
  try {
    const {sendDailyShiftGenerationReport} = require('../services/email/senders');
    const runDate = DateTime.now().setZone('America/New_York').toFormat('cccc, LLLL d, yyyy');

    // Convert map to array sorted by shifts created
    const teachersAffected = Array.from(teacherShiftCounts.values())
      .sort((a, b) => b.shiftsCreated - a.shiftsCreated);

    await sendDailyShiftGenerationReport({
      totalTemplates: templatesSnap.size,
      totalShiftsCreated: created,
      totalSkipped: skipped,
      teachersAffected,
      runDate,
    });

    console.log('[shift_templates] Daily generation email report sent successfully.');
  } catch (emailErr) {
    console.error('[shift_templates] Failed to send email report:', emailErr);
  }
});

/** Name and email for an audit line, best-effort: never blocks the write. */
const _describeUid = async (uid) => {
  try {
    const snap = await admin.firestore().collection('users').doc(uid).get();
    const data = snap.exists ? snap.data() || {} : {};
    const name = `${data.first_name || ''} ${data.last_name || ''}`.trim();
    return {name: name || null, email: data.email || data['e-mail'] || null};
  } catch (e) {
    console.log(`[shift_templates] Could not describe uid ${uid}: ${e.message}`);
    return {name: null, email: null};
  }
};

const updateShiftTemplate = onCall({memory: '512MiB'}, async (request) => {
  _assertTemplatesEnabledOrThrow();

  if (!request.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Authentication required');
  }

  const uid = request.auth.uid;
  const isAdmin = await _isAdminUid(uid);
  if (!isAdmin) {
    throw new functions.https.HttpsError('permission-denied', 'Admin access required');
  }

  const data = request.data || {};
  const templateId = (data.templateId || data.template_id || '').toString().trim();
  if (!templateId) {
    throw new functions.https.HttpsError('invalid-argument', 'templateId is required');
  }

  const templateRef = admin.firestore().collection(TEMPLATE_COLLECTION).doc(templateId);
  const templateSnap = await templateRef.get();
  if (!templateSnap.exists) {
    throw new functions.https.HttpsError('not-found', 'Template not found');
  }

  const updates = {};

  if (typeof data.start_time === 'string') {
    _parseHHmm(data.start_time);
    updates.start_time = data.start_time.trim();
  }
  if (typeof data.end_time === 'string') {
    _parseHHmm(data.end_time);
    updates.end_time = data.end_time.trim();
  }
  if (data.duration_minutes != null) {
    const duration = Number(data.duration_minutes);
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new functions.https.HttpsError('invalid-argument', 'duration_minutes must be a positive number');
    }
    updates.duration_minutes = duration;
  }

  // Preserve existing timezones: do not overwrite from request so the template keeps
  // its original admin_timezone and teacher_timezone regardless of who modifies it.
  if (data.teacher_id) updates.teacher_id = String(data.teacher_id).trim();
  if (data.teacher_name) updates.teacher_name = String(data.teacher_name).trim();
  if (Array.isArray(data.student_ids)) updates.student_ids = data.student_ids;
  if (Array.isArray(data.student_names)) updates.student_names = data.student_names;
  if (data.subject !== undefined) {
    const subject = String(data.subject ?? '').trim();
    _assertTeachingSubjectOrThrow({
      category: data.category || (templateSnap.data() || {}).category,
      subject,
    });
    if (subject) updates.subject = subject;
  }
  if (data.subject_id !== undefined) updates.subject_id = data.subject_id || null;
  if (data.subject_display_name !== undefined) updates.subject_display_name = data.subject_display_name || null;
  if (data.hourly_rate !== undefined) updates.hourly_rate = data.hourly_rate ?? null;
  if (data.auto_generated_name !== undefined) updates.auto_generated_name = data.auto_generated_name || null;
  if (data.custom_name !== undefined) updates.custom_name = data.custom_name || null;
  if (data.notes !== undefined) updates.notes = data.notes || null;
  if (data.category) updates.category = String(data.category).trim();
  if (data.leader_role !== undefined) updates.leader_role = data.leader_role || null;
  if (data.video_provider) updates.video_provider = String(data.video_provider).trim().toLowerCase();
  // Timed pause: null clears it and generation resumes immediately.
  if (data.pause_start !== undefined) {
    updates.pause_start = data.pause_start === null ? null : _toTimestamp(data.pause_start);
  }
  if (data.pause_end !== undefined) {
    updates.pause_end = data.pause_end === null ? null : _toTimestamp(data.pause_end);
  }

  if (data.is_active !== undefined) {
    const active = Boolean(data.is_active);
    updates.is_active = active;
    if (!active) {
      updates.deactivated_at = admin.firestore.FieldValue.serverTimestamp();
      updates.deactivated_reason = data.deactivated_reason || 'manual';
      // Who stopped the series. Without this a class can vanish from every
      // teacher's and family's schedule with nothing anywhere recording who
      // did it — the templates only ever stored who CREATED them, so past
      // deletions are unattributable.
      const actor = await _describeUid(uid);
      updates.deactivated_by = uid;
      updates.deactivated_by_name = actor.name;
      updates.deactivated_by_email = actor.email;
      console.log(
        `[shift_templates] Template ${templateId} deactivated by ${actor.name || uid}` +
          ` <${actor.email || 'unknown'}> reason=${updates.deactivated_reason}`,
      );
    }
  }

  if (data.base_shift_start) updates.base_shift_start = _toTimestamp(data.base_shift_start);
  if (data.base_shift_end) updates.base_shift_end = _toTimestamp(data.base_shift_end);

  // Merge enhanced_recurrence so "Modify Days" can update selectedWeekdays and per-day times
  const inputRecurrence = data.enhanced_recurrence || null;
  if (inputRecurrence && typeof inputRecurrence === 'object') {
    const current = templateSnap.data() || {};
    const currentRecurrence = current.enhanced_recurrence || { type: 'weekly' };
    const merged = { ...currentRecurrence };
    if (Array.isArray(inputRecurrence.selectedWeekdays)) {
      merged.selectedWeekdays = inputRecurrence.selectedWeekdays.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 7);
    }
    if (inputRecurrence.weekdayTimeSlots && Array.isArray(inputRecurrence.weekdayTimeSlots)) {
      merged.weekdayTimeSlots = inputRecurrence.weekdayTimeSlots.map((slot) => {
        if (!slot || typeof slot !== 'object') return null;
        const w = Number(slot.weekday);
        const sh = Number(slot.start_hour);
        const sm = Number(slot.start_minute);
        const eh = Number(slot.end_hour);
        const em = Number(slot.end_minute);
        if (!Number.isInteger(w) || w < 1 || w > 7) return null;
        return { weekday: w, start_hour: sh, start_minute: sm, end_hour: eh, end_minute: em };
      }).filter(Boolean);
    }
    if (typeof inputRecurrence.useDifferentTimesPerDay === 'boolean') {
      merged.useDifferentTimesPerDay = inputRecurrence.useDifferentTimesPerDay;
    }
    if (merged.selectedWeekdays && merged.selectedWeekdays.length > 0) {
      merged.type = 'weekly';
    }
    updates.enhanced_recurrence = merged;
  }

  // The rate follows the subject: a new subject brings its rate unless this
  // same edit sets one, and a teaching class is never left at $0.
  {
    const current = templateSnap.data() || {};
    const merged = {...current, ...updates};
    if (_isTeachingCategory(merged.category || merged.shift_category)) {
      const subjectChanged = subjectRate.subjectKey(merged) !== subjectRate.subjectKey(current);
      const rateGiven = Number(data.hourly_rate) > 0;
      if ((subjectChanged && !rateGiven) || !(Number(merged.hourly_rate) > 0)) {
        updates.hourly_rate = (await subjectRate.resolveSubjectRate(admin.firestore(), merged)).rate;
      }
    }
  }

  updates.last_modified = admin.firestore.FieldValue.serverTimestamp();

  await templateRef.set(updates, {merge: true});

  // When recurrence or times change: remove future generated shifts and regenerate from updated template.
  // When template is deactivated: only remove future generated shifts (no regenerate).
  // A pause window change must rebuild the horizon too: setting one clears the
  // shifts inside it, clearing one puts them back.
  const pauseChanged = updates.pause_start !== undefined || updates.pause_end !== undefined;
  const recurrenceOrTimeChanged =
    updates.enhanced_recurrence != null ||
    updates.start_time != null ||
    updates.end_time != null ||
    pauseChanged;
  const deactivated = updates.is_active === false;

  if (recurrenceOrTimeChanged || deactivated) {
    let cleanupResult = { deleted: 0 };
    try {
      cleanupResult = await _cleanupGeneratedShifts({ templateId });
    } catch (err) {
      console.warn(`[shift_templates] Failed to cleanup generated shifts for template ${templateId}:`, err);
    }

    if (recurrenceOrTimeChanged && !deactivated) {
      const updatedSnap = await templateRef.get();
      const mergedTemplate = updatedSnap.exists ? updatedSnap.data() : null;
      if (mergedTemplate) {
        try {
          const genResult = await _generateShiftsForTemplate({ templateId, template: mergedTemplate });
          return {
            templateId,
            updated: true,
            cleanup_deleted: cleanupResult.deleted,
            generated: genResult,
          };
        } catch (err) {
          console.warn(`[shift_templates] Failed to regenerate shifts for template ${templateId}:`, err);
          return {
            templateId,
            updated: true,
            cleanup_deleted: cleanupResult.deleted,
            regenerate_error: String(err && err.message),
          };
        }
      }
    }

    return {
      templateId,
      updated: true,
      cleanup_deleted: cleanupResult.deleted,
    };
  }

  return { templateId, updated: true };
});

const excludeShiftTemplateDate = onCall(async (request) => {
  _assertTemplatesEnabledOrThrow();

  if (!request.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Authentication required');
  }

  const uid = request.auth.uid;
  const isAdmin = await _isAdminUid(uid);
  if (!isAdmin) {
    throw new functions.https.HttpsError('permission-denied', 'Admin access required');
  }

  const data = request.data || {};
  const templateId = (data.templateId || data.template_id || '').toString().trim();
  if (!templateId) {
    throw new functions.https.HttpsError('invalid-argument', 'templateId is required');
  }

  const adminTimezone = _normalizeTimezone(data.admin_timezone || 'UTC');
  const excluded = _toTimestampInTimezone(data.date, adminTimezone);
  if (!excluded) {
    throw new functions.https.HttpsError('invalid-argument', 'date is required (YYYY-MM-DD)');
  }

  const templateRef = admin.firestore().collection(TEMPLATE_COLLECTION).doc(templateId);
  const templateSnap = await templateRef.get();
  if (!templateSnap.exists) {
    throw new functions.https.HttpsError('not-found', 'Shift template not found');
  }

  // IMPORTANT: use update() — set({merge:true}) with dotted-path arrayUnion does NOT
  // persist nested array writes on existing maps (silent no-op). That bug caused
  // deleted template shifts to regenerate overnight.
  await templateRef.update({
    'enhanced_recurrence.excludedDates': admin.firestore.FieldValue.arrayUnion(excluded),
    last_modified: admin.firestore.FieldValue.serverTimestamp(),
  });

  return {templateId, excluded_date: excluded.toDate().toISOString().slice(0, 10)};
});

const _isTechnicalActor = (value) => {
  const normalized = (value || '').toString().trim().toLowerCase();
  return normalized === 'system' ||
    normalized === 'automation' ||
    normalized.endsWith('.gserviceaccount.com') ||
    normalized.includes('firebase-adminsdk') ||
    normalized.includes('compute@developer');
};

/**
 * The date to exclude from a template when a person deletes one of its
 * upcoming classes, or null when nothing should change.
 *
 * Keeping a deleted class deleted used to depend on the app calling
 * excludeShiftTemplateDate first. An app that skipped it (an old mobile build
 * or a cached web bundle) left the date in the series, and the nightly
 * generator recreated the class — 8 Wednesday classes deleted on 2026-10-13
 * were back the next morning. Deletes done by our own server code (template
 * edits, archival) are not a person's decision and are ignored.
 */
const _exclusionForDeletedShift = ({shift, template, authType, authId, now = new Date()}) => {
  if (!shift || shift.generated_from_template !== true) return null;
  const templateId = (shift.template_id || '').toString().trim();
  if (!templateId) return null;
  if ((shift.status || '').toString().trim().toLowerCase() !== 'scheduled') return null;
  const type = (authType || '').toString().trim().toLowerCase();
  if (!authId || type === 'system' || type === 'service_account' || _isTechnicalActor(authId)) return null;
  const start = _toJsDate(shift.shift_start);
  if (!start || start.getTime() <= now.getTime()) return null;
  if (!template || template.is_active === false) return null;
  const timezone = _normalizeTimezone(template.admin_timezone || 'UTC');
  const day = DateTime.fromJSDate(start, {zone: timezone}).startOf('day');
  return {templateId, excludedDay: day.toJSDate()};
};

/**
 * The same, for the first class of a series. That class is not a generated
 * one: it is the class the series was made from, and it shares its id with
 * the series. Nothing recorded its deletion, so the next nightly run found
 * its original slot empty and wrote the class back.
 *
 * The day excluded is the one the series first put the class on, which is
 * the slot the generator would refill, wherever the class had been moved to
 * since.
 */
const _exclusionForDeletedFirstClass = ({shiftId, shift, template, authType, authId, now = new Date()}) => {
  if (!shiftId || !shift || shift.generated_from_template === true) return null;
  if (!template || template.is_active === false) return null;
  if ((template.base_shift_id || '').toString().trim() !== shiftId) return null;
  const type = (authType || '').toString().trim().toLowerCase();
  if (!authId || type === 'system' || type === 'service_account' || _isTechnicalActor(authId)) return null;
  const originalStart = _toJsDate(template.base_shift_start);
  if (!originalStart || originalStart.getTime() <= now.getTime()) return null;
  const timezone = _normalizeTimezone(template.admin_timezone || 'UTC');
  const day = DateTime.fromJSDate(originalStart, {zone: timezone}).startOf('day');
  return {templateId: shiftId, excludedDay: day.toJSDate()};
};

const onGeneratedShiftDeleted = onDocumentDeletedWithAuthContext('teaching_shifts/{shiftId}', async (event) => {
  if (!_isTemplatesEnabledProject()) return;
  const shift = event.data?.data ? event.data.data() : null;
  const generated = shift?.generated_from_template === true;
  // A generated class names its series; the first class of a series is the
  // series' own id.
  const templateId = generated ? (shift?.template_id || '').toString().trim() : event.params.shiftId;
  if (!shift || !templateId) return;
  const templateRef = admin.firestore().collection(TEMPLATE_COLLECTION).doc(templateId);
  const templateSnap = await templateRef.get();
  const template = templateSnap.exists ? templateSnap.data() : null;
  const exclusion = generated
    ? _exclusionForDeletedShift({shift, template, authType: event.authType, authId: event.authId})
    : _exclusionForDeletedFirstClass({
      shiftId: event.params.shiftId,
      shift,
      template,
      authType: event.authType,
      authId: event.authId,
    });
  if (!exclusion) return;
  const excluded = admin.firestore.Timestamp.fromDate(exclusion.excludedDay);
  // update(), not set({merge:true}): the merge form silently drops nested arrayUnion.
  await templateRef.update({
    'enhanced_recurrence.excludedDates': admin.firestore.FieldValue.arrayUnion(excluded),
    last_modified: admin.firestore.FieldValue.serverTimestamp(),
  });
  console.log(`[shift_templates] ${event.params.shiftId} deleted by ${event.authId}; ` +
    `excluded ${exclusion.excludedDay.toISOString().slice(0, 10)} from ${templateId}`);
});

const onTeacherDeleted = onDocumentDeleted('users/{userId}', async (event) => {
  if (!_isTemplatesEnabledProject()) return;

  const deleted = event.data?.data ? event.data.data() : null;
  const userType = (deleted?.user_type || deleted?.role || '').toString().trim().toLowerCase();
  if (userType !== 'teacher') return;

  const teacherId = event.params.userId;
  const db = admin.firestore();

  let templatesSnap = null;
  try {
    templatesSnap = await db.collection(TEMPLATE_COLLECTION).where('teacher_id', '==', teacherId).get();
  } catch (err) {
    console.error(`[shift_templates] Failed to query templates for deleted teacher ${teacherId}:`, err);
    return;
  }

  if (templatesSnap.empty) return;

  let updated = 0;
  for (let i = 0; i < templatesSnap.docs.length; i += 450) {
    const chunk = templatesSnap.docs.slice(i, i + 450);
    const batch = db.batch();
    for (const doc of chunk) {
      batch.set(
        doc.ref,
        {
          is_active: false,
          deactivated_at: admin.firestore.FieldValue.serverTimestamp(),
          deactivated_reason: 'teacher_deleted',
          last_modified: admin.firestore.FieldValue.serverTimestamp(),
        },
        {merge: true},
      );
    }
    await batch.commit();
    updated += chunk.length;
  }

  console.log(`[shift_templates] Deactivated ${updated} template(s) for deleted teacher ${teacherId}`);
});

module.exports = {
  __test__: {
    _isDayPaused,
    _matchesRecurrence,
    _cleanupCandidateFilter,
    _exclusionForDeletedShift,
    _exclusionForDeletedFirstClass,
  },
  onGeneratedShiftDeleted,
  generateDailyShifts,
  createShiftTemplate,
  generateShiftsForTemplateCallable,
  updateShiftTemplate,
  excludeShiftTemplateDate,
  onTeacherDeleted,
  _generateShiftsForTemplate,
  _cleanupGeneratedShifts,
  _isAdminUid,
  __test: {
    _isTeachingCategory,
    _assertTeachingSubjectOrThrow,
    _buildGeneratedShiftData,
    _generatedShiftUnchanged,
    _defaultVideoProviderForCategory,
    _buildGeneratedShiftId,
    _matchesRecurrence,
    _normalizeTimezone,
    _parseHHmm,
    _shouldSkipRegenerationForExistingShift,
    _slotSkipReason,
  },
};
