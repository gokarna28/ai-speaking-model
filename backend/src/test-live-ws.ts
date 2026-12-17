import { WebSocket, type RawData } from "ws";
import { redactSecrets } from "./config/env.js";

const WS_URL = process.env.TEST_WS_URL ?? "ws://localhost:3001/ws/live";
const CONNECT_TIMEOUT_MS = 5_000;
const SETUP_TIMEOUT_MS = 10_000;
const RESPONSE_TIMEOUT_MS = 20_000;

interface ServerMessage {
  type: string;
  model?: string;
  sessionId?: string;
  data?: string;
  mimeType?: string;
  text?: string;
  finished?: boolean;
  message?: string;
  code?: number;
  reason?: string;
}

function parseServerMessage(raw: RawData): ServerMessage | null {
  try {
    const text =
      typeof raw === "string"
        ? raw
        : Buffer.isBuffer(raw)
          ? raw.toString("utf8")
          : Array.isArray(raw)
            ? Buffer.concat(raw).toString("utf8")
            : Buffer.from(raw).toString("utf8");

    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || !("type" in parsed)) {
      return null;
    }
    return parsed as ServerMessage;
  } catch {
    return null;
  }
}

async function runLiveWebSocketTest(): Promise<void> {
  console.log(`Connecting to backend WebSocket at ${WS_URL}...\n`);

  let clientToBackendConnected = false;
  let backendToGeminiReady = false;
  let audioChunkCount = 0;
  let audioTotalBytes = 0;
  let audioMimeType = "";
  let outputTranscript = "";
  let textResponse = "";
  let settled = false;

  await new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(WS_URL);

    let connectTimer: NodeJS.Timeout | null = null;
    let setupTimer: NodeJS.Timeout | null = null;
    let responseTimer: NodeJS.Timeout | null = null;

    const clearTimers = () => {
      if (connectTimer) clearTimeout(connectTimer);
      if (setupTimer) clearTimeout(setupTimer);
      if (responseTimer) clearTimeout(responseTimer);
    };

    const fail = (reason: string) => {
      if (settled) return;
      settled = true;
      clearTimers();
      if (
        ws.readyState === WebSocket.OPEN ||
        ws.readyState === WebSocket.CONNECTING
      ) {
        ws.close();
      }
      reject(new Error(reason));
    };

    const succeed = () => {
      if (settled) return;
      settled = true;
      clearTimers();
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(1000, "WebSocket test completed");
      }
      resolve();
    };

    connectTimer = setTimeout(() => {
      fail(
        `Timed out after ${CONNECT_TIMEOUT_MS}ms waiting for backend WebSocket handshake at ${WS_URL}`
      );
    }, CONNECT_TIMEOUT_MS);

    ws.on("open", () => {
      clientToBackendConnected = true;
      if (connectTimer) clearTimeout(connectTimer);
      console.log("[1/3] Client -> Backend WebSocket handshake: SUCCEEDED");
      console.log("Waiting for Gemini Live session setup confirmation...");

      setupTimer = setTimeout(() => {
        fail(
          `Timed out after ${SETUP_TIMEOUT_MS}ms waiting for Gemini 'session_ready' event`
        );
      }, SETUP_TIMEOUT_MS);
    });

    ws.on("message", (raw) => {
      const msg = parseServerMessage(raw);
      if (!msg) {
        console.warn("[warn] Received non-JSON or unrecognized message");
        return;
      }

      if (msg.type === "session_ready") {
        backendToGeminiReady = true;
        if (setupTimer) clearTimeout(setupTimer);
        console.log(
          `[2/3] Backend -> Gemini Live session setup: SUCCEEDED (model=${msg.model ?? "unknown"}, sessionId=${msg.sessionId ?? "n/a"})`
        );

        const prompt =
          "Hello! Please reply with one short friendly sentence to confirm our voice session works.";
        console.log(`[3/3] Sending test text message: "${prompt}"`);
        ws.send(JSON.stringify({ type: "text", text: prompt }));

        responseTimer = setTimeout(() => {
          fail(
            `Timed out after ${RESPONSE_TIMEOUT_MS}ms waiting for Gemini turn_complete (audioChunks=${audioChunkCount})`
          );
        }, RESPONSE_TIMEOUT_MS);
        return;
      }

      if (msg.type === "audio" && typeof msg.data === "string") {
        audioChunkCount += 1;
        audioTotalBytes += Buffer.from(msg.data, "base64").length;
        if (msg.mimeType && !audioMimeType) {
          audioMimeType = msg.mimeType;
        }
        return;
      }

      if (msg.type === "output_transcript" && msg.text) {
        outputTranscript += msg.text;
        return;
      }

      if (msg.type === "text" && msg.text) {
        textResponse += msg.text;
        return;
      }

      if (msg.type === "generation_complete") {
        console.log("[event] Gemini generation_complete received");
        return;
      }

      if (msg.type === "turn_complete") {
        console.log("[event] Gemini turn_complete received");
        succeed();
        return;
      }

      if (msg.type === "error") {
        fail(`Server reported error: ${redactSecrets(msg.message ?? "unknown")}`);
        return;
      }

      if (msg.type === "session_closed") {
        if (!settled) {
          fail(
            `Gemini session closed unexpectedly (code=${msg.code ?? "unknown"}, reason=${msg.reason ?? "none"})`
          );
        }
      }
    });

    ws.on("error", (err) => {
      const details =
        err.message ||
        ("code" in err && typeof err.code === "string" ? err.code : "") ||
        (err instanceof AggregateError
          ? err.errors
              .map((e) => (e instanceof Error ? e.message || String(e) : String(e)))
              .join("; ")
          : "") ||
        err.name;
      fail(`WebSocket connection error: ${redactSecrets(details)}`);
    });

    ws.on("close", (code, reason) => {
      if (!settled) {
        fail(
          `WebSocket closed before test completed (code=${code}, reason=${reason.toString("utf8") || "none"})`
        );
      }
    });
  })
    .then(() => {
      console.log("\n=== Test Summary ===");
      console.log(
        `Client -> Backend WebSocket: ${clientToBackendConnected ? "PASS" : "FAIL"}`
      );
      console.log(
        `Backend -> Gemini Live:      ${backendToGeminiReady ? "PASS" : "FAIL"}`
      );
      console.log(
        `Audio received:              ${audioChunkCount} chunk(s), ${audioTotalBytes} bytes (${audioMimeType || "unknown mimeType"})`
      );
      if (outputTranscript.trim()) {
        console.log(`Output transcript:           "${outputTranscript.trim()}"`);
      }
      if (textResponse.trim()) {
        console.log(`Text response:               "${textResponse.trim()}"`);
      }
    })
    .catch((err: unknown) => {
      console.error("\n=== Test Summary ===");
      console.error(
        `Client -> Backend WebSocket: ${clientToBackendConnected ? "PASS" : "FAIL"}`
      );
      console.error(
        `Backend -> Gemini Live:      ${backendToGeminiReady ? "PASS" : "FAIL"}`
      );
      const message =
        err instanceof Error ? redactSecrets(err.message) : "Unknown error";
      console.error(`Failure reason:              ${message}`);
      process.exitCode = 1;
    });
}

runLiveWebSocketTest();
