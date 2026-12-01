// The Node↔Swift audio-capture contract. Kept in its own module so the
// RecordingSession service and the transport implementations (real Swift helper,
// in-process fake) share one definition without importing each other.

// WAV, mono, 48 kHz, 16-bit PCM — the one system-native capture format for the
// narration MVP (spec: Audio format).
export interface AudioFormat {
  sampleRate: number;
  channels: number;
  bitDepth: number;
}

export const NARRATION_AUDIO_FORMAT: AudioFormat = {
  sampleRate: 48000,
  channels: 1,
  bitDepth: 16,
};

// What the capability probe reports about the Swift capture helper. `canCapture`
// is the single flag the UI gates the record control on; the parts explain why.
export interface Capabilities {
  available: boolean;
  microphone: "granted" | "denied" | "undetermined" | "restricted" | "unknown";
  canCapture: boolean;
  format: AudioFormat;
  helperVersion?: string;
}

// The Node↔Swift capture boundary, modelled on the JSON Lines protocol: the
// real transport spawns the compiled helper and exchanges messages; tests pass
// a fake at this same edge so business logic runs for real while capture does
// not. `stop` resolves with the finalized artifact the helper registered.
export interface CaptureTransport {
  capabilities(): Promise<Capabilities>;
  // Explicitly ask the OS for microphone access on the user's behalf. Only ever
  // reached from a deliberate user action — never from a capability probe and
  // never from an automated test. Resolves with the refreshed capabilities once
  // the user has answered. It never starts a recording.
  requestPermission(): Promise<Capabilities>;
  start(params: {
    takeId: string;
    cardId: string;
    path: string;
    format: AudioFormat;
  }): Promise<void>;
  stop(params: { takeId: string }): Promise<{ path: string; durationMs?: number }>;
  status(): Promise<{ state: "idle" | "recording"; takeId?: string }>;
  // Assemble the Selections (ordered WAV paths) into one Assembled Audio file as
  // a media job owned by the same capture helper (ADR-0001). The job is keyed by
  // `jobId`: submitting the same `jobId` again returns the already-registered
  // output without redoing the work or overwriting it, and the output is written
  // to a temp path and atomically registered on success so a reader never sees a
  // partial file. Optional so a capture-only transport (and existing test fakes)
  // need not implement it; a real transport always does.
  assemble?(params: {
    jobId: string;
    inputs: string[];
    output: string;
    format: AudioFormat;
  }): Promise<AssembledArtifact>;
  close(): Promise<void> | void;
}

// The Assembled Audio a media job registered: the path it was atomically written
// to and its total duration.
export interface AssembledArtifact {
  jobId: string;
  path: string;
  durationMs?: number;
}

// A capture-side failure the transport surfaces: `blocked` when the microphone
// is denied/unavailable, `unavailable` when the helper itself cannot be reached,
// `failed` for a capture that started but could not be finalized.
export class CaptureError extends Error {
  constructor(
    public code: "blocked" | "unavailable" | "failed",
    message: string,
  ) {
    super(message);
    this.name = "CaptureError";
  }
}
