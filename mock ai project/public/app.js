const state = {
  ws: null,
  self: null,
  name: '',
  room: 'general',
  rooms: ['general', 'engineering', 'random'],
  typingUsers: new Map(),
  typingTimer: null,
};

const els = {
  connectionBadge: document.getElementById('connection-badge'),
  roomList: document.getElementById('room-list'),
  userList: document.getElementById('user-list'),
  userCount: document.getElementById('user-count'),
  activeRoom: document.getElementById('active-room'),
  messages: document.getElementById('messages'),
  typingIndicator: document.getElementById('typing-indicator'),
  chatForm: document.getElementById('chat-form'),
  chatInput: document.getElementById('chat-input'),
  taskForm: document.getElementById('task-form'),
  taskInput: document.getElementById('task-input'),
  taskList: document.getElementById('task-list'),
  taskCount: document.getElementById('task-count'),
  joinModal: document.getElementById('join-modal'),
  joinForm: document.getElementById('join-form'),
  usernameInput: document.getElementById('username-input'),
  roomSelect: document.getElementById('room-select'),
  changeNameBtn: document.getElementById('change-name-btn'),
};

function send(payload) {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify(payload));
  }
}

function setConnected(online) {
  els.connectionBadge.textContent = online ? 'Live' : 'Offline';
  els.connectionBadge.classList.toggle('online', online);
  els.connectionBadge.classList.toggle('offline', !online);
}

function formatTime(ts) {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function renderRooms() {
  els.roomList.innerHTML = '';
  for (const room of state.rooms) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `room-btn${room === state.room ? ' active' : ''}`;
    btn.textContent = `#${room}`;
    btn.addEventListener('click', () => {
      if (room !== state.room) {
        send({ type: 'room:switch', room });
      }
    });
    li.appendChild(btn);
    els.roomList.appendChild(li);
  }
}

function renderUsers(users) {
  els.userList.innerHTML = '';
  els.userCount.textContent = String(users.length);

  for (const user of users) {
    const li = document.createElement('li');
    li.className = 'user-item';

    const dot = document.createElement('span');
    dot.className = 'user-dot';
    dot.style.backgroundColor = user.color;

    const label = document.createElement('span');
    const isSelf = state.self && user.id === state.self.id;
    label.textContent = isSelf ? `${user.name} (you)` : user.name;

    li.appendChild(dot);
    li.appendChild(label);
    els.userList.appendChild(li);
  }
}

function appendMessage(msg) {
  const wrapper = document.createElement('div');

  if (msg.type === 'system') {
    wrapper.className = 'message system';
    wrapper.textContent = `${msg.text} · ${formatTime(msg.timestamp)}`;
  } else {
    const isSelf = state.self && msg.authorId === state.self.id;
    wrapper.className = `message${isSelf ? ' self' : ''}`;

    const meta = document.createElement('div');
    meta.className = 'message-meta';

    const author = document.createElement('span');
    author.className = 'message-author';
    author.style.color = msg.color;
    author.textContent = msg.author;

    const time = document.createElement('span');
    time.className = 'message-time';
    time.textContent = formatTime(msg.timestamp);

    const body = document.createElement('div');
    body.className = 'message-text';
    body.textContent = msg.text;

    meta.appendChild(author);
    meta.appendChild(time);
    wrapper.appendChild(meta);
    wrapper.appendChild(body);
  }

  els.messages.appendChild(wrapper);
  els.messages.scrollTop = els.messages.scrollHeight;
}

function renderTyping() {
  const names = Array.from(state.typingUsers.values());
  if (names.length === 0) {
    els.typingIndicator.textContent = '';
  } else if (names.length === 1) {
    els.typingIndicator.textContent = `${names[0]} is typing...`;
  } else {
    els.typingIndicator.textContent = `${names.join(', ')} are typing...`;
  }
}

function renderTasks(tasks) {
  els.taskList.innerHTML = '';
  const openCount = tasks.filter((t) => !t.done).length;
  els.taskCount.textContent = `${openCount}/${tasks.length}`;

  for (const task of tasks) {
    const li = document.createElement('li');
    li.className = `task-item${task.done ? ' done' : ''}`;

    const label = document.createElement('label');
    label.className = 'task-label';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = task.done;
    checkbox.addEventListener('change', () => {
      send({ type: 'task:toggle', id: task.id });
    });

    const content = document.createElement('div');
    const text = document.createElement('span');
    text.className = 'task-text';
    text.textContent = task.text;

    const author = document.createElement('span');
    author.className = 'task-author';
    author.textContent = `by ${task.author}`;

    content.appendChild(text);
    content.appendChild(author);
    label.appendChild(checkbox);
    label.appendChild(content);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'delete-btn';
    delBtn.title = 'Delete task';
    delBtn.textContent = '×';
    delBtn.addEventListener('click', () => {
      send({ type: 'task:delete', id: task.id });
    });

    li.appendChild(label);
    li.appendChild(delBtn);
    els.taskList.appendChild(li);
  }
}

function connect() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${protocol}//${window.location.host}`);
  state.ws = ws;

  ws.addEventListener('open', () => {
    setConnected(true);
    if (state.name) {
      send({ type: 'join', name: state.name, room: state.room });
    }
  });

  ws.addEventListener('message', (event) => {
    const data = JSON.parse(event.data);

    if (data.type === 'init') {
      state.self = data.self;
      state.room = data.self.room;
      state.rooms = data.rooms;
      state.typingUsers.clear();

      els.activeRoom.textContent = `#${state.room}`;
      els.messages.innerHTML = '';
      renderRooms();
      renderUsers(data.users);
      renderTasks(data.tasks);
      renderTyping();
      for (const msg of data.messages) {
        appendMessage(msg);
      }
      return;
    }

    if (data.type === 'message') {
      appendMessage(data.message);
      return;
    }

    if (data.type === 'presence') {
      renderUsers(data.users);
      return;
    }

    if (data.type === 'typing') {
      if (data.isTyping) {
        state.typingUsers.set(data.userId, data.name);
      } else {
        state.typingUsers.delete(data.userId);
      }
      renderTyping();
      return;
    }

    if (data.type === 'tasks') {
      renderTasks(data.tasks);
    }
  });

  ws.addEventListener('close', () => {
    setConnected(false);
    setTimeout(connect, 1500);
  });
}

els.joinForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const name = els.usernameInput.value.trim();
  if (!name) return;

  state.name = name;
  state.room = els.roomSelect.value;
  els.joinModal.classList.add('hidden');
  send({ type: 'join', name: state.name, room: state.room });
  els.chatInput.focus();
});

els.changeNameBtn.addEventListener('click', () => {
  els.usernameInput.value = state.name;
  els.roomSelect.value = state.room;
  els.joinModal.classList.remove('hidden');
  els.usernameInput.focus();
});

els.chatForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = els.chatInput.value.trim();
  if (!text) return;

  send({ type: 'chat', text });
  send({ type: 'typing', isTyping: false });
  clearTimeout(state.typingTimer);
  els.chatInput.value = '';
});

els.chatInput.addEventListener('input', () => {
  send({ type: 'typing', isTyping: true });
  clearTimeout(state.typingTimer);
  state.typingTimer = setTimeout(() => {
    send({ type: 'typing', isTyping: false });
  }, 1200);
});

els.taskForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = els.taskInput.value.trim();
  if (!text) return;

  send({ type: 'task:add', text });
  els.taskInput.value = '';
});

connect();
