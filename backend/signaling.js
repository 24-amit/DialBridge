function normalizeRegisterPayload(payload) {
  const phone =
    typeof payload === "string" ? payload.trim() : payload?.phone?.trim() || "";
  const sessionId =
    typeof payload === "object" && payload !== null ? payload.sessionId || null : null;
  const displayName =
    typeof payload === "object" && payload !== null && payload.displayName
      ? String(payload.displayName).trim()
      : null;
  const deviceId =
    typeof payload === "object" && payload !== null && payload.deviceId
      ? String(payload.deviceId).trim()
      : null;
  return { phone, sessionId, displayName, deviceId };
}

function pickRandomCandidate(candidates, rng = Math.random) {
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return null;
  }
  const index = Math.floor(rng() * candidates.length);
  return candidates[Math.min(index, candidates.length - 1)];
}

const MAX_MISSED_PER_USER = 20;
const MISSED_TTL_MS = 24 * 60 * 60 * 1000;

const {
  isPushConfigured,
  saveFcmToken,
  deleteFcmToken,
  sendIncomingCallPush,
  sendCancelCallPush,
} = require("./push");
const {
  extractClientIp,
  createModerationStore,
} = require("./moderation");

const PENDING_CALL_TTL_MS = 30 * 1000;

function attachSignaling(io) {
  const onlineUsers = new Map();
  const signedInUsers = new Set();
  const pendingMissedCalls = new Map();
  const fcmTokens = new Map();
  const pendingIncomingCalls = new Map();
  const userIps = new Map();
  const userDevices = new Map();
  const moderation = createModerationStore();

  moderation.hydrateFromFirestore().catch(() => {});

  function clearPendingIncomingCall(to) {
    const pending = pendingIncomingCalls.get(to);
    if (!pending) return null;
    clearTimeout(pending.timer);
    pendingIncomingCalls.delete(to);
    return pending;
  }

  function deliverPendingIncomingCall(phone, receiverSock) {
    const pending = pendingIncomingCalls.get(phone);
    if (!pending) return;

    if (Date.now() - pending.ts > PENDING_CALL_TTL_MS) {
      clearPendingIncomingCall(phone);
      return;
    }

    const callerSock = io.sockets.sockets.get(pending.callerSocketId);
    if (!callerSock || callerSock.data.peerPhone !== phone) {
      clearPendingIncomingCall(phone);
      return;
    }

    clearPendingIncomingCall(phone);
    setCallBusy(callerSock, pending.from, receiverSock, phone, "RINGING", pending.isRandom, pending.callType);
    broadcastOnlineCount();

    receiverSock.emit("incoming-call", {
      from: pending.from,
      fromName: pending.fromName,
      isRandom: Boolean(pending.isRandom),
      callType: pending.callType || "audio",
    });
  }

  function queueMissedCall(to, entry) {
    if (!to || !entry?.from || to === entry.from) return;
    const now = Date.now();
    const existing = (pendingMissedCalls.get(to) || []).filter(
      (item) => now - item.ts < MISSED_TTL_MS
    );
    existing.push({
      from: entry.from,
      fromName: entry.fromName || null,
      isRandom: Boolean(entry.isRandom),
      callType: entry.callType === "video" ? "video" : "audio",
      ts: entry.ts || now,
    });
    if (existing.length > MAX_MISSED_PER_USER) {
      existing.splice(0, existing.length - MAX_MISSED_PER_USER);
    }
    pendingMissedCalls.set(to, existing);
  }

  function flushMissedCalls(phone, socket) {
    const now = Date.now();
    const queued = (pendingMissedCalls.get(phone) || []).filter(
      (item) => now - item.ts < MISSED_TTL_MS
    );
    pendingMissedCalls.delete(phone);
    if (queued.length > 0) {
      socket.emit("missed-calls", queued);
    }
  }

  function pruneAndGetOnlineEntries() {
    const entries = [];
    for (const [phone, socketId] of onlineUsers.entries()) {
      const sock = io.sockets.sockets.get(socketId);
      if (!sock) {
        onlineUsers.delete(phone);
        continue;
      }
      entries.push({ phone, socket: sock });
    }
    return entries;
  }

  function getOnlineStats() {
    const entries = pruneAndGetOnlineEntries();
    const count = entries.length;
    const available = entries.filter(({ socket }) => !socket.data.busy).length;
    const livePhones = new Set(entries.map(({ phone }) => phone));
    let wakingCount = 0;
    for (const phone of pendingIncomingCalls.keys()) {
      if (!livePhones.has(phone)) {
        wakingCount += 1;
      }
    }
    const signedInSet = new Set(signedInUsers);
    for (const phone of livePhones) {
      signedInSet.add(phone);
    }
    const signedInCount = signedInSet.size;
    return { count, available, signedInCount, wakingCount };
  }

  function broadcastOnlineCount() {
    io.emit("online-users-count", getOnlineStats());
  }

  function setCallBusy(socketA, phoneA, socketB, phoneB, peerState = "RINGING", isRandom = false, callType = "audio") {
    const safeType = callType === "video" ? "video" : "audio";
    if (socketA) {
      socketA.data.busy = true;
      socketA.data.peerPhone = phoneB || null;
      socketA.data.role = "caller";
      socketA.data.peerState = peerState;
      socketA.data.isRandom = Boolean(isRandom);
      socketA.data.callType = safeType;
      socketA.data.reportedThisCall = false;
    }
    if (socketB) {
      socketB.data.busy = true;
      socketB.data.peerPhone = phoneA || null;
      socketB.data.role = "callee";
      socketB.data.peerState = peerState;
      socketB.data.isRandom = Boolean(isRandom);
      socketB.data.callType = safeType;
      socketB.data.reportedThisCall = false;
    }
  }

  function clearCallPair(phone, sock, notifyPeer = false) {
    const peerPhone = sock?.data?.peerPhone || null;

    if (sock) {
      sock.data.busy = false;
      sock.data.peerPhone = null;
      sock.data.role = null;
      sock.data.peerState = null;
      sock.data.isRandom = false;
      sock.data.callType = "audio";
      sock.data.reportedThisCall = false;
    }

    if (peerPhone) {
      const peerSocketId = onlineUsers.get(peerPhone);
      const peerSock = peerSocketId ? io.sockets.sockets.get(peerSocketId) : null;
      if (peerSock && peerSock.data.peerPhone === phone) {
        peerSock.data.busy = false;
        peerSock.data.peerPhone = null;
        if (notifyPeer) {
          peerSock.emit("call-ended");
        }
      }
    }
  }

  function disconnectBlockedTarget(blockedUserId, blockedDeviceId, payload) {
    for (const [, sock] of io.sockets.sockets.entries()) {
      const sockPhone = sock.data.phone;
      const sockDevice = sock.data.deviceId;
      // Only disconnect the exact blocked user or their exact blocked device — never innocent users on shared Wi-Fi
      const matchesUser = blockedUserId && sockPhone === blockedUserId;
      const matchesDevice = blockedDeviceId && sockDevice === blockedDeviceId;
      if (!matchesUser && !matchesDevice) continue;

      if (sockPhone) {
        clearPendingIncomingCall(sockPhone);
        clearCallPair(sockPhone, sock, true);
        if (onlineUsers.get(sockPhone) === sock.id) {
          onlineUsers.delete(sockPhone);
        }
        signedInUsers.delete(sockPhone);
        fcmTokens.delete(sockPhone);
        deleteFcmToken(sockPhone).catch(() => {});
      }

      sock.emit("user-blocked", payload);
      setTimeout(() => {
        sock.disconnect(true);
      }, 150);
    }
    broadcastOnlineCount();
  }

  io.on("connection", (socket) => {
    const connIp = extractClientIp(socket);
    socket.data.clientIp = connIp;
    socket.emit("online-users-count", getOnlineStats());

    socket.on("register", async (payload) => {
      const { phone, sessionId, displayName, deviceId } = normalizeRegisterPayload(payload);
      if (!phone) return;

      const clientIp = socket.data.clientIp || extractClientIp(socket);
      const blockStatus = await moderation.isBlocked({
        userId: phone,
        deviceId,
        ip: clientIp,
      });
      if (blockStatus.blocked) {
        socket.emit("user-blocked", {
          message: blockStatus.message,
          adminEmail: blockStatus.adminEmail,
          reason: blockStatus.reason,
        });
        setTimeout(() => {
          socket.disconnect(true);
        }, 150);
        return;
      }

      if (!socket.connected) return;

      // Clean up if this socket previously registered a different phone number
      if (socket.data.phone && socket.data.phone !== phone) {
        const prevPhone = socket.data.phone;
        clearCallPair(prevPhone, socket, true);
        if (onlineUsers.get(prevPhone) === socket.id) {
          onlineUsers.delete(prevPhone);
        }
      }

      // Single active session: kick any previous socket registered for the same number
      const existingSocketId = onlineUsers.get(phone);
      if (existingSocketId && existingSocketId !== socket.id) {
        const oldSocket = io.sockets.sockets.get(existingSocketId);
        if (oldSocket) {
          const isDifferentSession =
            !sessionId ||
            !oldSocket.data.sessionId ||
            oldSocket.data.sessionId !== sessionId;

          if (isDifferentSession) {
            oldSocket.data.kicked = true;
            clearCallPair(phone, oldSocket, true);
            oldSocket.emit("force-logout", {
              reason: "Your account was opened on another device",
            });
            setTimeout(() => {
              oldSocket.disconnect(true);
            }, 150);
          }
        }
      }

      socket.data.phone = phone;
      socket.data.sessionId = sessionId;
      socket.data.displayName = displayName || null;
      socket.data.deviceId = deviceId || null;
      socket.data.busy = false;
      socket.data.peerPhone = null;
      socket.data.reportedThisCall = false;
      if (clientIp) {
        userIps.set(phone, clientIp);
      }
      if (deviceId) {
        userDevices.set(phone, deviceId);
      }
      onlineUsers.set(phone, socket.id);
      signedInUsers.add(phone);
      broadcastOnlineCount();
      flushMissedCalls(phone, socket);
      deliverPendingIncomingCall(phone, socket);
    });

    socket.on("report-user", async ({ to, toName, from, callType, reason } = {}) => {
      const reporterId = from || socket.data.phone;
      const reportedUserId = to ? String(to).trim() : "";
      if (!reportedUserId) {
        socket.emit("report-result", { ok: false, error: "Invalid user to report" });
        return;
      }

      // Allow only 1 report per active call
      if (socket.data.reportedThisCall) {
        socket.emit("report-result", {
          ok: false,
          error: "You have already reported this person in this call.",
        });
        return;
      }
      socket.data.reportedThisCall = true;

      const targetSocketId = onlineUsers.get(reportedUserId);
      const targetSock = targetSocketId ? io.sockets.sockets.get(targetSocketId) : null;
      const reportedIp =
        targetSock?.data?.clientIp ||
        (targetSock ? extractClientIp(targetSock) : "") ||
        userIps.get(reportedUserId) ||
        "";
      const reportedDeviceId =
        targetSock?.data?.deviceId ||
        userDevices.get(reportedUserId) ||
        "";

      const result = await moderation.recordReport({
        reporterId,
        reportedUserId,
        reportedUserName: toName || targetSock?.data?.displayName || reportedUserId,
        reportedDeviceId,
        reportedIp,
        callType: callType === "video" ? "video" : "audio",
        reason: reason || "Inappropriate behavior",
      });

      socket.emit("report-result", {
        ok: result.ok,
        blockedNow: Boolean(result.blockedNow),
        message: result.message,
        error: result.error || null,
      });

      if (!result.ok) {
        socket.data.reportedThisCall = false;
        return;
      }

      // Always disconnect the active call cleanly immediately after reporting
      if (reporterId) {
        clearPendingIncomingCall(reportedUserId);
        clearCallPair(reporterId, socket, !result.blockedNow);
        socket.emit("call-ended");
        broadcastOnlineCount();
      }

      if (result.blockedNow) {
        disconnectBlockedTarget(reportedUserId, result.reportedDeviceId || reportedDeviceId, {
          message: moderation.getBlockedMessage(),
          adminEmail: moderation.ADMIN_EMAIL,
          reason: "reached_report_limit",
        });
      } else {
        // Send warning directly to the reported person showing remaining reports left
        const warnPayload = {
          count: result.count,
          remaining: result.remaining,
          threshold: result.threshold,
          reason: result.reason,
          message: result.warningMessage,
        };
        for (const [, sock] of io.sockets.sockets.entries()) {
          if (sock.data.phone === reportedUserId) {
            sock.emit("report-warning", warnPayload);
          }
        }
      }
    });

    socket.on("logout", ({ phone } = {}) => {
      const targetPhone = (phone && String(phone).trim()) || socket.data.phone;
      if (!targetPhone) return;

      signedInUsers.delete(targetPhone);
      fcmTokens.delete(targetPhone);
      deleteFcmToken(targetPhone).catch(() => {});
      clearPendingIncomingCall(targetPhone);

      if (onlineUsers.get(targetPhone) === socket.id) {
        clearCallPair(targetPhone, socket, true);
        onlineUsers.delete(targetPhone);
      }
      broadcastOnlineCount();
    });

    socket.on("register-fcm-token", ({ phone, token } = {}) => {
      const targetPhone = (phone && String(phone).trim()) || socket.data.phone;
      const cleanToken = token ? String(token).trim() : "";
      if (!targetPhone || !cleanToken) return;
      fcmTokens.set(targetPhone, cleanToken);
      saveFcmToken(targetPhone, cleanToken).catch(() => {});
    });

    socket.on("get-online-users", () => {
      socket.emit("online-users-count", getOnlineStats());
    });

    socket.on("missed-call", ({ to, from, fromName } = {}) => {
      const callerPhone = from || socket.data.phone;
      if (!to || !callerPhone) return;
      const resolvedCallerName = fromName || socket.data.displayName || null;
      const receiverId = onlineUsers.get(to);
      if (receiverId && io.sockets.sockets.get(receiverId)) {
        io.to(receiverId).emit("missed-calls", [
          { from: callerPhone, fromName: resolvedCallerName, isRandom: false, ts: Date.now() },
        ]);
      } else {
        queueMissedCall(to, {
          from: callerPhone,
          fromName: resolvedCallerName,
          isRandom: false,
        });
      }
    });

    socket.on("call-user", async ({ to, from, fromName, callType } = {}) => {
      if (!to) {
        socket.emit("user-offline");
        return;
      }

      const safeCallType = callType === "video" ? "video" : "audio";
      const receiverId = onlineUsers.get(to);
      const receiverSock = receiverId ? io.sockets.sockets.get(receiverId) : null;
      const callerPhone = from || socket.data.phone;
      const resolvedCallerName = fromName || socket.data.displayName || null;

      if (socket.data.busy || (callerPhone && to === callerPhone)) {
        return;
      }

      if (!receiverSock) {
        const pushSent = await sendIncomingCallPush({
          token: fcmTokens.get(to),
          to,
          from: callerPhone,
          fromName: resolvedCallerName,
          isRandom: false,
          callType: safeCallType,
        }).catch(() => false);

        // Caller may have hung up or callee may have connected during async push send
        if (!socket.connected) return;
        const freshReceiverId = onlineUsers.get(to);
        const freshReceiverSock = freshReceiverId ? io.sockets.sockets.get(freshReceiverId) : null;
        if (freshReceiverSock) {
          if (freshReceiverSock.data.busy) {
            socket.emit("call-rejected", { from: to, reason: "busy" });
            return;
          }
          setCallBusy(socket, callerPhone, freshReceiverSock, to, "RINGING", false, safeCallType);
          broadcastOnlineCount();
          socket.emit("call-ringing", {
            to,
            toName: freshReceiverSock.data.displayName || null,
            callType: safeCallType,
          });
          freshReceiverSock.emit("incoming-call", {
            from: callerPhone,
            fromName: resolvedCallerName,
            isRandom: false,
            callType: safeCallType,
          });
          return;
        }

        if (pushSent) {
          clearPendingIncomingCall(to);
          setCallBusy(socket, callerPhone, null, to, "RINGING", false, safeCallType);
          broadcastOnlineCount();

          const timer = setTimeout(() => {
            const stale = pendingIncomingCalls.get(to);
            if (!stale || stale.callerSocketId !== socket.id) return;
            pendingIncomingCalls.delete(to);
            if (socket.data.peerPhone === to) {
              socket.data.busy = false;
              socket.data.peerPhone = null;
              broadcastOnlineCount();
            }
            queueMissedCall(to, {
              from: callerPhone,
              fromName: resolvedCallerName,
              isRandom: false,
              callType: safeCallType,
            });
            if (socket.connected) {
              socket.emit("user-offline");
            }
          }, PENDING_CALL_TTL_MS);

          pendingIncomingCalls.set(to, {
            from: callerPhone,
            fromName: resolvedCallerName,
            isRandom: false,
            callType: safeCallType,
            callerSocketId: socket.id,
            ts: Date.now(),
            timer,
          });

          socket.emit("call-ringing", { to, toName: null, callType: safeCallType });
          return;
        }

        queueMissedCall(to, {
          from: callerPhone,
          fromName: resolvedCallerName,
          isRandom: false,
          callType: safeCallType,
        });
        socket.emit("user-offline");
        return;
      }

      if (receiverSock.data.busy) {
        socket.emit("call-rejected", { from: to, reason: "busy" });
        return;
      }

      setCallBusy(socket, callerPhone, receiverSock, to, "RINGING", false, safeCallType);
      receiverSock.data.pushDispatched = Boolean(fcmTokens.has(to) || isPushConfigured());
      broadcastOnlineCount();

      socket.emit("call-ringing", {
        to,
        toName: receiverSock.data.displayName || null,
        callType: safeCallType,
      });
      receiverSock.emit("incoming-call", {
        from: callerPhone,
        fromName: resolvedCallerName,
        isRandom: false,
        callType: safeCallType,
      });
      // DialBridgeMessagingService ignores this push if MainActivity is already in foreground
      sendIncomingCallPush({
        token: fcmTokens.get(to),
        to,
        from: callerPhone,
        fromName: resolvedCallerName,
        isRandom: false,
        callType: safeCallType,
      }).catch(() => {});
    });

    socket.on("random-call", ({ from, fromName, callType } = {}) => {
      const callerPhone = from || socket.data.phone;
      if (!callerPhone) {
        socket.emit("no-users-available");
        return;
      }

      if (socket.data.busy) {
        return;
      }

      const safeCallType = callType === "video" ? "video" : "audio";
      const entries = pruneAndGetOnlineEntries();
      const candidates = entries.filter(
        ({ phone, socket: candidateSock }) =>
          phone !== callerPhone &&
          candidateSock.id !== socket.id &&
          !candidateSock.data.busy
      );

      const pick = pickRandomCandidate(candidates);
      if (!pick) {
        socket.emit("no-users-available");
        return;
      }

      const resolvedCallerName = fromName || socket.data.displayName || null;
      const resolvedPeerName = pick.socket.data.displayName || null;
      setCallBusy(socket, callerPhone, pick.socket, pick.phone, "RINGING", true, safeCallType);
      pick.socket.data.pushDispatched = Boolean(fcmTokens.has(pick.phone) || isPushConfigured());
      broadcastOnlineCount();

      socket.emit("random-call-matched", {
        to: pick.phone,
        toName: resolvedPeerName,
        callType: safeCallType,
      });
      socket.emit("call-ringing", {
        to: pick.phone,
        toName: resolvedPeerName,
        callType: safeCallType,
      });
      pick.socket.emit("incoming-call", {
        from: callerPhone,
        fromName: resolvedCallerName,
        isRandom: true,
        callType: safeCallType,
      });
      sendIncomingCallPush({
        token: fcmTokens.get(pick.phone),
        to: pick.phone,
        from: callerPhone,
        fromName: resolvedCallerName,
        isRandom: true,
        callType: safeCallType,
      }).catch(() => {});
    });

    socket.on("call-accepted", ({ to, from, callType } = {}) => {
      const receiverPhone = from || socket.data.phone;
      if (receiverPhone) {
        clearPendingIncomingCall(receiverPhone);
      }
      const callerId = onlineUsers.get(to);
      const callerSock = callerId ? io.sockets.sockets.get(callerId) : null;
      const resolvedType =
        (callType === "video" || callerSock?.data?.callType === "video" || socket.data.callType === "video")
          ? "video"
          : "audio";
      if (callerSock && receiverPhone) {
        setCallBusy(callerSock, to, socket, receiverPhone, "CONNECTED", callerSock.data.isRandom, resolvedType);
        broadcastOnlineCount();
      }
      if (callerId) {
        io.to(callerId).emit("call-accepted", {
          from: receiverPhone || null,
          fromName: socket.data.displayName || null,
          callType: resolvedType,
        });
      }
    });

    socket.on("chat-message", ({ to, text, from, fromName, ts } = {}) => {
      const cleanText = typeof text === "string" ? text.trim().slice(0, 500) : "";
      if (!to || !cleanText) return;
      const targetSocketId = onlineUsers.get(to);
      if (!targetSocketId) return;
      const senderPhone = from || socket.data.phone || "";
      const senderName = fromName || socket.data.displayName || senderPhone;
      io.to(targetSocketId).emit("chat-message", {
        from: senderPhone,
        fromName: senderName,
        text: cleanText,
        ts: typeof ts === "number" ? ts : Date.now(),
      });
    });

    socket.on("call-rejected", ({ to, from } = {}) => {
      const rejectorPhone = from || socket.data.phone;
      if (rejectorPhone) {
        clearPendingIncomingCall(rejectorPhone);
      }
      const callerId = onlineUsers.get(to);
      const callerSock = callerId ? io.sockets.sockets.get(callerId) : null;

      if (socket.data.peerPhone === to) {
        socket.data.busy = false;
        socket.data.peerPhone = null;
        socket.data.role = null;
        socket.data.peerState = null;
        socket.data.isRandom = false;
        socket.data.callType = "audio";
        socket.data.pushDispatched = false;
        socket.data.reportedThisCall = false;
      }
      if (callerSock && callerSock.data.peerPhone === rejectorPhone) {
        callerSock.data.busy = false;
        callerSock.data.peerPhone = null;
        callerSock.data.role = null;
        callerSock.data.peerState = null;
        callerSock.data.isRandom = false;
        callerSock.data.callType = "audio";
        callerSock.data.pushDispatched = false;
        callerSock.data.reportedThisCall = false;
      }

      if (callerId) {
        io.to(callerId).emit("call-rejected", { from: rejectorPhone });
      }
      broadcastOnlineCount();
    });

    socket.on("offer", ({ to, offer } = {}) => {
      const receiver = onlineUsers.get(to);
      if (receiver) {
        io.to(receiver).emit("offer", offer);
      }
    });

    socket.on("answer", ({ to, answer } = {}) => {
      const caller = onlineUsers.get(to);
      if (caller) {
        io.to(caller).emit("answer", answer);
      }
    });

    socket.on("mute-state-changed", (data = {}) => {
      const targetSocket = onlineUsers.get(data.to);
      if (targetSocket) {
        io.to(targetSocket).emit("remote-mute-state", {
          muted: Boolean(data.muted),
        });
      }
    });

    socket.on("ice-candidate", ({ to, candidate } = {}) => {
      const receiver = onlineUsers.get(to);
      if (receiver) {
        io.to(receiver).emit("ice-candidate", candidate);
      }
    });

    socket.on("end-call", ({ to, from } = {}) => {
      const callerPhone = socket.data.phone || from;
      const activePeer = to || socket.data.peerPhone || null;
      if (socket.data.phone && activePeer && socket.data.peerPhone !== activePeer) {
        return;
      }
      const wasRingingTo =
        (socket.data.role === "caller" && socket.data.peerState === "RINGING" && activePeer) ||
        null;
      if (activePeer) clearPendingIncomingCall(activePeer);
      if (socket.data.peerPhone) clearPendingIncomingCall(socket.data.peerPhone);

      const receiverId = activePeer ? onlineUsers.get(activePeer) : null;
      const callerId = callerPhone ? onlineUsers.get(callerPhone) : null;

      const receiverSock = receiverId ? io.sockets.sockets.get(receiverId) : null;
      const callerSock = callerId ? io.sockets.sockets.get(callerId) : null;

      const isPairedWithReceiver =
        Boolean(receiverSock) &&
        (!callerPhone || !receiverSock.data.peerPhone || receiverSock.data.peerPhone === callerPhone);

      const resetSocketCall = (s) => {
        s.data.busy = false;
        s.data.peerPhone = null;
        s.data.role = null;
        s.data.peerState = null;
        s.data.isRandom = false;
        s.data.callType = "audio";
        s.data.pushDispatched = false;
        s.data.reportedThisCall = false;
      };

      if (socket.data.peerPhone === activePeer || !activePeer) {
        resetSocketCall(socket);
      }
      if (receiverSock && isPairedWithReceiver) {
        resetSocketCall(receiverSock);
      }
      if (callerSock && (!activePeer || !callerSock.data.peerPhone || callerSock.data.peerPhone === activePeer)) {
        resetSocketCall(callerSock);
      }

      if (receiverId && isPairedWithReceiver) io.to(receiverId).emit("call-ended");
      if (callerId && callerId !== receiverId && (!activePeer || callerId === socket.id)) {
        io.to(callerId).emit("call-ended");
      }
      if (wasRingingTo) {
        sendCancelCallPush({
          token: fcmTokens.get(wasRingingTo),
          to: wasRingingTo,
          callerId: callerPhone,
        }).catch(() => {});
      }
      broadcastOnlineCount();
    });

    socket.on("disconnect", () => {
      const phone = socket.data.phone;
      const peerPhone = socket.data.peerPhone;
      const isRingingFcmCallee =
        socket.data.role === "callee" &&
        socket.data.peerState === "RINGING" &&
        peerPhone &&
        (fcmTokens.has(phone) || socket.data.pushDispatched);
      const isRingingCaller =
        socket.data.role === "caller" &&
        socket.data.peerState === "RINGING" &&
        Boolean(peerPhone);

      // Only clean up onlineUsers if this socket is still the active one for that phone
      if (phone && onlineUsers.get(phone) === socket.id) {
        onlineUsers.delete(phone);

        if (isRingingFcmCallee) {
          // Android app likely disconnected briefly while waking from notification Answer:
          // hold the ringing call in pendingIncomingCalls so the caller does NOT see "Call Ended"!
          const callerId = onlineUsers.get(peerPhone);
          const callerSock = callerId ? io.sockets.sockets.get(callerId) : null;
          if (callerSock && callerSock.data.peerPhone === phone) {
            const isRandom = Boolean(socket.data.isRandom);
            const callType = socket.data.callType || "audio";
            const callerName = callerSock.data.displayName || null;
            clearPendingIncomingCall(phone);
            const timer = setTimeout(() => {
              const stale = pendingIncomingCalls.get(phone);
              if (!stale || stale.callerSocketId !== callerSock.id) return;
              pendingIncomingCalls.delete(phone);
              if (callerSock.data.peerPhone === phone) {
                callerSock.data.busy = false;
                callerSock.data.peerPhone = null;
                callerSock.data.role = null;
                callerSock.data.peerState = null;
                callerSock.data.callType = "audio";
                broadcastOnlineCount();
              }
              queueMissedCall(phone, { from: peerPhone, fromName: callerName, isRandom, callType });
              sendCancelCallPush({
                token: fcmTokens.get(phone),
                to: phone,
                callerId: peerPhone,
              }).catch(() => {});
              if (callerSock.connected) {
                callerSock.emit("user-offline");
              }
            }, PENDING_CALL_TTL_MS);

            pendingIncomingCalls.set(phone, {
              from: peerPhone,
              fromName: callerName,
              isRandom,
              callType,
              callerSocketId: callerSock.id,
              ts: Date.now(),
              timer,
            });
            broadcastOnlineCount();
            return;
          }
        }

        if (peerPhone) {
          clearPendingIncomingCall(peerPhone);
          if (isRingingCaller) {
            sendCancelCallPush({
              token: fcmTokens.get(peerPhone),
              to: peerPhone,
              callerId: phone,
            }).catch(() => {});
          }
        }
        clearCallPair(phone, socket, true);
        broadcastOnlineCount();
      }
    });
  });

  function rejectCall({ to, from } = {}) {
    if (!to && !from) return false;
    let notified = false;

    const resetSock = (s) => {
      s.data.busy = false;
      s.data.peerPhone = null;
      s.data.role = null;
      s.data.peerState = null;
      s.data.isRandom = false;
      s.data.callType = "audio";
      s.data.pushDispatched = false;
      s.data.reportedThisCall = false;
    };

    if (from) {
      const pending = clearPendingIncomingCall(from);
      if (pending) {
        const pendingCallerSock = io.sockets.sockets.get(pending.callerSocketId);
        if (pendingCallerSock && pendingCallerSock.data.peerPhone === from) {
          resetSock(pendingCallerSock);
        }
        if (pendingCallerSock) {
          pendingCallerSock.emit("call-rejected", { from });
          notified = true;
        }
      }
    }

    const receiverId = from ? onlineUsers.get(from) : null;
    const receiverSock = receiverId ? io.sockets.sockets.get(receiverId) : null;
    if (receiverSock && (!to || receiverSock.data.peerPhone === to)) {
      resetSock(receiverSock);
    }

    if (to) {
      const callerId = onlineUsers.get(to);
      const callerSock = callerId ? io.sockets.sockets.get(callerId) : null;
      if (callerSock && (!from || callerSock.data.peerPhone === from)) {
        resetSock(callerSock);
      }
      if (callerId && !notified) {
        io.to(callerId).emit("call-rejected", { from: from || null });
        notified = true;
      }
    }

    broadcastOnlineCount();
    return notified;
  }

  return { onlineUsers, getOnlineStats, rejectCall, moderation };
}

module.exports = {
  normalizeRegisterPayload,
  pickRandomCandidate,
  attachSignaling,
};
