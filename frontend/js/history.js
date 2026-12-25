import { db, formatCaller } from "./firebase.js";

import {
    collection,
    query,
    where,
    onSnapshot
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

import { setNumber } from "./state.js";

import { switchTab } from "./ui.js";

import { updateDisplay } from "./dialpad.js";

function escapeHtml(text) {
    return String(text || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

export function sanitizeUserId(id) {
    return String(id || "").replace(/[^+A-Za-z0-9_-]/g, "");
}

export function resolveHistoryLabel(id, savedName) {
    const cleanName = savedName ? String(savedName).trim() : "";
    if (cleanName) return cleanName;
    return formatCaller(id);
}

let historyUnsubscribe = null;
let historyClickBound = false;

function bindHistoryClickHandler() {
    if (historyClickBound) return;
    const list = document.getElementById("historyList");
    if (!list) return;
    historyClickBound = true;

    list.addEventListener("click", (e) => {
        const item = e.target.closest(".history-item");
        if (!item) return;
        const id = item.dataset.peerId || "";
        const label = item.dataset.peerLabel || "";
        const type = item.dataset.callType || "audio";
        dialFromHistory(id, label, type);
    });
}

export async function loadCallHistory(userNumber) {
    if (historyUnsubscribe) {
        try {
            historyUnsubscribe();
        } catch (_) {
            // Ignore
        }
        historyUnsubscribe = null;
    }

    bindHistoryClickHandler();

    const q = query(
        collection(db, "call_logs"),
        where("participants", "array-contains", userNumber)
    );
    historyUnsubscribe = onSnapshot(
        q,
        (snap) => {
            const historyHTML = [];

            snap.forEach(doc => {
                const data = doc.data();
                const isOutgoing = data.caller === userNumber;
                const peerId = isOutgoing ? data.receiver : data.caller;
                const savedPeerName = isOutgoing ? data.receiverName : data.callerName;

                historyHTML.push({
                    id: peerId,
                    label: resolveHistoryLabel(peerId, savedPeerName),
                    dur: data.duration ?? 0,
                    type: isOutgoing ? "out" : "in",
                    callType: data.callType === "video" ? "video" : "audio",
                    ts: data.timestamp?.toDate() ?? null
                });
            });
            historyHTML.sort((a, b) => (b.ts?.getTime() ?? Date.now()) - (a.ts?.getTime() ?? Date.now()));

            const list = document.getElementById("historyList");
            if (!list) return;

            if (!historyHTML.length) {
                list.innerHTML = `
<div class="history-empty">
    <p>No recent calls</p>
</div>`;
                return;
            }

            list.innerHTML = historyHTML.map(item => {
                const formatted = item.ts
                    ? new Date(item.ts).toLocaleString()
                    : "Just now";
                const safeId = sanitizeUserId(item.id);
                const safeLabel = escapeHtml(item.label);
                const modeTag = item.callType === "video" ? "📹 " : "";

                return `
    <div class="history-item" data-peer-id="${safeId}" data-peer-label="${safeLabel}" data-call-type="${item.callType}">
        <div class="history-icon ${item.type}">
            ${item.type === "out" ? "↗" : "↙"}
        </div>
        <div class="history-info">
            <div class="history-num">${modeTag}${safeLabel}</div>
            <div class="history-dur">
                ${item.dur}s • ${formatted}
            </div>
        </div>
    </div>
    `;
            }).join("");
        },
        (err) => {
            console.error("Failed to load call history:", err);
        }
    );
}

export function dialFromHistory(id, label, callType = "audio") {
    const safeId = sanitizeUserId(id);
    if (!safeId) return;

    // Phone numbers load into dialpad; Google/Guest IDs call directly over Socket.IO
    if (/^\+91\d{10}$/.test(safeId) || /^\d{10}$/.test(safeId)) {
        setNumber(safeId.replace(/^\+91\s?/, ""));
        updateDisplay();
        switchTab("dialpad");
        return;
    }

    if (typeof window.makeDirectCall === "function") {
        window.makeDirectCall(safeId, label || formatCaller(safeId), callType === "video" ? "video" : "audio");
    }
}

window.dialFromHistory = dialFromHistory;
