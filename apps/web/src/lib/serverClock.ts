/**
 * The time, whatever the computer's own clock says.
 *
 * A clock-in opens a minute before a class and closes at its end, and the
 * time it is stamped with decides how late the teacher was and how long they
 * worked. All of that used to be read off the computer. On a computer whose
 * clock runs five minutes slow, the class that has just begun is "not open
 * yet" and the one that has just ended still is, so the clock-in goes to the
 * class that is over and the class being taught has none.
 *
 * The site's own server states the time on every response. Comparing that
 * with the computer's clock gives how far the computer is off, and `trueNow`
 * corrects for it. A computer that is right, give or take the seconds a
 * request takes, is left exactly as it is.
 */

/** A computer within this of the server is treated as right. */
export const CLOCK_TOLERANCE_MS = 30_000;
/** Two measurements must agree this closely before the computer is corrected. */
const AGREEMENT_MS = 5_000;
/** A request slower than this says too little about the time. */
const SLOWEST_USEFUL_REQUEST_MS = 8_000;
const REMEASURE_AFTER_MS = 10 * 60_000;

let offsetMs = 0;
let measuredAtDeviceMs = 0;
let measuring: Promise<number> | null = null;

/** How far the computer's clock is behind (+) or ahead (−) of the real time. */
export function deviceClockOffsetMs() {
  return offsetMs;
}

/** Now, corrected for a computer whose clock is wrong. */
export function trueNow(): Date {
  return new Date(Date.now() + offsetMs);
}

/**
 * How far the computer is off, from one response: the server's `Date` header
 * against the computer's clock at the middle of the request. Null when the
 * response cannot be trusted for this: no date, a slow request, or a copy
 * that was stored somewhere on the way (its date may be the time it was
 * stored, not now).
 */
export function offsetFromResponse(input: {
  sentAtMs: number;
  receivedAtMs: number;
  dateHeader: string | null;
  ageHeader: string | null;
}): number | null {
  const { sentAtMs, receivedAtMs, dateHeader, ageHeader } = input;
  if (!dateHeader) return null;
  const roundTrip = receivedAtMs - sentAtMs;
  if (!(roundTrip >= 0) || roundTrip > SLOWEST_USEFUL_REQUEST_MS) return null;
  if (ageHeader && Number(ageHeader) > 0) return null;
  const serverMs = Date.parse(dateHeader);
  if (!Number.isFinite(serverMs)) return null;
  // The header carries whole seconds: the real moment is somewhere in the
  // second it names, so its middle is the best guess.
  return Math.round(serverMs + 500 - (sentAtMs + receivedAtMs) / 2);
}

/**
 * The correction to apply, from a first measurement and (when the first says
 * the computer is off) a second one.
 *
 *  - close to the server: no correction at all;
 *  - off, and a second measurement agrees: the correction;
 *  - anything else (no answer, or two answers that disagree): `previous`,
 *    the correction already in use. One odd response never moves the clock.
 */
export function settleOffset(first: number | null, second: number | null, previous: number): number {
  if (first === null) return previous;
  if (Math.abs(first) <= CLOCK_TOLERANCE_MS) return 0;
  if (second === null || Math.abs(first - second) > AGREEMENT_MS) return previous;
  return Math.round((first + second) / 2);
}

async function measureOnce(): Promise<number | null> {
  if (typeof window === "undefined") return null;
  try {
    // This page itself: the server never lets a page be stored, so the
    // response and its date are made now.
    const url = `${window.location.pathname}?clock=${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const sentAtMs = Date.now();
    const response = await fetch(url, { method: "HEAD", cache: "no-store", credentials: "omit" });
    const receivedAtMs = Date.now();
    return offsetFromResponse({
      sentAtMs,
      receivedAtMs,
      dateHeader: response.headers.get("date"),
      ageHeader: response.headers.get("age"),
    });
  } catch {
    return null;
  }
}

/**
 * Measure how far the computer's clock is off and keep the result for
 * `trueNow`. Safe to call often: it measures again only after a while, or
 * when `force` is set (the computer's clock may have been changed, or the
 * computer may have slept).
 */
export function syncServerClock(force = false): Promise<number> {
  if (measuring) return measuring;
  if (!force && measuredAtDeviceMs && Math.abs(Date.now() - measuredAtDeviceMs) < REMEASURE_AFTER_MS) {
    return Promise.resolve(offsetMs);
  }
  measuring = (async () => {
    const first = await measureOnce();
    const second = first !== null && Math.abs(first) > CLOCK_TOLERANCE_MS ? await measureOnce() : null;
    offsetMs = settleOffset(first, second, offsetMs);
    if (first !== null) measuredAtDeviceMs = Date.now();
    return offsetMs;
  })().finally(() => {
    measuring = null;
  });
  return measuring;
}

/** For tests. */
export function resetServerClockForTests(offset = 0) {
  offsetMs = offset;
  measuredAtDeviceMs = 0;
  measuring = null;
}
