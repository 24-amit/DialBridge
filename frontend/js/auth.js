import {
    myNumber,
    SESSION_ID,
    DEVICE_ID,
    isLoggingOut,
    setMyNumber,
    setSocket,
    setIsLoggingOut,
    socket
} from "./state.js";

import { Store } from "./storage.js";
import { switchTab, showBlockedScreen } from "./ui.js";
import { loadCallHistory } from "./history.js";
import { enableDialpadKeyboard } from "./dialpad.js";
import { setupSocketEvents, handleNativeCallAction } from "./socket.js";
import { cleanupCall } from "./webrtc.js";
import { stopTimer } from "./timer.js";
import {
    initNativePushAndGetToken,
    clearNativeCallNotification
} from "./notifications.js";

import {
    ref,
    set,
    onDisconnect,
    update,
    onValue
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

import {
    rtdb,
    auth,
    googleProvider,
    formatPhone,
    formatCaller
} from "./firebase.js";

import {
    signInWithPopup,
    signInWithCredential,
    signInAnonymously,
    signOut,
    GoogleAuthProvider
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

async function checkIfBlocked(userId = "") {
    try {
        const params = new URLSearchParams();
        if (userId) params.set("userId", userId);
        if (DEVICE_ID) params.set("deviceId", DEVICE_ID);
        const qs = params.toString() ? `?${params.toString()}` : "";
        const res = await fetch(`https://dialbridge.onrender.com/check-block${qs}`, {
            cache: "no-store"
        });
        if (!res.ok) return false;
        const data = await res.json();
        if (data?.blocked) {
            showBlockedScreen(data.message, data.adminEmail || "amitjangra2004@gmail.com");
            return true;
        }
    } catch (_) {
        // Fallback to server-side socket check during register
    }
    return false;
}

window.sendOTP = async () => {
    let phone = document.getElementById('phone').value.trim().replace(/\D/g, "");
    const message = document.getElementById('msg');

    if (phone.length !== 10) {
        message.innerText = "Enter valid 10-digit phone number";
        message.className = "error";
        return;
    }

    const fullPhone = "+91" + phone;
    if (await checkIfBlocked(fullPhone)) {
        return;
    }

    Store.setItem("tempPhone", fullPhone);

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
            const candidate = Store.getItem("tempPhone");
            if (!candidate) {
                throw new Error("Phone number missing");
            }
            if (await checkIfBlocked(candidate)) {
                return;
            }
            setMyNumber(candidate);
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

const GOOGLE_WEB_CLIENT_ID = "384269588542-9ai1r7hjinkph79loguquihegpskh64l.apps.googleusercontent.com";

function isNativeAndroid() {
    const cap = window.Capacitor;
    return Boolean(
        cap && (
            (typeof cap.isNativePlatform === "function" && cap.isNativePlatform()) ||
            (typeof cap.getPlatform === "function" && cap.getPlatform() === "android")
        )
    );
}

function finishGoogleSignIn(user, message) {
    const safeId = "google_" + user.uid.slice(0, 12);
    const displayName = user.displayName || user.email || "Google User";

    setMyNumber(safeId);
    Store.setItem("userNumber", safeId);
    Store.setItem("userDisplayName", displayName);
    Store.setItem("userAuthType", "google");

    message.innerText = "Google Login Successful";
    message.className = "success";

    setTimeout(() => {
        startApp();
    }, 150);
}

function tryGoogleOneTap() {
    return new Promise((resolve, reject) => {
        const gsi = window.google?.accounts?.id;
        if (!gsi) {
            reject(new Error("GSI_UNAVAILABLE"));
            return;
        }

        let settled = false;
        const done = (fn, val) => {
            if (settled) return;
            settled = true;
            fn(val);
        };

        try {
            gsi.initialize({
                client_id: GOOGLE_WEB_CLIENT_ID,
                use_fedcm_for_prompt: true,
                auto_select: false,
                callback: async (response) => {
                    if (!response?.credential) {
                        done(reject, new Error("GSI_NO_CREDENTIAL"));
                        return;
                    }
                    try {
                        const credential = GoogleAuthProvider.credential(response.credential);
                        const result = await signInWithCredential(auth, credential);
                        done(resolve, result.user);
                    } catch (err) {
                        done(reject, err);
                    }
                }
            });

            gsi.prompt((notification) => {
                if (
                    notification.isNotDisplayed?.() ||
                    notification.isSkippedMoment?.() ||
                    notification.isDismissedMoment?.()
                ) {
                    const reason =
                        notification.getNotDisplayedReason?.() ||
                        notification.getSkippedReason?.() ||
                        notification.getDismissedReason?.() ||
                        "dismissed";
                    if (reason === "credential_returned") return;
                    done(reject, new Error(`GSI_${reason}`));
                }
            });
        } catch (err) {
            done(reject, err);
        }
    });
}

window.loginWithGoogle = async () => {
    const message = document.getElementById("msg");
    message.innerText = "Signing in with Google...";
    message.className = "";

    if (await checkIfBlocked("")) {
        message.innerText = "";
        return;
    }

    try {
        let user;
        const nativeAuth = window.Capacitor?.Plugins?.FirebaseAuthentication;

        if (isNativeAndroid() && nativeAuth) {
            // Native in-app Google account bottom sheet (never opens Chrome)
            const nativeResult = await nativeAuth.signInWithGoogle();
            const idToken = nativeResult?.credential?.idToken;
            if (!idToken) {
                throw new Error("Could not retrieve Google ID token");
            }
            const credential = GoogleAuthProvider.credential(idToken);
            const result = await signInWithCredential(auth, credential);
            user = result.user;
        } else {
            // Website: prefer same-window Google One Tap / FedCM account picker
            try {
                user = await tryGoogleOneTap();
            } catch (oneTapErr) {
                const msg = String(oneTapErr?.message || "");
                if (/GSI_opt_out_or_no_session|GSI_suppressed_by_user|GSI_user_cancel/i.test(msg)) {
                    throw new Error("Google sign-in cancelled");
                }
                const result = await signInWithPopup(auth, googleProvider);
                user = result.user;
            }
        }

        finishGoogleSignIn(user, message);
    } catch (error) {
        console.error("Google sign-in failed:", error);
        if (error?.code === "auth/operation-not-allowed") {
            message.innerText = "Enable Google Sign-In in Firebase Console → Authentication";
        } else if (
            error?.code === "auth/popup-closed-by-user" ||
            /cancel/i.test(error?.message || "")
        ) {
            message.innerText = "Google sign-in cancelled";
        } else {
            message.innerText = error?.message || "Google sign-in failed";
        }
        message.className = "error";
    }
};

window.loginAsGuest = async () => {
    const message = document.getElementById("msg");
    message.innerText = "Signing in as Guest...";
    message.className = "";

    if (await checkIfBlocked("")) {
        message.innerText = "";
        return;
    }

    let guestId;
    try {
        const result = await signInAnonymously(auth);
        guestId = "guest_" + result.user.uid.slice(0, 6);
    } catch (error) {
        console.warn("Firebase anonymous auth unavailable, using local guest ID:", error?.code || error);
        guestId = "guest_" + Math.floor(100000 + Math.random() * 900000);
    }

    if (await checkIfBlocked(guestId)) {
        message.innerText = "";
        return;
    }

    setMyNumber(guestId);
    Store.setItem("userNumber", guestId);
    Store.setItem("userDisplayName", formatCaller(guestId));
    Store.setItem("userAuthType", "guest");

    message.innerText = "Guest Login Successful";
    message.className = "success";

    setTimeout(() => {
        startApp();
    }, 150);
};

let presenceInterval = null;
let sessionUnsubscribe = null;
let activeUserStatusRef = null;
let cachedFcmToken = null;
let reconnectListenersBound = false;
let nativeCallActionBound = false;

function consumeAndHandleNativeCallAction() {
    const pushPlugin = window.Capacitor?.Plugins?.DialBridgePush;
    if (!pushPlugin || typeof pushPlugin.consumePendingCallAction !== "function") return;
    pushPlugin.consumePendingCallAction()
        .then((data) => {
            if (data?.action) {
                handleNativeCallAction(data);
            }
        })
        .catch(() => {});
}

function bindNativeCallActionListeners() {
    if (nativeCallActionBound || !isNativeAndroid()) return;
    const pushPlugin = window.Capacitor?.Plugins?.DialBridgePush;
    if (!pushPlugin || typeof pushPlugin.addListener !== "function") return;
    nativeCallActionBound = true;

    pushPlugin.addListener("callAction", (data) => {
        if (!isLoggingOut && data?.action) {
            handleNativeCallAction(data);
        }
    });
}

function registerFcmTokenIfReady() {
    if (isLoggingOut || !myNumber || !cachedFcmToken || !socket?.connected) return;
    socket.emit("register-fcm-token", {
        phone: myNumber,
        token: cachedFcmToken
    });
}

function registerSocketAndPresence() {
    if (isLoggingOut || !myNumber) return;

    if (socket) {
        if (!socket.connected) {
            try {
                socket.connect();
            } catch (_) {
                // Ignore reconnect errors
            }
        } else {
            const displayName = Store.getItem("userDisplayName") || formatCaller(myNumber);
            socket.emit("register", {
                phone: myNumber,
                sessionId: SESSION_ID,
                deviceId: DEVICE_ID,
                displayName
            });
            registerFcmTokenIfReady();
        }
    }

    if (activeUserStatusRef) {
        set(activeUserStatusRef, {
            online: true,
            lastSeen: Date.now()
        }).catch(() => {});
        // Keep user online in RTDB until explicit Logout (cancel any old onDisconnect hook)
        onDisconnect(activeUserStatusRef).cancel().catch?.(() => {});
    }
}

function bindReconnectListeners() {
    if (reconnectListenersBound) return;
    reconnectListenersBound = true;

    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") {
            registerSocketAndPresence();
            consumeAndHandleNativeCallAction();
        }
    });

    window.addEventListener("online", () => {
        registerSocketAndPresence();
    });
}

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
    clearNativeCallNotification();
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
    Store.removeItem("userDisplayName");
    Store.removeItem("userAuthType");
    document.documentElement.classList.remove("has-session");
    signOut(auth).catch(() => {});
    window.Capacitor?.Plugins?.FirebaseAuthentication?.signOut?.().catch(() => {});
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
    clearNativeCallNotification();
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

    if (socket?.connected && myNumber) {
        try {
            socket.emit("logout", { phone: myNumber });
        } catch (_) {
            // Ignore
        }
    }
    disconnectSocketPermanently();
    signOut(auth).catch(() => {});
    window.Capacitor?.Plugins?.FirebaseAuthentication?.signOut?.().catch(() => {});
    Store.removeItem("userNumber");
    Store.removeItem("tempPhone");
    Store.removeItem("userDisplayName");
    Store.removeItem("userAuthType");
    document.documentElement.classList.remove("has-session");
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

    const savedDisplay = Store.getItem("userDisplayName");
    const userLabelText = savedDisplay
        ? `You: ${savedDisplay}`
        : `You: +91 ${formatPhone(myNumber)}`;
    document.getElementById("userLabel").innerText = userLabelText;
    document.getElementById('login').style.display = 'none';
    document.getElementById('app').style.display = 'block';

    enableDialpadKeyboard();
    loadCallHistory(myNumber);
    bindReconnectListeners();

    // Prevent duplicate sockets if startApp() is ever invoked twice
    disconnectSocketPermanently();

    // Connect Socket.IO with polling fallback so strict networks don't flicker offline
    setSocket(
        io("https://dialbridge.onrender.com", {
            query: { userId: myNumber },
            transports: ["websocket", "polling"]
        })
    );

    socket.on("connect", () => {
        if (!isLoggingOut && myNumber) {
            const displayName = Store.getItem("userDisplayName") || formatCaller(myNumber);
            socket.emit("register", {
                phone: myNumber,
                sessionId: SESSION_ID,
                deviceId: DEVICE_ID,
                displayName
            });
            registerFcmTokenIfReady();
        }
    });

    setupSocketEvents();
    bindNativeCallActionListeners();

    // Request notification permission & register FCM token on Android for killed/Recents calls
    if (isNativeAndroid()) {
        consumeAndHandleNativeCallAction();
        initNativePushAndGetToken().then((token) => {
            if (token && !isLoggingOut) {
                cachedFcmToken = token;
                registerFcmTokenIfReady();
            }
        });
    }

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

        // Stay online in RTDB even if the tab/app closes; only explicit Logout sets online: false
        onDisconnect(userStatusRef).cancel().catch?.(() => {});

        if (presenceInterval) {
            clearInterval(presenceInterval);
        }
        presenceInterval = setInterval(() => {
            if (isLoggingOut) return;
            update(userStatusRef, {
                online: true,
                lastSeen: Date.now()
            }).catch(() => {});
        }, 30000);
    } catch (err) {
        console.error("Firebase session sync failed:", err);
    }
}