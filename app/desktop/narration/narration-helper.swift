// Narration capture helper — the sole audio capture owner for the macOS
// narration MVP (ADR-0001). The Node backend spawns this compiled binary and
// exchanges newline-delimited JSON (JSON Lines) over stdio: stdout carries only
// protocol messages, stderr carries diagnostics. It never writes to the app
// database and never opens the microphone without an explicit capture.start.
//
// Protocol (one JSON object per line):
//   Node → helper : {"id":"<uuid>","method":"capabilities.get"}
//                   {"id":"<uuid>","method":"capture.status"}
//                   {"id":"<uuid>","method":"capture.start","params":{"takeId","cardId","path","format"}}
//                   {"id":"<uuid>","method":"capture.stop"}
//                   {"id":"<uuid>","method":"shutdown"}
//   helper → Node : {"event":"ready","protocolVersion":1}            (handshake)
//                   {"event":"artifact.ready","takeId","path","durationMs"}
//                   {"id":"<uuid>","ok":true,"result":{...}}
//                   {"id":"<uuid>","ok":false,"error":{"code","message"}}
//
// NOTE: real-microphone capture (Capture below) is verified on a device with the
// microphone granted. The automated protocol tests cover only the non-capture
// surface (handshake, capability probe, status, blocked start, errors,
// lifecycle); the recording loop itself stays a pending on-device acceptance.

import Foundation
import AVFoundation

let protocolVersion = 1
let helperVersion = "0.1.0"
let stdout = FileHandle.standardOutput
let stderr = FileHandle.standardError

func emit(_ object: [String: Any]) {
  guard
    let data = try? JSONSerialization.data(
      withJSONObject: object, options: [.sortedKeys])
  else { return }
  stdout.write(data)
  stdout.write(Data([0x0a]))
}

func diagnostic(_ message: String) {
  stderr.write(Data("narration-helper: \(message)\n".utf8))
}

func respond(_ id: String?, _ body: [String: Any]) {
  var object = body
  if let id = id { object["id"] = id }
  emit(object)
}

func microphoneStatus() -> String {
  switch AVCaptureDevice.authorizationStatus(for: .audio) {
  case .authorized: return "granted"
  case .denied: return "denied"
  case .restricted: return "restricted"
  case .notDetermined: return "undetermined"
  @unknown default: return "undetermined"
  }
}

func hasAudioInput() -> Bool {
  return AVCaptureDevice.default(for: .audio) != nil
}

func capabilities() -> [String: Any] {
  let microphone = microphoneStatus()
  return [
    "protocolVersion": protocolVersion,
    "microphone": microphone,
    "available": true,
    "canCapture": microphone == "granted" && hasAudioInput(),
    "format": ["sampleRate": 48000, "channels": 1, "bitDepth": 16],
    "helperVersion": helperVersion,
  ]
}

// Records the microphone to a WAV (mono, 48 kHz, 16-bit PCM), resampling the
// input device's native format with an AVAudioConverter. One instance owns one
// in-progress Take; its source file is written once and never overwritten.
final class Capture {
  let takeId: String
  let path: String
  private let engine = AVAudioEngine()
  private let file: AVAudioFile
  private let converter: AVAudioConverter
  private let target: AVAudioFormat
  private var frames: Int64 = 0

  init(takeId: String, path: String) throws {
    self.takeId = takeId
    self.path = path
    let input = engine.inputNode
    let inputFormat = input.inputFormat(forBus: 0)
    guard
      let target = AVAudioFormat(
        commonFormat: .pcmFormatInt16, sampleRate: 48000, channels: 1,
        interleaved: true),
      let converter = AVAudioConverter(from: inputFormat, to: target)
    else {
      throw NSError(
        domain: "narration-helper", code: 1,
        userInfo: [NSLocalizedDescriptionKey: "Unsupported audio input format"])
    }
    self.target = target
    self.converter = converter
    self.file = try AVAudioFile(
      forWriting: URL(fileURLWithPath: path),
      settings: [
        AVFormatIDKey: kAudioFormatLinearPCM,
        AVSampleRateKey: 48000,
        AVNumberOfChannelsKey: 1,
        AVLinearPCMBitDepthKey: 16,
        AVLinearPCMIsFloatKey: false,
        AVLinearPCMIsBigEndianKey: false,
      ],
      commonFormat: .pcmFormatInt16, interleaved: true)
    input.installTap(onBus: 0, bufferSize: 4096, format: inputFormat) {
      [weak self] buffer, _ in
      self?.append(buffer)
    }
  }

  private func append(_ buffer: AVAudioPCMBuffer) {
    let ratio = target.sampleRate / buffer.format.sampleRate
    let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 2048
    guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity)
    else { return }
    var consumed = false
    var error: NSError?
    converter.convert(to: out, error: &error) { _, status in
      if consumed {
        status.pointee = .noDataNow
        return nil
      }
      consumed = true
      status.pointee = .haveData
      return buffer
    }
    if error == nil && out.frameLength > 0 {
      do {
        try file.write(from: out)
        frames += Int64(out.frameLength)
      } catch {
        diagnostic("write failed: \(error.localizedDescription)")
      }
    }
  }

  func start() throws {
    engine.prepare()
    try engine.start()
  }

  func finish() -> [String: Any] {
    engine.inputNode.removeTap(onBus: 0)
    engine.stop()
    let durationMs = Int((Double(frames) / 48000.0) * 1000.0)
    return ["takeId": takeId, "path": path, "durationMs": durationMs]
  }
}

var capture: Capture?

// Handshake: announce the protocol version before accepting any request.
emit(["event": "ready", "protocolVersion": protocolVersion])

while let line = readLine(strippingNewline: true) {
  if line.isEmpty { continue }
  guard
    let data = line.data(using: .utf8),
    let message = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
  else {
    diagnostic("ignoring a line that is not a JSON object")
    continue
  }
  let id = message["id"] as? String
  switch message["method"] as? String {
  case "capabilities.get":
    respond(id, ["ok": true, "result": capabilities()])

  case "permission.request":
    // Reached ONLY from an explicit user action in the app — never from a
    // capability probe or an automated test. Prompts the OS for microphone
    // access (needs NSMicrophoneUsageDescription in the host bundle) and reports
    // the refreshed capabilities. It does not start a recording.
    let gate = DispatchSemaphore(value: 0)
    AVCaptureDevice.requestAccess(for: .audio) { _ in gate.signal() }
    gate.wait()
    respond(id, ["ok": true, "result": capabilities()])

  case "capture.status":
    if let capture {
      respond(id, [
        "ok": true, "result": ["state": "recording", "takeId": capture.takeId],
      ])
    } else {
      respond(id, ["ok": true, "result": ["state": "idle"]])
    }

  case "capture.start":
    // Never prompt and never open the microphone when access is not already
    // granted — surface a blocked error the backend turns into a clear state.
    let microphone = microphoneStatus()
    if microphone != "granted" {
      respond(id, [
        "ok": false,
        "error": [
          "code": "microphone-\(microphone)",
          "message": "Microphone access is \(microphone)",
        ],
      ])
      break
    }
    if capture != nil {
      respond(id, [
        "ok": false,
        "error": ["code": "busy", "message": "A recording is already in progress"],
      ])
      break
    }
    guard
      let params = message["params"] as? [String: Any],
      let takeId = params["takeId"] as? String,
      let path = params["path"] as? String
    else {
      respond(id, [
        "ok": false,
        "error": ["code": "invalid-params", "message": "takeId and path are required"],
      ])
      break
    }
    do {
      let session = try Capture(takeId: takeId, path: path)
      try session.start()
      capture = session
      respond(id, ["ok": true, "result": ["takeId": takeId, "state": "recording"]])
    } catch {
      respond(id, [
        "ok": false,
        "error": ["code": "capture-failed", "message": error.localizedDescription],
      ])
    }

  case "capture.stop":
    guard let session = capture else {
      respond(id, [
        "ok": false,
        "error": ["code": "no-recording", "message": "No recording is in progress"],
      ])
      break
    }
    let result = session.finish()
    capture = nil
    var event = result
    event["event"] = "artifact.ready"
    emit(event)
    respond(id, ["ok": true, "result": result])

  case "shutdown":
    respond(id, ["ok": true, "result": [:]])
    exit(0)

  case let method:
    respond(id, [
      "ok": false,
      "error": [
        "code": "unknown-method",
        "message": "Unknown method: \(method ?? "null")",
      ],
    ])
  }
}
