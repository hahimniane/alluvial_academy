const crypto = require('crypto');
const admin = require('firebase-admin');
const { onRequest } = require('firebase-functions/v2/https');
const { onDocumentWritten } = require('firebase-functions/v2/firestore');
const { getZoomConfig } = require('../services/zoom/config');
const zoomClient = require('../services/zoom/client');
const { generateMeetingSdkSignature } = require('../services/zoom/signature');
const {
  diffLiveParticipants,
  reportIsBlind,
  classifyDepartures,
} = require('../services/presence/transitions');

const ZOOM_HUB_BOT_SECRETS = [
  'ZOOM_HUB_BOT_KEY',
  'ZOOM_SDK_KEY',
  'ZOOM_SDK_SECRET',
  'ZOOM_S2S_ACCOUNT_ID',
  'ZOOM_S2S_CLIENT_ID',
  'ZOOM_S2S_CLIENT_SECRET',
];

const _toDate = (raw) => {
  if (!raw) return null;
  if (raw instanceof Date) return raw;
  if (raw.toDate) return raw.toDate();
  const date = new Date(raw);
  return Number.isFinite(date.getTime()) ? date : null;
};

const _timingSafeEqualText = (first, second) => {
  const firstBuffer = Buffer.from(String(first || ''));
  const secondBuffer = Buffer.from(String(second || ''));
  if (firstBuffer.length !== secondBuffer.length) return false;
  if (firstBuffer.length === 0) return false;
  return crypto.timingSafeEqual(firstBuffer, secondBuffer);
};

const _botAuthorized = (req) => {
  const configured = String(process.env.ZOOM_HUB_BOT_KEY || '').trim();
  const provided = String(
    req.get?.('x-bot-key') ||
    req.headers?.['x-bot-key'] ||
    '',
  ).trim();
  return _timingSafeEqualText(provided, configured);
};

const _requireBot = (req, res) => {
  if (_botAuthorized(req)) return true;
  res.status(401).json({ success: false, error: 'Unauthorized' });
  return false;
};

const _roomList = (rawRooms) =>
  (Array.isArray(rawRooms) ? rawRooms : [])
    .map((room) => ({
      shiftId: String(room?.shiftId || room?.shift_id || '').trim(),
      name: String(room?.name || '').trim(),
      spare: room?.spare === true,
    }))
    .filter((room) => room.name);

const _safeText = (value, maxLength = 160) =>
  String(value || '').replace(/\s+/g, ' ').trim().slice(0, maxLength);

const _safeNumberOrNull = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const _sanitizeLiveParticipantsByShift = (raw) => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result = {};
  for (const [rawShiftId, rawParticipants] of Object.entries(raw).slice(0, 120)) {
    const shiftId = _safeText(rawShiftId, 180);
    if (!shiftId || !Array.isArray(rawParticipants)) continue;
    const participants = [];
    for (const participant of rawParticipants.slice(0, 40)) {
      if (!participant || typeof participant !== 'object') continue;
      const identity = _safeText(
        participant.identity || participant.userId || participant.user_id,
        180,
      );
      const routingUid = _safeText(
        participant.routingUid || participant.routing_uid || participant.uid,
        180,
      );
      const name = _safeText(
        participant.name ||
        participant.displayName ||
        participant.display_name ||
        'Participant',
        120,
      ) || 'Participant';
      const role = _safeText(participant.role || 'participant', 40) || 'participant';
      const zoomUserId = _safeNumberOrNull(
        participant.zoomUserId || participant.zoom_user_id || participant.zoomParticipantId,
      );
      if (!identity && !routingUid && !name) continue;
      participants.push({
        identity,
        routingUid,
        routing_uid: routingUid,
        zoomUserId,
        zoom_user_id: zoomUserId,
        name,
        role,
        source: 'zoom_hub_bot',
      });
    }
    result[shiftId] = participants;
  }
  return result;
};

const _hubIsActive = (hubData, now) => {
  const start = _toDate(hubData.window_start || hubData.windowStart);
  const end = _toDate(hubData.window_end || hubData.windowEnd);
  if (!start || !end) return false;
  return start.getTime() <= now.getTime() && end.getTime() >= now.getTime();
};

const ZOOM_HUB_STALE_MS = 2 * 60 * 1000;

const _hubBlockIndex = (hubData) => {
  const n = Number(hubData.blockIndex ?? hubData.block_index);
  return Number.isFinite(n) ? n : 0;
};

const _hubInRoomOccupants = (hubData) => {
  const stats = (hubData.stats && typeof hubData.stats === 'object') ? hubData.stats : {};
  const n = Number(stats.inRoomOccupants);
  return Number.isFinite(n) ? n : 0;
};

const _msOf = (value) => {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  const date = _toDate(value);
  return date ? date.getTime() : Date.now();
};

const _hubHeartbeatFresh = (hubData, now) => {
  const hb = _toDate(hubData.heartbeat_at || hubData.heartbeatAt);
  return Boolean(hb) && hb.getTime() + ZOOM_HUB_STALE_MS >= _msOf(now);
};

// The shifts that currently have people inside this hub's rooms, as last
// reported by the bot. A class joins whichever hub its lane is hosting, so
// these are not always the shifts assigned to this hub — which is the whole
// point of consulting them.
const _hubLiveShiftIds = (hubData = {}) => {
  const live = hubData.live_participants_by_shift || hubData.liveParticipantsByShift;
  if (!live || typeof live !== 'object' || Array.isArray(live)) return [];
  return Object.entries(live)
    .filter(([, people]) => Array.isArray(people) && people.length > 0)
    .map(([shiftId]) => String(shiftId));
};

const _msOfOrNull = (value) => {
  const date = _toDate(value);
  return date ? date.getTime() : null;
};

// Hub windows are padded 15 min on each side; the REAL scheduled classes run
// within [window_start + PAD, window_end - PAD]. We use the real end to decide
// whether a class is genuinely still running vs. someone who forgot to leave.
const ZOOM_HUB_WINDOW_PAD_MS = 15 * 60 * 1000;
const _hubRealClassEnd = (data) => {
  const assignedEnd = _toDate(data.assigned_class_end || data.assignedClassEnd);
  if (assignedEnd) return assignedEnd.getTime();
  const end = _toDate(data.window_end || data.windowEnd);
  return end ? end.getTime() - ZOOM_HUB_WINDOW_PAD_MS : null;
};

// Each licensed account can host only ONE meeting at a time, so a lane must
// host exactly one hub even when block windows overlap at a boundary.
//
// Moving the lane ends the meeting it leaves, so whoever is inside is removed.
// Two things must hold at once, and they pull against each other:
//
//  - Someone who forgot to leave must not starve the next block of the shared
//    account (2026-08-21, lane 2, the 20:00 class).
//  - A class still within its time must never be dropped, whichever hub its
//    people happen to be sitting in (2026-09-12: habibu barry's 13:30-14:29
//    lesson was in the 04:00 hub's spare rooms and ended at 14:16 with 13
//    minutes to run, taking two other classes with it).
//
// The hub's own assigned classes cannot tell these apart, because a class joins
// whichever hub its lane is hosting at the time. So the question asked is "is
// anyone in here still owed a lesson": `liveShiftIds` holds the shifts with
// people inside that are still within their time plus the grace, and a hub
// holding one of those is kept. Otherwise the older rule stands — occupants
// protect a hub only until its own classes end — so a straggler still yields,
// and a stale head count from a dead bot never pins a lane.
const _selectPrimaryActiveHub = (activeDocs, now, liveShiftIds = null) => {
  if (activeDocs.length <= 1) return activeDocs;
  const nowMs = _msOf(now);
  const stillTeaching = (data) => {
    if (!liveShiftIds || liveShiftIds.size === 0) return false;
    return _hubLiveShiftIds(data).some((shiftId) => liveShiftIds.has(shiftId));
  };
  const protectedHubs = activeDocs.filter((doc) => {
    const data = doc.data() || {};
    if (!_hubHeartbeatFresh(data, now)) return false;
    // A class that is still within its own time protects whichever hub its
    // people are actually sitting in, even one whose assigned classes ended.
    if (stillTeaching(data)) return true;
    const realEnd = _hubRealClassEnd(data);
    return _hubInRoomOccupants(data) > 0 && realEnd !== null && nowMs <= realEnd;
  });
  const dueHubs = activeDocs.filter((doc) => {
    const data = doc.data() || {};
    const realEnd = _hubRealClassEnd(data);
    return realEnd !== null && nowMs <= realEnd;
  });
  const pool = protectedHubs.length > 0
    ? protectedHubs
    : (dueHubs.length > 0 ? dueHubs : activeDocs);
  const sorted = pool.slice().sort((a, b) => {
    const aData = a.data() || {};
    const bData = b.data() || {};
    if (protectedHubs.length > 0) {
      return _hubBlockIndex(aData) - _hubBlockIndex(bData);
    }
    const blockDiff = _hubBlockIndex(bData) - _hubBlockIndex(aData);
    if (blockDiff !== 0) return blockDiff;
    return (_hubRealClassEnd(bData) || 0) - (_hubRealClassEnd(aData) || 0);
  });
  return [sorted[0]];
};

// Of the shifts with people inside these hubs, which are still within their
// class time plus the 15-minute grace. Only occupied shifts are read, so this
// costs nothing on a quiet lane and a handful of reads on a busy one.
//
// Failing to read is treated as "still owed time". Getting this wrong in that
// direction delays a hub handover; getting it wrong the other way drops a live
// lesson, which is the fault this exists to prevent.
const _shiftsStillOwedTime = async (activeDocs, now) => {
  const shiftIds = new Set();
  for (const doc of activeDocs) {
    for (const shiftId of _hubLiveShiftIds(doc.data() || {})) shiftIds.add(shiftId);
  }
  if (shiftIds.size === 0) return new Set();

  const db = admin.firestore();
  const nowMs = _msOf(now);
  const stillOwed = new Set();
  await Promise.all([...shiftIds].map(async (shiftId) => {
    try {
      const snap = await db.collection('teaching_shifts').doc(shiftId).get();
      if (!snap.exists) {
        stillOwed.add(shiftId);
        return;
      }
      const data = snap.data() || {};
      const end = _toDate(data.shift_end || data.shiftEnd);
      if (!end || end.getTime() + ZOOM_HUB_WINDOW_PAD_MS >= nowMs) stillOwed.add(shiftId);
    } catch (err) {
      console.warn(`[ZoomHubBot] could not read shift ${shiftId}: ${err.message || err}`);
      stillOwed.add(shiftId);
    }
  }));
  return stillOwed;
};

const zoomHubBotDirectives = onRequest({
  cors: true,
  secrets: ZOOM_HUB_BOT_SECRETS,
}, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.status(204).send('');
    return;
  }
  if (req.method !== 'GET') {
    res.status(405).json({ success: false, error: 'Method not allowed' });
    return;
  }
  if (!_requireBot(req, res)) return;

  try {
    const lane = Number(req.query?.lane);
    if (!Number.isInteger(lane) || lane < 1) {
      res.status(400).json({ success: false, error: 'Missing or invalid lane' });
      return;
    }

    const { sdkKey } = getZoomConfig();
    if (!sdkKey) {
      res.status(503).json({ success: false, error: 'Zoom SDK is not configured' });
      return;
    }

    const now = new Date();
    // Only hubs whose window has not closed can be active (_hubIsActive is
    // window_start <= now <= window_end), so ask Firestore for just those.
    // hub_meetings keeps one doc per class-segment per day and the bots poll
    // this every 30 seconds, so reading the whole lane (hundreds of dead
    // segments) on every poll was the single largest Firestore cost in the
    // project. The in-memory filter below stays as the source of truth.
    const snapshot = await admin.firestore().collection('hub_meetings')
      .where('lane', '==', lane)
      .where('window_end', '>=', admin.firestore.Timestamp.fromDate(now))
      .get();

    const activeDocs = snapshot.docs.filter((doc) => _hubIsActive(doc.data() || {}, now));
    const liveShiftIds = await _shiftsStillOwedTime(activeDocs, now);
    const primaryDocs = _selectPrimaryActiveHub(activeDocs, now, liveShiftIds);

    const directives = [];
    for (const doc of primaryDocs) {
      const data = doc.data() || {};
      if (!_hubIsActive(data, now)) continue;
      const meetingNumber = String(
        data.meetingNumber ||
        data.meeting_number ||
        data.zoom_meeting_id ||
        data.zoomMeetingId ||
        '',
      ).trim();
      const hostAccount = String(data.hostAccount || data.host_account || '').trim();
      if (!meetingNumber || !hostAccount) continue;
      const zak = await zoomClient.getUserZak(hostAccount);
      directives.push({
        hubDocId: doc.id,
        meetingNumber,
        password: String(data.zoom_password || data.password || '').trim(),
        hostAccount,
        sdkKey,
        signatureRole1: generateMeetingSdkSignature({ meetingNumber, role: 1 }),
        zak,
        rooms: _roomList(data.rooms).map((room) => room.name),
        boIdByRoomName: data.boIdByRoomName || data.bo_id_by_room_name || {},
        windowStart: _toDate(data.window_start || data.windowStart)?.toISOString() || null,
        windowEnd: _toDate(data.window_end || data.windowEnd)?.toISOString() || null,
      });
    }

    res.status(200).json({ success: true, directives });
  } catch (err) {
    console.error('[ZoomHubBot] directives failed:', err);
    res.status(500).json({ success: false, error: err.message || 'Unable to load directives' });
  }
});

// Shapes one members-subcollection doc into the object the bot consumes.
const _botMemberFromDoc = (doc) => {
  const data = doc.data() || {};
  const displayName = String(data.displayName || data.display_name || '').trim();
  const routingDisplayName = String(
    data.routingDisplayName || data.routing_display_name || '',
  ).trim();
  const displayNameAliases = [
    ...(Array.isArray(data.displayNameAliases) ? data.displayNameAliases : []),
    ...(Array.isArray(data.display_name_aliases) ? data.display_name_aliases : []),
  ]
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  return {
    uid: String(data.uid || doc.id || '').trim(),
    ...(String(data.userId || data.user_id || '').trim()
      ? { userId: String(data.userId || data.user_id || '').trim() }
      : {}),
    shiftId: String(data.shiftId || data.shift_id || '').trim(),
    role: String(data.role || '').trim(),
    ...(displayName ? { displayName } : {}),
    ...(routingDisplayName ? { routingDisplayName } : {}),
    ...(displayNameAliases.length ? { displayNameAliases } : {}),
  };
};

// The bots poll assignments every few seconds, so re-reading the whole
// members subcollection per poll multiplies into millions of document reads
// a month. The member list is instead cached on the hub doc and refreshed by
// the member-write trigger below; each poll then costs one document read.
const _rebuildBotAssignmentsCache = async (hubRef) => {
  const membersSnapshot = await hubRef.collection('members').get();
  const members = membersSnapshot.docs
    .map(_botMemberFromDoc)
    .filter((member) => member.uid && member.shiftId);
  // A merge write creates the document when it is missing, so rebuilding the
  // cache for a hub that has been deleted brings the hub back — as a shell with
  // a member list and nothing else, no lane, no window, no meeting. The state
  // endpoint already refuses to do that; this is the other way in, and it fires
  // on every member write including the deletions that follow a hub going away.
  const hubDoc = await hubRef.get();
  if (!hubDoc.exists) return members;
  await hubRef.set({
    bot_assignments_cache: {
      members,
      updated_at: admin.firestore.FieldValue.serverTimestamp(),
    },
  }, { merge: true });
  return members;
};

// Keeps the cached member list in sync with every member add/update/remove.
const onZoomHubMemberWritten = onDocumentWritten(
  'hub_meetings/{hubId}/members/{memberId}',
  async (event) => {
    const hubRef = admin.firestore().collection('hub_meetings').doc(event.params.hubId);
    try {
      await _rebuildBotAssignmentsCache(hubRef);
    } catch (err) {
      console.error('[ZoomHubBot] member cache rebuild failed:', err);
    }
  },
);

// Deterministic serialization for change detection (object key order in
// Firestore data is not guaranteed to match the incoming request body).
const _stableStringify = (value) => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(_stableStringify).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${_stableStringify(value[key])}`).join(',')}}`;
};

const zoomHubBotAssignments = onRequest({
  cors: true,
  secrets: ZOOM_HUB_BOT_SECRETS,
}, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.status(204).send('');
    return;
  }
  if (req.method !== 'GET') {
    res.status(405).json({ success: false, error: 'Method not allowed' });
    return;
  }
  if (!_requireBot(req, res)) return;

  try {
    const hubDocId = String(req.query?.hubDocId || '').trim();
    if (!hubDocId) {
      res.status(400).json({ success: false, error: 'Missing hubDocId' });
      return;
    }
    const hubRef = admin.firestore().collection('hub_meetings').doc(hubDocId);
    const hubDoc = await hubRef.get();
    if (!hubDoc.exists) {
      res.status(404).json({ success: false, error: 'Hub not found' });
      return;
    }
    const hubData = hubDoc.data() || {};
    // Serve from the cached member list (1 read/poll); fall back to a live
    // subcollection read once for hubs created before the cache existed —
    // that read also backfills the cache.
    const cachedMembers = hubData.bot_assignments_cache &&
      Array.isArray(hubData.bot_assignments_cache.members)
      ? hubData.bot_assignments_cache.members
      : null;
    const members = cachedMembers ?? await _rebuildBotAssignmentsCache(hubRef);

    res.status(200).json({
      success: true,
      hubDocId,
      rooms: _roomList(hubData.rooms)
        .filter((room) => room.shiftId && !String(room.shiftId).startsWith('__spare_'))
        .map((room) => ({ shiftId: room.shiftId, name: room.name })),
      members,
      // When the watcher detects the bot's meeting is not actually live
      // (a "zombie" session), it stamps force_rejoin_at; the bot reloads to
      // rejoin a fresh instance. Returned in ms so the bot can compare it to
      // when its current page loaded.
      forceRejoinAt: _msOfOrNull(hubData.force_rejoin_at || hubData.forceRejoinAt),
      // The hub's window end as it stands now. A page is loaded with the end
      // of the day it joined, and later classes moved into the hub push the
      // real end out; the page leaves on this one, not on the one it was
      // born with. See the 2026-12-25 note in bot_controller.html.
      windowEnd: _toDate(hubData.window_end || hubData.windowEnd)?.toISOString() || null,
    });
  } catch (err) {
    console.error('[ZoomHubBot] assignments failed:', err);
    res.status(500).json({ success: false, error: err.message || 'Unable to load assignments' });
  }
});


/**
 * Record who arrived and who left since the bot's last report.
 *
 * This is the only view that sees teachers: they join through the Zoom desktop
 * app and abandon the browser page, so the 45-second browser heartbeat never
 * runs for them. The bot, watching the rooms from the inside, sees everybody.
 *
 * Each departure is written with why we think it happened, decided now while we
 * still know what we were doing at that moment — whether we were moving that
 * person, and whether the room emptied all at once. Working it out later from
 * timestamps alone would mean guessing, and guessing here means telling a
 * teacher their connection failed when it was our hub handover.
 *
 * Best effort by design: a class's presence history is worth less than the
 * class, so a failure here must never break the bot's state report.
 */
const _recordPresenceTransitions = async ({
  db, hubDocId, hubData, incomingParticipants, incomingStats, routedUids, platformEvent,
}) => {
  try {
    // A bot that has lost sight of the breakout rooms reports them empty. Read
    // literally that is every person in every class leaving in the same second,
    // so such a report is refused rather than believed. A deliberate close-out
    // is exempt: there we know the rooms really are ending.
    if (!platformEvent && reportIsBlind({
      stats: incomingStats,
      expectedRooms: Array.isArray(hubData.rooms) ? hubData.rooms.length : 0,
    })) {
      console.warn(`[ZoomHubBot] ${hubDocId} reported no live rooms; not reading that as departures.`);
      return 0;
    }

    const { arrivals, departures } = diffLiveParticipants(
      hubData.live_participants_by_shift || hubData.liveParticipantsByShift,
      incomingParticipants,
    );
    if (arrivals.length === 0 && departures.length === 0) return 0;

    const classified = classifyDepartures(departures, { routedUids, platformEvent });
    const at = admin.firestore.FieldValue.serverTimestamp();
    const lane = hubData.lane ?? hubData.laneIndex ?? null;
    let batch = db.batch();
    let pending = 0;

    const add = (event) => {
      const ref = db.collection('class_presence_events')
        .doc(event.shiftId)
        .collection('events')
        .doc();
      batch.set(ref, {
        shift_id: event.shiftId,
        hub_doc_id: hubDocId,
        lane,
        uid: event.uid,
        name: event.name || null,
        role: event.role || null,
        type: event.type,
        cause: event.cause || null,
        cause_detail: event.detail || null,
        peers_gone_together: event.peersGoneTogether ?? null,
        at,
        source: 'zoom_hub_bot',
      });
      pending += 1;
    };

    for (const arrival of arrivals) add({ ...arrival, type: 'arrived' });
    for (const departure of classified) add({ ...departure, type: 'departed' });
    if (pending > 0) await batch.commit();
    return pending;
  } catch (err) {
    console.warn(`[ZoomHubBot] could not record presence transitions for ${hubDocId}: ${err.message || err}`);
    return 0;
  }
};

/**
 * What Zoom said when it refused the bot's join, or null for any other report.
 *
 * The page sends the refusal as an object, and `error` arrives as the useless
 * string "[object Object]"; the readable part is in `error_detail`. Only the
 * code and the message are taken from it. Other SDK errors can carry the
 * session's tokens, so nothing else in that field is ever stored.
 */
const _joinRefusalFrom = (body = {}) => {
  if (String(body?.status || '').trim() !== 'error') return null;
  let detail = body.error_detail ?? body.errorDetail;
  if (typeof detail === 'string') {
    try {
      detail = JSON.parse(detail);
    } catch (_) {
      return null;
    }
  }
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return null;
  if (String(detail.method || '').trim() !== 'join') return null;
  const rawCode = detail.errorCode;
  const code = rawCode === null || rawCode === undefined || rawCode === ''
    ? null
    : _safeNumberOrNull(rawCode);
  return { code, message: _safeText(detail.errorMessage, 160) };
};

const zoomHubBotState = onRequest({
  cors: true,
  secrets: ZOOM_HUB_BOT_SECRETS,
}, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.status(204).send('');
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).json({ success: false, error: 'Method not allowed' });
    return;
  }
  if (!_requireBot(req, res)) return;

  try {
    const hubDocId = String(req.body?.hubDocId || '').trim();
    const status = String(req.body?.status || '').trim();
    if (!hubDocId || !status) {
      res.status(400).json({ success: false, error: 'Missing hubDocId or status' });
      return;
    }
    const allowedStatuses = new Set([
      'joined', 'roomsOpen', 'error', 'left', 'resetMeeting',
      // Not a hub state — a note that this hub's page was torn down and when
      // the bot may rejoin. See the 'recycling' branch below.
      'recycling',
    ]);
    if (!allowedStatuses.has(status)) {
      res.status(400).json({ success: false, error: 'Invalid bot status' });
      return;
    }
    const ref = admin.firestore().collection('hub_meetings').doc(hubDocId);
    const hubDoc = await ref.get();
    // A merge write creates the document when it is missing, so a hub deleted
    // while its bot was still in session came straight back as a half-formed
    // doc — no lane, no window, no meeting number, yet status 'roomsOpen'.
    // The bot drops the session on its next poll anyway (the hub is no longer
    // in its directives), so there is nothing to save here.
    if (!hubDoc.exists) {
      res.status(404).json({ success: false, error: 'Hub not found' });
      return;
    }
    const hubData = hubDoc.data() || {};

    // A recycled page is the one outage whose end is actually known: the bot
    // holds the rejoin for a fixed spell so the old host session can clear, so
    // it can say when it will be back rather than leaving a class guessing.
    // This deliberately leaves `status` and the heartbeat alone — the hub is
    // not in a new state, it is between pages, and the watchdog's staleness
    // checks must keep seeing the real last heartbeat.
    if (status === 'recycling') {
      const rejoinExpectedAt = _toDate(
        req.body?.rejoinExpectedAt || req.body?.rejoin_expected_at,
      );
      await ref.set({
        bot_recycled_at: admin.firestore.FieldValue.serverTimestamp(),
        bot_recycle_reason: _safeText(req.body?.reason, 200) || null,
        bot_rejoin_expected_at: rejoinExpectedAt
          ? admin.firestore.Timestamp.fromDate(rejoinExpectedAt)
          : null,
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
      }, { merge: true });
      res.status(200).json({ success: true, recycling: true });
      return;
    }

    const boIdByRoomName = req.body?.boIdByRoomName || {};
    const hasRoomIds = boIdByRoomName &&
      typeof boIdByRoomName === 'object' &&
      Object.keys(boIdByRoomName).length > 0;
    const liveParticipantsProvided = Object.prototype.hasOwnProperty.call(
      req.body || {},
      'liveParticipantsByShift',
    ) || Object.prototype.hasOwnProperty.call(
      req.body || {},
      'live_participants_by_shift',
    );
    const liveParticipantsByShift = liveParticipantsProvided
      ? _sanitizeLiveParticipantsByShift(
        req.body?.liveParticipantsByShift || req.body?.live_participants_by_shift,
      )
      : null;
    // Report-on-change: bots post every few seconds, but the payload rarely
    // changes mid-class. Skip the Firestore write when nothing meaningful
    // (status, room ids, live participants) changed AND the last heartbeat is
    // fresh (<60s) — the health watcher only checks staleness at 2-minute
    // granularity, so a 60s keepalive loses nothing. Every actual change
    // still lands immediately, and lifecycle statuses ('left',
    // 'resetMeeting', 'error') always take the full path because side
    // effects (ending the meeting, alerting) hang off them.
    const _msOf = (raw) => {
      const date = _toDate(raw);
      return date ? date.getTime() : 0;
    };
    if (hubDoc.exists && status === 'roomsOpen') {
      const lastBeatMs = Math.max(_msOf(hubData.heartbeat_at), _msOf(hubData.heartbeatAt));
      const sameStatus = status === String(hubData.bot_status || hubData.status || '').trim();
      const sameRooms = !hasRoomIds ||
        _stableStringify(boIdByRoomName) ===
          _stableStringify(hubData.boIdByRoomName || hubData.bo_id_by_room_name || {});
      const sameParticipants = !liveParticipantsProvided ||
        _stableStringify(liveParticipantsByShift || {}) ===
          _stableStringify(hubData.liveParticipantsByShift || hubData.live_participants_by_shift || {});
      if (sameStatus && sameRooms && sameParticipants && Date.now() - lastBeatMs < 60000) {
        res.status(200).json({ success: true, deduped: true });
        return;
      }
    }

    // Before the new report overwrites the last one, work out who moved. The
    // previous report is the only thing to compare against, and it is about to
    // be gone.
    if (liveParticipantsProvided || status === 'left') {
      await _recordPresenceTransitions({
        db: admin.firestore(),
        hubDocId,
        hubData,
        // 'left' means the bot is done with this hub and clears the room list.
        // Everyone in it goes at once, and that is us closing the class, not
        // several connections failing in the same second.
        incomingParticipants: status === 'left' ? {} : liveParticipantsByShift,
        incomingStats: req.body?.stats || {},
        routedUids: Array.isArray(req.body?.routedUids) ? req.body.routedUids : [],
        platformEvent: status === 'left' ? 'hub_window_closed' : null,
      });
    }

    const nextData = {
      status,
      bot_status: status,
      stats: req.body?.stats || {},
      bot_error: req.body?.error || null,
      heartbeatAt: admin.firestore.FieldValue.serverTimestamp(),
      heartbeat_at: admin.firestore.FieldValue.serverTimestamp(),
      updated_at: admin.firestore.FieldValue.serverTimestamp(),
    };
    if (status === 'joined' || status === 'roomsOpen') {
      // The bot is back, so any promise about when it would return is spent.
      // Leaving it would have a class counting down to a moment already past.
      nextData.bot_rejoin_expected_at = null;
      nextData.bot_recycle_reason = null;
      // It got in, so whatever was refusing it has stopped.
      if (hubData.bot_join_refused_since || hubData.bot_join_refused_at || hubData.bot_join_refusal) {
        nextData.bot_join_refused_since = null;
        nextData.bot_join_refused_at = null;
        nextData.bot_join_refusal = null;
      }
    }
    // Zoom turned the bot away at the door. Until 2026-12-25 this was stored as
    // "[object Object]" and nothing acted on it: a lane was refused 24 times in
    // 12 minutes ("Already has other meetings in progress") and the only alert
    // written was about a different hub. The watchdog reads these fields to see
    // that a lane is locked out, and for how long.
    const joinRefusal = _joinRefusalFrom(req.body);
    if (joinRefusal) {
      nextData.bot_error = _safeText(
        `Zoom refused the join: ${joinRefusal.code ?? ''} ${joinRefusal.message}`,
        200,
      );
      nextData.bot_join_refusal = joinRefusal;
      nextData.bot_join_refused_at = admin.firestore.FieldValue.serverTimestamp();
      // The bot retries every 10 to 30 seconds, so a refusal that follows a gap
      // longer than that is a new run, not the old one still going. Counting
      // from the old start would make a first refusal look minutes long.
      const previousRefusalMs = _msOf(hubData.bot_join_refused_at);
      const sameRun = Boolean(hubData.bot_join_refused_since) &&
        previousRefusalMs > 0 &&
        Date.now() - previousRefusalMs <= ZOOM_HUB_STALE_MS;
      if (!sameRun) {
        nextData.bot_join_refused_since = admin.firestore.FieldValue.serverTimestamp();
      }
    }
    if (status === 'left') {
      // The bot is gone and the meeting is ended below, so nobody is inside.
      // `stats` is merged into the stored map, so without this the head count
      // from the bot's last routing report outlived it, and the lane went on
      // being directed at a hub with no host for two more minutes.
      nextData.stats = { ...(req.body?.stats || {}), inRoomOccupants: 0 };
    }
    if (hasRoomIds) {
      nextData.boIdByRoomName = boIdByRoomName;
      nextData.bo_id_by_room_name = boIdByRoomName;
    }
    if (liveParticipantsProvided || status === 'left') {
      nextData.liveParticipantsByShift = status === 'left' ? {} : liveParticipantsByShift;
      nextData.live_participants_by_shift = status === 'left' ? {} : liveParticipantsByShift;
      nextData.liveParticipantsUpdatedAt = admin.firestore.FieldValue.serverTimestamp();
      nextData.live_participants_updated_at = admin.firestore.FieldValue.serverTimestamp();
    }
    // A merge write deep-merges nested maps, so a class that disappears from
    // the report is never removed from the stored one — the map only ever
    // grows. Left alone it means every later report finds those classes in the
    // previous list and missing from the new one, and records everybody in
    // them departing again, every few seconds, for as long as the hub lives.
    // One hub had eleven finished classes still listed and had written 2,177
    // departures for a single teacher.
    //
    // Clearing the field first makes the next write a replacement. It costs an
    // extra write only when the set of classes actually changes — once as a
    // class ends, not on every heartbeat.
    if (liveParticipantsProvided || status === 'left') {
      const previousShiftIds = Object.keys(
        hubData.live_participants_by_shift || hubData.liveParticipantsByShift || {},
      );
      const nextShiftIds = new Set(Object.keys(nextData.live_participants_by_shift || {}));
      if (previousShiftIds.some((shiftId) => !nextShiftIds.has(shiftId))) {
        await ref.set({
          live_participants_by_shift: admin.firestore.FieldValue.delete(),
          liveParticipantsByShift: admin.firestore.FieldValue.delete(),
        }, { merge: true });
      }
    }

    await ref.set({
      ...nextData,
    }, { merge: true });
    const meetingNumber = String(
      hubData.meetingNumber ||
      hubData.zoom_meeting_id ||
      hubData.meeting_number ||
      '',
    ).trim();
    // 'left' = bot is done with this hub (window over): end the meeting.
    // 'resetMeeting' = bot detected a corrupted/unrecoverable meeting instance
    // (breakout state unreadable and un-resettable in place). End the meeting so
    // the bot can rejoin a clean instance. Refuse to end if anyone is inside a
    // room, so a live class is never interrupted.
    const shouldEnd = (status === 'left') ||
      (status === 'resetMeeting' && _hubInRoomOccupants(hubData) === 0);
    if (shouldEnd && meetingNumber && typeof zoomClient.endMeeting === 'function') {
      try {
        await zoomClient.endMeeting(meetingNumber);
        await ref.set({
          ...(status === 'resetMeeting'
            ? { reset_at: admin.firestore.FieldValue.serverTimestamp() }
            : { ended_at: admin.firestore.FieldValue.serverTimestamp() }),
          bot_end_error: null,
        }, { merge: true });
        if (status === 'resetMeeting') {
          console.warn(`[ZoomHubBot] Reset corrupted hub ${hubDocId} (ended meeting ${meetingNumber}); bot will rejoin fresh.`);
        }
      } catch (err) {
        await ref.set({
          bot_end_error: err.message || String(err),
        }, { merge: true });
        console.warn('[ZoomHubBot] Failed to end hub meeting:', meetingNumber, err.message || err);
      }
    }
    res.status(200).json({ success: true });
  } catch (err) {
    console.error('[ZoomHubBot] state update failed:', err);
    res.status(500).json({ success: false, error: err.message || 'Unable to save bot state' });
  }
});

module.exports = {
  zoomHubBotDirectives,
  zoomHubBotAssignments,
  zoomHubBotState,
  onZoomHubMemberWritten,
  __test__: {
    _rebuildBotAssignmentsCache,
    _botAuthorized,
    _hubIsActive,
    _roomList,
    _sanitizeLiveParticipantsByShift,
    _selectPrimaryActiveHub,
    _hubInRoomOccupants,
    _hubLiveShiftIds,
    _shiftsStillOwedTime,
    _botMemberFromDoc,
    _stableStringify,
    _joinRefusalFrom,
  },
};
