# DialBridge

DialBridge is a real-time internet voice calling application built with **WebRTC**, **Socket.IO**, and **Firebase** (`dialbridge-app`). It runs as a Progressive Web App (PWA) and is packaged for Android using **Capacitor** (`v1.1.0`).

---

## Features

- **Phone Number Login (Dev Mode)** — Sign in with a 10-digit (`+91`) phone number using OTP verification (`123456` in development mode).
- **Single Active Session** — Logging in on a second device (app or web) with the same number immediately logs out the previous session via Socket.IO `force-logout` (with Firebase RTDB as secondary sync).
- **Live Online Users Counter** — Real-time online/available user badge in the app header synced over Socket.IO.
- **Random Call** — Connect to a random online, non-busy user straight from the dialpad action bar.
- **WebRTC Audio Calling** — Peer-to-peer voice calls with STUN/TURN relay fallback and ICE candidate queuing.
- **In-Call Controls** — Mute/unmute (with remote mute indicator), speaker toggle (where supported), call duration timer, and hang-up controls.
- **Dialpad with Keyboard Support** — Touch and physical keyboard input (`0-9`, `*`, `#`, `Enter` to call, `Backspace` or hold-to-clear).
- **Call History** — Real-time incoming/outgoing call logs stored in Cloud Firestore with tap-to-redial.
- **PWA & Offline Support** — Installable web app with a service worker and offline fallback page.
- **Android App & Remote Update Check** — Packaged with Capacitor (`DialBridge.apk`). Installed Android apps check `https://dialbridge.onrender.com/version.json` with semver comparison and prompt when a newer version is available.

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | HTML5, CSS3, Vanilla JS (ES Modules), WebRTC, Socket.IO Client, Service Worker |
| **Backend** | Node.js, Express 5, Socket.IO 4, CORS |
| **Database & Presence** | Firebase (`dialbridge-app`) — Realtime Database (status & sessions), Cloud Firestore (call logs) |
| **Mobile** | Capacitor 8 (Android; `com.dialbridge.app`, minSdk 24, targetSdk 36) |
| **Testing** | Node built-in test runner (`node:test`), `socket.io-client`, JUnit (Android) |

---

## Project Structure

```text
DialBridge/
├── android/                  # Capacitor Android project (outputs DialBridge.apk)
│   └── app/google-services.json  # Local only (gitignored)
├── backend/
│   ├── index.js              # Express static server, /health endpoint, createServer()
│   ├── signaling.js          # Socket.IO signaling, single-session kick, online count, random call
│   └── package.json          # Backend dependencies (express, cors, socket.io)
├── frontend/
│   ├── apk/DialBridge.apk    # Downloadable Android APK
│   ├── css/style.css         # App styles & animations
│   ├── icons/                # App & PWA icons
│   ├── js/
│   │   ├── app.js            # Entry point, service worker registration, update check
│   │   ├── auth.js           # Login, session guard, presence, Socket.IO setup
│   │   ├── call.js           # Call initiation, random call, accept/reject/end, mute/speaker
│   │   ├── config.js         # STUN/TURN ICE server configuration
│   │   ├── dialpad.js        # Dialpad UI & keyboard handling
│   │   ├── firebase.js       # Firebase client initialization (dialbridge-app)
│   │   ├── history.js        # Firestore call history listener & redial
│   │   ├── socket.js         # Socket.IO event handlers
│   │   ├── state.js          # Shared client state & safe session ID generator
│   │   ├── storage.js        # Local storage wrapper
│   │   ├── timer.js          # Call duration timer
│   │   ├── ui.js             # Tab switching, online badge, call screen UI helpers
│   │   ├── update.js         # Remote semver APK update checker (Android only)
│   │   ├── version.js        # Current app version
│   │   └── webrtc.js         # RTCPeerConnection lifecycle & cleanup
│   ├── index.html            # Main web app page
│   ├── manifest.json         # PWA manifest
│   ├── offline.html          # Offline fallback page
│   ├── service-worker.js     # Cache & fetch handler (bypasses version.json)
│   └── version.json          # Remote version metadata for APK updates
├── tests/
│   ├── unit.test.js          # Unit tests + module connectivity & project integrity checks
│   └── integration.test.js   # HTTP & Socket.IO end-to-end integration tests
├── capacitor.config.json     # Capacitor configuration
├── package.json              # Root scripts (start, sync:android, test)
└── resources/                # App icon source assets
```

---

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) (v18+ recommended)
- [npm](https://www.npmjs.com/)
- A Firebase project (`dialbridge-app`) with **Cloud Firestore** and **Realtime Database** enabled
- [Android Studio](https://developer.android.com/studio) (optional, for building the Android APK)

### 1. Install dependencies

```bash
npm install
cd backend && npm install && cd ..
```

### 2. Run the signaling server & web app

```bash
npm start
# or from backend/:
# cd backend && npm start
```

Open [http://localhost:5000](http://localhost:5000). Health check: [http://localhost:5000/health](http://localhost:5000/health).

> **Note:** `frontend/js/auth.js` connects Socket.IO to `https://dialbridge.onrender.com`. Change that URL to `http://localhost:5000` for fully local signaling tests.

### 3. Development Login

1. Enter any 10-digit phone number.
2. Enter the development OTP: **`123456`**.

---

## Testing

```bash
npm test              # Run all unit, integrity, and integration tests
npm run test:unit     # Run unit & module connectivity/integrity tests only
npm run test:integration  # Run HTTP & Socket.IO integration tests only
```

Android unit tests:

```powershell
cd android
.\gradlew.bat testDebugUnitTest --no-daemon
```

---

## Android Build (Capacitor)

Place your local `google-services.json` at `android/app/google-services.json` (gitignored), then:

```powershell
npm run sync:android
cd android
.\gradlew.bat assembleDebug --no-daemon
cd ..
Copy-Item android\app\build\outputs\apk\debug\DialBridge.apk frontend\apk\DialBridge.apk -Force
```

---

## Signaling Events (Socket.IO)

| Event | Direction | Description |
| --- | --- | --- |
| `register` | Client → Server | Registers `{ phone, sessionId }` (or legacy string `phone`). Kicks previous session for the same number. |
| `force-logout` | Server → Client | Sent to a previous session when the same phone logs in elsewhere. |
| `online-users-count` | Server → Client | Broadcasts `{ count, available }` whenever online or busy status changes. |
| `get-online-users` | Client → Server | Requests current online/available counts. |
| `call-user` | Client → Server | Initiates a direct call to the target user. |
| `random-call` | Client → Server | Matches caller with a random online, non-busy user. |
| `random-call-matched` | Server → Client | Notifies the caller of the matched peer. |
| `no-users-available` | Server → Client | Notifies the caller when no free online users are available. |
| `user-offline` | Server → Client | Notifies the caller if the target is not connected. |
| `call-ringing` | Server → Client | Notifies the caller that the receiver is being rung. |
| `incoming-call` | Server → Client | Prompts the receiver with `{ from, isRandom }`. |
| `call-accepted` | Bidirectional | Confirms the call was accepted and triggers WebRTC negotiation. |
| `call-rejected` | Bidirectional | Declines a call or reports `{ reason: "busy" }`. |
| `offer` / `answer` | Bidirectional | Exchanges WebRTC SDP session descriptions. |
| `ice-candidate` | Bidirectional | Exchanges WebRTC ICE candidates. |
| `mute-state-changed` / `remote-mute-state` | Bidirectional | Syncs microphone mute state indicator with the remote peer. |
| `end-call` / `call-ended` | Bidirectional | Terminates the active call on both peers and frees busy state. |

---

## License

This project is licensed under the **ISC** License.
