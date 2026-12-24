import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";

import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

import { getDatabase } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

import { getAuth, GoogleAuthProvider } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

const firebaseConfig = {
    apiKey: "AIzaSyBelJ_nwJMnrrxjcLf8L9-a7_9CjJaOBK8",
    authDomain: "dialbridge-app.firebaseapp.com",
    projectId: "dialbridge-app",
    storageBucket: "dialbridge-app.firebasestorage.app",
    messagingSenderId: "384269588542",
    appId: "1:384269588542:web:f3e11e72d02ecc990bd96f",
    measurementId: "G-SJ7M0GHVPP",
    databaseURL: "https://dialbridge-app-default-rtdb.firebaseio.com/"
};

const app = initializeApp(firebaseConfig);

export const db = getFirestore(app);

export const rtdb = getDatabase(app);

export const auth = getAuth(app);

export const googleProvider = new GoogleAuthProvider();

export const formatPhone = (num) => {
    return num ? num.replace(/^\+91\s?/, "") : "";
};

export const formatCaller = (id) => {
    if (!id) return "";
    if (String(id).startsWith("guest_")) {
        return `Guest ${String(id).slice(6)}`;
    }
    if (String(id).startsWith("google_")) {
        return "Google User";
    }
    return "+91 " + formatPhone(id);
};