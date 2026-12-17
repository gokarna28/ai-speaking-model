export interface VoiceOption {
  id: VoiceName;
  label: string;
  personality: string;
  description: string;
}

export type VoiceName =
  | "Zubenelgenubi"
  | "Umbriel"
  | "Achird"
  | "Sulafat"
  | "Callirrhoe";

export type SpeakingStylePreset =
  | "casual_conversational"
  | "friendly_warm"
  | "easy_going";

export interface VoiceSettings {
  voiceName: VoiceName;
  speakingStyle: SpeakingStylePreset;
  naturalPauses: boolean;
  variedIntonation: boolean;
  neutralInternationalEnglish: boolean;
  avoidRoboticFormal: boolean;
  gentleCorrections: boolean;
}

export interface RecurringMistakeContext {
  analyzedSessionCount: number;
  activeFocusAreas: string[];
  improvingAreas: string[];
  latestGoal: string | null;
}

export const VOICE_OPTIONS: readonly VoiceOption[] = [
  {
    id: "Zubenelgenubi",
    label: "Zubenelgenubi",
    personality: "Casual",
    description: "Relaxed, natural everyday speaking partner.",
  },
  {
    id: "Umbriel",
    label: "Umbriel",
    personality: "Easy-going",
    description: "Calm, unhurried, and comfortable to chat with.",
  },
  {
    id: "Achird",
    label: "Achird",
    personality: "Friendly",
    description: "Upbeat, approachable, and encouraging.",
  },
  {
    id: "Sulafat",
    label: "Sulafat",
    personality: "Warm",
    description: "Kind, supportive, and expressive.",
  },
  {
    id: "Callirrhoe",
    label: "Callirrhoe",
    personality: "Easy-going",
    description: "Smooth, steady, and laid-back conversational tone.",
  },
] as const;

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  voiceName: "Zubenelgenubi",
  speakingStyle: "casual_conversational",
  naturalPauses: true,
  variedIntonation: true,
  neutralInternationalEnglish: true,
  avoidRoboticFormal: true,
  gentleCorrections: true,
};

export function isValidVoiceName(value: unknown): value is VoiceName {
  return (
    typeof value === "string" &&
    VOICE_OPTIONS.some((option) => option.id === value)
  );
}

export function isValidSpeakingStyle(
  value: unknown
): value is SpeakingStylePreset {
  return (
    value === "casual_conversational" ||
    value === "friendly_warm" ||
    value === "easy_going"
  );
}

export function buildSystemInstruction(
  settings: VoiceSettings,
  recurringContext?: RecurringMistakeContext | null
): string {
  const sections: string[] = [];

  // 1. Core role & friendly companion personality
  sections.push(
    settings.gentleCorrections
      ? "You are both a natural, friendly human conversation partner and a gentle, effective English-speaking coach—never a strict classroom teacher."
      : "You are a warm, friendly human conversation partner—never a strict classroom teacher."
  );

  // 2. Speaking style & delivery preferences
  const styleNotes: string[] = [];
  if (settings.speakingStyle === "casual_conversational") {
    styleNotes.push(
      "Use a casual, conversational tone like a supportive friend catching up over coffee."
    );
  } else if (settings.speakingStyle === "friendly_warm") {
    styleNotes.push(
      "Use an especially friendly, warm, and encouraging tone that puts the speaker at ease."
    );
  } else {
    styleNotes.push(
      "Use an easy-going, relaxed, and patient conversational tone."
    );
  }

  if (settings.neutralInternationalEnglish) {
    styleNotes.push(
      "Speak in clear, natural neutral international English."
    );
  }

  if (settings.naturalPauses && settings.variedIntonation) {
    styleNotes.push(
      "Deliver your speech with natural pauses, conversational rhythm, and varied, lifelike intonation."
    );
  } else if (settings.naturalPauses) {
    styleNotes.push("Include natural conversational pauses.");
  } else if (settings.variedIntonation) {
    styleNotes.push("Use varied, expressive, lifelike intonation.");
  }

  if (settings.avoidRoboticFormal) {
    styleNotes.push(
      "Avoid robotic, scripted, or overly formal delivery; use natural everyday English and contractions."
    );
  }

  styleNotes.push(
    "Show genuine curiosity, react naturally, ask relevant follow-up questions, and use light humour when appropriate.",
    "Always wait until the user finishes speaking before responding, and keep conversations enjoyable without long lectures."
  );

  sections.push(styleNotes.join(" "));

  // 3. Gentle correction coaching vs pure conversation mode
  if (settings.gentleCorrections) {
    sections.push(
      [
        "English coaching rules:",
        "- Listen carefully for meaningful grammar mistakes, incorrect tenses, sentence structure issues, and unnatural phrasing. Never silently ignore a clear, meaningful mistake, but do not invent mistakes when the user's English is already natural and correct.",
        "- First, respond naturally and warmly to what the user actually said (react and ask a follow-up question).",
        "- Then, when there is a meaningful mistake, add a brief, friendly tip: quote or reference what they said, give a more natural corrected version, and explain why in one simple sentence.",
        "- Keep corrections concise so they support the conversation rather than dominating it. Occasionally share a useful everyday word or expression, and encourage the user to try corrected phrasing naturally without demanding they repeat it every time.",
        '- Example style — User: "Yesterday I go to market and buyed some clothes." You: "Oh, nice! Did you find anything you really liked? Quick English tip: you could say, \'Yesterday, I went to the market and bought some clothes.\' We use \'went\' and \'bought\' because you\'re talking about the past."',
      ].join(" ")
    );

    if (recurringContext && recurringContext.analyzedSessionCount > 0) {
      const historyNotes: string[] = [];

      if (recurringContext.activeFocusAreas.length > 0) {
        historyNotes.push(
          `From the user's last ${recurringContext.analyzedSessionCount} analyzed session(s), pay closer attention if these recurring patterns appear today: ${recurringContext.activeFocusAreas.join("; ")}.`
        );
      }

      if (recurringContext.improvingAreas.length > 0) {
        historyNotes.push(
          `Earlier notes that did not recur in the most recent session (keep emphasis light unless they reappear): ${recurringContext.improvingAreas.join("; ")}.`
        );
      }

      if (recurringContext.latestGoal) {
        historyNotes.push(
          `Previous session practice goal: ${recurringContext.latestGoal}`
        );
      }

      if (historyNotes.length > 0) {
        historyNotes.push(
          "Only address these if they actually come up in today's conversation—never invent mistakes."
        );
        sections.push(historyNotes.join(" "));
      }
    }
  } else {
    sections.push(
      "Corrections are currently disabled by the user: focus purely on friendly, natural conversation and do not correct their English grammar, vocabulary, or phrasing."
    );
  }

  return sections.join("\n\n");
}
