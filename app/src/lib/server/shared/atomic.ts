import { randomBytes } from "node:crypto";
import { rename, rm, writeFile } from "node:fs/promises";

/**
 * Replace a file's content all at once: readers see the old or the new
 * content, never part of it. Each write uses its own temporary file, so
 * concurrent writes to one file cannot interleave.
 */
export async function writeAtomic(file: string, data: string | Uint8Array, options: { mode?: number } = {}) {
  const temporary = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(temporary, data, options.mode === undefined ? undefined : { mode: options.mode });
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}
