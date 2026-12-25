import { formatCaller } from "./firebase.js";

import {
    currentCallUser,
    currentCallUserName,
    caller,
    callerName,
    number,
    setNumber,
    setIsSpeakerOn,
    setCallType,
    setIsCameraOff,
    setIsChatOpen,
    setUnreadChatCount,
    callType,
    CALL_STATE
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

    const screen = document.getElementById("callScreen");
    if (screen) {
        screen.classList.toggle("video-mode", callType === "video");
        screen.classList.toggle("call-accepted", CALL_STATE === "IN_CALL");
    }

    document.getElementById("remoteMuteIndicator").style.display = "none";
}

export function clearChatMessages() {
    const list = document.getElementById("chatMessages");
    if (list) list.innerHTML = "";
    const input = document.getElementById("chatInput");
    if (input) input.value = "";
    const panel = document.getElementById("callChatPanel");
    if (panel) panel.classList.remove("open");
    setIsChatOpen(false);
    updateChatBadge(0);
}

export function updateChatBadge(count) {
    const safe = Math.max(0, Number(count) || 0);
    setUnreadChatCount(safe);
    const badge = document.getElementById("chatUnreadBadge");
    if (!badge) return;
    if (safe > 0) {
        badge.innerText = safe > 9 ? "9+" : String(safe);
        badge.style.display = "inline-flex";
    } else {
        badge.style.display = "none";
    }
}

export function appendChatMessage({ sender, text, isSelf = false, ts = Date.now() }) {
    const list = document.getElementById("chatMessages");
    if (!list || !text) return;

    const empty = list.querySelector(".chat-empty");
    if (empty) empty.remove();

    const row = document.createElement("div");
    row.className = `chat-msg ${isSelf ? "self" : "peer"}`;

    const meta = document.createElement("div");
    meta.className = "chat-meta";
    const timeStr = new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    meta.innerText = `${isSelf ? "You" : (sender || "Peer")} • ${timeStr}`;

    const bubble = document.createElement("div");
    bubble.className = "chat-bubble";
    bubble.innerText = text;

    row.appendChild(meta);
    row.appendChild(bubble);
    list.appendChild(row);
    list.scrollTop = list.scrollHeight;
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
    setCallType("audio");
    setIsCameraOff(false);
    window.Capacitor?.Plugins?.DialBridgeAudio?.resetAudio?.().catch(() => {});

    const screen = document.getElementById("callScreen");
    if (screen) {
        screen.classList.remove("video-mode", "call-accepted", "has-remote-video");
    }
    const localVideo = document.getElementById("localVideo");
    if (localVideo) {
        localVideo.style.opacity = "1";
    }
    const camBtn = document.getElementById("cameraBtn");
    if (camBtn) {
        camBtn.style.background = "";
        camBtn.setAttribute("aria-pressed", "false");
    }
    clearChatMessages();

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

    const reportBtn = document.getElementById("reportBtn");
    if (reportBtn) {
        reportBtn.disabled = false;
    }
    const reportModal = document.getElementById("reportModal");
    if (reportModal) {
        reportModal.classList.remove("open");
    }

    setNumber("");
    updateDisplay();
}

export function showReportWarningModal({ message, remaining, threshold = 5 } = {}) {
    const modal = document.getElementById("reportWarningModal");
    const msgEl = document.getElementById("reportWarningMessage");
    const countEl = document.getElementById("reportWarningCount");

    if (msgEl) {
        msgEl.innerText =
            message ||
            `Warning: You have been reported. You have ${remaining ?? 0} reports left. If you are reported ${threshold} times, you will be blocked by the platform. Beware and be careful!`;
    }
    if (countEl) {
        const safeRem = Math.max(0, Number(remaining) || 0);
        countEl.innerText = `${safeRem} ${safeRem === 1 ? "report" : "reports"} left before block`;
    }
    if (modal) {
        modal.classList.add("open");
    }
}

window.closeReportWarningModal = () => {
    const modal = document.getElementById("reportWarningModal");
    if (modal) modal.classList.remove("open");
};

export function showBlockedScreen(message, adminEmail = "amitjangra2004@gmail.com") {
    const overlay = document.getElementById("blockedOverlay");
    const msgEl = document.getElementById("blockedMessage");
    const emailEl = document.getElementById("blockedEmailLink");

    if (msgEl) {
        msgEl.innerText =
            message ||
            `Your account and device IP have been blocked after receiving 5 reports. Contact the administrator at ${adminEmail} to unblock or continue.`;
    }
    if (emailEl) {
        emailEl.innerText = adminEmail;
        emailEl.href = `mailto:${adminEmail}`;
    }
    if (overlay) {
        overlay.classList.add("open");
    }
}