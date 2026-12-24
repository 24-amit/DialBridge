const express = require("express");
const cors = require("cors");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");
const { attachSignaling } = require("./signaling");
const { initPushIfConfigured, getPushDiagnostics } = require("./push");

function createServer() {
  const app = express();
  app.use(cors());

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
