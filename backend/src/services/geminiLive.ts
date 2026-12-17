import {
  ActivityHandling,
  Modality,
  type LiveConnectConfig,
  type LiveServerMessage,
  type Session,
} from "@google/genai";
import { env, redactSecrets } from "../config/env.js";
import {
  buildSystemInstruction,
  DEFAULT_VOICE_SETTINGS,
} from "../config/voices.js";
import { gemini } from "./gemini.js";

export interface LiveAudioChunk {
  data: string;
  mimeType: string;
}

export interface LiveSessionHandlers {
  onOpen?: () => void;
  onSetupComplete?: (sessionId?: string) => void;
  onAudio?: (chunk: LiveAudioChunk) => void;
  onText?: (text: string) => void;
  onInputTranscript?: (text: string, finished?: boolean) => void;
  onOutputTranscript?: (text: string, finished?: boolean) => void;
  onInterrupted?: () => void;
  onTurnComplete?: () => void;
  onGenerationComplete?: () => void;
  onGoAway?: (timeLeft?: string) => void;
  onError?: (message: string) => void;
  onClose?: (code?: number, reason?: string) => void;
}

export interface GeminiLiveSession {
  readonly model: string;
  readonly voiceName: string;
  sendAudioChunk: (base64Pcm: string, mimeType?: string) => void;
  sendAudioStreamEnd: () => void;
  sendText: (text: string) => void;
  close: () => void;
}

function buildLiveConfig(
  voiceName: string,
  systemInstruction: string
): LiveConnectConfig {
  return {
    responseModalities: [Modality.AUDIO],
    speechConfig: {
      voiceConfig: {
        prebuiltVoiceConfig: {
          voiceName,
        },
      },
    },
    realtimeInputConfig: {
      automaticActivityDetection: {
        disabled: false,
      },
      activityHandling: ActivityHandling.START_OF_ACTIVITY_INTERRUPTS,
    },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    systemInstruction,
  };
}

function handleServerMessage(
  message: LiveServerMessage,
  handlers: LiveSessionHandlers
): void {
  if (message.setupComplete) {
    handlers.onSetupComplete?.(message.setupComplete.sessionId);
  }

  if (message.goAway) {
    handlers.onGoAway?.(message.goAway.timeLeft);
  }

  const serverContent = message.serverContent;
  if (!serverContent) {
    return;
  }

  if (serverContent.interrupted) {
    handlers.onInterrupted?.();
  }

  if (serverContent.inputTranscription?.text) {
    handlers.onInputTranscript?.(
      serverContent.inputTranscription.text,
      serverContent.inputTranscription.finished
    );
  }

  if (serverContent.outputTranscription?.text) {
    handlers.onOutputTranscript?.(
      serverContent.outputTranscription.text,
      serverContent.outputTranscription.finished
    );
  }

  const parts = serverContent.modelTurn?.parts ?? [];
  for (const part of parts) {
    if (part.inlineData?.data) {
      handlers.onAudio?.({
        data: part.inlineData.data,
        mimeType: part.inlineData.mimeType ?? "audio/pcm;rate=24000",
      });
    } else if (part.text) {
      handlers.onText?.(part.text);
    }
  }

  if (serverContent.generationComplete) {
    handlers.onGenerationComplete?.();
  }

  if (serverContent.turnComplete) {
    handlers.onTurnComplete?.();
  }
}

export async function createGeminiLiveSession(
  handlers: LiveSessionHandlers,
  options?: {
    model?: string;
    voiceName?: string;
    systemInstruction?: string;
  }
): Promise<GeminiLiveSession> {
  const model = options?.model ?? env.geminiLiveModel;
  const voiceName = options?.voiceName ?? env.geminiVoiceName;
  const systemInstruction =
    options?.systemInstruction ?? buildSystemInstruction(DEFAULT_VOICE_SETTINGS);
  let closed = false;
  let session: Session | null = null;

  session = await gemini.live.connect({
    model,
    config: buildLiveConfig(voiceName, systemInstruction),
    callbacks: {
      onopen: () => {
        handlers.onOpen?.();
      },
      onmessage: (message) => {
        if (!closed) {
          handleServerMessage(message, handlers);
        }
      },
      onerror: (event) => {
        const rawMessage =
          event.error instanceof Error
            ? event.error.message
            : event.message || "Gemini Live WebSocket error";
        handlers.onError?.(redactSecrets(rawMessage));
      },
      onclose: (event) => {
        closed = true;
        handlers.onClose?.(event.code, event.reason);
      },
    },
  });

  return {
    model,
    voiceName,
    sendAudioChunk: (base64Pcm: string, mimeType = "audio/pcm;rate=16000") => {
      if (closed || !session) return;
      session.sendRealtimeInput({
        audio: {
          data: base64Pcm,
          mimeType,
        },
      });
    },
    sendAudioStreamEnd: () => {
      if (closed || !session) return;
      session.sendRealtimeInput({ audioStreamEnd: true });
    },
    sendText: (text: string) => {
      if (closed || !session) return;
      session.sendClientContent({
        turns: text,
        turnComplete: true,
      });
    },
    close: () => {
      if (closed) return;
      closed = true;
      session?.close();
    },
  };
}
