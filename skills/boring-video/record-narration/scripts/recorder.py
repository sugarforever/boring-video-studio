#!/usr/bin/env python3
"""Local teleprompter/recorder. Standard library only; bind to loopback."""
import argparse
import json
import os
from pathlib import Path
import re
import secrets
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse
import uuid
import webbrowser
import urllib.request
import urllib.error

ASSETS = Path(__file__).resolve().parents[1] / 'assets'
MIMES = {'audio/webm': '.webm', 'audio/mp4': '.m4a', 'audio/ogg': '.ogg', 'video/webm': '.webm', 'video/mp4': '.mp4'}
MAX_CHUNK = 32 * 1024 * 1024


def atomic(path, data):
    tmp = path.with_suffix(path.suffix + '.tmp')
    with tmp.open('wb') as file:
        file.write(data)
        file.flush()
        os.fsync(file.fileno())
    tmp.replace(path)


ANCHOR = re.compile(r'<a\s+(?:id|name)=["\']([^"\']+)["\'][^>]*>\s*(?:</a>)?', re.I)
INLINE = [(re.compile(r'!\[[^\]]*\]\([^)]*\)'), ''),               # images
          (re.compile(r'\[([^\]]*)\]\([^)]*\)'), r'\1'),            # links
          (re.compile(r'\[([^\]]*)\]\[[^\]]*\]'), r'\1'),          # reference links
          (re.compile(r'`([^`]*)`'), r'\1'),
          (re.compile(r'(\*\*|__|~~)(.+?)\1'), r'\2'),
          (re.compile(r'(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\w)'), r'\1'),
          (re.compile(r'(?<!\w)_(?!\s)(.+?)(?<!\s)_(?!\w)'), r'\1'),
          (re.compile(r'</?[A-Za-z][^>]*>'), '')]


def markdown_to_plain(markdown):
    """Return reading text (one paragraph per line) and each line's paragraph anchor."""
    text = re.sub(r'<!--.*?-->', '', markdown, flags=re.S)
    text = re.sub(r'\A---\n.*?\n---[ \t]*(\n|\Z)', '', text, flags=re.S)
    paragraphs, anchors, current, anchor, fence, skip = [], [], [], None, False, False

    def flush():
        nonlocal current, anchor
        if current:
            line = current[0]
            for part in current[1:]:
                line += ('' if ord(line[-1]) > 127 and ord(part[0]) > 127 else ' ') + part
            paragraphs.append(line)
            anchors.append(anchor)
            anchor = None
        current = []

    for raw in text.splitlines():
        line = raw.strip()
        if line.startswith(('```', '~~~')):
            flush()
            fence = not fence
            continue
        heading = re.match(r'#{1,6}\s+(.*)', line)
        if fence or heading or not line or line.startswith('|') or re.fullmatch(r'([-*_]\s*){3,}', line):
            flush()
            if heading:  # headings are structure; to-narration's Open checks are not speech
                skip = heading[1].strip().lower() == 'open checks'
            continue
        if skip:
            continue
        found = ANCHOR.search(line)
        if found:
            flush()
            anchor = found[1]
            line = ANCHOR.sub('', line).strip()
        if re.match(r'([-*+]|\d+[.)])\s', line):
            flush()  # one list item per line
        line = re.sub(r'^(>\s*)+|^([-*+]|\d+[.)])\s+', '', line)
        for pattern, repl in INLINE:
            line = pattern.sub(repl, line)
        line = re.sub(r'\s+', ' ', line).strip()
        if line:
            current.append(line)
    flush()
    return '\n\n'.join(paragraphs), anchors


def read_script(path, fmt='text'):
    """Read a script; .md files become reading text unless fmt is 'markdown'."""
    text = Path(path).read_text(encoding='utf-8-sig')
    if fmt == 'markdown' or Path(path).suffix.lower() not in ('.md', '.markdown'):
        return text, None
    return markdown_to_plain(text)


class Store:
    def __init__(self, root, script, fmt='text'):
        self.root = Path(root).resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.manifest = self.root / 'session.json'
        if not self.manifest.exists():
            text, anchors = read_script(script, fmt)
            if not text.strip():
                raise ValueError('口播稿为空')
            atomic(self.root / 'script.txt', text.encode('utf-8'))
            self.write_map(anchors)
            self.data = {'version': 1, 'status': 'idle', 'takes': [], 'selected': None}
            self.save()
        else:
            self.data = json.loads(self.manifest.read_text(encoding='utf-8'))
        self.ensure_segments()

    def write_map(self, anchors):
        """script-map.json pairs each non-empty script.txt line with its Markdown paragraph anchor."""
        target = self.root / 'script-map.json'
        if anchors is None:
            target.unlink(missing_ok=True)
            return
        lines = [line.strip() for line in (self.root / 'script.txt').read_text(encoding='utf-8').splitlines() if line.strip()]
        atomic(target, json.dumps([{'line': i + 1, 'anchor': a, 'text': t} for i, (a, t) in enumerate(zip(anchors, lines))],
                                  ensure_ascii=False, indent=2).encode())

    def invalidate(self):
        self.data['status'] = 'idle'
        self.data.pop('audio', None)
        (self.root / 'handoff.json').unlink(missing_ok=True)

    def ensure_segments(self):
        if 'segments' not in self.data:
            text = (self.root / 'script.txt').read_text(encoding='utf-8')
            self.data['segments'] = [self.new_segment(line) for line in text.splitlines() if line.strip()]
            self.data['revision'] = 0
            self.save()

    @staticmethod
    def new_segment(text):
        return {'id': uuid.uuid4().hex, 'text': text.strip(), 'selected': None, 'archived': False}

    def edit_segments(self, revision, segments):
        with self.lock:
            self.ensure_segments()
            if revision != self.data['revision']:
                raise FileExistsError('片段已更新，请刷新后重试')
            if not isinstance(segments, list) or not segments:
                raise ValueError('至少保留一段')
            old = {s['id']: s for s in self.data['segments']}
            result, seen = [], set()
            for item in segments:
                text, sid = item['text'], item.get('id')
                if not isinstance(text, str) or not text.strip() or sid in seen:
                    raise ValueError('片段内容或标识无效')
                if sid:
                    if sid not in old:
                        raise ValueError('未知片段')
                    seen.add(sid)
                    segment = {**old[sid], 'text': text.strip(), 'archived': False}
                else:
                    segment = self.new_segment(text)
                result.append(segment)
            result.extend({**s, 'archived': True} for s in old.values() if s['id'] not in seen)
            self.data['segments'] = result
            self.data['revision'] += 1
            self.invalidate()
            atomic(self.root / 'script.txt', ('\n\n'.join(s['text'] for s in result if not s['archived'])).encode())
            self.save()
            return self.state()

    def select_segment(self, sid, take_id):
        with self.lock:
            segment = next(s for s in self.data['segments'] if s['id'] == sid)
            take = self.take(take_id)
            if not take['complete'] or take.get('segment') != sid:
                raise ValueError('请选择本段的完整录音')
            if segment['selected'] != take_id:
                segment['selected'] = take_id
                self.invalidate()
                self.save()
            return {'selected': take_id}

    def ready_segments(self, revision):
        with self.lock:
            self.ensure_segments()
            if revision != self.data['revision']:
                raise FileExistsError('片段已更新，请刷新后重试')
            items = []
            for segment in self.data['segments']:
                if segment['archived']:
                    continue
                if not segment['selected']:
                    raise ValueError('每段都需要选择完整录音')
                take = self.take(segment['selected'])
                if not take['complete'] or take.get('segment') != segment['id']:
                    raise ValueError('每段都需要选择完整录音')
                items.append({'segment': segment['id'], 'take': take['id'],
                              'audio': str(self.root / take['audio']),
                              'script': str(self.root / 'takes' / take['id'] / 'script.txt'),
                              'recorded_text': take['text'], 'current_text': segment['text'],
                              'text_changed': take['text'] != segment['text']})
            if not items:
                raise ValueError('没有可交接片段')
            atomic(self.root / 'handoff.json', json.dumps({'mode': 'segments', 'revision': revision,
                   'text_source': 'recorded_text', 'segments': items}, ensure_ascii=False, indent=2).encode())
            self.data['status'] = 'ready'
            self.data['mode'] = 'segments'
            self.save()
            return {'status': 'ready'}

    def update_script(self, text, anchors=None):
        if not isinstance(text, str) or not text.strip():
            raise ValueError('口播稿为空')
        with self.lock:
            old = (self.root / 'script.txt').read_text(encoding='utf-8')
            if text == old:
                self.write_map(anchors)
                return {'changed': False}
            if any(not take['complete'] and not take.get('abandoned') for take in self.data['takes']):
                raise ValueError('请先完成或恢复未完成的录音，再更新口播稿')
            # Backfill snapshots for recordings made before per-take scripts.
            for take in self.data['takes']:
                target = self.root / 'takes' / take['id'] / 'script.txt'
                if not target.exists():
                    atomic(target, old.encode('utf-8'))
            self.ensure_segments()
            self.data['segments'] = [self.new_segment(line) for line in text.splitlines() if line.strip()] + [
                {**s, 'archived': True} for s in self.data['segments']]
            self.data['revision'] += 1
            atomic(self.root / 'script.txt', text.encode('utf-8'))
            self.write_map(anchors)
            self.data.update(status='idle', selected=None)
            self.data.pop('audio', None)
            (self.root / 'handoff.json').unlink(missing_ok=True)
            self.save()
            return {'changed': True}

    def save(self):
        atomic(self.manifest, json.dumps(self.data, ensure_ascii=False, indent=2).encode())

    def state(self):
        with self.lock:
            result = json.loads(json.dumps(self.data))
            result['session'] = str(self.root)
            result['script'] = (self.root / 'script.txt').read_text(encoding='utf-8')
            for take in result['takes']:
                take['chunks'] = len(list((self.root / 'takes' / take['id']).glob('*.chunk')))
            return result

    def take(self, take_id):
        return next(t for t in self.data['takes'] if t['id'] == take_id)

    def create(self, mime, capture=None, expected_script=None, segment_id=None, revision=None):
        if capture is not None and not isinstance(capture, dict):
            raise ValueError('无效的录音设备设置')
        base = mime.split(';')[0]
        if base not in MIMES:
            raise ValueError('不支持的录音格式')
        with self.lock:
            current_script = (self.root / 'script.txt').read_text(encoding='utf-8')
            if expected_script != current_script:
                raise FileExistsError('口播稿已更新，请确认新稿后重新开始录音')
            segment = None
            if segment_id:
                segment = next(s for s in self.data['segments'] if s['id'] == segment_id and not s['archived'])
                if revision != self.data['revision']:
                    raise FileExistsError('片段已更新，请刷新后重试')
                current_script = segment['text']
            take = {'id': uuid.uuid4().hex, 'mime': mime, 'complete': False,
                    'capture': {key: value for key, value in (capture or {}).items()
                                if key in ('sampleRate', 'channelCount', 'echoCancellation', 'noiseSuppression', 'autoGainControl', 'width', 'height', 'frameRate')}}
            if segment:
                take.update(segment=segment_id, text=current_script)
            (self.root / 'takes' / take['id']).mkdir(parents=True)
            atomic(self.root / 'takes' / take['id'] / 'script.txt',
                   current_script.encode('utf-8'))
            self.data['takes'].append(take)
            self.data['status'] = 'recording'
            self.data.pop('audio', None)
            (self.root / 'handoff.json').unlink(missing_ok=True)
            self.save()
            return take

    def abandon(self, take_id):
        with self.lock:
            take = self.take(take_id)
            if take['complete']:
                raise ValueError('完整录音无需放弃，请保留并选择需要的版本')
            take['abandoned'] = True
            if self.data['status'] == 'recording' and not any(
                    not t['complete'] and not t.get('abandoned') for t in self.data['takes']):
                self.data['status'] = 'idle'
            self.save()
            return {'status': 'abandoned'}

    def chunk(self, take_id, index, data):
        with self.lock:
            take = self.take(take_id)
            if take['complete'] or take.get('abandoned') or not 0 <= index < 100000 or not data:
                raise ValueError('无效的音频块')
            path = self.root / 'takes' / take_id / f'{index:06d}.chunk'
            if path.exists():
                if path.read_bytes() != data:
                    raise FileExistsError('音频块内容冲突')
            else:
                atomic(path, data)
            return {'saved': index}

    def finalize(self, take_id, count):
        with self.lock:
            take = self.take(take_id)
            if take.get('abandoned'):
                raise ValueError('该版本已放弃，保存的文件仍保留')
            if take['complete']:
                return take
            directory = self.root / 'takes' / take_id
            chunks = sorted(directory.glob('*.chunk'))
            if count < 1 or count != len(chunks) or any(p.name != f'{i:06d}.chunk' for i, p in enumerate(chunks)):
                raise ValueError('录音块不完整，请重试保存或恢复已保存的录音')
            target = directory / ('original' + MIMES[take['mime'].split(';')[0]])
            temp = target.with_suffix('.tmp')
            with temp.open('wb') as output:
                for chunk in chunks:
                    with chunk.open('rb') as source:
                        while block := source.read(1024 * 1024):
                            output.write(block)
                output.flush()
                os.fsync(output.fileno())
            temp.replace(target)
            take.update(complete=True, audio=str(target.relative_to(self.root)))
            if take['mime'].startswith('video/'):
                take['video'] = take['audio']
            if take.get('segment'):
                next(s for s in self.data['segments'] if s['id'] == take['segment'])['selected'] = take_id
            else:
                self.data['selected'] = take_id
            self.data['status'] = 'recorded'
            self.save()
            return take

    def ready(self, take_id):
        with self.lock:
            take = self.take(take_id)
            if not take['complete']:
                raise ValueError('请先完成录音保存')
            if take.get('segment'):
                raise ValueError('分段录音请按段落顺序交接')
            self.data.update(status='ready', mode='whole', selected=take_id, audio=take['audio'])
            self.save()
            atomic(self.root / 'handoff.json', json.dumps({
                'script': str(self.root / 'takes' / take_id / 'script.txt'
                              if (self.root / 'takes' / take_id / 'script.txt').exists()
                              else self.root / 'script.txt'),
                'audio': str(self.root / take['audio']), 'take': take_id,
                **({'video': str(self.root / take['video'])} if take.get('video') else {}),
            }, ensure_ascii=False, indent=2).encode())
            return {'status': 'ready'}


def make_server(store, port=8765):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def respond(self, value, status=200, mime='application/json'):
            payload = json.dumps(value, ensure_ascii=False).encode() if mime == 'application/json' else value
            self.send_response(status)
            self.send_header('Content-Type', mime)
            self.send_header('Content-Length', str(len(payload)))
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.send_header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; frame-ancestors 'none'")
            self.end_headers()
            self.wfile.write(payload)

        def authorized(self):
            host = self.headers.get('Host')
            expected = f'127.0.0.1:{self.server.server_port}'
            origin = self.headers.get('Origin')
            return (host == expected and (not origin or origin == f'http://{expected}')
                    and secrets.compare_digest(self.headers.get('X-Recorder-Token', ''), self.server.token))

        def do_GET(self):
            path = urlparse(self.path).path
            static = {'/': ('index.html', 'text/html; charset=utf-8'), '/recorder.js': ('recorder.js', 'text/javascript'),
                      '/ui.css': ('ui.css', 'text/css; charset=utf-8'),
                      '/ui.js': ('ui.js', 'text/javascript'),
                      '/camera-monitor.js': ('camera-monitor.js', 'text/javascript'),
                      '/vendor/wavesurfer.min.js': ('vendor/wavesurfer.min.js', 'text/javascript'),
                      '/vendor/regions.min.js': ('vendor/regions.min.js', 'text/javascript')}
            if path in static:
                # UI token is supplied in the URL fragment; never embedded in a public response.
                if self.headers.get('Host') != f'127.0.0.1:{self.server.server_port}':
                    return self.respond({'error': 'Invalid host'}, 403)
                name, mime = static[path]
                return self.respond((ASSETS / name).read_bytes(), mime=mime)
            if not self.authorized():
                return self.respond({'error': 'Unauthorized'}, 403)
            if path == '/api/state':
                return self.respond(store.state())
            match = re.fullmatch(r'/api/takes/([a-f0-9]{32})/audio', path)
            if match:
                try:
                    take = store.take(match[1])
                    return self.respond((store.root / take['audio']).read_bytes(), mime=take['mime'])
                except (StopIteration, KeyError, OSError):
                    pass
            self.respond({'error': 'Not found'}, 404)

        def do_POST(self):
            if not self.authorized():
                return self.respond({'error': 'Unauthorized'}, 403)
            try:
                length = int(self.headers.get('Content-Length', '0'))
                if not 0 < length <= MAX_CHUNK:
                    return self.respond({'error': 'Invalid body size'}, 413)
                raw = self.rfile.read(length)
                path = urlparse(self.path).path
                match = re.fullmatch(r'/api/takes/([a-f0-9]{32})/chunks/(\d{1,6})', path)
                if match:
                    return self.respond(store.chunk(match[1], int(match[2]), raw))
                body = json.loads(raw)
                if path == '/api/script':
                    return self.respond(store.update_script(body['text'], body.get('anchors')))
                if path == '/api/segments':
                    return self.respond(store.edit_segments(body['revision'], body['segments']))
                if path == '/api/segments/select':
                    return self.respond(store.select_segment(body['segment'], body['take']))
                if path == '/api/segments/ready':
                    return self.respond(store.ready_segments(body['revision']))
                if path == '/api/takes':
                    return self.respond(store.create(body['mime'], body.get('capture'), body.get('script'), body.get('segment'), body.get('revision')))
                if path == '/api/ready':
                    return self.respond(store.ready(body['take']))
                match = re.fullmatch(r'/api/takes/([a-f0-9]{32})/abandon', path)
                if match:
                    return self.respond(store.abandon(match[1]))
                match = re.fullmatch(r'/api/takes/([a-f0-9]{32})/finalize', path)
                if match:
                    return self.respond(store.finalize(match[1], int(body['chunks'])))
                self.respond({'error': 'Not found'}, 404)
            except FileExistsError as error:
                self.respond({'error': str(error)}, 409)
            except (ValueError, KeyError, TypeError, StopIteration) as error:
                self.respond({'error': str(error) or 'Unknown take'}, 400)
            except OSError as error:
                self.respond({'error': f'保存失败：{error}'}, 500)

    server = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    server.token = secrets.token_urlsafe(32)
    server.daemon_threads = True
    return server


def reuse_server(session, script=None, fmt='text'):
    """Validate the saved endpoint before reusing it; never replace a live service."""
    endpoint = Path(session) / 'recorder-server.json'
    if not endpoint.exists():
        return None
    saved = json.loads(endpoint.read_text(encoding='utf-8'))
    port = int(saved['port'])
    if not 1 <= port <= 65535:
        raise ValueError('Invalid saved recorder port')
    base = f'http://127.0.0.1:{port}'
    headers = {'X-Recorder-Token': saved['token']}
    try:
        with urllib.request.urlopen(urllib.request.Request(base + '/api/state', headers=headers), timeout=2) as response:
            state = json.load(response)
    except urllib.error.HTTPError as error:
        raise RuntimeError('保存的端口由其他服务占用，请检查后再启动') from error
    except urllib.error.URLError:
        return None
    if state.get('session') != str(Path(session).resolve()):
        raise ValueError('录音服务与会话目录不匹配')
    if script is not None:
        text, anchors = read_script(script, fmt)
        request = urllib.request.Request(base + '/api/script',
            data=json.dumps({'text': text, 'anchors': anchors}).encode(),
            headers={**headers, 'Content-Type': 'application/json'})
        try:
            with urllib.request.urlopen(request, timeout=2) as response:
                json.load(response)
        except urllib.error.HTTPError as error:
            detail = json.loads(error.read()).get('error', str(error))
            raise ValueError(detail) from error
    return base + '/#' + saved['token']


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--script', type=Path, required=True)
    parser.add_argument('--session', type=Path, required=True)
    parser.add_argument('--port', type=int, default=None, help='Reuse saved port, otherwise 8765; 0 chooses an available port')
    parser.add_argument('--script-format', choices=('text', 'markdown'), default='text',
                        help='text (default) converts a .md script to reading text; markdown shows it unchanged')
    parser.add_argument('--no-open', action='store_true')
    parser.add_argument('--update-script', action='store_true', help='Update the current draft while preserving each take’s script snapshot')
    args = parser.parse_args()
    url = reuse_server(args.session, args.script if args.update_script else None, args.script_format)
    if url:
        print(f'Recorder (reused): {url}\nSession: {args.session.resolve()}', flush=True)
        return
    store = Store(args.session, args.script, args.script_format)
    if args.update_script:
        store.update_script(*read_script(args.script, args.script_format))
    port = args.port
    if port is None:
        endpoint = store.root / 'recorder-server.json'
        port = int(json.loads(endpoint.read_text())['port']) if endpoint.exists() else 8765
    server = make_server(store, port)
    url = f'http://127.0.0.1:{server.server_port}/#{server.token}'
    endpoint = store.root / 'recorder-server.json'
    if endpoint.exists():
        server.token = json.loads(endpoint.read_text())['token']
        url = f'http://127.0.0.1:{server.server_port}/#{server.token}'
    atomic(endpoint, json.dumps({'port': server.server_port, 'token': server.token}).encode())
    endpoint.chmod(0o600)
    print(f'Recorder: {url}\nSession: {store.root}', flush=True)
    if not args.no_open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
