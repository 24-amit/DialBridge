const express = require("express");
const cors = require("cors");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");

const app = express();
app.use(cors());

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: "*",
  },
});

// Serve frontend folder
app.use(express.static(path.join(__dirname, "../frontend")));

// Root route
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "../frontend/index.html"));
});

const onlineUsers = new Map();

function pruneAndGetOnlineEntries() {
  const entries = [];
  for (const [phone, socketId] of onlineUsers.entries()) {
    const sock = io.sockets.sockets.get(socketId);
    if (!sock) {
      onlineUsers.delete(phone);
      continue;
    }
    entries.push({ phone, socket: sock });
  }
  return entries;
}

function getOnlineStats() {
  const entries = pruneAndGetOnlineEntries();
  const count = entries.length;
  const available = entries.filter(({ socket }) => !socket.data.busy).length;
  return { count, available };
}

function broadcastOnlineCount() {
  io.emit("online-users-count", getOnlineStats());
}

function setCallBusy(socketA, phoneA, socketB, phoneB) {
  if (socketA) {
    socketA.data.busy = true;
    socketA.data.peerPhone = phoneB || null;
  }
  if (socketB) {
    socketB.data.busy = true;
    socketB.data.peerPhone = phoneA || null;
  }
}

function clearCallPair(phone, sock, notifyPeer = false) {
  const peerPhone = sock?.data?.peerPhone || null;

  if (sock) {
    sock.data.busy = false;
    sock.data.peerPhone = null;
  }

  if (peerPhone) {
    const peerSocketId = onlineUsers.get(peerPhone);
    const peerSock = peerSocketId ? io.sockets.sockets.get(peerSocketId) : null;
    if (peerSock && peerSock.data.peerPhone === phone) {
      peerSock.data.busy = false;
      peerSock.data.peerPhone = null;
      if (notifyPeer) {
        peerSock.emit("call-ended");
      }
    }
  }
}

io.on("connection", (socket) => {
  console.log("User connected:", socket.id);

  // Send current online stats immediately on connect
  socket.emit("online-users-count", getOnlineStats());

  socket.on("register", (payload) => {
    const phone = typeof payload === "string" ? payload.trim() : payload?.phone?.trim();
    const sessionId = typeof payload === "object" ? payload?.sessionId || null : null;
    if (!phone) return;

    // Clean up if this socket previously registered a different phone number
    if (socket.data.phone && socket.data.phone !== phone) {
      const prevPhone = socket.data.phone;
      clearCallPair(prevPhone, socket, true);
      if (onlineUsers.get(prevPhone) === socket.id) {
        onlineUsers.delete(prevPhone);
      }
    }

    // Single active session: kick any previous socket registered for the same number
    const existingSocketId = onlineUsers.get(phone);
    if (existingSocketId && existingSocketId !== socket.id) {
      const oldSocket = io.sockets.sockets.get(existingSocketId);
      if (oldSocket) {
        const isDifferentSession =
          !sessionId ||
          !oldSocket.data.sessionId ||
          oldSocket.data.sessionId !== sessionId;

        if (isDifferentSession) {
          oldSocket.data.kicked = true;
          clearCallPair(phone, oldSocket, true);
          oldSocket.emit("force-logout", {
            reason: "Your account was opened on another device",
          });
          setTimeout(() => {
            oldSocket.disconnect(true);
          }, 150);
        }
      }
    }

    socket.data.phone = phone;
    socket.data.sessionId = sessionId;
    socket.data.busy = false;
    socket.data.peerPhone = null;
    onlineUsers.set(phone, socket.id);
    broadcastOnlineCount();
  });

  socket.on("get-online-users", () => {
    socket.emit("online-users-count", getOnlineStats());
  });

  socket.on("call-user", ({ to, from } = {}) => {
    if (!to) {
      socket.emit("user-offline");
      return;
    }

    const receiverId = onlineUsers.get(to);
    const receiverSock = receiverId ? io.sockets.sockets.get(receiverId) : null;

    if (!receiverSock) {
      socket.emit("user-offline");
      return;
    }

    if (receiverSock.data.busy) {
      socket.emit("call-rejected", { from: to, reason: "busy" });
      return;
    }

    const callerPhone = from || socket.data.phone;
    setCallBusy(socket, callerPhone, receiverSock, to);
    broadcastOnlineCount();

    socket.emit("call-ringing");
    receiverSock.emit("incoming-call", { from: callerPhone, isRandom: false });
  });

  socket.on("random-call", ({ from } = {}) => {
    const callerPhone = from || socket.data.phone;
    if (!callerPhone) {
      socket.emit("no-users-available");
      return;
    }

    if (socket.data.busy) {
      return;
    }

    const entries = pruneAndGetOnlineEntries();
    const candidates = entries.filter(
      ({ phone, socket: candidateSock }) =>
        phone !== callerPhone &&
        candidateSock.id !== socket.id &&
        !candidateSock.data.busy
    );

    if (candidates.length === 0) {
      socket.emit("no-users-available");
      return;
    }

    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    setCallBusy(socket, callerPhone, pick.socket, pick.phone);
    broadcastOnlineCount();

    socket.emit("random-call-matched", { to: pick.phone });
    socket.emit("call-ringing");
    pick.socket.emit("incoming-call", { from: callerPhone, isRandom: true });
  });

  socket.on("call-accepted", ({ to } = {}) => {
    const caller = onlineUsers.get(to);
    if (caller) {
      io.to(caller).emit("call-accepted");
    }
  });

  socket.on("call-rejected", ({ to, from } = {}) => {
    const rejectorPhone = from || socket.data.phone;
    const callerId = onlineUsers.get(to);
    const callerSock = callerId ? io.sockets.sockets.get(callerId) : null;

    if (socket.data.peerPhone === to) {
      socket.data.busy = false;
      socket.data.peerPhone = null;
    }
    if (callerSock && callerSock.data.peerPhone === rejectorPhone) {
      callerSock.data.busy = false;
      callerSock.data.peerPhone = null;
    }

    if (callerId) {
      io.to(callerId).emit("call-rejected", { from: rejectorPhone });
    }
    broadcastOnlineCount();
  });

  socket.on("offer", ({ to, offer } = {}) => {
    const receiver = onlineUsers.get(to);
    if (receiver) {
      io.to(receiver).emit("offer", offer);
    }
  });

  socket.on("answer", ({ to, answer } = {}) => {
    const caller = onlineUsers.get(to);
    if (caller) {
      io.to(caller).emit("answer", answer);
    }
  });

  socket.on("mute-state-changed", (data = {}) => {
    const targetSocket = onlineUsers.get(data.to);

    if (targetSocket) {
      io.to(targetSocket).emit("remote-mute-state", {
        muted: Boolean(data.muted),
      });
    }
  });

  socket.on("ice-candidate", ({ to, candidate } = {}) => {
    const receiver = onlineUsers.get(to);
    if (receiver) {
      io.to(receiver).emit("ice-candidate", candidate);
    }
  });

  socket.on("end-call", ({ to, from } = {}) => {
    const callerPhone = from || socket.data.phone;
    const receiverId = onlineUsers.get(to);
    const callerId = onlineUsers.get(callerPhone);

    const receiverSock = receiverId ? io.sockets.sockets.get(receiverId) : null;
    const callerSock = callerId ? io.sockets.sockets.get(callerId) : null;

    if (socket.data.peerPhone === to || !to) {
      socket.data.busy = false;
      socket.data.peerPhone = null;
    }
    if (receiverSock) {
      receiverSock.data.busy = false;
      receiverSock.data.peerPhone = null;
    }
    if (callerSock) {
      callerSock.data.busy = false;
      callerSock.data.peerPhone = null;
    }

    if (receiverId) io.to(receiverId).emit("call-ended");
    if (callerId && callerId !== receiverId) io.to(callerId).emit("call-ended");
    broadcastOnlineCount();
  });

  socket.on("disconnect", () => {
    console.log("Disconnected:", socket.id);
    const phone = socket.data.phone;

    // Only clean up onlineUsers if this socket is still the active one for that phone
    if (phone && onlineUsers.get(phone) === socket.id) {
      clearCallPair(phone, socket, true);
      onlineUsers.delete(phone);
      broadcastOnlineCount();
    }
  });
});

const PORT = process.env.PORT || 5000;

server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});