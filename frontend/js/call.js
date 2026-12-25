import {
    socket,
    myNumber,
    currentCallUser,
    currentCallUserName,
    callStartTime,
    caller,
    callerName,
    localStream,
    isMuted,
    isSpeakerOn,
    callType,
    isCameraOff,
    isChatOpen,
    CALL_STATE,
    number,
    onlineUsersCount,
    setCurrentCallUser,
    setCurrentCallUserName,
    setCallState,
    setCallStartTime,
    setIsMuted,
    setIsSpeakerOn,
    setCallType,
    setIsCameraOff,
    setIsChatOpen
} from "./state.js";

import {
    cleanupCall,
    startWebRTC,
    startLocalVideoPreview,
    applyVideoAudioRoute,
    switchCameraTrack
} from "./webrtc.js";
import { stopTimer } from "./timer.js";
import { unlockAudio, startRingback, stopRingtones, setRingbackSinkId } from "./ringtone.js";
import { closeIncomingCallNotification } from "./notifications.js";

import {
    showCallScreen,
    resetUI,
    appendChatMessage,
    updateChatBadge,
    clearChatMessages
} from "./ui.js";

import {
    rtdb,
    db,
    formatCaller
} from "./firebase.js";

import { Store } from "./storage.js";

import {
    ref,
    get
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

import {
    collection,
    addDoc,
    serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

function getMyDisplayName() {
    return Store.getItem("userDisplayName") || formatCaller(myNumber);
}

function updateSpeakerButtonUI(enabled) {
    const btn = document.getElementById("speakerBtn");
    const btnSvg = btn?.querySelector("svg");

    if (btn) {
        btn.style.background = enabled ? "#22c55e" : "";
        btn.setAttribute("aria-pressed", enabled ? "true" : "false");
    }
    if (btnSvg) {
        btnSvg.style.color = enabled ? "white" : "var(--color-text-muted)";
    }
}

function resetSpeakerDefault() {
    setIsSpeakerOn(false);
    updateSpeakerButtonUI(false);
    const nativeAudio = window.Capacitor?.Plugins?.DialBridgeAudio;
    if (nativeAudio && typeof nativeAudio.setSpeakerphone === "function") {
        nativeAudio.setSpeakerphone({ enabled: false }).catch(() => {});
    }
    setRingbackSinkId("default").catch(() => {});
}

function resetPreCallControls() {
    setIsMuted(false);
    setIsCameraOff(false);
    const muteBtn = document.getElementById("muteBtn");
    const muteSvg = muteBtn?.querySelector("svg");
    if (muteBtn) muteBtn.style.background = "";
    if (muteSvg) muteSvg.style.color = "var(--color-text-muted)";
    const camBtn = document.getElementById("cameraBtn");
    const camSvg = camBtn?.querySelector("svg");
    if (camBtn) {
        camBtn.style.background = "";
        camBtn.setAttribute("aria-pressed", "false");
    }
    if (camSvg) camSvg.style.color = "var(--color-text-muted)";
}

function prepareOutgoingAudio(mode = "audio") {
    if (mode === "video") {
        setIsSpeakerOn(false);
        setRingbackSinkId("default").catch(() => {});
        unlockAudio();
        applyVideoAudioRoute().then((useSpeaker) => {
            if (CALL_STATE === "CALLING" && callType === "video") {
                startRingback(Boolean(useSpeaker));
            }
        });
        return;
    }
    resetSpeakerDefault();
    unlockAudio();
    startRingback(false);
}

window.makeDirectCall = (targetId, targetName = null, mode = "audio") => {
    if (CALL_STATE !== "IDLE") return;
    if (!targetId) return;

    if (!socket || !socket.connected) {
        alert("Not connected to server");
        return;
    }

    if (targetId === myNumber) {
        alert("You cannot call yourself");
        return;
    }

    const safeMode = mode === "video" ? "video" : "audio";
    clearChatMessages();
    setCallType(safeMode);
    setCallStartTime(null);
    setCurrentCallUser(targetId);
    setCurrentCallUserName(targetName || formatCaller(targetId));
    setCallState("CALLING");

    socket.emit("call-user", {
        to: targetId,
        from: myNumber,
        fromName: getMyDisplayName(),
        callType: safeMode
    });

    resetPreCallControls();
    prepareOutgoingAudio(safeMode);
    showCallScreen(safeMode === "video" ? "Video calling..." : "Calling...");
    if (safeMode === "video") {
        startLocalVideoPreview();
    }
};

async function startDialedCall(mode = "audio") {
    if (CALL_STATE !== "IDLE") return;

    if (!/^\d{10}$/.test(number)) {
        alert("Enter valid 10-digit number");
        return;
    }

    if (!socket) {
        alert("Not connected to server");
        return;
    }

    const target = "+91" + number;

    if (target === myNumber) {
        alert("You cannot call your own number");
        return;
    }

    const safeMode = mode === "video" ? "video" : "audio";

    try {
        const statusSnap = await get(ref(rtdb, "status/" + target));

        if (!statusSnap.exists()) {
            alert("User not registered");
            return;
        }

        clearChatMessages();
        setCallType(safeMode);
        setCallStartTime(null);
        setCurrentCallUser(target);
        setCurrentCallUserName(formatCaller(target));
        setCallState("CALLING");

        socket.emit("call-user", {
            to: target,
            from: myNumber,
            fromName: getMyDisplayName(),
            callType: safeMode
        });

        resetPreCallControls();
        prepareOutgoingAudio(safeMode);
        showCallScreen(safeMode === "video" ? "Video calling..." : "Calling...");
        if (safeMode === "video") {
            startLocalVideoPreview();
        }

    } catch (err) {
        console.error(err);
        setCurrentCallUser(null);
        setCurrentCallUserName(null);
        setCallType("audio");
        setCallState("IDLE");
        alert("Error checking user");
    }
}

window.makeCall = () => startDialedCall("audio");
window.makeVideoCall = () => startDialedCall("video");

function startRandom(mode = "audio") {
    if (CALL_STATE !== "IDLE") return;

    if (!socket || !socket.connected) {
        alert("Not connected to server");
        return;
    }

    if (onlineUsersCount === 1) {
        alert("No other active users are open right now");
        return;
    }

    const safeMode = mode === "video" ? "video" : "audio";
    clearChatMessages();
    setCallType(safeMode);
    setCallStartTime(null);
    setCurrentCallUser(null);
    setCurrentCallUserName(null);
    setCallState("CALLING");
    resetPreCallControls();
    prepareOutgoingAudio(safeMode);
    showCallScreen(safeMode === "video" ? "Finding random video match..." : "Finding random user...");
    if (safeMode === "video") {
        startLocalVideoPreview();
    }

    socket.emit("random-call", {
        from: myNumber,
        fromName: getMyDisplayName(),
        callType: safeMode
    });
}

window.makeRandomCall = () => startRandom("audio");
window.makeRandomVideoCall = () => startRandom("video");

window.acceptCall = async () => {
    if (!caller) return;

    const incomingCaller = caller;
    const incomingName = callerName || formatCaller(incomingCaller);
    const activeMode = callType === "video" ? "video" : "audio";
    clearChatMessages();
    setCallState("IN_CALL");
    setCallStartTime(null);
    setCurrentCallUser(incomingCaller);
    setCurrentCallUserName(incomingName);

    unlockAudio();
    stopRingtones();
    closeIncomingCallNotification();
    resetPreCallControls();
    if (activeMode === "video") {
        setIsSpeakerOn(false);
        applyVideoAudioRoute();
    } else {
        resetSpeakerDefault();
    }

    document.getElementById('incoming').style.display = 'none';
    showCallScreen("Connecting...");

    const started = await startWebRTC(false, activeMode);

    if (!started) {
        if (socket) {
            socket.emit("end-call", {
                to: incomingCaller,
                from: myNumber
            });
        }
        setCallState("IDLE");
        stopTimer();
        resetUI();
        return;
    }

    if (socket) {
        socket.emit("call-accepted", {
            to: incomingCaller,
            from: myNumber,
            callType: activeMode
        });
    }

    const audio = document.getElementById("remoteAudio");

    if (audio && audio.srcObject) {
        try {
            await audio.play();
        } catch (e) {
            console.log(e);
        }
    }
};

window.rejectCall = () => {
    stopRingtones();
    closeIncomingCallNotification();

    if (socket && caller) {
        socket.emit("call-rejected", {
            to: caller,
            from: myNumber
        });
    }

    document.getElementById('incoming').style.display = 'none';
    setCurrentCallUser(null);
    setCurrentCallUserName(null);
    setCallState("IDLE");
};

window.endCall = async () => {
    if (CALL_STATE === "IDLE") return;

    stopRingtones();
    closeIncomingCallNotification();

    const targetUser = currentCallUser || caller;
    const targetName = currentCallUserName || callerName || formatCaller(targetUser);
    const myDisplay = getMyDisplayName();
    const duration = callStartTime ? Math.floor((Date.now() - callStartTime) / 1000) : 0;

    setCallState("IDLE");

    if (socket && targetUser) {
        socket.emit("end-call", { to: targetUser, from: myNumber });
    }

    cleanupCall();
    stopTimer();

    const statusEl = document.getElementById('status');
    if (statusEl) {
        statusEl.innerText = "Call Ended";
    }

    if (targetUser) {
        try {
            await saveCallLog(myNumber, targetUser, duration, myDisplay, targetName, callType);
        } catch (err) {
            console.error("Failed to save call log:", err);
        }
    }

    setTimeout(() => {
        if (CALL_STATE === "IDLE") {
            resetUI();
        }
    }, 200);
};

window.toggleMute = () => {
    if (CALL_STATE === "IDLE") return;

    const nextMuted = !isMuted;
    setIsMuted(nextMuted);

    const audioTrack = localStream?.getAudioTracks?.()[0];
    if (audioTrack) {
        audioTrack.enabled = !nextMuted;
    }

    const muteBtn = document.getElementById("muteBtn");
    const muteSvg = muteBtn?.querySelector("svg");

    if (muteBtn) {
        muteBtn.style.background = nextMuted ? "#ef4444" : "";
    }
    if (muteSvg) {
        muteSvg.style.color = nextMuted ? "white" : "var(--color-text-muted)";
    }

    // SEND MUTE STATE once call is active
    if (CALL_STATE === "IN_CALL" && socket && currentCallUser) {
        socket.emit("mute-state-changed", {
            to: currentCallUser,
            muted: nextMuted
        });
    }
};

export function pickAudioOutputDevices(devices) {
    const allOutputs = (devices || []).filter(
        (d) => d && d.kind === "audiooutput" && d.deviceId
    );
    // Exclude virtual aliases ("default"/"communications") when physical devices exist
    const physical = allOutputs.filter(
        (d) => d.deviceId !== "default" && d.deviceId !== "communications"
    );
    const pool = physical.length >= 2 ? physical : allOutputs;
    if (pool.length === 0) {
        return { speakerId: null, headphoneId: null };
    }

    const isHeadphone = (label) =>
        /headphone|headset|earphone|earbud|airpod|bluetooth|hands-free|usb audio/i.test(label || "");
    const isSpeaker = (label) =>
        /speaker|loudspeaker|built-in|internal|macbook|display audio/i.test(label || "");

    const headphone =
        pool.find((d) => isHeadphone(d.label) && !/speaker/i.test(d.label || "")) ||
        pool.find((d) => isHeadphone(d.label)) ||
        null;

    const speaker =
        pool.find((d) => isSpeaker(d.label) && !isHeadphone(d.label)) ||
        (headphone ? pool.find((d) => d.deviceId !== headphone.deviceId) : null) ||
        pool[0];

    const alt =
        headphone ||
        pool.find((d) => d.deviceId !== speaker.deviceId) ||
        allOutputs.find((d) => d.deviceId === "default") ||
        speaker;

    return {
        speakerId: speaker?.deviceId || null,
        headphoneId: alt?.deviceId || null
    };
}

window.toggleSpeaker = async () => {
    if (callType === "video") return;
    const audio = document.getElementById("remoteAudio");
    if (!audio) return;

    const nextSpeaker = !isSpeakerOn;
    const nativeAudio = window.Capacitor?.Plugins?.DialBridgeAudio;

    // 1. Native Android earpiece/headset <-> speakerphone routing
    if (nativeAudio && typeof nativeAudio.setSpeakerphone === "function") {
        try {
            const res = await nativeAudio.setSpeakerphone({ enabled: nextSpeaker });
            const applied = typeof res?.enabled === "boolean" ? res.enabled : nextSpeaker;
            setIsSpeakerOn(applied);
            updateSpeakerButtonUI(applied);
            return;
        } catch (err) {
            console.error("Native speaker switch failed:", err);
            return;
        }
    }

    // 2. Web browser (laptop/desktop):
    //    - Speaker OFF -> OS default output device ("default")
    //    - Speaker ON  -> physical laptop speakers
    try {
        let targetSink = "default";
        if (
            typeof audio.setSinkId === "function" &&
            navigator.mediaDevices?.enumerateDevices
        ) {
            if (!nextSpeaker) {
                // Return to the laptop's default output device
                targetSink = "default";
                if (audio.sinkId && audio.sinkId !== "default") {
                    await audio.setSinkId("default");
                }
            } else {
                const devices = await navigator.mediaDevices.enumerateDevices();
                const { speakerId } = pickAudioOutputDevices(devices);
                if (speakerId) {
                    targetSink = speakerId;
                    if (audio.sinkId !== speakerId) {
                        await audio.setSinkId(speakerId);
                    }
                }
            }
        }
        await setRingbackSinkId(targetSink);

        // Resume playback cleanly after switching output sink on desktop Chrome
        if (audio.srcObject) {
            audio.muted = false;
            audio.volume = 1;
            await audio.play().catch(() => {});
        }

        setIsSpeakerOn(nextSpeaker);
        updateSpeakerButtonUI(nextSpeaker);
    } catch (err) {
        console.error("Speaker switch not supported on this device/browser:", err);
    }
};

window.toggleCamera = () => {
    if (CALL_STATE === "IDLE" || !localStream) return;
    const videoTrack = localStream.getVideoTracks()[0];
    if (!videoTrack) {
        alert("No camera available on this device");
        return;
    }
    const nextOff = !isCameraOff;
    setIsCameraOff(nextOff);
    videoTrack.enabled = !nextOff;

    const btn = document.getElementById("cameraBtn");
    const svg = btn?.querySelector("svg");
    if (btn) {
        btn.style.background = nextOff ? "#ef4444" : "";
        btn.setAttribute("aria-pressed", nextOff ? "true" : "false");
    }
    if (svg) {
        svg.style.color = nextOff ? "white" : "var(--color-text-muted)";
    }
    const localVideo = document.getElementById("localVideo");
    if (localVideo) {
        localVideo.style.opacity = nextOff ? "0.25" : "1";
    }
};

window.switchCamera = async () => {
    if (CALL_STATE === "IDLE") return;
    await switchCameraTrack();
};

window.toggleChatPanel = () => {
    if (CALL_STATE !== "IN_CALL") return;
    const panel = document.getElementById("callChatPanel");
    if (!panel) return;
    const nextOpen = !isChatOpen;
    setIsChatOpen(nextOpen);
    panel.classList.toggle("open", nextOpen);
    if (nextOpen) {
        updateChatBadge(0);
        const list = document.getElementById("chatMessages");
        if (list) list.scrollTop = list.scrollHeight;
        setTimeout(() => document.getElementById("chatInput")?.focus(), 100);
    }
};

window.sendChatMessage = () => {
    if (CALL_STATE !== "IN_CALL") return;
    const input = document.getElementById("chatInput");
    const targetUser = currentCallUser || caller;
    const text = input?.value?.trim() || "";
    if (!text || !targetUser || !socket?.connected) return;

    const ts = Date.now();
    const myDisplay = getMyDisplayName();

    socket.emit("chat-message", {
        to: targetUser,
        from: myNumber,
        fromName: myDisplay,
        text,
        ts
    });

    appendChatMessage({
        sender: myDisplay,
        text,
        isSelf: true,
        ts
    });
    input.value = "";
};

window.handleReportReasonChange = () => {
    const select = document.getElementById("reportReasonSelect");
    const otherInput = document.getElementById("reportOtherReason");
    const errEl = document.getElementById("reportReasonError");
    const isOther = select?.value === "Other";

    if (otherInput) {
        otherInput.classList.toggle("visible", isOther);
        if (isOther) {
            setTimeout(() => otherInput.focus(), 50);
        } else {
            otherInput.value = "";
        }
    }
    if (errEl) {
        errEl.innerText = "";
        errEl.classList.remove("visible");
    }
};

window.openReportModal = () => {
    if (CALL_STATE !== "IN_CALL") return;
    const targetUser = currentCallUser || caller;
    if (!targetUser) return;
    const select = document.getElementById("reportReasonSelect");
    const otherInput = document.getElementById("reportOtherReason");
    const errEl = document.getElementById("reportReasonError");
    if (select) select.selectedIndex = 0;
    if (otherInput) {
        otherInput.value = "";
        otherInput.classList.remove("visible");
    }
    if (errEl) {
        errEl.innerText = "";
        errEl.classList.remove("visible");
    }
    const modal = document.getElementById("reportModal");
    if (modal) modal.classList.add("open");
};

window.closeReportModal = () => {
    const modal = document.getElementById("reportModal");
    if (modal) modal.classList.remove("open");
};

window.submitReport = () => {
    const targetUser = currentCallUser || caller;
    const targetName = currentCallUserName || callerName || formatCaller(targetUser);
    if (!targetUser || !socket?.connected) {
        alert("Unable to submit report right now");
        return;
    }

    const reasonSelect = document.getElementById("reportReasonSelect");
    const otherInput = document.getElementById("reportOtherReason");
    const errEl = document.getElementById("reportReasonError");
    const selected = reasonSelect?.value || "Inappropriate behavior";

    let reason = selected;
    if (selected === "Other") {
        const custom = otherInput?.value?.trim() || "";
        if (!custom) {
            if (errEl) {
                errEl.innerText = "Please enter a reason before submitting.";
                errEl.classList.add("visible");
            }
            otherInput?.focus();
            return;
        }
        reason = custom.slice(0, 200);
    }

    if (errEl) {
        errEl.innerText = "";
        errEl.classList.remove("visible");
    }

    socket.emit("report-user", {
        to: targetUser,
        toName: targetName,
        from: myNumber,
        callType: callType === "video" ? "video" : "audio",
        reason
    });

    const btn = document.getElementById("reportBtn");
    if (btn) btn.disabled = true;
    window.closeReportModal();
};

export async function saveCallLog(callerId, receiverId, duration, callerDisplayName = null, receiverDisplayName = null, mode = "audio") {
    await addDoc(collection(db, "call_logs"), {
        caller: callerId,
        receiver: receiverId,
        callerName: callerDisplayName || formatCaller(callerId),
        receiverName: receiverDisplayName || formatCaller(receiverId),
        participants: [callerId, receiverId],
        duration,
        callType: mode === "video" ? "video" : "audio",
        timestamp: serverTimestamp()
    });
}
