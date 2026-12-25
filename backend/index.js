const express = require("express");
const cors = require("cors");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");
const { attachSignaling } = require("./signaling");
const { initPushIfConfigured, getPushDiagnostics } = require("./push");
const { extractClientIp } = require("./moderation");

function createServer() {
  const app = express();
  app.use(cors());
  app.use(express.json());

  const server = http.createServer(app);
  const io = new Server(server, {
    cors: {
      origin: "*",
    },
  });

  // Serve frontend folder
  const frontendDir = path.join(__dirname, "../frontend");
  app.use(express.static(frontendDir));

  // Health endpoint
  app.get("/health", (req, res) => {
    res.json({ status: "ok" });
  });

  // FCM push configuration diagnostic endpoint (no secrets exposed)
  app.get("/push-status", async (req, res) => {
    try {
      res.json(await getPushDiagnostics());
    } catch (err) {
      res.status(500).json({ fcmEnabled: false, error: err.message });
    }
  });

  // Root route
  app.get("/", (req, res) => {
    res.sendFile(path.join(frontendDir, "index.html"));
  });

  const signaling = attachSignaling(io);

  // Allows native Android Decline button to reject a call even when the app process is killed
  app.post("/reject-call", (req, res) => {
    const to = req.body?.to ? String(req.body.to).trim() : "";
    const from = req.body?.from ? String(req.body.from).trim() : "";
    const notified = signaling.rejectCall({ to, from });
    res.json({ ok: true, notified });
  });

  // Pre-login check so blocked users/device IPs cannot register with any number
  app.get("/check-block", async (req, res) => {
    try {
      const userId = req.query?.userId ? String(req.query.userId).trim() : "";
      const ip = extractClientIp(req);
      const status = await signaling.moderation.isBlocked({ userId, ip });
      res.json(status);
    } catch (err) {
      res.status(500).json({ blocked: false, error: err.message });
    }
  });

  return { app, server, io, signaling };
}

if (require.main === module) {
  initPushIfConfigured();
  const { server } = createServer();
  const PORT = process.env.PORT || 5000;
  server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
}

module.exports = { createServer };
