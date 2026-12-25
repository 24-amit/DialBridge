const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  normalizeRegisterPayload,
  pickRandomCandidate,
} = require("../backend/signaling");

const ROOT = path.resolve(__dirname, "..");
const FRONTEND_DIR = path.join(ROOT, "frontend");
const JS_DIR = path.join(FRONTEND_DIR, "js");

function loadFunctionFromModule(relPath, fnName) {
  const source = fs.readFileSync(path.join(JS_DIR, relPath), "utf8");
  const match = source.match(
    new RegExp(`export\\s+(?:function\\s+${fnName}\\s*\\([\\s\\S]*?\\n\\}|const\\s+${fnName}\\s*=[\\s\\S]*?\\n\\};?)`)
  );
  assert.ok(match, `Could not find exported ${fnName} in ${relPath}`);
  const cleaned = match[0].replace(/^export\s+/, "");
  return new Function(`${cleaned}; return ${fnName};`)();
}

function getExports(filePath) {
  const source = fs.readFileSync(filePath, "utf8");
  const names = new Set();
  for (const m of source.matchAll(/export\s+(?:async\s+)?function\s+([A-Za-z0-9_$]+)/g)) {
    names.add(m[1]);
  }
  for (const m of source.matchAll(/export\s+(?:const|let|var)\s+([A-Za-z0-9_$]+)/g)) {
    names.add(m[1]);
  }
  return names;
}

describe("Backend Signaling Unit Tests", () => {
  it("normalizeRegisterPayload handles legacy string phone", () => {
    assert.deepEqual(normalizeRegisterPayload(" +919876543210 "), {
      phone: "+919876543210",
      sessionId: null,
      displayName: null,
      deviceId: null,
    });
  });

  it("normalizeRegisterPayload handles object payload with sessionId and displayName", () => {
    assert.deepEqual(
      normalizeRegisterPayload({ phone: " +911234567890 ", sessionId: "abc", displayName: " Amit " }),
      { phone: "+911234567890", sessionId: "abc", displayName: "Amit", deviceId: null }
    );
  });

  it("normalizeRegisterPayload handles empty/invalid payloads", () => {
    assert.deepEqual(normalizeRegisterPayload(null), { phone: "", sessionId: null, displayName: null, deviceId: null });
    assert.deepEqual(normalizeRegisterPayload({}), { phone: "", sessionId: null, displayName: null, deviceId: null });
    assert.deepEqual(normalizeRegisterPayload(""), { phone: "", sessionId: null, displayName: null, deviceId: null });
  });

  it("pickRandomCandidate returns null when list is empty", () => {
    assert.equal(pickRandomCandidate([]), null);
    assert.equal(pickRandomCandidate(null), null);
  });

  it("pickRandomCandidate selects deterministically with custom rng", () => {
    const list = ["a", "b", "c"];
    assert.equal(pickRandomCandidate(list, () => 0), "a");
    assert.equal(pickRandomCandidate(list, () => 0.5), "b");
    assert.equal(pickRandomCandidate(list, () => 0.9999), "c");
  });
});

describe("Frontend Helper Unit Tests", () => {
  it("compareVersions handles semver ordering accurately", () => {
    const compareVersions = loadFunctionFromModule("update.js", "compareVersions");
    assert.ok(compareVersions("1.2.0", "1.1.0") > 0);
    assert.ok(compareVersions("1.1.1", "1.1.0") > 0);
    assert.ok(compareVersions("2.0.0", "1.9.9") > 0);
    assert.ok(compareVersions("1.10.0", "1.9.0") > 0);
    assert.equal(compareVersions("1.1.0", "1.1.0"), 0);
    assert.equal(compareVersions("1.1", "1.1.0"), 0);
    assert.ok(compareVersions("1.0.0", "1.1.0") < 0);
  });

  it("shouldPromptForUpdate respects semver and snooze cooldown", () => {
    const src = fs.readFileSync(path.join(JS_DIR, "update.js"), "utf8");
    const cmpMatch = src.match(/export function compareVersions[\s\S]*?\n\}(?=\r?\n\r?\n)/);
    const prmMatch = src.match(/export function shouldPromptForUpdate[\s\S]*?\n\}(?=\r?\n\r?\n)/);
    assert.ok(cmpMatch && prmMatch, "Missing update.js helpers");
    const fnSrc = cmpMatch[0].replace("export ", "") + "\n" + prmMatch[0].replace("export ", "");
    const shouldPromptForUpdate = new Function("UPDATE_COOLDOWN_MS", `${fnSrc}; return shouldPromptForUpdate;`)(86400000);
    const now = 1_000_000_000;

    // Newer version, not snoozed -> prompt
    assert.equal(shouldPromptForUpdate({ remoteVersion: "1.2.0", localVersion: "1.1.0", now }), true);
    // Same or older version -> do not prompt
    assert.equal(shouldPromptForUpdate({ remoteVersion: "1.1.0", localVersion: "1.1.0", now }), false);
    assert.equal(shouldPromptForUpdate({ remoteVersion: "1.0.0", localVersion: "1.1.0", now }), false);
    // Snoozed same version within 24h -> do not prompt repeatedly
    assert.equal(
      shouldPromptForUpdate({
        remoteVersion: "1.2.0",
        localVersion: "1.1.0",
        snoozedVersion: "1.2.0",
        snoozedAt: now - 1000,
        now,
      }),
      false
    );
    // Snoozed same version after 24h -> prompt again
    assert.equal(
      shouldPromptForUpdate({
        remoteVersion: "1.2.0",
        localVersion: "1.1.0",
        snoozedVersion: "1.2.0",
        snoozedAt: now - 86_400_001,
        now,
      }),
      true
    );
    // Even newer version released while older was snoozed -> prompt immediately
    assert.equal(
      shouldPromptForUpdate({
        remoteVersion: "1.3.0",
        localVersion: "1.1.0",
        snoozedVersion: "1.2.0",
        snoozedAt: now - 1000,
        now,
      }),
      true
    );
  });

  it("getUpdateMode returns reload for live server.url app and download for bundled app", () => {
    const src = fs.readFileSync(path.join(JS_DIR, "update.js"), "utf8");
    const match = src.match(/export function getUpdateMode[\s\S]*?\n\}(?=\r?\n\r?\n)/);
    assert.ok(match, "Missing getUpdateMode");
    const getUpdateMode = new Function(
      "REMOTE_ORIGIN",
      `${match[0].replace("export ", "")}; return getUpdateMode;`
    )("https://dialbridge.onrender.com");

    assert.equal(
      getUpdateMode({ isNativeApp: false, origin: "https://dialbridge.onrender.com" }),
      "none"
    );
    assert.equal(
      getUpdateMode({ isNativeApp: true, origin: "https://dialbridge.onrender.com" }),
      "reload"
    );
    assert.equal(
      getUpdateMode({ isNativeApp: true, origin: "https://localhost" }),
      "download"
    );
  });

  it("formatTime formats durations correctly", () => {
    const formatTime = loadFunctionFromModule("timer.js", "formatTime");
    assert.equal(formatTime(0), "0:00");
    assert.equal(formatTime(9), "0:09");
    assert.equal(formatTime(60), "1:00");
    assert.equal(formatTime(754), "12:34");
  });

  it("formatPhone strips +91 prefix safely", () => {
    const formatPhone = loadFunctionFromModule("firebase.js", "formatPhone");
    assert.equal(formatPhone("+91 9876543210"), "9876543210");
    assert.equal(formatPhone("+919876543210"), "9876543210");
    assert.equal(formatPhone("9876543210"), "9876543210");
    assert.equal(formatPhone(""), "");
    assert.equal(formatPhone(null), "");
  });

  it("formatCaller formats phone, guest, and google IDs cleanly", () => {
    const formatPhone = loadFunctionFromModule("firebase.js", "formatPhone");
    const src = fs.readFileSync(path.join(JS_DIR, "firebase.js"), "utf8");
    const match = src.match(/export const formatCaller = [\s\S]*?\n\};/);
    assert.ok(match, "Missing formatCaller");
    const formatCaller = new Function(
      "formatPhone",
      `${match[0].replace("export ", "")}; return formatCaller;`
    )(formatPhone);
    assert.equal(formatCaller("+919876543210"), "+91 9876543210");
    assert.equal(formatCaller("guest_123456"), "Guest 123456");
    assert.equal(formatCaller("google_abc123"), "Google User");
    assert.equal(formatCaller(""), "");
  });

  it("sanitizeUserId and resolveHistoryLabel preserve Google/Guest IDs instead of stripping to digits", () => {
    const sanitizeUserId = loadFunctionFromModule("history.js", "sanitizeUserId");
    const formatPhone = loadFunctionFromModule("firebase.js", "formatPhone");
    const fbSrc = fs.readFileSync(path.join(JS_DIR, "firebase.js"), "utf8");
    const fcMatch = fbSrc.match(/export const formatCaller = [\s\S]*?\n\};/);
    const formatCaller = new Function("formatPhone", `${fcMatch[0].replace("export ", "")}; return formatCaller;`)(formatPhone);
    const histSrc = fs.readFileSync(path.join(JS_DIR, "history.js"), "utf8");
    const rlMatch = histSrc.match(/export function resolveHistoryLabel[\s\S]*?\n\}/);
    const resolveHistoryLabel = new Function("formatCaller", `${rlMatch[0].replace("export ", "")}; return resolveHistoryLabel;`)(formatCaller);

    assert.equal(sanitizeUserId("google_abc123def456"), "google_abc123def456");
    assert.equal(sanitizeUserId("guest_482193"), "guest_482193");
    assert.equal(sanitizeUserId("+919876543210"), "+919876543210");
    assert.equal(resolveHistoryLabel("google_abc123def456", "Amit"), "Amit");
    assert.equal(resolveHistoryLabel("google_abc123def456", null), "Google User");
    assert.equal(resolveHistoryLabel("guest_482193", null), "Guest 482193");
    assert.equal(resolveHistoryLabel("+919876543210", null), "+91 9876543210");
  });

  it("pickAudioOutputDevices selects physical laptop speaker vs headphones instead of default alias", () => {
    const src = fs.readFileSync(path.join(JS_DIR, "call.js"), "utf8");
    const match = src.match(/export function pickAudioOutputDevices[\s\S]*?\n\}(?=\r?\n\r?\n)/);
    assert.ok(match, "Missing pickAudioOutputDevices");
    const pickAudioOutputDevices = new Function(
      `${match[0].replace("export ", "")}; return pickAudioOutputDevices;`
    )();

    const windowsDevices = [
      { kind: "audiooutput", deviceId: "default", label: "Default - Headphones (Realtek Audio)" },
      { kind: "audiooutput", deviceId: "communications", label: "Communications - Headphones (Realtek Audio)" },
      { kind: "audiooutput", deviceId: "hp-1", label: "Headphones (Realtek Audio)" },
      { kind: "audiooutput", deviceId: "spk-1", label: "Speakers (Realtek(R) Audio)" },
      { kind: "audioinput", deviceId: "mic-1", label: "Microphone" },
    ];
    assert.deepEqual(pickAudioOutputDevices(windowsDevices), {
      speakerId: "spk-1",
      headphoneId: "hp-1",
    });

    const btDevices = [
      { kind: "audiooutput", deviceId: "default", label: "Default - boAt Rockerz (Bluetooth)" },
      { kind: "audiooutput", deviceId: "bt-1", label: "Headset (boAt Rockerz)" },
      { kind: "audiooutput", deviceId: "spk-2", label: "Internal Speakers" },
    ];
    assert.deepEqual(pickAudioOutputDevices(btDevices), {
      speakerId: "spk-2",
      headphoneId: "bt-1",
    });
  });

  it("state.js manages session, call, and online-count state", async () => {
    const stateSrc = fs.readFileSync(path.join(JS_DIR, "state.js"), "utf8");
    const dataUrl = `data:text/javascript;base64,${Buffer.from(stateSrc, "utf8").toString("base64")}`;
    const state = await import(dataUrl);
    assert.ok(typeof state.SESSION_ID === "string" && state.SESSION_ID.length > 0);

    state.setMyNumber("+911234567890");
    assert.equal(state.myNumber, "+911234567890");

    state.setCallState("CALLING");
    assert.equal(state.CALL_STATE, "CALLING");

    state.setOnlineUsersCount(5);
    state.setAvailableUsersCount(3);
    assert.equal(state.onlineUsersCount, 5);
    assert.equal(state.availableUsersCount, 3);

    state.setIsLoggingOut(true);
    assert.equal(state.isLoggingOut, true);
  });
});

describe("Module Connectivity & Project Integrity Tests", () => {
  it("every local ES module import resolves and imports valid named exports", () => {
    const files = fs.readdirSync(JS_DIR).filter((f) => f.endsWith(".js"));
    assert.ok(files.length > 0);

    for (const file of files) {
      const fullPath = path.join(JS_DIR, file);
      const source = fs.readFileSync(fullPath, "utf8");

      // Match named imports: import { a, b } from "./foo.js";
      for (const m of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*["'](\.[^"']+)["']/g)) {
        const targetRel = m[2];
        const targetPath = path.resolve(JS_DIR, targetRel);
        assert.ok(fs.existsSync(targetPath), `${file} imports missing module ${targetRel}`);

        const targetExports = getExports(targetPath);
        const importedNames = m[1]
          .split(",")
          .map((s) => s.trim().split(/\s+as\s+/)[0].trim())
          .filter(Boolean);

        for (const name of importedNames) {
          assert.ok(
            targetExports.has(name),
            `${file} imports "${name}" from ${targetRel}, but it is not exported`
          );
        }
      }

      // Match side-effect imports: import "./foo.js";
      for (const m of source.matchAll(/import\s+["'](\.[^"']+)["']/g)) {
        const targetPath = path.resolve(JS_DIR, m[1]);
        assert.ok(fs.existsSync(targetPath), `${file} side-effect imports missing module ${m[1]}`);
      }
    }
  });

  it("all frontend/index.html, manifest.json, and service-worker.js asset paths exist", () => {
    const indexHtml = fs.readFileSync(path.join(FRONTEND_DIR, "index.html"), "utf8");
    for (const m of indexHtml.matchAll(/(?:href|src)=["'](?!https?:\/\/|mailto:|tel:|#)([^"']+)["']/g)) {
      const assetPath = path.join(FRONTEND_DIR, m[1].replace(/^\.\//, ""));
      assert.ok(fs.existsSync(assetPath), `index.html references missing asset: ${m[1]}`);
    }

    const manifest = JSON.parse(fs.readFileSync(path.join(FRONTEND_DIR, "manifest.json"), "utf8"));
    for (const icon of manifest.icons) {
      assert.ok(
        fs.existsSync(path.join(FRONTEND_DIR, icon.src)),
        `manifest.json references missing icon: ${icon.src}`
      );
    }

    const sw = fs.readFileSync(path.join(FRONTEND_DIR, "service-worker.js"), "utf8");
    const listMatch = sw.match(/urlsToCache\s*=\s*\[([\s\S]*?)\]/);
    assert.ok(listMatch, "urlsToCache not found in service-worker.js");
    for (const m of listMatch[1].matchAll(/["'](\/[^"']*)["']/g)) {
      const rel = m[1] === "/" ? "index.html" : m[1].slice(1);
      assert.ok(
        fs.existsSync(path.join(FRONTEND_DIR, rel)),
        `service-worker.js caches missing path: ${m[1]}`
      );
    }
  });

  it("versions stay aligned across version.js, version.json, and build.gradle", () => {
    const versionJs = fs.readFileSync(path.join(JS_DIR, "version.js"), "utf8");
    const jsVersion = versionJs.match(/APP_VERSION\s*=\s*["']([^"']+)["']/)?.[1];
    const jsonVersion = JSON.parse(
      fs.readFileSync(path.join(FRONTEND_DIR, "version.json"), "utf8")
    ).version;
    const gradle = fs.readFileSync(
      path.join(ROOT, "android", "app", "build.gradle"),
      "utf8"
    );
    const gradleVersion = gradle.match(/versionName\s+["']([^"']+)["']/)?.[1];

    assert.ok(jsVersion, "APP_VERSION missing");
    assert.equal(jsVersion, jsonVersion, "version.js and version.json mismatch");
    assert.equal(jsVersion, gradleVersion, "version.js and build.gradle versionName mismatch");
  });

  it("only dialbridge-app Firebase project is configured (no old dialbridge-972c9)", () => {
    const firebaseJs = fs.readFileSync(path.join(JS_DIR, "firebase.js"), "utf8");
    assert.ok(firebaseJs.includes('projectId: "dialbridge-app"'));
    assert.ok(firebaseJs.includes(":web:"));
    assert.ok(!firebaseJs.includes("dialbridge-972c9"));
    assert.ok(!fs.existsSync(path.join(ROOT, "backend", "firebase-service-account.json")));
    assert.ok(!fs.existsSync(path.join(ROOT, "backend", "config", "firebase.js")));
    assert.ok(!fs.existsSync(path.join(ROOT, "icons")));
  });
});
