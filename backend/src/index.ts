import { createServer } from "node:http";
import cors from "cors";
import express from "express";
import { env } from "./config/env.js";
import { getVoiceSettings, initDatabase } from "./db/database.js";
import { healthRouter } from "./routes/health.js";
import { sessionsRouter } from "./routes/sessions.js";
import { settingsRouter } from "./routes/settings.js";
import { attachLiveWebSocketServer } from "./websocket/liveHandler.js";

async function startServer(): Promise<void> {
  await initDatabase();
  const initialSettings = getVoiceSettings();

  const app = express();

  app.use(
    cors({
      origin: env.corsOrigin,
    })
  );
  app.use(express.json());
  app.use(healthRouter);
  app.use(settingsRouter);
  app.use(sessionsRouter);

  const server = createServer(app);
  const wss = attachLiveWebSocketServer(server);

  server.listen(env.port, () => {
    console.log(`Backend listening on http://localhost:${env.port}`);
    console.log(
      `WebSocket endpoint ready at ws://localhost:${env.port}/ws/live`
    );
    console.log(`Configured Gemini Live model: ${env.geminiLiveModel}`);
    console.log(`Saved default AI voice: ${initialSettings.voiceName}`);
  });

  function shutdown(signal: string): void {
    console.log(`\nReceived ${signal}, shutting down...`);
    wss.close(() => {
      server.close(() => {
        process.exit(0);
      });
    });
  }

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

startServer().catch((err: unknown) => {
  console.error("Failed to start backend server:", err);
  process.exit(1);
});
