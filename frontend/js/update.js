import { APP_VERSION } from "./version.js";

const REMOTE_VERSION_URL = "https://dialbridge.onrender.com/version.json";

export function compareVersions(a, b) {
    const partsA = String(a).split(".").map(n => parseInt(n, 10) || 0);
    const partsB = String(b).split(".").map(n => parseInt(n, 10) || 0);
    const len = Math.max(partsA.length, partsB.length);

    for (let i = 0; i < len; i++) {
        const diff = (partsA[i] || 0) - (partsB[i] || 0);
        if (diff !== 0) return diff;
    }
    return 0;
}

export async function checkForUpdates() {
    // Only prompt for APK downloads inside the native Android app
    const isNativeApp =
        typeof window.Capacitor?.isNativePlatform === "function" &&
        window.Capacitor.isNativePlatform();
    if (!isNativeApp) return;

    try {
        const response = await fetch(`${REMOTE_VERSION_URL}?t=${Date.now()}`, {
            cache: "no-store"
        });

        if (!response.ok) return;

        const data = await response.json();

        if (data?.version && data?.apk && compareVersions(data.version, APP_VERSION) > 0) {
            const update = confirm(
                `New version ${data.version} is available (you have ${APP_VERSION}). Download now?`
            );

            if (update) {
                const opened = window.open(data.apk, "_system");
                if (!opened) {
                    window.open(data.apk, "_blank", "noopener,noreferrer");
                }
            }
        }
    } catch (err) {
        console.error("Update check failed:", err);
    }
}