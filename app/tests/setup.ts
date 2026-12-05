import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import { findEnvKeys } from "@earendil-works/pi-ai/compat";

// A Provider without a saved Credential reads its vendor's environment
// variable (ADR-0005). Tests must not pick up the developer's own keys, so the
// variables pi-ai knows are cleared before any test runs; a test that needs
// one stubs it.
for (const provider of builtinProviders())
  for (const name of findEnvKeys(provider.id) ?? [])
    delete process.env[name];
