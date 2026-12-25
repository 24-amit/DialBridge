let audioCtx = null;
let ringInterval = null;
let activeOscillators = [];
let currentMode = null; // "ringback" | "ringtone" | null
let ringbackDest = null;
let ringbackAudioEl = null;

function getNativeAudioPlugin() {
    const plugin = window.Capacitor?.Plugins?.DialBridgeAudio;
    return plugin && typeof plugin.startRingback === "function" ? plugin : null;
}

function getAudioContext() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!audioCtx) {
        audioCtx = new AudioCtx();
    }
    return audioCtx;
}

function getRingbackDestination(ctx) {
    if (!ctx || typeof ctx.createMediaStreamDestination !== "function") {
        return ctx?.destination || null;
    }
    if (!ringbackDest) {
        ringbackDest = ctx.createMediaStreamDestination();
        ringbackAudioEl = document.createElement("audio");
        ringbackAudioEl.autoplay = true;
        ringbackAudioEl.playsInline = true;
        ringbackAudioEl.style.display = "none";
        ringbackAudioEl.srcObject = ringbackDest.stream;
        document.body?.appendChild(ringbackAudioEl);
    }
    ringbackAudioEl.play().catch(() => {});
    return ringbackDest;
}

export async function setRingbackSinkId(sinkId) {
    if (ringbackAudioEl && typeof ringbackAudioEl.setSinkId === "function") {
        try {
            await ringbackAudioEl.setSinkId(sinkId || "default");
            await ringbackAudioEl.play().catch(() => {});
        } catch (_) {
            // Ignore sink errors
        }
    }
}

export function unlockAudio() {
    try {
        const ctx = getAudioContext();
        if (ctx && ctx.state === "suspended") {
            ctx.resume().catch(() => {});
        }
    } catch (err) {
        console.warn("Audio unlock skipped:", err);
    }
}

function stopActiveNodes() {
    for (const node of activeOscillators) {
        try {
            node.stop();
            node.disconnect();
        } catch (_) {
            // Already stopped
        }
    }
    activeOscillators = [];
}

function playToneBurst(freqs, durationMs, gainLevel = 0.14, useRingbackOutput = false) {
    const ctx = getAudioContext();
    if (!ctx) return;

    if (ctx.state === "suspended") {
        ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    const durationSec = durationMs / 1000;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainLevel, now + 0.03);
    gain.gain.setValueAtTime(gainLevel, Math.max(now + 0.04, now + durationSec - 0.05));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    const destination = useRingbackOutput ? getRingbackDestination(ctx) : ctx.destination;
    gain.connect(destination || ctx.destination);

    for (const freq of freqs) {
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now);
        osc.connect(gain);
        osc.start(now);
        osc.stop(now + durationSec + 0.02);
        activeOscillators.push(osc);
    }
}

export function startRingback(speakerOn = false) {
    if (currentMode === "ringback") return;
    stopRingtones();
    currentMode = "ringback";

    // On native Android, play ringback via USAGE_VOICE_COMMUNICATION AudioTrack
    // so it strictly uses the earpiece (or headset) when speaker is OFF
    const nativeAudio = getNativeAudioPlugin();
    if (nativeAudio) {
        nativeAudio.startRingback({ speaker: Boolean(speakerOn) }).catch(() => {});
        return;
    }

    // Standard gentle caller ringback on web: 440Hz + 480Hz (1.2s on, 2.3s off)
    const play = () => playToneBurst([440, 480], 1200, 0.08, true);
    play();
    ringInterval = setInterval(play, 3500);
}

export function startRingtone() {
    if (currentMode === "ringtone") return;
    stopRingtones();
    currentMode = "ringtone";

    // On native Android, always use the phone's own default incoming ringtone
    const nativeAudio = window.Capacitor?.Plugins?.DialBridgeAudio;
    if (nativeAudio && typeof nativeAudio.startIncomingRingtone === "function") {
        nativeAudio.startIncomingRingtone().catch(() => {});
        return;
    }

    // Website / laptop fallback chime + vibrate if supported
    const play = () => {
        playToneBurst([523.25, 659.25], 400, 0.18, false);
        setTimeout(() => {
            if (currentMode === "ringtone") {
                playToneBurst([659.25, 783.99], 450, 0.18, false);
            }
        }, 480);
        if (typeof navigator.vibrate === "function") {
            try {
                navigator.vibrate([350, 150, 350]);
            } catch (_) {
                // Vibration blocked/unsupported
            }
        }
    };
    play();
    ringInterval = setInterval(play, 2400);
}

export function stopRingtones() {
    currentMode = null;
    if (ringInterval !== null) {
        clearInterval(ringInterval);
        ringInterval = null;
    }
    stopActiveNodes();
    if (ringbackAudioEl) {
        try {
            ringbackAudioEl.pause();
        } catch (_) {
            // Ignore
        }
    }
    const nativeAudio = window.Capacitor?.Plugins?.DialBridgeAudio;
    if (nativeAudio && typeof nativeAudio.stopRingback === "function") {
        nativeAudio.stopRingback().catch(() => {});
    }
    if (nativeAudio && typeof nativeAudio.stopIncomingRingtone === "function") {
        nativeAudio.stopIncomingRingtone().catch(() => {});
    }
    if (typeof navigator.vibrate === "function") {
        try {
            navigator.vibrate(0);
        } catch (_) {
            // Ignore
        }
    }
}
