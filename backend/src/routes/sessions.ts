import { Router, type Router as ExpressRouter } from "express";
import {
  deleteSession,
  getProgressOverview,
  getSessionDetail,
  listSessions,
} from "../db/database.js";
import { analyzeSessionById } from "../services/sessionAnalysis.js";

export const sessionsRouter: ExpressRouter = Router();

sessionsRouter.get("/api/progress", (_req, res) => {
  const overview = getProgressOverview();
  res.json(overview);
});

sessionsRouter.get("/api/sessions", (req, res) => {
  const rawLimit =
    typeof req.query.limit === "string" ? Number(req.query.limit) : 30;
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, rawLimit) : 30;
  const sessions = listSessions(limit);
  res.json({ sessions });
});

sessionsRouter.get("/api/sessions/:id", (req, res) => {
  const id = typeof req.params.id === "string" ? req.params.id : "";
  const detail = getSessionDetail(id);
  if (!detail) {
    res.status(404).json({ error: "Session not found." });
    return;
  }
  res.json({ session: detail });
});

sessionsRouter.post("/api/sessions/:id/analyze", async (req, res) => {
  const id = typeof req.params.id === "string" ? req.params.id : "";
  const existing = getSessionDetail(id);
  if (!existing) {
    res.status(404).json({ error: "Session not found." });
    return;
  }

  await analyzeSessionById(id);
  const updated = getSessionDetail(id);
  res.json({ session: updated });
});

sessionsRouter.delete("/api/sessions/:id", (req, res) => {
  const id = typeof req.params.id === "string" ? req.params.id : "";
  const deleted = deleteSession(id);
  if (!deleted) {
    res.status(404).json({ error: "Session not found." });
    return;
  }
  res.json({ deleted: true, id });
});
