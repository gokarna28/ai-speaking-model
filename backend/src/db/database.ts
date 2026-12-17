import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { env } from "../config/env.js";
import {
  DEFAULT_VOICE_SETTINGS,
  isValidSpeakingStyle,
  isValidVoiceName,
  type VoiceSettings,
} from "../config/voices.js";

export type AnalysisStatus =
  | "pending"
  | "completed"
  | "failed"
  | "insufficient_data";

export interface TranscriptEntryInput {
  speaker: "user" | "assistant";
  content: string;
  sequenceIndex: number;
  createdAt: string;
}

export interface TranscriptEntry extends TranscriptEntryInput {
  id: number;
  sessionId: string;
}

export interface CorrectionExample {
  original: string;
  natural: string;
  explanation: string;
}

export interface SessionAnalysisData {
  fluencyScore: number | null;
  vocabularyScore: number | null;
  grammarScore: number | null;
  pronunciationScore: number | null;
  pronunciationNote: string;
  confidenceScore: number | null;
  disclaimer: string;
  strengths: string[];
  improvements: string[];
  vocabularyUsed: string[];
  newExpressions: string[];
  grammarMistakes: string[];
  suggestedExpressions: string[];
  correctionExamples: CorrectionExample[];
  nextSessionGoal: string;
}

export interface SessionListItem {
  id: string;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  topic: string;
  summary: string;
  model: string;
  voiceName: string;
  speakingStyle: string;
  analysisStatus: AnalysisStatus;
  fluencyScore: number | null;
  vocabularyScore: number | null;
  grammarScore: number | null;
  pronunciationScore: number | null;
  confidenceScore: number | null;
  transcriptCount: number;
}

export interface SessionDetail extends SessionListItem {
  analysisError: string | null;
  transcripts: TranscriptEntry[];
  analysis: SessionAnalysisData | null;
}

export interface WeeklyActivityPoint {
  date: string;
  label: string;
  sessions: number;
  minutes: number;
}

export interface ProgressTrendPoint {
  sessionId: string;
  recordedAt: string;
  topic: string;
  durationSeconds: number;
  fluencyScore: number | null;
  vocabularyScore: number | null;
  grammarScore: number | null;
  pronunciationScore: number | null;
  confidenceScore: number | null;
}

export interface ProgressOverview {
  totalSessions: number;
  totalSpeakingSeconds: number;
  totalSpeakingMinutes: number;
  analyzedSessions: number;
  weeklyActivity: WeeklyActivityPoint[];
  trend: ProgressTrendPoint[];
  recentSessions: SessionListItem[];
  disclaimer: string;
}

export const ASSESSMENT_DISCLAIMER =
  "Scores (0–100) are approximate AI indicators generated from your session transcript, not certified language proficiency scores.";

let dbInstance: Database.Database | null = null;

function getDb(): Database.Database {
  if (!dbInstance) {
    return initDatabase();
  }
  return dbInstance;
}

export function initDatabase(): Database.Database {
  if (dbInstance) {
    return dbInstance;
  }

  const dbDir = path.dirname(env.sqliteDbPath);
  fs.mkdirSync(dbDir, { recursive: true });

  const db = new Database(env.sqliteDbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      started_at TEXT NOT NULL,
      ended_at TEXT NOT NULL,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      topic TEXT NOT NULL,
      summary TEXT NOT NULL,
      model TEXT NOT NULL,
      voice_name TEXT NOT NULL,
      speaking_style TEXT NOT NULL,
      analysis_status TEXT NOT NULL DEFAULT 'pending',
      analysis_error TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transcripts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      speaker TEXT NOT NULL CHECK (speaker IN ('user', 'assistant')),
      content TEXT NOT NULL,
      sequence_index INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_transcripts_session_seq
      ON transcripts (session_id, sequence_index);

    CREATE TABLE IF NOT EXISTS session_analyses (
      session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
      fluency_score INTEGER,
      vocabulary_score INTEGER,
      grammar_score INTEGER,
      pronunciation_score INTEGER,
      pronunciation_note TEXT NOT NULL,
      confidence_score INTEGER,
      disclaimer TEXT NOT NULL,
      strengths_json TEXT NOT NULL,
      improvements_json TEXT NOT NULL,
      vocabulary_used_json TEXT NOT NULL,
      new_expressions_json TEXT NOT NULL,
      grammar_mistakes_json TEXT NOT NULL,
      suggested_expressions_json TEXT NOT NULL,
      correction_examples_json TEXT NOT NULL,
      next_session_goal TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS progress_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL UNIQUE REFERENCES sessions(id) ON DELETE CASCADE,
      recorded_at TEXT NOT NULL,
      duration_seconds INTEGER NOT NULL,
      fluency_score INTEGER,
      vocabulary_score INTEGER,
      grammar_score INTEGER,
      pronunciation_score INTEGER,
      confidence_score INTEGER
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  const existing = db
    .prepare("SELECT value FROM settings WHERE key = ?")
    .get("voice_settings") as { value: string } | undefined;

  if (!existing) {
    db.prepare(
      "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)"
    ).run(
      "voice_settings",
      JSON.stringify(DEFAULT_VOICE_SETTINGS),
      new Date().toISOString()
    );
  }

  dbInstance = db;
  return db;
}

export function getVoiceSettings(): VoiceSettings {
  const db = getDb();
  const row = db
    .prepare("SELECT value FROM settings WHERE key = ?")
    .get("voice_settings") as { value: string } | undefined;

  if (!row) {
    return { ...DEFAULT_VOICE_SETTINGS };
  }

  try {
    const parsed = JSON.parse(row.value) as Partial<VoiceSettings>;
    return {
      voiceName: isValidVoiceName(parsed.voiceName)
        ? parsed.voiceName
        : DEFAULT_VOICE_SETTINGS.voiceName,
      speakingStyle: isValidSpeakingStyle(parsed.speakingStyle)
        ? parsed.speakingStyle
        : DEFAULT_VOICE_SETTINGS.speakingStyle,
      naturalPauses:
        typeof parsed.naturalPauses === "boolean"
          ? parsed.naturalPauses
          : DEFAULT_VOICE_SETTINGS.naturalPauses,
      variedIntonation:
        typeof parsed.variedIntonation === "boolean"
          ? parsed.variedIntonation
          : DEFAULT_VOICE_SETTINGS.variedIntonation,
      neutralInternationalEnglish:
        typeof parsed.neutralInternationalEnglish === "boolean"
          ? parsed.neutralInternationalEnglish
          : DEFAULT_VOICE_SETTINGS.neutralInternationalEnglish,
      avoidRoboticFormal:
        typeof parsed.avoidRoboticFormal === "boolean"
          ? parsed.avoidRoboticFormal
          : DEFAULT_VOICE_SETTINGS.avoidRoboticFormal,
      gentleCorrections:
        typeof parsed.gentleCorrections === "boolean"
          ? parsed.gentleCorrections
          : DEFAULT_VOICE_SETTINGS.gentleCorrections,
    };
  } catch {
    return { ...DEFAULT_VOICE_SETTINGS };
  }
}

export function saveVoiceSettings(next: VoiceSettings): VoiceSettings {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run("voice_settings", JSON.stringify(next), now);
  return next;
}

export function createSessionWithTranscripts(input: {
  id: string;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  topic: string;
  summary: string;
  model: string;
  voiceName: string;
  speakingStyle: string;
  analysisStatus: AnalysisStatus;
  transcripts: TranscriptEntryInput[];
}): string {
  const db = getDb();
  const now = new Date().toISOString();

  const insertSession = db.prepare(`
    INSERT INTO sessions (
      id, started_at, ended_at, duration_seconds, topic, summary,
      model, voice_name, speaking_style, analysis_status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertTranscript = db.prepare(`
    INSERT INTO transcripts (
      session_id, speaker, content, sequence_index, created_at
    ) VALUES (?, ?, ?, ?, ?)
  `);

  const runTx = db.transaction(() => {
    insertSession.run(
      input.id,
      input.startedAt,
      input.endedAt,
      input.durationSeconds,
      input.topic,
      input.summary,
      input.model,
      input.voiceName,
      input.speakingStyle,
      input.analysisStatus,
      now
    );

    for (const entry of input.transcripts) {
      insertTranscript.run(
        input.id,
        entry.speaker,
        entry.content,
        entry.sequenceIndex,
        entry.createdAt
      );
    }
  });

  runTx();
  return input.id;
}

export function markSessionAnalysisStatus(
  sessionId: string,
  status: AnalysisStatus,
  error: string | null = null
): void {
  const db = getDb();
  db.prepare(
    "UPDATE sessions SET analysis_status = ?, analysis_error = ? WHERE id = ?"
  ).run(status, error, sessionId);
}

export function saveSessionAnalysisResult(
  sessionId: string,
  payload: {
    topic: string;
    summary: string;
    analysis: SessionAnalysisData;
  }
): void {
  const db = getDb();
  const now = new Date().toISOString();

  const sessionRow = db
    .prepare("SELECT started_at, duration_seconds FROM sessions WHERE id = ?")
    .get(sessionId) as
    | { started_at: string; duration_seconds: number }
    | undefined;

  if (!sessionRow) {
    return;
  }

  const runTx = db.transaction(() => {
    db.prepare(
      `UPDATE sessions
       SET topic = ?, summary = ?, analysis_status = 'completed', analysis_error = NULL
       WHERE id = ?`
    ).run(payload.topic, payload.summary, sessionId);

    db.prepare(
      `INSERT INTO session_analyses (
        session_id, fluency_score, vocabulary_score, grammar_score,
        pronunciation_score, pronunciation_note, confidence_score, disclaimer,
        strengths_json, improvements_json, vocabulary_used_json,
        new_expressions_json, grammar_mistakes_json, suggested_expressions_json,
        correction_examples_json, next_session_goal, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET
        fluency_score = excluded.fluency_score,
        vocabulary_score = excluded.vocabulary_score,
        grammar_score = excluded.grammar_score,
        pronunciation_score = excluded.pronunciation_score,
        pronunciation_note = excluded.pronunciation_note,
        confidence_score = excluded.confidence_score,
        disclaimer = excluded.disclaimer,
        strengths_json = excluded.strengths_json,
        improvements_json = excluded.improvements_json,
        vocabulary_used_json = excluded.vocabulary_used_json,
        new_expressions_json = excluded.new_expressions_json,
        grammar_mistakes_json = excluded.grammar_mistakes_json,
        suggested_expressions_json = excluded.suggested_expressions_json,
        correction_examples_json = excluded.correction_examples_json,
        next_session_goal = excluded.next_session_goal,
        created_at = excluded.created_at`
    ).run(
      sessionId,
      payload.analysis.fluencyScore,
      payload.analysis.vocabularyScore,
      payload.analysis.grammarScore,
      payload.analysis.pronunciationScore,
      payload.analysis.pronunciationNote,
      payload.analysis.confidenceScore,
      payload.analysis.disclaimer,
      JSON.stringify(payload.analysis.strengths),
      JSON.stringify(payload.analysis.improvements),
      JSON.stringify(payload.analysis.vocabularyUsed),
      JSON.stringify(payload.analysis.newExpressions),
      JSON.stringify(payload.analysis.grammarMistakes),
      JSON.stringify(payload.analysis.suggestedExpressions),
      JSON.stringify(payload.analysis.correctionExamples),
      payload.analysis.nextSessionGoal,
      now
    );

    db.prepare(
      `INSERT INTO progress_history (
        session_id, recorded_at, duration_seconds, fluency_score,
        vocabulary_score, grammar_score, pronunciation_score, confidence_score
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET
        recorded_at = excluded.recorded_at,
        duration_seconds = excluded.duration_seconds,
        fluency_score = excluded.fluency_score,
        vocabulary_score = excluded.vocabulary_score,
        grammar_score = excluded.grammar_score,
        pronunciation_score = excluded.pronunciation_score,
        confidence_score = excluded.confidence_score`
    ).run(
      sessionId,
      sessionRow.started_at,
      sessionRow.duration_seconds,
      payload.analysis.fluencyScore,
      payload.analysis.vocabularyScore,
      payload.analysis.grammarScore,
      payload.analysis.pronunciationScore,
      payload.analysis.confidenceScore
    );
  });

  runTx();
}

function safeParseArray<T>(raw: string): T[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function listSessions(limit = 50): SessionListItem[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT
        s.id,
        s.started_at,
        s.ended_at,
        s.duration_seconds,
        s.topic,
        s.summary,
        s.model,
        s.voice_name,
        s.speaking_style,
        s.analysis_status,
        a.fluency_score,
        a.vocabulary_score,
        a.grammar_score,
        a.pronunciation_score,
        a.confidence_score,
        (SELECT COUNT(*) FROM transcripts t WHERE t.session_id = s.id) AS transcript_count
      FROM sessions s
      LEFT JOIN session_analyses a ON a.session_id = s.id
      ORDER BY s.started_at DESC
      LIMIT ?`
    )
    .all(limit) as Array<{
    id: string;
    started_at: string;
    ended_at: string;
    duration_seconds: number;
    topic: string;
    summary: string;
    model: string;
    voice_name: string;
    speaking_style: string;
    analysis_status: AnalysisStatus;
    fluency_score: number | null;
    vocabulary_score: number | null;
    grammar_score: number | null;
    pronunciation_score: number | null;
    confidence_score: number | null;
    transcript_count: number;
  }>;

  return rows.map((row) => ({
    id: row.id,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    durationSeconds: row.duration_seconds,
    topic: row.topic,
    summary: row.summary,
    model: row.model,
    voiceName: row.voice_name,
    speakingStyle: row.speaking_style,
    analysisStatus: row.analysis_status,
    fluencyScore: row.fluency_score,
    vocabularyScore: row.vocabulary_score,
    grammarScore: row.grammar_score,
    pronunciationScore: row.pronunciation_score,
    confidenceScore: row.confidence_score,
    transcriptCount: row.transcript_count,
  }));
}

export function getSessionDetail(sessionId: string): SessionDetail | null {
  const db = getDb();
  const sessionRow = db
    .prepare(
      `SELECT
        id, started_at, ended_at, duration_seconds, topic, summary,
        model, voice_name, speaking_style, analysis_status, analysis_error
      FROM sessions
      WHERE id = ?`
    )
    .get(sessionId) as
    | {
        id: string;
        started_at: string;
        ended_at: string;
        duration_seconds: number;
        topic: string;
        summary: string;
        model: string;
        voice_name: string;
        speaking_style: string;
        analysis_status: AnalysisStatus;
        analysis_error: string | null;
      }
    | undefined;

  if (!sessionRow) {
    return null;
  }

  const transcriptRows = db
    .prepare(
      `SELECT id, session_id, speaker, content, sequence_index, created_at
       FROM transcripts
       WHERE session_id = ?
       ORDER BY sequence_index ASC`
    )
    .all(sessionId) as Array<{
    id: number;
    session_id: string;
    speaker: "user" | "assistant";
    content: string;
    sequence_index: number;
    created_at: string;
  }>;

  const analysisRow = db
    .prepare("SELECT * FROM session_analyses WHERE session_id = ?")
    .get(sessionId) as
    | {
        fluency_score: number | null;
        vocabulary_score: number | null;
        grammar_score: number | null;
        pronunciation_score: number | null;
        pronunciation_note: string;
        confidence_score: number | null;
        disclaimer: string;
        strengths_json: string;
        improvements_json: string;
        vocabulary_used_json: string;
        new_expressions_json: string;
        grammar_mistakes_json: string;
        suggested_expressions_json: string;
        correction_examples_json: string;
        next_session_goal: string;
      }
    | undefined;

  const transcripts: TranscriptEntry[] = transcriptRows.map((row) => ({
    id: row.id,
    sessionId: row.session_id,
    speaker: row.speaker,
    content: row.content,
    sequenceIndex: row.sequence_index,
    createdAt: row.created_at,
  }));

  const analysis: SessionAnalysisData | null = analysisRow
    ? {
        fluencyScore: analysisRow.fluency_score,
        vocabularyScore: analysisRow.vocabulary_score,
        grammarScore: analysisRow.grammar_score,
        pronunciationScore: analysisRow.pronunciation_score,
        pronunciationNote: analysisRow.pronunciation_note,
        confidenceScore: analysisRow.confidence_score,
        disclaimer: analysisRow.disclaimer,
        strengths: safeParseArray<string>(analysisRow.strengths_json),
        improvements: safeParseArray<string>(analysisRow.improvements_json),
        vocabularyUsed: safeParseArray<string>(analysisRow.vocabulary_used_json),
        newExpressions: safeParseArray<string>(analysisRow.new_expressions_json),
        grammarMistakes: safeParseArray<string>(
          analysisRow.grammar_mistakes_json
        ),
        suggestedExpressions: safeParseArray<string>(
          analysisRow.suggested_expressions_json
        ),
        correctionExamples: safeParseArray<CorrectionExample>(
          analysisRow.correction_examples_json
        ),
        nextSessionGoal: analysisRow.next_session_goal,
      }
    : null;

  return {
    id: sessionRow.id,
    startedAt: sessionRow.started_at,
    endedAt: sessionRow.ended_at,
    durationSeconds: sessionRow.duration_seconds,
    topic: sessionRow.topic,
    summary: sessionRow.summary,
    model: sessionRow.model,
    voiceName: sessionRow.voice_name,
    speakingStyle: sessionRow.speaking_style,
    analysisStatus: sessionRow.analysis_status,
    analysisError: sessionRow.analysis_error,
    fluencyScore: analysis?.fluencyScore ?? null,
    vocabularyScore: analysis?.vocabularyScore ?? null,
    grammarScore: analysis?.grammarScore ?? null,
    pronunciationScore: analysis?.pronunciationScore ?? null,
    confidenceScore: analysis?.confidenceScore ?? null,
    transcriptCount: transcripts.length,
    transcripts,
    analysis,
  };
}

export function deleteSession(sessionId: string): boolean {
  const db = getDb();
  const result = db
    .prepare("DELETE FROM sessions WHERE id = ?")
    .run(sessionId);
  return result.changes > 0;
}

export function getProgressOverview(): ProgressOverview {
  const db = getDb();

  const totals = db
    .prepare(
      `SELECT
        COUNT(*) AS total_sessions,
        COALESCE(SUM(duration_seconds), 0) AS total_seconds,
        SUM(CASE WHEN analysis_status = 'completed' THEN 1 ELSE 0 END) AS analyzed_sessions
      FROM sessions`
    )
    .get() as {
    total_sessions: number;
    total_seconds: number;
    analyzed_sessions: number | null;
  };

  // Build last 7 calendar days (including today) using actual saved sessions
  const dayBuckets = new Map<string, { sessions: number; seconds: number; label: string }>();
  const now = new Date();
  for (let offset = 6; offset >= 0; offset -= 1) {
    const day = new Date(now);
    day.setDate(now.getDate() - offset);
    const key = day.toISOString().slice(0, 10);
    const label = day.toLocaleDateString("en-US", { weekday: "short" });
    dayBuckets.set(key, { sessions: 0, seconds: 0, label });
  }

  const recentRows = db
    .prepare(
      "SELECT started_at, duration_seconds FROM sessions ORDER BY started_at DESC"
    )
    .all() as Array<{ started_at: string; duration_seconds: number }>;

  for (const row of recentRows) {
    const dayKey = row.started_at.slice(0, 10);
    const bucket = dayBuckets.get(dayKey);
    if (bucket) {
      bucket.sessions += 1;
      bucket.seconds += row.duration_seconds;
    }
  }

  const weeklyActivity: WeeklyActivityPoint[] = [];
  for (const [date, stats] of dayBuckets.entries()) {
    weeklyActivity.push({
      date,
      label: stats.label,
      sessions: stats.sessions,
      minutes: Math.round((stats.seconds / 60) * 10) / 10,
    });
  }

  const trendRows = db
    .prepare(
      `SELECT
        p.session_id,
        p.recorded_at,
        s.topic,
        p.duration_seconds,
        p.fluency_score,
        p.vocabulary_score,
        p.grammar_score,
        p.pronunciation_score,
        p.confidence_score
      FROM progress_history p
      JOIN sessions s ON s.id = p.session_id
      ORDER BY p.recorded_at ASC
      LIMIT 30`
    )
    .all() as Array<{
    session_id: string;
    recorded_at: string;
    topic: string;
    duration_seconds: number;
    fluency_score: number | null;
    vocabulary_score: number | null;
    grammar_score: number | null;
    pronunciation_score: number | null;
    confidence_score: number | null;
  }>;

  const trend: ProgressTrendPoint[] = trendRows.map((row) => ({
    sessionId: row.session_id,
    recordedAt: row.recorded_at,
    topic: row.topic,
    durationSeconds: row.duration_seconds,
    fluencyScore: row.fluency_score,
    vocabularyScore: row.vocabulary_score,
    grammarScore: row.grammar_score,
    pronunciationScore: row.pronunciation_score,
    confidenceScore: row.confidence_score,
  }));

  return {
    totalSessions: totals.total_sessions,
    totalSpeakingSeconds: totals.total_seconds,
    totalSpeakingMinutes: Math.round((totals.total_seconds / 60) * 10) / 10,
    analyzedSessions: totals.analyzed_sessions ?? 0,
    weeklyActivity,
    trend,
    recentSessions: listSessions(30),
    disclaimer: ASSESSMENT_DISCLAIMER,
  };
}
