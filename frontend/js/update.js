import { APP_VERSION } from "./version.js";
import { Store } from "./storage.js";

const REMOTE_VERSION_URL = "https://dialbridge.onrender.com/version.json";
const UPDATE_SNOOZE_KEY = "updateSnoozedVersion";
const UPDATE_SNOOZE_AT_KEY = "updateSnoozedAt";
const UPDATE_COOLDOWN_MS = 24 * 60 * 60 * 1000; // 24 hours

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

export function shouldPromptForUpdate({
    remoteVersion,
    localVersion,
    snoozedVersion = null,
    snoozedAt = 0,
    now = Date.now(),
    cooldownMs = UPDATE_COOLDOWN_MS
}) {
    if (!remoteVersion || !localVersion) return false;
    if (compareVersions(remoteVersion, localVersion) <= 0) return false;

    if (
        snoozedVersion === remoteVersion &&
        Number(snoozedAt) > 0 &&
        now - Number(snoozedAt) < cooldownMs
    ) {
        return false;
    }

    return true;
}

function snoozeUpdateVersion(version) {
    Store.setItem(UPDATE_SNOOZE_KEY, version);
    Store.setItem(UPDATE_SNOOZE_AT_KEY, String(Date.now()));
}

function clearUpdateSnooze() {
    Store.removeItem(UPDATE_SNOOZE_KEY);
    Store.removeItem(UPDATE_SNOOZE_AT_KEY);
}

function showUpdateModal({ version, apk }) {
    if (document.getElementById("updateModalOverlay")) return;

    const overlay = document.createElement("div");
    overlay.id = "updateModalOverlay";
    overlay.className = "update-modal-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "updateModalTitle");

    const modal = document.createElement("div");
    modal.className = "update-modal";

    const title = document.createElement("h3");
    title.id = "updateModalTitle";
    title.className = "update-modal-title";
    title.innerText = "Update Available";

    const desc = document.createElement("p");
    desc.className = "update-modal-text";
    desc.innerText = `DialBridge v${version} is available (you have v${APP_VERSION}). Update now for the latest fixes and features.`;

    const actions = document.createElement("div");
    actions.className = "update-modal-actions";

    const laterBtn = document.createElement("button");
    laterBtn.type = "button";
    laterBtn.className = "update-btn-secondary";
    laterBtn.innerText = "Later";
    laterBtn.addEventListener("click", () => {
        snoozeUpdateVersion(version);
        overlay.remove();
    });

    const updateBtn = document.createElement("button");
    updateBtn.type = "button";
    updateBtn.className = "update-btn-primary";
    updateBtn.innerText = "Update Now";
    updateBtn.addEventListener("click", () => {
        snoozeUpdateVersion(version);
        overlay.remove();
        const opened = window.open(apk, "_system");
        if (!opened) {
            window.open(apk, "_blank", "noopener,noreferrer");
        }
    });

    actions.appendChild(laterBtn);
    actions.appendChild(updateBtn);
    modal.appendChild(title);
    modal.appendChild(desc);
    modal.appendChild(actions);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);
}

export async function checkForUpdates() {
    // Only prompt for APK updates inside the installed native Android app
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
        if (!data?.version || !data?.apk) return;

        if (compareVersions(data.version, APP_VERSION) <= 0) {
            clearUpdateSnooze();
            return;
        }

        const shouldShow = shouldPromptForUpdate({
            remoteVersion: data.version,
            localVersion: APP_VERSION,
            snoozedVersion: Store.getItem(UPDATE_SNOOZE_KEY),
            snoozedAt: Number(Store.getItem(UPDATE_SNOOZE_AT_KEY) || 0)
        });

        if (shouldShow) {
            showUpdateModal({ version: data.version, apk: data.apk });
        }
    } catch (err) {
        console.error("Update check failed:", err);
    }
}
