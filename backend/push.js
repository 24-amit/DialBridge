let messaging = null;
let firestore = null;
let initAttempted = false;

function initPushIfConfigured() {
  if (initAttempted) return;
  initAttempted = true;

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw || !raw.trim()) {
    console.log("FCM push disabled: FIREBASE_SERVICE_ACCOUNT_JSON env var not set");
    return;
  }

  try {
    const admin = require("firebase-admin");
    const serviceAccount = JSON.parse(raw);

    if (!admin.apps.length) {
      admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
      });
    }

    messaging = admin.messaging();
    firestore = admin.firestore();
    console.log("FCM push initialized for project:", serviceAccount.project_id);
  } catch (err) {
    console.error("Failed to initialize Firebase Admin for FCM:", err.message);
  }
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
  if (!targetToken) return false;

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
    return true;
  } catch (err) {
    console.error("FCM incoming call push failed:", err.message);
    return false;
  }
}

module.exports = {
  initPushIfConfigured,
  saveFcmToken,
  getStoredFcmToken,
  sendIncomingCallPush,
};
