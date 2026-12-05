import { publicSettings } from "../../src/lib/server/settings";

/** A built-in Provider as Settings › Providers saves it, chatting with its service's first model. */
export function builtinProvider(id: string, service: string, extra: Record<string, unknown> = {}) {
  const modelId = (publicSettings() as any).catalog.find((p: any) => p.id === service).models[0].id;
  return { id, name: id, service, authMode: "api_key", modelId, ...extra };
}
