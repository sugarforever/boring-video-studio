/**
 * One instance per process. SvelteKit routes and the custom Node entrypoint
 * are separate bundles, so module state is not shared; the process global is.
 */
export function processSingleton<T>(key: string, create: () => T): T {
  const state = globalThis as unknown as Record<string, T | undefined>;
  return (state[key] ??= create());
}
