'use strict';

/**
 * The nightly generator must never put a class on a time that has already
 * started.
 *
 * It runs at 00:00 UTC, which is the evening in New York, and walks each
 * series from "today" in the admin's timezone. A slot left empty earlier that
 * day used to be filled in after the fact: the class that had occupied it was
 * deleted or moved that same day, so the series (often an old duplicate of
 * the class) wrote a fresh class on a time already gone. Nobody could clock
 * in to it, and the teacher was marked as having missed it.
 *
 * The same run also put a copy of a series' first class back on its original
 * time whenever an admin had moved that first class.
 */

const admin = require('firebase-admin');
const {DateTime} = require('luxon');
const {createFakeFirestore, installOnAdmin, FakeTimestamp} = require('./helpers/fake_firestore');
const {_generateShiftsForTemplate, __test: {_slotSkipReason, _buildGeneratedShiftId}} =
  require('../handlers/shift_templates');

const ZONE = 'America/New_York';
const ny = (iso) => DateTime.fromISO(iso, {zone: ZONE});
const ts = (iso) => FakeTimestamp.fromDate(ny(iso).toJSDate());
const idFor = (templateId, iso) => _buildGeneratedShiftId({templateId, shiftStartUtc: ny(iso).toUTC()});

const weekly = (overrides = {}) => ({
  teacher_id: 'teacher1',
  teacher_name: 'Teacher One',
  student_ids: ['s1'],
  student_names: ['Student One'],
  subject: 'quran',
  hourly_rate: 4,
  category: 'teaching',
  start_time: '11:00',
  end_time: '12:30',
  duration_minutes: 90,
  admin_timezone: ZONE,
  teacher_timezone: ZONE,
  is_active: true,
  max_days_ahead: 10,
  enhanced_recurrence: {type: 'weekly', selectedWeekdays: [7]}, // Sundays
  base_shift_id: 'old-first-class',
  base_shift_start: ts('2026-01-25T11:00:00'),
  ...overrides,
});

const runAt = async (nowIso, {seed = {}, templateId = 'tplA', template = weekly()} = {}) => {
  const db = createFakeFirestore({shift_templates: {[templateId]: template}, teaching_shifts: {}, ...seed});
  installOnAdmin(admin, db);
  const spy = jest.spyOn(Date, 'now').mockReturnValue(ny(nowIso).toMillis());
  try {
    const result = await _generateShiftsForTemplate({templateId, template});
    const classes = {};
    const snap = await db.collection('teaching_shifts').get();
    snap.docs.forEach((d) => { classes[d.id] = d.data(); });
    return {result, classes};
  } finally {
    spy.mockRestore();
  }
};

describe('_slotSkipReason', () => {
  const now = Date.parse('2026-12-14T00:02:00Z');

  test('a slot that has started, or starts this instant, is left alone', () => {
    expect(_slotSkipReason({shiftStartMs: now - 60_000, nowMs: now})).toBe('already_started');
    expect(_slotSkipReason({shiftStartMs: now, nowMs: now})).toBe('already_started');
  });

  test('a slot still to come is generated', () => {
    expect(_slotSkipReason({shiftStartMs: now + 1, nowMs: now})).toBeNull();
  });

  test('the first class keeps its original slot for as long as it exists', () => {
    const slot = now + 3 * 86_400_000;
    expect(_slotSkipReason({shiftStartMs: slot, nowMs: now, baseShiftStartMs: slot, baseShiftExists: true}))
      .toBe('first_class_holds_slot');
    expect(_slotSkipReason({shiftStartMs: slot, nowMs: now, baseShiftStartMs: slot, baseShiftExists: false}))
      .toBeNull();
    expect(_slotSkipReason({shiftStartMs: slot + 604_800_000, nowMs: now, baseShiftStartMs: slot, baseShiftExists: true}))
      .toBeNull();
  });
});

describe('the nightly run, 7:02 PM New York on a Sunday', () => {
  const NOW = '2026-12-13T19:02:00';
  const today = idFor('tplA', '2026-12-13T11:00:00');
  const nextWeek = idFor('tplA', '2026-12-20T11:00:00');

  test('today’s 11:00 AM slot is empty and already over: no class is written on it', async () => {
    const {result, classes} = await runAt(NOW);
    expect(classes[today]).toBeUndefined();
    expect(result.skippedAlreadyStarted).toBe(1);
  });

  test('next Sunday’s class is still generated', async () => {
    const {result, classes} = await runAt(NOW);
    expect(classes[nextWeek]).toBeDefined();
    expect(classes[nextWeek].shift_start.toDate().toISOString()).toBe('2026-12-20T16:00:00.000Z');
    expect(classes[nextWeek].status).toBe('scheduled');
    expect(result.created).toBe(1);
  });

  test('the class that hid this series was moved to the evening: the freed morning slot stays empty', async () => {
    // The real class for this student, from the series that replaced this one,
    // normally sits on 10:00-11:30 and blocks the old 11:00 slot. Today it was
    // moved to 8 PM.
    const seed = {
      teaching_shifts: {
        'tpl_new_1': {
          teacher_id: 'teacher1',
          shift_start: ts('2026-12-13T20:00:00'),
          shift_end: ts('2026-12-13T21:30:00'),
          status: 'scheduled',
          admin_modified: true,
        },
      },
    };
    const {classes} = await runAt(NOW, {seed});
    expect(classes[today]).toBeUndefined();
    expect(Object.keys(classes).sort()).toEqual([nextWeek, 'tpl_new_1'].sort());
  });

  test('a class that starts one minute after the run is generated', async () => {
    const template = weekly({start_time: '19:03', end_time: '20:03', duration_minutes: 60});
    const {classes} = await runAt(NOW, {template});
    expect(classes[idFor('tplA', '2026-12-13T19:03:00')]).toBeDefined();
  });

  test('a class that started two minutes before the run is not', async () => {
    const template = weekly({start_time: '19:00', end_time: '20:00', duration_minutes: 60});
    const {classes} = await runAt(NOW, {template});
    expect(classes[idFor('tplA', '2026-12-13T19:00:00')]).toBeUndefined();
    expect(classes[idFor('tplA', '2026-12-20T19:00:00')]).toBeDefined();
  });
});

describe('the first class of a series, moved by an admin', () => {
  // Series made on a Friday for Wednesdays 6 PM; first class Wed Dec 2.
  const template = weekly({
    start_time: '18:00',
    end_time: '19:00',
    duration_minutes: 60,
    enhanced_recurrence: {type: 'weekly', selectedWeekdays: [3]},
    base_shift_id: 'tplB',
    base_shift_start: ts('2026-12-02T18:00:00'),
  });
  const originalSlot = idFor('tplB', '2026-12-02T18:00:00');
  const secondWeek = idFor('tplB', '2026-12-09T18:00:00');
  const firstClassAt = (iso, endIso) => ({
    teaching_shifts: {
      tplB: {
        teacher_id: 'teacher1',
        shift_start: ts(iso),
        shift_end: ts(endIso),
        status: 'scheduled',
        admin_modified: true,
      },
    },
  });

  test('moved to another day: no copy appears on its original time', async () => {
    const seed = firstClassAt('2026-12-03T18:00:00', '2026-12-03T19:00:00');
    const {result, classes} = await runAt('2026-11-30T19:02:00', {seed, templateId: 'tplB', template});
    expect(classes[originalSlot]).toBeUndefined();
    expect(result.skippedFirstClassHoldsSlot).toBe(1);
    expect(classes[secondWeek]).toBeDefined();
  });

  test('moved later the same day: no copy appears on its original time', async () => {
    const seed = firstClassAt('2026-12-02T20:00:00', '2026-12-02T21:00:00');
    const {classes} = await runAt('2026-11-30T19:02:00', {seed, templateId: 'tplB', template});
    expect(classes[originalSlot]).toBeUndefined();
  });

  test('left where it was: still exactly one class on that time', async () => {
    const seed = firstClassAt('2026-12-02T18:00:00', '2026-12-02T19:00:00');
    const {classes} = await runAt('2026-11-30T19:02:00', {seed, templateId: 'tplB', template});
    expect(classes[originalSlot]).toBeUndefined();
    expect(Object.keys(classes).filter((id) => id !== secondWeek)).toEqual(['tplB']);
  });
});
