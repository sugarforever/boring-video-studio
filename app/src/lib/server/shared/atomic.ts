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

/**
 * Write several files as one result: each is written beside its path, then
 * all are moved in, so a failure leaves none of them half-written. Callers
 * check first that the paths are free.
 */
export async function writeFilesTogether(files: [path: string, data: string | Uint8Array][]) {
  const suffix = `.${randomBytes(6).toString("hex")}.partial`;
  try {
    for (const [path, data] of files) await writeFile(path + suffix, data, { flag: "wx" });
    for (const [path] of files) await rename(path + suffix, path);
  } catch (error) {
    await Promise.all(files.map(([path]) => rm(path + suffix, { force: true })));
    throw error;
  }
}
