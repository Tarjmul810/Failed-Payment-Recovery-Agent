// app/page.tsx

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { generateBatch, getBatches } from "@/lib/api";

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
  createdAt: string;
};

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

function statusDot(status: string) {
  switch (status) {
    case "COMPLETED":
      return "bg-emerald-400";

    case "PROCESSING":
      return "bg-blue-400";

    case "FAILED":
      return "bg-red-400";

    case "PENDING":
    default:
      return "bg-zinc-500";
  }
}

function statusText(status: string) {
  switch (status) {
    case "COMPLETED":
      return "text-zinc-300";

    case "PROCESSING":
      return "text-zinc-300";

    case "FAILED":
      return "text-zinc-300";

    case "PENDING":
    default:
      return "text-zinc-500";
  }
}

function money(paise: number) {
  return `₹${(paise / 100).toLocaleString("en-IN")}`;
}

function formatDate(date: string) {
  return new Date(date).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatTime(date: string) {
  return new Date(date).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function Metric({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail?: string;
}) {
  return (
    <div className="min-w-0 border-t border-zinc-800 pt-4">
      <p className="text-[10px] font-medium uppercase tracking-[0.15em] text-zinc-600">
        {label}
      </p>

      <p className="mt-2 text-2xl font-semibold tracking-tight text-zinc-100 tabular-nums">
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

function Status({
  status,
  compact = false,
}: {
  status: string;
  compact?: boolean;
}) {
  return (
    <span
      className={`
        inline-flex
        shrink-0
        items-center
        gap-2
        ${compact ? "text-[11px]" : "text-xs"}
        ${statusText(status)}
      `}
    >
      <span
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDot(
          status
        )}`}
      />

      {statusLabel(status)}
    </span>
  );
}

export default function HomePage() {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);

  async function load() {
    setLoading(true);

    try {
      const data = await getBatches();
      setBatches(data);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleGenerate() {
    setGenerating(true);

    try {
      await generateBatch(50);
      await load();
    } finally {
      setGenerating(false);
    }
  }

  const totalRecovered = batches.reduce(
    (sum, batch) => sum + batch.totalAmountRecovered,
    0
  );

  const totalRecoveredCount = batches.reduce(
    (sum, batch) => sum + batch.recoveredCount,
    0
  );

  const totalEscalated = batches.reduce(
    (sum, batch) => sum + batch.escalatedCount,
    0
  );

  const activeBatches = batches.filter(
    (batch) => batch.status === "PROCESSING"
  ).length;

  return (
    <main className="min-h-screen overflow-x-hidden bg-[#09090b] text-zinc-100">
      <div className="mx-auto w-full max-w-[1280px] px-6 py-8 lg:px-10">

        {/* Header */}
        <header className="flex items-start justify-between gap-8 border-b border-zinc-800/80 pb-7">

          <div className="min-w-0">
            <p className="mb-3 text-[10px] font-medium uppercase tracking-[0.18em] text-zinc-600">
              Revenue operations
            </p>

            <h1 className="text-[28px] font-semibold tracking-[-0.035em] text-zinc-100">
              Payment recovery
            </h1>

            <p className="mt-2 max-w-xl text-sm leading-6 text-zinc-500">
              Monitor failed payments, recovery outcomes, and outstanding
              exceptions across processing batches.
            </p>
          </div>

          <button
            onClick={handleGenerate}
            disabled={generating}
            className="
              inline-flex
              shrink-0
              items-center
              gap-2
              border
              border-zinc-700
              bg-zinc-100
              px-4
              py-2.5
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
            <span className="text-base leading-none">+</span>

            {generating ? "Creating batch…" : "New batch"}
          </button>
        </header>

        {/* Overview */}
        <section className="grid grid-cols-2 gap-x-10 gap-y-8 border-b border-zinc-800/80 py-8 md:grid-cols-4">

          <Metric
            label="Revenue recovered"
            value={money(totalRecovered)}
            detail={`${totalRecoveredCount} successful recoveries`}
          />

          <Metric
            label="Active batches"
            value={String(activeBatches)}
            detail="Currently processing"
          />

          <Metric
            label="Escalations"
            value={String(totalEscalated)}
            detail="Requiring attention"
          />

          <Metric
            label="Batches processed"
            value={String(batches.length)}
            detail="Across all recovery runs"
          />

        </section>

        {/* Batch section */}
        <section className="pt-8">

          <div className="mb-5 flex items-end justify-between gap-6">

            <div className="min-w-0">
              <h2 className="text-sm font-medium text-zinc-200">
                Recovery batches
              </h2>

              <p className="mt-1 text-xs text-zinc-600">
                Recovery runs and their latest outcomes.
              </p>
            </div>

            {batches.length > 0 && (
              <span className="shrink-0 text-xs tabular-nums text-zinc-600">
                {batches.length}{" "}
                {batches.length === 1 ? "batch" : "batches"}
              </span>
            )}

          </div>

          {loading ? (
            <div className="border-y border-zinc-800 px-5 py-16 text-center">
              <p className="text-sm text-zinc-500">
                Loading recovery batches…
              </p>
            </div>
          ) : batches.length === 0 ? (
            <div className="border border-dashed border-zinc-800 px-6 py-20 text-center">

              <div className="mx-auto max-w-sm">

                <p className="text-sm font-medium text-zinc-300">
                  No recovery batches yet
                </p>

                <p className="mt-2 text-sm leading-6 text-zinc-600">
                  Create a batch to begin processing failed payments.
                </p>

                <button
                  onClick={handleGenerate}
                  disabled={generating}
                  className="
                    mt-6
                    border
                    border-zinc-800
                    bg-zinc-900
                    px-4
                    py-2
                    text-sm
                    text-zinc-300
                    shadow-[0_8px_24px_rgba(0,0,0,0.16)]
                    transition
                    hover:border-zinc-700
                    hover:bg-zinc-800
                    disabled:cursor-not-allowed
                    disabled:opacity-50
                  "
                >
                  {generating ? "Creating…" : "Create first batch"}
                </button>

              </div>

            </div>
          ) : (
            <div className="overflow-hidden border-y border-zinc-800">

              {/* Desktop table header */}
              <div
                className="
                  hidden
                  lg:grid
                  grid-cols-[minmax(220px,2fr)_110px_minmax(130px,1fr)_minmax(180px,1.35fr)_130px_105px]
                  items-center
                  gap-6
                  border-b
                  border-zinc-800
                  px-5
                  py-3
                  text-[10px]
                  font-medium
                  uppercase
                  tracking-[0.14em]
                  text-zinc-600
                "
              >
                <div>Batch</div>
                <div>Status</div>
                <div>Progress</div>
                <div>Outcome</div>
                <div className="text-right">Recovered</div>
                <div className="text-right">Created</div>
              </div>

              {/* Rows */}
              <div>
                {batches.map((batch) => {

                  const progress =
                    batch.totalRecords > 0
                      ? Math.round(
                          (batch.processedRecords /
                            batch.totalRecords) *
                            100
                        )
                      : 0;

                  return (
                    <Link
                      key={batch.id}
                      href={`/batches/${batch.id}`}
                      className="
                        group
                        block
                        border-b
                        border-zinc-900
                        px-5
                        py-5
                        transition-colors
                        last:border-b-0
                        hover:bg-zinc-900/40
                      "
                    >

                      {/* Desktop */}
                      <div
                        className="
                          hidden
                          lg:grid
                          grid-cols-[minmax(220px,2fr)_110px_minmax(130px,1fr)_minmax(180px,1.35fr)_130px_105px]
                          items-center
                          gap-6
                        "
                      >

                        {/* Batch */}
                        <div className="min-w-0">

                          <div className="flex min-w-0 items-center gap-2">

                            <p className="min-w-0 truncate text-sm font-medium text-zinc-200 transition group-hover:text-white">
                              {batch.label}
                            </p>

                            <span className="shrink-0 text-zinc-700 transition group-hover:translate-x-0.5 group-hover:text-zinc-500">
                              →
                            </span>

                          </div>

                          <p className="mt-1 truncate font-mono text-[10px] text-zinc-700">
                            {batch.id}
                          </p>

                        </div>

                        {/* Status */}
                        <div className="min-w-0">
                          <Status status={batch.status} />
                        </div>

                        {/* Progress */}
                        <div className="min-w-0">

                          <div className="flex items-center justify-between gap-3 text-xs">

                            <span className="whitespace-nowrap text-zinc-500">
                              {batch.processedRecords}/
                              {batch.totalRecords}
                            </span>

                            <span className="shrink-0 tabular-nums text-zinc-600">
                              {progress}%
                            </span>

                          </div>

                          <div className="mt-2 h-1 w-full overflow-hidden bg-zinc-900">

                            <div
                              className="h-full bg-zinc-500 transition-all duration-500"
                              style={{
                                width: `${progress}%`,
                              }}
                            />

                          </div>

                        </div>

                        {/* Outcome */}
                        <div className="min-w-0">

                          <div className="flex min-w-0 items-center gap-3 text-xs">

                            <span className="shrink-0 text-emerald-400/80">
                              {batch.recoveredCount} recovered
                            </span>

                            {batch.escalatedCount > 0 && (
                              <span className="shrink-0 text-zinc-500">
                                {batch.escalatedCount} escalated
                              </span>
                            )}

                            {batch.unrecoveredCount > 0 && (
                              <span className="shrink-0 text-zinc-600">
                                {batch.unrecoveredCount} unresolved
                              </span>
                            )}

                            {batch.malformedCount > 0 && (
                              <span className="shrink-0 text-zinc-700">
                                {batch.malformedCount} invalid
                              </span>
                            )}

                          </div>

                        </div>

                        {/* Recovered */}
                        <div className="min-w-0 text-right">

                          <p className="truncate text-sm font-medium tabular-nums text-zinc-200">
                            {money(batch.totalAmountRecovered)}
                          </p>

                          <p className="mt-1 text-[10px] text-zinc-600">
                            recovered
                          </p>

                        </div>

                        {/* Created */}
                        <div className="min-w-0 text-right">

                          <p className="text-xs tabular-nums text-zinc-400">
                            {formatDate(batch.createdAt)}
                          </p>

                          <p className="mt-1 text-[10px] tabular-nums text-zinc-600">
                            {formatTime(batch.createdAt)}
                          </p>

                        </div>

                      </div>

                      {/* Tablet / mobile */}
                      <div className="lg:hidden">

                        <div className="flex items-start justify-between gap-4">

                          <div className="min-w-0">

                            <div className="flex min-w-0 items-center gap-2">

                              <p className="truncate text-sm font-medium text-zinc-200">
                                {batch.label}
                              </p>

                              <span className="shrink-0 text-zinc-700">
                                →
                              </span>

                            </div>

                            <p className="mt-1 truncate font-mono text-[10px] text-zinc-700">
                              {batch.id}
                            </p>

                          </div>

                          <Status
                            status={batch.status}
                            compact
                          />

                        </div>

                        <div className="mt-5 grid grid-cols-2 gap-5 sm:grid-cols-4">

                          <div className="min-w-0">
                            <p className="text-[10px] uppercase tracking-[0.1em] text-zinc-700">
                              Progress
                            </p>

                            <p className="mt-1 text-xs text-zinc-400">
                              {batch.processedRecords}/
                              {batch.totalRecords}

                              <span className="ml-1 text-zinc-600">
                                ({progress}%)
                              </span>
                            </p>
                          </div>

                          <div className="min-w-0">
                            <p className="text-[10px] uppercase tracking-[0.1em] text-zinc-700">
                              Recovered
                            </p>

                            <p className="mt-1 truncate text-xs font-medium tabular-nums text-zinc-300">
                              {money(batch.totalAmountRecovered)}
                            </p>
                          </div>

                          <div className="min-w-0 sm:col-span-2">
                            <p className="text-[10px] uppercase tracking-[0.1em] text-zinc-700">
                              Outcome
                            </p>

                            <p className="mt-1 truncate text-xs text-zinc-500">
                              {batch.recoveredCount} recovered

                              {batch.escalatedCount > 0 &&
                                ` · ${batch.escalatedCount} escalated`}

                              {batch.unrecoveredCount > 0 &&
                                ` · ${batch.unrecoveredCount} unresolved`}
                            </p>
                          </div>

                        </div>

                        <div className="mt-4 flex items-center justify-between border-t border-zinc-900 pt-3">

                          <div className="h-1 flex-1 overflow-hidden bg-zinc-900">

                            <div
                              className="h-full bg-zinc-500"
                              style={{
                                width: `${progress}%`,
                              }}
                            />

                          </div>

                          <span className="ml-4 shrink-0 text-[10px] tabular-nums text-zinc-700">
                            {formatDate(batch.createdAt)}
                          </span>

                        </div>

                      </div>

                    </Link>
                  );
                })}
              </div>

            </div>
          )}

        </section>

        {/* Footer */}
        <footer className="flex items-center justify-between pt-6 text-[10px] text-zinc-700">

          <span>
            Payment recovery operations
          </span>

          <span>
            {batches.length > 0
              ? `Last updated ${formatTime(
                  batches[0].createdAt
                )}`
              : "No activity"}
          </span>

        </footer>

      </div>
    </main>
  );
}