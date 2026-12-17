import crypto from "node:crypto";
import type { Server } from "node:http";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import { env, redactSecrets } from "../config/env.js";
import { buildSystemInstruction } from "../config/voices.js";
import {
  createSessionWithTranscripts,
  getRecentRecurringMistakeSummary,
  getVoiceSettings,
  type TranscriptEntryInput,
} from "../db/database.js";
import {
  createGeminiLiveSession,
  type GeminiLiveSession,
} from "../services/geminiLive.js";
import { analyzeSessionById } from "../services/sessionAnalysis.js";

type ClientControlMessage =
  | { type: "audio"; data: string; mimeType?: string }
  | { type: "audio_end" }
  | { type: "text"; text: string }
  | { type: "ping" };

type QueuedClientInput =
  | { kind: "audio"; data: string; mimeType: string }
  | { kind: "audio_end" }
  | { kind: "text"; text: string };

const MAX_PENDING_INPUTS = 50;
const HEARTBEAT_INTERVAL_MS = 30_000;

interface AliveWebSocket extends WebSocket {
  isAlive?: boolean;
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function rawDataToBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) {
    return data;
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data);
  }
  return Buffer.from(data);
}

function parseClientMessage(raw: string): ClientControlMessage | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !("type" in parsed)) {
      return null;
    }

    const msg = parsed as Record<string, unknown>;
    if (msg.type === "audio" && typeof msg.data === "string") {
      return typeof msg.mimeType === "string"
        ? { type: "audio", data: msg.data, mimeType: msg.mimeType }
        : { type: "audio", data: msg.data };
    }
    if (msg.type === "audio_end") {
      return { type: "audio_end" };
    }
    if (msg.type === "text" && typeof msg.text === "string") {
      return { type: "text", text: msg.text };
    }
    if (msg.type === "ping") {
      return { type: "ping" };
    }
    return null;
  } catch {
    return null;
  }
}

function forwardInputToGemini(
  session: GeminiLiveSession,
  input: QueuedClientInput
): void {
  if (input.kind === "audio") {
    session.sendAudioChunk(input.data, input.mimeType);
  } else if (input.kind === "audio_end") {
    session.sendAudioStreamEnd();
  } else {
    session.sendText(input.text);
  }
}

export function attachLiveWebSocketServer(server: Server): WebSocketServer {
  const wss = new WebSocketServer({ server, path: "/ws/live" });

  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      const aliveClient = client as AliveWebSocket;
      if (aliveClient.isAlive === false) {
        aliveClient.terminate();
        continue;
      }
      aliveClient.isAlive = false;
      aliveClient.ping();
    }
  }, HEARTBEAT_INTERVAL_MS);

  wss.on("close", () => {
    clearInterval(heartbeat);
  });

  wss.on("connection", (ws: AliveWebSocket) => {
    ws.isAlive = true;
    ws.on("pong", () => {
      ws.isAlive = true;
    });

    console.log("[ws/live] Browser client connected");

    // Snapshot saved voice settings and compact recurring-mistake focus for this session
    const voiceSettings = getVoiceSettings();
    const recurringMistakeContext = voiceSettings.gentleCorrections
      ? getRecentRecurringMistakeSummary()
      : null;
    const systemInstruction = buildSystemInstruction(
      voiceSettings,
      recurringMistakeContext
    );
    const localSessionId = crypto.randomUUID();
    const connectedAtMs = Date.now();
    let sessionReadyAtMs: number | null = null;

    let clientClosed = false;
    let sessionReady = false;
    let persisted = false;
    let liveSession: GeminiLiveSession | null = null;
    const pendingInputs: QueuedClientInput[] = [];

    // Transcript buffering for clean session persistence
    const transcripts: TranscriptEntryInput[] = [];
    let pendingUserBuffer = "";
    let pendingAiBuffer = "";

    const commitBufferedTurn = (speaker: "user" | "assistant") => {
      const raw =
        speaker === "user" ? pendingUserBuffer : pendingAiBuffer;
      const content = raw.trim();
      if (!content) {
        if (speaker === "user") pendingUserBuffer = "";
        else pendingAiBuffer = "";
        return;
      }

      transcripts.push({
        speaker,
        content,
        sequenceIndex: transcripts.length,
        createdAt: new Date().toISOString(),
      });

      if (speaker === "user") pendingUserBuffer = "";
      else pendingAiBuffer = "";
    };

    const persistSessionIfSubstantive = () => {
      if (persisted) return;
      persisted = true;

      commitBufferedTurn("user");
      commitBufferedTurn("assistant");

      // Only save sessions where actual conversation took place
      if (transcripts.length === 0) {
        return;
      }

      const endedAtMs = Date.now();
      const startMs = sessionReadyAtMs ?? connectedAtMs;
      const durationSeconds = Math.max(
        1,
        Math.round((endedAtMs - startMs) / 1000)
      );

      try {
        createSessionWithTranscripts({
          id: localSessionId,
          startedAt: new Date(startMs).toISOString(),
          endedAt: new Date(endedAtMs).toISOString(),
          durationSeconds,
          topic: "Speaking Practice Session",
          summary: "Analyzing your conversation...",
          model: env.geminiLiveModel,
          voiceName: voiceSettings.voiceName,
          speakingStyle: voiceSettings.speakingStyle,
          analysisStatus: "pending",
          transcripts,
        });

        // Analyze asynchronously after conversation ends so live sessions are never interrupted
        void analyzeSessionById(localSessionId);
      } catch (err) {
        console.error(
          "[ws/live] Failed to persist session:",
          err instanceof Error ? redactSecrets(err.message) : err
        );
      }
    };

    const cleanup = () => {
      if (clientClosed) return;
      clientClosed = true;
      pendingInputs.length = 0;
      liveSession?.close();
      liveSession = null;
      persistSessionIfSubstantive();
    };

    const enqueueOrForward = (input: QueuedClientInput) => {
      if (clientClosed) return;
      if (liveSession && sessionReady) {
        if (input.kind === "text" && input.text.trim()) {
          commitBufferedTurn("user");
          commitBufferedTurn("assistant");
          transcripts.push({
            speaker: "user",
            content: input.text.trim(),
            sequenceIndex: transcripts.length,
            createdAt: new Date().toISOString(),
          });
        }
        forwardInputToGemini(liveSession, input);
        return;
      }
      if (pendingInputs.length >= MAX_PENDING_INPUTS) {
        pendingInputs.shift();
      }
      pendingInputs.push(input);
    };

    createGeminiLiveSession(
      {
        onOpen: () => {
          console.log(
            `[ws/live] Connected to Gemini Live (${env.geminiLiveModel}, voice=${voiceSettings.voiceName})`
          );
        },
        onSetupComplete: (geminiSessionId) => {
          if (clientClosed) return;
          sessionReady = true;
          sessionReadyAtMs = Date.now();
          sendJson(ws, {
            type: "session_ready",
            model: env.geminiLiveModel,
            voiceName: voiceSettings.voiceName,
            sessionId: localSessionId,
            geminiSessionId,
          });
          while (pendingInputs.length > 0 && liveSession && !clientClosed) {
            const next = pendingInputs.shift();
            if (next) {
              if (next.kind === "text" && next.text.trim()) {
                transcripts.push({
                  speaker: "user",
                  content: next.text.trim(),
                  sequenceIndex: transcripts.length,
                  createdAt: new Date().toISOString(),
                });
              }
              forwardInputToGemini(liveSession, next);
            }
          }
        },
        onAudio: (chunk) => {
          sendJson(ws, {
            type: "audio",
            data: chunk.data,
            mimeType: chunk.mimeType,
          });
        },
        onText: (text) => {
          sendJson(ws, { type: "text", text });
        },
        onInputTranscript: (text, finished) => {
          if (pendingAiBuffer.trim()) {
            commitBufferedTurn("assistant");
          }
          pendingUserBuffer += text;
          if (finished) {
            commitBufferedTurn("user");
          }
          sendJson(ws, { type: "input_transcript", text, finished });
        },
        onOutputTranscript: (text, finished) => {
          if (pendingUserBuffer.trim()) {
            commitBufferedTurn("user");
          }
          pendingAiBuffer += text;
          if (finished) {
            commitBufferedTurn("assistant");
          }
          sendJson(ws, { type: "output_transcript", text, finished });
        },
        onInterrupted: () => {
          commitBufferedTurn("assistant");
          sendJson(ws, { type: "interrupted" });
        },
        onGenerationComplete: () => {
          sendJson(ws, { type: "generation_complete" });
        },
        onTurnComplete: () => {
          commitBufferedTurn("user");
          commitBufferedTurn("assistant");
          sendJson(ws, { type: "turn_complete" });
        },
        onGoAway: (timeLeft) => {
          sendJson(ws, { type: "go_away", timeLeft });
        },
        onError: (message) => {
          console.error("[ws/live] Gemini Live error:", message);
          sendJson(ws, { type: "error", message });
        },
        onClose: (code, reason) => {
          console.log(
            `[ws/live] Gemini Live session closed (code=${code ?? "unknown"})`
          );
          if (!clientClosed && ws.readyState === WebSocket.OPEN) {
            sendJson(ws, { type: "session_closed", code, reason });
            ws.close(1000, "Gemini session closed");
          }
          cleanup();
        },
      },
      {
        model: env.geminiLiveModel,
        voiceName: voiceSettings.voiceName,
        systemInstruction,
      }
    )
      .then((session) => {
        if (clientClosed) {
          session.close();
          return;
        }
        liveSession = session;
      })
      .catch((error: unknown) => {
        const message =
          error instanceof Error
            ? redactSecrets(error.message)
            : "Failed to connect to Gemini Live";
        console.error("[ws/live] Failed to start Gemini Live session:", message);
        sendJson(ws, { type: "error", message });
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(1011, "Failed to initialize Gemini Live session");
        }
        cleanup();
      });

    ws.on("message", (data, isBinary) => {
      if (isBinary) {
        const base64Audio = rawDataToBuffer(data).toString("base64");
        enqueueOrForward({
          kind: "audio",
          data: base64Audio,
          mimeType: "audio/pcm;rate=16000",
        });
        return;
      }

      const textPayload = rawDataToBuffer(data).toString("utf8");
      const parsed = parseClientMessage(textPayload);
      if (!parsed) {
        sendJson(ws, {
          type: "error",
          message: "Invalid WebSocket message format",
        });
        return;
      }

      if (parsed.type === "ping") {
        sendJson(ws, { type: "pong" });
        return;
      }
      if (parsed.type === "audio") {
        enqueueOrForward({
          kind: "audio",
          data: parsed.data,
          mimeType: parsed.mimeType ?? "audio/pcm;rate=16000",
        });
      } else if (parsed.type === "audio_end") {
        enqueueOrForward({ kind: "audio_end" });
      } else if (parsed.type === "text") {
        enqueueOrForward({ kind: "text", text: parsed.text });
      }
    });

    ws.on("close", () => {
      console.log("[ws/live] Browser client disconnected");
      cleanup();
    });

    ws.on("error", (err) => {
      console.error("[ws/live] Client WebSocket error:", redactSecrets(err.message));
      cleanup();
    });
  });

  return wss;
}
