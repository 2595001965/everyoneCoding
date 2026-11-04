const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const server = require('./server.cjs');

(async () => {
  let browser;
  const errors = [];
  const output = path.join(__dirname, 'screenshots');
  fs.mkdirSync(output, { recursive: true });
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const url = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1080 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto(url, { waitUntil: 'networkidle' });
    assert.equal(await page.title(), '大圣骑行 · 换个方式去西天');
    const ids = await page.locator('[id]').evaluateAll((elements) => elements.map((element) => element.id));
    assert.equal(new Set(ids).size, ids.length, 'All IDs must be unique');
    assert.equal(await page.locator('#play-button').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#pause-icon').isVisible(), true);
    assert.equal(await page.locator('#play-icon').isVisible(), false);

    const initialWheel = await page.locator('#front-spokes').getAttribute('transform');
    const initialRoad = await page.locator('#moving-road').getAttribute('transform');
    await page.waitForTimeout(200);
    assert.notEqual(await page.locator('#front-spokes').getAttribute('transform'), initialWheel, 'Wheels should rotate');
    assert.notEqual(await page.locator('#moving-road').getAttribute('transform'), initialRoad, 'Ground moves with the wheels');
    await page.screenshot({ path: path.join(output, 'desktop-day.png'), fullPage: true });
    await page.locator('#play-button').click();
    const pausedWheel = await page.locator('#front-spokes').getAttribute('transform');
    const pausedRoad = await page.locator('#moving-road').getAttribute('transform');
    await page.waitForTimeout(150);
    assert.equal(await page.locator('#front-spokes').getAttribute('transform'), pausedWheel, 'Pause freezes the wheels');
    assert.equal(await page.locator('#moving-road').getAttribute('transform'), pausedRoad, 'Pause freezes the ground');
    assert.equal(await page.locator('#play-icon').isVisible(), true);
    assert.equal(await page.locator('#pause-icon').isVisible(), false);

    await page.locator('#speed-range').fill('36');
    assert.equal(await page.locator('#speed-value').textContent(), '36');
    assert.equal(await page.locator('#speed-range').getAttribute('aria-valuetext'), '36 公里每小时');
    await page.locator('h1').click();
    await page.keyboard.press('Space');
    assert.equal(await page.locator('#play-button').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#ride-status').textContent(), '大圣正在追风骑行');
    await page.keyboard.press('Space');
    assert.equal(await page.locator('#play-button').getAttribute('aria-pressed'), 'false');

    for (const speed of ['8', '40', '18']) {
      await page.locator('#speed-range').fill(speed);
      assert.equal(await page.locator('#speed-value').textContent(), speed);
    }

    await page.locator('#night-button').click();
    assert.equal(await page.locator('#night-button').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#day-button').getAttribute('aria-pressed'), 'false');
    await page.waitForTimeout(850);
    assert.equal(await page.locator('.night-stars').evaluate((element) => getComputedStyle(element).opacity), '1');
    await page.screenshot({ path: path.join(output, 'desktop-night.png'), fullPage: true });

    const downloadPromise = page.waitForEvent('download');
    await page.locator('#download-button').click();
    const download = await downloadPromise;
    assert.equal(download.suggestedFilename(), '大圣骑行-月下夜骑.svg');
    const downloadedPath = await download.path();
    const exported = fs.readFileSync(downloadedPath, 'utf8');
    assert(exported.includes('xmlns="http://www.w3.org/2000/svg"'));
    assert(exported.includes('.night-stars{opacity:1}'));
    const exportValid = await page.evaluate((source) => {
      const document = new DOMParser().parseFromString(source, 'image/svg+xml');
      return !document.querySelector('parsererror') && document.documentElement.tagName === 'svg';
    }, exported);
    assert(exportValid, 'Downloaded SVG must be valid XML');
    assert(exported.includes('transform-origin:'), 'Export includes the cape and tail poses');

    const dayDownloadPromise = page.waitForEvent('download');
    await page.locator('#day-button').click();
    await page.locator('#download-button').click();
    const dayDownload = await dayDownloadPromise;
    assert.equal(dayDownload.suggestedFilename(), '大圣骑行-山野日行.svg');
    assert(fs.readFileSync(await dayDownload.path(), 'utf8').includes('.night-stars{opacity:0}'));

    await page.locator('#wind-button').click();
    assert.equal(await page.locator('#wind-button').getAttribute('aria-pressed'), 'true');
    await page.locator('#wind-button').click();
    assert.equal(await page.locator('#wind-button').getAttribute('aria-pressed'), 'false');
    await page.locator('#day-button').click();
    assert.equal(await page.locator('#day-button').getAttribute('aria-pressed'), 'true');

    // Check pedal connection and finite coordinates over a complete crank rotation.
    await page.locator('#play-button').click();
    await page.locator('#speed-range').fill('40');
    const smoothWheels = await page.evaluate(() => new Promise((resolve) => {
      const wheel = document.getElementById('front-spokes');
      let previous = null;
      let frames = 0;
      let smooth = true;
      function sample() {
        const degrees = Number(wheel.getAttribute('transform').match(/rotate\(([^)]+)\)/)[1]);
        if (previous !== null) {
          const step = (degrees - previous + 360) % 360;
          if (step > 40) smooth = false;
        }
        previous = degrees;
        if (++frames === 90) resolve(smooth);
        else requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    }));
    assert(smoothWheels, 'Wheel rotation stays smooth across multiple pedal revolutions');
    for (let i = 0; i < 12; i++) {
      await page.waitForTimeout(100);
      const connected = await page.evaluate(() => {
        return ['front', 'back'].every((prefix) => {
          const path = document.getElementById(`${prefix}-calf`);
          const tip = path.getPointAtLength(path.getTotalLength());
          const shoe = document.getElementById(`${prefix}-shoe`).transform.baseVal.getItem(0).matrix;
          return Number.isFinite(tip.x) && Number.isFinite(tip.y) && Math.hypot(tip.x - shoe.e, tip.y - shoe.f) < 0.1;
        });
      });
      assert(connected, 'Both boots stay on their pedals');
    }
    await page.locator('#speed-range').fill('18');
    await page.locator('#play-button').click();
    await page.waitForFunction(() => !document.getElementById('toast').classList.contains('visible'));
    await page.locator('#toast').evaluate((element) => element.getAnimations().forEach((animation) => animation.finish()));

    for (const width of [390, 320, 768, 1024, 1920]) {
      await page.setViewportSize({ width, height: 844 });
      const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      assert(!hasOverflow, `No horizontal overflow at ${width}px`);
      const titleLines = await page.locator('h1').evaluate((element) => element.clientHeight / parseFloat(getComputedStyle(element).lineHeight));
      assert(titleLines < 1.1, `Title stays on one line at ${width}px`);
      assert(await page.locator('#play-button').isVisible());
      assert(await page.locator('#speed-range').isVisible());
      if (width === 390) await page.screenshot({ path: path.join(output, 'mobile-day.png'), fullPage: true });
    }

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload({ waitUntil: 'networkidle' });
    assert.equal(await page.locator('#play-button').getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('#cape').evaluate((element) => getComputedStyle(element).animationName), 'none');
    await page.locator('#play-button').click();
    assert.equal(await page.locator('#play-button').getAttribute('aria-pressed'), 'true', 'Explicit playback remains available');
    await page.locator('#play-button').click();

    await page.addInitScript(() => { window.AudioContext = undefined; window.webkitAudioContext = undefined; });
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('#wind-button').click();
    assert.equal(await page.locator('#wind-button').getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('#toast').textContent(), '当前浏览器暂不支持播放风声');
    await page.goto(require('node:url').pathToFileURL(path.join(__dirname, 'index.html')).href, { waitUntil: 'load' });
    assert.equal(await page.locator('#speed-value').textContent(), '18', 'Direct file opening works without a server');
    await page.locator('#night-button').click();
    assert.equal(await page.locator('#night-button').getAttribute('aria-pressed'), 'true');
    await page.goto(require('node:url').pathToFileURL(path.resolve(__dirname, '../../wukong.html')).href, { waitUntil: 'load' });
    assert.equal(await page.locator('#speed-value').textContent(), '18', 'Standalone HTML opens without a server');
    assert.equal(await page.locator('script[src], link[rel="stylesheet"]').count(), 0, 'Standalone HTML has no external scripts or styles');
    await page.locator('#night-button').click();
    assert.equal(await page.locator('#night-button').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(errors, [], 'No runtime or console errors');
    console.log('PASS: SVG, continuous wheel/ground animation, both pedal kinematics, pause, keyboard, speed, day/night, day/night SVG export, audio, audio fallback, responsive layout (320/390/768/1024/1920), reduced motion, direct file opening, standalone HTML.');
    console.log(`Screenshots: ${output}`);
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
