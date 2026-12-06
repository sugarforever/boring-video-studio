// Optional integration test for segment mode, the recorder's default:
// PLAYWRIGHT_MODULE=/absolute/path/node_modules/playwright node tests/segments.cjs
// Records each script line as its own take, edits a line's draft, and hands the
// selected takes off in order.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { spawn } = require('node:child_process');
const { mkdtempSync, writeFileSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const python = process.env.NARRATION_PYTHON || 'python3';
const assert = require('node:assert/strict');
(async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'narration-segments-'));
  const skill = path.resolve(__dirname, '..');
  const script = path.join(root, 'script.txt');
  writeFileSync(script, '第一段口播。\n第二段口播。\n');
  const server = spawn(python, [path.join(skill, 'scripts/recorder.py'), '--script', script, '--session', path.join(root, 'session'), '--port', '0', '--no-open']);
  const session = () => JSON.parse(readFileSync(path.join(root, 'session/session.json'), 'utf8'));
  let browser;
  try {
    const url = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('server startup timed out')), 10000);
      server.on('error', reject);
      server.stdout.on('data', data => {
        const match = data.toString().match(/Recorder: (http:\/\/\S+)/);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
      server.stderr.on('data', data => process.stderr.write(data));
    });
    browser = await chromium.launch({channel: 'chrome', headless: true,
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']});
    const page = await browser.newPage({viewport: {width: 1400, height: 1000}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(15000);
    await page.goto(url);
    await page.waitForFunction(() => !document.querySelector('#record').disabled);

    const record = async () => {
      await page.locator('#record').click();
      await page.waitForFunction(() => !document.querySelector('#stop').disabled);
      await page.waitForFunction(() => document.querySelector('#timer').textContent === '00:01');
      await page.locator('#stop').click();
      await page.waitForFunction(() => !document.querySelector('#record').disabled && document.querySelector('#record').offsetParent);
    };
    const nav = page.locator('#segmentNav');
    assert.match(await nav.textContent(), /第 1 \/ 2 段 · 待录制/);
    assert.equal((await page.locator('#scriptInner').textContent()).trim(), '第一段口播。');
    await record();
    await page.waitForFunction(() => /已有所选录音/.test(document.querySelector('#segmentNav').textContent));
    assert.equal(await page.locator('#finish').isDisabled(), true, 'a segment still has no take');
    if (process.env.SCREENSHOT) await page.screenshot({path: process.env.SCREENSHOT + '.reading.png'});

    await nav.getByRole('button', {name: '下一段'}).click();
    await page.waitForFunction(() => /第 2 \/ 2 段 · 待录制/.test(document.querySelector('#segmentNav').textContent));
    assert.equal((await page.locator('#scriptInner').textContent()).trim(), '第二段口播。');
    await record();
    await page.waitForFunction(() => !document.querySelector('#finish').disabled);

    // Editing a recorded line keeps its take but marks it as recorded against the old draft.
    await page.locator('#menu').click();
    await page.getByLabel('第 1 段文稿').fill('第一段改稿。');
    await page.locator('.segment-row').first().getByRole('button', {name: '保存文稿'}).click();
    await page.waitForFunction(() => /稿件已修改，保留旧录音/.test(document.querySelector('.segment-row').textContent));
    if (process.env.SCREENSHOT) await page.screenshot({path: process.env.SCREENSHOT + '.menu.png'});
    assert.equal(readFileSync(script.replace('script.txt', 'session/script.txt'), 'utf8'), '第一段改稿。\n\n第二段口播。');

    assert.equal(await page.locator('#finish').textContent(), '按段落顺序交接所选录音');
    await page.locator('#finish').click();
    await page.waitForFunction(() => document.querySelector('#finish').disabled || document.body.textContent.includes('已交接'));
    const state = session();
    const handoff = JSON.parse(readFileSync(path.join(root, 'session/handoff.json'), 'utf8'));
    assert.equal(state.status, 'ready');
    assert.equal(handoff.mode, 'segments');
    assert.equal(handoff.revision, state.revision);
    assert.deepEqual(handoff.segments.map(s => [s.segment, s.take]), state.segments.filter(s => !s.archived).map(s => [s.id, s.selected]));
    assert.deepEqual(handoff.segments.map(s => s.recorded_text), ['第一段口播。', '第二段口播。']);

    // Listening to the chosen take again keeps the handoff.
    await page.locator('#menu').click();
    await page.locator('#takes [data-take]').first().click();
    await page.waitForTimeout(500);
    assert.equal(session().status, 'ready', 'listening keeps the handoff');
    assert.deepEqual(errors, []);
    console.log('PASS: segment navigation, per-segment takes, draft edit after recording, ordered handoff, listening after handoff');
  } catch (error) {
    try { console.error('Session at failure:', JSON.stringify(session(), null, 2)); } catch {}
    throw error;
  } finally {
    await browser?.close(); server.kill('SIGTERM');
    rmSync(root, {recursive: true, force: true});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
