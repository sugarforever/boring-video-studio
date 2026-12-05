import { applicationSkills } from "./skills/bundled";
import { knowledge } from "./knowledge";
import { loadMcpServers } from "./mcp/config";
import { loadChatConfig, loadProviders, resolveChatEndpoint } from "./settings";
import { resolve } from "node:path";
import { createSessionManager } from "./runtime/manager";
import { processSingleton } from "./shared/singleton";
async function start() {
  const skills = applicationSkills();
  const sources = knowledge();
  const manager = createSessionManager({
    directory: resolve(process.env.DATA_DIR || "data", "sessions"),
    endpoint: loadChatConfig(),
    resolveEndpoint: resolveChatEndpoint,
    defaultProviderId: () => loadProviders().defaultProviderId,
    loadMcpConfigs: loadMcpServers,
    loadSkillContext: (config) => skills.context(config.excludedSkillIds),
    createTools: (config) =>
      config.knowledgeBaseIds.length
        ? [sources.createKnowledgeTool(config.knowledgeBaseIds)]
        : [],
  });
  await manager.resume();
  return {
    ...manager,
    async close() {
      await manager.close();
      await sources.close();
    },
  };
}
export function startup() {
  return processSingleton("__chatOllamaRuntime", start);
}
