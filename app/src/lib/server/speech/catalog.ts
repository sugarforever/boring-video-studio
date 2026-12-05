import type { Capability } from "../providers";

// The app's speech catalog (.scratch/speech-models/spec.md, Solution 3).
// Transcription offers only Speech Models that return word timings: the
// subtitle and Selection work downstream needs them.

export type SpeechCapability = Extract<Capability, "synthesis" | "transcription">;
export type SpeechModel = {
  id: string;
  name: string;
  /** Whether a transcript or subtitle from this model times each word. */
  wordTimings: boolean;
};

const minimax: SpeechModel[] = [
  { id: "speech-2.8-hd", name: "Speech 2.8 HD", wordTimings: false },
  { id: "speech-2.8-turbo", name: "Speech 2.8 Turbo", wordTimings: false },
  { id: "speech-2.6-hd", name: "Speech 2.6 HD", wordTimings: false },
  { id: "speech-2.6-turbo", name: "Speech 2.6 Turbo", wordTimings: false },
  { id: "speech-02-hd", name: "Speech 02 HD", wordTimings: false },
  { id: "speech-02-turbo", name: "Speech 02 Turbo", wordTimings: false },
];

const byService: Record<string, Partial<Record<SpeechCapability, SpeechModel[]>>> = {
  minimax: { synthesis: minimax },
  "minimax-cn": { synthesis: minimax },
  groq: {
    transcription: [
      { id: "whisper-large-v3", name: "Whisper Large v3", wordTimings: true },
      { id: "whisper-large-v3-turbo", name: "Whisper Large v3 Turbo", wordTimings: true },
    ],
  },
};

/** faster-whisper on this computer: needs no Provider and is always offered. */
export const localTranscriptionModels: SpeechModel[] = [
  { id: "small", name: "faster-whisper small", wordTimings: true },
  { id: "medium", name: "faster-whisper medium", wordTimings: true },
  { id: "large-v3", name: "faster-whisper large-v3", wordTimings: true },
];
export const LOCAL_TRANSCRIPTION_NAME = "On this computer (faster-whisper)";

/** The Speech Models a built-in service offers for one Capability. */
export function speechModels(service: string | undefined, capability: SpeechCapability): SpeechModel[] {
  const models = (service && byService[service]?.[capability]) || [];
  return capability === "transcription" ? models.filter((m) => m.wordTimings) : models;
}
