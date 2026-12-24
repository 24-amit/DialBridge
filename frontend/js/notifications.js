let activeIncomingNotification = null;

export function requestNotificationPermission() {
    if (typeof Notification === "undefined") return;
    if (Notification.permission === "default") {
        Notification.requestPermission().catch(() => {});
    }
}

export function showIncomingCallNotification({ callerLabel, isRandom = false }) {
    if (typeof Notification === "undefined") return;
    if (Notification.permission !== "granted") return;

    // Notify when user is on another tab or another application
    const isAway = document.hidden || !document.hasFocus();
    if (!isAway) return;

    closeIncomingCallNotification();

    try {
        const title = isRandom ? "Incoming Random Call" : "Incoming DialBridge Call";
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

export function closeIncomingCallNotification() {
    if (activeIncomingNotification) {
        try {
            activeIncomingNotification.close();
        } catch (_) {
            // Ignore
        }
        activeIncomingNotification = null;
    }
}
