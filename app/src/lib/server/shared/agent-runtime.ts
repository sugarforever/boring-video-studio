import { ApiError } from "../errors";

/** What a feature needs from the agent: start a conversation, send it a message. */
export type AgentRuntime = {
  createConversation(workingFolder?: string): Promise<{ id: string }>;
  submit(conversationId: string, requestId: string, content: string): Promise<unknown>;
};

/**
 * The real Pi runtime, using the default provider and model from Settings.
 * `noModelCode` is the feature's error code when none is chosen.
 */
export function agentRuntime(noModelCode: string): AgentRuntime {
  return {
    async createConversation(workingFolder) {
      const [{ startup }, { loadProviders }] = await Promise.all([import("../startup"), import("../settings")]);
      const settings = loadProviders();
      const provider = settings.providers.find((p) => p.id === settings.defaultProviderId);
      if (!provider?.modelId) throw new ApiError(409, noModelCode, "Choose a default provider and model in Settings → Providers");
      return (await startup()).createConversation({
        providerId: provider.id,
        modelId: provider.modelId,
        knowledgeBaseIds: [],
        mcpServerIds: [],
        ...(workingFolder ? { workingFolder } : {}),
      });
    },
    async submit(conversationId, requestId, content) {
      const { startup } = await import("../startup");
      return (await (await startup()).getSession(conversationId)).submit(requestId, content);
    },
  };
}
