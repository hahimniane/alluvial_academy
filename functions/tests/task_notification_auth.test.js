/**
 * Task e-mails are sent only for a signed-in caller who is on the task (or an
 * admin), and are built from the saved task and the caller's own user doc.
 * Create / edit / delete e-mails follow admin-only writes, so they are admin-only.
 */

const mockDocs = {tasks: {}, users: {}};
const mockSendMail = jest.fn(async () => ({}));
const mockAssignEmail = jest.fn(async () => true);

jest.mock('firebase-admin', () => {
  const doc = (col, id) => ({
    get: async () => ({
      exists: Object.prototype.hasOwnProperty.call(mockDocs[col] || {}, id),
      data: () => (mockDocs[col] || {})[id],
    }),
  });
  const query = (col) => ({
    where: () => query(col),
    get: async () => ({
      forEach: (fn) => Object.entries(mockDocs[col] || {})
        .filter(([, d]) => d.user_type === 'admin')
        .forEach(([id, d]) => fn({id, data: () => d})),
    }),
  });
  return {
    firestore: Object.assign(
      jest.fn(() => ({
        collection: (col) => ({doc: (id) => doc(col, id), where: () => query(col)}),
      })),
      {Timestamp: {now: jest.fn()}, FieldValue: {delete: jest.fn()}},
    ),
  };
});

jest.mock('../services/email/senders', () => ({
  sendTaskAssignmentEmail: (...args) => mockAssignEmail(...args),
}));
jest.mock('../services/email/transporter', () => ({
  createTransporter: () => ({sendMail: mockSendMail}),
}));
jest.mock('../services/email/bulk_send', () => ({sleep: jest.fn()}));

const tasks = require('../handlers/tasks');

const code = async (fn, request) => {
  try {
    await fn(request);
    return 'ok';
  } catch (e) {
    return e.code;
  }
};

beforeEach(() => {
  mockSendMail.mockClear();
  mockAssignEmail.mockClear();
  mockDocs.users = {
    admin_1: {user_type: 'admin', first_name: 'Ada', last_name: 'Min', 'e-mail': 'admin@x.test'},
    teacher_1: {user_type: 'teacher', first_name: 'Tee', last_name: 'One', 'e-mail': 't1@x.test'},
    outsider: {user_type: 'teacher', first_name: 'Out', last_name: 'Sider', 'e-mail': 'o@x.test'},
  };
  mockDocs.tasks = {
    task_1: {
      title: 'Real title',
      description: 'Real description',
      createdBy: 'admin_1',
      assignedTo: ['teacher_1'],
      status: 'TaskStatus.todo',
    },
  };
});

describe('sendTaskCommentNotification', () => {
  const data = {taskId: 'task_1', commentAuthorId: 'teacher_1', commentAuthorName: 'Fake Name', commentText: 'hi <b>x</b>'};

  test('an unsigned call is refused and nothing is sent', async () => {
    expect(await code(tasks.sendTaskCommentNotification, {data})).toBe('unauthenticated');
    expect(mockSendMail).not.toHaveBeenCalled();
  });

  test('someone not on the task is refused', async () => {
    const r = await code(tasks.sendTaskCommentNotification, {auth: {uid: 'outsider'}, data: {...data, commentAuthorId: 'outsider'}});
    expect(r).toBe('permission-denied');
    expect(mockSendMail).not.toHaveBeenCalled();
  });

  test("sending as someone else's author id is refused", async () => {
    const r = await code(tasks.sendTaskCommentNotification, {auth: {uid: 'admin_1'}, data});
    expect(r).toBe('permission-denied');
  });

  test('an unknown task is refused', async () => {
    const r = await code(tasks.sendTaskCommentNotification, {auth: {uid: 'teacher_1'}, data: {...data, taskId: 'nope'}});
    expect(r).toBe('not-found');
  });

  test('an assignee can send; the name comes from their user doc and the text is escaped', async () => {
    await tasks.sendTaskCommentNotification({auth: {uid: 'teacher_1'}, data});
    expect(mockSendMail).toHaveBeenCalledTimes(1);
    const mail = mockSendMail.mock.calls[0][0];
    expect(mail.to).toBe('admin@x.test');
    expect(mail.html).toContain('Tee One commented');
    expect(mail.html).not.toContain('Fake Name');
    expect(mail.html).toContain('hi &lt;b&gt;x&lt;/b&gt;');
  });
});

describe('sendTaskStatusUpdateNotification', () => {
  const data = {taskId: 'task_1', taskTitle: 'Spoofed', oldStatus: 'todo', newStatus: 'done', updatedByName: 'Fake', createdBy: 'outsider'};

  test('an unsigned call is refused', async () => {
    expect(await code(tasks.sendTaskStatusUpdateNotification, {data})).toBe('unauthenticated');
  });

  test('someone not on the task is refused', async () => {
    expect(await code(tasks.sendTaskStatusUpdateNotification, {auth: {uid: 'outsider'}, data})).toBe('permission-denied');
  });

  test('an assignee can send; it goes to the saved creator with the saved title', async () => {
    await tasks.sendTaskStatusUpdateNotification({auth: {uid: 'teacher_1'}, data});
    const mail = mockSendMail.mock.calls[0][0];
    expect(mail.to).toBe('admin@x.test');
    expect(mail.subject).toContain('Real title');
    expect(mail.html).toContain('Tee One');
    expect(mail.html).not.toContain('Spoofed');
  });
});

describe('admin-only task e-mails', () => {
  test('assignment: a non-admin assignee is refused', async () => {
    const r = await code(tasks.sendTaskAssignmentNotification, {
      auth: {uid: 'teacher_1'}, data: {taskId: 'task_1', assignedUserIds: ['teacher_1']},
    });
    expect(r).toBe('permission-denied');
    expect(mockAssignEmail).not.toHaveBeenCalled();
  });

  test('assignment: an admin cannot e-mail people who are not on the task', async () => {
    const r = await code(tasks.sendTaskAssignmentNotification, {
      auth: {uid: 'admin_1'}, data: {taskId: 'task_1', assignedUserIds: ['outsider']},
    });
    expect(r).toBe('permission-denied');
    expect(mockAssignEmail).not.toHaveBeenCalled();
  });

  test('assignment: an admin notifies assignees using the saved task', async () => {
    await tasks.sendTaskAssignmentNotification({
      auth: {uid: 'admin_1'}, data: {taskId: 'task_1', taskTitle: 'Spoofed', assignedUserIds: ['teacher_1']},
    });
    expect(mockAssignEmail).toHaveBeenCalledWith('t1@x.test', 'Tee One', 'Real title', 'Real description', null, 'Ada Min');
  });

  test('edit: unsigned and non-admin calls are refused', async () => {
    const data = {taskId: 'task_1', changes: {title: {old: 'a', new: 'b'}}};
    expect(await code(tasks.sendTaskEditNotification, {data})).toBe('unauthenticated');
    expect(await code(tasks.sendTaskEditNotification, {auth: {uid: 'teacher_1'}, data})).toBe('permission-denied');
    expect(mockSendMail).not.toHaveBeenCalled();
  });

  test('edit: an admin sends, with change values escaped', async () => {
    await tasks.sendTaskEditNotification({
      auth: {uid: 'admin_1'}, data: {taskId: 'task_1', changes: {title: {old: 'a', new: '<img src=x>'}, junk: {old: 1, new: 2}}},
    });
    const mail = mockSendMail.mock.calls[0][0];
    expect(mail.html).toContain('&lt;img src=x&gt;');
    expect(mail.html).not.toContain('Junk');
  });

  test('delete: unsigned and non-admin calls are refused', async () => {
    const data = {taskId: 'task_1', taskTitle: 'x', deletedByName: 'y'};
    expect(await code(tasks.sendTaskDeletionNotification, {data})).toBe('unauthenticated');
    expect(await code(tasks.sendTaskDeletionNotification, {auth: {uid: 'teacher_1'}, data})).toBe('permission-denied');
    expect(mockSendMail).not.toHaveBeenCalled();
  });

  test('delete: an admin sends with their own name', async () => {
    await tasks.sendTaskDeletionNotification({auth: {uid: 'admin_1'}, data: {taskId: 'task_1', deletedByName: 'Fake'}});
    const mail = mockSendMail.mock.calls[0][0];
    expect(mail.html).toContain('Ada Min');
    expect(mail.html).not.toContain('Fake');
  });
});
