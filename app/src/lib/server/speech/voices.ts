// A Voice, the same shape whichever vendor it comes from: common fields, and
// the vendor's own fields in `extra` (.scratch/speech-models/spec.md).

export type VoiceKind = "system" | "cloned" | "generated";
export type Voice = {
  /** The Provider (account) the Voice belongs to. */
  provider: string;
  id: string;
  name: string;
  /** The language the vendor names, when it names one. */
  language: string | null;
  description: string;
  kind: VoiceKind;
  extra: Record<string, unknown>;
};

export type SynthesisRequest = {
  text: string;
  modelId: string;
  voiceId: string;
  /** An existing folder; the results are written into it and nowhere else. */
  destination: string;
  /** The results' file name without extension: letters, digits, `.`, `_`, `-`. */
  name: string;
  /** The vendor's language hint; `auto` by default. */
  language?: string;
  /** 0.5 to 2; 1 by default. */
  speed?: number;
};
export type SynthesisResult = {
  audio: string;
  subtitles: string;
  /** Request and part details kept for recovery, never the Credential. */
  metadata: string;
  durationMs: number;
  parts: number;
};

/** What every Synthesis adapter offers. */
export interface Synthesis {
  listVoices(): Promise<Voice[]>;
  /** The whole text: an adapter splits and joins long text itself. */
  synthesize(request: SynthesisRequest): Promise<SynthesisResult>;
}
