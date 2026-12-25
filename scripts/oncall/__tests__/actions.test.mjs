import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GuardrailError,
  LANE_RESTART_COOLDOWN_MS,
  MAX_ACTIONS_PER_HUB_PER_DAY,
  MAX_ACTIONS_PER_RUN,
  assertActionAllowed,
  hubFinishedWith,
  isHubUnhealthy,
  occupantsInHub,
  parseProposedAction,
  unhealthyHubIds,
} from '../actions.mjs';

const NOW = Date.UTC(2026, 8, 1, 12, 0, 0);
const ago = (min) => new Date(NOW - min * 60_000).toISOString();

/** A hub inside its window whose bot went quiet 30 minutes ago. */
const brokenHub = (over = {}) => ({
  lane: 1,
  status: 'roomsOpen',
  window_start: ago(120),
  window_end: new Date(NOW + 120 * 60_000).toISOString(),
  heartbeat_at: ago(30),
  stats: { inRoomOccupants: 0 },
  ...over,
});

/** The same hub, reporting normally. */
const healthyHub = (over = {}) => brokenHub({ heartbeat_at: ago(0.5), ...over });

test('only whitelisted actions survive parsing', () => {
  assert.deepEqual(parseProposedAction({ kind: 'report_only' }), { kind: 'report_only' });
  for (const bad of [
    null,
    'restart everything',
    { kind: 'deploy_functions' },
    { kind: 'delete_collection', path: 'users' },
    { kind: 'restart_bot_lane', lane: 9 },
    { kind: 'restart_bot_lane', lane: '1; rm -rf /' },
    { kind: 'force_rejoin_hub' },
    { kind: 'force_rejoin_hub', hubDocId: '   ' },
  ]) {
    assert.throws(() => parseProposedAction(bad), GuardrailError);
  }
});

test('health is decided here, not by the model', () => {
  // The exact 2026-09-01 misreading: a 35-second heartbeat is a working bot.
  assert.equal(isHubUnhealthy(healthyHub({ heartbeat_at: ago(35 / 60) }), NOW), false);
  assert.equal(isHubUnhealthy(brokenHub(), NOW), true);
  // Flagged dead by the backend watcher counts even if a beat slipped in.
  assert.equal(isHubUnhealthy(healthyHub({ bot_unavailable: true }), NOW), true);
  // Outside its window it is not ours to touch.
  assert.equal(isHubUnhealthy(brokenHub({ window_end: ago(10) }), NOW), false);
  // Never reported at all: the backend's assigned-not-joined path owns that.
  assert.equal(isHubUnhealthy(brokenHub({ heartbeat_at: null }), NOW), false);
});

test('nothing may be touched while every hub is reporting normally', () => {
  const ctx = { hubsById: { h1: healthyHub() }, now: NOW };
  for (const action of [
    { kind: 'force_rejoin_hub', hubDocId: 'h1' },
    { kind: 'restart_bot_lane', lane: 1 },
  ]) {
    assert.throws(() => assertActionAllowed(action, ctx), /nothing to fix/);
  }
  // Reporting is always allowed.
  assert.equal(assertActionAllowed({ kind: 'report_only' }, ctx), true);
});

test('a healthy hub is never rejoined even when another hub is broken', () => {
  // This is the loophole that let a rejoin through on 2026-09-01.
  assert.throws(
    () => assertActionAllowed({ kind: 'force_rejoin_hub', hubDocId: 'fine' }, {
      hubsById: { fine: healthyHub({ heartbeat_at: ago(35 / 60) }), broken: brokenHub({ lane: 2 }) },
      now: NOW,
    }),
    /is healthy — its bot reported 35s ago/,
  );
});

test('a rejoin is refused for a hub that does not exist or is out of window', () => {
  const hubsById = { broken: brokenHub() };
  assert.throws(
    () => assertActionAllowed({ kind: 'force_rejoin_hub', hubDocId: 'ghost' }, { hubsById, now: NOW }),
    /does not exist/,
  );
  assert.throws(
    () => assertActionAllowed({ kind: 'force_rejoin_hub', hubDocId: 'old' }, {
      hubsById: { ...hubsById, old: brokenHub({ window_end: ago(30) }) },
      now: NOW,
    }),
    /outside its class window/,
  );
});

test('a rejoin is allowed for a genuinely broken hub', () => {
  assert.equal(
    assertActionAllowed({ kind: 'force_rejoin_hub', hubDocId: 'broken' }, {
      hubsById: { broken: brokenHub() },
      now: NOW,
    }),
    true,
  );
});

test('unknown occupancy blocks a restart — no report is not "empty"', () => {
  const noReport = brokenHub({ stats: undefined });
  assert.equal(occupantsInHub(noReport), null);
  assert.throws(
    () => assertActionAllowed({ kind: 'restart_bot_lane', lane: 1 }, {
      hubsById: { h1: noReport },
      now: NOW,
    }),
    /not reporting occupancy; refusing to restart blind/,
  );
});

test('a lane restart is refused while anyone is inside a room', () => {
  assert.throws(
    () => assertActionAllowed({ kind: 'restart_bot_lane', lane: 1 }, {
      hubsById: { h1: brokenHub({ stats: { inRoomOccupants: 2 } }) },
      now: NOW,
    }),
    /still reports 2 person/,
  );
});

test('a lane restart is refused when the bot was heard from recently', () => {
  assert.throws(
    () => assertActionAllowed({ kind: 'restart_bot_lane', lane: 1 }, {
      hubsById: { h1: brokenHub({ bot_unavailable: true, heartbeat_at: ago(1) }) },
      now: NOW,
    }),
    /too soon to restart/,
  );
});

test('one healthy hub on a lane protects the whole lane from restart', () => {
  assert.throws(
    () => assertActionAllowed({ kind: 'restart_bot_lane', lane: 1 }, {
      hubsById: { dead: brokenHub(), alive: healthyHub({ lane: 1 }) },
      now: NOW,
    }),
    /too soon to restart/,
  );
});

test('a lane restart is allowed for an empty lane whose bot has been silent', () => {
  assert.equal(
    assertActionAllowed({ kind: 'restart_bot_lane', lane: 1 }, {
      hubsById: { h1: brokenHub() },
      now: NOW,
    }),
    true,
  );
});

test('lanes are matched by laneIndex too, so a hub cannot hide from the checks', () => {
  assert.throws(
    () => assertActionAllowed({ kind: 'restart_bot_lane', lane: 2 }, {
      hubsById: {
        broken: brokenHub({ lane: 2 }),
        occupied: brokenHub({ lane: undefined, laneIndex: 1, stats: { inRoomOccupants: 3 } }),
      },
      now: NOW,
    }),
    /still reports 3 person/,
  );
});

test('cooldowns stop the same fix being applied over and over', () => {
  assert.throws(
    () => assertActionAllowed({ kind: 'restart_bot_lane', lane: 1 }, {
      hubsById: { h1: brokenHub() },
      recentActions: [{ kind: 'restart_bot_lane', lane: 1, atMs: NOW - LANE_RESTART_COOLDOWN_MS + 60_000 }],
      now: NOW,
    }),
    /a second restart means something a human needs to look at/,
  );
  assert.throws(
    () => assertActionAllowed({ kind: 'force_rejoin_hub', hubDocId: 'broken' }, {
      hubsById: { broken: brokenHub() },
      recentActions: [{ kind: 'force_rejoin_hub', hubDocId: 'broken', atMs: NOW - 60_000 }],
      now: NOW,
    }),
    /Already asked broken to rejoin/,
  );
});

test('a hub that keeps needing help all day is handed to a human', () => {
  const recentActions = Array.from({ length: MAX_ACTIONS_PER_HUB_PER_DAY }, (_, i) => ({
    kind: 'force_rejoin_hub', hubDocId: 'broken', atMs: NOW - (i + 1) * 60 * 60_000,
  }));
  assert.throws(
    () => assertActionAllowed({ kind: 'force_rejoin_hub', hubDocId: 'broken' }, {
      hubsById: { broken: brokenHub() },
      recentActions,
      now: NOW,
    }),
    /times today; a human should look instead/,
  );
});

test('one run cannot take unlimited actions', () => {
  assert.throws(
    () => assertActionAllowed({ kind: 'force_rejoin_hub', hubDocId: 'broken' }, {
      hubsById: { broken: brokenHub() },
      now: NOW,
      actionsTakenThisRun: MAX_ACTIONS_PER_RUN,
    }),
    /the rest is for a human/,
  );
});

test('unhealthyHubIds reports exactly the broken hubs', () => {
  const ids = unhealthyHubIds({
    a: healthyHub(), b: brokenHub(), c: brokenHub({ window_end: ago(1) }),
  }, NOW);
  assert.deepEqual([...ids], ['b']);
});

// 2026-12-25, lane 3: the bot left one hub at 2:15 PM and was working the next.
// The hub it left was still inside its window, silent and flagged unavailable,
// so three runs in a row read it as a zombie bot, found that a rejoin had
// failed and a restart was blocked by "1 active occupant" (a head count from
// before the bot left), and pushed "Zoom hub needs a human" each time.
const closedHub = (over = {}) => brokenHub({
  lane: 3,
  status: 'left',
  bot_unavailable: true,
  heartbeat_at: ago(17),
  stats: { inRoomOccupants: 1 },
  ...over,
});
const nextHub = (over = {}) => healthyHub({ lane: 3, ...over });

test('a hub its lane has finished with is not a broken hub', () => {
  const hubsById = { closed: closedHub(), next: nextHub() };

  assert.equal(hubFinishedWith('closed', hubsById, NOW), true);
  assert.equal(hubFinishedWith('next', hubsById, NOW), false);
  assert.deepEqual([...unhealthyHubIds(hubsById, NOW)], []);
  assert.throws(
    () => assertActionAllowed(
      { kind: 'force_rejoin_hub', hubDocId: 'closed' },
      { hubsById, now: NOW },
    ),
    /nothing to fix/,
  );
});

test('a bot that is only trying to get into the next hub is not serving the lane', () => {
  // Zoom is refusing it, or it has joined and not opened rooms yet. Either
  // way nobody on this lane has a classroom, and that is still a fault.
  for (const status of ['error', 'joined', 'scheduled']) {
    const hubsById = { closed: closedHub(), next: nextHub({ status }) };
    assert.equal(hubFinishedWith('closed', hubsById, NOW), false);
    assert.equal(unhealthyHubIds(hubsById, NOW).has('closed'), true);
  }
});

test('a hub the bot left is still broken when no bot is anywhere on its lane', () => {
  for (const hubsById of [
    { closed: closedHub() },
    // The other hub on the lane has gone quiet too.
    { closed: closedHub(), next: nextHub({ heartbeat_at: ago(9) }) },
    // A healthy hub on a different lane says nothing about this one.
    { closed: closedHub(), next: nextHub({ lane: 1 }) },
    // Two closed hubs do not vouch for each other.
    { closed: closedHub(), next: closedHub({ heartbeat_at: ago(0.5) }) },
  ]) {
    assert.equal(hubFinishedWith('closed', hubsById, NOW), false);
    assert.equal(unhealthyHubIds(hubsById, NOW).has('closed'), true);
  }
});

test('a silent hub that never said goodbye is never treated as finished with', () => {
  const hubsById = { quiet: brokenHub({ lane: 3 }), next: nextHub() };

  assert.equal(hubFinishedWith('quiet', hubsById, NOW), false);
  assert.equal(unhealthyHubIds(hubsById, NOW).has('quiet'), true);
});

test('a closed hub\'s old head count does not hold a lane restart hostage', () => {
  const dead = brokenHub({ lane: 2 });
  const closed = closedHub({ lane: 2 });
  const context = { hubsById: { dead, closed }, now: NOW };
  // Nothing on lane 2 is reporting, so the closed hub is not "finished with"
  // and its count still blocks: unknown or stale occupancy is treated as people.
  assert.throws(
    () => assertActionAllowed({ kind: 'restart_bot_lane', lane: 2 }, context),
    /still reports 1 person/,
  );
  // With the lane's bot reporting from another hub, the closed hub is out of
  // the picture and the broken hub is judged on its own evidence.
  const working = healthyHub({ lane: 2, heartbeat_at: ago(1) });
  assert.throws(
    () => assertActionAllowed(
      { kind: 'restart_bot_lane', lane: 2 },
      { hubsById: { dead, closed, working }, now: NOW },
    ),
    /too soon to restart/,
  );
});
