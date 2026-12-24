/**
 * Rules shared by the two pause tools (a family break and a single repeating
 * class). Kept free of Firebase so they can be unit tested.
 */

/**
 * A class that belongs to a repeating series being paused is NOT cancelled by
 * hand: pausing the series deletes its upcoming copies and the server rebuilds
 * them after the break. Listing those copies too meant the tool later tried to
 * update a class that no longer existed, and stopped there.
 */
export function coveredByPausedSeries(templateId: unknown, pausedTemplateIds: ReadonlySet<string>): boolean {
  const id = typeof templateId === "string" ? templateId.trim() : "";
  return id !== "" && pausedTemplateIds.has(id);
}

/** True when a Firestore write failed because the class is already gone. */
export function isMissingClassError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: unknown }).code;
  if (code === "not-found" || code === "firestore/not-found") return true;
  const message = (err as { message?: unknown }).message;
  return typeof message === "string" && /no document to update/i.test(message);
}
