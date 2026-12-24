import { number, setNumber, CALL_STATE } from "./state.js";

const deleteBtn = document.getElementById("deleteBtn");
let holdTimer = null;
let isHolding = false;
let keyboardEnabled = false;

export function updateDisplay() {
    const text = document.getElementById('numberText');
    const cursor = document.getElementById('cursor');
    const bar = document.getElementById('number');
    if (!text || !cursor || !bar) return;

    if (number) {
        text.innerText = "+91 " + number;
        cursor.style.display = 'inline-block';
        bar.classList.add('has-number');
    } else {
        text.innerText = "";
        cursor.style.display = 'none';
        bar.classList.remove('has-number');
    }
}

window.press = (n) => {
    if (number.length >= 10) return;

    setNumber(number + n);
    updateDisplay();
};

window.removeNumber = () => {
    if (!number) return;
    setNumber(number.slice(0, -1));
    updateDisplay();
};

let backspaceStart = 0;
export function enableDialpadKeyboard() {
    if (keyboardEnabled) return;
    keyboardEnabled = true;

    document.body.setAttribute("tabindex", "0");

    setTimeout(() => {
        focusDialpad();
    }, 300);

    document.addEventListener("click", (e) => {
        if (e.target.closest("input, textarea, select")) return;
        focusDialpad();
    });

    document.addEventListener("keydown", (e) => {
        if (e.target.closest("input, textarea, select")) return;
        if (CALL_STATE !== "IDLE") return;
        if (e.repeat && e.key !== "Backspace") return;

        if (/^[0-9]$/.test(e.key)) {
            press(e.key);
            return;
        }

        if (e.key === "*") {
            press("*");
            return;
        }

        if (e.key === "#") {
            press("#");
            return;
        }

        if (e.key === "Enter") {
            e.preventDefault();

            if (/^\d{10}$/.test(number)) {
                makeCall();
            } else {
                alert("Enter valid 10-digit number");
            }
            return;
        }

        if (e.key === "Backspace") {
            e.preventDefault();

            if (e.repeat) return;

            backspaceStart = Date.now();
            removeNumber();
        }
    });

    document.addEventListener("keyup", (e) => {
        if (e.key !== "Backspace") return;
        if (!backspaceStart) return;

        const holdDuration = Date.now() - backspaceStart;
        backspaceStart = 0;

        if (holdDuration >= 500) {
            setNumber("");
            updateDisplay();
        }
    });
}

export function focusDialpad() {
    document.body.focus();
}

if (deleteBtn) {
    const cancelHold = () => {
        clearTimeout(holdTimer);
        holdTimer = null;
    };

    deleteBtn.addEventListener("click", () => {
        if (!isHolding) {
            removeNumber();
        }
        isHolding = false;
    });

    // START HOLD
    deleteBtn.addEventListener("pointerdown", (e) => {
        e.preventDefault();

        isHolding = false;
        cancelHold();

        holdTimer = setTimeout(() => {
            setNumber("");
            updateDisplay();
            isHolding = true;
        }, 500);
    });

    // END / CANCEL HOLD
    deleteBtn.addEventListener("pointerup", cancelHold);
    deleteBtn.addEventListener("pointerleave", cancelHold);
    deleteBtn.addEventListener("pointercancel", cancelHold);
}