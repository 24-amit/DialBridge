function createSessionId() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
    }
    return "sess-" + Date.now() + "-" + Math.random().toString(36).slice(2, 11);
}

function getOrCreateDeviceId() {
    try {
        if (typeof localStorage !== "undefined") {
            let existing = localStorage.getItem("dialbridge_device_id");
            if (existing) return existing;
            const created = "dev-" + createSessionId();
            localStorage.setItem("dialbridge_device_id", created);
            return created;
        }
    } catch (_) {
        // Fallback when localStorage is unavailable
    }
    return "dev-" + createSessionId();
}

export let socket = null;
export let myNumber = null;
export let currentCallUser = null;
export let currentCallUserName = null;
export let callerName = null;
export let SESSION_ID = createSessionId();
export let DEVICE_ID = getOrCreateDeviceId();
export let number = "";

export let callStartTime = null;

export let caller = null;

export let peer = null;
export let localStream = null;

export let iceQueue = [];
export let isRemoteSet = false;

export let isMuted = false;
export let isSpeakerOn = false;
export let callType = "audio"; // "audio" | "video"
export let isCameraOff = false;
export let facingMode = "user"; // "user" | "environment"
export let isChatOpen = false;
export let unreadChatCount = 0;

export let CALL_STATE = "IDLE";

export let onlineUsersCount = 0;
export let availableUsersCount = 0;
export let isLoggingOut = false;

export function setSocket(v) {
    socket = v;
}

export function setMyNumber(v) {
    myNumber = v;
}

export function setCurrentCallUser(v) {
    currentCallUser = v;
}

export function setCurrentCallUserName(v) {
    currentCallUserName = v;
}

export function setCallerName(v) {
    callerName = v;
}

export function setNumber(v) {
    number = v;
}

export function setCaller(v) {
    caller = v;
}

export function setPeer(v) {
    peer = v;
}

export function setLocalStream(v) {
    localStream = v;
}

export function setCallState(v) {
    CALL_STATE = v;
}

export function setCallStartTime(v) {
    callStartTime = v;
}

export function setIsRemoteSet(v) {
    isRemoteSet = v;
}

export function setIceQueue(v) {
    iceQueue = v;
}

export function setIsMuted(v) {
    isMuted = v;
}

export function setIsSpeakerOn(v) {
    isSpeakerOn = v;
}

export function setCallType(v) {
    callType = v === "video" ? "video" : "audio";
}

export function setIsCameraOff(v) {
    isCameraOff = Boolean(v);
}

export function setFacingMode(v) {
    facingMode = v === "environment" ? "environment" : "user";
}

export function setIsChatOpen(v) {
    isChatOpen = Boolean(v);
}

export function setUnreadChatCount(v) {
    unreadChatCount = Math.max(0, Number(v) || 0);
}

export function setOnlineUsersCount(v) {
    onlineUsersCount = v;
}

export function setAvailableUsersCount(v) {
    availableUsersCount = v;
}

export function setIsLoggingOut(v) {
    isLoggingOut = v;
}