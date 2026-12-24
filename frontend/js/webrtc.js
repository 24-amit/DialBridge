import { ICE_SERVERS } from "./config.js";
import {
    setPeer,
    setLocalStream,
    setCurrentCallUser,
    setCurrentCallUserName,
    setCaller,
    setCallerName,
    setCallState,
    setCallStartTime,
    setIsRemoteSet,
    setIceQueue,
    setIsMuted,
    setIsSpeakerOn,

    peer,
    localStream,
    currentCallUser,
    caller,
    callStartTime,
    isSpeakerOn,
    CALL_STATE,
    iceQueue,
    isRemoteSet,
    socket
} from "./state.js";

import {
    startTimer,
    stopTimer
} from "./timer.js";

import {
    resetUI
} from "./ui.js";
import { stopRingtones } from "./ringtone.js";
import { closeIncomingCallNotification } from "./notifications.js";

async function flushIceQueue(activePeer) {
    const pending = [...iceQueue];
    setIceQueue([]);

    for (const candidate of pending) {
        try {
            await activePeer.addIceCandidate(candidate);
        } catch (err) {
            console.error("Failed to add queued ICE candidate:", err);
        }
    }
}

function enforceAndroidAudioRoute() {
    const nativeAudio = window.Capacitor?.Plugins?.DialBridgeAudio;
    if (nativeAudio && typeof nativeAudio.setSpeakerphone === "function") {
        nativeAudio.setSpeakerphone({ enabled: Boolean(isSpeakerOn) }).catch(() => {});
    }
}

let startWebRTCPromise = null;

function markConnected(pc) {
    if (peer !== pc) return;
    stopRingtones();
    closeIncomingCallNotification();
    enforceAndroidAudioRoute();
    if (!callStartTime) {
        setCallStartTime(Date.now());
        startTimer();
    }
}

export async function startWebRTC(isCaller) {
    if (startWebRTCPromise) {
        return startWebRTCPromise;
    }

    const promise = (async () => {
        if (peer) cleanupCall();
        setIsRemoteSet(false);
        setIceQueue([]);

        // Preserve user's chosen speaker preference (defaults to OFF before calling/answering)
        const activeSpeaker = Boolean(isSpeakerOn);
        const speakerBtn = document.getElementById("speakerBtn");
        const speakerSvg = speakerBtn?.querySelector("svg");
        if (speakerBtn) {
            speakerBtn.style.background = activeSpeaker ? "#22c55e" : "";
            speakerBtn.setAttribute("aria-pressed", activeSpeaker ? "true" : "false");
        }
        if (speakerSvg) {
            speakerSvg.style.color = activeSpeaker ? "white" : "var(--color-text-muted)";
        }
        enforceAndroidAudioRoute();

        try {
            const pc = new RTCPeerConnection({
                iceServers: ICE_SERVERS
            });
            setPeer(pc);

            let stream;
            try {
                stream = await navigator.mediaDevices.getUserMedia({
                    audio: true
                });
            } catch (err) {
                alert("Microphone permission denied");
                cleanupCall();
                return false;
            }

            if (peer !== pc) {
                stream.getTracks().forEach(t => t.stop());
                return false;
            }

            setLocalStream(stream);

            // Re-assert earpiece route AFTER getUserMedia because Chromium may switch to speaker
            enforceAndroidAudioRoute();

            stream.getTracks().forEach(track => {
                pc.addTrack(track, stream);
            });

            pc.ontrack = async (event) => {
                if (peer !== pc) return;

                const audio = document.getElementById("remoteAudio");
                if (!audio) return;

                audio.srcObject = event.streams[0];
                audio.volume = 1;

                try {
                    await audio.play();
                } catch (err) {
                    console.log(err);
                }

                // Re-assert earpiece route AFTER remote audio starts playing
                enforceAndroidAudioRoute();
            };

            pc.onicecandidate = (event) => {
                if (peer !== pc) return;

                const target = currentCallUser || caller;
                if (event.candidate && socket && target) {
                    socket.emit("ice-candidate", {
                        to: target,
                        candidate: event.candidate
                    });
                }
            };

            pc.onconnectionstatechange = () => {
                if (peer !== pc) return;

                if (pc.connectionState === "connected") {
                    markConnected(pc);
                }

                if (
                    CALL_STATE !== "IDLE" &&
                    (pc.connectionState === "closed" ||
                        pc.connectionState === "failed")
                ) {
                    cleanupCall();
                    stopTimer();
                    resetUI();
                    setCallState("IDLE");
                }
            };

            pc.oniceconnectionstatechange = () => {
                if (peer !== pc) return;

                if (
                    pc.iceConnectionState === "connected" ||
                    pc.iceConnectionState === "completed"
                ) {
                    markConnected(pc);
                }
            };

            if (isCaller) {
                const offer = await pc.createOffer();
                await pc.setLocalDescription(offer);

                const target = currentCallUser || caller;
                if (socket && target) {
                    socket.emit("offer", {
                        to: target,
                        offer
                    });
                }
            }

            return true;

        } catch (err) {
            console.error("WebRTC error:", err);
            cleanupCall();
            return false;
        }
    })();

    startWebRTCPromise = promise;
    try {
        return await promise;
    } finally {
        if (startWebRTCPromise === promise) {
            startWebRTCPromise = null;
        }
    }
}

export async function handleOffer(offer) {
    // Wait for any in-flight startWebRTC() so local audio tracks are added BEFORE answering
    if (startWebRTCPromise) {
        await startWebRTCPromise;
    }
    if (!peer) {
        const started = await startWebRTC(false);
        if (!started || !peer) return;
    }

    const activePeer = peer;
    await activePeer.setRemoteDescription(new RTCSessionDescription(offer));
    setIsRemoteSet(true);

    await flushIceQueue(activePeer);

    const answer = await activePeer.createAnswer();
    await activePeer.setLocalDescription(answer);

    const target = currentCallUser || caller;
    if (socket && target) {
        socket.emit("answer", {
            to: target,
            answer
        });
    }
}

export async function handleAnswer(answer) {
    if (startWebRTCPromise) {
        await startWebRTCPromise;
    }
    if (!peer) return;

    const activePeer = peer;
    await activePeer.setRemoteDescription(new RTCSessionDescription(answer));
    setIsRemoteSet(true);

    await flushIceQueue(activePeer);
}

export function cleanupCall() {
    if (peer) {
        const oldPeer = peer;
        setPeer(null);
        oldPeer.onicecandidate = null;
        oldPeer.ontrack = null;
        oldPeer.onconnectionstatechange = null;
        oldPeer.close();
    }

    if (localStream) {
        localStream.getTracks().forEach(t => t.stop());
        setLocalStream(null);
    }

    setIsRemoteSet(false);
    setIceQueue([]);
    setCallStartTime(null);

    const audio = document.getElementById("remoteAudio");

    if (audio) {
        audio.pause();
        audio.srcObject = null;
    }

    setCurrentCallUser(null);
    setCurrentCallUserName(null);
    setCaller(null);
    setCallerName(null);

    setIsMuted(false);
    const muteBtn = document.getElementById("muteBtn");
    const muteSvg = muteBtn?.querySelector("svg");
    const remoteIndicator = document.getElementById("remoteMuteIndicator");

    if (muteBtn) {
        muteBtn.style.background = "";
    }
    if (muteSvg) {
        muteSvg.style.color = "var(--color-text-muted)";
    }

    if (remoteIndicator) {
        remoteIndicator.style.display = "none";
    }
}