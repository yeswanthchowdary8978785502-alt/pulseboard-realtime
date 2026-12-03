'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppServer } = require('../server');

function connectClient(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    const queue = [];
    const waiters = [];

    ws.addEventListener('message', (event) => {
      const data = JSON.parse(event.data);
      if (waiters.length > 0) {
        const waiter = waiters.shift();
        waiter(data);
      } else {
        queue.push(data);
      }
    });

    ws.nextMessage = (timeoutMs = 2000) => {
      if (queue.length > 0) {
        return Promise.resolve(queue.shift());
      }
      return new Promise((res, rej) => {
        const timer = setTimeout(() => rej(new Error('Timed out waiting for WS message')), timeoutMs);
        waiters.push((msg) => {
          clearTimeout(timer);
          res(msg);
        });
      });
    };

    ws.waitFor = async (predicate, timeoutMs = 2000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const remaining = Math.max(50, deadline - Date.now());
        const msg = await ws.nextMessage(remaining);
        if (predicate(msg)) return msg;
      }
      throw new Error('Timed out waiting for matching WS message');
    };

    ws.addEventListener('open', () => resolve(ws));
    ws.addEventListener('error', (err) => reject(err));
  });
}

async function startTestServer() {
  const { server, closeAll } = createAppServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    port,
    close: () => new Promise((resolve) => closeAll(resolve)),
  };
}

test('HTTP endpoints serve index.html and health status', async () => {
  const srv = await startTestServer();
  try {
    const healthRes = await fetch(`http://127.0.0.1:${srv.port}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.ok(health.rooms.includes('general'));

    const pageRes = await fetch(`http://127.0.0.1:${srv.port}/`);
    assert.equal(pageRes.status, 200);
    const html = await pageRes.text();
    assert.match(html, /PulseBoard/);
  } finally {
    await srv.close();
  }
});

test('Real-time chat, presence, typing, and shared tasks sync across clients', async () => {
  const srv = await startTestServer();
  let alice;
  let bob;

  try {
    alice = await connectClient(srv.port);
    bob = await connectClient(srv.port);
    alice.send(JSON.stringify({ type: 'join', name: 'Alice', room: 'general' }));
    const aliceInit = await alice.waitFor((m) => m.type === 'init');
    assert.equal(aliceInit.self.name, 'Alice');

    bob.send(JSON.stringify({ type: 'join', name: 'Bob', room: 'general' }));
    const bobPresence = await bob.waitFor((m) => m.type === 'presence' && m.users.length === 2);
    assert.deepEqual(
      bobPresence.users.map((u) => u.name).sort(),
      ['Alice', 'Bob']
    );

    alice.send(JSON.stringify({ type: 'typing', isTyping: true }));
    const typingMsg = await bob.waitFor((m) => m.type === 'typing' && m.name === 'Alice');
    assert.equal(typingMsg.isTyping, true);

    alice.send(JSON.stringify({ type: 'chat', text: 'Hello real-time world!' }));
    const bobChat = await bob.waitFor(
      (m) => m.type === 'message' && m.message.type === 'chat'
    );
    assert.equal(bobChat.message.author, 'Alice');
    assert.equal(bobChat.message.text, 'Hello real-time world!');

    bob.send(JSON.stringify({ type: 'task:add', text: 'Push repo to GitHub' }));
    const aliceTasksAdded = await alice.waitFor(
      (m) => m.type === 'tasks' && m.tasks.length === 1
    );
    const taskId = aliceTasksAdded.tasks[0].id;
    assert.equal(aliceTasksAdded.tasks[0].done, false);

    alice.send(JSON.stringify({ type: 'task:toggle', id: taskId }));
    const bobTaskToggled = await bob.waitFor(
      (m) => m.type === 'tasks' && m.tasks[0]?.done === true
    );
    assert.equal(bobTaskToggled.tasks[0].done, true);

    bob.send(JSON.stringify({ type: 'task:delete', id: taskId }));
    const aliceTaskDeleted = await alice.waitFor(
      (m) => m.type === 'tasks' && m.tasks.length === 0
    );
    assert.equal(aliceTaskDeleted.tasks.length, 0);
  } finally {
    alice?.close();
    bob?.close();
    await srv.close();
  }
});

test('Room switching isolates messages and updates room presence', async () => {
  const srv = await startTestServer();
  let alice;
  let bob;

  try {
    alice = await connectClient(srv.port);
    bob = await connectClient(srv.port);
    alice.send(JSON.stringify({ type: 'join', name: 'Alice', room: 'general' }));
    await alice.waitFor((m) => m.type === 'init');

    bob.send(JSON.stringify({ type: 'join', name: 'Bob', room: 'general' }));
    await bob.waitFor((m) => m.type === 'init');

    bob.send(JSON.stringify({ type: 'room:switch', room: 'engineering' }));
    const bobNewRoom = await bob.waitFor((m) => m.type === 'init' && m.self.room === 'engineering');
    assert.equal(bobNewRoom.users.length, 1);

    const alicePresence = await alice.waitFor(
      (m) => m.type === 'presence' && m.users.length === 1
    );
    assert.equal(alicePresence.users[0].name, 'Alice');
  } finally {
    alice?.close();
    bob?.close();
    await srv.close();
  }
});
