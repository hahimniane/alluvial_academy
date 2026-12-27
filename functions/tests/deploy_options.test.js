/**
 * Project-wide function options by project.
 *
 * Expected behavior:
 * - Only the dev project gets an override: fractional CPU, one request per
 *   instance, so a full deploy fits under dev's regional CPU limit.
 * - Production, any other project and an unknown project get no override.
 * - The project is read the way the deploy tooling and the runtime provide it.
 */

const {DEV_PROJECT_ID, currentProjectId, globalOptionsFor} = require('../utils/deploy_options');

describe('globalOptionsFor', () => {
  test('dev runs on fractional CPU, one request at a time', () => {
    expect(DEV_PROJECT_ID).toBe('alluwal-dev');
    expect(globalOptionsFor('alluwal-dev')).toEqual({cpu: 'gcf_gen1', concurrency: 1});
  });

  test('production and every other project get no override', () => {
    expect(globalOptionsFor('alluwal-academy')).toBeNull();
    expect(globalOptionsFor('alluwal-dev-2')).toBeNull();
    expect(globalOptionsFor('ALLUWAL-DEV')).toBeNull();
    expect(globalOptionsFor('')).toBeNull();
    expect(globalOptionsFor(undefined)).toBeNull();
  });
});

describe('currentProjectId', () => {
  test('reads the project the deploy tooling or the runtime names', () => {
    expect(currentProjectId({GCLOUD_PROJECT: 'alluwal-dev'})).toBe('alluwal-dev');
    expect(currentProjectId({GOOGLE_CLOUD_PROJECT: 'alluwal-academy'})).toBe('alluwal-academy');
    expect(currentProjectId({FIREBASE_CONFIG: JSON.stringify({projectId: 'alluwal-dev'})})).toBe('alluwal-dev');
    expect(currentProjectId({GCLOUD_PROJECT: ' alluwal-dev ', FIREBASE_CONFIG: '{"projectId":"other"}'})).toBe('alluwal-dev');
  });

  test('an unknown or unreadable project is empty, which means no override', () => {
    expect(currentProjectId({})).toBe('');
    expect(currentProjectId({FIREBASE_CONFIG: 'not json'})).toBe('');
    expect(globalOptionsFor(currentProjectId({}))).toBeNull();
  });
});
