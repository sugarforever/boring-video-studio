import { afterEach, expect, test, vi } from "vitest";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openSecret, sealSecret } from "../src/lib/server/shared/secrets";

// Credentials are sealed at rest with one data key kept beside the database
// (docs/adr/0005-credentials-sealed-by-a-data-key-file.md).

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const fn of cleanup.reverse()) await fn();
  cleanup.length = 0;
  vi.unstubAllEnvs();
});
async function directory() {
  const dir = await mkdtemp(join(tmpdir(), "secrets-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  vi.stubEnv("DATA_DIR", dir);
  return dir;
}

test("a sealed value opens for its own purpose and never shows the plaintext", async () => {
  await directory();
  const sealed = sealSecret("sk-live-123", "credential:one");
  expect(sealed).not.toContain("sk-live-123");
  expect(sealed.startsWith("v1.")).toBe(true);
  expect(openSecret(sealed, "credential:one")).toBe("sk-live-123");
  // A fresh nonce each time, so equal values do not look equal at rest.
  expect(sealSecret("sk-live-123", "credential:one")).not.toBe(sealed);
});

test("a value sealed for one purpose does not open for another", async () => {
  await directory();
  const sealed = sealSecret("token", "credential:one");
  expect(openSecret(sealed, "credential:two")).toBeUndefined();
});

test("plaintext, tampered or foreign values open to nothing", async () => {
  await directory();
  const sealed = sealSecret("token", "slot");
  // Change one character of the sealed body (to a different one, whatever it was).
  const at = sealed.length - 2;
  const tampered = sealed.slice(0, at) + (sealed[at] === "A" ? "B" : "A") + sealed.slice(at + 1);
  expect(tampered).not.toBe(sealed);
  expect(openSecret("token", "slot")).toBeUndefined();
  expect(openSecret(tampered, "slot")).toBeUndefined();
  expect(openSecret(undefined, "slot")).toBeUndefined();
  expect(openSecret(42, "slot")).toBeUndefined();
});

test("the data key is created once, private to the user, and reused", async () => {
  const dir = await directory();
  const sealed = sealSecret("token", "slot");
  const file = join(dir, "secret-key");
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  const key = await readFile(file, "utf8");
  sealSecret("another", "slot");
  expect(await readFile(file, "utf8")).toBe(key);
  expect(openSecret(sealed, "slot")).toBe("token");
});

test("a key file another process wrote first is the one used", async () => {
  const dir = await directory();
  const existing = `${Buffer.alloc(32, 7).toString("base64")}\n`;
  await writeFile(join(dir, "secret-key"), existing, { mode: 0o600 });
  const sealed = sealSecret("token", "slot");
  expect(await readFile(join(dir, "secret-key"), "utf8")).toBe(existing);
  expect(openSecret(sealed, "slot")).toBe("token");
});

test("BORING_VIDEO_SECRET_KEY replaces the key file, and a different key opens nothing", async () => {
  const dir = await directory();
  vi.stubEnv("BORING_VIDEO_SECRET_KEY", "from-the-environment");
  const sealed = sealSecret("token", "slot");
  await expect(stat(join(dir, "secret-key"))).rejects.toThrow();
  expect(openSecret(sealed, "slot")).toBe("token");
  vi.stubEnv("BORING_VIDEO_SECRET_KEY", "another-key");
  expect(openSecret(sealed, "slot")).toBeUndefined();
});
