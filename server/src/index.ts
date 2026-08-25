// server/src/index.ts
import Fastify from "fastify";
import cors from "@fastify/cors";
import { prisma } from "./lib/prisma";
import { generateSyntheticBatch } from "./services/dataGenerator";
import { classifyBatch } from "./services/classificationRunner";
import { processBatch, type ProgressCallback } from "./services/retryEngine";
import { initSocket, getSocket } from "./lib/socket";

const fastify = Fastify({ logger: true });

async function main() {
  await fastify.register(cors, { origin: "*" }); // tighten for prod

  fastify.get("/health", async () => {
    const batchCount = await prisma.batch.count();
    return { status: "ok", batches: batchCount };
  });

  fastify.post("/api/batches/generate", async (request, reply) => {
    const body = request.body as
      | { label?: string; recordCount?: number }
      | undefined;

    const batch = await generateSyntheticBatch({
      label: body?.label,
      recordCount: body?.recordCount,
    });

    return batch;
  });

  fastify.post("/api/batches/:batchId/classify", async (request, reply) => {
    const { batchId } = request.params as { batchId: string };

    const batch = await prisma.batch.findUnique({ where: { id: batchId } });
    if (!batch) {
      return reply.status(404).send({ error: "Batch not found" });
    }

    const result = await classifyBatch(batchId);
    return result;
  });


fastify.post("/api/batches/:batchId/process", async (request, reply) => {
    const { batchId } = request.params as { batchId: string };
    const batch = await prisma.batch.findUnique({ where: { id: batchId } });
    if (!batch) return reply.status(404).send({ error: "Batch not found" });

    const io = getSocket();

    const onProgress: ProgressCallback = (event) => {
      // Per-payment granular event
      io.to(event.batchId).emit("payment:event", event);
    };

    // Deliberately not awaited — runs in background, emits live via socket.
    processBatch(batchId, onProgress)
      .then((result) => {
        io.to(batchId).emit("batch:completed", result);
      })
      .catch((err) => {
        io.to(batchId).emit("batch:error", { message: (err as Error).message });
      });

    return { status: "processing_started", batchId };
  });

  fastify.get("/api/batches", async () => {
  return prisma.batch.findMany({ orderBy: { createdAt: "desc" } });
});

fastify.get("/api/batches/:batchId", async (request, reply) => {
  const { batchId } = request.params as { batchId: string };
  const batch = await prisma.batch.findUnique({ where: { id: batchId } });
  if (!batch) return reply.status(404).send({ error: "Batch not found" });
  return batch;
});

fastify.get("/api/batches/:batchId/payments", async (request) => {
  const { batchId } = request.params as { batchId: string };
  return prisma.failedPayment.findMany({
    where: { batchId },
    orderBy: { createdAt: "asc" },
  });
});

fastify.get("/api/batches/:batchId/audit-logs", async (request) => {
  const { batchId } = request.params as { batchId: string };
  return prisma.auditLog.findMany({
    where: { batchId },
    orderBy: { timestamp: "asc" },
  });
});

  // server/src/index.ts — temporary, remove later
fastify.get("/api/debug/last-errors", async () => {
  const logs = await prisma.auditLog.findMany({
    where: { eventType: "ERROR" },
    orderBy: { timestamp: "desc" },
    take: 5,
  });
  return logs;
});

  const port = Number(process.env.PORT) || 4000;
  await fastify.listen({ port, host: "0.0.0.0" });
  
  // Attach Socket.io to the now-bound HTTP server.
  initSocket(fastify.server);

  console.log(`🚀 Fastify server running on http://localhost:${port}`);
  console.log(`🔌 Socket.io attached`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});