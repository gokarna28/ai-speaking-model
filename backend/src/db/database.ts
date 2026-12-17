import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import initSqlJs, {
  type BindParams,
  type Database as SqlJsDatabase,
} from "sql.js";
import { env } from "../config/env.js";
import {
  DEFAULT_VOICE_SETTINGS,
  isValidSpeakingStyle,
  isValidVoiceName,
  type VoiceSettings,
} from "../config/voices.js";

const require = createRequire(import.meta.url);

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

export interface RecurringMistakeSummary {
  analyzedSessionCount: number;
  activeFocusAreas: string[];
  improvingAreas: string[];
  latestGoal: string | null;
}

export const ASSESSMENT_DISCLAIMER =
  "Scores (0–100) are approximate AI indicators generated from your session transcript, not certified language proficiency scores.";

let dbInstance: SqlJsDatabase | null = null;
let initPromise: Promise<SqlJsDatabase> | null = null;

function requireDb(): SqlJsDatabase {
  if (!dbInstance) {
    throw new Error("SQLite database has not been initialized yet. Call initDatabase() first.");
  }
  return dbInstance;
}

function persistDatabase(): void {
  if (!dbInstance) return;
  const dbDir = path.dirname(env.sqliteDbPath);
  fs.mkdirSync(dbDir, { recursive: true });
  const tempPath = `${env.sqliteDbPath}.tmp`;
  const exported = dbInstance.export();
  fs.writeFileSync(tempPath, Buffer.from(exported));
  fs.renameSync(tempPath, env.sqliteDbPath);
}

function queryAll<T extends Record<string, unknown>>(
  sql: string,
  params?: BindParams
): T[] {
  const db = requireDb();
  const stmt = db.prepare(sql);
  try {
    if (params !== undefined) {
      stmt.bind(params);
    }
    const rows: T[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as T);
    }
    return rows;
  } finally {
    stmt.free();
  }
}

function queryOne<T extends Record<string, unknown>>(
  sql: string,
  params?: BindParams
): T | undefined {
  const rows = queryAll<T>(sql, params);
  return rows[0];
}

function executeWrite(sql: string, params?: BindParams): number {
  const db = requireDb();
  if (params !== undefined) {
    db.run(sql, params);
  } else {
    db.run(sql);
  }
  const modified = db.getRowsModified();
  persistDatabase();
  return modified;
}

function runTransaction(fn: (db: SqlJsDatabase) => void): void {
  const db = requireDb();
  db.run("BEGIN TRANSACTION;");
  try {
    fn(db);
    db.run("COMMIT;");
    persistDatabase();
  } catch (error) {
    try {
      db.run("ROLLBACK;");
    } catch {
      // Ignore rollback errors if transaction already aborted
    }
    throw error;
  }
}

export async function initDatabase(): Promise<SqlJsDatabase> {
  if (dbInstance) {
    return dbInstance;
  }
  if (initPromise) {
    return initPromise;
  }

  initPromise = (async () => {
    const dbDir = path.dirname(env.sqliteDbPath);
    fs.mkdirSync(dbDir, { recursive: true });

    const distDir = path.dirname(require.resolve("sql.js"));
    const SQL = await initSqlJs({
      locateFile: (file: string) => path.join(distDir, file),
    });

    const existingBytes = fs.existsSync(env.sqliteDbPath)
      ? fs.readFileSync(env.sqliteDbPath)
      : null;

    const db = existingBytes
      ? new SQL.Database(existingBytes)
      : new SQL.Database();

    dbInstance = db;

    db.run("PRAGMA foreign_keys = ON;");

    db.run(`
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

    const existingSettings = queryOne<{ value: string }>(
      "SELECT value FROM settings WHERE key = ?",
      ["voice_settings"]
    );

    if (!existingSettings) {
      db.run(
        "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)",
        [
          "voice_settings",
          JSON.stringify(DEFAULT_VOICE_SETTINGS),
          new Date().toISOString(),
        ]
      );
    }

    persistDatabase();
    return db;
  })();

  return initPromise;
}

export function getVoiceSettings(): VoiceSettings {
  const row = queryOne<{ value: string }>(
    "SELECT value FROM settings WHERE key = ?",
    ["voice_settings"]
  );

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
  const now = new Date().toISOString();
  executeWrite(
    `INSERT INTO settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ["voice_settings", JSON.stringify(next), now]
  );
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
  const now = new Date().toISOString();

  runTransaction((db) => {
    db.run(
      `INSERT INTO sessions (
        id, started_at, ended_at, duration_seconds, topic, summary,
        model, voice_name, speaking_style, analysis_status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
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
        now,
      ]
    );

    for (const entry of input.transcripts) {
      db.run(
        `INSERT INTO transcripts (
          session_id, speaker, content, sequence_index, created_at
        ) VALUES (?, ?, ?, ?, ?)`,
        [
          input.id,
          entry.speaker,
          entry.content,
          entry.sequenceIndex,
          entry.createdAt,
        ]
      );
    }
  });

  return input.id;
}

export function markSessionAnalysisStatus(
  sessionId: string,
  status: AnalysisStatus,
  error: string | null = null
): void {
  executeWrite(
    "UPDATE sessions SET analysis_status = ?, analysis_error = ? WHERE id = ?",
    [status, error, sessionId]
  );
}

export function saveSessionAnalysisResult(
  sessionId: string,
  payload: {
    topic: string;
    summary: string;
    analysis: SessionAnalysisData;
  }
): void {
  const now = new Date().toISOString();

  const sessionRow = queryOne<{ started_at: string; duration_seconds: number }>(
    "SELECT started_at, duration_seconds FROM sessions WHERE id = ?",
    [sessionId]
  );

  if (!sessionRow) {
    return;
  }

  runTransaction((db) => {
    db.run(
      `UPDATE sessions
       SET topic = ?, summary = ?, analysis_status = 'completed', analysis_error = NULL
       WHERE id = ?`,
      [payload.topic, payload.summary, sessionId]
    );

    db.run(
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
        created_at = excluded.created_at`,
      [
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
        now,
      ]
    );

    db.run(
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
        confidence_score = excluded.confidence_score`,
      [
        sessionId,
        sessionRow.started_at,
        sessionRow.duration_seconds,
        payload.analysis.fluencyScore,
        payload.analysis.vocabularyScore,
        payload.analysis.grammarScore,
        payload.analysis.pronunciationScore,
        payload.analysis.confidenceScore,
      ]
    );
  });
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
  const rows = queryAll<{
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
  }>(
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
    LIMIT ?`,
    [limit]
  );

  return rows.map((row) => ({
    id: row.id,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    durationSeconds: Number(row.duration_seconds),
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
    transcriptCount: Number(row.transcript_count),
  }));
}

export function getSessionDetail(sessionId: string): SessionDetail | null {
  const sessionRow = queryOne<{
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
  }>(
    `SELECT
      id, started_at, ended_at, duration_seconds, topic, summary,
      model, voice_name, speaking_style, analysis_status, analysis_error
    FROM sessions
    WHERE id = ?`,
    [sessionId]
  );

  if (!sessionRow) {
    return null;
  }

  const transcriptRows = queryAll<{
    id: number;
    session_id: string;
    speaker: "user" | "assistant";
    content: string;
    sequence_index: number;
    created_at: string;
  }>(
    `SELECT id, session_id, speaker, content, sequence_index, created_at
     FROM transcripts
     WHERE session_id = ?
     ORDER BY sequence_index ASC`,
    [sessionId]
  );

  const analysisRow = queryOne<{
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
  }>("SELECT * FROM session_analyses WHERE session_id = ?", [sessionId]);

  const transcripts: TranscriptEntry[] = transcriptRows.map((row) => ({
    id: Number(row.id),
    sessionId: row.session_id,
    speaker: row.speaker,
    content: row.content,
    sequenceIndex: Number(row.sequence_index),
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
    durationSeconds: Number(sessionRow.duration_seconds),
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
  const modified = executeWrite("DELETE FROM sessions WHERE id = ?", [
    sessionId,
  ]);
  return modified > 0;
}

export function getProgressOverview(): ProgressOverview {
  const totals = queryOne<{
    total_sessions: number;
    total_seconds: number;
    analyzed_sessions: number | null;
  }>(
    `SELECT
      COUNT(*) AS total_sessions,
      COALESCE(SUM(duration_seconds), 0) AS total_seconds,
      SUM(CASE WHEN analysis_status = 'completed' THEN 1 ELSE 0 END) AS analyzed_sessions
    FROM sessions`
  );

  const dayBuckets = new Map<
    string,
    { sessions: number; seconds: number; label: string }
  >();
  const now = new Date();
  for (let offset = 6; offset >= 0; offset -= 1) {
    const day = new Date(now);
    day.setDate(now.getDate() - offset);
    const key = day.toISOString().slice(0, 10);
    const label = day.toLocaleDateString("en-US", { weekday: "short" });
    dayBuckets.set(key, { sessions: 0, seconds: 0, label });
  }

  const recentRows = queryAll<{
    started_at: string;
    duration_seconds: number;
  }>("SELECT started_at, duration_seconds FROM sessions ORDER BY started_at DESC");

  for (const row of recentRows) {
    const dayKey = row.started_at.slice(0, 10);
    const bucket = dayBuckets.get(dayKey);
    if (bucket) {
      bucket.sessions += 1;
      bucket.seconds += Number(row.duration_seconds);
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

  const trendRows = queryAll<{
    session_id: string;
    recorded_at: string;
    topic: string;
    duration_seconds: number;
    fluency_score: number | null;
    vocabulary_score: number | null;
    grammar_score: number | null;
    pronunciation_score: number | null;
    confidence_score: number | null;
  }>(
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
  );

  const trend: ProgressTrendPoint[] = trendRows.map((row) => ({
    sessionId: row.session_id,
    recordedAt: row.recorded_at,
    topic: row.topic,
    durationSeconds: Number(row.duration_seconds),
    fluencyScore: row.fluency_score,
    vocabularyScore: row.vocabulary_score,
    grammarScore: row.grammar_score,
    pronunciationScore: row.pronunciation_score,
    confidenceScore: row.confidence_score,
  }));

  const totalSessions = Number(totals?.total_sessions ?? 0);
  const totalSeconds = Number(totals?.total_seconds ?? 0);
  const analyzedSessions = Number(totals?.analyzed_sessions ?? 0);

  return {
    totalSessions,
    totalSpeakingSeconds: totalSeconds,
    totalSpeakingMinutes: Math.round((totalSeconds / 60) * 10) / 10,
    analyzedSessions,
    weeklyActivity,
    trend,
    recentSessions: listSessions(30),
    disclaimer: ASSESSMENT_DISCLAIMER,
  };
}

function normalizeMistakeKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function getRecentRecurringMistakeSummary(
  limitSessions = 6
): RecurringMistakeSummary | null {
  const rows = queryAll<{
    session_id: string;
    grammar_mistakes_json: string;
    next_session_goal: string;
  }>(
    `SELECT a.session_id, a.grammar_mistakes_json, a.next_session_goal
     FROM session_analyses a
     JOIN sessions s ON s.id = a.session_id
     WHERE s.analysis_status = 'completed'
     ORDER BY s.started_at DESC
     LIMIT ?`,
    [limitSessions]
  );

  if (rows.length === 0) {
    return null;
  }

  // Track mistake frequency and most recent session index (0 = latest session)
  const stats = new Map<
    string,
    { label: string; count: number; mostRecentIdx: number }
  >();

  rows.forEach((row, sessionIdx) => {
    const mistakes = safeParseArray<string>(row.grammar_mistakes_json);
    const seenInSession = new Set<string>();

    for (const mistake of mistakes) {
      const cleaned = mistake.trim();
      const key = normalizeMistakeKey(cleaned);
      if (!key || seenInSession.has(key)) continue;
      seenInSession.add(key);

      const existing = stats.get(key);
      if (existing) {
        existing.count += 1;
        existing.mostRecentIdx = Math.min(existing.mostRecentIdx, sessionIdx);
      } else {
        stats.set(key, {
          label: cleaned,
          count: 1,
          mostRecentIdx: sessionIdx,
        });
      }
    }
  });

  const activeFocusAreas: string[] = [];
  const improvingAreas: string[] = [];

  const sorted = Array.from(stats.values()).sort(
    (a, b) => b.count - a.count || a.mostRecentIdx - b.mostRecentIdx
  );

  for (const item of sorted) {
    // Active focus: appeared in the latest session (idx 0) or recurred across 2+ recent sessions
    if (item.mostRecentIdx === 0 || item.count >= 2) {
      if (activeFocusAreas.length < 4) {
        const freqNote =
          item.count > 1 ? `${item.label} (noted in ${item.count} recent sessions)` : item.label;
        activeFocusAreas.push(freqNote);
      }
    } else if (rows.length >= 2 && item.mostRecentIdx >= 1) {
      // Previously noted but absent in the latest session -> lighter emphasis
      if (improvingAreas.length < 3) {
        improvingAreas.push(item.label);
      }
    }
  }

  const latestGoalRaw = rows[0]?.next_session_goal?.trim() ?? "";

  return {
    analyzedSessionCount: rows.length,
    activeFocusAreas,
    improvingAreas,
    latestGoal: latestGoalRaw.length > 0 ? latestGoalRaw : null,
  };
}
