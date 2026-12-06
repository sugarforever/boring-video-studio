"""Stable segment identity, persistence and handoff contracts."""
from test_recorder import r
import unittest
import tempfile
from pathlib import Path
import json

class SegmentTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.script = self.root / 'input.txt'
        self.script.write_text('重复句\n重复句\n第三句')
        self.store = r.Store(self.root / 'session', self.script)
    def tearDown(self):
        self.tmp.cleanup()
    def edit(self, items):
        return self.store.edit_segments(self.store.data['revision'], items)
    def record(self, segment, complete=True):
        take = self.store.create('audio/webm', expected_script=self.store.state()['script'],
                    segment_id=segment['id'], revision=self.store.data['revision'])
        self.store.chunk(take['id'], 0, b'fixture')
        if complete: self.store.finalize(take['id'], 1)
        return take
    def test_edit_duplicate_insert_reorder_archive_restore_and_reload(self):
        a,b,c = self.store.data['segments']
        take = self.record(a)
        self.edit([b, {'text':'插入'}, {**a,'text':'改稿'}, c])
        self.assertEqual(self.store.data['segments'][2]['selected'],take['id'])
        self.assertIsNone(self.store.data['segments'][0]['selected'])
        self.assertEqual(take['text'],'重复句')
        self.edit([b,c])
        archived = next(s for s in self.store.data['segments'] if s['id']==a['id'])
        self.assertTrue(archived['archived'])
        self.edit([b,archived,c])
        reopened = r.Store(self.store.root,self.script)
        self.assertEqual(reopened.data['segments'][1]['selected'],take['id'])
        self.assertEqual((reopened.root/take['audio']).read_bytes(),b'fixture')
    def test_versions_selection_and_ordered_handoff_with_snapshot(self):
        a,b,c = self.store.data['segments']
        first=self.record(a); second=self.record(a)
        self.store.select_segment(a['id'],first['id'])
        self.record(b); self.record(c)
        self.edit([c,{**a,'text':'新稿'},b])
        self.store.ready_segments(self.store.data['revision'])
        handoff=json.loads((self.store.root/'handoff.json').read_text())
        self.assertEqual([x['segment'] for x in handoff['segments']],[c['id'],a['id'],b['id']])
        self.assertEqual(handoff['segments'][1]['take'],first['id'])
        self.assertTrue(handoff['segments'][1]['text_changed'])
        self.assertEqual(Path(handoff['segments'][1]['script']).read_text(),'重复句')
        self.store.select_segment(a['id'],second['id'])
        self.assertFalse((self.store.root/'handoff.json').exists())
    def test_interrupted_capture_edit_recovery_conflicts_and_missing_selection(self):
        a,b,c=self.store.data['segments']; take=self.record(a,False)
        self.edit([{**a,'text':'录音中改稿'},b,c])
        self.store=r.Store(self.store.root,self.script)
        with self.assertRaises(ValueError): self.store.finalize(take['id'],2)
        self.assertFalse(self.store.take(take['id'])['complete'])
        self.store.finalize(take['id'],1)
        self.assertEqual(self.store.take(take['id'])['text'],'重复句')
        with self.assertRaises(FileExistsError): self.store.edit_segments(0,[a])
        with self.assertRaisesRegex(ValueError, '每段'): self.store.ready_segments(self.store.data['revision'])
        with self.assertRaises(ValueError): self.store.select_segment(b['id'],take['id'])
    def test_segment_and_whole_selections_stay_apart(self):
        a,b,c=self.store.data['segments']
        whole=self.store.create('audio/webm',expected_script=self.store.state()['script'])
        self.store.chunk(whole['id'],0,b'whole'); self.store.finalize(whole['id'],1)
        segment=self.record(a)
        self.assertEqual(self.store.data['selected'],whole['id'])
        with self.assertRaises(ValueError): self.store.ready(segment['id'])
        self.store.ready(whole['id'])
        self.assertEqual(json.loads((self.store.root/'handoff.json').read_text())['take'],whole['id'])
    def test_reselecting_the_chosen_take_keeps_the_handoff_and_handoffs_name_their_mode(self):
        for segment in self.store.data['segments']: self.record(segment)
        a=self.store.data['segments'][0]
        self.store.ready_segments(self.store.data['revision'])
        self.assertEqual(self.store.data['mode'],'segments')
        self.store.select_segment(a['id'],a['selected'])
        self.assertEqual(self.store.data['status'],'ready')
        self.assertTrue((self.store.root/'handoff.json').exists())
        whole=self.store.create('audio/webm',expected_script=self.store.state()['script'])
        self.store.chunk(whole['id'],0,b'whole'); self.store.finalize(whole['id'],1); self.store.ready(whole['id'])
        self.assertEqual(self.store.data['mode'],'whole')
    def test_old_session_migrates_without_changing_whole_take(self):
        take=self.store.create('audio/webm',expected_script=self.store.state()['script'])
        self.store.chunk(take['id'],0,b'legacy'); self.store.finalize(take['id'],1)
        del self.store.data['segments']; del self.store.data['revision']; self.store.save()
        migrated=r.Store(self.store.root,self.script); migrated.ready(take['id'])
        self.assertEqual(json.loads((migrated.root/'handoff.json').read_text())['take'],take['id'])
        self.assertEqual(len(migrated.data['segments']),3)
    def test_external_revision_archives_identity_without_matching_duplicate_text(self):
        a=self.store.data['segments'][0]; take=self.record(a)
        self.store.update_script('重复句\n新句\n重复句')
        self.assertTrue(next(s for s in self.store.data['segments'] if s['id']==a['id'])['archived'])
        self.assertTrue(all(s['selected'] is None for s in self.store.data['segments'] if not s['archived']))
        self.assertEqual(self.store.take(take['id'])['text'],'重复句')

class SegmentProcessingTests(unittest.TestCase):
    def test_real_decode_join_provenance_and_stale_handoff(self):
        import importlib.util
        import wave
        import shutil
        from unittest.mock import patch
        if not shutil.which('ffmpeg'): self.skipTest('FFmpeg unavailable')
        spec=importlib.util.spec_from_file_location('processing',Path(__file__).resolve().parents[1]/'scripts/process_audio.py')
        p=importlib.util.module_from_spec(spec); spec.loader.exec_module(p)
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp); script=root/'input.txt'; script.write_text('A\nB')
            store=r.Store(root/'session',script)
            for index,segment in enumerate(store.data['segments']):
                take=store.create('audio/webm',expected_script=store.state()['script'],segment_id=segment['id'],revision=0)
                audio=root/f'{index}.wav'
                with wave.open(str(audio),'wb') as w:
                    w.setparams((1,2,48000,0,'NONE','not compressed')); w.writeframes(b'\0\0'*(4800*(index+1)))
                store.chunk(take['id'],0,audio.read_bytes()); store.finalize(take['id'],1)
            store.ready_segments(0)
            sources=[]
            def copy_audio(source,output,*args):
                sources.append(Path(source))
                output.mkdir(exist_ok=True); target=output/'narration.wav'; shutil.copyfile(source,target); return target
            out=root/'output'
            with patch.object(p,'prepare',side_effect=copy_audio):
                target=p.prepare_session(store.root,out)
            with wave.open(str(target),'rb') as w: self.assertEqual(w.getnframes(),14400)
            provenance=json.loads((out/'segments.json').read_text())['segments']
            self.assertEqual([(s['start'],s['end']) for s in provenance],[(0,.1),(.1,.3)])
            self.assertEqual((out/'script.recorded.txt').read_text(),'A\n\nB')
            # The joined audio that processing.json names as its source stays beside the output.
            self.assertEqual(sources,[out/'segments.joined.wav'])
            self.assertTrue(sources[0].is_file())
            with patch.object(p,'prepare',side_effect=copy_audio), self.assertRaises(FileExistsError):
                p.prepare_session(store.root,out)
            state=json.loads(store.manifest.read_text()); state['revision']=1; store.manifest.write_text(json.dumps(state))
            with self.assertRaises(ValueError): p.prepare_session(store.root,root/'stale')
