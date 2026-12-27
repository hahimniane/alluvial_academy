/**
 * Reactions and replies on announcements (the announcementFeedback callable).
 *
 * Expected behavior:
 * - Only someone the announcement is addressed to, or an admin, can react or
 *   reply; an archived announcement is closed to everyone but admins.
 * - One reaction per person: choosing another moves it, choosing none takes
 *   it back, and repeating a call never counts twice.
 * - A reply is stored for admins, counted, mirrored to the writer's own
 *   record, and the announcement's author is told.
 * - A reply is deleted by its writer or an admin, and the count follows.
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

const {createFakeFirestore, FieldValue} = require('./helpers/fake_firestore');
const {announcementFeedback, __test__} = require('../handlers/announcement_feedback');

const seed = () => ({
  users: {
    t1: {first_name: 'Teacher', last_name: 'One', user_type: 'teacher'},
    p1: {first_name: 'Parent', last_name: 'One', user_type: 'parent'},
    s1: {first_name: 'Student', last_name: 'One', user_type: 'student'},
    a1: {first_name: 'Admin', last_name: 'One', user_type: 'admin'},
    lead: {first_name: 'Lead', last_name: 'Teacher', user_type: 'teacher', secondary_roles: ['admin']},
    off: {first_name: 'Gone', last_name: 'Teacher', user_type: 'teacher', is_active: false},
  },
  announcements: {
    n1: {title: 'Exam week', body: 'Details', audience: ['teacher', 'parent'], status: 'published', created_by: 'a1'},
    old: {title: 'Old news', body: '', audience: ['teacher'], status: 'archived', created_by: 'a1'},
  },
});

const setup = () => {
  const db = createFakeFirestore(seed());
  const deps = {db, FieldValue, notifyUser: jest.fn(async () => ({success: true}))};
  const call = (uid, data) => announcementFeedback({auth: uid ? {uid} : null, data}, deps);
  const doc = async (collection, id) => (await db.collection(collection).doc(id).get()).data();
  return {db, deps, call, doc};
};

describe('reactions', () => {
  test('a reaction is counted once, moves when changed and is taken back with null', async () => {
    const {call, doc} = setup();
    await expect(call('t1', {action: 'react', announcementId: 'n1', reaction: 'like'})).resolves.toMatchObject({reaction: 'like'});
    expect((await doc('announcements', 'n1')).reaction_counts).toEqual({like: 1});
    expect(await doc('announcements/n1/reactions', 't1')).toMatchObject({uid: 't1', name: 'Teacher One', role: 'teacher', reaction: 'like'});
    expect(await doc('users/t1/announcement_feedback', 'n1')).toMatchObject({reaction: 'like'});

    await call('t1', {action: 'react', announcementId: 'n1', reaction: 'like'});
    expect((await doc('announcements', 'n1')).reaction_counts).toEqual({like: 1});

    await call('t1', {action: 'react', announcementId: 'n1', reaction: 'dua'});
    expect((await doc('announcements', 'n1')).reaction_counts).toEqual({like: 0, dua: 1});
    expect((await doc('announcements/n1/reactions', 't1')).reaction).toBe('dua');

    await expect(call('t1', {action: 'react', announcementId: 'n1', reaction: null})).resolves.toMatchObject({reaction: null});
    expect((await doc('announcements', 'n1')).reaction_counts).toEqual({like: 0, dua: 0});
    expect(await doc('announcements/n1/reactions', 't1')).toBeUndefined();
    expect((await doc('users/t1/announcement_feedback', 'n1')).reaction).toBeNull();
  });

  test('each person has their own reaction', async () => {
    const {call, doc} = setup();
    await call('t1', {action: 'react', announcementId: 'n1', reaction: 'love'});
    await call('p1', {action: 'react', announcementId: 'n1', reaction: 'love'});
    await call('a1', {action: 'react', announcementId: 'n1', reaction: 'clap'});
    expect((await doc('announcements', 'n1')).reaction_counts).toEqual({love: 2, clap: 1});
    expect((await doc('announcements/n1/reactions', 'a1')).role).toBe('admin');
  });

  test('someone the announcement is not addressed to cannot react, and nothing is written', async () => {
    const {db, call} = setup();
    await expect(call('s1', {action: 'react', announcementId: 'n1', reaction: 'like'})).rejects.toMatchObject({code: 'permission-denied'});
    await expect(call('off', {action: 'react', announcementId: 'n1', reaction: 'like'})).rejects.toMatchObject({code: 'permission-denied'});
    await expect(call('nobody', {action: 'react', announcementId: 'n1', reaction: 'like'})).rejects.toMatchObject({code: 'permission-denied'});
    await expect(call(null, {action: 'react', announcementId: 'n1', reaction: 'like'})).rejects.toMatchObject({code: 'unauthenticated'});
    expect(db.writes).toHaveLength(0);
  });

  test('an unknown reaction, a missing or archived announcement and a bad action are refused', async () => {
    const {db, call} = setup();
    await expect(call('t1', {action: 'react', announcementId: 'n1', reaction: 'angry'})).rejects.toMatchObject({code: 'invalid-argument'});
    await expect(call('t1', {action: 'react', announcementId: 'ghost', reaction: 'like'})).rejects.toMatchObject({code: 'not-found'});
    await expect(call('t1', {action: 'react', announcementId: 'old', reaction: 'like'})).rejects.toMatchObject({code: 'not-found'});
    await expect(call('t1', {action: 'react', announcementId: 'a/b', reaction: 'like'})).rejects.toMatchObject({code: 'invalid-argument'});
    await expect(call('t1', {action: 'erase', announcementId: 'n1'})).rejects.toMatchObject({code: 'invalid-argument'});
    expect(db.writes).toHaveLength(0);
  });
});

describe('replies', () => {
  test('a reply is stored, counted, mirrored to the writer and the author is told', async () => {
    const {call, doc, deps} = setup();
    const result = await call('p1', {action: 'reply', announcementId: 'n1', text: '  Thank you,\n\n\n\nnoted.  '});
    expect(result).toMatchObject({success: true});
    expect(await doc('announcements/n1/replies', result.replyId)).toMatchObject({uid: 'p1', name: 'Parent One', role: 'parent', text: 'Thank you,\n\nnoted.'});
    expect((await doc('announcements', 'n1')).reply_count).toBe(1);
    const mine = await doc('users/p1/announcement_feedback', 'n1');
    expect(mine.replies).toEqual([{id: result.replyId, text: 'Thank you,\n\nnoted.', created_at_ms: result.createdAtMs}]);
    expect(deps.notifyUser).toHaveBeenCalledWith('a1',
      {title: 'Parent One replied to "Exam week"', body: 'Thank you, noted.'},
      {type: 'announcement_reply', announcementId: 'n1'});
  });

  test('the author replying to their own announcement is not notified', async () => {
    const {call, deps} = setup();
    await call('a1', {action: 'reply', announcementId: 'n1', text: 'One more thing'});
    expect(deps.notifyUser).not.toHaveBeenCalled();
  });

  test('an empty or oversized reply is refused, and so is one from outside the audience', async () => {
    const {db, call} = setup();
    await expect(call('t1', {action: 'reply', announcementId: 'n1', text: '   '})).rejects.toMatchObject({code: 'invalid-argument'});
    await expect(call('t1', {action: 'reply', announcementId: 'n1', text: 'x'.repeat(__test__.REPLY_MAX + 1)})).rejects.toMatchObject({code: 'invalid-argument'});
    await expect(call('s1', {action: 'reply', announcementId: 'n1', text: 'Hello'})).rejects.toMatchObject({code: 'permission-denied'});
    expect(db.writes).toHaveLength(0);
  });

  test('a person is capped at ten replies per announcement', async () => {
    const {call, doc} = setup();
    for (let i = 0; i < __test__.REPLIES_PER_PERSON; i += 1) {
      await call('t1', {action: 'reply', announcementId: 'n1', text: `Reply ${i}`});
    }
    await expect(call('t1', {action: 'reply', announcementId: 'n1', text: 'One too many'})).rejects.toMatchObject({code: 'resource-exhausted'});
    expect((await doc('announcements', 'n1')).reply_count).toBe(__test__.REPLIES_PER_PERSON);
  });

  test('a failed notification does not lose the reply', async () => {
    const {call, doc, deps} = setup();
    deps.notifyUser.mockRejectedValueOnce(new Error('push down'));
    const result = await call('t1', {action: 'reply', announcementId: 'n1', text: 'Noted'});
    expect(await doc('announcements/n1/replies', result.replyId)).toBeDefined();
  });

  test('the writer or an admin deletes a reply; nobody else can', async () => {
    const {call, doc} = setup();
    const first = await call('t1', {action: 'reply', announcementId: 'n1', text: 'First'});
    const second = await call('t1', {action: 'reply', announcementId: 'n1', text: 'Second'});
    await expect(call('p1', {action: 'deleteReply', announcementId: 'n1', replyId: first.replyId})).rejects.toMatchObject({code: 'permission-denied'});

    await call('t1', {action: 'deleteReply', announcementId: 'n1', replyId: first.replyId});
    expect(await doc('announcements/n1/replies', first.replyId)).toBeUndefined();
    expect((await doc('announcements', 'n1')).reply_count).toBe(1);
    expect((await doc('users/t1/announcement_feedback', 'n1')).replies.map((item) => item.id)).toEqual([second.replyId]);

    // An admin who also teaches can remove someone else's reply.
    await call('lead', {action: 'deleteReply', announcementId: 'n1', replyId: second.replyId});
    expect((await doc('announcements', 'n1')).reply_count).toBe(0);
    expect((await doc('users/t1/announcement_feedback', 'n1')).replies).toEqual([]);

    // Deleting again changes nothing.
    await expect(call('t1', {action: 'deleteReply', announcementId: 'n1', replyId: second.replyId})).resolves.toMatchObject({alreadyGone: true});
    expect((await doc('announcements', 'n1')).reply_count).toBe(0);
  });
});

describe('roles', () => {
  test('a person answers as a role the announcement addresses, admins otherwise', () => {
    const {rolesOf, answeringRole} = __test__;
    const announcement = {audience: ['teacher', 'parent']};
    expect(answeringRole(announcement, rolesOf({user_type: 'Teacher'}))).toBe('teacher');
    expect(answeringRole(announcement, rolesOf({user_type: 'super_admin'}))).toBe('admin');
    expect(answeringRole(announcement, rolesOf({user_type: 'student', secondary_roles: ['parent']}))).toBe('parent');
    expect(answeringRole(announcement, rolesOf({user_type: 'student'}))).toBeNull();
    expect(answeringRole({}, rolesOf({user_type: 'teacher'}))).toBeNull();
  });
});
