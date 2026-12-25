const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { io } = require("socket.io-client");
const { createServer } = require("../backend/index");

function wait(sock, event, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Timeout waiting for event "${event}"`)),
      timeoutMs
    );
    sock.once(event, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

function waitMatching(sock, event, predicate, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Timeout waiting for matching event "${event}"`)),
      timeoutMs
    );
    const handler = (data) => {
      if (predicate(data)) {
        clearTimeout(timer);
        sock.off(event, handler);
        resolve(data);
      }
    };
    sock.on(event, handler);
  });
}

describe("HTTP & Socket.IO Integration Tests", () => {
  let server;
  let ioServer;
  let baseUrl;
  const openClients = [];

  function connectClient(opts = {}) {
    const client = io(baseUrl, {
      transports: ["websocket"],
      reconnection: false,
      ...opts,
    });
    openClients.push(client);
    return client;
  }

  before(async () => {
    const created = createServer();
    server = created.server;
    ioServer = created.io;
    await new Promise((resolve) => server.listen(0, resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    for (const c of openClients) {
      if (c.connected) c.disconnect();
    }
    await new Promise((resolve) => ioServer.close(() => resolve()));
  });

  it("serves static frontend, /health, /version.json (with CORS), and /manifest.json", async () => {
    const health = await fetch(`${baseUrl}/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: "ok" });

    const pushStatus = await fetch(`${baseUrl}/push-status`);
    assert.equal(pushStatus.status, 200);
    const pushData = await pushStatus.json();
    assert.equal(typeof pushData.fcmEnabled, "boolean");
    assert.equal(typeof pushData.hasEnvVar, "boolean");

    const home = await fetch(`${baseUrl}/`);
    assert.equal(home.status, 200);
    const html = await home.text();
    assert.ok(html.includes("DialBridge"));
    assert.ok(html.includes('id="randomCallBtn"'));
    assert.ok(html.includes('id="onlineUsersBadge"'));

    const ver = await fetch(`${baseUrl}/version.json`);
    assert.equal(ver.status, 200);
    assert.equal(ver.headers.get("access-control-allow-origin"), "*");
    const verData = await ver.json();
    assert.equal(typeof verData.version, "string");
    assert.ok(verData.apk.endsWith("DialBridge.apk"));

    const manifest = await fetch(`${baseUrl}/manifest.json`);
    assert.equal(manifest.status, 200);
    assert.equal((await manifest.json()).name, "DialBridge");
  });

  it("handles full signaling lifecycle: online count, random call, busy, mute, SDP/ICE, kick, disconnect", async () => {
    // 1. User A1 connects
    const a1 = connectClient();
    const initCnt = wait(a1, "online-users-count");
    await wait(a1, "connect");
    assert.equal((await initCnt).count, 0);

    // 2. Register A1
    const cnt1 = waitMatching(a1, "online-users-count", (d) => d.count === 1 && d.available === 1);
    a1.emit("register", { phone: "+911111111111", sessionId: "s1" });
    await cnt1;

    // 3. Offline target returns user-offline
    const offlineP = wait(a1, "user-offline");
    a1.emit("call-user", { to: "+919999999999", from: "+911111111111" });
    await offlineP;

    // 4. Random call alone returns no-users-available
    const aloneP = wait(a1, "no-users-available");
    a1.emit("random-call", { from: "+911111111111" });
    await aloneP;

    // 5. User B joins
    const b = connectClient();
    await wait(b, "connect");
    const cnt2 = waitMatching(a1, "online-users-count", (d) => d.count === 2 && d.available === 2);
    b.emit("register", { phone: "+912222222222", sessionId: "s2" });
    await cnt2;

    // 6. Random call matches A1 -> B and marks both busy
    const matchedP = wait(a1, "random-call-matched");
    const ringP = wait(a1, "call-ringing");
    const incBP = wait(b, "incoming-call");
    const busyCntP = waitMatching(a1, "online-users-count", (d) => d.count === 2 && d.available === 0);
    a1.emit("random-call", { from: "+911111111111" });
    assert.equal((await matchedP).to, "+912222222222");
    await ringP;
    const inc = await incBP;
    assert.equal(inc.from, "+911111111111");
    assert.equal(inc.isRandom, true);
    await busyCntP;

    // 7. User C joins, tries calling busy B and random call
    const c = connectClient();
    await wait(c, "connect");
    const cnt3 = waitMatching(c, "online-users-count", (d) => d.count === 3 && d.available === 1);
    c.emit("register", { phone: "+913333333333", sessionId: "s3" });
    await cnt3;

    const busyRejP = wait(c, "call-rejected");
    c.emit("call-user", { to: "+912222222222", from: "+913333333333" });
    assert.equal((await busyRejP).reason, "busy");

    const noUsersCP = wait(c, "no-users-available");
    c.emit("random-call", { from: "+913333333333" });
    await noUsersCP;

    // 8. Accept, mute, offer/answer/ice relay
    const accP = wait(a1, "call-accepted");
    b.emit("call-accepted", { to: "+911111111111", from: "+912222222222" });
    await accP;

    const muteP = wait(b, "remote-mute-state");
    a1.emit("mute-state-changed", { to: "+912222222222", muted: true });
    assert.equal((await muteP).muted, true);

    const offerP = wait(b, "offer");
    a1.emit("offer", { to: "+912222222222", offer: { type: "offer", sdp: "sdp1" } });
    assert.equal((await offerP).sdp, "sdp1");

    const ansP = wait(a1, "answer");
    b.emit("answer", { to: "+911111111111", answer: { type: "answer", sdp: "sdp2" } });
    assert.equal((await ansP).sdp, "sdp2");

    const iceP = wait(b, "ice-candidate");
    a1.emit("ice-candidate", { to: "+912222222222", candidate: { candidate: "c1" } });
    assert.equal((await iceP).candidate, "c1");

    // 9. Same-number login on A2 kicks A1 & ends B's call
    const a2 = connectClient();
    await wait(a2, "connect");
    const kickP = wait(a1, "force-logout");
    const endBP = wait(b, "call-ended");
    a2.emit("register", { phone: "+911111111111", sessionId: "s1-new" });
    assert.ok((await kickP).reason.includes("another device"));
    await endBP;

    await new Promise((r) => setTimeout(r, 250));
    const statsP = wait(a2, "online-users-count");
    a2.emit("get-online-users");
    const stats = await statsP;
    assert.equal(stats.count, 3);
    assert.equal(stats.available, 3);

    // 10. New calls route to A2; mid-call disconnect notifies B
    const incA2P = wait(a2, "incoming-call");
    b.emit("call-user", { to: "+911111111111", from: "+912222222222" });
    assert.equal((await incA2P).from, "+912222222222");

    const peerEndP = wait(b, "call-ended");
    const dropCntP = waitMatching(b, "online-users-count", (d) => d.count === 2 && d.available === 2);
    a2.disconnect();
    await peerEndP;
    await dropCntP;

    // 11. Legacy string register backwards compatibility
    const legacy = connectClient();
    await wait(legacy, "connect");
    const legCntP = waitMatching(b, "online-users-count", (d) => d.count === 3);
    legacy.emit("register", "+914444444444");
    await legCntP;

    // 12. Call reject & end-call clear busy state
    const incCP = wait(c, "incoming-call");
    b.emit("call-user", { to: "+913333333333", from: "+912222222222" });
    await incCP;
    const rejBP = wait(b, "call-rejected");
    const availBackP = waitMatching(b, "online-users-count", (d) => d.available === 3);
    c.emit("call-rejected", { to: "+912222222222", from: "+913333333333" });
    await rejBP;
    await availBackP;

    // 13. Offline targets do not crash server
    b.emit("offer", { to: "+910000000000", offer: { type: "offer" } });
    b.emit("mute-state-changed", { to: "+910000000000", muted: false });
    b.emit("end-call", { to: "+910000000000", from: "+912222222222" });

    b.disconnect();
    c.disconnect();
    legacy.disconnect();
  });

  it("queues missed calls for offline users and delivers once on reconnect", async () => {
    const caller = connectClient();
    await wait(caller, "connect");
    const cnt1 = waitMatching(caller, "online-users-count", (d) => d.count === 1);
    caller.emit("register", { phone: "+915555555555", sessionId: "m1", displayName: "Caller One" });
    await cnt1;

    // Call offline user -> caller gets user-offline, backend queues missed call
    const offP = wait(caller, "user-offline");
    caller.emit("call-user", { to: "+916666666666", from: "+915555555555", fromName: "Caller One" });
    await offP;

    // Offline user reconnects -> receives missed-calls once
    const receiver = connectClient();
    await wait(receiver, "connect");
    const missedP = wait(receiver, "missed-calls");
    receiver.emit("register", { phone: "+916666666666", sessionId: "m2", displayName: "Receiver" });
    const missed = await missedP;
    assert.equal(missed.length, 1);
    assert.equal(missed[0].from, "+915555555555");
    assert.equal(missed[0].fromName, "Caller One");

    // Re-registering does not duplicate the flushed missed call
    let duplicated = false;
    const dupHandler = () => { duplicated = true; };
    receiver.on("missed-calls", dupHandler);
    receiver.emit("register", { phone: "+916666666666", sessionId: "m2", displayName: "Receiver" });
    await new Promise((r) => setTimeout(r, 150));
    receiver.off("missed-calls", dupHandler);
    assert.equal(duplicated, false);

    caller.disconnect();
    receiver.disconnect();
  });

  it("accepts register-fcm-token safely when Firebase Admin is not configured", async () => {
    const client = connectClient();
    await wait(client, "connect");
    const cntP = waitMatching(client, "online-users-count", (d) => d.count === 1);
    client.emit("register", { phone: "+917777777777", sessionId: "fcm1", displayName: "FCM User" });
    await cntP;

    client.emit("register-fcm-token", { phone: "+917777777777", token: "fake-device-token-123" });
    client.emit("register-fcm-token", {});

    // Calling offline user with a registered token still responds cleanly with user-offline
    const offP = wait(client, "user-offline");
    client.emit("call-user", { to: "+918888888888", from: "+917777777777", fromName: "FCM User" });
    await offP;

    const statsP = wait(client, "online-users-count");
    client.emit("get-online-users");
    const stats = await statsP;
    assert.equal(stats.count, 1);

    client.disconnect();
  });

  it("rejects an active call via POST /reject-call for killed Android Decline action", async () => {
    const caller = connectClient();
    const callee = connectClient();
    await Promise.all([wait(caller, "connect"), wait(callee, "connect")]);

    caller.emit("register", { phone: "+911234500001", sessionId: "r1" });
    callee.emit("register", { phone: "+911234500002", sessionId: "r2" });
    await waitMatching(callee, "online-users-count", (d) => d.count === 2);

    const incP = wait(callee, "incoming-call");
    caller.emit("call-user", { to: "+911234500002", from: "+911234500001" });
    await incP;

    const rejP = wait(caller, "call-rejected");
    const res = await fetch(`${baseUrl}/reject-call`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to: "+911234500001", from: "+911234500002" }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.notified, true);
    await rejP;

    caller.disconnect();
    callee.disconnect();
  });

  it("keeps signedInCount unchanged on close/disconnect and decrements on explicit logout", async () => {
    const observer = connectClient();
    const user = connectClient();
    const initStatsP = wait(observer, "online-users-count");
    await Promise.all([wait(observer, "connect"), wait(user, "connect")]);
    const baseSignedIn = (await initStatsP).signedInCount;

    const regP = waitMatching(observer, "online-users-count", (d) => d.count === 2 && d.signedInCount === baseSignedIn + 2);
    observer.emit("register", { phone: "+911110000001", sessionId: "obs1" });
    user.emit("register", { phone: "+911110000002", sessionId: "usr1" });
    await regP;

    // Closing app without logging out drops live count but keeps signedInCount unchanged
    const discP = waitMatching(observer, "online-users-count", (d) => d.count === 1);
    user.disconnect();
    const afterClose = await discP;
    assert.equal(afterClose.signedInCount, baseSignedIn + 2);

    // Reconnecting and clicking Logout decrements signedInCount by 1
    const userBack = connectClient();
    await wait(userBack, "connect");
    const backP = waitMatching(observer, "online-users-count", (d) => d.count === 2 && d.signedInCount === baseSignedIn + 2);
    userBack.emit("register", { phone: "+911110000002", sessionId: "usr1" });
    await backP;

    const logoutP = waitMatching(observer, "online-users-count", (d) => d.signedInCount === baseSignedIn + 1);
    userBack.emit("logout", { phone: "+911110000002" });
    const afterLogout = await logoutP;
    assert.equal(afterLogout.signedInCount, baseSignedIn + 1);

    userBack.disconnect();
    observer.disconnect();
  });

  it("holds ringing call across FCM callee socket reconnect and passes peer info on call-accepted", async () => {
    const caller = connectClient();
    const callee1 = connectClient();
    await Promise.all([wait(caller, "connect"), wait(callee1, "connect")]);

    caller.emit("register", { phone: "+919000000001", sessionId: "hc1", displayName: "Laptop Caller" });
    callee1.emit("register", { phone: "+919000000002", sessionId: "hc2", displayName: "Guest OpVEty" });
    callee1.emit("register-fcm-token", { phone: "+919000000002", token: "fake-token-handoff" });
    await waitMatching(caller, "online-users-count", (d) => d.count === 2);

    const inc1P = wait(callee1, "incoming-call");
    caller.emit("random-call", { from: "+919000000001", fromName: "Laptop Caller" });
    await inc1P;

    // Track that caller NEVER receives call-ended during callee wake-up reconnect
    let endedUnexpectedly = false;
    const endedHandler = () => { endedUnexpectedly = true; };
    caller.on("call-ended", endedHandler);

    callee1.disconnect();
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(endedUnexpectedly, false);

    // Callee reconnects from notification Answer and accepts
    const callee2 = connectClient();
    await wait(callee2, "connect");
    const inc2P = wait(callee2, "incoming-call");
    callee2.emit("register", { phone: "+919000000002", sessionId: "hc2-new", displayName: "Guest OpVEty" });
    const reDelivered = await inc2P;
    assert.equal(reDelivered.from, "+919000000001");

    const accP = wait(caller, "call-accepted");
    callee2.emit("call-accepted", { to: "+919000000001", from: "+919000000002" });
    const accData = await accP;
    assert.equal(accData.from, "+919000000002");
    assert.equal(accData.fromName, "Guest OpVEty");
    assert.equal(endedUnexpectedly, false);

    caller.off("call-ended", endedHandler);
    caller.disconnect();
    callee2.disconnect();
  });

  it("propagates video callType for random video calls and relays in-call chat messages", async () => {
    const alice = connectClient();
    const bob = connectClient();
    await Promise.all([wait(alice, "connect"), wait(bob, "connect")]);

    alice.emit("register", { phone: "+918000000001", sessionId: "v1", displayName: "Alice" });
    bob.emit("register", { phone: "+918000000002", sessionId: "v2", displayName: "Bob" });
    await waitMatching(alice, "online-users-count", (d) => d.count === 2);

    const matchedP = wait(alice, "random-call-matched");
    const ringP = wait(alice, "call-ringing");
    const incP = wait(bob, "incoming-call");
    alice.emit("random-call", { from: "+918000000001", fromName: "Alice", callType: "video" });

    assert.equal((await matchedP).callType, "video");
    assert.equal((await ringP).callType, "video");
    const inc = await incP;
    assert.equal(inc.callType, "video");
    assert.equal(inc.isRandom, true);

    const accP = wait(alice, "call-accepted");
    bob.emit("call-accepted", { to: "+918000000001", from: "+918000000002", callType: "video" });
    assert.equal((await accP).callType, "video");

    // In-call chat message relay
    const chatP = wait(bob, "chat-message");
    alice.emit("chat-message", { to: "+918000000002", from: "+918000000001", fromName: "Alice", text: "Hi, can't talk right now!" });
    const msg = await chatP;
    assert.equal(msg.text, "Hi, can't talk right now!");
    assert.equal(msg.fromName, "Alice");

    // Empty chat message is ignored
    let gotEmpty = false;
    const emptyHandler = () => { gotEmpty = true; };
    bob.on("chat-message", emptyHandler);
    alice.emit("chat-message", { to: "+918000000002", from: "+918000000001", text: "   " });
    await new Promise((r) => setTimeout(r, 100));
    bob.off("chat-message", emptyHandler);
    assert.equal(gotEmpty, false);

    alice.disconnect();
    bob.disconnect();
  });

  it("allows only 1 report per call, disconnects after report, and blocks ONLY offender device (not shared Wi-Fi reporter)", async () => {
    const reporter = connectClient({
      extraHeaders: { "x-forwarded-for": "203.0.113.55" },
    });
    const offender = connectClient({
      extraHeaders: { "x-forwarded-for": "203.0.113.55" },
    });
    await Promise.all([wait(reporter, "connect"), wait(offender, "connect")]);

    reporter.emit("register", {
      phone: "+917000000001",
      sessionId: "rep1",
      deviceId: "rep-device-1",
      displayName: "Reporter",
    });
    offender.emit("register", {
      phone: "+917000000002",
      sessionId: "off1",
      deviceId: "off-device-1",
      displayName: "Offender",
    });
    await waitMatching(reporter, "online-users-count", (d) => d.count === 2);

    // Track that the innocent reporter on the SAME Wi-Fi IP is NEVER blocked
    let reporterWasBlocked = false;
    reporter.on("user-blocked", () => { reporterWasBlocked = true; });

    // First 4 reports across 4 calls: 1 per call, disconnects call, warns offender
    for (let i = 1; i <= 4; i++) {
      const incP = wait(offender, "incoming-call");
      reporter.emit("call-user", { to: "+917000000002", from: "+917000000001", callType: "video" });
      await incP;

      const resP =
        i === 1
          ? new Promise((resolve) => {
              const results = [];
              const onResult = (r) => {
                results.push(r);
                if (results.length === 2) {
                  reporter.off("report-result", onResult);
                  resolve(results);
                }
              };
              reporter.on("report-result", onResult);
            })
          : wait(reporter, "report-result");
      const warnP = wait(offender, "report-warning");
      const repEndP = wait(reporter, "call-ended");
      const offEndP = wait(offender, "call-ended");
      reporter.emit("report-user", {
        to: "+917000000002",
        toName: "Offender",
        from: "+917000000001",
        callType: "video",
        reason: "Abusive language",
      });
      // Reporting a 2nd time in the same active call must be rejected
      if (i === 1) {
        reporter.emit("report-user", {
          to: "+917000000002",
          from: "+917000000001",
          reason: "Spam",
        });
      }

      const rawRes = await resP;
      const res = i === 1 ? rawRes.find((r) => r.ok === true) : rawRes;
      if (i === 1) {
        const dup = rawRes.find((r) => r.ok === false);
        assert.ok(dup, "expected duplicate report in same call to be rejected");
        assert.equal(dup.ok, false);
      }
      const warn = await warnP;
      await Promise.all([repEndP, offEndP]);

      assert.equal(res.ok, true);
      assert.equal(res.blockedNow, false);
      assert.equal(res.count, undefined);
      assert.ok(res.message.includes("Report submitted"));

      assert.equal(warn.count, i);
      assert.equal(warn.remaining, 5 - i);
      assert.ok(warn.message.includes("5 times"));
      assert.ok(warn.message.toLowerCase().includes("beware"));
    }

    // 5th call & 5th report triggers block ONLY on offender + offender device
    const inc5P = wait(offender, "incoming-call");
    reporter.emit("call-user", { to: "+917000000002", from: "+917000000001", callType: "video" });
    await inc5P;

    const res5P = wait(reporter, "report-result");
    const blockedP = wait(offender, "user-blocked");
    reporter.emit("report-user", {
      to: "+917000000002",
      toName: "Offender",
      from: "+917000000001",
      callType: "video",
      reason: "Harassment",
    });
    const res5 = await res5P;
    assert.equal(res5.ok, true);
    assert.equal(res5.blockedNow, true);

    const blockedMsg = await blockedP;
    assert.ok(blockedMsg.message.includes("amitjangra2004@gmail.com"));
    assert.equal(blockedMsg.adminEmail, "amitjangra2004@gmail.com");

    await new Promise((r) => setTimeout(r, 150));
    assert.equal(reporterWasBlocked, false);
    assert.equal(reporter.connected, true);

    // Same DEVICE trying a different phone number IS blocked
    const altAccount = connectClient({
      extraHeaders: { "x-forwarded-for": "203.0.113.55" },
    });
    await wait(altAccount, "connect");
    const altBlockedP = wait(altAccount, "user-blocked");
    altAccount.emit("register", {
      phone: "+917000009999",
      sessionId: "alt1",
      deviceId: "off-device-1",
    });
    const altBlocked = await altBlockedP;
    assert.ok(altBlocked.message.includes("amitjangra2004@gmail.com"));

    // Innocent reporter's DIFFERENT device on the SAME Wi-Fi IP is NOT blocked
    const repCheck = await fetch(
      `${baseUrl}/check-block?userId=%2B917000000001&deviceId=rep-device-1`,
      { headers: { "x-forwarded-for": "203.0.113.55" } }
    );
    assert.equal((await repCheck.json()).blocked, false);

    // Offender's device IS blocked by /check-block even with another number
    const offCheck = await fetch(
      `${baseUrl}/check-block?userId=%2B917000008888&deviceId=off-device-1`,
      { headers: { "x-forwarded-for": "203.0.113.55" } }
    );
    const checkData = await offCheck.json();
    assert.equal(checkData.blocked, true);
    assert.equal(checkData.adminEmail, "amitjangra2004@gmail.com");

    // Admin endpoints require ADMIN_KEY and allow viewing + unblocking user & device
    const prevKey = process.env.ADMIN_KEY;
    process.env.ADMIN_KEY = "test-admin-secret-123";
    try {
      const unauth = await fetch(`${baseUrl}/api/admin/moderation`);
      assert.equal(unauth.status, 401);

      const listRes = await fetch(`${baseUrl}/api/admin/moderation`, {
        headers: { "x-admin-key": "test-admin-secret-123" },
      });
      assert.equal(listRes.status, 200);
      const listData = await listRes.json();
      assert.equal(listData.ok, true);
      assert.ok(
        listData.blockedList.some(
          (b) => b.userId === "+917000000002" && b.deviceId === "off-device-1"
        )
      );

      const unblockRes = await fetch(`${baseUrl}/api/admin/unblock`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-admin-key": "test-admin-secret-123",
        },
        body: JSON.stringify({ userId: "+917000000002", deviceId: "off-device-1" }),
      });
      assert.equal(unblockRes.status, 200);
      assert.equal((await unblockRes.json()).ok, true);

      const afterUnblock = await fetch(
        `${baseUrl}/check-block?userId=%2B917000000002&deviceId=off-device-1`,
        { headers: { "x-forwarded-for": "203.0.113.55" } }
      );
      assert.equal((await afterUnblock.json()).blocked, false);
    } finally {
      if (prevKey === undefined) delete process.env.ADMIN_KEY;
      else process.env.ADMIN_KEY = prevKey;
    }

    reporter.disconnect();
    altAccount.disconnect();
  });

  it("blocks forged end-call from unrelated users, ignores self-call, and enforces pre-accept & XSS-safe UI contracts", async () => {
    const fs = require("fs");
    const path = require("path");

    const alice = connectClient();
    const bob = connectClient();
    const mallory = connectClient();
    await Promise.all([wait(alice, "connect"), wait(bob, "connect"), wait(mallory, "connect")]);

    alice.emit("register", { phone: "+916000000001", sessionId: "e2e-a", deviceId: "dev-a" });
    bob.emit("register", { phone: "+916000000002", sessionId: "e2e-b", deviceId: "dev-b" });
    mallory.emit("register", { phone: "+916000000003", sessionId: "e2e-m", deviceId: "dev-m" });
    await new Promise((r) => setTimeout(r, 80));

    // Self-call is ignored (no incoming-call on alice)
    let selfIncoming = false;
    alice.on("incoming-call", () => { selfIncoming = true; });
    alice.emit("call-user", { to: "+916000000001", from: "+916000000001", callType: "video" });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(selfIncoming, false);

    // Alice calls Bob and Bob accepts
    const bobInc = wait(bob, "incoming-call");
    alice.emit("call-user", { to: "+916000000002", from: "+916000000001", callType: "video" });
    await bobInc;
    const aliceAcc = wait(alice, "call-accepted");
    bob.emit("call-accepted", { to: "+916000000001", from: "+916000000002", callType: "video" });
    await aliceAcc;

    // Mallory tries to forge end-call targeting Alice/Bob — must be ignored
    let bobEnded = false;
    let aliceEnded = false;
    bob.on("call-ended", () => { bobEnded = true; });
    alice.on("call-ended", () => { aliceEnded = true; });
    mallory.emit("end-call", { to: "+916000000002", from: "+916000000001" });
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(bobEnded, false);
    assert.equal(aliceEnded, false);

    // Real end-call from Alice disconnects both cleanly
    const realEndA = wait(alice, "call-ended");
    const realEndB = wait(bob, "call-ended");
    alice.emit("end-call", { to: "+916000000002", from: "+916000000001" });
    await Promise.all([realEndA, realEndB]);

    // Verify UI & XSS safety contracts
    const rootDir = path.join(__dirname, "..");
    const indexHtml = fs.readFileSync(path.join(rootDir, "frontend/index.html"), "utf8");
    const adminHtml = fs.readFileSync(path.join(rootDir, "frontend/admin.html"), "utf8");
    const historyJs = fs.readFileSync(path.join(rootDir, "frontend/js/history.js"), "utf8");

    assert.ok(indexHtml.includes('class="action-btn audio-only"'));
    assert.ok(!indexHtml.includes("device IP have been blocked"));
    assert.ok(adminHtml.includes("js-unblock-btn"));
    assert.ok(adminHtml.includes("manualDeviceId"));
    assert.ok(!adminHtml.includes('onclick="unblockEntry('));
    assert.ok(historyJs.includes("data-peer-id"));
    assert.ok(!historyJs.includes('onclick="dialFromHistory('));

    // Also confirm /push-status endpoint responds cleanly
    const pushRes = await fetch(`${baseUrl}/push-status`);
    assert.equal(pushRes.status, 200);
    const pushJson = await pushRes.json();
    assert.equal(typeof pushJson.fcmEnabled, "boolean");

    alice.disconnect();
    bob.disconnect();
    mallory.disconnect();
  });
});
