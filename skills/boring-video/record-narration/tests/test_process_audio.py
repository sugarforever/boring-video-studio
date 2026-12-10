import array
import importlib.util
import math
import wave
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from types import SimpleNamespace

SCRIPT = Path(__file__).resolve().parents[1] / 'scripts' / 'process_audio.py'
spec = importlib.util.spec_from_file_location('process_audio', SCRIPT)
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)

class ProcessingTests(unittest.TestCase):
    def test_timestamp_rounding_and_hours(self):
        self.assertEqual(p.timestamp(59.9996), '00:01:00,000')
        self.assertEqual(p.timestamp(3661.123), '01:01:01,123')
    def test_correct_preserves_timing_and_recognition(self):
        data = {'segments': [{'id': 1, 'start': 0.2, 'end': 1.5, 'text': '扣德克斯'}]}
        corrected = p.correct(data, [{'id': 1, 'text': 'Codex'}])
        self.assertEqual(corrected['segments'][0], {'id': 1, 'start': 0.2, 'end': 1.5, 'text': 'Codex'})
        self.assertEqual(data['segments'][0]['text'], '扣德克斯')
        with self.assertRaises(ValueError): p.correct(data, [{'id': 2, 'text': '新增'}])
        with self.assertRaises(ValueError): p.correct(data, [{'id': 1, 'text': ''}])
        with self.assertRaises(ValueError): p.correct(data, [{'id': 1, 'text': 'a'}, {'id': 1, 'text': 'b'}])
    def test_invalid_subtitle_timing(self):
        with self.assertRaises(ValueError): p.srt({'segments': [{'id': 1, 'start': 2, 'end': 1, 'text': '错'}]})
    def words(self, text, pause_after=None):
        result, clock = [], 0
        for i, char in enumerate(text):
            result.append({'start': clock, 'end': clock + .16, 'word': char})
            clock += .18 + (.6 if i == pause_after else 0)
        return result
    def test_default_single_line_limit_and_no_added_or_lost_text(self):
        text = '现在把音频交给程序处理然后生成完整字幕最后逐条检查字幕内容'
        words = self.words(text)
        data = {'words': words, 'segments': [{'id': 1, 'start': 0, 'end': words[-1]['end'], 'text': text}]}
        result = p.auto_layout(data)
        self.assertEqual(''.join(c['text'] for c in result['segments']), text)
        self.assertTrue(all(p.display_width(c['text']) <= p.MAX_WIDTH for c in result['segments']))
        self.assertEqual(result['subtitle_layout']['max_lines'], 1)
        self.assertEqual(result['subtitle_layout']['max_width'], p.MAX_WIDTH)
        self.assertEqual(result['words'], words)

    def test_auto_layout_flattens_embedded_line_breaks(self):
        text = '检查字幕内容'
        words = self.words(text)
        data = {'words': words, 'segments': [{'id': 1, 'start': 0, 'end': words[-1]['end'], 'text': '检查字幕\n内容'}]}
        result = p.auto_layout(data)
        self.assertTrue(all(len(c['text'].splitlines()) == 1 for c in result['segments']))
        self.assertEqual(''.join(c['text'] for c in result['segments']).replace(' ', ''), text)
        self.assertEqual(data['segments'][0]['text'], '检查字幕\n内容')

    def test_reading_speed_issues_keep_text_and_timing(self):
        for end, expected in [(1.0, []), (.4, [('reading-speed', 10), ('short', .4)])]:
            result = self.deliver([{'word': '检查字幕', 'start': 0, 'end': end}], ['检查字幕'])
            self.assertEqual([(i['kind'], i['value']) for i in result['subtitle_review']['issues']], expected)
            self.assertEqual((result['segments'][0]['end'], result['segments'][0]['text']), (end, '检查字幕'))

    def test_subtitles_keep_chinese_words_and_short_lines(self):
        text = '现在把它们放进同一个流程，然后生成字幕，再参照原稿检查识别错误。'
        cues = p.word_cues(self.words(text), max_width=12)
        self.assertEqual(''.join(c['text'] for c in cues), text)
        self.assertTrue(all(len(c['text']) <= 12 for c in cues))
        self.assertFalse(any(c['text'].endswith('流') or c['text'].startswith('程') for c in cues))
        self.assertTrue(all(c['end'] - c['start'] <= 5 for c in cues))
    def test_subtitles_use_pause_and_punctuation(self):
        text = '准备好了就开始录音完成以后生成字幕。'
        words = self.words(text, pause_after=8)
        cues = p.word_cues(words)
        self.assertEqual(cues[0]['text'], text[:9])
        self.assertEqual(cues[1]['start'], words[9]['start'])
        text = '打开页面，就能看到口播稿。准备好了，点击开始录音。'
        cues = p.word_cues(self.words(text))
        self.assertTrue(any(c['text'].endswith('。') for c in cues[:-1]))
        self.assertEqual(''.join(c['text'] for c in cues), text)
    def test_subtitles_keep_english_words(self):
        words = [{'word': 'Hello', 'start': 0, 'end': .3},
                 {'word': ' trans', 'start': .3, 'end': .6},
                 {'word': 'cription', 'start': .6, 'end': 1.0},
                 {'word': ' works.', 'start': 1, 'end': 1.5}]
        cues = p.word_cues(words, max_width=8)
        self.assertEqual([c['text'] for c in cues], ['Hello', 'transcription', 'works.'])
    def test_auto_layout_resegments_corrected_text_and_preserves_evidence(self):
        raw = self.words('整理音量，声称字幕，再称照原稿检查识别错误。')
        data = {'words': raw, 'segments': [{'id': 1, 'start': 0, 'end': raw[-1]['end'],
                'text': '整理音量，生成字幕，再参照原稿检查识别错误。'}]}
        result = p.auto_layout(data, max_width=12)
        self.assertEqual(''.join(c['text'] for c in result['segments']), data['segments'][0]['text'])
        self.assertEqual(result['words'], raw)
        self.assertTrue(all(len(c['text']) <= 12 for c in result['segments']))
        self.assertEqual(result['source_segments'], data['segments'])
        p.srt(result)
    def test_added_punctuation_keeps_sentence_boundary_available(self):
        words = self.words('打开页面就能看到口播稿准备好了点击开始录音')
        data = {'words': words, 'segments': [{'id': 1, 'start': 0, 'end': words[-1]['end'],
                'text': '打开页面，就能看到口播稿。准备好了，点击开始录音。'}]}
        result = p.auto_layout(data)
        self.assertEqual([c['text'] for c in result['segments']],
                         ['打开页面，就能看到口播稿。', '准备好了，点击开始录音。'])
        self.assertEqual(result['segments'][1]['start'], words[11]['start'])
    def test_auto_layout_restores_original_english_word_boundary(self):
        for following, expected in [('cription', 'transcription'), (' cription', 'trans cription')]:
            data = {'words': [{'word': 'trans', 'start': 0, 'end': .5},
                              {'word': following, 'start': .5, 'end': 1}],
                    'segments': [{'id': 1, 'start': 0, 'end': .5, 'text': 'trans'},
                                 {'id': 2, 'start': .5, 'end': 1, 'text': 'cription'}]}
            self.assertEqual([c['text'] for c in p.auto_layout(data)['segments']],
                             [expected] if following == 'cription' else ['trans', 'cription'])
        ambiguous = {'words': [{'word': 'hello', 'start': 0, 'end': .4}],
                     'segments': [{'id': 1, 'start': 0, 'end': .4, 'text': 'hello'},
                                  {'id': 2, 'start': .6, 'end': 1, 'text': 'world'}]}
        with self.assertRaisesRegex(ValueError, '词界'):
            p.auto_layout(ambiguous)
    def deliver(self, words, lines, text=None):
        return p.delivery({'words': words, 'segments': [{'id': 1, 'start': 0, 'end': words[-1]['end'],
                                                         'text': text or ''.join(lines)}]}, lines)
    def test_display_width_counts_latin_as_half(self):
        self.assertEqual(p.display_width('打开 Worktree'), 6.5)
    def test_delivery_keeps_given_breaks_and_measured_times(self):
        words = self.words('打开页面就能看到口播稿准备好了', pause_after=3)
        lines = ['打开页面，', '就能看到口播稿', '准备好了']
        result = self.deliver(words, lines)
        self.assertEqual([c['text'] for c in result['segments']], lines)
        self.assertEqual([c['start'] for c in result['segments']], [words[i]['start'] for i in (0, 4, 11)])
        self.assertEqual(result['segments'][0]['end'], words[4]['start'])
        self.assertEqual(result['segments'][-1]['end'], words[-1]['end'])
        self.assertEqual(result['subtitle_review']['status'], 'checks-passed')
    def test_delivery_clears_the_screen_in_a_long_pause(self):
        words = self.words('打开页面')
        words += [{**w, 'start': w['start'] + 3, 'end': w['end'] + 3} for w in self.words('准备好了')]
        self.assertEqual(self.deliver(words, ['打开页面', '准备好了'])['segments'][0]['end'], words[3]['end'])
    def test_delivery_rejects_changed_wording(self):
        words = self.words('打开页面准备好了')
        with self.assertRaisesRegex(ValueError, '不一致'):
            self.deliver(words, ['打开页面', '准备好'], '打开页面准备好了')
        self.deliver(words, ['打开页面，', '准备好了'], '打开页面。准备好了。')
    def test_delivery_times_corrected_and_unrecognized_wording(self):
        words = self.words('然后交给扣得克斯处理结果')
        result = self.deliver(words, ['然后交给', 'Codex 处理结果'])
        self.assertAlmostEqual(result['segments'][1]['start'], words[4]['start'])
        self.assertIn('estimated-timing', [i['kind'] for i in result['subtitle_review']['issues']])
        result = self.deliver(words, ['然后交给扣得克斯', '再继续', '处理结果'])
        starts = [c['start'] for c in result['segments']]
        self.assertTrue(starts[0] < starts[1] < starts[2])
        self.assertEqual({i['cue_id'] for i in result['subtitle_review']['issues'] if i['kind'] == 'estimated-timing'}, {1, 2})
        with self.assertRaisesRegex(ValueError, '语音时间'):
            self.deliver(words, ['大家好', '然后交给扣得克斯处理结果'])
    def test_delivery_times_aligned_words_without_segments(self):
        words = self.words('打开页面准备好了')
        self.assertEqual(len(p.delivery({'words': words}, ['打开页面', '准备好了'])['segments']), 2)
    def test_delivery_reports_wide_cues_without_moving_breaks(self):
        text = '这是一条明显超过二十个汉字宽度但是说话的人没有停顿的字幕'
        result = self.deliver(self.words(text), [text])
        self.assertEqual([c['text'] for c in result['segments']], [text])
        self.assertIn('width', [i['kind'] for i in result['subtitle_review']['issues']])
    def test_delivery_command_writes_srt_once(self):
        words = self.words('打开页面准备好了')
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            (tmp / 'transcript.json').write_text(json.dumps({'words': words, 'segments': [
                {'id': 1, 'start': 0, 'end': words[-1]['end'], 'text': '打开页面准备好了'}]}), encoding='utf-8')
            (tmp / 'lines.txt').write_text('打开页面\n\n准备好了\n', encoding='utf-8')
            run = lambda: subprocess.run([sys.executable, str(SCRIPT), 'delivery', '--transcript', str(tmp / 'transcript.json'),
                                          '--lines', str(tmp / 'lines.txt'), '--output', str(tmp / 'out')], capture_output=True, text=True)
            first = run()
            self.assertEqual(first.returncode, 0, first.stderr)
            self.assertEqual((tmp / 'out/subtitles.srt').read_text().count('-->'), 2)
            self.assertEqual(run().returncode, 1)
    def test_transcribe_saves_evidence_before_subtitle_layout(self):
        word = SimpleNamespace(start=0, end=0, word='原始识别即使词时间异常也应完整保存', probability=.9)
        segment = SimpleNamespace(start=0, end=8, text=word.word, words=[word])
        engine = SimpleNamespace(transcribe=lambda *a, **kw: (iter([segment]), SimpleNamespace(language='zh')))
        module = SimpleNamespace(WhisperModel=lambda *a, **kw: engine)
        with tempfile.TemporaryDirectory() as tmp, patch.dict('sys.modules', {'faster_whisper': module}):
            result = p.transcribe('fixture.wav', tmp)
            status=json.loads((Path(tmp)/'initial-layout-status.json').read_text())
            self.assertEqual(status['status'],'needs_alignment_or_layout_review')
            self.assertFalse((Path(tmp)/'subtitles.initial.srt').exists())
            raw = Path(tmp)/'transcript.raw.json'
            self.assertEqual(json.loads(raw.read_text())['words'][0]['word'], word.word)
            self.assertEqual(result['segments'][0]['end'], 8)
            self.assertTrue((Path(tmp)/'subtitles.raw.srt').is_file())
            with self.assertRaises(ValueError): p.auto_layout(result)
            self.assertEqual(json.loads(raw.read_text())['words'][0]['end'], 0)
    def test_source_clauses_survive_without_measured_word_gap(self):
        clauses = ['处理页面请求的代码', '通过集中的入口获取来源说明']
        words = self.words(''.join(clauses))
        split = len(clauses[0])
        data = {'words': words, 'segments': [
            {'id': 1, 'start': 0, 'end': words[split-1]['end'], 'text': clauses[0]},
            {'id': 2, 'start': words[split]['start'], 'end': words[-1]['end'], 'text': clauses[1]}]}
        self.assertEqual([c['text'] for c in p.auto_layout(data)['segments']], clauses)
    def test_transcribe_exports_limited_initial_subtitles(self):
        text = '现在打开页面准备录音然后生成字幕再检查完整的字幕内容'
        words = self.words(text)
        segment = SimpleNamespace(start=0, end=words[-1]['end'], text=text,
            words=[SimpleNamespace(**w, probability=.9) for w in words])
        engine = SimpleNamespace(transcribe=lambda *a, **kw: (iter([segment]), SimpleNamespace(language='zh')))
        with tempfile.TemporaryDirectory() as tmp, patch.dict('sys.modules', {'faster_whisper': SimpleNamespace(WhisperModel=lambda *a, **kw: engine)}):
            raw = p.transcribe('fixture.wav', tmp, max_width=12)
            initial = json.loads((Path(tmp)/'transcript.initial.json').read_text())
            self.assertEqual(len(raw['segments']), 1)
            self.assertEqual(''.join(c['text'] for c in initial['segments']), text)
            self.assertTrue(all(len(c['text']) <= 12 for c in initial['segments']))
            self.assertTrue((Path(tmp)/'subtitles.initial.srt').is_file())
            self.assertEqual(initial['subtitle_layout']['max_lines'], 1)
    def test_initial_lays_out_a_saved_transcript_once(self):
        text = '现在打开页面准备录音然后生成字幕再检查完整的字幕内容'
        words = self.words(text)
        data = {'audio': 'take.wav', 'language': 'zh', 'model': 'whisper-large-v3', 'words': words,
                'segments': [{'id': 1, 'start': 0, 'end': words[-1]['end'], 'text': text}], 'segmentation': 'asr-original'}
        with tempfile.TemporaryDirectory() as tmp:
            transcript = Path(tmp) / 'transcript.raw.json'
            transcript.write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')
            run = lambda: subprocess.run([sys.executable, str(SCRIPT), 'initial', '--transcript', str(transcript), ],
                                         capture_output=True, text=True)
            first = run()
            self.assertEqual(first.returncode, 0, first.stderr)
            initial = json.loads((Path(tmp) / 'transcript.initial.json').read_text())
            self.assertEqual(''.join(c['text'] for c in initial['segments']), text)
            self.assertEqual(json.loads((Path(tmp) / 'initial-layout-status.json').read_text())['status'], 'exported')
            self.assertTrue((Path(tmp) / 'subtitles.initial.srt').is_file())
            again = run()
            self.assertEqual(again.returncode, 1)
            self.assertIn('已存在', again.stderr)
    def test_raw_json_survives_failed_srt_export(self):
        word = SimpleNamespace(start=0, end=1, word='测试', probability=.9)
        engine = SimpleNamespace(transcribe=lambda *a, **kw: (iter([SimpleNamespace(start=0, end=1, text='测试', words=[word])]), SimpleNamespace(language='zh')))
        with tempfile.TemporaryDirectory() as tmp, patch.dict('sys.modules', {'faster_whisper': SimpleNamespace(WhisperModel=lambda *a, **kw: engine)}):
            with patch.object(p, 'srt', side_effect=ValueError('bad cue')):
                with self.assertRaises(ValueError): p.transcribe('fixture.wav', tmp)
            self.assertTrue((Path(tmp)/'transcript.raw.json').is_file())
    def test_subtitle_limits_require_real_timing(self):
        with self.assertRaises(ValueError):
            p.word_cues([{'word': '这是一段没有内部时间的超长识别结果', 'start': 0, 'end': 8}], max_width=10)
        with self.assertRaises(ValueError): p.word_cues(self.words('测试'), max_width=0)
        with self.assertRaises(ValueError): p.word_cues([{'word': '字', 'start': 0, 'end': 0}])
        with self.assertRaises(ValueError): p.auto_layout({'words': [], 'segments': [{'text': '测试'}]})
    @unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'FFmpeg required')
    def test_real_normalization_and_no_overwrite(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / 'source.wav'
            subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', str(source)], check=True)
            before = source.read_bytes()
            output = p.prepare(source, root / 'processed')
            metadata = json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-show_streams', '-of', 'json', str(output)]))
            self.assertEqual(metadata['streams'][0]['sample_rate'], '48000')
            self.assertEqual(metadata['streams'][0]['channels'], 1)
            self.assertEqual(before, source.read_bytes())
            with self.assertRaises(FileExistsError): p.prepare(source, root / 'processed')
    @unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'FFmpeg required')
    def test_normalization_preserves_quiet_to_speech_ratio(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / 'quiet-start.wav'
            samples = array.array('h', (round((.0008 if i < 3*48000 else .2) * 32767 * math.sin(2*math.pi*440*i/48000)) for i in range(8*48000)))
            with wave.open(str(source), 'wb') as audio:
                audio.setparams((1,2,48000,len(samples),'NONE','not compressed'))
                audio.writeframes(samples.tobytes())
            output = p.prepare(source, root/'processed')
            with wave.open(str(output)) as audio:
                result = array.array('h'); result.frombytes(audio.readframes(audio.getnframes()))
            def rms(values): return math.sqrt(sum(x*x for x in values)/len(values))
            gain_start = rms(result[12000:36000])/rms(samples[12000:36000])
            gain_speech = rms(result[4*48000:5*48000])/rms(samples[4*48000:5*48000])
            self.assertLess(abs(20*math.log10(gain_start/gain_speech)), .6)
            report = json.loads((root/'processed/processing.json').read_text())
            self.assertEqual(report['normalization']['engine'], 'ffmpeg-normalize')
            self.assertEqual(report['normalization']['mode'], 'linear')

    @unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'FFmpeg required')
    def test_optional_background_suppression_preserves_timing_and_reference(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); source = root/'source.wav'
            rate = 48000
            # Quiet background -> foreground -> quiet background, including a release transition.
            samples = array.array('h', (round((.008 if i < 2*rate or i >= 5*rate else .2) * 32767 * math.sin(2*math.pi*440*i/rate)) for i in range(8*rate)))
            with wave.open(str(source), 'wb') as audio:
                audio.setparams((1,2,rate,len(samples),'NONE','not compressed')); audio.writeframes(samples.tobytes())
            before = source.read_bytes()
            output = p.prepare(source, root/'processed', suppress_background=True)
            def read(path):
                with wave.open(str(path)) as audio:
                    values = array.array('h'); values.frombytes(audio.readframes(audio.getnframes()))
                    self.assertEqual(audio.getframerate(), rate)
                    return values
            ref = read(root/'processed/narration.before-suppression.wav')
            filtered = read(root/'processed/narration.suppressed.wav')
            final = read(output)
            self.assertEqual(source.read_bytes(), before)
            self.assertEqual(ref, samples)
            self.assertEqual(len(filtered), len(samples)); self.assertEqual(len(final), len(samples))
            def gain(a,b):
                return 10*math.log10(sum(v*v for v in b)/sum(v*v for v in a))
            quiet = gain(ref[rate//2:rate], filtered[rate//2:rate])
            loud = gain(ref[3*rate:4*rate], filtered[3*rate:4*rate])
            self.assertLess(quiet, -5); self.assertGreater(quiet, -16)
            self.assertLess(abs(loud), .2)
            self.assertLess(gain(ref[7*rate:8*rate],filtered[7*rate:8*rate]), -5)
            report = json.loads((root/'processed/processing.json').read_text())
            self.assertTrue(report['background_suppression']['enabled'])
            self.assertEqual(report['background_suppression']['review_status'], 'pending')
            self.assertEqual(report['normalization']['mode'], 'linear')
            with self.assertRaises(FileExistsError):
                p.prepare(source, root/'processed', suppress_background=True)

    def test_background_threshold_validation_precedes_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); source = root/'source.wav';source.write_bytes(b'not decoded')
            for value in (float('nan'), float('inf'), -90, 0):
                with self.assertRaises(ValueError):
                    p.prepare(source, root/'processed', suppress_background=True, background_threshold_db=value)
            self.assertFalse((root/'processed').exists())

    def test_srt_content(self):
        self.assertEqual(p.srt({'segments': [{'id': 1, 'start': 0, 'end': 1, 'text': '你好'}]}), '1\n00:00:00,000 --> 00:00:01,000\n你好\n')

if __name__ == '__main__': unittest.main()
