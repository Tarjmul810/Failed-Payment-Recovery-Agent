// server/src/lib/socket.ts
import { Server as SocketIOServer } from "socket.io";
import type { Server as HTTPServer } from "http";

let io: SocketIOServer | null = null;

export function initSocket(httpServer: HTTPServer): SocketIOServer {
  io = new SocketIOServer(httpServer, {
    cors: { origin: "*" }, // tighten for prod
  });

  io.on("connection", (socket) => {
    // Client joins a room for the specific batch it wants to watch.
    socket.on("subscribe:batch", (batchId: string) => {
      socket.join(batchId);
    });

    socket.on("unsubscribe:batch", (batchId: string) => {
      socket.leave(batchId);
    });
  });

  return io;
}

export function getSocket(): SocketIOServer {
  if (!io) {
    throw new Error("Socket.io not initialized — call initSocket() first");
  }
  return io;
}