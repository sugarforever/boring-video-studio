import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / 'scripts' / 'recorder.py'
spec = importlib.util.spec_from_file_location('recorder', SCRIPT)
r = importlib.util.module_from_spec(spec)
spec.loader.exec_module(r)

NARRATION = '''---
source: BEATS.md
artifact_digest: sha256:abc
---

<!-- review note
spanning lines -->
# Episode

## B01 — Opening

<a id="b01-p01"></a>
This is **bold**, *italic*, __strong__, _em_, ~~gone~~ and `code`.

<a id="b01-p02"></a>
See [the docs](https://example.com) and ![chart](chart.png)<br>
第二行接着说。

## B02 — Lists

<a id="b02-p01"></a>
- First item with snake_case_name
1. Numbered item

> Quoted line without anchor

| Column | Value |
| --- | --- |
| a | b |

```python
print("skip")
```

---

## Open checks

- Pronunciation of foo?
'''


class MarkdownScriptTests(unittest.TestCase):
    def test_strips_markdown_and_keeps_anchors(self):
        plain, anchors = r.markdown_to_plain(NARRATION)
        self.assertEqual(plain.split('\n\n'), [
            'This is bold, italic, strong, em, gone and code.',
            'See the docs and 第二行接着说。',
            'First item with snake_case_name',
            'Numbered item',
            'Quoted line without anchor',
        ])
        self.assertEqual(anchors, ['b01-p01', 'b01-p02', 'b02-p01', None, None])
        for token in ('#', '*', '[', '](', '<', '|', '`', '---', 'sha256', 'Open checks', 'Pronunciation'):
            self.assertNotIn(token, plain)

    def test_session_gets_plain_script_map_and_markdown_option(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / 'NARRATION.md'
            source.write_text(NARRATION, encoding='utf-8')
            store = r.Store(root / 'plain', source)
            self.assertEqual(store.state()['script'], r.markdown_to_plain(NARRATION)[0])
            self.assertEqual(len(store.data['segments']), 5)
            mapping = json.loads((store.root / 'script-map.json').read_text(encoding='utf-8'))
            self.assertEqual(mapping[1], {'line': 2, 'anchor': 'b01-p02', 'text': 'See the docs and 第二行接着说。'})

            source.write_text('<a id="b01-p01"></a>\n**New** draft.\n', encoding='utf-8')
            store.update_script(*r.read_script(source))
            self.assertEqual(store.state()['script'], 'New draft.')
            self.assertEqual(json.loads((store.root / 'script-map.json').read_text())[0]['anchor'], 'b01-p01')

            raw = r.Store(root / 'raw', source, 'markdown')
            self.assertEqual(raw.state()['script'], source.read_text(encoding='utf-8'))
            self.assertFalse((raw.root / 'script-map.json').exists())

    def test_text_files_are_unchanged(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / 'draft.txt'
            source.write_text('# not a heading in txt *as is*', encoding='utf-8')
            self.assertEqual(r.read_script(source), ('# not a heading in txt *as is*', None))


if __name__ == '__main__':
    unittest.main()
