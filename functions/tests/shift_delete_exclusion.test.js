const {__test__: {_exclusionForDeletedShift, _exclusionForDeletedFirstClass}} = require('../handlers/shift_templates');

describe('a person deleting an upcoming generated class keeps it deleted', () => {
  const now = new Date('2026-10-17T00:00:00Z');
  const shift = {
    generated_from_template: true,
    template_id: 'tpl1',
    status: 'scheduled',
    shift_start: new Date('2026-10-28T23:00:00Z'), // 7 PM New York, Oct 28
  };
  const template = {is_active: true, admin_timezone: 'America/New_York'};

  test('excludes the class date in the template timezone', () => {
    const out = _exclusionForDeletedShift({shift, template, authType: 'unknown', authId: 'ADMIN_UID', now});
    expect(out.templateId).toBe('tpl1');
    expect(out.excludedDay.toISOString()).toBe('2026-10-28T04:00:00.000Z');
  });

  test('server-side deletes (template edits, archival) change nothing', () => {
    expect(_exclusionForDeletedShift({shift, template, authType: 'service_account', authId: 'x@appspot.gserviceaccount.com', now})).toBeNull();
    expect(_exclusionForDeletedShift({shift, template, authType: 'system', authId: 'system', now})).toBeNull();
    expect(_exclusionForDeletedShift({shift, template, authType: 'unknown', authId: '', now})).toBeNull();
  });

  test('past, non-scheduled, one-off or inactive-template classes change nothing', () => {
    expect(_exclusionForDeletedShift({shift: {...shift, shift_start: new Date('2026-10-01T00:00:00Z')}, template, authType: 'unknown', authId: 'A', now})).toBeNull();
    expect(_exclusionForDeletedShift({shift: {...shift, status: 'completed'}, template, authType: 'unknown', authId: 'A', now})).toBeNull();
    expect(_exclusionForDeletedShift({shift: {...shift, generated_from_template: false}, template, authType: 'unknown', authId: 'A', now})).toBeNull();
    expect(_exclusionForDeletedShift({shift, template: {...template, is_active: false}, authType: 'unknown', authId: 'A', now})).toBeNull();
    expect(_exclusionForDeletedShift({shift, template: null, authType: 'unknown', authId: 'A', now})).toBeNull();
  });
});

describe('a person deleting the first class of a series keeps it deleted', () => {
  const now = new Date('2026-11-28T00:00:00Z');
  // The first class is the class the series was made from: same id as the
  // series, not marked as generated, and it carries no template id.
  const shift = {status: 'scheduled', shift_start: new Date('2026-12-03T01:00:00Z')};
  const template = {
    is_active: true,
    admin_timezone: 'America/New_York',
    base_shift_id: 'series1',
    base_shift_start: new Date('2026-12-02T23:00:00Z'), // 6 PM New York, Dec 2
  };
  const by = {authType: 'unknown', authId: 'ADMIN_UID'};

  test('excludes the day the series first put the class on, even after the class was moved', () => {
    const out = _exclusionForDeletedFirstClass({shiftId: 'series1', shift, template, ...by, now});
    expect(out.templateId).toBe('series1');
    expect(out.excludedDay.toISOString()).toBe('2026-12-02T05:00:00.000Z');
  });

  test('a one-off class, or another class of the series, changes nothing', () => {
    expect(_exclusionForDeletedFirstClass({shiftId: 'other', shift, template, ...by, now})).toBeNull();
    expect(_exclusionForDeletedFirstClass({shiftId: 'series1', shift, template: null, ...by, now})).toBeNull();
    expect(_exclusionForDeletedFirstClass({shiftId: 'series1', shift: {...shift, generated_from_template: true}, template, ...by, now})).toBeNull();
  });

  test('server-side deletes, a switched-off series and a slot already past change nothing', () => {
    expect(_exclusionForDeletedFirstClass({shiftId: 'series1', shift, template, authType: 'system', authId: 'system', now})).toBeNull();
    expect(_exclusionForDeletedFirstClass({shiftId: 'series1', shift, template, authType: 'service_account', authId: 'x@appspot.gserviceaccount.com', now})).toBeNull();
    expect(_exclusionForDeletedFirstClass({shiftId: 'series1', shift, template: {...template, is_active: false}, ...by, now})).toBeNull();
    expect(_exclusionForDeletedFirstClass({shiftId: 'series1', shift, template, ...by, now: new Date('2026-12-03T00:00:00Z')})).toBeNull();
  });
});
