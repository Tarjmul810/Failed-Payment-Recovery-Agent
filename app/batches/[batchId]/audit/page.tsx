// app/batches/[batchId]/audit/page.tsx

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { getAuditLogs } from "@/lib/api";

type AuditLog = {
  id: string;
  actor: string;
  eventType: string;
  decision: string | null;
  reasoning: string;
  timestamp: string;
};

const FILTERS = [
  "ALL",
  "LLM_CLASSIFIER",
  "DETERMINISTIC_ENGINE",
  "SYSTEM",
];

function actorLabel(actor: string) {
  switch (actor) {
    case "LLM_CLASSIFIER":
      return "Classifier";

    case "DETERMINISTIC_ENGINE":
      return "Recovery engine";

    case "SYSTEM":
      return "System";

    default:
      return actor.replaceAll("_", " ");
  }
}

function actorDot(actor: string) {
  switch (actor) {
    case "LLM_CLASSIFIER":
      return "bg-violet-400";

    case "DETERMINISTIC_ENGINE":
      return "bg-blue-400";

    case "SYSTEM":
      return "bg-zinc-500";

    default:
      return "bg-zinc-500";
  }
}

function actorText(actor: string) {
  switch (actor) {
    case "LLM_CLASSIFIER":
      return "text-violet-300";

    case "DETERMINISTIC_ENGINE":
      return "text-blue-300";

    case "SYSTEM":
      return "text-zinc-400";

    default:
      return "text-zinc-400";
  }
}

function eventLabel(eventType: string) {
  return eventType
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function decisionLabel(decision: string | null) {
  if (!decision) return null;

  return decision
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatDate(timestamp: string) {
  return new Date(timestamp).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatTime(timestamp: string) {
  return new Date(timestamp).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function Actor({
  actor,
  compact = false,
}: {
  actor: string;
  compact?: boolean;
}) {
  return (
    <span
      className={`inline-flex items-center gap-2 ${
        compact ? "text-[11px]" : "text-xs"
      } ${actorText(actor)}`}
    >
      <span
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${actorDot(actor)}`}
      />

      {actorLabel(actor)}
    </span>
  );
}

function EmptyState() {
  return (
    <div className="border-y border-zinc-800 px-6 py-20 text-center">
      <p className="text-sm font-medium text-zinc-300">
        No audit events
      </p>

      <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-zinc-600">
        No decisions or processing events have been recorded for this batch.
      </p>
    </div>
  );
}

export default function AuditTrailPage() {
  const { batchId } = useParams<{ batchId: string }>();

  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [filter, setFilter] = useState("ALL");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);

    getAuditLogs(batchId)
      .then((data) => {
        setLogs(data);
      })
      .finally(() => {
        setLoading(false);
      });
  }, [batchId]);

  const filtered =
    filter === "ALL"
      ? logs
      : logs.filter((log) => log.actor === filter);

  const llmCount = logs.filter(
    (log) => log.actor === "LLM_CLASSIFIER"
  ).length;

  const engineCount = logs.filter(
    (log) => log.actor === "DETERMINISTIC_ENGINE"
  ).length;

  const systemCount = logs.filter(
    (log) => log.actor === "SYSTEM"
  ).length;

  return (
    <main className="min-h-screen overflow-x-hidden bg-[#09090b] text-zinc-100">
      <div className="mx-auto w-full max-w-[1180px] px-6 py-8 lg:px-10">

        {/* Header */}
        <header className="border-b border-zinc-800/80 pb-7">

          <Link
            href={`/batches/${batchId}`}
            className="
              inline-flex
              items-center
              gap-2
              text-xs
              text-zinc-600
              transition
              hover:text-zinc-300
            "
          >
            <span>←</span>
            <span>Back to batch</span>
          </Link>

          <div className="mt-7 flex items-end justify-between gap-8">

            <div className="min-w-0">

              <p className="mb-3 text-[10px] font-medium uppercase tracking-[0.18em] text-zinc-600">
                Batch audit
              </p>

              <h1 className="text-[28px] font-semibold tracking-[-0.035em] text-zinc-100">
                Audit trail
              </h1>

              <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-500">
                A chronological record of classification, recovery
                decisions, and system actions for this batch.
              </p>

            </div>

            <div className="hidden shrink-0 text-right sm:block">

              <p className="text-[10px] uppercase tracking-[0.14em] text-zinc-700">
                Events
              </p>

              <p className="mt-1 text-xl font-semibold tabular-nums text-zinc-300">
                {logs.length}
              </p>

            </div>

          </div>
        </header>

        {/* Responsibility summary */}
        <section className="grid grid-cols-3 border-b border-zinc-800/80 py-7">

          <div className="border-r border-zinc-800 pr-6">
            <p className="text-[10px] uppercase tracking-[0.14em] text-zinc-600">
              Classification
            </p>

            <div className="mt-3">
              <Actor actor="LLM_CLASSIFIER" />
            </div>

            <p className="mt-2 text-xs text-zinc-600">
              {llmCount}{" "}
              {llmCount === 1 ? "event" : "events"}
            </p>
          </div>

          <div className="border-r border-zinc-800 px-6">
            <p className="text-[10px] uppercase tracking-[0.14em] text-zinc-600">
              Execution
            </p>

            <div className="mt-3">
              <Actor actor="DETERMINISTIC_ENGINE" />
            </div>

            <p className="mt-2 text-xs text-zinc-600">
              {engineCount}{" "}
              {engineCount === 1 ? "event" : "events"}
            </p>
          </div>

          <div className="pl-6">
            <p className="text-[10px] uppercase tracking-[0.14em] text-zinc-600">
              System
            </p>

            <div className="mt-3">
              <Actor actor="SYSTEM" />
            </div>

            <p className="mt-2 text-xs text-zinc-600">
              {systemCount}{" "}
              {systemCount === 1 ? "event" : "events"}
            </p>
          </div>

        </section>

        {/* Filters */}
        <section className="flex items-center justify-between gap-6 border-b border-zinc-800 py-5">

          <div className="flex min-w-0 items-center gap-1 overflow-x-auto">

            {FILTERS.map((value) => {
              const active = filter === value;

              return (
                <button
                  key={value}
                  onClick={() => setFilter(value)}
                  className={`
                    shrink-0
                    px-3
                    py-1.5
                    text-xs
                    transition
                    ${
                      active
                        ? "text-zinc-100"
                        : "text-zinc-600 hover:text-zinc-300"
                    }
                  `}
                >
                  {value === "ALL"
                    ? "All events"
                    : actorLabel(value)}
                </button>
              );
            })}

          </div>

          <p className="hidden shrink-0 text-[11px] tabular-nums text-zinc-700 sm:block">
            {filtered.length} shown
          </p>

        </section>

        {/* Audit events */}
        <section className="pt-6">

          {loading ? (
            <div className="border-y border-zinc-800 px-5 py-16 text-center">
              <p className="text-sm text-zinc-500">
                Loading audit trail…
              </p>
            </div>
          ) : filtered.length === 0 ? (
            <EmptyState />
          ) : (
            <div className="border-y border-zinc-800">

              {filtered.map((log, index) => {

                const decision = decisionLabel(log.decision);

                return (
                  <article
                    key={log.id}
                    className="
                      group
                      border-b
                      border-zinc-900
                      px-5
                      py-6
                      last:border-b-0
                      transition-colors
                      hover:bg-zinc-900/30
                    "
                  >

                    {/* Event header */}
                    <div className="grid gap-4 lg:grid-cols-[190px_minmax(0,1fr)_150px]">

                      {/* Time */}
                      <div className="flex items-start gap-3">

                        <div className="mt-1 flex flex-col items-center">
                          <span
                            className={`h-2 w-2 rounded-full ${actorDot(
                              log.actor
                            )}`}
                          />

                          {index < filtered.length - 1 && (
                            <span className="mt-2 h-full min-h-[38px] w-px bg-zinc-900" />
                          )}
                        </div>

                        <div className="min-w-0">

                          <p className="text-xs tabular-nums text-zinc-400">
                            {formatTime(log.timestamp)}
                          </p>

                          <p className="mt-1 text-[10px] tabular-nums text-zinc-700">
                            {formatDate(log.timestamp)}
                          </p>

                        </div>

                      </div>

                      {/* Event information */}
                      <div className="min-w-0">

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">

                          <h2 className="text-sm font-medium text-zinc-200">
                            {eventLabel(log.eventType)}
                          </h2>

                          <span className="text-zinc-800">
                            /
                          </span>

                          <Actor
                            actor={log.actor}
                            compact
                          />

                        </div>

                        {/* Reason */}
                        <div className="mt-4 max-w-3xl">

                          <p className="mb-1 text-[10px] font-medium uppercase tracking-[0.13em] text-zinc-700">
                            Reason
                          </p>

                          <p className="text-sm leading-6 text-zinc-400">
                            {log.reasoning}
                          </p>

                        </div>

                        {/* Decision */}
                        {decision && (
                          <div className="mt-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">

                            <span className="text-[10px] font-medium uppercase tracking-[0.13em] text-zinc-700">
                              Decision
                            </span>

                            <span className="text-sm font-medium text-zinc-200">
                              {decision}
                            </span>

                          </div>
                        )}

                      </div>

                      {/* Event type / ID */}
                      <div className="hidden text-right lg:block">

                        <p className="text-[10px] uppercase tracking-[0.13em] text-zinc-700">
                          Event
                        </p>

                        <p className="mt-1 break-words text-xs text-zinc-500">
                          {eventLabel(log.eventType)}
                        </p>

                        <p className="mt-3 break-all font-mono text-[9px] text-zinc-800">
                          {log.id}
                        </p>

                      </div>

                    </div>

                  </article>
                );
              })}

            </div>
          )}

        </section>

        {/* Footer */}
        <footer className="flex items-center justify-between pt-6 text-[10px] text-zinc-700">

          <span>
            Immutable recovery record
          </span>

          <span>
            {filtered.length}{" "}
            {filtered.length === 1 ? "event" : "events"}
          </span>

        </footer>

      </div>
    </main>
  );
}