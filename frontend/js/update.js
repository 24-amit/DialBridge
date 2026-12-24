import { APP_VERSION } from "./version.js";

export async function checkForUpdates() {

    try {

        const response = await fetch("/version.json");

        if (!response.ok) return;

        const data = await response.json();

        if (data.version && data.version !== APP_VERSION) {

            const update = confirm(
                `New Version ${data.version} Available`
            );

            if (update && data.apk) {
                window.open(data.apk, "_system");
            }
        }

    } catch (err) {
        console.error(err);
    }
}