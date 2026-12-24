import {
    socket,
    myNumber,
    currentCallUser,
    callStartTime,
    caller,
    localStream,
    isMuted,
    isSpeakerOn,
    CALL_STATE,
    number,
    onlineUsersCount,
    setCurrentCallUser,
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

import {
    showCallScreen,
    resetUI
} from "./ui.js";

import {
    rtdb,
    db
} from "./firebase.js";

import {
    ref,
    get
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

import {
    collection,
    addDoc,
    serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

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

        if (!status?.online) {
            alert("User is offline");
            return;
        }

        setCallStartTime(null);
        setCurrentCallUser(target);
        setCallState("CALLING");

        socket.emit("call-user", {
            to: target,
            from: myNumber
        });

        showCallScreen("Calling...");

    } catch (err) {
        console.error(err);
        setCurrentCallUser(null);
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
    showCallScreen("Finding random user...");

    socket.emit("random-call", {
        from: myNumber
    });
};

window.acceptCall = async () => {
    if (!caller) return;

    const incomingCaller = caller;
    setCallState("IN_CALL");
    setCallStartTime(null);
    setCurrentCallUser(incomingCaller);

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
    if (socket && caller) {
        socket.emit("call-rejected", {
            to: caller,
            from: myNumber
        });
    }

    document.getElementById('incoming').style.display = 'none';
    setCurrentCallUser(null);
    setCallState("IDLE");
};

window.endCall = async () => {
    if (CALL_STATE === "IDLE") return;

    const targetUser = currentCallUser || caller;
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
            await saveCallLog(myNumber, targetUser, duration);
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

window.toggleSpeaker = async () => {
    const audio = document.getElementById("remoteAudio");

    if (!audio) return;

    const nextSpeaker = !isSpeakerOn;
    setIsSpeakerOn(nextSpeaker);

    try {
        if (typeof audio.setSinkId === "function") {
            if (nextSpeaker) {
                await audio.setSinkId("default");
            } else {
                await audio.setSinkId("communications");
            }
        }
    } catch (err) {
        console.log("Speaker switch not supported:", err);
    }

    const btn = document.getElementById("speakerBtn");
    const btnSvg = btn?.querySelector("svg");

    if (btn) {
        btn.style.background = nextSpeaker ? "#22c55e" : "";
    }
    if (btnSvg) {
        btnSvg.style.color = nextSpeaker ? "white" : "var(--color-text-muted)";
    }
};

export async function saveCallLog(caller, receiver, duration) {
    await addDoc(collection(db, "call_logs"), {
        caller,
        receiver,
        participants: [caller, receiver],
        duration,
        timestamp: serverTimestamp()
    });
}