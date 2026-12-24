# DialBridge

DialBridge is a real-time internet voice calling application built with **WebRTC**, **Socket.IO**, and **Firebase**. It runs as a Progressive Web App (PWA) and is packaged for Android using **Capacitor**.

---

## Features

- **Phone Number Login (Dev Mode)** — Sign in with a 10-digit (`+91`) phone number using OTP verification (`123456` in development mode).
- **WebRTC Audio Calling** — Peer-to-peer voice calls with STUN/TURN relay fallback and ICE candidate queuing.
- **Real-Time Signaling** — Instant call setup over Socket.IO (ringing, incoming call prompt, accept/decline, end call, and reconnect handling).
- **Presence & Single Active Session** — Tracks online/offline status and enforces one active device session per number using Firebase Realtime Database.
- **In-Call Controls** — Mute/unmute (with remote mute indicator), speaker toggle (where supported), call duration timer, and hang-up controls.
- **Dialpad with Keyboard Support** — Touch and physical keyboard input (`0-9`, `*`, `#`, `Enter` to call, `Backspace` or hold-to-clear).
- **Call History** — Real-time incoming/outgoing call logs stored in Cloud Firestore with tap-to-redial.
- **PWA & Offline Support** — Installable web app with a service worker and offline fallback page.
- **Android App & Update Check** — Packaged with Capacitor (`DialBridge.apk`) with an in-app version check against `frontend/version.json`.

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | HTML5, CSS3, Vanilla JS (ES Modules), WebRTC, Socket.IO Client, Service Worker |
| **Backend** | Node.js, Express 5, Socket.IO 4, CORS |
| **Database & Presence** | Firebase Realtime Database (status & sessions), Cloud Firestore (call logs) |
| **Mobile** | Capacitor 8 (Android; `com.dialbridge.app`, minSdk 24, targetSdk 36) |

---

## Project Structure

```text
DialBridge/
├── android/                  # Capacitor Android project (outputs DialBridge.apk)
├── backend/
│   ├── config/firebase.js    # Firebase Admin configuration
│   ├── index.js              # Express static server + Socket.IO signaling server
│   └── package.json          # Backend dependencies
├── frontend/
│   ├── apk/DialBridge.apk    # Downloadable Android APK
│   ├── css/style.css         # App styles
│   ├── icons/                # App & PWA icons
│   ├── js/
│   │   ├── app.js            # Entry point, service worker registration, update check
│   │   ├── auth.js           # Login, session guard, presence, Socket.IO setup
│   │   ├── call.js           # Call initiation, accept/reject/end, mute/speaker, logging
│   │   ├── config.js         # STUN/TURN ICE server configuration
│   │   ├── dialpad.js        # Dialpad UI & keyboard handling
│   │   ├── firebase.js       # Firebase client initialization
│   │   ├── history.js        # Firestore call history listener & redial
│   │   ├── socket.js         # Socket.IO event handlers
│   │   ├── state.js          # Shared client state
│   │   ├── storage.js        # Local storage wrapper
│   │   ├── timer.js          # Call duration timer
│   │   ├── ui.js             # Tab switching and call screen UI helpers
│   │   ├── update.js         # APK version update checker
│   │   ├── version.js        # Current app version
│   │   └── webrtc.js         # RTCPeerConnection lifecycle & cleanup
│   ├── index.html            # Main web app page
│   ├── manifest.json         # PWA manifest
│   ├── offline.html          # Offline fallback page
│   ├── service-worker.js     # Cache & fetch handler
│   └── version.json          # Remote version metadata for APK updates
├── capacitor.config.json     # Capacitor configuration
├── package.json              # Root dependencies & Capacitor scripts
└── resources/                # App icon source assets
```

---

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) (v18+ recommended)
- [npm](https://www.npmjs.com/)
- A Firebase project with **Realtime Database** and **Cloud Firestore** enabled
- [Android Studio](https://developer.android.com/studio) (optional, for building the Android APK)

### 1. Clone the repository

```bash
git clone https://github.com/24-amit/DialBridge.git
cd DialBridge
```

### 2. Install dependencies

```bash
# Root dependencies (Capacitor & tooling)
npm install

# Backend dependencies
cd backend
npm install
cd ..
```

### 3. Run the signaling server & web app

The backend serves the `frontend/` directory and hosts the Socket.IO signaling server on port `5000`.

```bash
cd backend
npm start
```

Then open [http://localhost:5000](http://localhost:5000) in your browser.

> **Note:** `frontend/js/auth.js` currently connects the Socket.IO client to `https://dialbridge.onrender.com`. For fully local signaling tests, point that URL to `http://localhost:5000`.

### 4. Development Login

1. Enter any 10-digit phone number.
2. Enter the development OTP: **`123456`**.
3. Open a second browser/device and sign in with a different 10-digit number to place a call.

---

## Android Build (Capacitor)

To sync web assets and open the project in Android Studio:

```bash
npx cap sync android
npx cap open android
```

Or build the APK directly from Gradle:

```bash
cd android
./gradlew assembleDebug
```

On Windows PowerShell:

```powershell
cd android
.\gradlew.bat assembleDebug
```

### Android Permissions

Configured in `android/app/src/main/AndroidManifest.xml`:

- `INTERNET`
- `RECORD_AUDIO`
- `CAMERA`
- `MODIFY_AUDIO_SETTINGS`

---

## Signaling Events (Socket.IO)

| Event | Direction | Description |
| --- | --- | --- |
| `register` | Client → Server | Registers a phone number with the active socket ID. |
| `call-user` | Client → Server | Initiates a call to the target user. |
| `user-offline` | Server → Client | Notifies the caller if the target is not connected. |
| `call-ringing` | Server → Client | Notifies the caller that the receiver is being rung. |
| `incoming-call` | Server → Client | Prompts the receiver with caller information. |
| `call-accepted` | Bidirectional | Confirms the call was accepted and triggers WebRTC negotiation. |
| `offer` / `answer` | Bidirectional | Exchanges WebRTC SDP session descriptions. |
| `ice-candidate` | Bidirectional | Exchanges WebRTC ICE candidates. |
| `mute-state-changed` / `remote-mute-state` | Bidirectional | Syncs microphone mute state indicator with the remote peer. |
| `end-call` / `call-ended` | Bidirectional | Terminates the active call on both peers. |

---

## Download APK

The pre-built Android APK is located at [`frontend/apk/DialBridge.apk`](frontend/apk/DialBridge.apk) and can also be downloaded directly from the login screen of the web app.

---

## License

This project is licensed under the **ISC** License.
