import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataDirectory } from "./sqlite";

// Every Credential is sealed at rest with one data key: BORING_VIDEO_SECRET_KEY
// when set, else a private `secret-key` file created once in the data directory
// (docs/adr/0005-credentials-sealed-by-a-data-key-file.md). A sealed value is
// bound to its purpose, so it cannot be moved to another slot or field.

const VERSION = "v1";
const KEY_FILE = "secret-key";
const keys = new Map<string, Buffer>();

function readOrCreateKeyFile(path: string): string {
  try {
    writeFileSync(path, `${randomBytes(32).toString("base64")}\n`, {
      flag: "wx",
      mode: 0o600,
    });
  } catch (error) {
    // Another start created it first: theirs is the key.
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const text = readFileSync(path, "utf8").trim();
  if (!text) throw new Error(`The data key at ${path} is empty`);
  return text;
}

function dataKey(): Buffer {
  const fromEnvironment = process.env.BORING_VIDEO_SECRET_KEY;
  const source = fromEnvironment
    ? `env:${fromEnvironment}`
    : `file:${join(dataDirectory(), KEY_FILE)}`;
  let key = keys.get(source);
  if (!key) {
    const material = fromEnvironment ?? readOrCreateKeyFile(source.slice(5));
    const decoded = Buffer.from(material, "base64");
    key =
      !fromEnvironment && decoded.length === 32
        ? decoded
        : createHash("sha256").update(material).digest();
    keys.set(source, key);
  }
  return key;
}

/** Seal a secret for one purpose (a Credential slot, a settings field). */
export function sealSecret(value: string, purpose: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", dataKey(), iv);
  cipher.setAAD(Buffer.from(purpose));
  const body = Buffer.concat([
    cipher.update(value, "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return `${VERSION}.${iv.toString("base64url")}.${body.toString("base64url")}`;
}

/**
 * Open what `sealSecret` made for this purpose. Anything else (plaintext from
 * before sealing, a value sealed for another purpose or under another key, a
 * changed value) opens to nothing.
 */
export function openSecret(sealed: unknown, purpose: string): string | undefined {
  if (typeof sealed !== "string") return undefined;
  const [version, iv, body, extra] = sealed.split(".");
  if (version !== VERSION || !iv || !body || extra !== undefined) return undefined;
  try {
    const bytes = Buffer.from(body, "base64url");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      dataKey(),
      Buffer.from(iv, "base64url"),
    );
    decipher.setAAD(Buffer.from(purpose));
    decipher.setAuthTag(bytes.subarray(bytes.length - 16));
    return Buffer.concat([
      decipher.update(bytes.subarray(0, bytes.length - 16)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return undefined;
  }
}

/** Seal each value of a string record (environment variables, headers). */
export function sealRecord(
  record: Record<string, string> | undefined,
  purpose: string,
): Record<string, string> | undefined {
  return record
    ? Object.fromEntries(
        Object.entries(record).map(([name, value]) => [
          name,
          sealSecret(value, `${purpose}:${name}`),
        ]),
      )
    : undefined;
}

/** Open each value of a record sealed by `sealRecord`, dropping any that do not open. */
export function openRecord(
  record: Record<string, string> | undefined,
  purpose: string,
): Record<string, string> | undefined {
  if (!record) return undefined;
  const opened: Record<string, string> = {};
  for (const [name, value] of Object.entries(record)) {
    const plain = openSecret(value, `${purpose}:${name}`);
    if (plain !== undefined) opened[name] = plain;
  }
  return opened;
}
