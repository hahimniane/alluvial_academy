/**
 * Reactions and replies on school announcements.
 *
 * One callable, `announcementFeedback`, does all of it so every change is
 * checked and counted in the same place:
 *   { action: 'react',       announcementId, reaction: <key> | null }
 *   { action: 'reply',       announcementId, text }
 *   { action: 'deleteReply', announcementId, replyId }
 *
 * Who may use it: anyone the announcement is addressed to, and admins.
 *
 * Where things live:
 * - `announcements/{id}.reaction_counts.{key}` and `.reply_count`: the totals
 *   everyone sees, read with the announcement itself.
 * - `announcements/{id}/reactions/{uid}` and `/replies/{replyId}`: who reacted
 *   and what was written. Admins read these; nobody else does. A reply is
 *   feedback to the school, not a public comment thread.
 * - `users/{uid}/announcement_feedback/{id}`: the caller's own reaction and
 *   replies, so their home page reads one small collection.
 *
 * A person has one reaction per announcement; choosing another moves it and
 * choosing the same one again takes it back. Every change runs in a
 * transaction that reads the current reaction first, so the totals stay right
 * when a call is repeated.
 */

const functions = require('firebase-functions');
const admin = require('firebase-admin');

const REACTIONS = ['like', 'love', 'dua', 'celebrate', 'clap'];
const REPLY_MAX = 1000;
const REPLIES_PER_PERSON = 10;
const ADMIN_ROLES = new Set(['admin', 'super_admin']);

const record = (value) =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const text = (value) => (typeof value === 'string' ? value.trim() : '');
const httpsError = (code, message) => new functions.https.HttpsError(code, message);

/** Roles a user holds: user_type plus secondary_roles, super_admin counted as admin. */
const rolesOf = (user) => {
  const roles = new Set();
  const add = (value) => {
    const role = text(value).toLowerCase();
    if (role) roles.add(ADMIN_ROLES.has(role) ? 'admin' : role);
  };
  add(user.user_type);
  add(user.role);
  if (Array.isArray(user.secondary_roles)) user.secondary_roles.forEach(add);
  if (user.is_admin_teacher === true) roles.add('admin');
  return roles;
};

const audienceOf = (announcement) =>
  (Array.isArray(announcement.audience) ? announcement.audience : []).map((role) => text(role).toLowerCase());

/** The role the person is answering as: one the announcement addresses, admin otherwise. */
const answeringRole = (announcement, roles) => {
  const match = audienceOf(announcement).find((role) => roles.has(role));
  if (match) return match;
  return roles.has('admin') ? 'admin' : null;
};

const displayName = (user, fallback) =>
  `${text(user.first_name)} ${text(user.last_name)}`.trim() || text(user.name) || fallback;

const defaultDeps = () => {
  const {sendFCMNotificationToTeacher} = require('../services/notifications/fcm');
  return {
    db: admin.firestore(),
    FieldValue: admin.firestore.FieldValue,
    notifyUser: sendFCMNotificationToTeacher,
  };
};

// Path strings rather than chained .collection() calls: the same code runs
// against the in-memory database the tests use.
const reactionsOf = (db, announcementId) => db.collection(`announcements/${announcementId}/reactions`);
const repliesOf = (db, announcementId) => db.collection(`announcements/${announcementId}/replies`);
const mineOf = (db, uid, announcementId) => db.collection(`users/${uid}/announcement_feedback`).doc(announcementId);

const loadCaller = async (db, uid) => {
  const snap = await db.collection('users').doc(uid).get();
  if (!snap.exists) throw httpsError('permission-denied', 'Your account could not be found.');
  const user = record(snap.data());
  if (user.is_active === false) throw httpsError('permission-denied', 'This account is not active.');
  return user;
};

/** The announcement, checked: published and addressed to the caller. */
const readable = (snap, roles) => {
  if (!snap.exists) throw httpsError('not-found', 'This announcement is no longer available.');
  const announcement = record(snap.data());
  if (announcement.status !== 'published' && !roles.has('admin')) {
    throw httpsError('not-found', 'This announcement is no longer available.');
  }
  const role = answeringRole(announcement, roles);
  if (!role) throw httpsError('permission-denied', 'This announcement is not addressed to you.');
  return {announcement, role};
};

const react = async ({deps, uid, user, roles, announcementId, payload}) => {
  const {db, FieldValue} = deps;
  const wanted = payload.reaction == null ? null : text(payload.reaction).toLowerCase();
  if (wanted !== null && !REACTIONS.includes(wanted)) {
    throw httpsError('invalid-argument', 'That reaction is not available.');
  }
  const announcementRef = db.collection('announcements').doc(announcementId);
  const reactionRef = reactionsOf(db, announcementId).doc(uid);
  const mineRef = mineOf(db, uid, announcementId);

  return db.runTransaction(async (tx) => {
    const {role} = readable(await tx.get(announcementRef), roles);
    const current = await tx.get(reactionRef);
    const previous = current.exists ? text(record(current.data()).reaction) : '';
    const next = wanted || '';
    if (previous === next) return {success: true, reaction: next || null};

    const counts = {};
    if (previous && REACTIONS.includes(previous)) counts[`reaction_counts.${previous}`] = FieldValue.increment(-1);
    if (next) counts[`reaction_counts.${next}`] = FieldValue.increment(1);
    if (Object.keys(counts).length > 0) tx.update(announcementRef, counts);
    if (next) {
      tx.set(reactionRef, {
        uid,
        name: displayName(user, 'User'),
        role,
        reaction: next,
        updated_at: FieldValue.serverTimestamp(),
      });
    } else {
      tx.delete(reactionRef);
    }
    tx.set(mineRef, {reaction: next || null, updated_at: FieldValue.serverTimestamp()}, {merge: true});
    return {success: true, reaction: next || null};
  });
};

const reply = async ({deps, uid, user, roles, announcementId, payload}) => {
  const {db, FieldValue} = deps;
  const body = text(payload.text).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  if (!body) throw httpsError('invalid-argument', 'Write a reply first.');
  if (body.length > REPLY_MAX) {
    throw httpsError('invalid-argument', `A reply can be up to ${REPLY_MAX} characters.`);
  }
  const announcementRef = db.collection('announcements').doc(announcementId);
  const replyRef = repliesOf(db, announcementId).doc();
  const mineRef = mineOf(db, uid, announcementId);
  const name = displayName(user, 'User');

  const outcome = await db.runTransaction(async (tx) => {
    const {announcement, role} = readable(await tx.get(announcementRef), roles);
    const mine = await tx.get(mineRef);
    const replies = mine.exists && Array.isArray(record(mine.data()).replies) ? record(mine.data()).replies : [];
    if (replies.length >= REPLIES_PER_PERSON) {
      throw httpsError('resource-exhausted', `You can send up to ${REPLIES_PER_PERSON} replies to one announcement.`);
    }
    const createdAtMs = Date.now();
    tx.set(replyRef, {uid, name, role, text: body, created_at: FieldValue.serverTimestamp()});
    tx.update(announcementRef, {reply_count: FieldValue.increment(1)});
    // Rewritten whole: an arrayUnion of maps cannot be undone by id.
    tx.set(mineRef, {
      replies: [...replies, {id: replyRef.id, text: body, created_at_ms: createdAtMs}],
      updated_at: FieldValue.serverTimestamp(),
    }, {merge: true});
    return {authorId: text(announcement.created_by), title: text(announcement.title), createdAtMs};
  });

  if (outcome.authorId && outcome.authorId !== uid) {
    try {
      const flat = body.replace(/\s+/g, ' ');
      await deps.notifyUser(outcome.authorId, {
        title: `${name} replied to "${outcome.title}"`,
        body: flat.length > 200 ? `${flat.slice(0, 199)}…` : flat,
      }, {type: 'announcement_reply', announcementId});
    } catch (err) {
      console.warn('[announcementFeedback] author notification failed', err?.message || err);
    }
  }
  return {success: true, replyId: replyRef.id, createdAtMs: outcome.createdAtMs};
};

const deleteReply = async ({deps, uid, roles, announcementId, payload}) => {
  const {db, FieldValue} = deps;
  const replyId = text(payload.replyId);
  if (!replyId || replyId.includes('/')) throw httpsError('invalid-argument', 'replyId is required');
  const announcementRef = db.collection('announcements').doc(announcementId);
  const replyRef = repliesOf(db, announcementId).doc(replyId);

  return db.runTransaction(async (tx) => {
    const announcementSnap = await tx.get(announcementRef);
    const current = await tx.get(replyRef);
    if (!current.exists) return {success: true, alreadyGone: true};
    const author = text(record(current.data()).uid);
    if (author !== uid && !roles.has('admin')) {
      throw httpsError('permission-denied', 'You can only delete your own reply.');
    }
    const mineRef = author ? mineOf(db, author, announcementId) : null;
    const mine = mineRef ? await tx.get(mineRef) : null;
    tx.delete(replyRef);
    if (announcementSnap.exists) tx.update(announcementRef, {reply_count: FieldValue.increment(-1)});
    if (mine && mine.exists) {
      const replies = Array.isArray(record(mine.data()).replies) ? record(mine.data()).replies : [];
      tx.set(mineRef, {
        replies: replies.filter((item) => record(item).id !== replyId),
        updated_at: FieldValue.serverTimestamp(),
      }, {merge: true});
    }
    return {success: true};
  });
};

/** Signed-in callable; see the file header for the three actions. */
const announcementFeedback = async (request, deps = defaultDeps()) => {
  const uid = request && request.auth && request.auth.uid;
  if (!uid) throw httpsError('unauthenticated', 'Sign in first.');
  const payload = record(request.data);
  const action = text(payload.action);
  const announcementId = text(payload.announcementId);
  if (!announcementId || announcementId.includes('/')) throw httpsError('invalid-argument', 'announcementId is required');
  const handlers = {react, reply, deleteReply};
  if (!Object.prototype.hasOwnProperty.call(handlers, action)) {
    throw httpsError('invalid-argument', 'action must be react, reply or deleteReply');
  }
  const user = await loadCaller(deps.db, uid);
  const roles = rolesOf(user);
  return handlers[action]({deps, uid, user, roles, announcementId, payload});
};

module.exports = {
  announcementFeedback,
  __test__: {REACTIONS, REPLY_MAX, REPLIES_PER_PERSON, rolesOf, answeringRole},
};
