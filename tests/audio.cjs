/* Optional Chrome OfflineAudioContext QA and author-score WAV render. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.ZUROKA_PLAYWRIGHT || 'playwright');
(async () => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
  try {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(path.resolve(__dirname, '../index.html')).href);
    const result = await page.evaluate(async () => {
      async function effectRender(amounts, pan = 0, cutoff = 9000, wave = 'sine') {
        const ctx = new OfflineAudioContext(2, 48000, 24000), impulse = ZAudio.createReverbImpulse(ctx), fx = new ZAudio.EffectsChain(ctx, impulse);
        const o = ctx.createOscillator(), gain = ctx.createGain(), p = ctx.createStereoPanner();
        gain.gain.value = 0.1; p.pan.value = pan; o.type = wave; o.frequency.value = 261.63;
        fx.setAmounts(amounts, cutoff, 96); o.connect(gain).connect(fx.input); fx.output.connect(p).connect(ctx.destination); o.start(0.1); o.stop(0.5);
        const b = await ctx.startRendering(); return [b.getChannelData(0), b.getChannelData(1)];
      }
      const zero = { distortion: 0, delay: 0, reverb: 0, chorus: 0 }, dry = await effectRender(zero), changes = {};
      for (const effect of Object.keys(zero)) {
        const wet = await effectRender({ ...zero, [effect]: 1 });
        changes[effect] = wet[0].reduce((sum, v, i) => sum + Math.abs(v - dry[0][i]), 0) / wet[0].length;
      }
      const energy = data => Math.sqrt(data.reduce((s, v) => s + v * v, 0) / data.length);
      const stereo = {};
      for (const pan of [-0.5, 0, 0.5]) stereo[pan] = (await effectRender(zero, pan)).map(energy);
      const bright = await effectRender(zero, 0, 9000, 'square'), dark = await effectRender(zero, 0, 650, 'square');
      const filterDifference = bright[0].reduce((s, v, i) => s + Math.abs(v - dark[0][i]), 0) / bright[0].length;
      const stressContext = new OfflineAudioContext(2, 3 * 24000, 24000);
      const stressVoices = structuredClone(Zuroka.voices), stressParams = { ...Zuroka.params, master: 100, colour: 100, filter: 100, drumVolume: 100 };
      Object.values(stressVoices).forEach(v => { v.volume = 1; v.effects = { distortion: 1, delay: 1, reverb: 1, chorus: 1 }; });
      const stress = new ZAudio.AudioEngine(stressVoices, stressParams, stressContext);
      Object.entries(Zuroka.NOTES).forEach(([name, notes]) => notes.forEach(note => stress.synths[name].schedule(note.pitch, 0.1, 1, 1)));
      ['kick','snare','hat','clap'].forEach(name => stress.drums.play(name, 0.1));
      const stressBuffer = await stressContext.startRendering(); let stressPeak = 0;
      [0,1].forEach(ch => stressBuffer.getChannelData(ch).forEach(v => { stressPeak = Math.max(stressPeak, Math.abs(v)); }));
      // A note shorter than a long attack must still ramp up, then release smoothly.
      const shortContext = new OfflineAudioContext(2, 24000, 24000);
      const shortSettings = { ...Zuroka.voices.common, attack: 1.5, release: 0.2 };
      const shortSynth = new ZAudio.PolySynth(shortContext, 'common', shortContext.destination, ZAudio.createReverbImpulse(shortContext), shortSettings);
      shortSynth.schedule(62, 0.1, 0.15, 1); const shortBuffer = await shortContext.startRendering();
      const shortAttackEnergy = energy(shortBuffer.getChannelData(0).subarray(3600, 4800));
      const ctx = new OfflineAudioContext(2, 122 * 24000, 24000);
      const params = { ...Zuroka.params }, voices = structuredClone(Zuroka.voices), engine = new ZAudio.AudioEngine(voices, params, ctx);
      const memory = new ZMusic.Memory(), score = new ZMusic.Score(240629, memory), auto = new ZMusic.Automation(params);
      const snapshots = [], counts = {};
      // Plan each bar chronologically. Replies inherit events that really precede them.
      for (let bar = 0; bar < 48; bar++) {
        auto.update(bar * 4); const time = bar * 2.5;
        snapshots.push({ time, params: { ...params } });
        const act = ZMusic.actAt(bar * 4); counts[act.name] = counts[act.name] || { notes: 0, common: 0 };
        const notes = score.planBar(bar, params).sort((a, b) => a.step - b.step);
        for (const event of notes) {
          if (event.silent) continue;
          const common = Math.max(params.commonLevel, (params.understanding / 100 - 0.72) * 1.5);
          const expression = event.voice === 'common' ? (bar >= 42 ? params.commonLevel : common) : params[`${event.voice}Level`];
          const stepTime = event.step / 4 * (60 / 96);
          const swingShift = event.step % 2 ? (60 / 96 / 4 * params.swing / 100 * 0.66) : 0;
          engine.synths[event.voice].schedule(event.pitch, time + stepTime + swingShift, event.duration * 60 / 96 / 4, event.velocity * Math.max(0, expression), event.id);
          memory.remember({ ...event, onsetBeat: bar * 4 + event.step / 4, intensity: event.velocity * expression });
          counts[act.name].notes++; if (event.voice === 'common') counts[act.name].common++;
        }
        if (bar < 46) ZMusic.matrix(act.pattern).forEach((row, i) => row.forEach((on, step) => {
          if (on) engine.drums.play(['kick', 'snare', 'hat', 'clap'][i], time + step * 60 / 96 / 4 + (step % 2 ? 60 / 96 / 4 * params.swing / 100 * 0.66 : 0));
        }));
      }
      Object.assign(params, snapshots[0].params); engine.apply(params, true);
      // Suspend at real audio times to apply the actual audio-param code, not a mock.
      const changesAtBars = snapshots.slice(1).map(snapshot => ctx.suspend(snapshot.time).then(() => {
        Object.assign(params, snapshot.params); engine.apply(params, true); return ctx.resume();
      }));
      const buffer = await ctx.startRendering(); await Promise.all(changesAtBars);
      const channels = [buffer.getChannelData(0), buffer.getChannelData(1)], actLevels = {};
      let peak = 0, finite = true;
      channels.forEach(data => data.forEach(v => { peak = Math.max(peak, Math.abs(v)); if (!Number.isFinite(v)) finite = false; }));
      ZMusic.ACTS.forEach(act => {
        const from = Math.round(act.start * 2.5 * 24000), to = Math.round(act.end * 2.5 * 24000);
        actLevels[act.name] = channels.map(data => energy(data.subarray(from, to)));
      });
      const bytes = new Uint8Array(44 + buffer.length * 4), view = new DataView(bytes.buffer);
      const str = (offset, text) => [...text].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
      str(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); str(8, 'WAVE'); str(12, 'fmt '); view.setUint32(16, 16, true);
      view.setUint16(20, 1, true); view.setUint16(22, 2, true); view.setUint32(24, 24000, true); view.setUint32(28, 96000, true); view.setUint16(32, 4, true); view.setUint16(34, 16, true);
      str(36, 'data'); view.setUint32(40, bytes.length - 44, true);
      for (let i = 0; i < buffer.length; i++) for (let ch = 0; ch < 2; ch++) view.setInt16(44 + (i * 2 + ch) * 2, Math.round(Math.max(-1, Math.min(1, channels[ch][i])) * 32767), true);
      let binary = ''; for (let i = 0; i < bytes.length; i += 24576) binary += String.fromCharCode(...bytes.subarray(i, i + 24576));
      return { peak, finite, stressPeak, shortAttackEnergy, actLevels, changes, stereo, filterDifference, counts, duration: buffer.duration, wave: btoa(binary) };
    });
    Object.values(result.changes).forEach(v => assert(v > 0.00001)); assert(result.filterDifference > 0.001);
    assert(result.stereo['-0.5'][0] > result.stereo['-0.5'][1]); assert(result.stereo['0.5'][1] > result.stereo['0.5'][0]); assert(Math.abs(result.stereo['0'][0] - result.stereo['0'][1]) < 0.00001);
    assert(result.finite); assert(result.peak > 0.01 && result.peak < 1); assert(result.stressPeak < 1); assert(result.shortAttackEnergy > 0.00001);
    assert(result.actLevels.CONFLICT[0] > result.actLevels.SILENCE[0]);
    if (process.env.EXPORT_AUDIO) { fs.mkdirSync(path.dirname(process.env.EXPORT_AUDIO), { recursive: true }); fs.writeFileSync(process.env.EXPORT_AUDIO, Buffer.from(result.wave, 'base64')); }
    delete result.wave;
    console.log(JSON.stringify({ passed: true, ...result }, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
