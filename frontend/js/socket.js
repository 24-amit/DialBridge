import {
    CALL_STATE,
    socket,
    peer,
    iceQueue,
    isRemoteSet,
    currentCallUser,
    myNumber,
    setCallState,
    setCaller
} from "./state.js";

import {
    cleanupCall,
    handleOffer,
    handleAnswer,
    startWebRTC
} from "./webrtc.js";

import { stopTimer } from "./timer.js";
import { resetUI, showCallScreen } from "./ui.js";
import { formatPhone } from "./firebase.js";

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

    socket.on("incoming-call", (data) => {
        if (!data?.from) return;

        if (CALL_STATE !== "IDLE") {
            socket.emit("call-rejected", { to: data.from, from: myNumber });
            return;
        }
        clearResetTimeout();
        setCallState("RINGING");

        setCaller(data.from);
        document.getElementById('incomingNum').innerText = "+91 " + formatPhone(data.from);
        document.getElementById('incoming').style.display = 'block';
    });

    socket.on("call-ringing", () => {
        clearResetTimeout();
        showCallScreen("Ringing...");
    });

    socket.on("call-accepted", async () => {
        clearResetTimeout();
        setCallState("IN_CALL");
        showCallScreen("Connecting...");
        const started = await startWebRTC(true);
        if (!started) {
            if (currentCallUser) {
                socket.emit("end-call", { to: currentCallUser, from: myNumber });
            }
            setCallState("IDLE");
            cleanupCall();
            stopTimer();
            resetUI();
        }
    });

    socket.on("call-rejected", () => {
        setCallState("IDLE");
        cleanupCall();
        stopTimer();
        const statusEl = document.getElementById('status');
        if (statusEl) {
            statusEl.innerText = "Call Rejected";
        }
        scheduleReset(500);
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

            socket.emit("register", myNumber);

            if (CALL_STATE !== "IDLE") {
                setCallState("IDLE");
                cleanupCall();
                stopTimer();
                resetUI();
            }
        });
    }
}