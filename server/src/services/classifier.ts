// server/src/services/classifier.ts
//
// AI BOUNDARY: this file is the ONLY place the LLM's output is written to
// the database. It returns exactly one of 4 fixed strategy strings plus a
// reasoning string — nothing else. It has zero knowledge of retry timing,
// backoff, or attempt limits; those live entirely in retryEngine.ts.
//
// LLM provider: Grok (xAI), accessed via the OpenAI-compatible API.

import OpenAI from "openai";

const grok = new OpenAI({
  apiKey: process.env.GROK_API_KEY,
  baseURL: "https://api.groq.com/openai/v1",
});

// The 4 fixed strategies — must match the Prisma enum exactly.
const VALID_STRATEGIES = [
  "RETRY_NOW",
  "RETRY_LATER",
  "SEND_LINK",
  "ESCALATE",
] as const;

export type Strategy = (typeof VALID_STRATEGIES)[number];

export interface ClassificationInput {
  failureReason: string;
  failureCode: string | null;
  paymentMethod: string;
  amount: number; 
}

export interface ClassificationResult {
  strategy: Strategy;
  reasoning: string;
  confidence: number; // 0–1
}

const SYSTEM_PROMPT = `You are a payment failure classifier for a recovery system.

Your ONLY job is to read a failed payment's details and choose exactly ONE strategy from this fixed list:

- RETRY_NOW: The failure is likely transient (e.g. network error, gateway timeout) and an immediate retry is likely to succeed.
- RETRY_LATER: The failure suggests a temporary condition that needs time to resolve (e.g. insufficient funds — customer may get salary/top up soon), so retrying after a delay is more likely to work than retrying immediately.
- SEND_LINK: The failure requires the customer to take action (e.g. expired card, needs a new payment method) — a retry cannot succeed without customer input, so send them a payment link instead.
- ESCALATE: The failure suggests fraud risk, a hard bank decline, or repeated/ambiguous failures that need human review rather than automated action.

You do NOT decide when a retry happens, how many retries occur, or any timing/backoff. That is handled entirely by a separate deterministic system. You ONLY classify.

Respond with ONLY a JSON object in this exact shape, no other text, no markdown fences:
{"strategy": "RETRY_NOW" | "RETRY_LATER" | "SEND_LINK" | "ESCALATE", "reasoning": "one sentence explaining why", "confidence": 0.0-1.0}`;

export async function classifyFailure(
  input: ClassificationInput
): Promise<ClassificationResult> {
  const userMessage = `Failure reason: "${input.failureReason}"
Failure code: ${input.failureCode ?? "unknown"}
Payment method: ${input.paymentMethod}
Amount: ₹${(input.amount / 100).toFixed(2)}

Classify this failed payment.`;

  const response = await grok.chat.completions.create({
    model: "openai/gpt-oss-20b", // free-tier-friendly model; swap to "grok-4" if you have quota
    max_tokens: 300,
    temperature: 0.2, // low temp — this is a classification task, not creative writing
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: userMessage },
    ],
  });

  const text = response.choices[0]?.message?.content;
  if (!text) {
    throw new Error("LLM returned no text content");
  }

  return parseAndValidate(text);
}

function parseAndValidate(raw: string): ClassificationResult {
  // Strip markdown code fences if the model wraps its JSON, just in case.
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "");

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error(`LLM output was not valid JSON: ${raw.slice(0, 200)}`);
  }

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("strategy" in parsed) ||
    !("reasoning" in parsed)
  ) {
    throw new Error(`LLM output missing required fields: ${raw.slice(0, 200)}`);
  }

  const { strategy, reasoning, confidence } = parsed as Record<string, unknown>;

  // Hard validation against the fixed enum — the LLM does not get to
  // invent a 5th strategy. If it does, this throws and the caller logs
  // it as a classification error rather than guessing.
  if (
    typeof strategy !== "string" ||
    !VALID_STRATEGIES.includes(strategy as Strategy)
  ) {
    throw new Error(`LLM returned invalid strategy: "${strategy}"`);
  }

  if (typeof reasoning !== "string" || reasoning.trim().length === 0) {
    throw new Error("LLM returned empty reasoning");
  }

  const parsedConfidence =
    typeof confidence === "number" && confidence >= 0 && confidence <= 1
      ? confidence
      : 0.5;

  return {
    strategy: strategy as Strategy,
    reasoning: reasoning.trim(),
    confidence: parsedConfidence,
  };
}