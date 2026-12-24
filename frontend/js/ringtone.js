let audioCtx = null;
let ringInterval = null;
let activeOscillators = [];
let currentMode = null; // "ringback" | "ringtone" | null

function getAudioContext() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!audioCtx) {
        audioCtx = new AudioCtx();
    }
    return audioCtx;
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

function playToneBurst(freqs, durationMs, gainLevel = 0.14) {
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
    gain.connect(ctx.destination);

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

export function startRingback() {
    if (currentMode === "ringback") return;
    stopRingtones();
    currentMode = "ringback";

    // Standard gentle caller ringback: 440Hz + 480Hz (1.2s on, 2.3s off)
    const play = () => playToneBurst([440, 480], 1200, 0.08);
    play();
    ringInterval = setInterval(play, 3500);
}

export function startRingtone() {
    if (currentMode === "ringtone") return;
    stopRingtones();
    currentMode = "ringtone";

    // Clear incoming phone ringtone: dual harmonic chime + vibrate on mobile
    const play = () => {
        playToneBurst([523.25, 659.25], 400, 0.18);
        setTimeout(() => {
            if (currentMode === "ringtone") {
                playToneBurst([659.25, 783.99], 450, 0.18);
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
    if (typeof navigator.vibrate === "function") {
        try {
            navigator.vibrate(0);
        } catch (_) {
            // Ignore
        }
    }
}
