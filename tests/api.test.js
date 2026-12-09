const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const request = require('supertest');
const mongoose = require('mongoose');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'jest_supertest_secret_key';

const app = require('../Server');
const connectDB = require('../Config/db');
const User = require('../Models/User');
const Task = require('../Models/Task');
const Activity = require('../Models/Activity');

let mongodProcess = null;
let tempDbDir = null;

const isPortOpen = (host, port) =>
  new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    socket.setTimeout(800);
    socket.on('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.on('error', () => {
      socket.destroy();
      resolve(false);
    });
    socket.on('timeout', () => {
      socket.destroy();
      resolve(false);
    });
  });

const waitForPort = async (host, port, retries = 25) => {
  for (let i = 0; i < retries; i += 1) {
    if (await isPortOpen(host, port)) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for MongoDB on ${host}:${port}`);
};

beforeAll(async () => {
  const defaultPortOpen = await isPortOpen('127.0.0.1', 27017);
  if (process.env.MONGO_TEST_URI) {
    process.env.MONGO_URI = process.env.MONGO_TEST_URI;
  } else if (defaultPortOpen) {
    process.env.MONGO_URI = 'mongodb://127.0.0.1:27017/pulseworks_jest_test';
  } else {
    const testPort = 27098;
    tempDbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulseworks-jest-mongo-'));
    const mongodExe =
      process.env.MONGOD_PATH || 'C:\\Program Files\\MongoDB\\Server\\9.0\\bin\\mongod.exe';

    mongodProcess = spawn(
      mongodExe,
      ['--dbpath', tempDbDir, '--port', String(testPort), '--bind_ip', '127.0.0.1'],
      { stdio: 'ignore' }
    );

    await waitForPort('127.0.0.1', testPort);
    process.env.MONGO_URI = `mongodb://127.0.0.1:${testPort}/pulseworks_jest_test`;
  }

  await connectDB();
  await Promise.all([User.deleteMany({}), Task.deleteMany({}), Activity.deleteMany({})]);
});

afterAll(async () => {
  await Promise.all([User.deleteMany({}), Task.deleteMany({}), Activity.deleteMany({})]);
  await mongoose.disconnect();

  if (mongodProcess) {
    mongodProcess.kill();
    await new Promise((r) => setTimeout(r, 400));
  }
  if (tempDbDir && fs.existsSync(tempDbDir)) {
    fs.rmSync(tempDbDir, { recursive: true, force: true });
  }
});

describe('PulseWorks AI API Tests', () => {
  const userA = {
    name: 'Alice Manager',
    email: 'alice.test@pulseworks.ai',
    password: 'Password123!',
  };

  const userB = {
    name: 'Bob Member',
    email: 'bob.test@pulseworks.ai',
    password: 'Password123!',
    role: 'member',
  };

  let agentA;
  let agentB;
  let createdTaskId;

  describe('1. Register API (POST /api/auth/register)', () => {
    test('rejects registration when name is shorter than 2 characters', async () => {
      const res = await request(app).post('/api/auth/register').send({
        name: 'A',
        email: 'short@pulseworks.ai',
        password: 'Password123!',
      });

      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/at least 2 characters/i);
    });

    test('rejects registration with an invalid email address', async () => {
      const res = await request(app).post('/api/auth/register').send({
        name: 'Valid Name',
        email: 'not-an-email',
        password: 'Password123!',
      });

      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/valid email/i);
    });

    test('rejects registration when password is shorter than 6 characters', async () => {
      const res = await request(app).post('/api/auth/register').send({
        name: 'Valid Name',
        email: 'valid@pulseworks.ai',
        password: '123',
      });

      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/at least 6 characters/i);
    });

    test('registers a new user with valid data and sets HttpOnly JWT cookie', async () => {
      const res = await request(app).post('/api/auth/register').send(userA);

      expect(res.status).toBe(201);
      expect(res.body.user).toMatchObject({
        name: userA.name,
        email: userA.email,
        role: 'admin',
      });
      expect(res.body.user.password).toBeUndefined();

      const cookies = res.headers['set-cookie'];
      expect(Array.isArray(cookies)).toBe(true);
      expect(cookies.some((c) => c.startsWith('token=') && c.includes('HttpOnly'))).toBe(true);
    });

    test('rejects duplicate email registration with 409 conflict', async () => {
      const res = await request(app).post('/api/auth/register').send(userA);

      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(/already exists/i);
    });
  });

  describe('2. Login & Auth Session APIs (/api/auth/login, /me, /logout)', () => {
    test('rejects login with missing credentials', async () => {
      const res = await request(app).post('/api/auth/login').send({ email: userA.email });

      expect(res.status).toBe(400);
      expect(res.body.message).toBe('Invalid email or password');
    });

    test('rejects login with wrong password', async () => {
      const res = await request(app).post('/api/auth/login').send({
        email: userA.email,
        password: 'WrongPassword!',
      });

      expect(res.status).toBe(401);
      expect(res.body.message).toBe('Invalid email or password');
    });

    test('rejects login for unregistered email', async () => {
      const res = await request(app).post('/api/auth/login').send({
        email: 'missing@pulseworks.ai',
        password: 'Password123!',
      });

      expect(res.status).toBe(401);
      expect(res.body.message).toBe('Invalid email or password');
    });

    test('rejects unauthenticated GET /api/auth/me', async () => {
      const res = await request(app).get('/api/auth/me');

      expect(res.status).toBe(401);
    });

    test('logs in with valid credentials and persists authenticated session', async () => {
      agentA = request.agent(app);

      const loginRes = await agentA.post('/api/auth/login').send({
        email: userA.email,
        password: userA.password,
      });

      expect(loginRes.status).toBe(200);
      expect(loginRes.body.user.email).toBe(userA.email);
      expect(loginRes.headers['set-cookie']).toBeDefined();

      const meRes = await agentA.get('/api/auth/me');
      expect(meRes.status).toBe(200);
      expect(meRes.body.user.email).toBe(userA.email);
    });

    test('logs out and clears session cookie', async () => {
      const tempAgent = request.agent(app);
      await tempAgent.post('/api/auth/login').send({
        email: userA.email,
        password: userA.password,
      });

      const logoutRes = await tempAgent.post('/api/auth/logout');
      expect(logoutRes.status).toBe(200);

      const meAfterLogout = await tempAgent.get('/api/auth/me');
      expect(meAfterLogout.status).toBe(401);
    });
  });

  describe('3. Dashboard APIs (/api/tasks & /api/tasks/activities)', () => {
    test('rejects unauthenticated access to dashboard tasks and activities', async () => {
      const [tasksRes, createRes, actRes] = await Promise.all([
        request(app).get('/api/tasks'),
        request(app).post('/api/tasks').send({ title: 'Test Task', dueDate: '2026-12-20' }),
        request(app).get('/api/tasks/activities'),
      ]);

      expect(tasksRes.status).toBe(401);
      expect(createRes.status).toBe(401);
      expect(actRes.status).toBe(401);
    });

    test('rejects creating a task with title shorter than 3 characters', async () => {
      const res = await agentA.post('/api/tasks').send({
        title: 'ab',
        status: 'To do',
        priority: 'Medium',
        dueDate: '2026-12-20',
      });

      expect(res.status).toBe(400);
      expect(res.body.message).toBe('Title must be 3-120 characters');
    });

    test('rejects creating a task without a due date', async () => {
      const res = await agentA.post('/api/tasks').send({
        title: 'Valid Task Without Date',
        status: 'To do',
        priority: 'Low',
      });

      expect(res.status).toBe(400);
      expect(res.body.message).toBe('Due date is required');
    });

    test('rejects creating a task with an invalid status enum', async () => {
      const res = await agentA.post('/api/tasks').send({
        title: 'Invalid Status Task',
        status: 'Blocked',
        priority: 'High',
        dueDate: '2026-12-20',
      });

      expect(res.status).toBe(400);
    });

    test('creates tasks and retrieves them on Dashboard with filtering & search', async () => {
      const futureDate = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
      const pastDate = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();

      const t1 = await agentA.post('/api/tasks').send({
        title: 'Prepare Q4 report',
        description: 'Quarterly financial summary',
        status: 'Doing',
        priority: 'High',
        dueDate: pastDate, // intentionally overdue for analytics test
      });
      expect(t1.status).toBe(201);
      createdTaskId = t1.body.task._id;

      const t2 = await agentA.post('/api/tasks').send({
        title: 'Design landing wireframe',
        description: 'Dashboard mockups',
        status: 'Done',
        priority: 'Medium',
        dueDate: futureDate,
      });
      expect(t2.status).toBe(201);

      const t3 = await agentA.post('/api/tasks').send({
        title: 'Review security checklist',
        description: 'Audit dependencies',
        status: 'To do',
        priority: 'Low',
        dueDate: futureDate,
      });
      expect(t3.status).toBe(201);

      // List all
      const allRes = await agentA.get('/api/tasks');
      expect(allRes.status).toBe(200);
      expect(allRes.body.tasks).toHaveLength(3);

      // Filter by status=Doing
      const doingRes = await agentA.get('/api/tasks?status=Doing');
      expect(doingRes.status).toBe(200);
      expect(doingRes.body.tasks).toHaveLength(1);
      expect(doingRes.body.tasks[0].title).toBe('Prepare Q4 report');

      // Search by title
      const searchRes = await agentA.get('/api/tasks?search=wireframe');
      expect(searchRes.status).toBe(200);
      expect(searchRes.body.tasks).toHaveLength(1);
      expect(searchRes.body.tasks[0].title).toBe('Design landing wireframe');
    });

    test('rejects invalid status query filter on GET /api/tasks', async () => {
      const res = await agentA.get('/api/tasks?status=Archived');
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/invalid status filter/i);
    });

    test('returns recent activity feed entries for Dashboard right panel', async () => {
      const res = await agentA.get('/api/tasks/activities');

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.activities)).toBe(true);
      expect(res.body.activities.length).toBeGreaterThanOrEqual(3);
      expect(res.body.activities[0]).toHaveProperty('action');
      expect(res.body.activities[0]).toHaveProperty('taskTitle');
    });

    test('enforces task isolation between different users', async () => {
      agentB = request.agent(app);
      await agentB.post('/api/auth/register').send(userB);

      const listB = await agentB.get('/api/tasks');
      expect(listB.status).toBe(200);
      expect(listB.body.tasks).toHaveLength(0);

      const detailB = await agentB.get(`/api/tasks/${createdTaskId}`);
      expect(detailB.status).toBe(404);
    });
  });

  describe('4. Analytics API (GET /api/tasks/analytics)', () => {
    test('rejects unauthenticated access to analytics', async () => {
      const res = await request(app).get('/api/tasks/analytics');
      expect(res.status).toBe(401);
    });

    test('returns accurate task statistics for authenticated user', async () => {
      const res = await agentA.get('/api/tasks/analytics');

      expect(res.status).toBe(200);
      expect(res.body.analytics).toEqual({
        totalTasks: 3,
        statusCounts: {
          'To do': 1,
          Doing: 1,
          Done: 1,
        },
        priorityCounts: {
          Low: 1,
          Medium: 1,
          High: 1,
        },
        totalAttachments: 0,
        overdueCount: 1,
        completionRate: 33,
      });
    });

    test('returns zeroed analytics for a user with no tasks', async () => {
      const res = await agentB.get('/api/tasks/analytics');

      expect(res.status).toBe(200);
      expect(res.body.analytics).toEqual({
        totalTasks: 0,
        statusCounts: {
          'To do': 0,
          Doing: 0,
          Done: 0,
        },
        priorityCounts: {
          Low: 0,
          Medium: 0,
          High: 0,
        },
        totalAttachments: 0,
        overdueCount: 0,
        completionRate: 0,
      });
    });
  });
});
