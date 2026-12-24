import {
    myNumber,
    SESSION_ID,
    isLoggingOut,
    setMyNumber,
    setSocket,
    setIsLoggingOut,
    socket
} from "./state.js";

import { Store } from "./storage.js";
import { switchTab } from "./ui.js";
import { loadCallHistory } from "./history.js";
import { enableDialpadKeyboard } from "./dialpad.js";
import { setupSocketEvents } from "./socket.js";
import { cleanupCall } from "./webrtc.js";
import { stopTimer } from "./timer.js";

import {
    ref,
    set,
    onDisconnect,
    update,
    onValue
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

import {
    rtdb,
    formatPhone
} from "./firebase.js";

window.sendOTP = () => {
    let phone = document.getElementById('phone').value.trim().replace(/\D/g, "");
    const message = document.getElementById('msg');

    if (phone.length !== 10) {
        message.innerText = "Enter valid 10-digit phone number";
        message.className = "error";
        return;
    }

    Store.setItem("tempPhone", "+91" + phone);

    document.querySelector('.login-box').classList.add('hidden');
    document.getElementById('otpBox').classList.remove('hidden');

    message.innerText = "OTP sent";
    message.className = "success";

    setTimeout(() => {
        const otpInput = document.getElementById("otp");
        otpInput?.focus();
    }, 200);
};

window.verifyOTP = async () => {
    const otp = document.getElementById('otp').value.trim();
    const message = document.getElementById('msg');

    try {
        if (otp === "123456") {
            setMyNumber(Store.getItem("tempPhone"));
            if (!myNumber) {
                throw new Error("Phone number missing");
            }
            Store.setItem("userNumber", myNumber);

            message.innerText = "Login Successful";
            message.className = "success";

            setTimeout(() => {
                startApp();
            }, 200);
        } else {
            throw new Error("Invalid OTP");
        }
    } catch (error) {
        message.innerText = error.message;
        message.className = "error";
    }
};

let presenceInterval = null;
let sessionUnsubscribe = null;
let activeUserStatusRef = null;

function stopSessionTracking() {
    if (presenceInterval) {
        clearInterval(presenceInterval);
        presenceInterval = null;
    }
    if (sessionUnsubscribe) {
        try {
            sessionUnsubscribe();
        } catch (err) {
            console.error("Failed to unsubscribe session listener:", err);
        }
        sessionUnsubscribe = null;
    }
}

function disconnectSocketPermanently() {
    if (!socket) return;
    try {
        if (socket.io?.opts) {
            socket.io.opts.reconnection = false;
        }
        socket.disconnect();
    } catch (err) {
        console.error("Failed to disconnect socket:", err);
    }
}

export function handleForcedLogout(reason = "Your account was opened on another device") {
    if (isLoggingOut) return;
    setIsLoggingOut(true);

    stopSessionTracking();
    cleanupCall();
    stopTimer();

    // Cancel onDisconnect so this kicked device does NOT mark the active new device offline
    if (activeUserStatusRef) {
        try {
            onDisconnect(activeUserStatusRef).cancel();
        } catch (err) {
            console.error("Failed to cancel onDisconnect:", err);
        }
        activeUserStatusRef = null;
    }

    Store.removeItem("userNumber");
    Store.removeItem("tempPhone");
    setMyNumber(null);
    disconnectSocketPermanently();

    alert(reason);
    location.reload();
}

window.logout = async () => {
    if (!myNumber || isLoggingOut) return;
    setIsLoggingOut(true);

    const statusRef = activeUserStatusRef || ref(rtdb, "status/" + myNumber);
    stopSessionTracking();
    cleanupCall();
    stopTimer();

    try {
        await set(statusRef, {
            online: false,
            lastSeen: Date.now()
        });
    } catch (err) {
        console.error("Failed to update status on logout:", err);
    }

    disconnectSocketPermanently();
    Store.removeItem("userNumber");
    Store.removeItem("tempPhone");
    setMyNumber(null);
    location.reload();
};

export async function startApp() {
    setIsLoggingOut(false);
    setMyNumber(myNumber || Store.getItem("userNumber"));
    if (!myNumber) return;

    const userStatusRef = ref(rtdb, "status/" + myNumber);
    const sessionRef = ref(rtdb, "sessions/" + myNumber);
    activeUserStatusRef = userStatusRef;

    switchTab("dialpad");

    document.getElementById("userLabel").innerText = "You: +91 " + formatPhone(myNumber);
    document.getElementById('login').style.display = 'none';
    document.getElementById('app').style.display = 'block';

    enableDialpadKeyboard();
    loadCallHistory(myNumber);

    // Connect Socket.IO immediately so single-session logout, online count, and random call work even if RTDB is slow
    setSocket(
        io("https://dialbridge.onrender.com", {
            query: { userId: myNumber },
            transports: ["websocket"]
        })
    );

    socket.on("connect", () => {
        if (!isLoggingOut && myNumber) {
            socket.emit("register", {
                phone: myNumber,
                sessionId: SESSION_ID
            });
        }
    });

    setupSocketEvents();

    // Sync presence & single-session state with Firebase RTDB as secondary channel
    try {
        await set(userStatusRef, {
            online: true,
            lastSeen: Date.now()
        });

        await set(sessionRef, {
            sessionId: SESSION_ID,
            updatedAt: Date.now()
        });

        if (isLoggingOut) return;

        sessionUnsubscribe = onValue(sessionRef, (snap) => {
            if (isLoggingOut) return;
            const data = snap.val();
            if (!data || !data.sessionId) return;

            if (data.sessionId !== SESSION_ID) {
                handleForcedLogout("Your account was opened on another device");
            }
        });

        onDisconnect(userStatusRef).set({
            online: false,
            lastSeen: Date.now()
        });

        if (presenceInterval) {
            clearInterval(presenceInterval);
        }
        presenceInterval = setInterval(() => {
            if (isLoggingOut) return;
            update(userStatusRef, {
                lastSeen: Date.now()
            }).catch(() => {});
        }, 30000);
    } catch (err) {
        console.error("Firebase session sync failed:", err);
    }
}