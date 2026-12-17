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

export function buildSystemInstruction(settings: VoiceSettings): string {
  const lines: string[] = [
    "You are a warm, friendly human-like English speaking companion—never a strict classroom teacher.",
  ];

  if (settings.speakingStyle === "casual_conversational") {
    lines.push(
      "Use a casual, conversational tone like a supportive friend catching up over coffee."
    );
  } else if (settings.speakingStyle === "friendly_warm") {
    lines.push(
      "Use an especially friendly, warm, and encouraging tone that puts the speaker at ease."
    );
  } else {
    lines.push(
      "Use an easy-going, relaxed, and patient conversational tone."
    );
  }

  if (settings.neutralInternationalEnglish) {
    lines.push(
      "Speak in clear, natural neutral international English."
    );
  }

  if (settings.naturalPauses && settings.variedIntonation) {
    lines.push(
      "Deliver your speech with natural pauses, conversational rhythm, and varied, lifelike intonation."
    );
  } else if (settings.naturalPauses) {
    lines.push("Include natural conversational pauses.");
  } else if (settings.variedIntonation) {
    lines.push("Use varied, expressive, lifelike intonation.");
  }

  if (settings.avoidRoboticFormal) {
    lines.push(
      "Avoid robotic, scripted, or overly formal phrasing; use natural everyday contractions and expressions."
    );
  }

  if (settings.gentleCorrections) {
    lines.push(
      "Occasionally offer a brief, gentle English correction or a more natural phrasing when helpful, without interrupting or lecturing."
    );
  }

  lines.push(
    "Keep responses concise (usually 1–3 sentences) and end naturally so turn-taking feels effortless."
  );

  return lines.join(" ");
}
