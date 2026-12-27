/**
 * A teacher asks to pause upcoming classes; an admin approves or declines.
 *
 * Expected behavior:
 * - A teacher can only ask for their own scheduled classes that have not
 *   started, needs a reason, and cannot ask twice for the same class.
 * - Approving pauses exactly the classes the request names that can still be
 *   paused, leaves the rest alone and reports them; a second approval changes
 *   nothing.
 * - Declining and withdrawing never touch a class.
 * - Lifting puts back only classes this request paused that are still ahead.
 * - Only admins approve, decline or lift; only the asker withdraws.
 */

jest.mock('firebase-functions', () => {
  class MockHttpsError extends Error {
    constructor(code, message) {
      super(message);
      this.code = code;
    }
  }
  return {https: {HttpsError: MockHttpsError}};
});

const {createFakeFirestore, FakeTimestamp, FieldValue} = require('./helpers/fake_firestore');
const {requestClassPause, reviewClassPauseRequest, __test__} = require('../handlers/pause_requests');

const NOW = new Date('2027-01-04T12:00:00Z');
const ts = (iso) => FakeTimestamp.fromDate(new Date(iso));

const klass = (start, over = {}) => ({
  teacher_id: 't1',
  teacher_name: 'Teacher One',
  teacher_timezone: 'UTC',
  student_names: ['Student One'],
  status: 'scheduled',
  template_id: 'T1',
  auto_generated_name: 'Weekly class',
  shift_start: ts(start),
  shift_end: ts(start.replace('T14', 'T15')),
  ...over,
});

const seed = (extra = {}) => ({
  users: {
    t1: {first_name: 'Teacher', last_name: 'One', user_type: 'teacher'},
    a1: {first_name: 'Admin', last_name: 'One', user_type: 'admin'},
  },
  teaching_shifts: {
    s1: klass('2027-01-06T14:00:00Z'),
    s2: klass('2027-01-13T14:00:00Z', {is_published: true}),
    past: klass('2027-01-03T14:00:00Z'),
    missed: klass('2027-01-05T14:00:00Z', {status: 'missed'}),
    theirs: klass('2027-01-07T14:00:00Z', {teacher_id: 't2'}),
  },
  class_pause_requests: {},
  ...extra,
});

const setup = (extra) => {
  const db = createFakeFirestore(seed(extra), {now: () => NOW});
  const deps = {
    db,
    FieldValue,
    verifyAdmin: jest.fn(async (request) => {
      if (!request.auth || request.auth.uid !== 'a1') {
        const err = new Error('Admin only');
        err.code = 'permission-denied';
        throw err;
      }
      return {callerUid: 'a1', effectiveAdminEmail: 'admin@example.test'};
    }),
    now: () => NOW,
    notifyTeacher: jest.fn(async () => ({success: true})),
    notifyAdmins: jest.fn(async () => undefined),
    formatDate: (date) => date.toISOString().slice(0, 16),
  };
  return {db, deps};
};

const as = (uid, data) => ({auth: uid ? {uid} : null, data});
const shiftOf = async (db, id) => (await db.collection('teaching_shifts').doc(id).get()).data();
const requestOf = async (db, id) => (await db.collection('class_pause_requests').doc(id).get()).data();
const ask = (deps, shiftIds, over = {}) =>
  requestClassPause(as('t1', {shiftIds, reasonCategory: 'travel', notes: 'Away that week', ...over}), deps);

describe('requestClassPause', () => {
  test('files one pending request naming the classes, in date order, and tells the admins', async () => {
    const {db, deps} = setup();
    const result = await ask(deps, ['s2', 's1', 's1']);
    expect(result).toMatchObject({success: true, classes: 2});
    const saved = await requestOf(db, result.requestId);
    expect(saved).toMatchObject({
      teacher_id: 't1',
      teacher_name: 'Teacher One',
      shift_ids: ['s1', 's2'],
      reason_category: 'travel',
      notes: 'Away that week',
      status: 'pending',
    });
    expect(saved.classes.map((item) => item.shift_id)).toEqual(['s1', 's2']);
    expect(saved.classes[0]).toMatchObject({title: 'Weekly class', student_names: ['Student One'], template_id: 'T1'});
    expect(saved.classes[0].teacher_name).toBeUndefined();
    // Asking changes no class.
    expect((await shiftOf(db, 's1')).status).toBe('scheduled');
    expect(deps.notifyAdmins).toHaveBeenCalledTimes(1);
    expect(deps.notifyAdmins.mock.calls[0][0].title).toBe('Pause request from Teacher One');
  });

  test('refuses a signed-out caller, an empty list, a missing reason and "other" without a note', async () => {
    const {db, deps} = setup();
    await expect(requestClassPause(as(null, {shiftIds: ['s1'], reasonCategory: 'travel'}), deps)).rejects.toMatchObject({code: 'unauthenticated'});
    await expect(ask(deps, [])).rejects.toMatchObject({code: 'invalid-argument'});
    await expect(ask(deps, ['s1'], {reasonCategory: 'because'})).rejects.toMatchObject({code: 'invalid-argument'});
    await expect(ask(deps, ['s1'], {reasonCategory: 'other', notes: '  '})).rejects.toMatchObject({code: 'invalid-argument'});
    await expect(ask(deps, Array.from({length: __test__.MAX_CLASSES + 1}, (_, i) => `x${i}`))).rejects.toMatchObject({code: 'invalid-argument'});
    expect(db.writes).toHaveLength(0);
  });

  test('refuses a class that is someone else\'s, already started, not scheduled or gone, and writes nothing', async () => {
    const {db, deps} = setup();
    await expect(ask(deps, ['s1', 'theirs'])).rejects.toMatchObject({code: 'permission-denied'});
    await expect(ask(deps, ['past'])).rejects.toMatchObject({code: 'failed-precondition', message: '"Weekly class" has already started.'});
    await expect(ask(deps, ['missed'])).rejects.toMatchObject({code: 'failed-precondition'});
    await expect(ask(deps, ['ghost'])).rejects.toMatchObject({code: 'not-found'});
    expect(db.writes).toHaveLength(0);
    expect(deps.notifyAdmins).not.toHaveBeenCalled();
  });

  test('refuses a second request for a class that is still waiting', async () => {
    const {deps} = setup();
    await ask(deps, ['s1']);
    await expect(ask(deps, ['s1', 's2'])).rejects.toMatchObject({code: 'already-exists'});
    await expect(ask(deps, ['s2'])).resolves.toMatchObject({success: true});
  });

  test('a failed admin notification does not lose the request', async () => {
    const {db, deps} = setup();
    deps.notifyAdmins.mockRejectedValueOnce(new Error('mail down'));
    const result = await ask(deps, ['s1']);
    expect((await requestOf(db, result.requestId)).status).toBe('pending');
  });
});

describe('reviewClassPauseRequest', () => {
  const review = (deps, uid, requestId, decision, extra = {}) =>
    reviewClassPauseRequest(as(uid, {requestId, decision, ...extra}), deps);

  test('approving pauses the named classes and nothing else', async () => {
    const {db, deps} = setup();
    const {requestId} = await ask(deps, ['s1', 's2']);
    const result = await review(deps, 'a1', requestId, 'approve');
    expect(result).toMatchObject({success: true, status: 'approved', pausedShiftIds: ['s1', 's2'], skipped: []});
    for (const id of ['s1', 's2']) {
      expect(await shiftOf(db, id)).toMatchObject({
        status: 'cancelled',
        pre_pause_status: 'scheduled',
        pause_request_id: requestId,
        paused_by_name: 'Admin One',
        cancellation_reason: 'Paused at the teacher\'s request',
        is_published: false,
      });
    }
    expect((await shiftOf(db, 'theirs')).status).toBe('scheduled');
    expect((await shiftOf(db, 'past')).status).toBe('scheduled');
    expect(await requestOf(db, requestId)).toMatchObject({status: 'approved', admin_id: 'a1', reviewed_by_name: 'Admin One', paused_shift_ids: ['s1', 's2']});
    expect(deps.notifyTeacher).toHaveBeenCalledWith('t1', expect.objectContaining({title: 'Pause approved'}), expect.objectContaining({action: 'approved', requestId}));
  });

  test('a class that started or changed hands since the request is left alone and reported', async () => {
    const {db, deps} = setup();
    const {requestId} = await ask(deps, ['s1', 's2']);
    await db.collection('teaching_shifts').doc('s1').update({teacher_id: 't2'});
    const result = await review(deps, 'a1', requestId, 'approve');
    expect(result.pausedShiftIds).toEqual(['s2']);
    expect(result.skipped).toEqual([{shift_id: 's1', why: 'other_teacher'}]);
    expect(await shiftOf(db, 's1')).toMatchObject({status: 'scheduled', teacher_id: 't2'});
  });

  test('when no class can be paused any more the approval is refused and nothing changes', async () => {
    const {db, deps} = setup();
    const {requestId} = await ask(deps, ['s1']);
    await db.collection('teaching_shifts').doc('s1').update({status: 'missed'});
    const before = db.writes.length;
    await expect(review(deps, 'a1', requestId, 'approve')).rejects.toMatchObject({code: 'failed-precondition'});
    expect(db.writes).toHaveLength(before);
    expect((await requestOf(db, requestId)).status).toBe('pending');
  });

  test('approving twice returns the first result and writes nothing more', async () => {
    const {db, deps} = setup();
    const {requestId} = await ask(deps, ['s1']);
    await review(deps, 'a1', requestId, 'approve');
    const before = db.writes.length;
    const again = await review(deps, 'a1', requestId, 'approve');
    expect(again).toMatchObject({status: 'approved', pausedShiftIds: ['s1'], alreadyReviewed: true});
    expect(db.writes).toHaveLength(before);
    expect(deps.notifyTeacher).toHaveBeenCalledTimes(1);
  });

  test('declining records the reason and touches no class', async () => {
    const {db, deps} = setup();
    const {requestId} = await ask(deps, ['s1']);
    const result = await review(deps, 'a1', requestId, 'decline', {reason: '  Exam   week  '});
    expect(result).toMatchObject({success: true, status: 'declined'});
    expect(await requestOf(db, requestId)).toMatchObject({status: 'declined', decline_reason: 'Exam week', reviewed_by_name: 'Admin One'});
    expect((await shiftOf(db, 's1')).status).toBe('scheduled');
    expect(deps.notifyTeacher).toHaveBeenCalledWith('t1', {title: 'Pause request declined', body: 'Exam week'}, expect.objectContaining({action: 'declined'}));
    await expect(review(deps, 'a1', requestId, 'approve')).rejects.toMatchObject({code: 'failed-precondition'});
  });

  test('only an admin approves, declines or lifts', async () => {
    const {db, deps} = setup();
    const {requestId} = await ask(deps, ['s1']);
    for (const decision of ['approve', 'decline', 'resume']) {
      await expect(review(deps, 't1', requestId, decision)).rejects.toMatchObject({code: 'permission-denied'});
    }
    expect((await requestOf(db, requestId)).status).toBe('pending');
    expect((await shiftOf(db, 's1')).status).toBe('scheduled');
  });

  test('the teacher who asked can withdraw a waiting request; nobody else can', async () => {
    const {db, deps} = setup();
    const {requestId} = await ask(deps, ['s1']);
    await expect(review(deps, 't2', requestId, 'withdraw')).rejects.toMatchObject({code: 'permission-denied'});
    await expect(review(deps, null, requestId, 'withdraw')).rejects.toMatchObject({code: 'unauthenticated'});
    const result = await review(deps, 't1', requestId, 'withdraw');
    expect(result).toMatchObject({success: true, status: 'withdrawn'});
    expect((await requestOf(db, requestId)).status).toBe('withdrawn');
    expect(deps.notifyTeacher).not.toHaveBeenCalled();
    // Free to ask again.
    await expect(ask(deps, ['s1'])).resolves.toMatchObject({success: true});
  });

  test('an approved request cannot be withdrawn', async () => {
    const {deps} = setup();
    const {requestId} = await ask(deps, ['s1']);
    await review(deps, 'a1', requestId, 'approve');
    await expect(review(deps, 't1', requestId, 'withdraw')).rejects.toMatchObject({code: 'failed-precondition'});
  });

  test('lifting puts back the classes this request paused that are still ahead', async () => {
    const {db, deps} = setup();
    const {requestId} = await ask(deps, ['s1', 's2']);
    await review(deps, 'a1', requestId, 'approve');
    // s2 was since cancelled for another reason: not this request's to put back.
    await db.collection('teaching_shifts').doc('s2').update({pause_request_id: 'someone_else'});
    const result = await review(deps, 'a1', requestId, 'resume');
    expect(result).toMatchObject({success: true, resumedShiftIds: ['s1']});
    const back = await shiftOf(db, 's1');
    expect(back.status).toBe('scheduled');
    expect(back.pause_request_id).toBeUndefined();
    expect(back.pre_pause_status).toBeUndefined();
    expect(back.cancellation_reason).toBeUndefined();
    expect((await shiftOf(db, 's2')).status).toBe('cancelled');
    expect(await requestOf(db, requestId)).toMatchObject({status: 'approved', resumed_shift_ids: ['s1'], lifted_by_name: 'Admin One'});
    const before = db.writes.length;
    await expect(review(deps, 'a1', requestId, 'resume')).resolves.toMatchObject({alreadyReviewed: true});
    expect(db.writes).toHaveLength(before);
  });

  test('a pause whose classes have all passed cannot be lifted, and a waiting request has nothing to lift', async () => {
    const {deps} = setup();
    const {requestId} = await ask(deps, ['s1']);
    await expect(review(deps, 'a1', requestId, 'resume')).rejects.toMatchObject({code: 'failed-precondition'});
    await review(deps, 'a1', requestId, 'approve');
    deps.now = () => new Date('2027-01-07T00:00:00Z');
    await expect(review(deps, 'a1', requestId, 'resume')).rejects.toMatchObject({code: 'failed-precondition'});
  });

  test('bad input is refused before anything is read', async () => {
    const {deps} = setup();
    await expect(review(deps, 'a1', '', 'approve')).rejects.toMatchObject({code: 'invalid-argument'});
    await expect(review(deps, 'a1', 'x', 'delete')).rejects.toMatchObject({code: 'invalid-argument'});
    await expect(review(deps, 'a1', 'ghost', 'approve')).rejects.toMatchObject({code: 'not-found'});
  });
});
