const CACHE_NAME = "dialbridge-v38";

const urlsToCache = [
    "/",
    "/index.html",
    "/manifest.json",
    "/css/style.css",
    "/css/android-style.css",

    "/js/app.js",
    "/js/auth.js",
    "/js/call.js",
    "/js/config.js",
    "/js/dialpad.js",
    "/js/firebase.js",
    "/js/history.js",
    "/js/notifications.js",
    "/js/ringtone.js",
    "/js/socket.js",
    "/js/state.js",
    "/js/storage.js",
    "/js/timer.js",
    "/js/ui.js",
    "/js/update.js",
    "/js/version.js",
    "/js/webrtc.js",

    "/icons/logo.png",
    "/icons/icon-192.png",
    "/icons/favicon-circle.png",

    "/offline.html"
];

self.addEventListener("install", event => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(cache => cache.addAll(urlsToCache))
    );
});

self.addEventListener("activate", event => {
    event.waitUntil(
        caches.keys().then(keys =>
            Promise.all(
                keys
                    .filter(key => key !== CACHE_NAME)
                    .map(key => caches.delete(key))
            )
        )
    );
});

self.addEventListener("fetch", event => {
    const url = new URL(event.request.url);
    if (url.pathname.endsWith("/version.json")) {
        event.respondWith(fetch(event.request, { cache: "no-store" }));
        return;
    }

    event.respondWith(
        fetch(event.request)
            .catch(() => caches.match(event.request)
                .then(response => response || (event.request.mode === "navigate" ? caches.match("/offline.html") : Response.error()))
            )
    );
});