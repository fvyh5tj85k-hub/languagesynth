/* Optional development QA. Runtime app itself needs no dependencies or build. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.ZUROKA_PLAYWRIGHT || 'playwright');
(async () => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [], results = [], layouts = [];
  page.on('pageerror', e => errors.push(e.message));
  async function check(name, run) { await run(); results.push(name); console.log(`PASS ${name}`); }
  const base = process.env.BASE_URL || pathToFileURL(path.resolve(__dirname, '../index.html')).href;
  try {
    await page.goto(base);
    await check('load / original assets / 12 pads / 64 steps', async () => {
      assert.equal(await page.locator('.key').count(), 12); assert.equal(await page.locator('.step').count(), 64);
      assert(await page.locator('img').evaluateAll(imgs => imgs.every(i => i.complete && i.naturalWidth > 0)));
    });
    await check('desktop and mobile layout / no horizontal overflow', async () => {
      for (const [width, height] of [[1920, 1080], [1440, 900], [1280, 800], [1024, 768], [761, 800], [760, 850], [390, 844], [320, 700]]) {
        await page.setViewportSize({ width, height });
        const layout = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight }));
        assert.equal(layout.scroll, width, `overflow at ${width}`); layouts.push(layout);
        if ([1440, 390].includes(width)) {
          // Chrome/macOS can tile the viewport when captureBeyondViewport is used.
          // Render the full document in a tall viewport instead of stitching it.
          await page.setViewportSize({ width, height: Math.max(height, layout.height) });
          await page.screenshot({ path: `/private/tmp/zuroka-v2-${width}.png` });
        }
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    });
    await check('three independent polyphonic voices / live wave switching', async () => {
      for (const key of ['a', 'd', 'j', 'l', 'z', 'c']) await page.keyboard.down(key);
      assert.deepEqual(await page.evaluate(() => Object.values(Zuroka.audio.synths).map(s => s.voices.size)), [2, 2, 2]);
      for (const name of ['english', 'japanese', 'common']) await page.locator(`[data-synth="${name}"].wave-option`).last().click();
      assert.deepEqual(await page.evaluate(() => Object.values(Zuroka.audio.synths).map(s => [...s.voices.values()].every(v => v.oscillator.type === s.waveform))), [true, true, true]);
      for (const key of ['a', 'd', 'j', 'l', 'z', 'c']) await page.keyboard.up(key);
      await page.waitForTimeout(1900);
      assert.deepEqual(await page.evaluate(() => Object.values(Zuroka.audio.synths).map(s => [s.voices.size, s.events.size])), [[0, 0], [0, 0], [0, 0]]);
    });
    await check('all 3 voices have independent effects, low-pass, envelope and true panners', async () => {
      const graph = await page.evaluate(() => Object.entries(Zuroka.audio.synths).map(([name, s]) => ({ name, pan: s.pan.pan.value, filter: s.effects.filter.type, shaper: s.effects.distortion instanceof WaveShaperNode, delay: s.effects.delay instanceof DelayNode, reverb: s.effects.reverb instanceof ConvolverNode, chorus: s.effects.modulationOscillator instanceof OscillatorNode })));
      graph.forEach(g => { assert.equal(g.filter, 'lowpass'); assert(g.shaper && g.delay && g.reverb && g.chorus); });
      assert.deepEqual(graph.map(g => g.pan), [-0.5, 0.5, 0]);
      await page.locator('#voice-english details').evaluate(el => el.open = true);
      await page.locator('#english-delay').evaluate(el => { el.value = 0.9; el.dispatchEvent(new Event('input', { bubbles: true })); });
      assert.deepEqual(await page.evaluate(() => [Zuroka.voices.english.effects.delay, Zuroka.voices.japanese.effects.delay]), [0.9, 0.32]);
      await page.locator('#voice-english details').evaluate(el => el.open = false);
    });
    await check('manual notes while slider focused / two input sources / blur cleanup', async () => {
      await page.locator('#perspective').focus(); await page.keyboard.down('a');
      const button = page.locator('.key[data-key=A]');
      await button.dispatchEvent('pointerdown', { pointerId: 1, button: 0 }); await button.dispatchEvent('pointerup', { pointerId: 1 });
      assert.equal(await page.evaluate(() => Zuroka.audio.synths.english.voices.size), 1);
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      assert.equal(await page.evaluate(() => Zuroka.audio.synths.english.voices.size), 0); await page.keyboard.up('a');
    });
    await check('drum pads / pattern editing / clear / swing / rhythm transport', async () => {
      for (const drum of ['kick', 'snare', 'hat', 'clap']) await page.locator(`[data-drum=${drum}]`).click();
      await page.locator('#clear-pattern').click(); assert.equal(await page.locator('.step.is-on').count(), 0);
      await page.locator('.step').first().click(); assert.equal(await page.locator('.step.is-on').count(), 1);
      await page.locator('#pattern').selectOption('together'); assert.equal(await page.locator('.step.is-on').count(), 13);
      await page.locator('#swing').evaluate(el => { el.value = 45; el.dispatchEvent(new Event('input', { bubbles: true })); });
      await page.locator('#rhythm-play').click(); await page.waitForTimeout(200); assert.equal(await page.locator('.step.is-current').count(), 4);
      await page.locator('#rhythm-play').click(); assert.equal(await page.locator('.step.is-current').count(), 0);
    });
    await check('single dialogue transport / actual stereo analyser signal', async () => {
      await page.locator('#demo-preset').click(); await page.locator('#start-dialogue').click();
      const timer = await page.evaluate(() => Zuroka.transport.timer); await page.locator('#start-dialogue').click(); assert.equal(await page.evaluate(() => Zuroka.transport.timer), timer);
      await page.waitForTimeout(350); const levels = await page.evaluate(() => Zuroka.audio.master.levels()); assert(levels.some(v => v > 0.00001));
    });
    await check('manual performance during dialogue enters real memory and produces a reply', async () => {
      await page.locator('[data-act="1"]').click();
      await page.locator('#understanding').evaluate(el => { el.value = 100; el.dispatchEvent(new Event('input', { bubbles: true })); });
      await page.locator('#misunderstanding').evaluate(el => { el.value = 0; el.dispatchEvent(new Event('input', { bubbles: true })); });
      for (const key of ['a', 'd', 'f']) { await page.keyboard.down(key); await page.waitForTimeout(100); await page.keyboard.up(key); }
      await page.waitForTimeout(3000);
      const replies = await page.evaluate(() => Zuroka.transport.audit.filter(e => e.source === 'manual-memory'));
      assert(replies.length > 0); assert(replies.every(e => e.fromEvent));
    });
    await check('automation OFF holds values / ON blends back / manual override persists', async () => {
      await page.locator('#automation').click(); const before = await page.evaluate(() => Zuroka.params.understanding);
      await page.waitForTimeout(250); assert.equal(await page.evaluate(() => Zuroka.params.understanding), before);
      await page.locator('#automation').click();
      await page.locator('#understanding').evaluate(el => { el.value = 87; el.dispatchEvent(new Event('input', { bubbles: true })); });
      await page.waitForTimeout(150); assert.equal(await page.evaluate(() => Zuroka.params.understanding), 87);
      assert(await page.evaluate(() => Zuroka.transport.automation.overrides.has('understanding')));
    });
    await check('all five act jumps / mute / NEW CONVERSATION / preset restore', async () => {
      for (let i = 0; i < 5; i++) { await page.locator(`[data-act="${i}"]`).click(); await page.waitForTimeout(130); assert.equal(await page.evaluate(() => ZMusic.actAt(Zuroka.transport.position()).name), ['SILENCE', 'CONTACT', 'CONFLICT', 'UNDERSTANDING', 'FAREWELL'][i]); }
      await page.locator('[data-mute=japanese]').click(); await page.waitForTimeout(250); assert((await page.evaluate(() => Zuroka.audio.synths.japanese.output.gain.value)) < 0.002);
      const before = await page.evaluate(() => Zuroka.seed); await page.locator('#new-conversation').click(); assert.notEqual(await page.evaluate(() => Zuroka.seed), before);
      await page.locator('#demo-preset').click(); assert.equal(await page.evaluate(() => Zuroka.seed), 240629); assert.equal(await page.evaluate(() => Zuroka.params.bpm), 96); assert.equal(await page.evaluate(() => Zuroka.transport.loop), true);
    });
    await check('STOP cancels future notes and all tails / no stale queue or oscillators', async () => {
      await page.locator('[data-act="2"]').click(); await page.waitForTimeout(450); await page.locator('#stop').click(); await page.waitForTimeout(300);
      const result = await page.evaluate(() => ({ timer: Zuroka.transport.timer, queue: Zuroka.transport.queue.length, active: Object.values(Zuroka.audio.synths).map(s => s.events.size), drums: Zuroka.audio.drums.active.size, meters: Zuroka.audio.master.levels() }));
      assert.equal(result.timer, null); assert.equal(result.queue, 0); assert.deepEqual(result.active, [0, 0, 0]); assert.equal(result.drums, 0); assert(result.meters.every(v => v < 0.00001));
    });
    await check('LOOP OFF stops at end of Farewell', async () => {
      await page.locator('#loop').uncheck(); await page.evaluate(() => { Zuroka.start(47); }); await page.waitForTimeout(3000); assert.equal(await page.evaluate(() => Zuroka.transport.playing), false);
    });
    await check('no console exceptions', async () => assert.deepEqual(errors, []));
    console.log(JSON.stringify({ passed: results.length, layouts, errors }, null, 2));
  } catch (error) { await page.screenshot({ path: '/private/tmp/zuroka-failure.png', fullPage: true }); throw error; }
  finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
