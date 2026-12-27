/**
 * A teacher moving every future class of a series to a new time:
 * - a free time moves the classes and the repeat pattern;
 * - a time that lands on another of the teacher's classes on any date is
 *   refused, names that class and date, and writes nothing;
 * - cancelled classes, and classes stored without times, do not block.
 */
const admin = require('firebase-admin');
const {createFakeFirestore, installOnAdmin, FakeTimestamp} = require('./helpers/fake_firestore');
const {__test__} = require('../handlers/shifts');

const {_rescheduleFutureShiftsForTeacher} = __test__;

const DAY = 24 * 3600e3;
// Midnight UTC a few days ahead, so every class below is in the future.
const BASE = Math.floor(Date.now() / DAY) * DAY + 3 * DAY;
const at = (dayOffset, hour, minute = 0) => new Date(BASE + dayOffset * DAY + hour * 3600e3 + minute * 60e3);
const ts = (date) => FakeTimestamp.fromDate(date);
const iso = (date) => date.toISOString().slice(0, 16);

const klass = (dayOffset, startHour, endHour, over = {}) => ({
  teacher_id: 't1',
  teacher_name: 'Teacher One',
  teacher_timezone: 'UTC',
  student_ids: ['s1'],
  student_names: ['Student One'],
  status: 'scheduled',
  template_id: 'T1',
  auto_generated_name: 'Weekly class',
  shift_start: ts(at(dayOffset, startHour)),
  shift_end: ts(at(dayOffset, endHour)),
  ...over,
});

const seed = (extra = {}) => ({
  shift_templates: {
    T1: {teacher_id: 't1', student_ids: ['s1'], student_names: ['Student One'], start_time: '14:00', end_time: '15:00', duration_minutes: 60},
  },
  teaching_shifts: {
    w1: klass(0, 14, 15),
    w2: klass(7, 14, 15),
    w3: klass(14, 14, 15),
    ...extra,
  },
});

let db;
const lifecycle = jest.fn(async () => undefined);
const move = (startHour, endHour, over = {}) => _rescheduleFutureShiftsForTeacher({
  auth: {uid: 't1'},
  data: {
    shiftId: 'w1',
    newStartLocal: iso(at(0, startHour)),
    newEndLocal: iso(at(0, endHour)),
    timezone: 'UTC',
    confirm: true,
    ...over,
  },
}, {rescheduleLifecycleTasks: lifecycle});
const startsOf = () => ['w1', 'w2', 'w3'].map((id) => db.store.teaching_shifts[id].shift_start.toDate().toISOString());

const install = (extra) => {
  db = createFakeFirestore(seed(extra));
  installOnAdmin(admin, db);
  lifecycle.mockClear();
};

describe('teacher moves all future classes of a series', () => {
  test('a free time moves every class and the repeat pattern', async () => {
    install({other: klass(7, 20, 21, {template_id: 'T2', auto_generated_name: 'Evening class'})});
    const result = await move(18, 19);
    expect(result.success).toBe(true);
    expect(result.updatedShiftCount).toBe(3);
    expect(startsOf()).toEqual([at(0, 18), at(7, 18), at(14, 18)].map((d) => d.toISOString()));
    expect(db.store.shift_templates.T1.start_time).toBe('18:00');
    expect(lifecycle).toHaveBeenCalledTimes(3);
  });

  test('a clash on one date refuses the whole move and writes nothing', async () => {
    install({other: klass(7, 18, 19, {template_id: 'T2', auto_generated_name: 'Evening class'})});
    const before = startsOf();
    await expect(move(18, 19)).rejects.toMatchObject({
      code: 'failed-precondition',
      message: expect.stringMatching(/^You already have "Evening class" at that time on \w{3}, \w{3} \d{1,2} — pick a different time\.$/),
    });
    expect(startsOf()).toEqual(before);
    expect(db.store.shift_templates.T1.start_time).toBe('14:00');
    expect(db.writes).toEqual([]);
    expect(lifecycle).not.toHaveBeenCalled();
  });

  test('a partial overlap is a clash too', async () => {
    install({other: klass(14, 18, 19, {template_id: 'T2', auto_generated_name: 'Evening class', shift_start: ts(at(14, 18, 30)), shift_end: ts(at(14, 19, 30))})});
    await expect(move(18, 19)).rejects.toMatchObject({code: 'failed-precondition'});
    expect(db.writes).toEqual([]);
  });

  test('a class that ends when the new time starts does not block', async () => {
    install({other: klass(7, 17, 18, {template_id: 'T2'})});
    await expect(move(18, 19)).resolves.toMatchObject({success: true, updatedShiftCount: 3});
  });

  test('cancelled classes and classes stored without times do not block', async () => {
    install({
      gone: klass(7, 18, 19, {template_id: 'T2', status: 'cancelled'}),
      // A legacy record with a start and no end holds no time to clash with.
      noEnd: {teacher_id: 't1', status: 'scheduled', template_id: 'T3', shift_start: ts(at(7, 18))},
    });
    await expect(move(18, 19)).resolves.toMatchObject({success: true, updatedShiftCount: 3});
  });

  test('nudging the series onto its own old time is allowed', async () => {
    install();
    const result = await _rescheduleFutureShiftsForTeacher({
      auth: {uid: 't1'},
      data: {shiftId: 'w1', newStartLocal: iso(at(0, 14, 30)), newEndLocal: iso(at(0, 15, 30)), timezone: 'UTC', confirm: true},
    }, {rescheduleLifecycleTasks: lifecycle});
    expect(result.updatedShiftCount).toBe(3);
    expect(startsOf()[1]).toBe(at(7, 14, 30).toISOString());
  });

  test('another teacher cannot move the series', async () => {
    install();
    await expect(_rescheduleFutureShiftsForTeacher({
      auth: {uid: 't2'},
      data: {shiftId: 'w1', newStartLocal: iso(at(0, 18)), newEndLocal: iso(at(0, 19)), timezone: 'UTC', confirm: true},
    }, {rescheduleLifecycleTasks: lifecycle})).rejects.toMatchObject({code: 'permission-denied'});
    expect(db.writes).toEqual([]);
  });
});
