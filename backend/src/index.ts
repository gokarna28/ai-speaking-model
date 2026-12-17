import { createServer } from "node:http";
import cors from "cors";
import express from "express";
import { env } from "./config/env.js";
import { healthRouter } from "./routes/health.js";
import { attachLiveWebSocketServer } from "./websocket/liveHandler.js";

const app = express();

app.use(
  cors({
    origin: env.corsOrigin,
  })
);
app.use(express.json());
app.use(healthRouter);

const server = createServer(app);
const wss = attachLiveWebSocketServer(server);

server.listen(env.port, () => {
  console.log(`Backend listening on http://localhost:${env.port}`);
  console.log(`WebSocket endpoint ready at ws://localhost:${env.port}/ws/live`);
  console.log(`Configured Gemini Live model: ${env.geminiLiveModel}`);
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
