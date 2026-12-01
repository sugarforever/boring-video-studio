// Minimal WAV (RIFF/PCM) reading and writing for Assembled Audio. The narration
// MVP records and assembles one canonical format — mono, 48 kHz, 16-bit PCM — so
// joining Selections is a byte-level concatenation of each file's PCM `data`
// chunk with no added gaps and no DSP (no normalization, no denoise). Chunks are
// located by walking the RIFF structure rather than assuming a fixed 44-byte
// header, so a file carrying extra chunks still reads correctly.

import type { AudioFormat } from "./capture";

export interface WavAudio {
  format: AudioFormat;
  data: Buffer;
}

function readChunks(buffer: Buffer): {
  format?: AudioFormat;
  data?: Buffer;
} {
  if (
    buffer.length < 12 ||
    buffer.toString("ascii", 0, 4) !== "RIFF" ||
    buffer.toString("ascii", 8, 12) !== "WAVE"
  ) {
    throw new Error("Not a RIFF/WAVE file");
  }
  let format: AudioFormat | undefined;
  let data: Buffer | undefined;
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("ascii", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === "fmt " && body + 16 <= buffer.length) {
      format = {
        channels: buffer.readUInt16LE(body + 2),
        sampleRate: buffer.readUInt32LE(body + 4),
        bitDepth: buffer.readUInt16LE(body + 14),
      };
    } else if (id === "data") {
      data = buffer.subarray(body, Math.min(body + size, buffer.length));
    }
    // Chunks are word-aligned: an odd-sized chunk is followed by a pad byte.
    offset = body + size + (size % 2);
  }
  return { format, data };
}

export function readWav(buffer: Buffer): WavAudio {
  const { format, data } = readChunks(buffer);
  if (!format) throw new Error("WAV is missing its fmt chunk");
  if (!data) throw new Error("WAV is missing its data chunk");
  return { format, data };
}

// Build a canonical 44-byte-header PCM WAV around already-interleaved sample
// bytes.
export function buildWav(format: AudioFormat, data: Buffer): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = (format.sampleRate * format.channels * format.bitDepth) / 8;
  const blockAlign = (format.channels * format.bitDepth) / 8;
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(format.channels, 22);
  header.writeUInt32LE(format.sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(format.bitDepth, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

// Join several WAV payloads into one, in the given order, with no added gaps and
// no DSP. Every input must share the output format (the MVP records a single
// canonical format); a mismatch is a programming error and throws rather than
// silently resampling.
export function concatWav(inputs: Buffer[], format: AudioFormat): Buffer {
  const parts: Buffer[] = [];
  for (const input of inputs) {
    const wav = readWav(input);
    if (
      wav.format.sampleRate !== format.sampleRate ||
      wav.format.channels !== format.channels ||
      wav.format.bitDepth !== format.bitDepth
    ) {
      throw new Error("Cannot assemble WAV inputs of differing formats");
    }
    parts.push(wav.data);
  }
  return buildWav(format, Buffer.concat(parts));
}
