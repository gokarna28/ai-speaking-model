import "dotenv/config";

export const env = {
  port: Number(process.env.PORT) || 3001,
  corsOrigin: process.env.CORS_ORIGIN ?? "http://localhost:3000",
  geminiLiveModel: process.env.GEMINI_LIVE_MODEL ?? "gemini-3.8-live",
  geminiVoiceName: process.env.GEMINI_VOICE_NAME ?? "Aoede",
} as const;

export function redactSecrets(message: string): string {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return message;
  }
  return message.split(apiKey).join("[REDACTED]");
}
