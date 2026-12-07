/**
 * sendAdminNotification sends as the signed-in caller. An unsigned call, or a
 * caller naming someone else's adminId, is refused before anything is sent.
 */

jest.mock('../services/email/transporter', () => ({ createTransporter: jest.fn() }));
jest.mock('../services/email/bulk_send', () => ({ sleep: jest.fn() }));

const mockUsers = new Map();
const mockGet = jest.fn(async (id) => ({
  exists: mockUsers.has(id),
  data: () => mockUsers.get(id),
}));

jest.mock('firebase-admin', () => ({
  firestore: Object.assign(
    jest.fn(() => ({
      collection: () => ({ doc: (id) => ({ get: () => mockGet(id) }) }),
    })),
    { FieldValue: { serverTimestamp: jest.fn(() => 'SERVER_TIMESTAMP') } }
  ),
  messaging: jest.fn(() => ({})),
}));

const { sendAdminNotification } = require('../handlers/notifications');

const body = { recipientType: 'individual', notificationTitle: 'T', notificationBody: 'B' };

beforeEach(() => {
  mockUsers.clear();
  mockGet.mockClear();
  mockUsers.set('admin_uid', { user_type: 'admin' });
  mockUsers.set('teacher_uid', { user_type: 'teacher' });
});

const code = async (request) => {
  try {
    await sendAdminNotification(request);
    return 'ok';
  } catch (e) {
    return e.code;
  }
};

describe('sendAdminNotification caller check', () => {
  test('an unsigned call is refused', async () => {
    expect(await code({ data: { ...body, adminId: 'admin_uid' } })).toBe('unauthenticated');
    expect(mockGet).not.toHaveBeenCalled();
  });

  test("naming another person's adminId is refused", async () => {
    const r = await code({ auth: { uid: 'teacher_uid' }, data: { ...body, adminId: 'admin_uid' } });
    expect(r).toBe('permission-denied');
    expect(mockGet).not.toHaveBeenCalled();
  });

  test('a signed-in non-admin is refused even without adminId', async () => {
    expect(await code({ auth: { uid: 'teacher_uid' }, data: { ...body } })).toBe('permission-denied');
  });

  test('a signed-in admin passes the caller check', async () => {
    // Past the check the handler validates recipients; missing ids proves it got there.
    const r = await code({ auth: { uid: 'admin_uid' }, data: { ...body, adminId: 'admin_uid' } });
    expect(r).toBe('invalid-argument');
    expect(mockGet).toHaveBeenCalledWith('admin_uid');
  });
});
