"""cut-project.json helper: init, sync, render and the checks the app also runs."""
import json
import shutil
import sys
import tempfile
import unittest
import wave
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "scripts"))
import cut_project as cp  # noqa: E402

FIXTURE = HERE.parents[3] / "app" / "tests" / "fixtures" / "cut-project"


class CutProjectTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.project = Path(self.tmp.name) / "cut"
        shutil.copytree(FIXTURE, self.project)

    def tearDown(self):
        self.tmp.cleanup()

    def manifest(self):
        return json.loads((self.project / cp.MANIFEST).read_text())

    def write(self, data):
        (self.project / cp.MANIFEST).write_text(json.dumps(data))

    def test_fixture_conforms(self):
        self.assertEqual(cp.check(self.project), ([], []))

    def test_init_never_overwrites(self):
        fresh = Path(self.tmp.name) / "fresh"
        data = cp.init(fresh, "Draft", 1080, 1920, 30)
        self.assertEqual(data["format"], {"width": 1080, "height": 1920, "fps": 30})
        self.assertEqual(cp.check(fresh), ([], []))
        data["title"] = "Kept"
        cp.save(fresh, data)
        self.assertEqual(cp.init(fresh, "Other", 1920, 1080, 30)["title"], "Kept")

    def test_sync_resolves_reference_starts_and_adds_hosts(self):
        data = self.manifest()
        data["scenes"] = [dict(data["scenes"][0], startSeconds=1, durationSeconds=2, status="planned")]
        self.write(data)
        cp.sync(self.project)
        scenes = {s["id"]: s for s in self.manifest()["scenes"]}
        self.assertEqual((scenes["s01"]["startSeconds"], scenes["s01"]["durationSeconds"]), (0, 4))
        self.assertEqual(scenes["s01"]["status"], "built")
        # s02 starts at "s01" (when s01 ends) and was not listed before.
        self.assertEqual((scenes["s02"]["startSeconds"], scenes["s02"]["durationSeconds"]), (4, 6))
        self.assertEqual(cp.check(self.project)[0], [])

    def test_timing_drift_and_missing_files_are_errors(self):
        data = self.manifest()
        data["scenes"][1]["startSeconds"] = 5
        data["exports"] = [{"path": "renders/missing.mp4", "kind": "review"}]
        data["scenes"][0]["proofs"] = ["../outside.png"]
        self.write(data)
        errors, _ = cp.check(self.project)
        self.assertTrue(any("s02 startSeconds" in e for e in errors), errors)
        self.assertTrue(any("missing.mp4 does not exist" in e for e in errors), errors)
        self.assertTrue(any("inside the project" in e for e in errors), errors)

    def test_unknown_extract_source_and_bad_palette(self):
        data = self.manifest()
        data["scenes"][1]["extracts"][0]["sourceId"] = "nope"
        data["theme"]["palette"].append({"hex": "red"})
        self.write(data)
        errors, _ = cp.check(self.project)
        self.assertTrue(any("unknown source" in e for e in errors), errors)
        self.assertTrue(any("#rrggbb" in e for e in errors), errors)

    def test_built_scene_without_host(self):
        data = self.manifest()
        data["scenes"].append({"id": "s03", "title": "Later", "status": "built"})
        self.write(data)
        errors, _ = cp.check(self.project)
        self.assertTrue(any("s03 is built" in e for e in errors), errors)

    def test_views_are_rendered_from_the_record_and_never_edited(self):
        # The fixture's views are the golden copies the app's renderer must match.
        for name, text in cp.render_views(self.manifest()).items():
            self.assertEqual((self.project / name).read_text(encoding="utf-8"), text)
        narration = self.project / "NARRATION.md"
        narration.write_text(narration.read_text().replace("slowest", "fastest"))
        errors, _ = cp.check(self.project)
        self.assertIn("NARRATION.md differs from cut-project.json; edit cut-project.json and run cut_project.py render", errors)
        # Changing the record is the only edit; render brings the view back in line.
        data = self.manifest()
        data["scenes"][0]["narration"] = "Every job waited."
        self.write(data)
        self.assertEqual(cp.render(self.project), ["NARRATION.md"])
        self.assertEqual(cp.check(self.project), ([], []))
        self.assertIn("Every job waited.", narration.read_text())

    def test_sync_rerenders_timing_and_missing_views_are_errors(self):
        # A timing change made in the composition reaches the views through sync.
        entry = self.project / "index.html"
        entry.write_text(entry.read_text().replace('data-duration="6"', 'data-duration="5.5"', 1))
        self.assertEqual(cp.sync(self.project), ["s02 durationSeconds -> 5.5", "rendered CUTLIST.md"])
        self.assertIn("0:04.0–0:09.5 (5.5 s)", (self.project / "CUTLIST.md").read_text())
        self.assertEqual(cp.check(self.project), ([], []))
        (self.project / "CUTLIST.md").unlink()
        self.assertIn("CUTLIST.md is missing; run cut_project.py render", cp.check(self.project)[0])

    def test_view_format(self):
        self.assertEqual([cp.clock(v) for v in (0, 4, 812.2, 59.96, 3725.55)], ["0:00.0", "0:04.0", "13:32.2", "1:00.0", "1:02:05.6"])
        views = cp.render_views({"title": "Empty", "scenes": []})
        self.assertTrue(views["CUTLIST.md"].endswith("# Cut list: Empty\n\n_No scenes planned yet._\n"))

    def tone(self, name, seconds):
        path = self.project / name
        path.parent.mkdir(exist_ok=True)
        with wave.open(str(path), "wb") as out:
            out.setnchannels(1)
            out.setsampwidth(2)
            out.setframerate(8000)
            out.writeframes(b"\0\0" * int(8000 * seconds))
        return path

    def test_voiceover_is_measured_against_its_file_and_scene(self):
        self.tone("audio/s01.wav", 3.5)
        data = self.manifest()
        data["scenes"][0]["voiceover"] = {"path": "audio/s01.wav", "durationSeconds": 3.5}
        self.write(data)
        cp.render(self.project)
        self.assertEqual(cp.check(self.project), ([], []))
        self.assertIn("- Voiceover: audio/s01.wav (3.5 s)", (self.project / "CUTLIST.md").read_text())

        data["scenes"][0]["voiceover"]["durationSeconds"] = 3.0
        data["scenes"][1]["voiceover"] = {"path": "audio/missing.wav", "durationSeconds": 2}
        self.write(data)
        cp.render(self.project)
        errors, _ = cp.check(self.project)
        self.assertIn("scene s01 voiceover declares 3s but audio/s01.wav is 3.50s", errors)
        self.assertIn("scene s02 voiceover audio/missing.wav does not exist", errors)

        self.tone("audio/s01.wav", 5)
        data["scenes"][0]["voiceover"] = {"path": "audio/s01.wav", "durationSeconds": 5}
        del data["scenes"][1]["voiceover"]
        self.write(data)
        cp.render(self.project)
        self.assertEqual(cp.check(self.project), ([], ["scene s01 voiceover (5s) runs past the scene (4s)"]))

    def test_theme_must_name_what_the_composition_uses(self):
        data = self.manifest()
        data["theme"]["palette"].append({"name": "alert", "hex": "#FF0000"})
        data["theme"]["typography"].append({"role": "mono", "family": "JetBrains Mono"})
        self.write(data)
        self.assertEqual(
            cp.check(self.project)[1],
            ["palette alert #ff0000 is not used in the composition", "typeface JetBrains Mono is not used in the composition"],
        )


if __name__ == "__main__":
    unittest.main()
