let messaging = null;
let firestore = null;
let initAttempted = false;
let initError = null;
let configuredProjectId = null;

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

function getPushDiagnostics() {
  initPushIfConfigured();
  return {
    fcmEnabled: Boolean(messaging),
    hasEnvVar: Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()),
    projectId: configuredProjectId,
    error: initError,
  };
}

async function saveFcmToken(phone, token) {
  initPushIfConfigured();
  if (!firestore || !phone || !token) return;
  try {
    await firestore.collection("fcm_tokens").doc(phone).set(
      {
        token,
        updatedAt: Date.now(),
      },
      { merge: true }
    );
  } catch (err) {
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
    console.error("Failed to read FCM token:", err.message);
    return null;
  }
}

async function sendIncomingCallPush({ token, to, from, fromName, isRandom = false }) {
  initPushIfConfigured();
  if (!messaging || !to) return false;

  const targetToken = token || (await getStoredFcmToken(to));
  if (!targetToken) {
    console.warn(`FCM push skipped for ${to}: no registered device token`);
    return false;
  }

  try {
    await messaging.send({
      token: targetToken,
      android: {
        priority: "high",
        ttl: 30 * 1000,
      },
      data: {
        type: "incoming_call",
        from: String(from || ""),
        fromName: String(fromName || ""),
        isRandom: isRandom ? "true" : "false",
        ts: String(Date.now()),
      },
    });
    console.log(`FCM incoming call push sent to ${to}`);
    return true;
  } catch (err) {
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

module.exports = {
  initPushIfConfigured,
  isPushConfigured,
  getPushDiagnostics,
  saveFcmToken,
  getStoredFcmToken,
  sendIncomingCallPush,
};
