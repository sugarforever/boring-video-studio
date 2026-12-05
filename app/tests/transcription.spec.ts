import { afterEach, expect, test } from "vitest";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, readdir, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { groqFixture } from "./fixtures/groq-server";
import { groqTranscription, localTranscription, type Runner } from "../src/lib/server/speech/transcription";

// The Transcription interface: Groq against a fixture server, local
// faster-whisper behind a fake runner
// (.scratch/speech-models/issues/08-transcription.md).

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const fn of cleanup.reverse()) await fn();
  cleanup.length = 0;
});
async function directory() {
  const dir = await mkdtemp(join(tmpdir(), "transcription-"));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
async function groq() {
  const server = await groqFixture();
  cleanup.push(() => server.close());
  return server;
}
const KEY = "groq-secret-key";
const SCRIPTS = resolve("../skills/boring-video/record-narration/scripts");

test("Groq transcribes with word and segment timings into record-narration's transcript", async () => {
  const server = await groq();
  const dir = await directory();
  const audio = join(dir, "take.wav");
  await writeFile(audio, "RIFF-fixture-audio");
  const result = await groqTranscription({ baseUrl: server.baseUrl, apiKey: KEY, modelId: "whisper-large-v3-turbo" }).transcribe({
    audio,
    output: join(dir, "transcript"),
    language: "auto",
  });
  expect(server.requests).toEqual([
    {
      path: "/openai/v1/audio/transcriptions",
      authorization: `Bearer ${KEY}`,
      fields: {
        model: ["whisper-large-v3-turbo"],
        response_format: ["verbose_json"],
        "timestamp_granularities[]": ["word", "segment"],
      },
      fileName: "take.wav",
      fileSize: 18,
    },
  ]);
  expect(result).toEqual({
    transcript: join(dir, "transcript", "transcript.raw.json"),
    subtitles: join(dir, "transcript", "subtitles.raw.srt"),
    language: "en",
    words: 4,
    segments: 2,
  });
  expect(JSON.parse(await readFile(result.transcript, "utf8"))).toEqual({
    audio,
    language: "en",
    model: "whisper-large-v3-turbo",
    words: [
      { start: 0, end: 0.5, word: "Hello" },
      { start: 0.5, end: 1.2, word: " world." },
      { start: 1.2, end: 1.7, word: " Good" },
      { start: 1.7, end: 2.4, word: " morning." },
    ],
    segments: [
      { id: 1, start: 0, end: 1.2, text: "Hello world." },
      { id: 2, start: 1.2, end: 2.4, text: "Good morning." },
    ],
    segmentation: "asr-original",
  });
  expect(await readFile(result.subtitles, "utf8")).toBe(
    "1\n00:00:00,000 --> 00:00:01,200\nHello world.\n\n2\n00:00:01,200 --> 00:00:02,400\nGood morning.\n",
  );

  // A chosen language is sent and recorded as chosen.
  const again = await groqTranscription({ baseUrl: server.baseUrl, apiKey: KEY, modelId: "whisper-large-v3" }).transcribe({
    audio,
    output: join(dir, "chosen"),
    language: "zh",
  });
  expect(server.requests[1].fields.language).toEqual(["zh"]);
  expect(again.language).toBe("zh");
});

test("record-narration's own scripts read the Groq transcript unchanged", async () => {
  const server = await groq();
  const dir = await directory();
  const audio = join(dir, "take.mp3");
  await writeFile(audio, "fixture");
  const output = join(dir, "transcript");
  await groqTranscription({ baseUrl: server.baseUrl, apiKey: KEY, modelId: "whisper-large-v3" }).transcribe({ audio, output, language: "en" });
  // jieba (the skill's tokenizer) is stood in for by a word splitter, as the skill's tests stub
  // faster-whisper; NumPy too when missing, since the layout never calls it.
  const program = `
import json, re, sys, types
sys.path.insert(0, sys.argv[1])
jieba = types.ModuleType("jieba")
jieba.setLogLevel = lambda *a: None
jieba.tokenize = lambda text, HMM=False: [(m.group(), m.start(), m.end()) for m in re.finditer(r"\\w+|\\s+|[^\\w\\s]", text)]
sys.modules["jieba"] = jieba
try:
    import numpy
except ImportError:
    sys.modules["numpy"] = types.ModuleType("numpy")  # only acoustic analysis uses it, not the layout
import process_audio
from pathlib import Path
out = Path(sys.argv[2])
data = json.loads((out / "transcript.raw.json").read_text(encoding="utf-8"))
assert process_audio.srt(data) == (out / "subtitles.raw.srt").read_text(encoding="utf-8")
process_audio.export_initial(data, out)
print(json.loads((out / "initial-layout-status.json").read_text(encoding="utf-8"))["status"])
`;
  const status = await new Promise<string>((done, fail) =>
    execFile("python3", ["-c", program, SCRIPTS, output], (error, stdout, stderr) =>
      error ? fail(new Error(stderr || error.message)) : done(stdout.trim().split("\n").at(-1)!),
    ),
  );
  expect(status).toBe("exported");
  expect((await readdir(output)).sort()).toEqual([
    "initial-layout-status.json",
    "subtitles.initial.srt",
    "subtitles.raw.srt",
    "transcript.initial.json",
    "transcript.raw.json",
  ]);
});

test("Groq audio over the upload limit fails naming the limit, before any request", async () => {
  const server = await groq();
  const dir = await directory();
  const audio = join(dir, "long.wav");
  await writeFile(audio, "");
  await truncate(audio, 26 * 1024 * 1024);
  const adapter = groqTranscription({ baseUrl: server.baseUrl, apiKey: KEY, modelId: "whisper-large-v3" });
  await expect(adapter.transcribe({ audio, output: join(dir, "out"), language: "auto" })).rejects.toThrow(/25 MB/);
  await writeFile(join(dir, "notes.txt"), "x");
  await expect(adapter.transcribe({ audio: join(dir, "notes.txt"), output: join(dir, "out"), language: "auto" })).rejects.toThrow(
    /\.txt/,
  );
  expect(server.requests).toEqual([]);
});

test("Groq errors carry its status and message, never the Credential", async () => {
  const server = await groq();
  const dir = await directory();
  await writeFile(join(dir, "take.wav"), "x");
  server.failNext(401, `Invalid API Key ${KEY}`);
  const error = await groqTranscription({ baseUrl: server.baseUrl, apiKey: KEY, modelId: "whisper-large-v3" })
    .transcribe({ audio: join(dir, "take.wav"), output: join(dir, "out"), language: "auto" })
    .catch((e) => e);
  expect(error.message).toContain("401");
  expect(error.message).toContain("Invalid API Key");
  expect(error.message).not.toContain(KEY);
  expect(await readdir(join(dir, "out"))).toEqual([]);
});

test("local faster-whisper runs record-narration's script with the chosen model and language", async () => {
  const dir = await directory();
  const calls: string[][] = [];
  const run: Runner = async (command, args) => {
    calls.push([command, ...args]);
    const output = args[args.indexOf("--output") + 1];
    await writeFile(
      join(output, "transcript.raw.json"),
      JSON.stringify({ audio: args[args.indexOf("--audio") + 1], language: "zh", model: "medium", words: [{ start: 0, end: 1, word: "你好", probability: 0.9 }], segments: [{ id: 1, start: 0, end: 1, text: "你好" }], segmentation: "asr-original" }),
    );
    await writeFile(join(output, "subtitles.raw.srt"), "1\n00:00:00,000 --> 00:00:01,000\n你好\n");
    return { code: 0, stdout: "", stderr: "" };
  };
  const result = await localTranscription({ modelId: "medium", run, python: "python-x", script: "/skills/process_audio.py" }).transcribe({
    audio: join(dir, "take.wav"),
    output: join(dir, "out"),
    language: "zh",
  });
  expect(calls).toEqual([
    ["python-x", "/skills/process_audio.py", "transcribe", "--audio", join(dir, "take.wav"), "--output", join(dir, "out"), "--model", "medium", "--language", "zh"],
  ]);
  expect(result).toMatchObject({ language: "zh", words: 1, segments: 1, transcript: join(dir, "out", "transcript.raw.json") });

  // The script's own message comes back as is, such as a missing dependency.
  const missing: Runner = async () => ({
    code: 1,
    stdout: "",
    stderr: 'Error: 缺少本地转写依赖。使用 Python 3.11/3.12 虚拟环境安装：pip install "faster-whisper>=1.1,<2"\n',
  });
  await expect(
    localTranscription({ modelId: "small", run: missing }).transcribe({ audio: join(dir, "take.wav"), output: join(dir, "out2"), language: "auto" }),
  ).rejects.toThrow('缺少本地转写依赖。使用 Python 3.11/3.12 虚拟环境安装：pip install "faster-whisper>=1.1,<2"');
});

test("an earlier transcript is never replaced", async () => {
  const dir = await directory();
  const output = join(dir, "out");
  await mkdir(output);
  await writeFile(join(output, "transcript.raw.json"), "{}");
  const run: Runner = async () => ({ code: 0, stdout: "", stderr: "" });
  await expect(localTranscription({ modelId: "small", run }).transcribe({ audio: join(dir, "a.wav"), output, language: "auto" })).rejects.toThrow(
    /already exists/,
  );
});
