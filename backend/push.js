let messaging = null;
let firestore = null;
let initAttempted = false;
let initError = null;
let configuredProjectId = null;

// Zero-secret runtime telemetry for /push-status
const telemetry = {
  lastRegisterAt: null,
  lastRegisterError: null,
  lastPushAt: null,
  lastPushResult: null,
  lastPushError: null,
  lastPushTargetHasToken: null,
  totalTokensSaved: 0,
  totalPushesAttempted: 0,
  totalPushesSent: 0,
};

function initPushIfConfigured() {
  if (initAttempted) return;
  initAttempted = true;

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw || !raw.trim()) {
    console.log("FCM push disabled: FIREBASE_SERVICE_ACCOUNT_JSON env var not set");
    return;
  }

  try {
    const { initializeApp, getApps, cert } = require("firebase-admin/app");
    const { getMessaging } = require("firebase-admin/messaging");
    const { getFirestore } = require("firebase-admin/firestore");

    const serviceAccount = JSON.parse(raw);
    if (typeof serviceAccount.private_key === "string") {
      serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, "\n");
    }

    const app = getApps().length
      ? getApps()[0]
      : initializeApp({
          credential: cert(serviceAccount),
        });

    messaging = getMessaging(app);
    firestore = getFirestore(app);
    configuredProjectId = serviceAccount.project_id || null;
    initError = null;
    console.log("FCM push initialized for project:", configuredProjectId);
  } catch (err) {
    initError = err.message;
    console.error("Failed to initialize Firebase Admin for FCM:", err.message);
  }
}

function isPushConfigured() {
  initPushIfConfigured();
  return Boolean(messaging);
}

async function getPushDiagnostics() {
  initPushIfConfigured();
  let firestoreTokenCount = null;
  let firestoreError = null;

  if (firestore) {
    try {
      const snap = await firestore.collection("fcm_tokens").count().get();
      firestoreTokenCount = snap.data().count;
    } catch (err) {
      firestoreError = err.message;
    }
  }

  return {
    fcmEnabled: Boolean(messaging),
    hasEnvVar: Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()),
    projectId: configuredProjectId,
    error: initError,
    firestoreTokenCount,
    firestoreError,
    telemetry: { ...telemetry },
  };
}

async function saveFcmToken(phone, token) {
  initPushIfConfigured();
  if (!phone || !token) return;
  telemetry.lastRegisterAt = new Date().toISOString();
  telemetry.totalTokensSaved += 1;

  if (!firestore) return;
  try {
    await firestore.collection("fcm_tokens").doc(phone).set(
      {
        token,
        updatedAt: Date.now(),
      },
      { merge: true }
    );
    telemetry.lastRegisterError = null;
    console.log(`FCM token saved for ${phone}`);
  } catch (err) {
    telemetry.lastRegisterError = err.message;
    console.error("Failed to persist FCM token:", err.message);
  }
}

async function deleteFcmToken(phone) {
  initPushIfConfigured();
  if (!firestore || !phone) return;
  try {
    await firestore.collection("fcm_tokens").doc(phone).delete();
  } catch (err) {
    console.error("Failed to delete stale FCM token:", err.message);
  }
}

async function getStoredFcmToken(phone) {
  initPushIfConfigured();
  if (!firestore || !phone) return null;
  try {
    const snap = await firestore.collection("fcm_tokens").doc(phone).get();
    if (!snap.exists) return null;
    return snap.data()?.token || null;
  } catch (err) {
    telemetry.lastPushError = `firestore_read: ${err.message}`;
    console.error("Failed to read FCM token:", err.message);
    return null;
  }
}

async function sendIncomingCallPush({ token, to, from, fromName, isRandom = false, callType = "audio" }) {
  initPushIfConfigured();
  telemetry.lastPushAt = new Date().toISOString();
  telemetry.totalPushesAttempted += 1;

  if (!messaging || !to) {
    telemetry.lastPushResult = "skipped_not_configured";
    telemetry.lastPushTargetHasToken = false;
    return false;
  }

  const targetToken = token || (await getStoredFcmToken(to));
  if (!targetToken) {
    telemetry.lastPushResult = "skipped_no_token";
    telemetry.lastPushTargetHasToken = false;
    console.warn(`FCM push skipped for ${to}: no registered device token`);
    return false;
  }

  telemetry.lastPushTargetHasToken = true;
  const safeCallType = callType === "video" ? "video" : "audio";

  try {
    await messaging.send({
      token: targetToken,
      android: {
        priority: "high",
        ttl: 30 * 1000,
      },
      data: {
        type: "incoming_call",
        callerId: String(from || ""),
        callerName: String(fromName || ""),
        calleeId: String(to || ""),
        isRandom: isRandom ? "true" : "false",
        callType: safeCallType,
        ts: String(Date.now()),
      },
    });
    telemetry.lastPushResult = "sent";
    telemetry.lastPushError = null;
    telemetry.totalPushesSent += 1;
    console.log(`FCM incoming call push sent to ${to}`);
    return true;
  } catch (err) {
    telemetry.lastPushResult = "failed";
    telemetry.lastPushError = `${err.code || "error"}: ${err.message}`;
    console.error(`FCM incoming call push failed for ${to}:`, err.code || err.message);
    if (
      err.code === "messaging/registration-token-not-registered" ||
      err.code === "messaging/invalid-registration-token"
    ) {
      await deleteFcmToken(to);
    }
    return false;
  }
}

async function listRegisteredTokenPhones() {
  initPushIfConfigured();
  if (!firestore) return [];
  try {
    const snap = await firestore.collection("fcm_tokens").select().get();
    return snap.docs.map((doc) => doc.id).filter(Boolean);
  } catch (err) {
    console.error("Failed to list registered FCM token phones:", err.message);
    return [];
  }
}

async function sendCancelCallPush({ token, to, callerId }) {
  initPushIfConfigured();
  if (!messaging || !to) return false;

  const targetToken = token || (await getStoredFcmToken(to));
  if (!targetToken) return false;

  try {
    await messaging.send({
      token: targetToken,
      android: {
        priority: "high",
        ttl: 15 * 1000,
      },
      data: {
        type: "cancel_call",
        callerId: String(callerId || ""),
        ts: String(Date.now()),
      },
    });
    console.log(`FCM cancel_call push sent to ${to}`);
    return true;
  } catch (err) {
    console.error(`FCM cancel_call push failed for ${to}:`, err.code || err.message);
    return false;
  }
}

function getFirestoreInstance() {
  initPushIfConfigured();
  return firestore;
}

module.exports = {
  initPushIfConfigured,
  isPushConfigured,
  getFirestoreInstance,
  getPushDiagnostics,
  saveFcmToken,
  deleteFcmToken,
  getStoredFcmToken,
  listRegisteredTokenPhones,
  sendIncomingCallPush,
  sendCancelCallPush,
};
