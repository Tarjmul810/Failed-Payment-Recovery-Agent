// server/src/services/retryEngine.ts
//
// AI BOUNDARY: this file is 100% deterministic. It reads the `strategy`
// the LLM already wrote (task 3, classifier.ts) and NEVER calls an LLM.
// All timing, attempt counts, and stopping rules are plain code, driven
// by env config — not by any model output.

import { prisma } from "../lib/prisma";

// ----------------------------------------------------------------------------
// Config — read once, from env, not from the LLM
// ----------------------------------------------------------------------------

const MAX_ATTEMPTS = Number(process.env.MAX_RETRY_ATTEMPTS ?? 3);

const BACKOFF_SECONDS: number[] = (process.env.RETRY_BACKOFF_SECONDS ?? "3,8,15")
  .split(",")
  .map((s) => Number(s.trim()))
  .filter((n) => !Number.isNaN(n));

function backoffForAttempt(attemptNumber: number): number {
  // attemptNumber is 1-indexed; array is 0-indexed. Fall back to the last
  // configured value if MAX_ATTEMPTS exceeds the configured backoff list.
  return (
    BACKOFF_SECONDS[attemptNumber - 1] ??
    BACKOFF_SECONDS[BACKOFF_SECONDS.length - 1] ??
    5
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ----------------------------------------------------------------------------
// Simulated gateway — stands in for a real Razorpay retry call.
// Success probability varies by strategy to produce a realistic mixed
// recovery rate in the demo, not to encode any AI decision-making.
// ----------------------------------------------------------------------------

interface GatewaySimResult {
  success: boolean;
  responseCode: string;
  failureReason?: string;
}

async function simulateGatewayCall(
  strategyContext: "RETRY_NOW" | "RETRY_LATER",
  isForcedTimeout: boolean
): Promise<GatewaySimResult> {
  // Simulate real network latency for realism in the live demo.
  await sleep(400 + Math.random() * 400);

  if (isForcedTimeout) {
    return {
      success: false,
      responseCode: "GATEWAY_TIMEOUT",
      failureReason: "Simulated gateway timeout (edge case demo)",
    };
  }

  // RETRY_NOW implies a likely-transient failure → higher success odds.
  // RETRY_LATER implies a condition needing time → moderate odds.
  const successProbability = strategyContext === "RETRY_NOW" ? 0.55 : 0.45;
  const success = Math.random() < successProbability;

  return success
    ? { success: true, responseCode: "SUCCESS" }
    : {
        success: false,
        responseCode: "GATEWAY_DECLINE",
        failureReason: "Simulated retry attempt failed",
      };
}

async function simulateLinkPayment(): Promise<GatewaySimResult> {
  // Simulates the customer eventually clicking the link and paying.
  await sleep(300 + Math.random() * 300);
  const success = Math.random() < 0.5; // customer follow-through rate
  return success
    ? { success: true, responseCode: "SUCCESS" }
    : {
        success: false,
        responseCode: "LINK_UNPAID",
        failureReason: "Customer has not completed payment via link",
      };
}

// ----------------------------------------------------------------------------
// Progress callback type — lets the caller (Fastify route) wire Socket.io
// emits without this file knowing anything about sockets. Keeps this file
// pure/testable and keeps AI/socket concerns separate from retry logic.
// ----------------------------------------------------------------------------

export type ProgressEventType =
  | "payment:started"
  | "payment:attempt"
  | "payment:recovered"
  | "payment:unrecovered"
  | "payment:link_sent"
  | "payment:escalated"
  | "payment:skipped_malformed"
  | "batch:progress";

export type ProgressCallback = (event: {
  type: ProgressEventType;
  paymentId: string;
  batchId: string;
  detail?: Record<string, unknown>;
}) => void;

// ----------------------------------------------------------------------------
// Core: process a single CLASSIFIED payment according to its strategy.
// This is the deterministic stopping-rule + backoff logic. No LLM call
// exists anywhere in this function.
// ----------------------------------------------------------------------------

async function processRetryableStrategy(
  payment: {
    id: string;
    batchId: string;
    amount: number;
    razorpayPaymentId: string;
    isEdgeCase: boolean;
    edgeCaseType: string | null;
  },
  strategyContext: "RETRY_NOW" | "RETRY_LATER",
  onProgress?: ProgressCallback
): Promise<{ recovered: boolean; finalReason: string }> {
  for (let attemptNumber = 1; attemptNumber <= MAX_ATTEMPTS; attemptNumber++) {
    const backoffSeconds = backoffForAttempt(attemptNumber);

    // RETRY_LATER always waits before its FIRST attempt too (that's the
    // whole point of the strategy). RETRY_NOW skips the wait on attempt 1.
    const shouldWaitBeforeThisAttempt =
      strategyContext === "RETRY_LATER" || attemptNumber > 1;

    if (shouldWaitBeforeThisAttempt) {
      await sleep(backoffSeconds * 1000);
    }

    const retryAttemptRow = await prisma.retryAttempt.create({
      data: {
        failedPaymentId: payment.id,
        attemptNumber,
        backoffSeconds: shouldWaitBeforeThisAttempt ? backoffSeconds : 0,
        status: "SCHEDULED",
        scheduledAt: new Date(),
      },
    });

    onProgress?.({
      type: "payment:attempt",
      paymentId: payment.id,
      batchId: payment.batchId,
      detail: { attemptNumber, maxAttempts: MAX_ATTEMPTS },
    });

    // Edge case: force the FIRST attempt of a flagged record to time out,
    // to demonstrate the engine handling a real gateway failure mid-flow.
    const isForcedTimeout =
      payment.isEdgeCase &&
      payment.edgeCaseType === "SIMULATED_TIMEOUT" &&
      attemptNumber === 1;

    const result = await simulateGatewayCall(strategyContext, isForcedTimeout);

    await prisma.retryAttempt.update({
      where: { id: retryAttemptRow.id },
      data: {
        status: result.success ? "SUCCESS" : "FAILED",
        executedAt: new Date(),
        gatewayResponseCode: result.responseCode,
        failureReason: result.failureReason ?? null,
      },
    });

    await prisma.auditLog.create({
      data: {
        batchId: payment.batchId,
        failedPaymentId: payment.id,
        actor: "DETERMINISTIC_ENGINE",
        eventType: "RETRY_EXECUTED",
        decision: result.success ? "RETRY_SUCCEEDED" : "RETRY_FAILED",
        reasoning: result.success
          ? `Attempt ${attemptNumber}/${MAX_ATTEMPTS} succeeded after ${
              shouldWaitBeforeThisAttempt
                ? backoffSeconds + "s backoff"
                : "no delay (immediate retry)"
            }.`
          : `Attempt ${attemptNumber}/${MAX_ATTEMPTS} failed (${result.responseCode}: ${result.failureReason}). ${
              attemptNumber < MAX_ATTEMPTS
                ? "Will retry per fixed backoff schedule."
                : "Max attempts reached — stopping rule triggered by code, not by AI."
            }`,
        metadata: { attemptNumber, backoffSeconds, responseCode: result.responseCode },
      },
    });

    if (result.success) {
      return { recovered: true, finalReason: `Recovered on attempt ${attemptNumber}` };
    }

    // Deterministic stopping rule: hard cap, enforced here in plain code.
    if (attemptNumber === MAX_ATTEMPTS) {
      return {
        recovered: false,
        finalReason: `Exhausted ${MAX_ATTEMPTS} attempts, all failed. Stopping (max-attempt rule).`,
      };
    }
  }

  // Unreachable, but keeps TS happy about the return type.
  return { recovered: false, finalReason: "Unknown termination" };
}

// ----------------------------------------------------------------------------
// Executors — one per strategy. Each writes a RecoveryAction + AuditLog.
// (Task 5)
// ----------------------------------------------------------------------------

async function executeRetryStrategy(
  payment: {
    id: string;
    batchId: string;
    amount: number;
    razorpayPaymentId: string;
    isEdgeCase: boolean;
    edgeCaseType: string | null;
  },
  strategyContext: "RETRY_NOW" | "RETRY_LATER",
  onProgress?: ProgressCallback
) {
  onProgress?.({ type: "payment:started", paymentId: payment.id, batchId: payment.batchId });

  await prisma.failedPayment.update({
    where: { id: payment.id },
    data: { status: "PROCESSING" },
  });

  const { recovered, finalReason } = await processRetryableStrategy(
    payment,
    strategyContext,
    onProgress
  );

  await prisma.recoveryAction.create({
    data: {
      failedPaymentId: payment.id,
      actionType: "RETRY",
      status: recovered ? "SUCCESS" : "FAILED",
      amountRecoveredPaise: recovered ? payment.amount : null,
      metadata: { strategyContext, finalReason },
    },
  });

  await prisma.failedPayment.update({
    where: { id: payment.id },
    data: {
      status: recovered ? "RECOVERED" : "UNRECOVERED",
      isFinalRecovered: recovered,
      finalAmountPaise: recovered ? payment.amount : null,
    },
  });

  await prisma.auditLog.create({
    data: {
      batchId: payment.batchId,
      failedPaymentId: payment.id,
      actor: "DETERMINISTIC_ENGINE",
      eventType: "ACTION_EXECUTED",
      decision: recovered ? "RECOVERED" : "UNRECOVERED",
      reasoning: finalReason,
    },
  });

  onProgress?.({
    type: recovered ? "payment:recovered" : "payment:unrecovered",
    paymentId: payment.id,
    batchId: payment.batchId,
    detail: { amount: payment.amount, finalReason },
  });

  return recovered;
}

async function executeSendLinkStrategy(
  payment: { id: string; batchId: string; amount: number; razorpayPaymentId: string },
  onProgress?: ProgressCallback
) {
  onProgress?.({ type: "payment:started", paymentId: payment.id, batchId: payment.batchId });

  await prisma.failedPayment.update({
    where: { id: payment.id },
    data: { status: "PROCESSING" },
  });

  // Simulated link generation — deterministic, no LLM involved.
  const linkUrl = `https://rzp.io/pay-link/${payment.razorpayPaymentId}`;

  await prisma.recoveryAction.create({
    data: {
      failedPaymentId: payment.id,
      actionType: "SEND_LINK",
      status: "PENDING",
      paymentLinkUrl: linkUrl,
    },
  });

  await prisma.auditLog.create({
    data: {
      batchId: payment.batchId,
      failedPaymentId: payment.id,
      actor: "DETERMINISTIC_ENGINE",
      eventType: "ACTION_EXECUTED",
      decision: "SEND_LINK",
      reasoning: `Generated payment link ${linkUrl} and dispatched to customer. Strategy required customer action (e.g. expired card), so no automated retry was attempted.`,
    },
  });

  onProgress?.({
    type: "payment:link_sent",
    paymentId: payment.id,
    batchId: payment.batchId,
    detail: { linkUrl },
  });

  // Simulate the customer's follow-through, for demo completeness — in a
  // real system this would be a webhook callback days later, not inline.
  const result = await simulateLinkPayment();

  await prisma.recoveryAction.updateMany({
    where: { failedPaymentId: payment.id, actionType: "SEND_LINK" },
    data: {
      status: result.success ? "SUCCESS" : "PENDING",
      amountRecoveredPaise: result.success ? payment.amount : null,
    },
  });

  await prisma.failedPayment.update({
    where: { id: payment.id },
    data: {
      status: result.success ? "RECOVERED" : "UNRECOVERED",
      isFinalRecovered: result.success,
      finalAmountPaise: result.success ? payment.amount : null,
    },
  });

  await prisma.auditLog.create({
    data: {
      batchId: payment.batchId,
      failedPaymentId: payment.id,
      actor: "DETERMINISTIC_ENGINE",
      eventType: "ACTION_EXECUTED",
      decision: result.success ? "RECOVERED" : "UNRECOVERED",
      reasoning: result.success
        ? "Customer completed payment via link (simulated)."
        : "Customer has not yet completed payment via link (simulated) — remains an open exception, not force-closed.",
    },
  });

  onProgress?.({
    type: result.success ? "payment:recovered" : "payment:unrecovered",
    paymentId: payment.id,
    batchId: payment.batchId,
    detail: { amount: payment.amount, viaLink: true },
  });

  return result.success;
}

async function executeEscalateStrategy(
  payment: { id: string; batchId: string; amount: number },
  onProgress?: ProgressCallback
) {
  onProgress?.({ type: "payment:started", paymentId: payment.id, batchId: payment.batchId });

  await prisma.recoveryAction.create({
    data: {
      failedPaymentId: payment.id,
      actionType: "ESCALATE",
      status: "PENDING",
      escalatedToTeam: "ops-oncall",
    },
  });

  await prisma.failedPayment.update({
    where: { id: payment.id },
    data: { status: "ESCALATED" },
  });

  await prisma.auditLog.create({
    data: {
      batchId: payment.batchId,
      failedPaymentId: payment.id,
      actor: "DETERMINISTIC_ENGINE",
      eventType: "ACTION_EXECUTED",
      decision: "ESCALATE",
      reasoning:
        "Handed off to human ops queue (ops-oncall) per classifier's ESCALATE strategy. No automated retry attempted — this is intentionally left unresolved by the system.",
    },
  });

  onProgress?.({
    type: "payment:escalated",
    paymentId: payment.id,
    batchId: payment.batchId,
  });

  return false; // escalated cases are never counted as "recovered"
}

// ----------------------------------------------------------------------------
// Batch orchestrator — reads all CLASSIFIED payments, dispatches by
// strategy, updates Batch counters as it goes, emits live progress.
// ----------------------------------------------------------------------------

export async function processBatch(batchId: string, onProgress?: ProgressCallback) {
  await prisma.batch.update({
    where: { id: batchId },
    data: { status: "PROCESSING", startedAt: new Date() },
  });

  const payments = await prisma.failedPayment.findMany({
    where: { batchId, status: "CLASSIFIED" },
  });

  let recoveredCount = 0;
  let unrecoveredCount = 0;
  let escalatedCount = 0;
  let totalAmountRecovered = 0;

  for (const payment of payments) {
    let recovered = false;

    switch (payment.strategy) {
      case "RETRY_NOW":
        recovered = await executeRetryStrategy(payment, "RETRY_NOW", onProgress);
        break;
      case "RETRY_LATER":
        recovered = await executeRetryStrategy(payment, "RETRY_LATER", onProgress);
        break;
      case "SEND_LINK":
        recovered = await executeSendLinkStrategy(payment, onProgress);
        break;
      case "ESCALATE":
        recovered = await executeEscalateStrategy(payment, onProgress);
        escalatedCount += 1;
        break;
      default:
        // Should be structurally impossible given the enum + classifier
        // validation, but guard anyway rather than silently skip.
        await prisma.auditLog.create({
          data: {
            batchId,
            failedPaymentId: payment.id,
            actor: "SYSTEM",
            eventType: "ERROR",
            decision: "UNKNOWN_STRATEGY",
            reasoning: `Payment had no valid strategy set (value: ${payment.strategy}). Skipped execution — flagged for manual review.`,
          },
        });
        continue;
    }

    if (recovered) {
      recoveredCount += 1;
      totalAmountRecovered += payment.amount;
    } else if (payment.strategy !== "ESCALATE") {
      unrecoveredCount += 1;
    }

    // Update batch progress counters in the DB after every record.
    await prisma.batch.update({
      where: { id: batchId },
      data: {
        processedRecords: { increment: 1 },
        recoveredCount,
        unrecoveredCount,
        escalatedCount,
        totalAmountRecovered,
      },
    });

    // Emit a lightweight progress snapshot so the dashboard can update its
    // progress bar / recovery rate / ₹ recovered live, without recomputing
    // from individual payment events.
    onProgress?.({
      type: "batch:progress",
      paymentId: payment.id,
      batchId,
      detail: {
        processedRecords: recoveredCount + unrecoveredCount + escalatedCount,
        totalRecords: payments.length,
        recoveredCount,
        unrecoveredCount,
        escalatedCount,
        totalAmountRecovered,
      },
    });
  }

  const malformedCount = await prisma.failedPayment.count({
    where: { batchId, status: "MALFORMED" },
  });

  await prisma.batch.update({
    where: { id: batchId },
    data: {
      status: "COMPLETED",
      completedAt: new Date(),
      malformedCount,
    },
  });

  await prisma.auditLog.create({
    data: {
      batchId,
      actor: "SYSTEM",
      eventType: "STATUS_CHANGE",
      decision: "BATCH_COMPLETED",
      reasoning: `Batch processing complete. Recovered: ${recoveredCount}, Unrecovered: ${unrecoveredCount}, Escalated: ${escalatedCount}, Malformed (excluded): ${malformedCount}. Total recovered: ₹${(
        totalAmountRecovered / 100
      ).toFixed(2)}.`,
    },
  });

  return {
    recoveredCount,
    unrecoveredCount,
    escalatedCount,
    malformedCount,
    totalAmountRecovered,
  };
}