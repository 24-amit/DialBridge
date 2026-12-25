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
    setIsCameraOff,
    setFacingMode,

    peer,
    localStream,
    currentCallUser,
    caller,
    callStartTime,
    isSpeakerOn,
    callType,
    isMuted,
    isCameraOff,
    facingMode,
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

export async function applyVideoAudioRoute() {
    const audio = document.getElementById("remoteAudio");
    if (audio && typeof audio.setSinkId === "function" && audio.sinkId && audio.sinkId !== "default") {
        audio.setSinkId("default").catch(() => {});
    }

    const nativeAudio = window.Capacitor?.Plugins?.DialBridgeAudio;
    if (!nativeAudio) return false;

    if (typeof nativeAudio.setVideoAudioRoute === "function") {
        try {
            const res = await nativeAudio.setVideoAudioRoute();
            return Boolean(res?.speaker);
        } catch (_) {
            // Older APK without setVideoAudioRoute; fall back below
        }
    }

    if (typeof nativeAudio.setSpeakerphone === "function") {
        let hasExternalHeadset = false;
        try {
            const devices = await navigator.mediaDevices?.enumerateDevices?.();
            hasExternalHeadset = (devices || []).some(
                (d) =>
                    d &&
                    d.kind === "audiooutput" &&
                    /headphone|headset|earphone|earbud|airpod|bluetooth|hands-free|usb audio/i.test(d.label || "")
            );
        } catch (_) {
            // Ignore
        }
        const useSpeaker = !hasExternalHeadset;
        nativeAudio.setSpeakerphone({ enabled: useSpeaker }).catch(() => {});
        return useSpeaker;
    }
    return false;
}

function enforceAndroidAudioRoute(isVideoCall = callType === "video") {
    if (isVideoCall) {
        applyVideoAudioRoute();
        return;
    }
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

export async function startLocalVideoPreview() {
    if (localStream && localStream.getVideoTracks().some((t) => t.readyState === "live")) {
        const localVideo = document.getElementById("localVideo");
        if (localVideo) {
            if (localVideo.srcObject !== localStream) {
                localVideo.srcObject = localStream;
            }
            localVideo.style.opacity = "1";
            localVideo.classList.toggle("mirror", facingMode !== "environment");
            localVideo.play().catch(() => {});
        }
        return true;
    }

    try {
        const stream = await navigator.mediaDevices.getUserMedia({
            video: {
                facingMode: facingMode || "user",
                width: { ideal: 640 },
                height: { ideal: 480 }
            },
            audio: false
        });

        if (CALL_STATE === "IDLE" || callType !== "video") {
            stream.getTracks().forEach((t) => t.stop());
            return false;
        }

        if (peer && localStream) {
            stream.getTracks().forEach((t) => t.stop());
            return true;
        }

        setLocalStream(stream);
        setIsCameraOff(false);

        const localVideo = document.getElementById("localVideo");
        if (localVideo) {
            localVideo.srcObject = stream;
            localVideo.style.opacity = "1";
            localVideo.classList.toggle("mirror", facingMode !== "environment");
            localVideo.play().catch(() => {});
        }
        return true;
    } catch (err) {
        console.warn("Local video preview unavailable:", err);
        return false;
    }
}

export async function startWebRTC(isCaller, mode = callType) {
    if (startWebRTCPromise) {
        return startWebRTCPromise;
    }

    const isVideoCall = mode === "video";

    const promise = (async () => {
        if (peer) cleanupCall();
        setIsRemoteSet(false);
        setIceQueue([]);

        const livePreviewVideos = isVideoCall && localStream
            ? localStream.getVideoTracks().filter((t) => t.readyState === "live")
            : [];
        const preserveCameraOff = livePreviewVideos.length > 0 && isCameraOff;
        if (!preserveCameraOff) {
            setIsCameraOff(false);
        }

        // Preserve user's chosen speaker preference for audio calls; video calls use current output device
        if (!isVideoCall) {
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
        }
        enforceAndroidAudioRoute(isVideoCall);

        try {
            const pc = new RTCPeerConnection({
                iceServers: ICE_SERVERS
            });
            setPeer(pc);

            let stream;
            try {
                if (isVideoCall) {
                    const livePreviewVideos = localStream
                        ? localStream.getVideoTracks().filter((t) => t.readyState === "live")
                        : [];

                    if (livePreviewVideos.length > 0) {
                        // Reuse caller's active preview video track so Android camera never conflicts or flickers
                        const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
                        stream = new MediaStream([
                            ...audioStream.getAudioTracks(),
                            ...livePreviewVideos
                        ]);
                    } else {
                        if (localStream) {
                            localStream.getTracks().forEach((t) => t.stop());
                            setLocalStream(null);
                        }
                        try {
                            stream = await navigator.mediaDevices.getUserMedia({
                                audio: true,
                                video: {
                                    facingMode: facingMode || "user",
                                    width: { ideal: 640 },
                                    height: { ideal: 480 }
                                }
                            });
                        } catch (videoErr) {
                            console.warn("Camera unavailable, falling back to audio:", videoErr);
                            stream = await navigator.mediaDevices.getUserMedia({ audio: true });
                            setIsCameraOff(true);
                        }
                    }
                } else {
                    if (localStream) {
                        localStream.getTracks().forEach((t) => t.stop());
                        setLocalStream(null);
                    }
                    stream = await navigator.mediaDevices.getUserMedia({
                        audio: true
                    });
                }
            } catch (err) {
                alert("Microphone permission denied");
                cleanupCall();
                return false;
            }

            if (peer !== pc) {
                stream.getTracks().forEach(t => t.stop());
                return false;
            }

            // Apply any pre-accept mute/camera choices made by the caller before call connected
            stream.getAudioTracks().forEach((t) => {
                t.enabled = !isMuted;
            });
            if (preserveCameraOff) {
                livePreviewVideos.forEach((t) => {
                    t.enabled = false;
                });
            }

            setLocalStream(stream);

            // Show local video preview during video calls
            const localVideo = document.getElementById("localVideo");
            if (localVideo && isVideoCall) {
                if (localVideo.srcObject !== stream) {
                    localVideo.srcObject = stream;
                }
                localVideo.style.opacity = preserveCameraOff ? "0.25" : "1";
                localVideo.classList.toggle("mirror", facingMode !== "environment");
                localVideo.play().catch(() => {});
            }

            // Re-assert audio route AFTER getUserMedia because Chromium may switch output
            enforceAndroidAudioRoute(isVideoCall);

            stream.getTracks().forEach(track => {
                pc.addTrack(track, stream);
            });

            if (isMuted && socket && (currentCallUser || caller)) {
                socket.emit("mute-state-changed", {
                    to: currentCallUser || caller,
                    muted: true
                });
            }

            pc.ontrack = async (event) => {
                if (peer !== pc) return;

                const remoteStream = event.streams[0];

                // Route ALL audio through #remoteAudio so setSinkId() & DialBridgeAudio stay identical
                const audio = document.getElementById("remoteAudio");
                if (audio) {
                    audio.srcObject = remoteStream;
                    audio.volume = 1;
                    audio.play().catch((err) => console.log(err));
                }

                // Display remote video track muted inside #remoteVideo ONLY after call is accepted
                if (
                    CALL_STATE === "IN_CALL" &&
                    (event.track.kind === "video" || remoteStream.getVideoTracks().length > 0)
                ) {
                    const remoteVideo = document.getElementById("remoteVideo");
                    const callScreenEl = document.getElementById("callScreen");
                    if (callScreenEl) {
                        callScreenEl.classList.add("video-mode");
                    }
                    if (remoteVideo) {
                        if (remoteVideo.srcObject !== remoteStream) {
                            remoteVideo.srcObject = remoteStream;
                        }
                        remoteVideo.muted = true;
                        const markHasVideo = () => {
                            if (CALL_STATE === "IN_CALL" && callScreenEl) {
                                callScreenEl.classList.add("has-remote-video");
                            }
                        };
                        remoteVideo.onloadedmetadata = markHasVideo;
                        remoteVideo.onplaying = markHasVideo;
                        remoteVideo.play().then(markHasVideo).catch(() => {});
                    }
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

export async function switchCameraTrack() {
    if (!localStream) return facingMode;
    const nextFacing = facingMode === "user" ? "environment" : "user";
    try {
        const tempStream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: nextFacing, width: { ideal: 640 }, height: { ideal: 480 } },
            audio: false
        });
        const newVideoTrack = tempStream.getVideoTracks()[0];
        if (!newVideoTrack) return facingMode;

        const sender = peer?.getSenders().find((s) => s.track && s.track.kind === "video");
        if (sender) {
            await sender.replaceTrack(newVideoTrack);
        }

        const oldTracks = localStream.getVideoTracks();
        oldTracks.forEach((t) => {
            localStream.removeTrack(t);
            t.stop();
        });
        localStream.addTrack(newVideoTrack);
        newVideoTrack.enabled = !isCameraOff;
        setFacingMode(nextFacing);

        const localVideo = document.getElementById("localVideo");
        if (localVideo) {
            localVideo.srcObject = localStream;
            localVideo.classList.toggle("mirror", nextFacing !== "environment");
            localVideo.play().catch(() => {});
        }
        return nextFacing;
    } catch (err) {
        console.warn("Switch camera failed:", err);
        return facingMode;
    }
}

export async function handleOffer(offer) {
    // Wait for any in-flight startWebRTC() so local audio tracks are added BEFORE answering
    if (startWebRTCPromise) {
        await startWebRTCPromise;
    }
    if (!peer) {
        const started = await startWebRTC(false, callType);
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
        oldPeer.oniceconnectionstatechange = null;
        oldPeer.close();
    }

    if (localStream) {
        localStream.getTracks().forEach(t => t.stop());
        setLocalStream(null);
    }

    setIsRemoteSet(false);
    setIceQueue([]);
    setCallStartTime(null);
    setIsCameraOff(false);

    const audio = document.getElementById("remoteAudio");
    if (audio) {
        audio.pause();
        audio.srcObject = null;
    }

    const localVideo = document.getElementById("localVideo");
    if (localVideo) {
        localVideo.pause();
        localVideo.srcObject = null;
        localVideo.style.opacity = "1";
    }

    const remoteVideo = document.getElementById("remoteVideo");
    if (remoteVideo) {
        remoteVideo.onloadedmetadata = null;
        remoteVideo.onplaying = null;
        remoteVideo.pause();
        remoteVideo.srcObject = null;
    }

    const callScreenEl = document.getElementById("callScreen");
    if (callScreenEl) {
        callScreenEl.classList.remove("has-remote-video", "call-accepted");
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

    const camBtn = document.getElementById("cameraBtn");
    if (camBtn) {
        camBtn.style.background = "";
        camBtn.setAttribute("aria-pressed", "false");
    }

    if (remoteIndicator) {
        remoteIndicator.style.display = "none";
    }
}