"""cut-project.json helper: init, sync and the checks the app also runs."""
import json
import shutil
import sys
import tempfile
import unittest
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


if __name__ == "__main__":
    unittest.main()
