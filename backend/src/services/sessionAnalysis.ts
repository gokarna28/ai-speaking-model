import { env, redactSecrets } from "../config/env.js";
import {
  ASSESSMENT_DISCLAIMER,
  getSessionDetail,
  markSessionAnalysisStatus,
  saveSessionAnalysisResult,
  type CorrectionExample,
  type SessionAnalysisData,
  type TranscriptEntry,
} from "../db/database.js";
import { gemini } from "./gemini.js";

interface RawAnalysisPayload {
  topic?: unknown;
  summary?: unknown;
  fluencyScore?: unknown;
  vocabularyScore?: unknown;
  grammarScore?: unknown;
  confidenceScore?: unknown;
  strengths?: unknown;
  improvements?: unknown;
  vocabularyUsed?: unknown;
  newExpressions?: unknown;
  grammarMistakes?: unknown;
  suggestedExpressions?: unknown;
  correctionExamples?: unknown;
  nextSessionGoal?: unknown;
}

const ANALYSIS_RESPONSE_JSON_SCHEMA = {
  type: "object",
  properties: {
    topic: { type: "string" },
    summary: { type: "string" },
    fluencyScore: { type: "integer", minimum: 0, maximum: 100 },
    vocabularyScore: { type: "integer", minimum: 0, maximum: 100 },
    grammarScore: { type: "integer", minimum: 0, maximum: 100 },
    confidenceScore: { type: "integer", minimum: 0, maximum: 100 },
    strengths: {
      type: "array",
      items: { type: "string" },
      minItems: 3,
      maxItems: 3,
    },
    improvements: {
      type: "array",
      items: { type: "string" },
      minItems: 3,
      maxItems: 3,
    },
    vocabularyUsed: {
      type: "array",
      items: { type: "string" },
    },
    newExpressions: {
      type: "array",
      items: { type: "string" },
    },
    grammarMistakes: {
      type: "array",
      items: { type: "string" },
    },
    suggestedExpressions: {
      type: "array",
      items: { type: "string" },
    },
    correctionExamples: {
      type: "array",
      items: {
        type: "object",
        properties: {
          original: { type: "string" },
          natural: { type: "string" },
          explanation: { type: "string" },
        },
        required: ["original", "natural", "explanation"],
      },
    },
    nextSessionGoal: { type: "string" },
  },
  required: [
    "topic",
    "summary",
    "fluencyScore",
    "vocabularyScore",
    "grammarScore",
    "confidenceScore",
    "strengths",
    "improvements",
    "vocabularyUsed",
    "newExpressions",
    "grammarMistakes",
    "suggestedExpressions",
    "correctionExamples",
    "nextSessionGoal",
  ],
} as const;

function clampScore(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  return Math.max(0, Math.min(100, Math.round(value)));
}

function toStringArray(value: unknown, maxItems = 10): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    .map((item) => item.trim())
    .slice(0, maxItems);
}

function toCorrectionExamples(value: unknown): CorrectionExample[] {
  if (!Array.isArray(value)) return [];
  const results: CorrectionExample[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const candidate = item as Record<string, unknown>;
    if (
      typeof candidate.original === "string" &&
      typeof candidate.natural === "string" &&
      typeof candidate.explanation === "string"
    ) {
      results.push({
        original: candidate.original.trim(),
        natural: candidate.natural.trim(),
        explanation: candidate.explanation.trim(),
      });
    }
    if (results.length >= 6) break;
  }
  return results;
}

function countUserWords(transcripts: TranscriptEntry[]): number {
  return transcripts
    .filter((t) => t.speaker === "user")
    .map((t) => t.content.trim())
    .join(" ")
    .split(/\s+/)
    .filter(Boolean).length;
}

function buildAnalysisPrompt(
  transcripts: TranscriptEntry[],
  durationSeconds: number
): string {
  const formattedTranscript = transcripts
    .map((t) => `${t.speaker === "user" ? "User" : "AI Companion"}: ${t.content}`)
    .join("\n");

  return [
    "You are an encouraging English speaking coach reviewing a completed voice conversation transcript.",
    "Analyze ONLY what appears in the transcript below. Do NOT invent quotes, mistakes, or vocabulary that the user did not actually say.",
    "All numeric scores (0-100) are approximate conversational indicators, not formal exam scores.",
    `Session duration: ${durationSeconds} seconds.`,
    "",
    "Provide:",
    "- A concise conversation topic (2-6 words).",
    "- A short 1-2 sentence summary.",
    "- Approximate 0-100 scores for fluencyScore (based on conversational flow/coherence in transcript), vocabularyScore, grammarScore, and confidenceScore (approximate indicator of engagement and expressiveness).",
    "- Exactly 3 specific strengths (things the user did well).",
    "- Exactly 3 specific, constructive areas to improve.",
    "- vocabularyUsed: notable words or phrases the user used.",
    "- newExpressions: useful expressions introduced by the AI companion or relevant to the topic.",
    "- grammarMistakes: brief descriptions of recurring grammar issues observed (empty array if none).",
    "- suggestedExpressions: natural everyday expressions the user could try next time.",
    "- correctionExamples: up to 5 gentle examples quoting the user's actual phrasing ('original'), a smoother phrasing ('natural'), and a short 'explanation' (empty array if no corrections needed).",
    "- nextSessionGoal: one clear, encouraging practice goal for the next conversation.",
    "",
    "Conversation transcript:",
    formattedTranscript,
  ].join("\n");
}

const activeAnalyses = new Set<string>();

async function generateAnalysisWithFallback(
  prompt: string
): Promise<string> {
  const candidates = Array.from(
    new Set([env.geminiAnalysisModel, "gemini-3.5-flash-lite", "gemini-3.8-flash"])
  );

  let lastError: unknown = null;
  for (const model of candidates) {
    try {
      const response = await gemini.models.generateContent({
        model,
        contents: prompt,
        config: {
          temperature: 0.3,
          responseMimeType: "application/json",
          responseJsonSchema: ANALYSIS_RESPONSE_JSON_SCHEMA,
        },
      });
      if (response.text) {
        return response.text;
      }
      lastError = new Error(`Model ${model} returned an empty analysis response.`);
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError ?? new Error("All analysis models failed.");
}

export async function analyzeSessionById(sessionId: string): Promise<void> {
  if (activeAnalyses.has(sessionId)) {
    return;
  }

  const session = getSessionDetail(sessionId);
  if (!session) {
    return;
  }

  const userWordCount = countUserWords(session.transcripts);
  if (userWordCount < 3) {
    markSessionAnalysisStatus(
      sessionId,
      "insufficient_data",
      "Not enough spoken user transcript was captured in this session to generate a meaningful assessment."
    );
    return;
  }

  activeAnalyses.add(sessionId);
  markSessionAnalysisStatus(sessionId, "pending", null);

  try {
    const rawText = await generateAnalysisWithFallback(
      buildAnalysisPrompt(session.transcripts, session.durationSeconds)
    );

    const parsed = JSON.parse(rawText) as RawAnalysisPayload;

    const topic =
      typeof parsed.topic === "string" && parsed.topic.trim()
        ? parsed.topic.trim()
        : "Everyday English Practice";
    const summary =
      typeof parsed.summary === "string" && parsed.summary.trim()
        ? parsed.summary.trim()
        : "Completed an English speaking practice conversation.";

    const analysis: SessionAnalysisData = {
      fluencyScore: clampScore(parsed.fluencyScore),
      vocabularyScore: clampScore(parsed.vocabularyScore),
      grammarScore: clampScore(parsed.grammarScore),
      // Raw microphone audio is not stored by default, so pronunciation is not scored without audio evidence.
      pronunciationScore: null,
      pronunciationNote:
        "Pronunciation is not scored automatically because raw microphone audio is not stored for post-session review.",
      confidenceScore: clampScore(parsed.confidenceScore),
      disclaimer: ASSESSMENT_DISCLAIMER,
      strengths: toStringArray(parsed.strengths, 3),
      improvements: toStringArray(parsed.improvements, 3),
      vocabularyUsed: toStringArray(parsed.vocabularyUsed, 12),
      newExpressions: toStringArray(parsed.newExpressions, 10),
      grammarMistakes: toStringArray(parsed.grammarMistakes, 8),
      suggestedExpressions: toStringArray(parsed.suggestedExpressions, 8),
      correctionExamples: toCorrectionExamples(parsed.correctionExamples),
      nextSessionGoal:
        typeof parsed.nextSessionGoal === "string" &&
        parsed.nextSessionGoal.trim()
          ? parsed.nextSessionGoal.trim()
          : "Focus on keeping the conversation flowing naturally with follow-up questions.",
    };

    saveSessionAnalysisResult(sessionId, {
      topic,
      summary,
      analysis,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? redactSecrets(error.message)
        : "Failed to analyze session.";
    console.error(`[analysis] Session ${sessionId} failed:`, message);
    markSessionAnalysisStatus(sessionId, "failed", message);
  } finally {
    activeAnalyses.delete(sessionId);
  }
}
