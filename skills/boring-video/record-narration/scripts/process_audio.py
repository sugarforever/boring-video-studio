#!/usr/bin/env python3
"""Normalize recorded narration, transcribe locally, and apply agent-reviewed corrections."""
import argparse
import copy
import hashlib
import json
import math
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unicodedata
import wave
from importlib.metadata import version

MAX_WIDTH = 20  # display width: a CJK character is 1, a Latin letter, digit or space is 0.5
MAX_READING_SPEED = 9  # display width per second
MIN_CUE_SECONDS = .5
MAX_CUE_SECONDS = 6.0
MAX_TIMING_SLACK = .5  # an estimated cue edge is reported when it could be off by more than this
HOLD_GAP = 1.0  # a cue stays up until the next one starts across pauses no longer than this


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def timestamp(seconds):
    if not math.isfinite(seconds) or seconds < 0:
        raise ValueError('Invalid subtitle time')
    ms = round(seconds * 1000)
    hours, ms = divmod(ms, 3600000)
    minutes, ms = divmod(ms, 60000)
    seconds, ms = divmod(ms, 1000)
    return f'{hours:02}:{minutes:02}:{seconds:02},{ms:03}'


def display_width(text):
    return sum(1 if unicodedata.east_asian_width(char) in 'WFA' else .5 for char in text)


def srt(data):
    blocks = []
    previous = 0
    for index, segment in enumerate(data['segments'], 1):
        start, end, text = segment['start'], segment['end'], segment['text'].strip()
        if not text or not math.isfinite(end) or end <= start or start < previous:
            raise ValueError('Invalid or overlapping subtitle cue')
        previous = end
        blocks.append(f'{index}\n{timestamp(start)} --> {timestamp(end)}\n{text}\n')
    return '\n'.join(blocks)


def correct(data, changes):
    result = copy.deepcopy(data)
    by_id = {cue['id']: cue for cue in result['segments']}
    seen = set()
    for change in changes:
        cue_id = change['id']
        text = change['text']
        if cue_id not in by_id or cue_id in seen or not isinstance(text, str) or not text.strip() or '\n\n' in text or '-->' in text:
            raise ValueError('Corrections require unique existing cue IDs and nonempty text')
        seen.add(cue_id)
        by_id[cue_id]['text'] = text.strip()
    srt(result)
    return result


def review_cues(cues, estimated):
    """Report cues worth a second look; the agent decides what to change."""
    issues = []
    for cue in cues:
        width, seconds = display_width(cue['text']), cue['end'] - cue['start']
        checks = {'width': (width, width > MAX_WIDTH),
                  'reading-speed': (round(width / seconds, 2), width / seconds > MAX_READING_SPEED),
                  'short': (round(seconds, 2), seconds < MIN_CUE_SECONDS),
                  'estimated-timing': (None, cue['id'] in estimated)}
        issues += [{'kind': kind, 'cue_id': cue['id'], 'start': cue['start'], 'end': cue['end'],
                    'text': cue['text'], **({} if value is None else {'value': value})}
                   for kind, (value, flagged) in checks.items() if flagged]
    return {'max_width': MAX_WIDTH, 'max_reading_speed': MAX_READING_SPEED,
            'status': 'needs-review' if issues else 'checks-passed', 'issues': issues}


def print_subtitle_review(data):
    review = data['subtitle_review']
    print(f"Subtitle check: {len(data['segments'])} cues, {len(review['issues'])} issue(s)", flush=True)
    for issue in review['issues']:
        print(f"  #{issue['cue_id']} {issue['kind']} {issue.get('value', '')} {issue['text']}", flush=True)


def spoken(text):
    """Text without whitespace or sentence punctuation, for checking that no wording changed."""
    import re
    return re.sub(r'\s|[，。！？；：、,!?;:…“”‘’"\'（）()《》]|\.(?!\w)', '', text)


def delivery(data, lines):
    """Time hand-phrased cues, one per line, against the recognized words."""
    from difflib import SequenceMatcher
    from audio_evidence import coalesce_zero_duration
    lines = [line.strip() for line in lines if line.strip()]
    words, _ = coalesce_zero_duration(data.get('words', []))
    reviewed = spoken(''.join(item['text'] for item in data.get('segments') or ()) or ''.join(w['word'] for w in words))
    phrased = spoken(''.join(lines))
    if phrased != reviewed:
        at = next((i for i, (a, b) in enumerate(zip(phrased, reviewed)) if a != b), min(len(phrased), len(reviewed)))
        raise ValueError(f'逐行字幕与校对稿文字不一致：字幕“{phrased[max(0, at - 8):at + 12]}”，校对稿“{reviewed[max(0, at - 8):at + 12]}”')

    def letters(text):
        return [char.lower() for char in text if char.isalnum()]

    raw = []  # (letter, word index, start, end); a word's letters share its time evenly
    for index, word in enumerate(words):
        chars = letters(word['word'])
        step = (word['end'] - word['start']) / max(1, len(chars))
        raw += [(char, index, word['start'] + step * k, word['start'] + step * (k + 1)) for k, char in enumerate(chars)]
    if not lines or not raw:
        raise ValueError('需要逐行字幕文本，以及带词级时间的转写')
    text, spans = [], []
    for line in lines:
        chars = letters(line)
        if not chars:
            raise ValueError(f'这一行没有可对齐的文字：{line}')
        spans.append((len(text), len(text) + len(chars) - 1))
        text += chars
    starts, ends, owner, slack = ([empty] * len(text) for empty in (0.0, 0.0, None, 0.0))
    matcher = SequenceMatcher(None, [item[0] for item in raw], text, autojunk=False)
    for op, a, b, c, d in matcher.get_opcodes():
        if op == 'equal':
            for k in range(d - c):
                _, owner[c + k], starts[c + k], ends[c + k] = raw[a + k]
        elif d > c:  # corrected wording: share the recognized span, or the gap when nothing was recognized
            low = raw[a][2] if b > a else raw[a - 1][3] if a else raw[0][2]
            high = raw[b - 1][3] if b > a else raw[a][2] if a < len(raw) else raw[-1][3]
            step = max(0, high - low) / (d - c)
            for k in range(d - c):
                starts[c + k], ends[c + k], slack[c + k] = low + step * k, low + step * (k + 1), step * (d - c)

    estimated = set()
    for number, (first, last) in enumerate(spans, 1):
        if max(slack[first], slack[last]) > MAX_TIMING_SLACK:
            estimated.add(number)
        word = owner[first]
        if first and word is not None and word == owner[first - 1]:  # the break falls inside one recognized word
            if words[word]['end'] - words[word]['start'] > MAX_TIMING_SLACK:
                estimated |= {number - 1, number}
    times = [starts[first] for first, _ in spans] + [ends[spans[-1][1]]]
    for n in range(1, len(spans)):  # wording with too little recognized time shares the previous cue's span
        if owner[spans[n][0]] is None and times[n + 1] - times[n] < MIN_CUE_SECONDS:
            before, own = display_width(lines[n - 1]), display_width(lines[n])
            times[n] = times[n - 1] + (times[n + 1] - times[n - 1]) * before / (before + own)
            estimated |= {n, n + 1}
    cues = []
    for n, (line, (_, last)) in enumerate(zip(lines, spans)):
        start, following = times[n], times[n + 1]
        end = ends[last] if following - ends[last] > HOLD_GAP and ends[last] > start else following
        if end <= start:
            raise ValueError(f'这一行找不到对应的语音时间，请核对录音：{line}')
        cues.append({'id': n + 1, 'start': start, 'end': min(end, start + MAX_CUE_SECONDS), 'text': line})
    result = copy.deepcopy(data)
    result.update(segmentation='delivery-phrases', segments=cues,
                  subtitle_review=review_cues(cues, estimated))
    srt(result)
    return result


def prepare_session(session, output, suppress_background=False, background_threshold_db=-35.0):
    """Validate submission, decode each independent container, then normalize once."""
    import wave
    session, output = Path(session), Path(output)
    handoff = json.loads((session / 'handoff.json').read_text(encoding='utf-8'))
    state = json.loads((session / 'session.json').read_text(encoding='utf-8'))
    if state['status'] != 'ready':
        raise ValueError('请先在录音页面完成交接')
    if handoff.get('mode') != 'segments':
        if state['selected'] != handoff['take']:
            raise ValueError('交接版本不一致')
        return prepare(handoff['audio'], output, suppress_background, background_threshold_db)
    live = [s for s in state['segments'] if not s['archived']]
    items = handoff['segments']
    if (handoff['revision'] != state['revision'] or not items or
            [(s['id'], s['selected']) for s in live] != [(s['segment'], s['take']) for s in items]):
        raise ValueError('分段交接已过期，请重新交接')
    for item in items:
        take = next(t for t in state['takes'] if t['id'] == item['take'])
        if (not take['complete'] or take.get('segment') != item['segment'] or
                Path(item['audio']).resolve() != (session / take['audio']).resolve() or
                item['recorded_text'] != take['text']):
            raise ValueError('分段交接与录音快照不一致')
    # The joined audio is kept: processing.json names it as the source.
    joined = output / 'segments.joined.wav'
    if joined.exists():
        raise FileExistsError(f'已有分段拼接音频，使用新输出目录：{joined}')
    output.mkdir(parents=True, exist_ok=True)
    provenance, frames = [], 0
    try:
        with tempfile.TemporaryDirectory(prefix='narration-join-') as tmp, wave.open(str(joined), 'wb') as destination:
            destination.setparams((1, 2, 48000, 0, 'NONE', 'not compressed'))
            for i, item in enumerate(items):
                decoded = Path(tmp) / f'{i}.wav'
                subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', item['audio'],
                                '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', str(decoded)], check=True)
                with wave.open(str(decoded), 'rb') as source:
                    count = source.getnframes()
                    if count <= 0:
                        raise ValueError('空录音片段')
                    provenance.append({**item, 'start': frames / 48000, 'end': (frames + count) / 48000})
                    while block := source.readframes(48000):
                        destination.writeframesraw(block)
                    frames += count
    except BaseException:
        joined.unlink(missing_ok=True)
        raise
    target = prepare(joined, output, suppress_background, background_threshold_db)
    write_json(output / 'segments.json', {'text_source': 'recorded_text', 'segments': provenance})
    (output / 'script.recorded.txt').write_text('\n\n'.join(s['recorded_text'] for s in items), encoding='utf-8')
    return target


def prepare(source, output, suppress_background=False, background_threshold_db=-35.0):
    source, output = Path(source).resolve(), Path(output).resolve()
    if suppress_background and (not math.isfinite(background_threshold_db) or not -80 <= background_threshold_db <= -15):
        raise ValueError('Background threshold must be finite and between -80 and -15 dBFS')
    if not source.is_file():
        raise ValueError(f'Audio not found: {source}')
    if not shutil.which('ffmpeg') or not shutil.which('ffprobe'):
        raise RuntimeError('需要 FFmpeg：在 macOS 使用 brew install ffmpeg')
    output.mkdir(parents=True, exist_ok=True)
    target = output / 'narration.wav'
    if any((output / name).exists() for name in ('narration.wav', 'processing.json',
            'narration.before-suppression.wav', 'narration.suppressed.wav')):
        raise FileExistsError(f'已有处理后的音频，使用新输出目录或继续 transcribe：{target}')
    try:
        from ffmpeg_normalize import FFmpegNormalize, FFmpegNormalizeError
    except ImportError as error:
        raise RuntimeError('需要 ffmpeg-normalize：在处理用的虚拟环境执行 pip install -r <skill-dir>/requirements.txt') from error
    suppression = {'enabled': False}
    with tempfile.TemporaryDirectory(prefix='.prepare-', dir=output) as tmp:
        decoded = Path(tmp)/'decoded.wav'
        temp = Path(tmp)/'normalized.wav'
        # Decode first: streaming WebM has no reliable duration header, and
        # loudness must be measured after the same resampling/downmix as export.
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-n', '-i', str(source),
                        '-map', '0:a:0', '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', str(decoded)],
                       check=True, capture_output=True)
        normalization_input = decoded
        if suppress_background:
            filtered = Path(tmp)/'suppressed.wav'
            # Soft downward expansion with a finite floor; no time removal or makeup gain.
            filter_args = (f'agate=threshold={10 ** (background_threshold_db / 20):.12g}'
                f':range={10 ** (-15 / 20):.12g}:ratio=3:knee=2.828427124746'
                ':attack=5:release=200:detection=rms:mode=downward:makeup=1')
            subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-n', '-i', str(decoded),
                '-af', filter_args, '-c:a', 'pcm_s16le', str(filtered)], check=True, capture_output=True)
            with wave.open(str(decoded)) as before, wave.open(str(filtered)) as after:
                if before.getparams()[:4] != after.getparams()[:4]:
                    raise ValueError('背景抑制改变了采样格式或时长，停止导出')
            digest = hashlib.sha256()
            with source.open('rb') as original:
                for block in iter(lambda: original.read(1024*1024), b''):
                    digest.update(block)
            suppression = {'enabled': True, 'engine': 'ffmpeg-agate',
                'threshold_dbfs': background_threshold_db, 'max_reduction_db': 15,
                'ratio': 3, 'attack_ms': 5, 'release_ms': 200, 'filter': filter_args,
                'source_sha256': digest.hexdigest(), 'review_status': 'pending',
                'reference_audio': str(output/'narration.before-suppression.wav'),
                'suppressed_audio': str(output/'narration.suppressed.wav'),
                'scope': 'low-level attenuation; not speaker separation'}
            normalization_input = filtered
        normalizer = FFmpegNormalize(target_level=-16, true_peak=-1.5,
            keep_loudness_range_target=True, auto_lower_loudness_target=True,
            audio_codec='pcm_s16le', sample_rate=48000, audio_channels=1,
            video_disable=True, subtitle_disable=True, metadata_disable=True, progress=False)
        normalizer.add_media_file(str(normalization_input), str(temp))
        try:
            normalizer.run_normalization()
        except FFmpegNormalizeError as error:
            raise RuntimeError(f'ffmpeg-normalize 处理失败：{error}') from error
        stats = list(normalizer.media_files[0].get_stats())
        modes = [item.get('ebu_pass2', {}).get('normalization_type') for item in stats]
        if not modes or any(mode != 'linear' for mode in modes):
            raise RuntimeError('响度处理未保持线性，已停止导出以免抬高安静片段。保留原录音并检查输入。')
        probe = json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-show_format', '-of', 'json', str(temp)]))
        duration = float(probe['format']['duration'])
        if not math.isfinite(duration) or duration <= 0:
            raise ValueError('录音没有可用音频')
        for item in stats:
            item['input_file'] = str(source)
            item['output_file'] = str(target)
        if suppress_background:
            decoded.replace(output/'narration.before-suppression.wav')
            filtered.replace(output/'narration.suppressed.wav')
        temp.replace(target)
    write_json(output / 'processing.json', {'source': str(source), 'audio': str(target), 'duration': duration,
               'status': 'normalized', 'normalization': {'engine': 'ffmpeg-normalize',
               'version': version('ffmpeg-normalize'), 'mode': 'linear', 'target_lufs': -16,
               'true_peak_db': -1.5, 'auto_lower_target': True, 'stats': stats},
               'cuts': [], 'speed': 1.0, 'denoise': False, 'background_suppression': suppression})
    return target


def transcribe(audio, output, model='small', language='zh'):
    try:
        from faster_whisper import WhisperModel
    except ImportError as error:
        raise RuntimeError('缺少本地转写依赖。使用 Python 3.11/3.12 虚拟环境安装：pip install "faster-whisper>=1.1,<2"') from error
    output = Path(output)
    output.mkdir(parents=True, exist_ok=True)
    for name in ('transcript.raw.json', 'subtitles.raw.srt'):
        if (output / name).exists():
            raise FileExistsError(f'{name} 已存在，请使用新目录保留旧转写')
    print(f'Loading local Whisper model: {model} (first use may download model weights)', flush=True)
    engine = WhisperModel(model, device='cpu', compute_type='int8')
    segments, info = engine.transcribe(str(audio), language=None if language == 'auto' else language,
                                       word_timestamps=True, vad_filter=True)
    words, raw_segments = [], []
    for segment in segments:
        for word in segment.words or []:
            words.append({'start': word.start, 'end': word.end, 'word': word.word, 'probability': word.probability})
        raw_segments.append({'id': len(raw_segments) + 1, 'start': segment.start,
                             'end': segment.end, 'text': segment.text.strip()})
        print(f'Transcribed through {segment.end:.1f}s', flush=True)
    data = {'audio': str(Path(audio).resolve()), 'language': info.language, 'model': model,
            'words': words, 'segments': raw_segments, 'segmentation': 'asr-original'}
    write_json(output / 'transcript.raw.json', data)
    if not data['segments']:
        raise ValueError('未识别出语音；请试听录音并检查麦克风或语言设置')
    subtitle = srt(data)
    (output / 'subtitles.raw.srt').write_text(subtitle, encoding='utf-8')
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    prep = commands.add_parser('prepare', help='Normalize selected recording; optionally transcribe')
    source = prep.add_mutually_exclusive_group(required=True)
    source.add_argument('--session', type=Path)
    source.add_argument('--audio', type=Path)
    prep.add_argument('--output', type=Path, required=True)
    prep.add_argument('--transcribe', action='store_true')
    prep.add_argument('--suppress-background', action='store_true', help='Opt-in soft attenuation of low-level background; requires listening review')
    prep.add_argument('--background-threshold-db', type=float, default=-35, help='Input RMS threshold in dBFS (-80 to -15); only with --suppress-background')
    tx = commands.add_parser('transcribe', help='Transcribe final audio, including after a failed model download')
    tx.add_argument('--audio', type=Path, required=True)
    tx.add_argument('--output', type=Path, required=True)
    for command in (prep, tx):
        command.add_argument('--model', default='small', help='Multilingual faster-whisper model name or local model directory')
        command.add_argument('--language', default='zh', help='Language code or auto')
    correction = commands.add_parser('correct', help='Apply agent-reviewed cue text without changing timing')
    correction.add_argument('--transcript', type=Path, required=True)
    correction.add_argument('--corrections', type=Path, required=True)
    correction.add_argument('--output', type=Path, required=True)
    layout = commands.add_parser('delivery', help='Time hand-phrased subtitle lines against the reviewed transcript')
    layout.add_argument('--transcript', type=Path, required=True)
    layout.add_argument('--lines', type=Path, required=True, help='UTF-8 text, one subtitle cue per line')
    layout.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    try:
        if args.command == 'prepare':
            if args.session:
                target = prepare_session(args.session, args.output, args.suppress_background, args.background_threshold_db)
            else:
                target = prepare(args.audio, args.output, args.suppress_background, args.background_threshold_db)
            print(f'Normalized audio: {target}', flush=True)
            if args.suppress_background:
                print('Background suppression: listening review pending; compare saved before/suppressed WAVs.', flush=True)
            if args.transcribe:
                transcribe(target, args.output, args.model, args.language)
        elif args.command == 'transcribe':
            transcribe(args.audio, args.output, args.model, args.language)
        elif args.command == 'delivery':
            data = json.loads(args.transcript.read_text(encoding='utf-8'))
            result = delivery(data, args.lines.read_text(encoding='utf-8').splitlines())
            args.output.mkdir(parents=True, exist_ok=True)
            if any((args.output / name).exists() for name in ('transcript.delivery.json', 'subtitles.srt')):
                raise FileExistsError('交付字幕已存在，请使用新输出目录')
            write_json(args.output / 'transcript.delivery.json', result)
            (args.output / 'subtitles.srt').write_text(srt(result), encoding='utf-8')
            print(f'Delivery subtitles: {args.output / "subtitles.srt"}')
            print_subtitle_review(result)
        else:
            data = json.loads(args.transcript.read_text(encoding='utf-8'))
            changes = json.loads(args.corrections.read_text(encoding='utf-8'))
            result = correct(data, changes)
            args.output.mkdir(parents=True, exist_ok=True)
            if any((args.output / name).exists() for name in ('transcript.corrected.json', 'subtitles.srt')):
                raise FileExistsError('校对产物已存在，请使用新目录保留上一版')
            write_json(args.output / 'transcript.corrected.json', result)
            (args.output / 'subtitles.srt').write_text(srt(result), encoding='utf-8')
            print(f'Corrected subtitles: {args.output / "subtitles.srt"}')
    except (OSError, ValueError, KeyError, TypeError, RuntimeError, subprocess.CalledProcessError) as error:
        detail = error.stderr.decode(errors='replace') if isinstance(error, subprocess.CalledProcessError) and isinstance(error.stderr, bytes) else str(error)
        print(f'Error: {detail}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
