#!/usr/bin/env python3
"""Inspect noise floors and audition local RNNoise repairs on an edited timeline."""
import argparse
import ctypes
import json
from pathlib import Path
import wave

import numpy as np

from edit_audio import keep_ranges

RATE = 48000
FRAME = 480
WINDOW = 2400
MAX_DELAY = 4 * FRAME
SPEECH_DB = -28


def read(path):
    with wave.open(str(path), 'rb') as f:
        if (f.getframerate(), f.getnchannels(), f.getsampwidth()) != (RATE, 1, 2):
            raise ValueError(f'Expected 48 kHz mono PCM16 WAV: {path}')
        data = np.frombuffer(f.readframes(f.getnframes()), '<i2')
        if not len(data) or len(data) != f.getnframes():
            raise ValueError(f'Empty or truncated WAV: {path}')
        return data


def write(path, data):
    with wave.open(str(path), 'wb') as f:
        f.setparams((1, 2, RATE, 0, 'NONE', ''))
        f.writeframes(data.astype('<i2', copy=False).tobytes())


def power(data, size):
    # Include the last partial window without biasing its RMS with zero padding.
    starts = np.arange(0, len(data), size)
    return np.add.reduceat(np.square(data, dtype=np.float64), starts) / np.diff(
        np.append(starts, len(data)))


def db(power_values):
    return 10 * np.log10(np.maximum(power_values / 32768**2, 1e-14))


def compare(before, after=None):
    levels = db(power(before, WINDOW))
    quiet = levels <= np.percentile(levels, 10)
    speech = levels > SPEECH_DB

    def stats(values):
        return dict(quiet_dbfs=round(float(np.median(values[quiet])), 2),
                    speech_dbfs=round(float(np.median(values[speech])), 2) if speech.any() else None)

    result = dict(before=stats(levels), speech_windows=int(speech.sum()))
    if after is not None:
        result['after'] = stats(db(power(after, WINDOW)))
    return result


def scan(audio):
    step = 10 * RATE
    return [dict(start=i / RATE, end=min(i + step, len(audio)) / RATE,
                 **compare(audio[i:i + step])) for i in range(0, len(audio), step)]


def mapping(report, audio_path, original_length, edited_length):
    if report is None:
        if original_length != edited_length:
            raise ValueError('Different lengths require an edit report')
        return [(0, original_length)], 0
    if Path(report['audio']).resolve() != audio_path.resolve():
        raise ValueError('Edit report belongs to another audio file')
    duration = original_length / RATE
    expected = keep_ranges(report['cuts'], duration)
    if (round(report['duration_before'] * RATE) != original_length or
            round(report['duration_after'] * RATE) != edited_length or
            len(expected) != len(report['kept'])):
        raise ValueError('Edit report duration or segment count mismatch')
    spans = []
    for item, planned in zip(report['kept'], expected):
        if any(round(item[key] * RATE) != round(value * RATE) for key, value in planned.items()):
            raise ValueError('Invalid kept mapping')
        spans.append((round(item['source_start'] * RATE), round(item['source_end'] * RATE)))
    fade = round(report['join_fade_seconds'] * RATE)
    if fade < 0 or sum(b - a for a, b in spans) != edited_length:
        raise ValueError('Invalid fade or mapped sample count')
    return spans, fade


def denoise(raw):
    # Process the continuous take for recurrent state, flushing the delayed tail.
    from pyrnnoise import rnnoise
    if rnnoise.FRAME_SIZE != FRAME:
        raise ValueError('Unexpected RNNoise frame size')
    wet = np.pad(raw.astype(np.float32), (0, MAX_DELAY + (-len(raw)) % FRAME))
    state = rnnoise.create()
    if not state:
        raise RuntimeError('RNNoise initialization failed')
    try:
        for frame in wet.reshape(-1, FRAME):
            ptr = frame.ctypes.data_as(ctypes.POINTER(ctypes.c_float))
            rnnoise.lib.rnnoise_process_frame(state, ptr, ptr)
    finally:
        rnnoise.destroy(state)
    return wet


def loud_starts(levels, size):
    for group in np.array_split(np.arange(len(levels)), min(12, len(levels))):
        if levels[group].max():
            yield int(group[levels[group].argmax()]) * size


def align(raw, wet):
    # Score whole-frame latencies on loud excerpts distributed across the take.
    size = 4 * WINDOW
    if len(raw) < size:
        raise ValueError("Need at least 200 ms to measure delay")
    energy = power(raw[:len(raw) // size * size], size)
    scores = []
    for i in loud_starts(energy, size):
        x = raw[i:i + size].astype(float)
        x -= x.mean()
        candidates = np.stack([wet[i + d:i + d + size] for d in range(0, MAX_DELAY + 1, FRAME)])
        candidates -= candidates.mean(axis=1, keepdims=True)
        norms = np.linalg.norm(candidates, axis=1) * np.linalg.norm(x)
        if norms.max() > 0:
            scores.append((candidates @ x) / np.maximum(norms, 1e-12))
    if not scores:
        raise ValueError('No signal for delay measurement')
    score = np.median(scores, axis=0)
    best = int(score.argmax())
    if not best or score[best] < .35 or score[best] - np.partition(score, -2)[-2] < .05:
        raise ValueError(f'Uncertain RNNoise delay: {score}')
    delay = best * FRAME
    return wet[delay:delay + len(raw)], delay


def baseline_delay(old, dry):
    # Conventional filters can leave their own latency in an equal-length WAV.
    # Measure on the edited timeline, then shift BEFORE cuts to avoid bleed.
    size = 8 * WINDOW
    levels = power(old, size)
    offsets = []
    for i in loud_starts(levels, size):
        x, y = old[i:i + size].astype(float), dry[i:i + size].astype(float)
        x -= x.mean()
        y -= y.mean()
        norm = np.linalg.norm(x) * np.linalg.norm(y)
        if not norm:
            continue
        n = 2 * size
        corr = np.fft.irfft(np.fft.rfft(x, n) * np.fft.rfft(y, n).conj(), n)
        area = np.concatenate((corr[-WINDOW:], corr[:WINDOW + 1]))
        if area.max() > .45 * norm:
            offsets.append(int(area.argmax()) - WINDOW)
    if not offsets or np.ptp(offsets) > 24:
        raise ValueError('Cannot establish consistent original/baseline timing')
    return int(np.median(offsets))


def remap(track, spans, offset):
    if offset:
        track = np.pad(track, (max(offset, 0), max(-offset, 0)))
    shift = max(0, -offset)
    return np.concatenate([track[a + shift:b + shift] for a, b in spans])


def speech_gains(old, wet, dry):
    levels = power(old, FRAME)
    loud = db(levels) > SPEECH_DB
    if not loud.any():
        return None
    target = levels[loud].mean()

    def gain(track):
        level = power(track, FRAME)[loud].mean()
        if not np.isfinite(level) or level <= 0:
            raise ValueError('Cannot match speech gain')
        return float(np.sqrt(target / level))

    return gain(wet), gain(dry)


def match_regions(old, wet, dry, ranges, dry_mix):
    fallback = None
    gains = []
    for a, b in ranges:
        local = speech_gains(old[a:b], wet[a:b], dry[a:b])
        if local is None:
            if fallback is None:
                fallback = speech_gains(old, wet, dry)
            if fallback is None:
                raise ValueError('No loud speech windows for gain matching')
        wet_gain, dry_gain = local or fallback
        gains.append(dict(wet_gain=wet_gain, dry_gain=dry_gain,
                          gain_source='region' if local else 'track'))
    # Compute all gains before modifying the track used by the fallback.
    for (a, b), gain in zip(ranges, gains):
        wet[a:b] *= gain['wet_gain'] * (1 - dry_mix)
        wet[a:b] += dry[a:b] * (gain['dry_gain'] * dry_mix)
    return gains


def restore(raw, old, spans, fade, dry_mix, ranges):
    offset = baseline_delay(old, remap(raw, spans, 0))
    wet, delay = align(raw, denoise(raw))
    mapped = remap(wet, spans, offset)
    dry = remap(raw, spans, offset).astype(np.float32)
    gains = match_regions(old, mapped, dry, ranges, dry_mix)
    cursor = 0
    for index, (a, b) in enumerate(spans):
        length = b - a
        n = min(fade, length // 4)
        if n and index:
            mapped[cursor:cursor + n] *= np.linspace(0, 1, n)
        cursor += length
        if n and index + 1 < len(spans):
            mapped[cursor - n:cursor] *= np.linspace(1, 0, n)
    return mapped, dict(delay_samples=delay, baseline_delay_samples=offset, region_gains=gains,
                        dry_mix=dry_mix, join_fade_samples=fade)


def repair(args):
    if args.output.exists():
        raise FileExistsError('Choose a new version directory')
    old = read(args.audio)
    profile = scan(old)
    raw = read(args.original)
    report = json.loads(args.edit_report.read_text()) if args.edit_report else None
    spans, fade = mapping(report, args.audio, len(raw), len(old))
    ranges = []
    for start, end in args.region:
        a, b = round(start * RATE), round(end * RATE)
        if not 0 <= a < b <= len(old) or b - a < WINDOW or (ranges and a < ranges[-1][1]):
            raise ValueError('Use ordered, non-overlapping in-track regions of at least 50 ms')
        ranges.append((a, b))
    if not 0 <= args.dry_mix < 1:
        raise ValueError('Dry mix must be in [0, 1)')
    candidate, settings = restore(raw, old, spans, fade, args.dry_mix, ranges)
    result = old.copy()
    comparisons = []
    for a, b in ranges:
        n = min(round(.24 * RATE), (b - a) // 2)
        ramp = np.linspace(0, 1, n)
        patch = candidate[a:b].copy()
        patch[:n] = old[a:a+n] * (1 - ramp) + patch[:n] * ramp
        patch[-n:] = old[b-n:b] * ramp + patch[-n:] * (1 - ramp)
        if not np.isfinite(patch).all() or np.max(np.abs(patch)) >= 32767:
            raise ValueError('Invalid samples or clipping risk; revise the treatment')
        result[a:b] = np.rint(patch)
        comparisons.append(dict(start=a / RATE, end=b / RATE, crossfade_samples=n,
                                **compare(old[a:b], result[a:b])))
    details = dict(status='awaiting_audio_approval', original=str(args.original.resolve()),
                   baseline=str(args.audio.resolve()), edit_report=report,
                   samples=len(old), sample_rate=RATE, settings=settings,
                   scan=profile, regions=comparisons)
    args.output.mkdir(parents=True)
    ab = args.output / 'ab'
    ab.mkdir()
    write(args.output / 'narration.edited.wav', result)
    for index, (a, b) in enumerate(ranges, 1):
        for label, track in [('before', old), ('after', result)]:
            write(ab / f'{index}-{label}.wav', track[a:b])
    (args.output / 'fan-report.json').write_text(json.dumps(details, indent=2, ensure_ascii=False) + '\n')
    return comparisons


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    inspect = commands.add_parser('scan')
    patch = commands.add_parser('repair')
    for command in (inspect, patch):
        command.add_argument('--audio', required=True, type=Path)
    patch.add_argument('--original', required=True, type=Path)
    patch.add_argument('--edit-report', type=Path)
    patch.add_argument('--region', required=True, nargs=2, type=float, action='append',
                       metavar=('START', 'END'), help='edited seconds, repeat in order')
    patch.add_argument('--dry-mix', type=float, default=.06)
    patch.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    try:
        print(json.dumps(scan(read(args.audio)) if args.command == 'scan' else repair(args), indent=2))
    except (OSError, ValueError, OverflowError, KeyError, TypeError, ImportError, wave.Error, RuntimeError) as e:
        parser.error(str(e))


if __name__ == '__main__':
    main()
