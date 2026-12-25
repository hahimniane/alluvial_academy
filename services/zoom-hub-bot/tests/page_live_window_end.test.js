const fs = require('fs');
const path = require('path');

/**
 * The page leaves its hub at the end of the hub's window, and leaving ends the
 * meeting for everyone in it. The end it was loaded with goes stale: a hub's
 * window grows as later classes are moved into it.
 *
 * 2026-12-25, lane 3: loaded at 12:05 PM with a 2:15 PM end. At 1:15 PM a
 * 2:00-3:00 class was moved into the hub and the window grew to 3:15 PM. The
 * page left at 2:15 PM on the end it had been born with, fifteen minutes into
 * that class. bot.js has followed a moving window since October; the page had
 * not, and its leave runs first.
 *
 * The page is one script with no exports, so the functions under test are cut
 * out of it and run here against a stand-in for the backend.
 */
const html = fs.readFileSync(path.join(__dirname, '..', 'bot_controller.html'), 'utf8');

const cut = (from, to) => {
  const start = html.indexOf(from);
  const end = html.indexOf(to, start);
  if (start < 0 || end < 0) throw new Error(`Could not find "${from}" ... "${to}" in the page`);
  return html.slice(start, end);
};

const pageLogic = [
  cut('function adoptLiveWindowEnd(assignments)', 'function normalizeBreakoutPayload'),
  cut('function shouldLeave()', 'async function leaveMeeting()'),
].join('\n');

const loadPage = ({ windowEnd, botFetch }) => {
  const config = { hubDocId: 'hub_under_test', windowEnd };
  const warnings = [];
  // eslint-disable-next-line no-new-func
  const api = new Function(
    'config', 'botFetch', 'serializeError', 'console',
    `${pageLogic}\nreturn { getAssignments, shouldLeave, windowHasReallyEnded };`,
  )(config, botFetch, (error) => String(error && error.message), { warn: (...args) => warnings.push(args) });
  return { config, warnings, ...api };
};

const minutesFromNow = (minutes) => new Date(Date.now() + minutes * 60 * 1000).toISOString();

describe('the page leaves on the hub\'s window end as it stands now', () => {
  test('a window that grew after the page loaded keeps the page in the meeting', async () => {
    const liveEnd = minutesFromNow(60);
    const page = loadPage({
      windowEnd: minutesFromNow(-0.1),
      botFetch: async () => ({ success: true, members: [], windowEnd: liveEnd }),
    });

    expect(page.shouldLeave()).toBe(true);
    await expect(page.windowHasReallyEnded()).resolves.toBe(false);
    expect(page.config.windowEnd).toBe(liveEnd);
    expect(page.shouldLeave()).toBe(false);
  });

  test('every routing poll refreshes the end, not only the moment of leaving', async () => {
    const liveEnd = minutesFromNow(90);
    const page = loadPage({
      windowEnd: minutesFromNow(30),
      botFetch: async () => ({ success: true, members: [], windowEnd: liveEnd }),
    });

    await page.getAssignments();

    expect(page.config.windowEnd).toBe(liveEnd);
  });

  test('a window that is really over lets the page leave', async () => {
    const page = loadPage({
      windowEnd: minutesFromNow(-0.1),
      botFetch: async () => ({ success: true, members: [], windowEnd: minutesFromNow(-0.1) }),
    });

    await expect(page.windowHasReallyEnded()).resolves.toBe(true);
  });

  test('a hub retired early is left as soon as the page hears of it', async () => {
    const page = loadPage({
      windowEnd: minutesFromNow(120),
      botFetch: async () => ({ success: true, members: [], windowEnd: minutesFromNow(-0.5) }),
    });

    expect(page.shouldLeave()).toBe(false);
    await page.getAssignments();
    await expect(page.windowHasReallyEnded()).resolves.toBe(true);
  });

  test('a backend that cannot be asked keeps the page in the meeting', async () => {
    // Staying costs a minute or two: bot.js closes the session at the real end
    // and the watchdog ends the meeting. Leaving on a guess costs a class.
    const page = loadPage({
      windowEnd: minutesFromNow(-0.1),
      botFetch: async () => { throw new Error('Backend /zoomHubBotAssignments got no answer in 20s'); },
    });

    await expect(page.windowHasReallyEnded()).resolves.toBe(false);
    expect(page.warnings).toHaveLength(1);
  });

  test('an answer without a usable end leaves the page on the end it has', async () => {
    for (const windowEnd of [undefined, null, '', 'not a date', 12345]) {
      const page = loadPage({
        windowEnd: minutesFromNow(-0.1),
        botFetch: async () => ({ success: true, members: [], windowEnd }),
      });
      await expect(page.windowHasReallyEnded()).resolves.toBe(true);
    }
  });

  test('a page with no window never leaves by itself', async () => {
    const page = loadPage({
      windowEnd: '',
      botFetch: async () => ({ success: true, members: [] }),
    });

    await expect(page.windowHasReallyEnded()).resolves.toBe(false);
  });

  test('the routing loop asks before it leaves', () => {
    const loop = cut('async function routingLoop()', 'const JOIN_REFUSED_MARKER');
    expect(loop).toContain('if (await windowHasReallyEnded()) {');
    expect(loop).not.toContain('if (shouldLeave()) {');
  });
});
