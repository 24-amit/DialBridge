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
    CALL_STATE,
    number,
    onlineUsersCount,
    setCurrentCallUser,
    setCurrentCallUserName,
    setCallState,
    setCallStartTime,
    setIsMuted,
    setIsSpeakerOn
} from "./state.js";

import {
    cleanupCall,
    startWebRTC
} from "./webrtc.js";
import { stopTimer } from "./timer.js";
import { unlockAudio, startRingback, stopRingtones, setRingbackSinkId } from "./ringtone.js";
import { closeIncomingCallNotification } from "./notifications.js";

import {
    showCallScreen,
    resetUI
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

function prepareOutgoingAudio() {
    resetSpeakerDefault();
    unlockAudio();
    startRingback(false);
}

window.makeDirectCall = (targetId, targetName = null) => {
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

    setCallStartTime(null);
    setCurrentCallUser(targetId);
    setCurrentCallUserName(targetName || formatCaller(targetId));
    setCallState("CALLING");

    socket.emit("call-user", {
        to: targetId,
        from: myNumber,
        fromName: getMyDisplayName()
    });

    prepareOutgoingAudio();
    showCallScreen("Calling...");
};

window.makeCall = async () => {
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

    try {
        const statusSnap = await get(ref(rtdb, "status/" + target));
        const status = statusSnap.val();

        if (!statusSnap.exists()) {
            alert("User not registered");
            return;
        }

        setCallStartTime(null);
        setCurrentCallUser(target);
        setCurrentCallUserName(formatCaller(target));
        setCallState("CALLING");

        socket.emit("call-user", {
            to: target,
            from: myNumber,
            fromName: getMyDisplayName()
        });

        prepareOutgoingAudio();
        showCallScreen("Calling...");

    } catch (err) {
        console.error(err);
        setCurrentCallUser(null);
        setCurrentCallUserName(null);
        setCallState("IDLE");
        alert("Error checking user");
    }
};

window.makeRandomCall = () => {
    if (CALL_STATE !== "IDLE") return;

    if (!socket || !socket.connected) {
        alert("Not connected to server");
        return;
    }

    if (onlineUsersCount === 1) {
        alert("No other online users available right now");
        return;
    }

    setCallStartTime(null);
    setCallState("CALLING");
    prepareOutgoingAudio();
    showCallScreen("Finding random user...");

    socket.emit("random-call", {
        from: myNumber,
        fromName: getMyDisplayName()
    });
};

window.acceptCall = async () => {
    if (!caller) return;

    const incomingCaller = caller;
    const incomingName = callerName || formatCaller(incomingCaller);
    setCallState("IN_CALL");
    setCallStartTime(null);
    setCurrentCallUser(incomingCaller);
    setCurrentCallUserName(incomingName);

    unlockAudio();
    stopRingtones();
    closeIncomingCallNotification();
    resetSpeakerDefault();

    document.getElementById('incoming').style.display = 'none';
    showCallScreen("Connecting...");

    const started = await startWebRTC(false);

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
            from: myNumber
        });
    }

    const audio = document.getElementById("remoteAudio");

    if (audio) {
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
            await saveCallLog(myNumber, targetUser, duration, myDisplay, targetName);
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
    if (!localStream) return;

    const audioTrack = localStream.getAudioTracks()[0];

    if (!audioTrack) return;

    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    audioTrack.enabled = !nextMuted;

    const muteBtn = document.getElementById("muteBtn");
    const muteSvg = muteBtn?.querySelector("svg");

    if (muteBtn) {
        muteBtn.style.background = nextMuted ? "#ef4444" : "";
    }
    if (muteSvg) {
        muteSvg.style.color = nextMuted ? "white" : "var(--color-text-muted)";
    }

    // SEND MUTE STATE
    if (socket && currentCallUser) {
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

export async function saveCallLog(callerId, receiverId, duration, callerDisplayName = null, receiverDisplayName = null) {
    await addDoc(collection(db, "call_logs"), {
        caller: callerId,
        receiver: receiverId,
        callerName: callerDisplayName || formatCaller(callerId),
        receiverName: receiverDisplayName || formatCaller(receiverId),
        participants: [callerId, receiverId],
        duration,
        timestamp: serverTimestamp()
    });
}
