let activeIncomingNotification = null;

export function requestNotificationPermission() {
    if (typeof Notification === "undefined") return;
    if (Notification.permission === "default") {
        Notification.requestPermission().catch(() => {});
    }
}

export function showIncomingCallNotification({ callerLabel, isRandom = false, callType = "audio" }) {
    if (typeof Notification === "undefined") return;
    if (Notification.permission !== "granted") return;

    // Notify when user is on another tab or another application
    const isAway = document.hidden || !document.hasFocus();
    if (!isAway) return;

    closeIncomingCallNotification();

    try {
        const isVideo = callType === "video";
        const title = isRandom
            ? (isVideo ? "Incoming Random Video Call" : "Incoming Random Call")
            : (isVideo ? "Incoming Video Call" : "Incoming DialBridge Call");
        const body = callerLabel
            ? `${callerLabel} is calling you`
            : "Tap to answer call";

        activeIncomingNotification = new Notification(title, {
            body,
            icon: "/icons/icon-192.png",
            tag: "dialbridge-incoming-call",
            requireInteraction: true,
            renotify: true
        });

        activeIncomingNotification.onclick = () => {
            try {
                window.focus();
            } catch (_) {
                // Ignore
            }
            closeIncomingCallNotification();
        };
    } catch (err) {
        console.warn("Incoming call notification failed:", err);
    }
}

export function clearNativeCallNotification() {
    window.Capacitor?.Plugins?.DialBridgePush?.clearCallNotification?.().catch(() => {});
}

export async function initNativePushAndGetToken() {
    const pushPlugin = window.Capacitor?.Plugins?.DialBridgePush;
    if (!pushPlugin || typeof pushPlugin.requestPermissionAndGetToken !== "function") {
        return null;
    }
    try {
        const res = await pushPlugin.requestPermissionAndGetToken();
        return res?.token || null;
    } catch (err) {
        console.warn("Native push setup failed:", err);
        return null;
    }
}

export function closeIncomingCallNotification() {
    if (activeIncomingNotification) {
        try {
            activeIncomingNotification.close();
        } catch (_) {
            // Ignore
        }
        activeIncomingNotification = null;
    }
    clearNativeCallNotification();
}

export function showMissedCallNotification(calls) {
    if (!Array.isArray(calls) || calls.length === 0) return;

    const latest = calls[calls.length - 1];
    const callerLabel = latest?.displayLabel || "Someone";
    const title =
        calls.length === 1
            ? "Missed DialBridge Call"
            : `${calls.length} Missed DialBridge Calls`;
    const body =
        calls.length === 1
            ? `You missed a call from ${callerLabel}`
            : `Latest missed call from ${callerLabel}`;

    // 1. OS / Browser notification when permitted
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        try {
            const notif = new Notification(title, {
                body,
                icon: "/icons/icon-192.png",
                tag: "dialbridge-missed-call"
            });
            notif.onclick = () => {
                try {
                    window.focus();
                } catch (_) {
                    // Ignore
                }
                notif.close();
            };
        } catch (err) {
            console.warn("Missed call notification failed:", err);
        }
    }

    // 2. Always show a dismissible in-app banner so Android/web users never miss it
    showInAppBanner(title, body);
}

function showInAppBanner(title, body) {
    const existing = document.getElementById("missedCallBanner");
    if (existing) existing.remove();

    const banner = document.createElement("div");
    banner.id = "missedCallBanner";
    banner.className = "missed-call-banner";
    banner.setAttribute("role", "status");

    const textWrap = document.createElement("div");
    textWrap.className = "missed-call-text";

    const titleEl = document.createElement("strong");
    titleEl.innerText = title;

    const bodyEl = document.createElement("span");
    bodyEl.innerText = body;

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "missed-call-close";
    closeBtn.setAttribute("aria-label", "Dismiss notification");
    closeBtn.innerText = "✕";
    closeBtn.addEventListener("click", () => banner.remove());

    textWrap.appendChild(titleEl);
    textWrap.appendChild(bodyEl);
    banner.appendChild(textWrap);
    banner.appendChild(closeBtn);
    document.body.appendChild(banner);

    setTimeout(() => {
        if (banner.isConnected) banner.remove();
    }, 10000);
}
