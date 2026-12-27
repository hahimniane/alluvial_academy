/**
 * Project-wide function options that depend on where the code is deployed.
 *
 * The dev project may hold 200 vCPU in its region at once, and a deploy starts
 * one instance for every function. At a whole vCPU each, the functions cannot
 * all roll out together: the deploy runs out near the 200th and the rest fail
 * with "Quota exceeded for total allowable CPU per project per region".
 *
 * On dev, functions therefore run on the first-generation CPU tiers (a sixth
 * of a vCPU at 256 MB), one request at a time per instance, which a fractional
 * CPU requires. Every other project, production included, gets no override
 * and keeps a whole vCPU.
 */

const DEV_PROJECT_ID = 'alluwal-dev';

/** The project this code is being deployed to or is running in, or ''. */
function currentProjectId(env = process.env) {
  const direct = String(env.GCLOUD_PROJECT || env.GOOGLE_CLOUD_PROJECT || '').trim();
  if (direct) return direct;
  try {
    return String(JSON.parse(env.FIREBASE_CONFIG || '{}').projectId || '').trim();
  } catch (e) {
    return '';
  }
}

/** Options for setGlobalOptions, or null when the project needs none. */
function globalOptionsFor(projectId) {
  if (projectId !== DEV_PROJECT_ID) return null;
  return {cpu: 'gcf_gen1', concurrency: 1};
}

module.exports = {DEV_PROJECT_ID, currentProjectId, globalOptionsFor};
