/**
 * The bot's state endpoint. Two things here are easy to get wrong and expensive
 * when wrong: writing to a hub that no longer exists (a merge write creates it),
 * and the recycle estimate a waiting class is shown.
 */
process.env.ZOOM_HUB_BOT_KEY = 'test-bot-key';

jest.mock('firebase-functions/v2/https', () => {
  const unwrap = (...args) => (typeof args[0] === 'function' ? args[0] : args[1]);
  return { onCall: (...a) => unwrap(...a), onRequest: (...a) => unwrap(...a) };
});
jest.mock('firebase-functions/v2/firestore', () => {
  const unwrap = (...args) => (typeof args[0] === 'function' ? args[0] : args[1]);
  return { onDocumentWritten: (...a) => unwrap(...a) };
});

const stores = { hub_meetings: new Map() };

const makeTimestamp = (date) => ({ _date: date, toDate: () => date, valueOf: () => date.getTime() });
const serverTimestamp = () => makeTimestamp(new Date());

const clone = (value) => {
  if (Array.isArray(value)) return value.map(clone);
  if (value && typeof value === 'object') {
    if (value.toDate) return value;
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clone(v)]));
  }
  return value;
};

/** Firestore's own sentinel for removing a field. */
const DELETE_SENTINEL = { __delete__: true };

/**
 * What Firestore actually does, which is not what a shallow copy does.
 *
 * A merge write DEEP-merges nested maps: writing {a: {x: 1}} over {a: {y: 2}}
 * leaves {a: {x: 1, y: 2}}, not {a: {x: 1}}. A double that replaced the whole
 * map instead hid a bug where a finished class never left the stored
 * participant list and was re-reported as departing every few seconds.
 */
const applyData = (existing, data, merge = false) => {
  const next = merge ? { ...(existing || {}) } : {};
  for (const [key, value] of Object.entries(data || {})) {
    if (value === DELETE_SENTINEL) {
      delete next[key];
      continue;
    }
    const isPlainMap = (candidate) => candidate && typeof candidate === 'object'
      && !Array.isArray(candidate) && !candidate.toDate;
    if (merge && isPlainMap(value) && isPlainMap(next[key])) {
      next[key] = applyData(next[key], value, true);
      continue;
    }
    next[key] = clone(value);
  }
  return next;
};

let autoId = 0;

const makeDocRef = (collectionName, id) => ({
  id,
  path: `${collectionName}/${id}`,
  get: async () => {
    const data = stores[collectionName]?.get(id);
    return { id, exists: data !== undefined, data: () => clone(data) };
  },
  set: async (data, options) => {
    if (!stores[collectionName]) stores[collectionName] = new Map();
    stores[collectionName].set(
      id,
      applyData(stores[collectionName].get(id), data, options?.merge === true),
    );
  },
  collection: (sub) => makeCollectionRef(`${collectionName}/${id}/${sub}`),
});

const makeCollectionRef = (name) => ({
  doc: (id) => makeDocRef(name, id ?? `auto_${(autoId += 1)}`),
  get: async () => ({
    docs: [...(stores[name] || new Map()).entries()]
      .map(([id, data]) => ({ id, data: () => clone(data) })),
  }),
});

const mockFirestore = jest.fn(() => ({
  collection: (name) => makeCollectionRef(name),
  batch: () => {
    const writes = [];
    return {
      set: (ref, data, options) => writes.push({ ref, data, options }),
      commit: async () => {
        for (const write of writes) await write.ref.set(write.data, write.options);
      },
    };
  },
}));
mockFirestore.FieldValue = { serverTimestamp, delete: () => DELETE_SENTINEL };
mockFirestore.Timestamp = { fromDate: makeTimestamp };

jest.mock('firebase-admin', () => ({ firestore: mockFirestore }));
jest.mock('../services/zoom/client', () => ({
  endMeeting: jest.fn(async () => ({})),
  getUserZak: jest.fn(async () => 'zak'),
}));
jest.mock('../services/zoom/config', () => ({ getZoomConfig: () => ({ sdkKey: 'k' }) }));
jest.mock('../services/zoom/signature', () => ({ generateMeetingSdkSignature: () => 'sig' }));

const { zoomHubBotState } = require('../handlers/zoom_hub_bot');

const makeRequest = (body) => ({
  method: 'POST',
  body,
  get: (header) => (header.toLowerCase() === 'x-bot-key' ? 'test-bot-key' : undefined),
  headers: { 'x-bot-key': 'test-bot-key' },
});

const makeResponse = () => {
  const res = {
    statusCode: null,
    body: null,
    set: jest.fn(() => res),
    status: jest.fn((code) => { res.statusCode = code; return res; }),
    json: jest.fn((body) => { res.body = body; return res; }),
    send: jest.fn((body) => { res.body = body; return res; }),
  };
  return res;
};

/** Every presence event written across all shift subcollections. */
const presenceEvents = () => Object.entries(stores)
  .filter(([name]) => name.startsWith('class_presence_events/'))
  .flatMap(([, docs]) => [...docs.values()]);

beforeEach(() => {
  for (const name of Object.keys(stores)) delete stores[name];
  stores.hub_meetings = new Map();
  autoId = 0;
});

describe('a hub that no longer exists', () => {
  test('is not recreated by a state report', async () => {
    // The hub was deleted while its bot was still in session — the bot's next
    // report used to merge a half-formed doc back into existence, with a status
    // of roomsOpen but no lane, window or meeting number.
    const res = makeResponse();
    await zoomHubBotState(makeRequest({
      hubDocId: 'deleted_hub',
      status: 'roomsOpen',
      stats: { inRoomOccupants: 0 },
    }), res);

    expect(res.statusCode).toBe(404);
    expect(stores.hub_meetings.has('deleted_hub')).toBe(false);
  });

  test('is not recreated by a recycle report either', async () => {
    const res = makeResponse();
    await zoomHubBotState(makeRequest({
      hubDocId: 'deleted_hub',
      status: 'recycling',
      rejoinExpectedAt: new Date().toISOString(),
    }), res);

    expect(res.statusCode).toBe(404);
    expect(stores.hub_meetings.has('deleted_hub')).toBe(false);
  });
});

describe('rebuilding the member cache', () => {
  const { __test__ } = require('../handlers/zoom_hub_bot');

  test('does not bring a deleted hub back to life', async () => {
    // Observed live: deleting a hub, then deleting its members, fired this
    // rebuild and recreated the hub as a shell — no lane, no window, no
    // meeting — after which the bot's next state report filled it in and the
    // hub was properly back. Two ways in; the state endpoint was only one.
    stores['hub_meetings/gone_hub/members'] = new Map([
      ['m1', { uid: 'u1', shiftId: 's1', role: 'teacher' }],
    ]);

    const members = await __test__._rebuildBotAssignmentsCache(
      mockFirestore().collection('hub_meetings').doc('gone_hub'),
    );

    expect(members).toHaveLength(1);
    expect(stores.hub_meetings.has('gone_hub')).toBe(false);
  });

  test('still caches for a hub that exists', async () => {
    stores.hub_meetings.set('live_hub', { lane: 2, status: 'roomsOpen' });
    stores['hub_meetings/live_hub/members'] = new Map([
      ['m1', { uid: 'u1', shiftId: 's1', role: 'teacher' }],
    ]);

    await __test__._rebuildBotAssignmentsCache(
      mockFirestore().collection('hub_meetings').doc('live_hub'),
    );

    expect(stores.hub_meetings.get('live_hub').bot_assignments_cache.members)
      .toHaveLength(1);
  });
});

describe('recycle estimate', () => {
  const liveHub = () => ({
    lane: 2,
    status: 'roomsOpen',
    bot_status: 'roomsOpen',
    meetingNumber: '123',
    heartbeat_at: makeTimestamp(new Date(Date.now() - 4 * 60 * 1000)),
  });

  test('records when the classroom will be back without disturbing hub state', async () => {
    const before = liveHub();
    stores.hub_meetings.set('hub_1', before);
    const expected = new Date(Date.now() + 175 * 1000);
    const res = makeResponse();

    await zoomHubBotState(makeRequest({
      hubDocId: 'hub_1',
      status: 'recycling',
      reason: 'silent 209s, probe unanswered',
      rejoinExpectedAt: expected.toISOString(),
    }), res);

    const hub = stores.hub_meetings.get('hub_1');
    expect(res.statusCode).toBe(200);
    expect(hub.bot_rejoin_expected_at.toDate().getTime()).toBe(expected.getTime());
    expect(hub.bot_recycle_reason).toBe('silent 209s, probe unanswered');
    expect(hub.bot_recycled_at).toBeTruthy();
    // The hub is between pages, not in a new state: the watchdog still has to
    // see the real last heartbeat, and routing still has to see roomsOpen.
    expect(hub.status).toBe('roomsOpen');
    expect(hub.bot_status).toBe('roomsOpen');
    expect(hub.heartbeat_at).toEqual(before.heartbeat_at);
  });

  test('is cleared once the bot is back, so nobody counts down to a past moment', async () => {
    stores.hub_meetings.set('hub_1', {
      ...liveHub(),
      bot_rejoin_expected_at: makeTimestamp(new Date(Date.now() - 60 * 1000)),
      bot_recycle_reason: 'silent 209s, probe unanswered',
    });
    const res = makeResponse();

    await zoomHubBotState(makeRequest({
      hubDocId: 'hub_1',
      status: 'roomsOpen',
      stats: { inRoomOccupants: 0 },
      boIdByRoomName: { 'Room 1': '{NEW-BO-ID}' },
    }), res);

    const hub = stores.hub_meetings.get('hub_1');
    expect(res.statusCode).toBe(200);
    expect(hub.bot_rejoin_expected_at).toBeNull();
    expect(hub.bot_recycle_reason).toBeNull();
  });

  test('a missing estimate is stored as nothing rather than an invalid date', async () => {
    stores.hub_meetings.set('hub_1', liveHub());
    const res = makeResponse();

    await zoomHubBotState(makeRequest({ hubDocId: 'hub_1', status: 'recycling' }), res);

    expect(res.statusCode).toBe(200);
    expect(stores.hub_meetings.get('hub_1').bot_rejoin_expected_at).toBeNull();
  });
});

describe('drop-out recording', () => {
  const inRoom = (uid, role, name) => ({ routingUid: uid, role, name });

  const hubWith = (participants) => ({
    lane: 2,
    status: 'roomsOpen',
    bot_status: 'roomsOpen',
    meetingNumber: '123',
    heartbeat_at: makeTimestamp(new Date(Date.now() - 4 * 60 * 1000)),
    live_participants_by_shift: participants,
  });

  const report = (participants, extra = {}) => makeRequest({
    hubDocId: 'hub_1',
    status: 'roomsOpen',
    stats: { inRoomOccupants: 1 },
    boIdByRoomName: { 'Room 1': `{BO-${Math.random()}}` },
    liveParticipantsByShift: participants,
    ...extra,
  });

  test('a teacher vanishing from their room is recorded as their own drop', () => {
    // This is the case the whole feature exists for, and the only signal that
    // sees it: teachers join through the Zoom desktop app, so no browser
    // heartbeat ever runs for them.
    stores.hub_meetings.set('hub_1', hubWith({
      shift_a: [inRoom('teacher_1', 'teacher', 'habibu barry'), inRoom('student_1', 'student', 'Amadou')],
    }));

    return zoomHubBotState(
      report({ shift_a: [inRoom('student_1', 'student', 'Amadou')] }),
      makeResponse(),
    ).then(() => {
      const events = presenceEvents();
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        shift_id: 'shift_a',
        uid: 'teacher_1',
        name: 'habibu barry',
        role: 'teacher',
        type: 'departed',
        cause: 'individual',
      });
    });
  });

  test('a whole room going at once is not blamed on anybody', async () => {
    stores.hub_meetings.set('hub_1', hubWith({
      shift_a: [inRoom('teacher_1', 'teacher'), inRoom('student_1', 'student')],
    }));

    await zoomHubBotState(report({ shift_a: [] }), makeResponse());

    const events = presenceEvents();
    expect(events).toHaveLength(2);
    expect(events.every((e) => e.cause === 'simultaneous')).toBe(true);
  });

  test('somebody the bot was moving is our doing, not a drop-out', async () => {
    stores.hub_meetings.set('hub_1', hubWith({
      shift_a: [inRoom('teacher_1', 'teacher'), inRoom('student_1', 'student')],
    }));

    await zoomHubBotState(
      report({ shift_a: [inRoom('student_1', 'student')] }, { routedUids: ['teacher_1'] }),
      makeResponse(),
    );

    expect(presenceEvents()[0]).toMatchObject({
      uid: 'teacher_1', cause: 'platform', cause_detail: 'bot_moved_them',
    });
  });

  test('the hub closing is recorded as ours, not as everyone quitting', async () => {
    stores.hub_meetings.set('hub_1', hubWith({
      shift_a: [inRoom('teacher_1', 'teacher'), inRoom('student_1', 'student')],
    }));

    await zoomHubBotState(makeRequest({ hubDocId: 'hub_1', status: 'left' }), makeResponse());

    const events = presenceEvents();
    expect(events).toHaveLength(2);
    expect(events.every((e) => e.cause === 'platform')).toBe(true);
    expect(events[0].cause_detail).toBe('hub_window_closed');
  });

  test('somebody coming back is recorded too, so the absence can be measured', async () => {
    stores.hub_meetings.set('hub_1', hubWith({ shift_a: [inRoom('student_1', 'student')] }));

    await zoomHubBotState(
      report({ shift_a: [inRoom('student_1', 'student'), inRoom('teacher_1', 'teacher')] }),
      makeResponse(),
    );

    expect(presenceEvents()[0]).toMatchObject({ uid: 'teacher_1', type: 'arrived' });
  });

  test('a report that changes nothing writes no events', async () => {
    const people = { shift_a: [inRoom('teacher_1', 'teacher')] };
    stores.hub_meetings.set('hub_1', hubWith(people));

    await zoomHubBotState(report(people), makeResponse());

    expect(presenceEvents()).toEqual([]);
  });

  test('an emptied room records the drop-out that used to vanish', async () => {
    // The live failure: the bot lists a class only while somebody is in its
    // room, so a teacher leaving removed the class from the report and nothing
    // at all was recorded. Reproduced end to end against the real endpoint.
    stores.hub_meetings.set('hub_1', hubWith({
      shift_a: [inRoom('teacher_1', 'teacher', 'habibu barry')],
      shift_b: [inRoom('teacher_2', 'teacher')],
    }));

    await zoomHubBotState(report({ shift_b: [inRoom('teacher_2', 'teacher')] }), makeResponse());

    const events = presenceEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      shift_id: 'shift_a', uid: 'teacher_1', type: 'departed', cause: 'individual',
    });
  });

  test('a bot that cannot see its rooms is not read as everyone leaving', async () => {
    // The danger the old guard was really for: believed literally, a blind
    // report is every person in every class dropping out in the same second.
    stores.hub_meetings.set('hub_1', {
      ...hubWith({
        shift_a: [inRoom('teacher_1', 'teacher')],
        shift_b: [inRoom('teacher_2', 'teacher')],
      }),
      rooms: [{ name: 'Room 1' }, { name: 'Room 2' }],
    });

    await zoomHubBotState(makeRequest({
      hubDocId: 'hub_1',
      status: 'roomsOpen',
      stats: { inRoomOccupants: 0, liveRoomCount: 0 },
      boIdByRoomName: { 'Room 1': '{X}' },
      liveParticipantsByShift: {},
    }), makeResponse());

    expect(presenceEvents()).toEqual([]);
  });

  test('a failure to record never breaks the bot\'s state report', async () => {
    stores.hub_meetings.set('hub_1', hubWith({ shift_a: [inRoom('teacher_1', 'teacher')] }));
    const firestore = require('firebase-admin').firestore;
    const realBatch = firestore().batch;
    firestore().batch = () => { throw new Error('firestore is unhappy'); };

    const res = makeResponse();
    await zoomHubBotState(report({ shift_a: [] }), res);

    expect(res.statusCode).toBe(200);
    expect(stores.hub_meetings.get('hub_1').status).toBe('roomsOpen');
    firestore().batch = realBatch;
  });
});

describe('a class that has finished', () => {
  const person = (uid, name) => ({
    identity: uid, routingUid: '', zoomUserId: 1, name, role: 'teacher',
    source: 'zoom_hub_bot',
  });

  const report = (participants) => makeRequest({
    hubDocId: 'busy_hub',
    status: 'roomsOpen',
    stats: { liveRoomCount: 2 },
    liveParticipantsByShift: participants,
  });

  beforeEach(() => {
    stores.hub_meetings.set('busy_hub', {
      lane: 1,
      rooms: [{ shiftId: 'morning' }, { shiftId: 'afternoon' }],
      bot_status: 'roomsOpen',
      live_participants_by_shift: {
        morning: [person('teacher_1', 'Habibu')],
        afternoon: [person('teacher_2', 'Asma')],
      },
      heartbeat_at: makeTimestamp(new Date(Date.now() - 5 * 60 * 1000)),
    });
  });

  test('leaves the stored list when its room closes', async () => {
    await zoomHubBotState(report({ afternoon: [person('teacher_2', 'Asma')] }), makeResponse());
    const stored = stores.hub_meetings.get('busy_hub').live_participants_by_shift;
    expect(Object.keys(stored)).toEqual(['afternoon']);
  });

  test('is not reported as departing over and over for the rest of the day', async () => {
    // The bug: a merge write deep-merges nested maps, so the finished class
    // stayed in the stored list and every later report found it missing from
    // the incoming one and recorded the teacher departing again — 2,177 times
    // for one teacher, three seconds apart, hours after the class ended.
    const stillThere = { afternoon: [person('teacher_2', 'Asma')] };

    for (let i = 0; i < 6; i += 1) {
      stores.hub_meetings.get('busy_hub').heartbeat_at =
        makeTimestamp(new Date(Date.now() - 5 * 60 * 1000));
      await zoomHubBotState(report(stillThere), makeResponse());
      // The finished class must be gone from the stored list every time, not
      // just the first: while it lingers, the next report re-reports it.
      expect(Object.keys(
        stores.hub_meetings.get('busy_hub').live_participants_by_shift,
      )).toEqual(['afternoon']);
    }

    expect(presenceEvents().filter((e) => e.type === 'departed')).toHaveLength(1);
  });
});

// 2026-12-25, lane 3. Three things in this endpoint let one closed meeting
// lock a lane out of its next one for 14 minutes; each is pinned here.
describe('a hub window that moved after the page loaded', () => {
  const { zoomHubBotAssignments } = require('../handlers/zoom_hub_bot');

  const getRequest = (query) => ({
    method: 'GET',
    query,
    get: (header) => (header.toLowerCase() === 'x-bot-key' ? 'test-bot-key' : undefined),
    headers: { 'x-bot-key': 'test-bot-key' },
  });

  test('assignments carry the window end as it stands now', async () => {
    // The page is loaded with the end the hub had that minute. A class moved in
    // later pushed the real end out by an hour and the page never heard: it
    // left at the old end and took a running class with it.
    const liveEnd = new Date(Date.now() + 60 * 60 * 1000);
    stores.hub_meetings.set('extended_hub', {
      lane: 3,
      status: 'roomsOpen',
      window_end: makeTimestamp(liveEnd),
      rooms: [{ shiftId: 'class_1', name: 'Room 1' }],
      bot_assignments_cache: { members: [] },
    });

    const res = makeResponse();
    await zoomHubBotAssignments(getRequest({ hubDocId: 'extended_hub' }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.windowEnd).toBe(liveEnd.toISOString());
  });

  test('a hub with no window answers null rather than an invalid date', async () => {
    stores.hub_meetings.set('windowless_hub', {
      lane: 3,
      status: 'roomsOpen',
      bot_assignments_cache: { members: [] },
    });

    const res = makeResponse();
    await zoomHubBotAssignments(getRequest({ hubDocId: 'windowless_hub' }), res);

    expect(res.body.windowEnd).toBeNull();
  });
});

describe('Zoom refusing the bot at the door', () => {
  const refusal = (over = {}) => ({
    hubDocId: 'next_hub',
    status: 'error',
    // What the page really sends: the object stringified to nothing useful,
    // with the readable part beside it.
    error: '[object Object]',
    error_detail: JSON.stringify({
      method: 'join',
      errorCode: 3000,
      errorMessage: 'Already has other meetings in progress.',
    }),
    ...over,
  });

  beforeEach(() => {
    stores.hub_meetings.set('next_hub', { lane: 3, status: 'scheduled', meetingNumber: '456' });
  });

  test('is stored as what Zoom said, with when it began', async () => {
    await zoomHubBotState(makeRequest(refusal()), makeResponse());

    const hub = stores.hub_meetings.get('next_hub');
    expect(hub.bot_error).toBe('Zoom refused the join: 3000 Already has other meetings in progress.');
    expect(hub.bot_join_refusal).toEqual({
      code: 3000,
      message: 'Already has other meetings in progress.',
    });
    expect(hub.bot_join_refused_since).toBeTruthy();
    expect(hub.bot_join_refused_at).toBeTruthy();
  });

  test('keeps its start while the refusals keep coming', async () => {
    const began = makeTimestamp(new Date(Date.now() - 100 * 1000));
    Object.assign(stores.hub_meetings.get('next_hub'), {
      status: 'error',
      bot_join_refused_since: began,
      bot_join_refused_at: makeTimestamp(new Date(Date.now() - 30 * 1000)),
    });

    await zoomHubBotState(makeRequest(refusal()), makeResponse());

    expect(stores.hub_meetings.get('next_hub').bot_join_refused_since).toBe(began);
  });

  test('starts counting again after a gap, so a first refusal never looks minutes long', async () => {
    const lastTime = makeTimestamp(new Date(Date.now() - 3 * 60 * 60 * 1000));
    Object.assign(stores.hub_meetings.get('next_hub'), {
      status: 'error',
      bot_join_refused_since: lastTime,
      bot_join_refused_at: makeTimestamp(new Date(Date.now() - 3 * 60 * 60 * 1000 + 20 * 1000)),
    });

    await zoomHubBotState(makeRequest(refusal()), makeResponse());

    const since = stores.hub_meetings.get('next_hub').bot_join_refused_since;
    expect(since).not.toBe(lastTime);
    expect(Date.now() - since.toDate().getTime()).toBeLessThan(5000);
  });

  test('is cleared the moment the bot gets in', async () => {
    await zoomHubBotState(makeRequest(refusal()), makeResponse());
    await zoomHubBotState(makeRequest({ hubDocId: 'next_hub', status: 'joined' }), makeResponse());

    const hub = stores.hub_meetings.get('next_hub');
    expect(hub.bot_join_refused_since).toBeNull();
    expect(hub.bot_join_refused_at).toBeNull();
    expect(hub.bot_join_refusal).toBeNull();
    expect(hub.bot_error).toBeNull();
  });

  test('never stores anything but the code and the message', async () => {
    // The SDK's own error objects carry the session's tokens.
    await zoomHubBotState(makeRequest(refusal({
      error_detail: JSON.stringify({
        method: 'join',
        errorCode: 3000,
        errorMessage: 'Already has other meetings in progress.',
        zak: 'SECRET_ZAK_TOKEN',
        result: { zsk: 'SECRET_ZSK_TOKEN' },
      }),
    })), makeResponse());

    const stored = JSON.stringify(stores.hub_meetings.get('next_hub'));
    expect(stored).not.toContain('SECRET_ZAK_TOKEN');
    expect(stored).not.toContain('SECRET_ZSK_TOKEN');
  });

  test('any other error is not read as a refusal', async () => {
    await zoomHubBotState(makeRequest({
      hubDocId: 'next_hub',
      status: 'error',
      error: 'breakout_rooms_unreadable_occupancy_detected',
      error_detail: 'breakout_rooms_unreadable_occupancy_detected',
    }), makeResponse());

    const hub = stores.hub_meetings.get('next_hub');
    expect(hub.bot_join_refused_since).toBeUndefined();
    expect(hub.bot_error).toBe('breakout_rooms_unreadable_occupancy_detected');
  });
});

describe('a bot that has left its hub', () => {
  test('takes its last head count with it', async () => {
    // The stats map is merged, so the count from the bot's last routing report
    // outlived the bot. The lane went on being directed at a hub with no host
    // for two more minutes, because it still appeared to hold a class.
    stores.hub_meetings.set('closing_hub', {
      lane: 3,
      status: 'roomsOpen',
      bot_status: 'roomsOpen',
      meetingNumber: '789',
      heartbeat_at: makeTimestamp(new Date(Date.now() - 5 * 1000)),
      stats: { inRoomOccupants: 2, liveRoomCount: 19 },
    });

    await zoomHubBotState(makeRequest({
      hubDocId: 'closing_hub',
      status: 'left',
      stats: { lane: '3', roomsOpened: true, joined: true },
    }), makeResponse());

    const hub = stores.hub_meetings.get('closing_hub');
    expect(hub.status).toBe('left');
    expect(hub.stats.inRoomOccupants).toBe(0);
  });
});
