/**
 * A teacher asks to pause upcoming classes; an admin approves or declines.
 *
 * `class_pause_requests/{id}` is written only here, never by a client. The
 * request names the exact classes. Approving pauses those classes and nothing
 * else, the way the admin break tool pauses a hand-made class: the class is
 * cancelled and keeps `pre_pause_status` and `pause_request_id`, so a paused
 * class can be told from an ordinary cancellation and put back.
 *
 * A paused class is neither scheduled nor missed in an audit. The nightly
 * generator leaves a cancelled copy alone, so the pause holds.
 *
 * Nothing in the request is trusted at approval time: every class is read
 * again, and one that started, changed hands or is no longer scheduled is
 * left as it is and reported back.
 */

const functions = require('firebase-functions');
const admin = require('firebase-admin');
const {verifyCallableCallerIsAdmin} = require('../utils/callable_admin');

const COLLECTION = 'class_pause_requests';
const MAX_CLASSES = 20;
const MAX_TEXT = 500;
const REASONS = ['illness', 'travel', 'power_internet', 'personal', 'other'];
const PAUSE_REASON = 'Paused at the teacher\'s request';

const record = (value) =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const text = (value) => (typeof value === 'string' ? value.trim() : '');
const list = (value) =>
  Array.isArray(value) ? value.filter((item) => typeof item === 'string' && item.trim() !== '').map((item) => item.trim()) : [];
const clean = (value) => text(value).replace(/\s+/g, ' ').slice(0, MAX_TEXT);

const toDate = (value) => {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value.toDate === 'function') return value.toDate();
  if (typeof value.seconds === 'number') return new Date(value.seconds * 1000);
  if (typeof value._seconds === 'number') return new Date(value._seconds * 1000);
  return null;
};

const httpsError = (code, message) => new functions.https.HttpsError(code, message);

const classTitle = (shift) =>
  text(shift.custom_name) || text(shift.auto_generated_name) || text(shift.subject_display_name) || 'Class';

/**
 * Why a class cannot be paused, or null when it can. The same test runs when
 * the teacher asks and again when the admin approves.
 */
const pauseBlocker = (shift, teacherId, nowMs) => {
  if (!shift) return 'missing';
  if (text(shift.teacher_id) !== teacherId) return 'other_teacher';
  if (text(shift.status).toLowerCase() !== 'scheduled') return 'not_scheduled';
  const start = toDate(shift.shift_start);
  if (!start || start.getTime() <= nowMs) return 'started';
  return null;
};

const BLOCKER_TEXT = {
  missing: 'no longer exists',
  other_teacher: 'belongs to another teacher',
  not_scheduled: 'is no longer an upcoming class',
  started: 'has already started',
};

const defaultDeps = () => {
  const {sendFCMNotificationToTeacher, formatDateInTimezone} = require('../services/notifications/fcm');
  const db = admin.firestore();
  return {
    db,
    FieldValue: admin.firestore.FieldValue,
    verifyAdmin: verifyCallableCallerIsAdmin,
    now: () => new Date(),
    notifyTeacher: sendFCMNotificationToTeacher,
    notifyAdmins: (message) => notifyAdminsOfRequest(db, message),
    formatDate: formatDateInTimezone,
  };
};

const escapeHtml = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Push and email to the admins who receive class alerts. */
const notifyAdminsOfRequest = async (db, {title, body, lines, requestId}) => {
  const {resolveNoShowRecipients} = require('./no_show').__test__;
  const {emails, tokens} = await resolveNoShowRecipients();
  if (tokens.length > 0) {
    await admin.messaging().sendEachForMulticast({
      notification: {title, body},
      data: {type: 'class_pause_request', action: 'created', requestId},
      tokens,
    });
  }
  if (emails.length > 0) {
    const {createTransporter} = require('../services/email/transporter');
    const {brandedEmailHtml} = require('../services/email/branding');
    const transporter = await createTransporter();
    await transporter.sendMail({
      from: '"Alluwal Education Hub" <no-reply@alluwaleducationhub.org>',
      to: emails.join(', '),
      subject: title,
      html: brandedEmailHtml({
        heading: title,
        bodyHtml: `${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}
          <p>Open Shifts in the admin console and choose Pause requests to approve or decline it.</p>`,
        footerNote: 'Sent when a teacher asks to pause a class.',
      }),
    });
  }
};

const safely = async (label, work) => {
  try {
    await work();
  } catch (err) {
    console.warn(`[pause_requests] ${label} failed`, err?.message || err);
  }
};

const loadName = async (db, uid, fallback) => {
  try {
    const snap = await db.collection('users').doc(uid).get();
    const data = snap.exists ? record(snap.data()) : {};
    return `${text(data.first_name)} ${text(data.last_name)}`.trim() || text(data['e-mail']) || fallback;
  } catch (_) {
    return fallback;
  }
};

const whenText = (deps, start, zone) => {
  try {
    return deps.formatDate(start, zone || 'UTC');
  } catch (_) {
    return start.toISOString();
  }
};

/**
 * Signed-in teacher.
 *
 * Accepts: { shiftIds: string[], reasonCategory: string, notes?: string }
 * Returns: { success, requestId, classes }
 */
const requestClassPause = async (request, deps = defaultDeps()) => {
  const uid = request && request.auth && request.auth.uid;
  if (!uid) throw httpsError('unauthenticated', 'Sign in to ask for a pause.');
  const payload = record(request.data);
  const shiftIds = [...new Set(list(payload.shiftIds))];
  if (shiftIds.length === 0) throw httpsError('invalid-argument', 'Choose at least one class to pause.');
  if (shiftIds.length > MAX_CLASSES) {
    throw httpsError('invalid-argument', `A request can pause up to ${MAX_CLASSES} classes.`);
  }
  const reasonCategory = text(payload.reasonCategory).toLowerCase();
  if (!REASONS.includes(reasonCategory)) throw httpsError('invalid-argument', 'Choose a reason.');
  const notes = clean(payload.notes);
  if (reasonCategory === 'other' && !notes) throw httpsError('invalid-argument', 'Say why you need the pause.');

  const {db, FieldValue} = deps;
  const nowMs = deps.now().getTime();
  const snaps = await Promise.all(shiftIds.map((id) => db.collection('teaching_shifts').doc(id).get()));
  const classes = [];
  for (let i = 0; i < snaps.length; i += 1) {
    const shift = snaps[i].exists ? record(snaps[i].data()) : null;
    const blocker = pauseBlocker(shift, uid, nowMs);
    if (blocker === 'missing') throw httpsError('not-found', 'One of these classes no longer exists.');
    if (blocker === 'other_teacher') throw httpsError('permission-denied', 'You can only ask to pause your own classes.');
    if (blocker) throw httpsError('failed-precondition', `"${classTitle(shift)}" ${BLOCKER_TEXT[blocker]}.`);
    classes.push({
      shift_id: shiftIds[i],
      title: classTitle(shift),
      start: shift.shift_start,
      end: shift.shift_end || null,
      student_names: list(shift.student_names),
      template_id: text(shift.template_id) || null,
      timezone: text(shift.teacher_timezone) || text(shift.admin_timezone) || 'UTC',
      teacher_name: text(shift.teacher_name),
    });
  }
  classes.sort((a, b) => toDate(a.start).getTime() - toDate(b.start).getTime());

  const pending = await db.collection(COLLECTION)
    .where('teacher_id', '==', uid)
    .where('status', '==', 'pending')
    .get();
  const waiting = new Set();
  pending.docs.forEach((doc) => list(record(doc.data()).shift_ids).forEach((id) => waiting.add(id)));
  const repeat = classes.find((item) => waiting.has(item.shift_id));
  if (repeat) {
    throw httpsError('already-exists', `You already asked to pause "${repeat.title}". It is waiting for an admin.`);
  }

  const teacherName = classes[0].teacher_name || await loadName(db, uid, 'Teacher');
  const ref = await db.collection(COLLECTION).add({
    teacher_id: uid,
    teacher_name: teacherName,
    shift_ids: classes.map((item) => item.shift_id),
    classes: classes.map(({teacher_name: _ignored, ...item}) => item),
    reason_category: reasonCategory,
    notes,
    status: 'pending',
    created_at: FieldValue.serverTimestamp(),
    updated_at: FieldValue.serverTimestamp(),
  });

  const first = classes[0];
  const when = whenText(deps, toDate(first.start), first.timezone);
  const more = classes.length > 1 ? ` and ${classes.length - 1} more` : '';
  await safely('admin notification', () => deps.notifyAdmins({
    requestId: ref.id,
    title: `Pause request from ${teacherName}`,
    body: `${first.title} on ${when}${more}.`,
    lines: [
      `${teacherName} asks to pause ${classes.length === 1 ? 'a class' : `${classes.length} classes`}.`,
      ...classes.map((item) => `${item.title}: ${whenText(deps, toDate(item.start), item.timezone)}`),
      notes ? `Reason: ${notes}` : '',
    ].filter(Boolean),
  }));

  console.log(`[requestClassPause] ${ref.id} by ${uid}: ${classes.length} class(es)`);
  return {success: true, requestId: ref.id, classes: classes.length};
};

const approve = async ({deps, requestRef, requestId, actor}) => {
  const {db, FieldValue} = deps;
  const outcome = await db.runTransaction(async (tx) => {
    const fresh = await tx.get(requestRef);
    const current = record(fresh.exists ? fresh.data() : null);
    if (current.status === 'approved') return {already: true, paused: list(current.paused_shift_ids), skipped: current.skipped || []};
    if (current.status !== 'pending') {
      throw httpsError('failed-precondition', `This request is already ${current.status || 'closed'}.`);
    }
    const ids = list(current.shift_ids);
    const refs = ids.map((id) => db.collection('teaching_shifts').doc(id));
    const snaps = [];
    for (const ref of refs) snaps.push(await tx.get(ref));
    const nowMs = deps.now().getTime();
    const paused = [];
    const skipped = [];
    snaps.forEach((snap, index) => {
      const shift = snap.exists ? record(snap.data()) : null;
      const blocker = pauseBlocker(shift, text(current.teacher_id), nowMs);
      if (blocker) skipped.push({shift_id: ids[index], why: blocker});
      else paused.push(index);
    });
    if (paused.length === 0) {
      throw httpsError('failed-precondition',
        'None of these classes can be paused any more: they started, changed or were removed. Decline the request instead.');
    }
    paused.forEach((index) => {
      tx.update(refs[index], {
        status: 'cancelled',
        pre_pause_status: 'scheduled',
        pause_request_id: requestId,
        paused_at: FieldValue.serverTimestamp(),
        paused_by_name: actor.name,
        cancellation_reason: PAUSE_REASON,
        is_published: false,
        last_modified: FieldValue.serverTimestamp(),
      });
    });
    const pausedIds = paused.map((index) => ids[index]);
    tx.update(requestRef, {
      status: 'approved',
      admin_id: actor.uid,
      reviewed_by_name: actor.name,
      reviewed_at: FieldValue.serverTimestamp(),
      paused_shift_ids: pausedIds,
      skipped,
      updated_at: FieldValue.serverTimestamp(),
    });
    return {already: false, paused: pausedIds, skipped, teacherId: text(current.teacher_id), classes: current.classes || []};
  });

  if (outcome.already) {
    return {success: true, status: 'approved', pausedShiftIds: outcome.paused, skipped: outcome.skipped, alreadyReviewed: true};
  }
  const first = record(outcome.classes.find((item) => outcome.paused.includes(record(item).shift_id)));
  const more = outcome.paused.length > 1 ? ` and ${outcome.paused.length - 1} more` : '';
  await safely('teacher notification', () => deps.notifyTeacher(outcome.teacherId, {
    title: 'Pause approved',
    body: `${text(first.title) || 'Your class'}${more} ${outcome.paused.length > 1 ? 'are' : 'is'} paused.`,
  }, {type: 'class_pause_request', action: 'approved', requestId}));
  return {success: true, status: 'approved', pausedShiftIds: outcome.paused, skipped: outcome.skipped};
};

const close = async ({deps, requestRef, requestId, actor, status, reason, byTeacher}) => {
  const {db, FieldValue} = deps;
  const outcome = await db.runTransaction(async (tx) => {
    const fresh = await tx.get(requestRef);
    const current = record(fresh.exists ? fresh.data() : null);
    if (current.status === status) return {changed: false, teacherId: text(current.teacher_id)};
    if (current.status !== 'pending') {
      throw httpsError('failed-precondition', `This request is already ${current.status || 'closed'}.`);
    }
    tx.update(requestRef, byTeacher ? {
      status,
      withdrawn_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    } : {
      status,
      admin_id: actor.uid,
      reviewed_by_name: actor.name,
      reviewed_at: FieldValue.serverTimestamp(),
      decline_reason: reason,
      updated_at: FieldValue.serverTimestamp(),
    });
    return {changed: true, teacherId: text(current.teacher_id)};
  });
  if (!outcome.changed) return {success: true, status, alreadyReviewed: true};
  if (!byTeacher) {
    await safely('teacher notification', () => deps.notifyTeacher(outcome.teacherId, {
      title: 'Pause request declined',
      body: reason || 'Your classes stay as scheduled.',
    }, {type: 'class_pause_request', action: 'declined', requestId}));
  }
  return {success: true, status};
};

/** Puts back the classes an approved request paused, while they are still ahead. */
const resume = async ({deps, requestRef, requestId, actor}) => {
  const {db, FieldValue} = deps;
  const outcome = await db.runTransaction(async (tx) => {
    const fresh = await tx.get(requestRef);
    const current = record(fresh.exists ? fresh.data() : null);
    if (current.status !== 'approved') {
      throw httpsError('failed-precondition', 'Only an approved pause can be lifted.');
    }
    if (current.lifted_at) return {already: true, resumed: list(current.resumed_shift_ids)};
    const ids = list(current.paused_shift_ids);
    const refs = ids.map((id) => db.collection('teaching_shifts').doc(id));
    const snaps = [];
    for (const ref of refs) snaps.push(await tx.get(ref));
    const nowMs = deps.now().getTime();
    const resumed = [];
    snaps.forEach((snap, index) => {
      const shift = snap.exists ? record(snap.data()) : null;
      if (!shift) return;
      if (text(shift.status).toLowerCase() !== 'cancelled' || text(shift.pause_request_id) !== requestId) return;
      const start = toDate(shift.shift_start);
      if (!start || start.getTime() <= nowMs) return;
      resumed.push(index);
    });
    if (resumed.length === 0) {
      throw httpsError('failed-precondition', 'These classes have already passed or changed, so there is nothing to put back.');
    }
    resumed.forEach((index) => {
      tx.update(refs[index], {
        status: text(record(snaps[index].data()).pre_pause_status) || 'scheduled',
        pre_pause_status: FieldValue.delete(),
        pause_request_id: FieldValue.delete(),
        paused_at: FieldValue.delete(),
        paused_by_name: FieldValue.delete(),
        cancellation_reason: FieldValue.delete(),
        last_modified: FieldValue.serverTimestamp(),
      });
    });
    const resumedIds = resumed.map((index) => ids[index]);
    tx.update(requestRef, {
      lifted_at: FieldValue.serverTimestamp(),
      lifted_by_name: actor.name,
      resumed_shift_ids: resumedIds,
      updated_at: FieldValue.serverTimestamp(),
    });
    return {already: false, resumed: resumedIds, teacherId: text(current.teacher_id)};
  });
  if (outcome.already) return {success: true, status: 'approved', resumedShiftIds: outcome.resumed, alreadyReviewed: true};
  await safely('teacher notification', () => deps.notifyTeacher(outcome.teacherId, {
    title: 'Pause lifted',
    body: outcome.resumed.length > 1 ? `${outcome.resumed.length} of your classes are back on the schedule.` : 'Your class is back on the schedule.',
  }, {type: 'class_pause_request', action: 'resumed', requestId}));
  return {success: true, status: 'approved', resumedShiftIds: outcome.resumed};
};

/**
 * Accepts: { requestId, decision: 'approve' | 'decline' | 'resume' | 'withdraw', reason? }
 * approve / decline / resume: admins. withdraw: the teacher who asked.
 */
const reviewClassPauseRequest = async (request, deps = defaultDeps()) => {
  const payload = record(request && request.data);
  const requestId = text(payload.requestId);
  const decision = text(payload.decision).toLowerCase();
  if (!requestId) throw httpsError('invalid-argument', 'requestId is required');
  if (!['approve', 'decline', 'resume', 'withdraw'].includes(decision)) {
    throw httpsError('invalid-argument', 'decision must be approve, decline, resume or withdraw');
  }
  const requestRef = deps.db.collection(COLLECTION).doc(requestId);

  if (decision === 'withdraw') {
    const uid = request && request.auth && request.auth.uid;
    if (!uid) throw httpsError('unauthenticated', 'Sign in first.');
    const snap = await requestRef.get();
    if (!snap.exists) throw httpsError('not-found', 'Request not found');
    if (text(record(snap.data()).teacher_id) !== uid) {
      throw httpsError('permission-denied', 'Only the teacher who asked can withdraw this request.');
    }
    const result = await close({deps, requestRef, requestId, status: 'withdrawn', byTeacher: true});
    console.log(`[reviewClassPauseRequest] ${requestId} -> withdrawn by ${uid}`);
    return result;
  }

  const {callerUid, effectiveAdminEmail} = await deps.verifyAdmin(request);
  const snap = await requestRef.get();
  if (!snap.exists) throw httpsError('not-found', 'Request not found');
  const actor = {uid: callerUid, name: await loadName(deps.db, callerUid, effectiveAdminEmail || 'Admin')};
  const args = {deps, requestRef, requestId, actor};
  const result = decision === 'approve'
    ? await approve(args)
    : decision === 'resume'
      ? await resume(args)
      : await close({...args, status: 'declined', reason: clean(payload.reason), byTeacher: false});
  console.log(`[reviewClassPauseRequest] ${requestId} -> ${decision} by ${callerUid}`);
  return result;
};

module.exports = {
  requestClassPause,
  reviewClassPauseRequest,
  __test__: {pauseBlocker, REASONS, MAX_CLASSES, COLLECTION},
};
