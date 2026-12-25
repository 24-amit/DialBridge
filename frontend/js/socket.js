import {
    CALL_STATE,
    socket,
    peer,
    iceQueue,
    isRemoteSet,
    currentCallUser,
    myNumber,
    isLoggingOut,
    setCallState,
    setCaller,
    setCallerName,
    setCurrentCallUser,
    setCurrentCallUserName,
    setCallStartTime,
    caller,
    SESSION_ID,
    DEVICE_ID,
    callType,
    isChatOpen,
    unreadChatCount,
    setCallType,
    setOnlineUsersCount,
    setAvailableUsersCount,
    isSpeakerOn
} from "./state.js";

import { Store } from "./storage.js";

import {
    cleanupCall,
    handleOffer,
    handleAnswer,
    applyVideoAudioRoute,
    startWebRTC
} from "./webrtc.js";

import { stopTimer } from "./timer.js";
import {
    resetUI,
    showCallScreen,
    updateOnlineUsersUI,
    appendChatMessage,
    updateChatBadge,
    showReportWarningModal,
    showBlockedScreen
} from "./ui.js";
import { handleForcedLogout } from "./auth.js";
import { formatCaller } from "./firebase.js";
import { startRingback, startRingtone, stopRingtones } from "./ringtone.js";
import {
    showIncomingCallNotification,
    closeIncomingCallNotification,
    showMissedCallNotification
} from "./notifications.js";

let resetTimeout = null;

function clearResetTimeout() {
    if (resetTimeout) {
        clearTimeout(resetTimeout);
        resetTimeout = null;
    }
}

function scheduleReset(delay) {
    clearResetTimeout();
    resetTimeout = setTimeout(() => {
        resetTimeout = null;
        if (CALL_STATE === "IDLE") {
            resetUI();
        }
    }, delay);
}

export function setupSocketEvents() {

    socket.on("online-users-count", (data) => {
        const count = typeof data === "number" ? data : Number(data?.count ?? 0);
        const available = typeof data === "object" && data?.available !== undefined
            ? Number(data.available)
            : count;
        const signedInCount = typeof data === "object" && data?.signedInCount !== undefined
            ? Number(data.signedInCount)
            : count;
        const wakingCount = typeof data === "object" && data?.wakingCount !== undefined
            ? Number(data.wakingCount)
            : 0;
        setOnlineUsersCount(count);
        setAvailableUsersCount(available);
        updateOnlineUsersUI(count, available, signedInCount, wakingCount);
    });

    socket.on("force-logout", (data) => {
        handleForcedLogout(data?.reason || "Your account was opened on another device");
    });

    socket.on("report-result", (result = {}) => {
        if (result.ok) {
            alert(result.message || "Report submitted successfully.");
        } else {
            const btn = document.getElementById("reportBtn");
            if (btn) btn.disabled = false;
            alert(result.error || "Could not submit report");
        }
    });

    socket.on("report-warning", (data = {}) => {
        showReportWarningModal(data);
    });

    socket.on("user-blocked", (data = {}) => {
        stopRingtones();
        closeIncomingCallNotification();
        setCallState("IDLE");
        cleanupCall();
        stopTimer();
        try {
            if (socket?.io?.opts) {
                socket.io.opts.reconnection = false;
            }
            socket.disconnect();
        } catch (_) {
            // Ignore
        }
        try {
            localStorage.removeItem("userNumber");
            localStorage.removeItem("tempPhone");
            localStorage.removeItem("userDisplayName");
            localStorage.removeItem("userAuthType");
            document.documentElement.classList.remove("has-session");
        } catch (_) {
            // Ignore
        }
        showBlockedScreen(data.message, data.adminEmail || "amitjangra2004@gmail.com");
    });

    socket.on("missed-calls", (calls) => {
        if (!Array.isArray(calls) || calls.length === 0) return;
        const formatted = calls.map((entry) => ({
            ...entry,
            displayLabel: entry.fromName || formatCaller(entry.from)
        }));
        showMissedCallNotification(formatted);
    });

    socket.on("random-call-matched", ({ to, toName, callType: mode } = {}) => {
        if (!to) return;
        clearResetTimeout();
        if (mode) setCallType(mode);
        setCallStartTime(null);
        setCurrentCallUser(to);
        setCurrentCallUserName(toName || formatCaller(to));
        setCallState("CALLING");
        showCallScreen(mode === "video" ? "Connecting to random video user..." : "Connecting to random user...");
    });

    socket.on("no-users-available", () => {
        stopRingtones();
        closeIncomingCallNotification();
        setCallState("IDLE");
        cleanupCall();
        stopTimer();
        resetUI();
        alert("No other online users available for a random call right now");
    });

    socket.on("incoming-call", (data) => {
        if (!data?.from) return;

        if (CALL_STATE !== "IDLE") {
            // Avoid rejecting the same caller if notification Answer/Show already opened the call UI
            if (data.from === caller || data.from === currentCallUser) {
                return;
            }
            socket.emit("call-rejected", { to: data.from, from: myNumber });
            return;
        }
        clearResetTimeout();
        setCallState("RINGING");

        const incomingType = data.callType === "video" ? "video" : "audio";
        setCallType(incomingType);

        const displayLabel = data.fromName || formatCaller(data.from);
        setCaller(data.from);
        setCallerName(displayLabel);
        const label = document.querySelector("#incoming .incoming-label");
        if (label) {
            if (data.isRandom) {
                label.innerText = incomingType === "video" ? "Incoming Random Video Call" : "Incoming Random Call";
            } else {
                label.innerText = incomingType === "video" ? "Incoming Video Call" : "Incoming Call";
            }
        }
        const incIcon = document.querySelector("#incoming .avatar-icon");
        if (incIcon) {
            incIcon.innerText = incomingType === "video" ? "📹" : "📞";
        }
        document.getElementById('incomingNum').innerText = displayLabel;
        document.getElementById('incoming').style.display = 'flex';

        startRingtone();
        showIncomingCallNotification({
            callerLabel: displayLabel,
            isRandom: Boolean(data.isRandom),
            callType: incomingType
        });
    });

    socket.on("call-ringing", (data) => {
        clearResetTimeout();
        if (data?.toName) {
            setCurrentCallUserName(data.toName);
        }
        if (data?.callType) {
            setCallType(data.callType);
        }
        if ((data?.callType || callType) === "video") {
            applyVideoAudioRoute().then((useSpeaker) => {
                if (CALL_STATE === "CALLING") {
                    startRingback(Boolean(useSpeaker));
                }
            });
        } else {
            startRingback(isSpeakerOn);
        }
        showCallScreen("Ringing...");
    });

    socket.on("call-accepted", async (data = {}) => {
        // Restore peer info if server provided it (protects against any brief reset/reconnect race)
        const targetId = data?.from || currentCallUser;
        if (!targetId) {
            return;
        }
        if (data?.from && data.from !== currentCallUser) {
            setCurrentCallUser(data.from);
        }
        if (data?.fromName) {
            setCurrentCallUserName(data.fromName);
        }
        const activeMode = data?.callType === "video" ? "video" : callType;
        setCallType(activeMode);

        clearResetTimeout();
        stopRingtones();
        setCallState("IN_CALL");
        showCallScreen("Connecting...");
        const started = await startWebRTC(true, activeMode);
        if (!started) {
            if (targetId) {
                socket.emit("end-call", { to: targetId, from: myNumber });
            }
            setCallState("IDLE");
            cleanupCall();
            stopTimer();
            resetUI();
        }
    });

    socket.on("chat-message", (data = {}) => {
        if (!data?.text) return;
        appendChatMessage({
            sender: data.fromName || formatCaller(data.from),
            text: data.text,
            isSelf: false,
            ts: data.ts || Date.now()
        });
        if (!isChatOpen) {
            updateChatBadge(unreadChatCount + 1);
        }
    });

    socket.on("call-rejected", (data) => {
        stopRingtones();
        closeIncomingCallNotification();
        setCallState("IDLE");
        cleanupCall();
        stopTimer();
        const statusEl = document.getElementById('status');
        if (statusEl) {
            statusEl.innerText = data?.reason === "busy" ? "User is busy" : "Call Rejected";
        }
        scheduleReset(800);
    });

    socket.on("offer", async (offer) => {
        try {
            await handleOffer(offer);
        } catch (err) {
            console.error("Error handling offer:", err);
        }
    });

    socket.on("answer", async (answer) => {
        try {
            await handleAnswer(answer);
        } catch (err) {
            console.error("Error handling answer:", err);
        }
    });

    socket.on("remote-mute-state", (data) => {
        const indicator = document.getElementById("remoteMuteIndicator");

        if (!indicator) return;

        if (data?.muted) {
            indicator.innerText = "Microphone muted";
            indicator.style.display = "block";
        } else {
            indicator.style.display = "none";
        }
    });

    socket.on("ice-candidate", async (candidate) => {
        if (!candidate) return;

        try {
            const ice = new RTCIceCandidate(candidate);

            if (isRemoteSet && peer) {
                await peer.addIceCandidate(ice);
            } else {
                iceQueue.push(ice);
            }
        } catch (err) {
            console.error("Error adding ICE candidate:", err);
        }
    });

    socket.on("call-ended", () => {
        stopRingtones();
        closeIncomingCallNotification();
        setCallState("IDLE");
        cleanupCall();
        stopTimer();
        const statusEl = document.getElementById('status');
        if (statusEl) {
            statusEl.innerText = "Call Ended";
        }
        scheduleReset(200);
    });

    socket.on("user-offline", () => {
        stopRingtones();
        closeIncomingCallNotification();
        setCallState("IDLE");
        cleanupCall();
        stopTimer();
        const statusEl = document.getElementById('status');
        if (statusEl) {
            statusEl.innerText = "User is offline";
        }
        scheduleReset(2000);
    });

    if (socket.io) {
        socket.io.on("reconnect", () => {
            console.log("Reconnected");

            if (isLoggingOut || !myNumber) return;

            if (CALL_STATE !== "IDLE") {
                setCallState("IDLE");
                cleanupCall();
                stopTimer();
                resetUI();
            }
        });
    }
}

async function waitForSocketConnected(timeoutMs = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        if (isLoggingOut || !myNumber) return false;
        if (socket?.connected) return true;
        await new Promise((resolve) => setTimeout(resolve, 150));
    }
    return Boolean(socket?.connected);
}

export async function handleNativeCallAction(data) {
    const action = data?.action;
    const from = data?.from ? String(data.from).trim() : "";
    if (!action || !from) return;

    const displayLabel = (data?.fromName && String(data.fromName).trim()) || formatCaller(from);
    const isRandom = Boolean(data?.isRandom);
    const actionType = data?.callType === "video" ? "video" : "audio";

    if (action === "decline" || action === "cancel") {
        // Ignore stale cancel/decline events meant for a different caller or active call
        if (CALL_STATE === "IN_CALL" && caller !== from) {
            return;
        }
        if (CALL_STATE === "RINGING" && caller && caller !== from) {
            return;
        }
        stopRingtones();
        closeIncomingCallNotification();
        const incomingEl = document.getElementById("incoming");
        if (incomingEl) incomingEl.style.display = "none";
        if (action === "decline" && socket?.connected) {
            socket.emit("call-rejected", { to: from, from: myNumber });
        }
        if (CALL_STATE !== "IN_CALL") {
            setCaller(null);
            setCallerName(null);
            setCurrentCallUser(null);
            setCurrentCallUserName(null);
            setCallType("audio");
            setCallState("IDLE");
        }
        return;
    }

    if (action === "show") {
        if (CALL_STATE !== "IDLE" && (caller === from || currentCallUser === from)) {
            return;
        }
        clearResetTimeout();
        setCallState("RINGING");
        setCallType(actionType);
        setCaller(from);
        setCallerName(displayLabel);
        const label = document.querySelector("#incoming .incoming-label");
        if (label) {
            if (isRandom) {
                label.innerText = actionType === "video" ? "Incoming Random Video Call" : "Incoming Random Call";
            } else {
                label.innerText = actionType === "video" ? "Incoming Video Call" : "Incoming Call";
            }
        }
        const incIcon = document.querySelector("#incoming .avatar-icon");
        if (incIcon) {
            incIcon.innerText = actionType === "video" ? "📹" : "📞";
        }
        const incomingNum = document.getElementById("incomingNum");
        if (incomingNum) incomingNum.innerText = displayLabel;
        const incomingEl = document.getElementById("incoming");
        if (incomingEl) incomingEl.style.display = "flex";
        startRingtone();
        return;
    }

    if (action === "answer") {
        clearResetTimeout();
        stopRingtones();
        closeIncomingCallNotification();

        setCallType(actionType);
        setCaller(from);
        setCallerName(displayLabel);
        setCurrentCallUser(from);
        setCurrentCallUserName(displayLabel);

        const incomingEl = document.getElementById("incoming");
        if (incomingEl) incomingEl.style.display = "none";
        showCallScreen("Connecting...");

        const ready = await waitForSocketConnected(8000);
        if (!ready) {
            setCallState("IDLE");
            resetUI();
            alert("Could not connect to server to answer the call");
            return;
        }

        // Guarantee server has mapped this socket to myNumber before call-accepted fires
        socket.emit("register", {
            phone: myNumber,
            sessionId: SESSION_ID,
            deviceId: DEVICE_ID,
            displayName: Store.getItem("userDisplayName") || formatCaller(myNumber)
        });

        if (CALL_STATE !== "IN_CALL" && typeof window.acceptCall === "function") {
            await window.acceptCall();
        }
    }
}