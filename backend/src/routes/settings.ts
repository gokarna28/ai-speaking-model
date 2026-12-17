import { Router, type Router as ExpressRouter } from "express";
import {
  isValidSpeakingStyle,
  isValidVoiceName,
  VOICE_OPTIONS,
  type VoiceSettings,
} from "../config/voices.js";
import { getVoiceSettings, saveVoiceSettings } from "../db/database.js";

export const settingsRouter: ExpressRouter = Router();

settingsRouter.get("/api/settings", (_req, res) => {
  const settings = getVoiceSettings();
  res.json({
    settings,
    voices: VOICE_OPTIONS,
    appliesTo: "next_session",
  });
});

settingsRouter.put("/api/settings", (req, res) => {
  const body = req.body as Partial<VoiceSettings> | undefined;
  if (!body || typeof body !== "object") {
    res.status(400).json({ error: "Invalid settings payload." });
    return;
  }

  const current = getVoiceSettings();

  if (body.voiceName !== undefined && !isValidVoiceName(body.voiceName)) {
    res.status(400).json({
      error: `Unsupported voiceName. Allowed values: ${VOICE_OPTIONS.map((v) => v.id).join(", ")}`,
    });
    return;
  }

  if (
    body.speakingStyle !== undefined &&
    !isValidSpeakingStyle(body.speakingStyle)
  ) {
    res.status(400).json({
      error:
        "Unsupported speakingStyle. Allowed values: casual_conversational, friendly_warm, easy_going",
    });
    return;
  }

  const nextSettings: VoiceSettings = {
    voiceName: body.voiceName ?? current.voiceName,
    speakingStyle: body.speakingStyle ?? current.speakingStyle,
    naturalPauses:
      typeof body.naturalPauses === "boolean"
        ? body.naturalPauses
        : current.naturalPauses,
    variedIntonation:
      typeof body.variedIntonation === "boolean"
        ? body.variedIntonation
        : current.variedIntonation,
    neutralInternationalEnglish:
      typeof body.neutralInternationalEnglish === "boolean"
        ? body.neutralInternationalEnglish
        : current.neutralInternationalEnglish,
    avoidRoboticFormal:
      typeof body.avoidRoboticFormal === "boolean"
        ? body.avoidRoboticFormal
        : current.avoidRoboticFormal,
    gentleCorrections:
      typeof body.gentleCorrections === "boolean"
        ? body.gentleCorrections
        : current.gentleCorrections,
  };

  const saved = saveVoiceSettings(nextSettings);
  res.json({
    settings: saved,
    voices: VOICE_OPTIONS,
    appliesTo: "next_session",
  });
});
