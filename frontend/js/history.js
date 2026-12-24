import { db, formatPhone } from "./firebase.js";

import {
    collection,
    query,
    where,
    onSnapshot
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

import { setNumber } from "./state.js";

import { switchTab } from "./ui.js";

import { updateDisplay } from "./dialpad.js";

export async function loadCallHistory(userNumber) {
    const q = query(
        collection(db, "call_logs"),
        where("participants", "array-contains", userNumber)
    );
    onSnapshot(q, (snap) => {
        const historyHTML = [];

        snap.forEach(doc => {
            const data = doc.data();

            const isOutgoing = data.caller === userNumber;

            historyHTML.push({
                num: isOutgoing ? data.receiver : data.caller,
                dur: data.duration ?? 0,
                type: isOutgoing ? "out" : "in",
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
            const safeNum = String(item.num || "").replace(/[^+\d]/g, "");

            return `
    <div class="history-item" onclick="dialFromHistory('${safeNum}')">
        <div class="history-icon ${item.type}">
            ${item.type === "out" ? "↗" : "↙"}
        </div>
        <div class="history-info">
            <div class="history-num">+91 ${formatPhone(safeNum)}</div>
            <div class="history-dur">
                ${item.dur}s • ${formatted}
            </div>
        </div>
    </div>
    `;
        }).join("");
    });
}

export function dialFromHistory(num) {
    setNumber(String(num || "").replace(/^\+91\s?/, ""));
    updateDisplay();

    switchTab("dialpad");
}

window.dialFromHistory = dialFromHistory;