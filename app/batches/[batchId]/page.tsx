"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  classifyBatch,
  getBatch,
  getFailedPayments,
  processBatch,
} from "@/lib/api";
import { getSocketClient } from "@/lib/socket";

type Payment = {
  id: string;
  razorpayPaymentId: string;
  customerName: string | null;
  amount: number;
  failureReason: string;
  status: string;
  strategy: string | null;
  classificationReasoning: string | null;
  isEdgeCase: boolean;
  edgeCaseType: string | null;
};

type Batch = {
  id: string;
  label: string;
  status: string;
  totalRecords: number;
  processedRecords: number;
  recoveredCount: number;
  unrecoveredCount: number;
  escalatedCount: number;
  malformedCount: number;
  totalAmountRecovered: number;
};

type FeedEvent = {
  type: string;
  paymentId: string;
  detail?: Record<string, any>;
};

function money(paise: number) {
  return `₹${(paise / 100).toLocaleString("en-IN")}`;
}

function statusLabel(status: string) {
  switch (status) {
    case "COMPLETED":
      return "Completed";

    case "PROCESSING":
      return "Processing";

    case "FAILED":
      return "Failed";

    case "PENDING":
      return "Pending";

    default:
      return status;
  }
}

function StatusIndicator({ status }: { status: string }) {
  const color =
    status === "COMPLETED"
      ? "bg-emerald-400"
      : status === "PROCESSING"
      ? "bg-blue-400"
      : status === "FAILED"
      ? "bg-red-400"
      : "bg-zinc-500";

  return (
    <span className="inline-flex items-center gap-2 text-xs text-zinc-400">
      <span
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${color}`}
      />

      {statusLabel(status)}
    </span>
  );
}

function paymentStatus(status: string) {
  switch (status) {
    case "RECOVERED":
      return "Recovered";

    case "UNRECOVERED":
      return "Unresolved";

    case "ESCALATED":
      return "Escalated";

    case "MALFORMED":
      return "Invalid";

    case "CLASSIFIED":
      return "Ready";

    case "INGESTED":
      return "Pending";

    default:
      return status;
  }
}

function actionLabel(strategy: string | null) {
  switch (strategy) {
    case "RETRY_NOW":
      return "Retry payment";

    case "RETRY_LATER":
      return "Retry later";

    case "SEND_LINK":
      return "Send payment link";

    case "ESCALATE":
      return "Escalate";

    default:
      return "No action";
  }
}

function eventLabel(type: string) {
  switch (type) {
    case "payment:recovered":
      return "Payment recovered";

    case "payment:unrecovered":
      return "Recovery unsuccessful";

    case "payment:escalated":
      return "Payment escalated";

    case "batch:progress":
      return "Batch progress updated";

    default:
      return type
        .replaceAll(":", " ")
        .replaceAll("_", " ");
  }
}

function Stat({
  label,
  value,
  detail,
  emphasis = false,
}: {
  label: string;
  value: string;
  detail?: string;
  emphasis?: boolean;
}) {
  return (
    <div className="min-w-0 border-t border-zinc-800 pt-4">
      <p className="text-[10px] font-medium uppercase tracking-[0.15em] text-zinc-600">
        {label}
      </p>

      <p
        className={`
          mt-2
          tabular-nums
          tracking-tight
          ${
            emphasis
              ? "text-2xl font-semibold text-zinc-100"
              : "text-xl font-medium text-zinc-200"
          }
        `}
      >
        {value}
      </p>

      {detail && (
        <p className="mt-1 truncate text-xs text-zinc-600">
          {detail}
        </p>
      )}
    </div>
  );
}

export default function BatchDetailPage() {
  const { batchId } = useParams<{ batchId: string }>();

  const [batch, setBatch] = useState<Batch | null>(null);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [feed, setFeed] = useState<FeedEvent[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function loadAll() {
    const [b, p] = await Promise.all([
      getBatch(batchId),
      getFailedPayments(batchId),
    ]);

    setBatch(b);
    setPayments(p);
  }

  useEffect(() => {
    loadAll();

    const socket = getSocketClient();

    socket.emit("subscribe:batch", batchId);

    function onEvent(e: FeedEvent) {
      setFeed((prev) => [...prev.slice(-99), e]);

      if (e.type === "batch:progress" && e.detail) {
        setBatch((prev) =>
          prev
            ? {
                ...prev,
                processedRecords: e.detail!.processedRecords,
                recoveredCount: e.detail!.recoveredCount,
                unrecoveredCount: e.detail!.unrecoveredCount,
                escalatedCount: e.detail!.escalatedCount,
                totalAmountRecovered:
                  e.detail!.totalAmountRecovered,
              }
            : prev
        );
      }

      if (
        [
          "payment:recovered",
          "payment:unrecovered",
          "payment:escalated",
        ].includes(e.type)
      ) {
        loadAll();
      }
    }

    function onCompleted() {
      loadAll();
    }

    socket.on("payment:event", onEvent);
    socket.on("batch:completed", onCompleted);

    return () => {
      socket.emit("unsubscribe:batch", batchId);
      socket.off("payment:event", onEvent);
      socket.off("batch:completed", onCompleted);
    };
  }, [batchId]);

  async function handleClassify() {
    setBusy(true);

    try {
      await classifyBatch(batchId);
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleProcess() {
    setBusy(true);

    try {
      await processBatch(batchId);
    } finally {
      setBusy(false);
    }
  }

  if (!batch) {
    return (
      <main className="min-h-screen bg-[#09090b] px-6 py-8 text-zinc-500">
        <div className="mx-auto max-w-[1280px]">
          Loading batch…
        </div>
      </main>
    );
  }

  const progressPct = batch.totalRecords
    ? Math.round(
        (batch.processedRecords / batch.totalRecords) * 100
      )
    : 0;

  const totalResolved =
    batch.recoveredCount +
    batch.unrecoveredCount +
    batch.escalatedCount;

  const recoveryRatePct =
    totalResolved > 0
      ? Math.round(
          (batch.recoveredCount / totalResolved) * 100
        )
      : 0;

  const canClassify =
    batch.status === "PENDING" &&
    payments.some((p) => p.status === "INGESTED");

  const canProcess = payments.some(
    (p) => p.status === "CLASSIFIED"
  );

  const exceptions = payments.filter((p) =>
    ["UNRECOVERED", "ESCALATED", "MALFORMED"].includes(p.status)
  );

  return (
    <main className="min-h-screen overflow-x-hidden bg-[#09090b] text-zinc-100">
      <div className="mx-auto w-full max-w-[1280px] px-6 py-8 lg:px-10">

        {/* Header */}
        <header className="border-b border-zinc-800/80 pb-7">
          <Link
            href="/"
            className="
              text-xs
              text-zinc-600
              transition
              hover:text-zinc-300
            "
          >
            ← Batches
          </Link>

          <div className="mt-6 flex items-start justify-between gap-8">

            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-3">
                <h1 className="min-w-0 truncate text-[26px] font-semibold tracking-[-0.03em] text-zinc-100">
                  {batch.label}
                </h1>

                <StatusIndicator status={batch.status} />
              </div>

              <p className="mt-2 text-sm text-zinc-600">
                Revenue recovery batch · {batch.totalRecords} records
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-2">

              <Link
                href={`/batches/${batchId}/audit`}
                className="
                  border
                  border-zinc-800
                  bg-zinc-950
                  px-4 py-2.5
                  text-sm
                  text-zinc-400
                  transition
                  hover:border-zinc-700
                  hover:bg-zinc-900
                  hover:text-zinc-200
                "
              >
                Audit trail
              </Link>

              {canClassify && (
                <button
                  onClick={handleClassify}
                  disabled={busy}
                  className="
                    border
                    border-zinc-700
                    bg-zinc-100
                    px-4 py-2.5
                    text-sm
                    font-medium
                    text-zinc-950
                    shadow-[0_2px_5px_rgba(0,0,0,0.25),0_10px_28px_rgba(0,0,0,0.16)]
                    transition
                    hover:bg-white
                    hover:shadow-[0_3px_7px_rgba(0,0,0,0.3),0_14px_32px_rgba(0,0,0,0.2)]
                    disabled:cursor-not-allowed
                    disabled:opacity-50
                  "
                >
                  {busy ? "Preparing…" : "Review batch"}
                </button>
              )}

              {!canClassify && canProcess && (
                <button
                  onClick={handleProcess}
                  disabled={busy}
                  className="
                    border
                    border-zinc-700
                    bg-zinc-100
                    px-4 py-2.5
                    text-sm
                    font-medium
                    text-zinc-950
                    shadow-[0_2px_5px_rgba(0,0,0,0.25),0_10px_28px_rgba(0,0,0,0.16)]
                    transition
                    hover:bg-white
                    hover:shadow-[0_3px_7px_rgba(0,0,0,0.3),0_14px_32px_rgba(0,0,0,0.2)]
                    disabled:cursor-not-allowed
                    disabled:opacity-50
                  "
                >
                  {busy ? "Processing…" : "Run recovery"}
                </button>
              )}

            </div>
          </div>
        </header>

        {/* Progress */}
        <section className="border-b border-zinc-800/80 py-6">
          <div className="flex items-end justify-between gap-6">

            <div>
              <p className="text-sm text-zinc-300">
                Processing progress
              </p>

              <p className="mt-1 text-xs text-zinc-600">
                {batch.processedRecords} of {batch.totalRecords} records
              </p>
            </div>

            <span className="shrink-0 text-xs tabular-nums text-zinc-500">
              {progressPct}%
            </span>
          </div>

          <div className="mt-4 h-1 w-full overflow-hidden bg-zinc-900">
            <div
              className="h-full bg-zinc-400 transition-all duration-500"
              style={{
                width: `${progressPct}%`,
              }}
            />
          </div>
        </section>

        {/* Metrics */}
        <section className="grid grid-cols-2 gap-x-10 gap-y-8 border-b border-zinc-800/80 py-8 md:grid-cols-4">

          <Stat
            label="Revenue recovered"
            value={money(batch.totalAmountRecovered)}
            detail={`${batch.recoveredCount} successful recoveries`}
            emphasis
          />

          <Stat
            label="Recovery rate"
            value={`${recoveryRatePct}%`}
            detail={`${totalResolved} resolved payments`}
          />

          <Stat
            label="Escalated"
            value={String(batch.escalatedCount)}
            detail="Requires attention"
          />

          <Stat
            label="Unresolved"
            value={String(batch.unrecoveredCount)}
            detail="No recovery yet"
          />

        </section>

        {/* Main workspace */}
        <section className="grid min-w-0 gap-10 py-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">

          {/* Processing log */}
          <div className="min-w-0">

            <div className="mb-5 flex items-end justify-between gap-4">

              <div className="min-w-0">
                <h2 className="text-sm font-medium text-zinc-200">
                  Processing log
                </h2>

                <p className="mt-1 text-xs text-zinc-600">
                  Actions and outcomes recorded during this run.
                </p>
              </div>

              <span className="shrink-0 text-xs tabular-nums text-zinc-700">
                {feed.length} events
              </span>

            </div>

            <div
              className="
                quiet-scroll
                h-[520px]
                overflow-y-auto
                overflow-x-hidden
                border-y
                border-zinc-800
              "
            >
              {feed.length === 0 ? (
                <div className="px-4 py-14 text-sm text-zinc-600">
                  Processing activity will appear here once the batch
                  starts running.
                </div>
              ) : (
                <div>
                  {feed
                    .slice()
                    .reverse()
                    .map((e, i) => {
                      const payment = payments.find(
                        (p) => p.id === e.paymentId
                      );

                      return (
                        <div
                          key={`${e.paymentId}-${i}`}
                          className="
                            border-b
                            border-zinc-900
                            px-4 py-4
                            last:border-b-0
                          "
                        >
                          <div className="flex gap-4">

                            <div className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-600" />

                            <div className="min-w-0 flex-1">

                              <div className="flex min-w-0 items-start justify-between gap-4">

                                <div className="min-w-0">
                                  <p className="truncate text-sm font-medium text-zinc-300">
                                    {payment?.customerName ??
                                      payment?.razorpayPaymentId ??
                                      e.paymentId.slice(0, 8)}
                                  </p>

                                  <p className="mt-1 text-xs text-zinc-600">
                                    {eventLabel(e.type)}
                                  </p>
                                </div>

                                {payment?.status && (
                                  <span className="shrink-0 text-xs text-zinc-600">
                                    {paymentStatus(payment.status)}
                                  </span>
                                )}

                              </div>

                              {payment?.strategy && (
                                <div className="mt-3 flex min-w-0 items-center justify-between gap-4 border-t border-zinc-900 pt-3">

                                  <span className="shrink-0 text-[10px] uppercase tracking-[0.12em] text-zinc-700">
                                    Recovery action
                                  </span>

                                  <span className="truncate text-xs text-zinc-400">
                                    {actionLabel(payment.strategy)}
                                  </span>

                                </div>
                              )}

                            </div>
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          </div>

          {/* Needs attention */}
          <div className="min-w-0">

            <div className="mb-5 flex items-end justify-between gap-4">

              <div className="min-w-0">
                <h2 className="text-sm font-medium text-zinc-200">
                  Needs attention
                </h2>

                <p className="mt-1 text-xs text-zinc-600">
                  Payments that require review or could not be recovered.
                </p>
              </div>

              <span className="shrink-0 text-xs tabular-nums text-zinc-700">
                {exceptions.length}
              </span>

            </div>

            <div
              className="
                quiet-scroll
                h-[520px]
                overflow-y-auto
                overflow-x-hidden
                border-y
                border-zinc-800
              "
            >
              {exceptions.length === 0 ? (
                <div className="px-4 py-14 text-sm text-zinc-600">
                  Nothing requires attention.
                </div>
              ) : (
                <div>
                  {exceptions.map((p) => {
                    const isExpanded = expanded === p.id;

                    return (
                      <div
                        key={p.id}
                        className="border-b border-zinc-900 last:border-b-0"
                      >
                        <button
                          onClick={() =>
                            setExpanded(
                              isExpanded ? null : p.id
                            )
                          }
                          className="
                            w-full
                            px-4 py-4
                            text-left
                            transition
                            hover:bg-zinc-900/40
                          "
                        >
                          <div className="flex min-w-0 items-start gap-4">

                            <div
                              className={`
                                mt-1.5
                                h-1.5
                                w-1.5
                                shrink-0
                                rounded-full
                                ${
                                  p.status === "MALFORMED"
                                    ? "bg-red-400"
                                    : p.status === "ESCALATED"
                                    ? "bg-amber-400"
                                    : "bg-zinc-500"
                                }
                              `}
                            />

                            <div className="min-w-0 flex-1">

                              <div className="flex min-w-0 items-start justify-between gap-4">

                                <p className="min-w-0 truncate text-sm font-medium text-zinc-300">
                                  {p.customerName ??
                                    p.razorpayPaymentId}
                                </p>

                                <span className="shrink-0 text-xs text-zinc-600">
                                  {paymentStatus(p.status)}
                                </span>

                              </div>

                              <p className="mt-1 truncate text-xs text-zinc-600">
                                {p.failureReason ||
                                  "Missing or invalid failure reason"}
                              </p>

                            </div>

                            <span className="mt-1 shrink-0 text-xs text-zinc-700">
                              {isExpanded ? "−" : "+"}
                            </span>

                          </div>
                        </button>

                        {isExpanded && (
                          <div className="border-t border-zinc-900 bg-zinc-900/20 px-4 py-4">

                            <div className="grid grid-cols-2 gap-x-6 gap-y-5">

                              <div className="min-w-0">
                                <p className="text-[10px] uppercase tracking-[0.12em] text-zinc-700">
                                  Amount
                                </p>

                                <p className="mt-1 text-sm tabular-nums text-zinc-300">
                                  {money(p.amount)}
                                </p>
                              </div>

                              {p.strategy && (
                                <div className="min-w-0">
                                  <p className="text-[10px] uppercase tracking-[0.12em] text-zinc-700">
                                    Recovery action
                                  </p>

                                  <p className="mt-1 truncate text-sm text-zinc-300">
                                    {actionLabel(p.strategy)}
                                  </p>
                                </div>
                              )}

                              {p.classificationReasoning && (
                                <div className="col-span-2 min-w-0 border-t border-zinc-900 pt-4">
                                  <p className="text-[10px] uppercase tracking-[0.12em] text-zinc-700">
                                    Decision note
                                  </p>

                                  <p className="mt-2 text-xs leading-5 text-zinc-500">
                                    {p.classificationReasoning}
                                  </p>
                                </div>
                              )}

                              {p.isEdgeCase && (
                                <div className="col-span-2 min-w-0 border-t border-zinc-900 pt-4">
                                  <p className="text-[10px] uppercase tracking-[0.12em] text-zinc-700">
                                    Review required
                                  </p>

                                  <p className="mt-2 text-xs leading-5 text-amber-400/80">
                                    {p.edgeCaseType}
                                  </p>
                                </div>
                              )}

                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Footer */}
        <footer className="flex items-center justify-between border-t border-zinc-900 pt-5 text-[10px] text-zinc-700">
          <span>Revenue recovery operations</span>

          <span className="font-mono">
            {batch.id}
          </span>
        </footer>

      </div>
    </main>
  );
}