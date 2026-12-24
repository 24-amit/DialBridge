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

io.on("connection", (socket) => {
  console.log("User connected:", socket.id);

  socket.on("register", (phone) => {
    if (!phone) return;
    if (socket.data.phone && socket.data.phone !== phone) {
      if (onlineUsers.get(socket.data.phone) === socket.id) {
        onlineUsers.delete(socket.data.phone);
      }
    }
    socket.data.phone = phone;
    onlineUsers.set(phone, socket.id);
  });

  socket.on("call-user", ({ to, from } = {}) => {
    const receiver = onlineUsers.get(to);

    if (!receiver) {
      socket.emit("user-offline");
    } else {
      socket.emit("call-ringing");
      io.to(receiver).emit("incoming-call", { from });
    }
  });

  socket.on("call-accepted", ({ to } = {}) => {
    const caller = onlineUsers.get(to);
    if (caller) {
      io.to(caller).emit("call-accepted");
    }
  });

  socket.on("call-rejected", ({ to, from } = {}) => {
    const caller = onlineUsers.get(to);
    if (caller) {
      io.to(caller).emit("call-rejected", { from });
    }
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
    const receiver = onlineUsers.get(to);
    const caller = onlineUsers.get(from);

    if (receiver) io.to(receiver).emit("call-ended");
    if (caller && caller !== receiver) io.to(caller).emit("call-ended");
  });

  socket.on("disconnect", () => {
    console.log("Disconnected:", socket.id);
    const phone = socket.data.phone;
    if (phone && onlineUsers.get(phone) === socket.id) {
      onlineUsers.delete(phone);
    }
  });
});

const PORT = process.env.PORT || 5000;

server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});