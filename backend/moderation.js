const { getFirestoreInstance } = require("./push");

const REPORT_BLOCK_THRESHOLD = 5;
const ADMIN_EMAIL = "amitjangra2004@gmail.com";

function getBlockedMessage() {
  return `Your account and device IP have been blocked after receiving ${REPORT_BLOCK_THRESHOLD} reports. Contact the administrator at ${ADMIN_EMAIL} to unblock or continue.`;
}

function normalizeIp(raw) {
  if (!raw) return "";
  let ip = String(raw).split(",")[0].trim();
  if (ip.startsWith("::ffff:")) {
    ip = ip.slice(7);
  }
  return ip;
}

function ipToDocId(ip) {
  return normalizeIp(ip).replace(/[^a-zA-Z0-9_-]/g, "_");
}

function extractClientIp(source) {
  if (!source) return "";
  const headers = source.handshake?.headers || source.headers || {};
  const forwarded = headers["x-forwarded-for"] || headers["x-real-ip"];
  if (forwarded) return normalizeIp(forwarded);

  const addr =
    source.handshake?.address ||
    source.socket?.remoteAddress ||
    source.connection?.remoteAddress ||
    source.ip ||
    "";
  return normalizeIp(addr);
}

function createModerationStore() {
  const reportCounts = new Map(); // userId -> number
  const blockedUsers = new Map(); // userId -> { userId, ip, count, blockedAt, reason }
  const blockedIps = new Map(); // ip -> { userId, ip, count, blockedAt, reason }
  let hydrated = false;

  async function hydrateFromFirestore() {
    if (hydrated) return;
    const firestore = getFirestoreInstance();
    if (!firestore) return;
    hydrated = true;

    try {
      const [countsSnap, usersSnap, ipsSnap] = await Promise.all([
        firestore.collection("report_counts").get(),
        firestore.collection("blocked_users").get(),
        firestore.collection("blocked_ips").get(),
      ]);

      countsSnap.forEach((doc) => {
        const data = doc.data();
        if (doc.id && typeof data?.count === "number") {
          reportCounts.set(doc.id, data.count);
        }
      });

      usersSnap.forEach((doc) => {
        const data = doc.data();
        if (doc.id && data) {
          blockedUsers.set(doc.id, data);
          if (data.ip) blockedIps.set(normalizeIp(data.ip), data);
        }
      });

      ipsSnap.forEach((doc) => {
        const data = doc.data();
        if (data?.ip) {
          blockedIps.set(normalizeIp(data.ip), data);
        }
      });

      console.log(
        `Moderation loaded: ${blockedUsers.size} blocked users, ${blockedIps.size} blocked IPs`
      );
    } catch (err) {
      hydrated = false;
      console.error("Failed to hydrate moderation state from Firestore:", err.message);
    }
  }

  async function isBlocked({ userId, ip } = {}) {
    await hydrateFromFirestore();
    const cleanUser = userId ? String(userId).trim() : "";
    const cleanIp = normalizeIp(ip);

    if (cleanUser && blockedUsers.has(cleanUser)) {
      return {
        blocked: true,
        reason: "user_reported",
        adminEmail: ADMIN_EMAIL,
        message: getBlockedMessage(),
      };
    }

    if (cleanIp && blockedIps.has(cleanIp)) {
      return {
        blocked: true,
        reason: "ip_blocked",
        adminEmail: ADMIN_EMAIL,
        message: getBlockedMessage(),
      };
    }

    // Double-check Firestore in case an admin manually added/removed a block
    const firestore = getFirestoreInstance();
    if (firestore) {
      try {
        if (cleanUser) {
          const snap = await firestore.collection("blocked_users").doc(cleanUser).get();
          if (snap.exists) {
            const data = snap.data() || { userId: cleanUser };
            blockedUsers.set(cleanUser, data);
            return {
              blocked: true,
              reason: "user_reported",
              adminEmail: ADMIN_EMAIL,
              message: getBlockedMessage(),
            };
          }
        }
        if (cleanIp) {
          const ipSnap = await firestore.collection("blocked_ips").doc(ipToDocId(cleanIp)).get();
          if (ipSnap.exists) {
            const data = ipSnap.data() || { ip: cleanIp };
            blockedIps.set(cleanIp, data);
            return {
              blocked: true,
              reason: "ip_blocked",
              adminEmail: ADMIN_EMAIL,
              message: getBlockedMessage(),
            };
          }
        }
      } catch (_) {
        // Use cached state if Firestore read temporarily fails
      }
    }

    return {
      blocked: false,
      adminEmail: ADMIN_EMAIL,
      message: null,
    };
  }

  async function recordReport({
    reporterId,
    reportedUserId,
    reportedUserName = null,
    reportedIp = "",
    callType = "audio",
    reason = "Inappropriate behavior",
  } = {}) {
    await hydrateFromFirestore();

    const cleanReporter = reporterId ? String(reporterId).trim() : "";
    const cleanTarget = reportedUserId ? String(reportedUserId).trim() : "";
    const cleanIp = normalizeIp(reportedIp);
    const cleanReason = String(reason || "Inappropriate behavior").trim().slice(0, 200);
    const cleanCallType = callType === "video" ? "video" : "audio";
    const now = Date.now();

    if (!cleanTarget) {
      return { ok: false, error: "Invalid user to report" };
    }
    if (cleanReporter && cleanReporter === cleanTarget) {
      return { ok: false, error: "You cannot report yourself" };
    }

    const nextCount = (reportCounts.get(cleanTarget) || 0) + 1;
    reportCounts.set(cleanTarget, nextCount);

    const shouldBlock = nextCount >= REPORT_BLOCK_THRESHOLD;
    let blockRecord = null;
    if (shouldBlock) {
      blockRecord = {
        userId: cleanTarget,
        ip: cleanIp || null,
        count: nextCount,
        blockedAt: now,
        reason: `Reached ${REPORT_BLOCK_THRESHOLD} reports`,
        adminEmail: ADMIN_EMAIL,
      };
      blockedUsers.set(cleanTarget, blockRecord);
      if (cleanIp) {
        blockedIps.set(cleanIp, blockRecord);
      }
    }

    // Persist every report, running count, and block record to Firebase Firestore
    const firestore = getFirestoreInstance();
    if (firestore) {
      try {
        await firestore.collection("reports").add({
          reporterId: cleanReporter || "unknown",
          reportedUserId: cleanTarget,
          reportedUserName: reportedUserName || cleanTarget,
          reportedIp: cleanIp || null,
          callType: cleanCallType,
          reason: cleanReason,
          reportNumber: nextCount,
          createdAt: now,
        });

        await firestore.collection("report_counts").doc(cleanTarget).set(
          {
            userId: cleanTarget,
            count: nextCount,
            lastReportedAt: now,
            lastIp: cleanIp || null,
          },
          { merge: true }
        );

        if (shouldBlock && blockRecord) {
          await firestore.collection("blocked_users").doc(cleanTarget).set(blockRecord, { merge: true });
          if (cleanIp) {
            await firestore
              .collection("blocked_ips")
              .doc(ipToDocId(cleanIp))
              .set(blockRecord, { merge: true });
          }
        }
      } catch (err) {
        console.error("Failed to persist report to Firestore:", err.message);
      }
    }

    const remaining = Math.max(0, REPORT_BLOCK_THRESHOLD - nextCount);

    return {
      ok: true,
      reportedUserId: cleanTarget,
      reportedIp: cleanIp || null,
      count: nextCount,
      remaining,
      threshold: REPORT_BLOCK_THRESHOLD,
      blockedNow: shouldBlock,
      reason: cleanReason,
      adminEmail: ADMIN_EMAIL,
      message: shouldBlock
        ? "Report submitted. This user has reached 5 reports and has been blocked."
        : "Report submitted successfully. Thank you for helping keep DialBridge safe.",
      warningMessage: shouldBlock
        ? getBlockedMessage()
        : `Warning: You have been reported (${cleanReason}). You have ${remaining} ${remaining === 1 ? "report" : "reports"} left. If you are reported ${REPORT_BLOCK_THRESHOLD} times, you will be blocked by the platform. Beware and be careful!`,
    };
  }

  async function getModerationOverview() {
    await hydrateFromFirestore();

    const blockedMap = new Map();
    for (const [uid, data] of blockedUsers.entries()) {
      blockedMap.set(uid, { ...data, userId: uid });
    }
    for (const [ip, data] of blockedIps.entries()) {
      const key = data?.userId || `ip:${ip}`;
      if (!blockedMap.has(key)) {
        blockedMap.set(key, { ...data, ip });
      }
    }

    const counts = [];
    for (const [userId, count] of reportCounts.entries()) {
      counts.push({ userId, count });
    }
    counts.sort((a, b) => b.count - a.count);

    let recentReports = [];
    const firestore = getFirestoreInstance();
    if (firestore) {
      try {
        const snap = await firestore
          .collection("reports")
          .orderBy("createdAt", "desc")
          .limit(50)
          .get();
        recentReports = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
      } catch (err) {
        console.error("Failed to fetch recent reports:", err.message);
      }
    }

    const blockedList = Array.from(blockedMap.values()).sort(
      (a, b) => (b.blockedAt || 0) - (a.blockedAt || 0)
    );

    return {
      threshold: REPORT_BLOCK_THRESHOLD,
      adminEmail: ADMIN_EMAIL,
      blockedList,
      reportCounts: counts,
      recentReports,
    };
  }

  async function unblockUserAndIp({ userId, ip } = {}) {
    await hydrateFromFirestore();
    const cleanUser = userId ? String(userId).trim() : "";
    let cleanIp = normalizeIp(ip);

    if (!cleanUser && !cleanIp) {
      return { ok: false, error: "Provide a userId or IP address to unblock" };
    }

    // Look up associated IP/userId so both are unblocked together
    if (cleanUser && blockedUsers.has(cleanUser) && !cleanIp) {
      cleanIp = normalizeIp(blockedUsers.get(cleanUser)?.ip);
    }
    if (cleanUser) {
      blockedUsers.delete(cleanUser);
      reportCounts.delete(cleanUser);
    }
    if (cleanIp) {
      blockedIps.delete(cleanIp);
      for (const [uid, data] of blockedUsers.entries()) {
        if (normalizeIp(data?.ip) === cleanIp) {
          blockedUsers.delete(uid);
          reportCounts.delete(uid);
        }
      }
    }

    const firestore = getFirestoreInstance();
    if (firestore) {
      try {
        if (cleanUser) {
          await firestore.collection("blocked_users").doc(cleanUser).delete();
          await firestore.collection("report_counts").doc(cleanUser).delete();
        }
        if (cleanIp) {
          await firestore.collection("blocked_ips").doc(ipToDocId(cleanIp)).delete();
        }
      } catch (err) {
        console.error("Failed to remove block from Firestore:", err.message);
        return { ok: false, error: `Firestore error: ${err.message}` };
      }
    }

    return {
      ok: true,
      unblockedUserId: cleanUser || null,
      unblockedIp: cleanIp || null,
    };
  }

  return {
    REPORT_BLOCK_THRESHOLD,
    ADMIN_EMAIL,
    getBlockedMessage,
    hydrateFromFirestore,
    isBlocked,
    recordReport,
    getModerationOverview,
    unblockUserAndIp,
  };
}

module.exports = {
  REPORT_BLOCK_THRESHOLD,
  ADMIN_EMAIL,
  normalizeIp,
  extractClientIp,
  createModerationStore,
};
