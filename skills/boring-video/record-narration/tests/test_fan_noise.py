import argparse
import importlib.util
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import fan_noise as fan
from edit_audio import edit


class FanNoiseTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.args = argparse.Namespace(original=root / 'original.wav', audio=root / 'edited.wav',
                                       edit_report=root / 'report.json', output=root / 'new',
                                       region=[(.25, 1.5), (1.7, 1.85)], dry_mix=.06)
        self.raw = np.random.default_rng(42).integers(-6000, 6000, 3 * fan.RATE, dtype=np.int16)
        self.old = fan.remap(self.raw, [(0, fan.RATE), (2 * fan.RATE, 3 * fan.RATE)], 1200)
        fan.write(self.args.original, self.raw)
        fan.write(self.args.audio, self.old)
        cuts = [dict(start=1, end=2)]
        self.report = dict(audio=str(self.args.audio), duration_before=3, duration_after=2,
                           kept=fan.keep_ranges(cuts, 3), cuts=cuts, join_fade_seconds=.005)
        self.args.edit_report.write_text(json.dumps(self.report))

    def test_patch_and_previews(self):
        def fake_filter(raw):
            np.testing.assert_array_equal(raw, self.raw)
            return np.pad(raw.astype('f') / 2, (960, fan.MAX_DELAY - 960))

        with patch.object(fan, 'denoise', fake_filter):
            fan.repair(self.args)
        out = self.args.output
        report = json.loads((out / 'fan-report.json').read_text())
        self.assertEqual(report['status'], 'awaiting_audio_approval')
        self.assertEqual(report['settings']['delay_samples'], 960)
        self.assertEqual(report['settings']['baseline_delay_samples'], 1200)
        self.assertAlmostEqual(report['settings']['region_gains'][0]['wet_gain'], 2)
        result = fan.read(out / 'narration.edited.wav')
        self.assertEqual(len(result), len(self.old))
        # With a pure attenuation and delay, only the recreated join fades differ.
        np.testing.assert_array_equal(result[:47760], self.old[:47760])
        np.testing.assert_array_equal(result[48240:], self.old[48240:])
        self.assertEqual(tuple(result[47999:48001]), (0, 0))
        for index, (a, b) in enumerate(self.args.region, 1):
            region = slice(round(a * fan.RATE), round(b * fan.RATE))
            for label, track in [('before', self.old), ('after', result)]:
                np.testing.assert_array_equal(fan.read(out / 'ab' / f'{index}-{label}.wav'), track[region])
        with self.assertRaises(FileExistsError):
            fan.repair(self.args)

    def test_region_gains_and_quiet_fallback(self):
        old = self.raw.astype('f')
        old[2 * fan.RATE:] = 0
        wet = old.copy()
        wet[:fan.RATE] /= 4
        wet[fan.RATE:2 * fan.RATE] /= 2
        ranges = [(i * fan.RATE, (i + 1) * fan.RATE) for i in range(3)]
        expected = fan.speech_gains(old, wet, old)
        gains = fan.match_regions(old, wet, old, ranges, .06)
        self.assertEqual([g['wet_gain'] for g in gains], [4, 2, expected[0]])
        self.assertEqual(gains[-1]['gain_source'], 'track')
        np.testing.assert_allclose(wet, old, atol=.001)

    @unittest.skipUnless(shutil.which('ffmpeg'), 'FFmpeg needed for edit export')
    def test_real_edit_join(self):
        audio = edit(self.args.original, self.report['cuts'], self.args.output)
        old = fan.read(audio)
        report = json.loads(audio.with_name('edit-report.json').read_text())
        spans, fade = fan.mapping(report, audio, len(self.raw), len(old))
        with patch.object(fan, 'denoise', return_value=np.pad(self.raw.astype('f'), (960, 960))):
            restored, _ = fan.restore(self.raw, old, spans, fade, 0, [(0, fan.RATE // 2)])
        # Allow one fade step for FFmpeg's endpoint convention.
        np.testing.assert_allclose(restored, old, atol=6000 / fade + 1)

    def test_crossfade_and_untouched_samples(self):
        with patch.object(fan, 'restore', return_value=(np.zeros(len(self.old)), {})):
            fan.repair(self.args)
        result = fan.read(self.args.output / 'narration.edited.wav')
        expected = self.old.copy()
        for start, end in self.args.region:
            a, b = round(start * fan.RATE), round(end * fan.RATE)
            self.assertEqual(result[a], self.old[a])
            self.assertEqual(result[b - 1], self.old[b - 1])
            self.assertEqual(result[(a + b) // 2], 0)
            expected[a:b] = result[a:b]
        np.testing.assert_array_equal(result, expected)

    def test_scan_tail_and_paired_metrics(self):
        data = np.full(11 * fan.RATE + 1, 200, dtype=np.int16)
        data[10 * fan.RATE:] = 2000
        scan = fan.scan(data)
        self.assertEqual(scan[-1]['end'], len(data) / fan.RATE)
        self.assertAlmostEqual(scan[1]['before']['quiet_dbfs'] - scan[0]['before']['quiet_dbfs'], 20)
        pair = fan.compare(data, data[::-1])
        self.assertLess(pair['after']['speech_dbfs'], pair['before']['speech_dbfs'] - 19)

    def test_reject_bad_inputs_before_output(self):
        for region in [[(-1, 1)], [(1, 3)], [(0, 1), (.5, 1.5)], [(0, .01)]]:
            with self.subTest(region=region), self.assertRaises(ValueError):
                fan.repair(argparse.Namespace(**{**vars(self.args), 'region': region}))
        self.report['kept'][1]['output_start'] = .9
        self.args.edit_report.write_text(json.dumps(self.report))
        with self.assertRaisesRegex(ValueError, 'mapping'):
            fan.repair(self.args)
        self.assertFalse(self.args.output.exists())

    def test_reject_uncertain_delay_and_clipping(self):
        with self.assertRaises(ValueError):
            fan.align(self.raw, np.zeros(len(self.raw) + fan.MAX_DELAY))
        with patch.object(fan, 'restore', return_value=(np.full(len(self.old), 40000.), {})):
            with self.assertRaisesRegex(ValueError, 'clipping'):
                fan.repair(self.args)
        self.assertFalse(self.args.output.exists())

    @unittest.skipUnless(importlib.util.find_spec('pyrnnoise'), 'optional RNNoise engine')
    def test_native_engine_flushes_partial_frame_and_resets_state(self):
        raw = self.raw[:fan.RATE + 17]
        wet = fan.denoise(raw)
        self.assertGreaterEqual(len(wet), len(raw) + fan.MAX_DELAY)
        self.assertTrue(np.isfinite(wet).all())
        self.assertGreater(np.max(np.abs(wet)), 0)
        np.testing.assert_array_equal(wet, fan.denoise(raw))

    def test_uncut(self):
        self.assertEqual(fan.mapping(None, self.args.audio, 1024, 1024), ([(0, 1024)], 0))
        with self.assertRaises(ValueError):
            fan.mapping(None, self.args.audio, 1024, 1023)
        self.assertEqual(fan.baseline_delay(self.raw, self.raw), 0)


if __name__ == '__main__':
    unittest.main()
