// server/src/services/dataGenerator.ts
// Task 2: Synthetic failed-payment dataset generator.
// Pure data + DB writes — no LLM involved here. This only creates the
// INGESTED records that the classifier will later read.

import { prisma } from "../lib/prisma";
import { PaymentStatus } from "../../../app/generated/prisma/enums";

// ----------------------------------------------------------------------------
// Reference data — realistic Razorpay-shaped values
// ----------------------------------------------------------------------------

const FIRST_NAMES = [
  "Aarav", "Vivaan", "Aditya", "Vihaan", "Arjun", "Sai", "Reyansh", "Ayaan",
  "Krishna", "Ishaan", "Ananya", "Diya", "Saanvi", "Aadhya", "Kiara",
  "Myra", "Pari", "Anika", "Navya", "Riya",
];

const LAST_NAMES = [
  "Sharma", "Verma", "Patel", "Gupta", "Reddy", "Iyer", "Nair", "Singh",
  "Rao", "Kumar", "Malhotra", "Chopra", "Mehta", "Joshi", "Kapoor",
];

const PAYMENT_METHODS = ["card", "upi", "netbanking", "wallet"] as const;

const FAILURE_REASON_BUCKETS: Record<
  'INSUFFICIENT_FUNDS' | 'CARD_EXPIRED' | 'BANK_DECLINE' | 'NETWORK_ERROR',
  { reasons: string[]; codes: string[] }
> = {
  INSUFFICIENT_FUNDS: {
    reasons: [
      "Insufficient balance in account",
      "Insufficient funds in the card",
      "Available balance is lower than transaction amount",
      "Transaction declined due to insufficient funds",
    ],
    codes: ["BAD_REQUEST_ERROR", "GATEWAY_ERROR"],
  },
  CARD_EXPIRED: {
    reasons: [
      "Card has expired",
      "The card used for payment has crossed its validity date",
      "Expired card, please use a different card",
      "Card expiry date validation failed",
    ],
    codes: ["CARD_EXPIRED", "BAD_REQUEST_ERROR"],
  },
  BANK_DECLINE: {
    reasons: [
      "Transaction declined by issuing bank",
      "Bank declined the transaction, please contact your bank",
      "Issuer declined the payment",
      "Do not honour - declined by bank",
      "Transaction blocked by risk/fraud check at issuer",
    ],
    codes: ["GATEWAY_ERROR", "BANK_DECLINE"],
  },
  NETWORK_ERROR: {
    reasons: [
      "Payment gateway timeout",
      "Network error while processing transaction",
      "Connection to bank server timed out",
      "Temporary network issue, transaction not completed",
    ],
    codes: ["GATEWAY_TIMEOUT", "NETWORK_ERROR"],
  },
};

const FAILURE_BUCKET_KEYS = Object.keys(FAILURE_REASON_BUCKETS) as Array<
  keyof typeof FAILURE_REASON_BUCKETS
>;

// ----------------------------------------------------------------------------
// Helpers
// ----------------------------------------------------------------------------

function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function randomInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function randomAmountPaise(): number {
  return randomInt(500, 50000) * 100;
}

function randomPaymentId(index: number): string {
  return `pay_synthetic_${Date.now().toString(36)}_${index}`;
}

function randomOrderId(index: number): string {
  return `order_synthetic_${Date.now().toString(36)}_${index}`;
}

function randomPhone(): string {
  return `+91${randomInt(6000000000, 9999999999)}`;
}

// ----------------------------------------------------------------------------
// Main generator
// ----------------------------------------------------------------------------

export async function generateSyntheticBatch(opts?: {
  label?: string;
  recordCount?: number;
}) {
  const recordCount = opts?.recordCount ?? 50;
  const label = opts?.label ?? `Synthetic batch — ${new Date().toISOString()}`;

  const batch = await prisma.batch.create({
    data: {
      label,
      status: "PENDING",
      totalRecords: 0,
    },
  });

  await prisma.auditLog.create({
    data: {
      batchId: batch.id,
      actor: "SYSTEM",
      eventType: "INGESTION",
      decision: "BATCH_CREATED",
      reasoning: `Batch "${label}" created, preparing to ingest ${recordCount} synthetic records.`,
    },
  });

  let totalAmountFailed = 0;
  let malformedCount = 0;
  const normalCount = recordCount - 2;

  for (let i = 0; i < normalCount; i++) {
    const bucketKey = pick(FAILURE_BUCKET_KEYS);
    const bucket = FAILURE_REASON_BUCKETS[bucketKey];
    const amount = randomAmountPaise();
    const firstName = pick(FIRST_NAMES);
    const lastName = pick(LAST_NAMES);

    const payment = await prisma.failedPayment.create({
      data: {
        batchId: batch.id,
        razorpayPaymentId: randomPaymentId(i),
        razorpayOrderId: randomOrderId(i),
        customerName: `${firstName} ${lastName}`,
        customerEmail: `${firstName.toLowerCase()}.${lastName.toLowerCase()}@example.com`,
        customerPhone: randomPhone(),
        amount,
        currency: "INR",
        paymentMethod: pick(PAYMENT_METHODS),
        failureReason: pick(bucket.reasons),
        failureCode: pick(bucket.codes),
        status: PaymentStatus.INGESTED,
        isEdgeCase: false,
      },
    });

    totalAmountFailed += amount;

    await prisma.auditLog.create({
      data: {
        batchId: batch.id,
        failedPaymentId: payment.id,
        actor: "SYSTEM",
        eventType: "INGESTION",
        decision: "RECORD_INGESTED",
        reasoning: `Ingested failed payment ${payment.razorpayPaymentId} — ₹${(amount / 100).toFixed(2)}, reason: "${payment.failureReason}".`,
      },
    });
  }

  // Edge case #1 — malformed record
  {
    const malformedPaymentIdRaw = randomPaymentId(normalCount);
    try {
      const malformed = await prisma.failedPayment.create({
        data: {
          batchId: batch.id,
          razorpayPaymentId: malformedPaymentIdRaw,
          razorpayOrderId: null,
          customerName: null,
          customerEmail: null,
          customerPhone: null,
          amount: 0,
          currency: "INR",
          paymentMethod: "unknown",
          failureReason: "",
          failureCode: null,
          status: PaymentStatus.MALFORMED,
          isEdgeCase: true,
          edgeCaseType: "MALFORMED",
        },
      });

      malformedCount += 1;

      await prisma.auditLog.create({
        data: {
          batchId: batch.id,
          failedPaymentId: malformed.id,
          actor: "SYSTEM",
          eventType: "VALIDATION_ERROR",
          decision: "RECORD_FLAGGED_MALFORMED",
          reasoning:
            "Record failed validation: amount is 0/missing and failureReason is empty. Flagged as MALFORMED and excluded from classification — will surface in the exception list rather than being silently dropped or guessed at.",
          metadata: { rawPaymentId: malformedPaymentIdRaw },
        },
      });
    } catch (err) {
      await prisma.auditLog.create({
        data: {
          batchId: batch.id,
          actor: "SYSTEM",
          eventType: "ERROR",
          decision: "MALFORMED_RECORD_CREATION_FAILED",
          reasoning: `Unexpected error while seeding the malformed edge case: ${(err as Error).message}`,
        },
      });
    }
  }

  // Edge case #2 — flagged for simulated API timeout
  {
    const bucketKey = pick(FAILURE_BUCKET_KEYS);
    const bucket = FAILURE_REASON_BUCKETS[bucketKey];
    const amount = randomAmountPaise();
    const firstName = pick(FIRST_NAMES);
    const lastName = pick(LAST_NAMES);

    const timeoutCase = await prisma.failedPayment.create({
      data: {
        batchId: batch.id,
        razorpayPaymentId: randomPaymentId(normalCount + 1),
        razorpayOrderId: randomOrderId(normalCount + 1),
        customerName: `${firstName} ${lastName}`,
        customerEmail: `${firstName.toLowerCase()}.${lastName.toLowerCase()}@example.com`,
        customerPhone: randomPhone(),
        amount,
        currency: "INR",
        paymentMethod: pick(PAYMENT_METHODS),
        failureReason: pick(bucket.reasons),
        failureCode: pick(bucket.codes),
        status: PaymentStatus.INGESTED,
        isEdgeCase: true,
        edgeCaseType: "SIMULATED_TIMEOUT",
      },
    });

    totalAmountFailed += amount;

    await prisma.auditLog.create({
      data: {
        batchId: batch.id,
        failedPaymentId: timeoutCase.id,
        actor: "SYSTEM",
        eventType: "INGESTION",
        decision: "RECORD_INGESTED_WITH_TIMEOUT_FLAG",
        reasoning: `Ingested ${timeoutCase.razorpayPaymentId} and flagged edgeCaseType=SIMULATED_TIMEOUT — the retry engine will simulate a gateway timeout on this record's first execution to demonstrate error handling.`,
      },
    });
  }

  const finalBatch = await prisma.batch.update({
    where: { id: batch.id },
    data: {
      totalRecords: normalCount + 2,
      malformedCount,
      totalAmountFailed,
      status: "PENDING",
    },
  });

  await prisma.auditLog.create({
    data: {
      batchId: batch.id,
      actor: "SYSTEM",
      eventType: "INGESTION",
      decision: "BATCH_INGESTION_COMPLETE",
      reasoning: `Ingestion complete: ${normalCount + 2} records (${malformedCount} malformed, 1 flagged for simulated timeout). Total amount failed: ₹${(totalAmountFailed / 100).toFixed(2)}. Ready for classification.`,
    },
  });

  return finalBatch;
}
