export type RunStatus =
  | "idle"
  | "running"
  | "cancelling"
  | "interrupted"
  | "failed";
export type PublicEntry = {
  id: string;
  kind: "user" | "assistant" | "tool";
  content: string;
  toolName?: string;
  toolArguments?: Record<string, unknown>;
  toolError?: boolean;
  uncertain?: boolean;
  toolStatus?: "pending" | "running" | "done";
  partial?: boolean;
  timestamp?: number;
};
export type QueuedMessage = { id: string; content: string; mode: "followUp" | "steer" };
export type ConversationSnapshot = {
  queue?: QueuedMessage[];
  id: string;
  revision: string;
  selection?: ProviderSelection;
  mcpUncertainty?: string;
  status: RunStatus;
  entries: PublicEntry[];
};
export type ProviderSelection = { providerId: string; modelId: string };
export type PublicProvider = {
  id: string;
  modelId: string;
  models?: string[];
  name: string;
  baseUrl: string;
  hasApiKey: boolean;
  // Where the Credential comes from; an environment Credential names its
  // variable, never its value (ADR-0005).
  credentialSource: 'saved' | 'environment' | 'none';
  credentialVariable?: string;
  capabilities: ('chat' | 'synthesis' | 'transcription')[];
  service?: string;
  authMode?: 'api_key' | 'oauth' | 'ambient' | 'none';
  protocol?: string;
};
export type ConversationConfig = {
  // Optional only for pre-provider catalogue records and older creation clients.
  providerId?: string;
  modelId: string;
  knowledgeBaseIds: string[];
  mcpServerIds: string[];
  // Missing on older conversations means all global skills are available.
  excludedSkillIds?: string[];
  // Absolute folder the agent works in. Set only by the server (a Production
  // passes its own folder); missing means the conversation's own workspace.
  workingFolder?: string;
};
export type StateEvent = { type: "snapshot"; snapshot: ConversationSnapshot };
export type SearchHit = {
  sourceId: string;
  documentId: string;
  title: string;
  text: string;
  page?: number;
  score: number;
};

/** A Speech Model the app's speech catalog offers (Settings › Speech). */
export type PublicSpeechModel = { id: string; name: string; wordTimings: boolean };
/** One Provider's Speech Models for a Capability; `providerId: null` is this computer. */
export type PublicSpeechChoice = {
  providerId: string | null;
  providerName: string;
  connected: boolean;
  models: PublicSpeechModel[];
};
/** The default Speech Models (a Preference); `available` is false once their Provider is gone. */
export type PublicSpeechSettings = {
  synthesis: { providerId: string; modelId: string; voiceId: string; available: boolean } | null;
  transcription: { providerId: string | null; modelId: string; language: string; available: boolean };
  choices: { synthesis: PublicSpeechChoice[]; transcription: PublicSpeechChoice[] };
};
/** A Voice from a Synthesis Provider: common fields, the vendor's own in `extra`. */
export type PublicVoice = {
  provider: string;
  id: string;
  name: string;
  language: string | null;
  description: string;
  kind: "system" | "cloned" | "generated";
  extra: Record<string, unknown>;
};
