let callSeconds = 0;
let callTimerInterval = null;

export function startTimer() {
    stopTimer();
    callSeconds = 0;

    const statusEl = document.getElementById("status");
    if (statusEl) {
        statusEl.innerText = formatTime(0);
    }

    callTimerInterval = setInterval(() => {
        callSeconds++;
        const el = document.getElementById("status");
        if (el) {
            el.innerText = formatTime(callSeconds);
        }
    }, 1000);
}

export function stopTimer() {
    if (callTimerInterval !== null) {
        clearInterval(callTimerInterval);
        callTimerInterval = null;
    }
    callSeconds = 0;
}

export function formatTime(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;

    return `${m}:${s < 10 ? "0" : ""}${s}`;
}