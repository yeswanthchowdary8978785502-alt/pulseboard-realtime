# PulseBoard

A simple, zero-dependency real-time team chat and shared task board built with **Node.js**, **WebSockets**, and **vanilla HTML/CSS/JS**.

## Features

- **Real-time Chat**: Instant messaging across rooms (`#general`, `#engineering`, `#random`)
- **Live Presence**: See who is online in each room in real time
- **Typing Indicators**: Shows when another user is typing
- **Shared Live Tasks**: Add, check off, and delete tasks synced immediately across all connected users
- **Zero External Dependencies**: Uses Node.js built-in `http`, `crypto`, and a lightweight RFC 6455 WebSocket implementation

## Project Structure

```text
├── lib/
│   └── ws.js            # Minimal RFC 6455 WebSocket server helper
├── public/
│   ├── index.html       # App layout and join modal
│   ├── styles.css       # Responsive dark theme styling
│   └── app.js           # Client-side WebSocket logic & DOM updates
├── tests/
│   └── server.test.js   # Automated HTTP + WebSocket integration tests
├── .gitignore
├── package.json
├── README.md
└── server.js            # HTTP static server + real-time room state
```

## Quick Start

Requires **Node.js 18+** (tested on Node 24).

```bash
npm start
```

Then open [http://localhost:3000](http://localhost:3000) in **two browser tabs** to see real-time sync in action.

## Run Tests

```bash
npm test
```

## Push to GitHub

```bash
git init
git add .
git commit -m "Initial commit: PulseBoard real-time chat and task board"
git branch -M main
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```
