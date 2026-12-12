/**
 * Leaving in the last minutes of a lesson is the lesson ending, and a week's
 * report counts every class a person was in, not only the ones that went wrong.
 */
const { summariseAbsences, rollUp, LEFT_AT_END_SECONDS } = require('../services/presence/summary');
const { buildClassSummary } = require('../services/presence/class_report');

const END = Date.parse('2026-12-01T16:00:00Z');
const absence = (over) => ({
  uid: 'teacher_1', role: 'teacher', name: 'T', cause: 'individual',
  startedAtMs: END - 600000, endedAtMs: END, seconds: 600, returned: false, ...over,
});

describe('leaving at the end of class', () => {
  test('the window is five minutes', () => {
    expect(LEFT_AT_END_SECONDS).toBe(300);
  });

  test('leaving a minute before the end is not a drop', () => {
    expect(summariseAbsences([absence({ seconds: 75, startedAtMs: END - 75000 })])).toEqual([]);
  });

  test('leaving exactly five minutes before the end is not a drop', () => {
    expect(summariseAbsences([absence({ seconds: 300 })])).toEqual([]);
  });

  test('leaving ten minutes early without coming back still counts in full', () => {
    const [person] = summariseAbsences([absence({ seconds: 600 })]);
    expect(person.counted).toMatchObject({ drops: 1, neverReturned: 1, secondsLost: 600 });
  });

  test('a short drop near the end that came back still counts', () => {
    const [person] = summariseAbsences([absence({ seconds: 90, returned: true, startedAtMs: END - 200000, endedAtMs: END - 110000 })]);
    expect(person.counted.drops).toBe(1);
  });

  test('an absence of unknown length is still never measured against a minimum', () => {
    const [person] = summariseAbsences([absence({ seconds: null, endedAtMs: null })]);
    expect(person.counted.neverReturned).toBe(1);
  });
});

describe('counting classes in a period', () => {
  const tally = (drops) => ({ drops, secondsLost: drops * 60, longestSeconds: drops ? 60 : 0, neverReturned: 0 });

  test('a teacher with one bad class out of three shows 1 of 3', () => {
    const clean = { teacher_id: 'teacher_1', attendees: [{ uid: 'teacher_1', role: 'teacher' }], people: [] };
    const bad = {
      teacher_id: 'teacher_1',
      attendees: [{ uid: 'teacher_1', role: 'teacher' }],
      people: [{ uid: 'teacher_1', role: 'teacher', counted: tally(2), byCause: { individual: tally(2) }, spells: [] }],
    };
    const [person] = rollUp([clean, clean, bad]);
    expect(person).toMatchObject({ uid: 'teacher_1', classes: 3, classesWithADrop: 1 });
    expect(person.counted.drops).toBe(2);
  });

  test('a summary written before attendees were recorded still counts its own teacher', () => {
    const old = { teacher_id: 'teacher_1', teacher_name: 'T', people: [] };
    const [person] = rollUp([old]);
    expect(person).toMatchObject({ uid: 'teacher_1', role: 'teacher', classes: 1, classesWithADrop: 0 });
  });

  test('a clean class records everybody the bot saw', () => {
    const summary = buildClassSummary({
      shiftId: 's1',
      shiftData: { teacher_id: 'teacher_1', shift_end: new Date(END) },
      eventDocs: [
        { type: 'arrived', uid: 'teacher_1', role: 'teacher', name: 'T', shift_id: 's1', at: new Date(END - 3600000) },
        { type: 'arrived', uid: 'student_1', role: 'student', name: 'S', shift_id: 's1', at: new Date(END - 3500000) },
        { type: 'departed', uid: 'teacher_1', role: 'teacher', name: 'T', shift_id: 's1', at: new Date(END - 60000), cause: 'individual' },
      ],
    });
    expect(summary.attendees.map((a) => a.uid)).toEqual(['teacher_1', 'student_1']);
    expect(summary.people).toEqual([]);
    expect(summary.teacher_drops).toBe(0);
  });
});
