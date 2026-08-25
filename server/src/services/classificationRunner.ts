// server/src/services/classificationRunner.ts
//
// Orchestrates LLM classification across a batch of failed payments.
// This file calls classifyFailure() (LLM boundary) per record, then writes
// results + audit logs. It does NOT decide retry timing, attempt counts,
// or execute any recovery action — that's the deterministic engine's job
// (task 4), which reads the `strategy` this file writes and takes it from there.

import { prisma } from "../lib/prisma";
import { classifyFailure } from "./classifier";

export interface ClassifyBatchResult {
  total: number;
  classifiedCount: number;
  errorCount: number;
}

export async function classifyBatch(
  batchId: string
): Promise<ClassifyBatchResult> {
  const payments = await prisma.failedPayment.findMany({
    where: { batchId, status: "INGESTED" },
  });

  let classifiedCount = 0;
  let errorCount = 0;

  for (const payment of payments) {
    try {
      const result = await classifyFailure({
        failureReason: payment.failureReason,
        failureCode: payment.failureCode,
        paymentMethod: payment.paymentMethod,
        amount: payment.amount,
      });

      await prisma.failedPayment.update({
        where: { id: payment.id },
        data: {
          strategy: result.strategy,
          classificationReasoning: result.reasoning,
          classificationConfidence: result.confidence,
          classifiedAt: new Date(),
          status: "CLASSIFIED",
        },
      });

      await prisma.auditLog.create({
        data: {
          batchId,
          failedPaymentId: payment.id,
          actor: "LLM_CLASSIFIER",
          eventType: "CLASSIFICATION",
          decision: result.strategy,
          reasoning: result.reasoning,
          metadata: { confidence: result.confidence },
        },
      });

      classifiedCount += 1;

      // TODO: emit Socket.io progress event here once the Socket.io
      // layer (task 6) is wired up, e.g.:
      // io.to(batchId).emit("payment:classified", { paymentId: payment.id, strategy: result.strategy });
    } catch (err) {
      errorCount += 1;

      const errorMessage = err instanceof Error ? err.message : String(err);

      // Classification failure is NOT silently swallowed — it's logged
      // and the record is routed to ESCALATE as a safe deterministic
      // fallback. This fallback decision is made by SYSTEM, not the LLM,
      // since the LLM is the thing that failed here.
      await prisma.auditLog.create({
        data: {
          batchId,
          failedPaymentId: payment.id,
          actor: "SYSTEM",
          eventType: "ERROR",
          decision: "CLASSIFICATION_FAILED_FALLBACK_ESCALATE",
          reasoning: `LLM classification failed: ${errorMessage}. Falling back to ESCALATE so this case surfaces to a human rather than being retried blindly.`,
        },
      });

      await prisma.failedPayment.update({
        where: { id: payment.id },
        data: {
          strategy: "ESCALATE",
          classificationReasoning: `Auto-escalated: classification error — ${errorMessage}`,
          classifiedAt: new Date(),
          status: "CLASSIFIED",
        },
      });
    }

    // Gentle pacing for free-tier rate limits. Safe to remove if you're
    // not hitting 429s — only kept here because Grok's free tier can be
    // rate-limit-sensitive under sequential calls.
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  return { total: payments.length, classifiedCount, errorCount };
}