// lib/api.ts
const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

export async function generateBatch(recordCount?: number) {
  const res = await fetch(`${API_URL}/api/batches/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ recordCount }),
  });
  return res.json();
}

export async function classifyBatch(batchId: string) {
  const res = await fetch(`${API_URL}/api/batches/${batchId}/classify`, {
    method: "POST",
  });
  return res.json();
}

export async function processBatch(batchId: string) {
  const res = await fetch(`${API_URL}/api/batches/${batchId}/process`, {
    method: "POST",
  });
  return res.json();
}

export async function getBatches() {
  const res = await fetch(`${API_URL}/api/batches`, { cache: "no-store" });
  return res.json();
}

export async function getBatch(batchId: string) {
  const res = await fetch(`${API_URL}/api/batches/${batchId}`, { cache: "no-store" });
  return res.json();
}

export async function getFailedPayments(batchId: string) {
  const res = await fetch(`${API_URL}/api/batches/${batchId}/payments`, {
    cache: "no-store",
  });
  return res.json();
}

export async function getAuditLogs(batchId: string) {
  const res = await fetch(`${API_URL}/api/batches/${batchId}/audit-logs`, {
    cache: "no-store",
  });
  return res.json();
}