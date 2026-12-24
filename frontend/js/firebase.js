import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";

import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

import { getDatabase, ref } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

const firebaseConfig = {
    apiKey: "AIzaSyAT506FBua_PZxDnOl9Km4MWQSQ9mtJxEw",
    authDomain: "dialbridge-app.firebaseapp.com",
    projectId: "dialbridge-app",
    storageBucket: "dialbridge-app.firebasestorage.app",
    messagingSenderId: "384269588542",
    appId: "1:384269588542:android:bf723dbb62bb46ce0bd96f"
};

const app = initializeApp(firebaseConfig);

export const db = getFirestore(app);

export const rtdb = getDatabase(app);

export const getCallStateRef = (num) =>
    ref(rtdb, "call_state/" + num);

export const formatPhone = (num) => {
    return num ? num.replace(/^\+91\s?/, "") : "";
};