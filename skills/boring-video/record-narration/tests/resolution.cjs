// PLAYWRIGHT_MODULE=/absolute/path/node_modules/playwright node tests/resolution.cjs
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {spawn, execFileSync} = require('node:child_process');
const {mkdtempSync, writeFileSync, readFileSync, rmSync} = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
(async () => {
  const root = mkdtempSync(path.join(require('node:os').tmpdir(), 'narration-resolution-'));
  const skill = path.resolve(__dirname, '..');
  const script = path.join(root, 'script.txt');
  writeFileSync(script, '测试摄像头分辨率。');
  const server = spawn(process.env.NARRATION_PYTHON || 'python3', [path.join(skill, 'scripts/recorder.py'), '--script', script, '--session', path.join(root, 'session'), '--port', '0', '--no-open']);
  let browser;
  try {
    const url = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('startup timeout')), 10000);
      server.on('error', reject);
      server.stdout.on('data', data => { const match = String(data).match(/Recorder: (http:\/\/\S+)/); if (match) {clearTimeout(timer); resolve(match[1]);} });
    });
    const sizes = [];
    // Chrome's synthetic camera reaches 3840x2160. At 20 fps it also exercises the slow-camera fallback.
    for (const fps of [30, 20]) {
      browser = await chromium.launch({channel: 'chrome', headless: true, args: [`--use-fake-device-for-media-stream=fps=${fps}`, '--use-fake-ui-for-media-stream']});
      const page = await browser.newPage({viewport: {width: 1400, height: 1000}});
      await page.addInitScript(() => localStorage.setItem('narration-mode', 'whole'));
      page.setDefaultTimeout(15000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const options = () => page.locator('#cameraResolution option').evaluateAll(all => all.map(o => o.value));
      const actual = text => page.waitForFunction(text => !document.querySelector('#cameraActual').hidden
        && document.querySelector('#cameraActual').textContent.startsWith(text) && !document.querySelector('#record').disabled, text);
      const take = async () => {
        await page.locator('#record').click();
        await page.waitForFunction(() => !document.querySelector('#stop').disabled && document.querySelector('#timer').textContent === '00:00');
        await page.waitForFunction(() => document.querySelector('#timer').textContent === '00:02');
        assert.equal(await page.locator('#cameraResolution').isDisabled(), true);
        await page.locator('#stop').click();
        await page.waitForFunction(() => !document.querySelector('#finish').disabled);
        const recorded = JSON.parse(readFileSync(path.join(root, 'session/session.json'))).takes.at(-1);
        const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_streams', '-of', 'json', path.join(root, 'session', recorded.video)])).streams[0];
        assert.deepEqual([probe.width, probe.height], [recorded.capture.width, recorded.capture.height]);
        sizes.push(`${probe.width}x${probe.height}`);
      };
      await page.goto(url);
      await page.waitForFunction(() => !document.querySelector('#record').disabled);
      assert.equal(await page.locator('#cameraResolution').isDisabled(), true);
      await page.locator('#cameraEnabled').check();
      await actual(`3840×2160 · ${fps} 帧`);
      assert.equal(await page.locator('#cameraResolution').inputValue(), 'max');
      assert.deepEqual(await options(), ['max', '1440', '1080', '720']);
      if (process.env.RESOLUTION_SCREENSHOT) await page.screenshot({path: process.env.RESOLUTION_SCREENSHOT});
      await take();
      await page.locator('#cameraResolution').selectOption('1080');
      await actual('1920×1080');
      await take();
      await page.reload();
      await page.waitForFunction(() => !document.querySelector('#record').disabled);
      await page.locator('#cameraEnabled').check();
      await actual('1920×1080');
      assert.equal(await page.locator('#cameraResolution').inputValue(), '1080', 'choice survives reload');
      // A 1080p camera lists only smaller choices and records its maximum.
      await page.evaluate(() => {
        const real = MediaStreamTrack.prototype.getCapabilities;
        MediaStreamTrack.prototype.getCapabilities = function () { return {...real.call(this), width: {min: 1, max: 1920}, height: {min: 1, max: 1920}}; };
      });
      await page.locator('#cameraEnabled').uncheck();
      assert.equal(await page.locator('#cameraActual').isVisible(), false);
      await page.locator('#cameraEnabled').check();
      await actual('1920×1080');
      assert.deepEqual(await options(), ['max', '720']);
      assert.equal(await page.locator('#cameraResolution').inputValue(), 'max');
      assert.deepEqual(errors, []);
      await browser.close();
    }
    assert.deepEqual(sizes, ['3840x2160', '1920x1080', '3840x2160', '1920x1080']);
    console.log('PASS: camera maximum by default, smaller choices, persistence, slow-camera fallback and recorded size');
  } finally { await browser?.close(); server.kill('SIGTERM'); rmSync(root, {recursive: true, force: true}); }
})().catch(error => {console.error(error); process.exitCode = 1;});
