const {cutoffWithGrant, grantFromSnap, grantedFields} = require('../utils/access_grants');

const snap = (data) => ({exists: data !== undefined, data: () => data});
const at = (iso) => new Date(iso);

describe('family access grants', () => {
  test('reads a grant, or nothing', () => {
    expect(grantFromSnap(snap(undefined))).toBeNull();
    expect(grantFromSnap(snap({}))).toBeNull();
    expect(grantFromSnap(snap({until: {toDate: () => at('2027-01-31T12:00:00Z')}, granted_by: 'admin_1'}))).toEqual({
      until: at('2027-01-31T12:00:00Z'),
      grantedAt: null,
      grantedBy: 'admin_1',
    });
  });

  test('the later of the invoice cutoff and the grant wins', () => {
    const grant = {until: at('2027-01-31T12:00:00Z'), grantedAt: null, grantedBy: 'admin_1'};
    expect(cutoffWithGrant(at('2027-01-15T05:00:00Z'), grant)).toEqual({cutoff: grant.until, extended: true});
    expect(cutoffWithGrant(at('2027-02-15T05:00:00Z'), grant)).toEqual({cutoff: at('2027-02-15T05:00:00Z'), extended: false});
    expect(cutoffWithGrant(at('2027-01-15T05:00:00Z'), null)).toEqual({cutoff: at('2027-01-15T05:00:00Z'), extended: false});
  });

  test('marks the invoice extended only when the grant decided its cutoff', () => {
    const grant = {until: at('2027-01-31T12:00:00Z'), grantedAt: 'GRANTED_AT', grantedBy: 'admin_1'};
    expect(grantedFields({extended: true}, grant, 'NOW')).toEqual({access_extended_at: 'GRANTED_AT', access_extended_by: 'admin_1'});
    expect(grantedFields({extended: true}, {...grant, grantedAt: null}, 'NOW')).toEqual({access_extended_at: 'NOW', access_extended_by: 'admin_1'});
    expect(grantedFields({extended: false}, grant, 'NOW')).toEqual({});
  });
});
