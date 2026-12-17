import path from "node:path";
import "dotenv/config";

export const env = {
  port: Number(process.env.PORT) || 3001,
  corsOrigin: process.env.CORS_ORIGIN ?? "http://localhost:3000",
  geminiLiveModel: process.env.GEMINI_LIVE_MODEL ?? "gemini-3.8-live",
  geminiAnalysisModel: process.env.GEMINI_ANALYSIS_MODEL ?? "gemini-3.5-flash-lite",
  geminiVoiceName: process.env.GEMINI_VOICE_NAME ?? "Zubenelgenubi",
  sqliteDbPath:
    process.env.SQLITE_DB_PATH ??
    path.resolve(process.cwd(), "data", "companion.db"),
} as const;

export function redactSecrets(message: string): string {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return message;
  }
  return message.split(apiKey).join("[REDACTED]");
}
