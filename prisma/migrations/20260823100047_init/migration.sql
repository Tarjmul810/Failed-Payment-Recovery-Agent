-- CreateEnum
CREATE TYPE "BatchStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('INGESTED', 'CLASSIFIED', 'PROCESSING', 'RECOVERED', 'UNRECOVERED', 'ESCALATED', 'MALFORMED');

-- CreateEnum
CREATE TYPE "RecoveryStrategy" AS ENUM ('RETRY_NOW', 'RETRY_LATER', 'SEND_LINK', 'ESCALATE');

-- CreateEnum
CREATE TYPE "RetryStatus" AS ENUM ('SCHEDULED', 'SUCCESS', 'FAILED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "ActionType" AS ENUM ('RETRY', 'SEND_LINK', 'ESCALATE');

-- CreateEnum
CREATE TYPE "ActionStatus" AS ENUM ('PENDING', 'SUCCESS', 'FAILED');

-- CreateEnum
CREATE TYPE "DecisionActor" AS ENUM ('LLM_CLASSIFIER', 'DETERMINISTIC_ENGINE', 'SYSTEM');

-- CreateEnum
CREATE TYPE "AuditEventType" AS ENUM ('INGESTION', 'VALIDATION_ERROR', 'CLASSIFICATION', 'RETRY_SCHEDULED', 'RETRY_EXECUTED', 'ACTION_EXECUTED', 'STATUS_CHANGE', 'ERROR');

-- CreateTable
CREATE TABLE "batches" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "status" "BatchStatus" NOT NULL DEFAULT 'PENDING',
    "totalRecords" INTEGER NOT NULL DEFAULT 0,
    "processedRecords" INTEGER NOT NULL DEFAULT 0,
    "recoveredCount" INTEGER NOT NULL DEFAULT 0,
    "unrecoveredCount" INTEGER NOT NULL DEFAULT 0,
    "escalatedCount" INTEGER NOT NULL DEFAULT 0,
    "malformedCount" INTEGER NOT NULL DEFAULT 0,
    "totalAmountFailed" INTEGER NOT NULL DEFAULT 0,
    "totalAmountRecovered" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "failed_payments" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "razorpayPaymentId" TEXT NOT NULL,
    "razorpayOrderId" TEXT,
    "customerName" TEXT,
    "customerEmail" TEXT,
    "customerPhone" TEXT,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "paymentMethod" TEXT NOT NULL,
    "failureReason" TEXT NOT NULL,
    "failureCode" TEXT,
    "status" "PaymentStatus" NOT NULL DEFAULT 'INGESTED',
    "strategy" "RecoveryStrategy",
    "classificationReasoning" TEXT,
    "classificationConfidence" DOUBLE PRECISION,
    "classifiedAt" TIMESTAMP(3),
    "isEdgeCase" BOOLEAN NOT NULL DEFAULT false,
    "edgeCaseType" TEXT,
    "isFinalRecovered" BOOLEAN NOT NULL DEFAULT false,
    "finalAmountPaise" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "failed_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "retry_attempts" (
    "id" TEXT NOT NULL,
    "failedPaymentId" TEXT NOT NULL,
    "attemptNumber" INTEGER NOT NULL,
    "backoffSeconds" INTEGER NOT NULL,
    "status" "RetryStatus" NOT NULL DEFAULT 'SCHEDULED',
    "scheduledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "executedAt" TIMESTAMP(3),
    "gatewayResponseCode" TEXT,
    "failureReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "retry_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recovery_actions" (
    "id" TEXT NOT NULL,
    "failedPaymentId" TEXT NOT NULL,
    "actionType" "ActionType" NOT NULL,
    "status" "ActionStatus" NOT NULL DEFAULT 'PENDING',
    "amountRecoveredPaise" INTEGER,
    "paymentLinkUrl" TEXT,
    "escalatedToTeam" TEXT,
    "metadata" JSONB,
    "executedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recovery_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" TEXT NOT NULL,
    "batchId" TEXT,
    "failedPaymentId" TEXT,
    "actor" "DecisionActor" NOT NULL,
    "eventType" "AuditEventType" NOT NULL,
    "decision" TEXT,
    "reasoning" TEXT NOT NULL,
    "metadata" JSONB,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "failed_payments_razorpayPaymentId_key" ON "failed_payments"("razorpayPaymentId");

-- CreateIndex
CREATE INDEX "failed_payments_batchId_idx" ON "failed_payments"("batchId");

-- CreateIndex
CREATE INDEX "failed_payments_status_idx" ON "failed_payments"("status");

-- CreateIndex
CREATE INDEX "failed_payments_strategy_idx" ON "failed_payments"("strategy");

-- CreateIndex
CREATE INDEX "retry_attempts_failedPaymentId_idx" ON "retry_attempts"("failedPaymentId");

-- CreateIndex
CREATE INDEX "recovery_actions_failedPaymentId_idx" ON "recovery_actions"("failedPaymentId");

-- CreateIndex
CREATE INDEX "audit_logs_failedPaymentId_idx" ON "audit_logs"("failedPaymentId");

-- CreateIndex
CREATE INDEX "audit_logs_batchId_idx" ON "audit_logs"("batchId");

-- CreateIndex
CREATE INDEX "audit_logs_actor_idx" ON "audit_logs"("actor");

-- CreateIndex
CREATE INDEX "audit_logs_eventType_idx" ON "audit_logs"("eventType");

-- AddForeignKey
ALTER TABLE "failed_payments" ADD CONSTRAINT "failed_payments_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retry_attempts" ADD CONSTRAINT "retry_attempts_failedPaymentId_fkey" FOREIGN KEY ("failedPaymentId") REFERENCES "failed_payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recovery_actions" ADD CONSTRAINT "recovery_actions_failedPaymentId_fkey" FOREIGN KEY ("failedPaymentId") REFERENCES "failed_payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_failedPaymentId_fkey" FOREIGN KEY ("failedPaymentId") REFERENCES "failed_payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
