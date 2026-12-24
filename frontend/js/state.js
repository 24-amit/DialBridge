function createSessionId() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
    }
    return "sess-" + Date.now() + "-" + Math.random().toString(36).slice(2, 11);
}

export let socket = null;
export let myNumber = null;
export let currentCallUser = null;
export let currentCallUserName = null;
export let callerName = null;
export let SESSION_ID = createSessionId();
export let number = "";

export let callStartTime = null;

export let caller = null;

export let peer = null;
export let localStream = null;

export let iceQueue = [];
export let isRemoteSet = false;

export let isMuted = false;
export let isSpeakerOn = false;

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

export function setOnlineUsersCount(v) {
    onlineUsersCount = v;
}

export function setAvailableUsersCount(v) {
    availableUsersCount = v;
}

export function setIsLoggingOut(v) {
    isLoggingOut = v;
}