import { formatCaller } from "./firebase.js";

import {
    currentCallUser,
    currentCallUserName,
    caller,
    callerName,
    number,
    setNumber,
    setIsSpeakerOn
} from "./state.js";

import { updateDisplay } from "./dialpad.js";
import { stopRingtones } from "./ringtone.js";
import { closeIncomingCallNotification } from "./notifications.js";

export function generateAvatar(number) {
    const colors = [
        ["#7c3aed", "#06b6d4"],
        ["#ff6b6b", "#f59e0b"],
        ["#06b6d4", "#3b82f6"],
        ["#10b981", "#14b8a6"],
        ["#ec4899", "#8b5cf6"],
        ["#f97316", "#ef4444"]
    ];

    let hash = 0;

    for (let i = 0; i < number.length; i++) {
        hash += number.charCodeAt(i);
    }

    const theme = colors[hash % colors.length];

    const avatar = document.getElementById("callAvatar");

    if (avatar) {
        avatar.style.background =
            `linear-gradient(135deg, ${theme[0]}, ${theme[1]})`;
    }

    document.getElementById("avatarLetter").innerText = "📞";
}

export function switchTab(tab) {
    const history = document.getElementById("historySection");
    const dialpad = document.getElementById("dialpadSection");

    if (!history || !dialpad) return;

    if (tab === "history") {
        history.style.display = "flex";
        dialpad.style.display = "none";
    } else {
        history.style.display = "none";
        dialpad.style.display = "flex";
    }

    document.querySelectorAll('.tab-btn').forEach(btn => {
        const isSelected = btn.dataset.tab === tab;
        btn.classList.toggle('active', isSelected);
        btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    });
}

window.switchTab = switchTab;

export function showDialer() {
    document.getElementById("dialer").style.display = "flex";
    document.getElementById("callScreen").style.display = "none";
}

export function showCallScreen(status) {
    document.getElementById("dialer").style.display = "none";
    document.getElementById("callScreen").style.display = "flex";

    document.getElementById("status").innerText = status;

    const user = currentCallUser || caller || number;
    const displayLabel = currentCallUserName || callerName || formatCaller(user);

    if (user) {
        generateAvatar(user);
        document.getElementById("callUser").innerText = displayLabel;
    } else {
        document.getElementById("callUser").innerText = "";
    }

    document.getElementById("remoteMuteIndicator").style.display = "none";
}

export function updateOnlineUsersUI(count, available = count, signedInCount = count, wakingCount = 0) {
    const textEl = document.getElementById("onlineCountText");
    const badgeEl = document.getElementById("onlineUsersBadge");
    const randomBtn = document.getElementById("randomCallBtn");

    const safeCount = Math.max(0, Number(count) || 0);
    const safeAvailable = Math.max(0, Number(available) || 0);
    const safeWaking = Math.max(0, Number(wakingCount) || 0);
    const safeSignedIn = Math.max(safeCount + safeWaking, Number(signedInCount) || 0);
    const effectiveActive = safeCount + safeWaking;
    const backgroundCount = Math.max(0, safeSignedIn - effectiveActive);

    if (textEl) {
        textEl.innerText = backgroundCount > 0
            ? `${safeSignedIn} online (${effectiveActive} active)`
            : `${safeSignedIn} online`;
    }
    if (badgeEl) {
        badgeEl.classList.toggle("is-online", safeSignedIn > 0);
        badgeEl.title = backgroundCount > 0
            ? `${safeSignedIn} signed in (${effectiveActive} active right now, ${backgroundCount} in background)`
            : `${safeSignedIn} user${safeSignedIn === 1 ? "" : "s"} online (${safeAvailable} available)`;
    }
    if (randomBtn) {
        randomBtn.title = safeCount > 1
            ? `Random call (${Math.max(0, safeAvailable - 1)} others available)`
            : "Random call (no other users online)";
    }
}

export function resetUI() {
    stopRingtones();
    closeIncomingCallNotification();
    showDialer();

    document.getElementById("incoming").style.display = "none";
    const incomingLabel = document.querySelector("#incoming .incoming-label");
    if (incomingLabel) {
        incomingLabel.innerText = "Incoming Call";
    }

    document.getElementById("status").innerText = "Ringing...";

    const remoteAudio =
        document.getElementById("remoteAudio");

    if (remoteAudio) {
        remoteAudio.pause();
        remoteAudio.srcObject = null;
        if (typeof remoteAudio.setSinkId === "function" && remoteAudio.sinkId && remoteAudio.sinkId !== "default") {
            remoteAudio.setSinkId("default").catch(() => {});
        }
    }

    setIsSpeakerOn(false);
    window.Capacitor?.Plugins?.DialBridgeAudio?.resetAudio?.().catch(() => {});

    const speakerBtn =
        document.getElementById("speakerBtn");
    const speakerSvg = speakerBtn?.querySelector("svg");

    if (speakerBtn) {
        speakerBtn.style.background = "";
        speakerBtn.setAttribute("aria-pressed", "false");
    }
    if (speakerSvg) {
        speakerSvg.style.color = "var(--color-text-muted)";
    }

    const muteBtn = document.getElementById("muteBtn");
    const muteSvg = muteBtn?.querySelector("svg");
    if (muteBtn) {
        muteBtn.style.background = "";
    }
    if (muteSvg) {
        muteSvg.style.color = "var(--color-text-muted)";
    }

    const remoteIndicator = document.getElementById("remoteMuteIndicator");
    if (remoteIndicator) {
        remoteIndicator.style.display = "none";
    }

    setNumber("");
    updateDisplay();
}