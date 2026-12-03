/* Run with Node.js. No browser, npm install or audio device is needed. */
const assert = require('node:assert/strict');
require('../music.js');
const M = globalThis.ZMusic;
const initial = () => ({ understanding: 16, perspective: 24, misunderstanding: 48, density: 35, colour: 38, filter: 70,
  englishLevel: 0.7, japaneseLevel: 0.6, commonLevel: 0, rhythmLevel: 0.4, tension: 8, bpm: 96, swing: 12, drumVolume: 55, master: 66 });
let checks = 0;
function test(name, fn) { fn(); checks++; console.log(`PASS ${name}`); }
function perform(seed) {
  const memory = new M.Memory(), score = new M.Score(seed, memory), params = initial(), auto = new M.Automation(params), notes = [], stats = {};
  for (let bar = 0; bar < 48; bar++) {
    auto.update(bar * 4);
    const events = score.planBar(bar, params).sort((a, b) => a.step - b.step);
    const act = M.actAt(bar * 4).name;
    if (!stats[act]) stats[act] = { notes: 0, errors: 0, common: 0, bars: 0 };
    stats[act].bars++;
    events.forEach(event => {
      if (event.error) stats[act].errors++;
      if (event.silent) return;
      memory.remember({ ...event, onsetBeat: bar * 4 + event.step / 4, durationBeats: event.duration / 4, intensity: event.velocity });
      notes.push(event); stats[act].notes++; if (event.voice === 'common') stats[act].common++;
    });
  }
  return { notes, stats, memory, score };
}
test('five acts total exactly 48 bars / 120 seconds at 96 BPM', () => {
  assert.equal(M.TOTAL_BARS * 4 * 60 / 96, 120);
  assert.deepEqual(M.ACTS.map(a => [a.start, a.end]), [[0, 8], [8, 18], [18, 30], [30, 42], [42, 48]]);
});
test('score passes through all five acts, develops density and reveals Common Language', () => {
  const { stats } = perform(240629); assert.equal(Object.keys(stats).length, 5);
  assert.equal(stats.SILENCE.common, 0); assert(stats.UNDERSTANDING.common > 0);
  assert(stats.CONFLICT.notes / 12 > stats.CONTACT.notes / 10);
  assert(stats.FAREWELL.notes / 6 < stats.CONFLICT.notes / 12);
});
test('same seed reproduces score; new seed changes details', () => {
  const project = seed => perform(seed).notes.map(e => [e.voice, e.pitch, e.step, e.duration, e.error]);
  assert.deepEqual(project(240629), project(240629)); assert.notDeepEqual(project(240629), project(1138));
});
test('all generated pitches stay in D Dorian and registers are bounded', () => {
  perform(240629).notes.forEach(e => { assert(M.DORIAN.includes(((e.pitch - 2) % 12 + 12) % 12)); assert(e.pitch >= 45 && e.pitch <= 84); });
});
test('memory retains pitch, length, grid, intensity and phrase; bounded storage', () => {
  const memory = new M.Memory(12);
  for (let i = 0; i < 30; i++) memory.remember({ voice: 'english', pitch: 62, duration: 2, step: i % 16, onsetBeat: i / 4, durationBeats: 0.5, intensity: 0.8, velocity: 0.8, phrase: 'human', origin: 'manual' });
  assert.equal(memory.events.english.length, 12); const event = memory.phrase('english')[0];
  ['pitch', 'duration', 'step', 'intensity', 'onsetBeat', 'durationBeats', 'phrase'].forEach(key => assert(key in event));
});
test('high-understanding answer quotes actual manual memory, preserving contour', () => {
  const memory = new M.Memory(), score = new M.Score(1, memory), pitches = [60, 64, 67, 62];
  pitches.forEach((pitch, i) => memory.remember({ voice: 'english', pitch, step: i * 3, duration: 2, velocity: 0.8, phrase: 'human', origin: 'manual' }));
  const answer = score.reply('japanese', 3, { understanding: 100 }, new M.Random(1));
  assert.deepEqual(answer.map(e => e.pitch), pitches.map(p => p + 12));
  answer.forEach(e => { assert.equal(e.source, 'manual-memory'); assert(memory.events.english.some(m => m.id === e.fromEvent)); });
});
test('misunderstanding is controlled by both knobs and vanishes at 100% understanding', () => {
  const score = new M.Score(1, new M.Memory()), phrase = score.theme('japanese', 0);
  const high = score.misunderstand(phrase, 'japanese', { misunderstanding: 100, understanding: 100 }, new M.Random(12));
  assert(high.every(e => !e.error));
  let errors = 0; for (let seed = 0; seed < 100; seed++) errors += score.misunderstand(phrase, 'japanese', { misunderstanding: 100, understanding: 0 }, new M.Random(seed)).filter(e => e.error).length;
  assert(errors > 100);
});
test('Perspective and Understanding are independent; curves are continuous at act boundaries', () => {
  const params = initial(), auto = new M.Automation(params); auto.manual('perspective', 100, 0); assert.equal(params.understanding, 16);
  for (const key of Object.keys(M.TRACKS)) for (const beat of [32, 72, 120, 168]) assert(Math.abs(M.trajectory(key, beat - 0.00001) - M.trajectory(key, beat)) < 0.01);
});
test('manual override holds 8 beats, then eases home over 4; OFF holds all parameters', () => {
  const params = initial(), auto = new M.Automation(params); auto.manual('understanding', 100, 0);
  auto.update(7); assert.equal(params.understanding, 100); auto.update(10); assert(params.understanding < 100 && params.understanding > M.trajectory('understanding', 10));
  auto.update(12); assert.equal(params.understanding, M.trajectory('understanding', 12));
  auto.toggle(false, 12); const copy = { ...params }; auto.update(150); assert.deepEqual(params, copy);
  auto.toggle(true, 150); auto.update(150); assert.deepEqual(params, copy);
});
test('all five easing functions have correct endpoints and stay bounded', () => {
  Object.values(M.EASING).forEach(fn => { assert.equal(fn(0), 0); assert.equal(fn(1), 1); for (let i = 0; i <= 100; i++) assert(fn(i / 100) >= 0 && fn(i / 100) <= 1); });
});
test('single transport schedules notes/drums ahead, handles stop/restart, user pattern and full 5-act run', () => {
  const scheduled = [], events = [], patterns = [], params = initial();
  const audio = { context: { currentTime: 0 }, synths: Object.fromEntries(['english', 'japanese', 'common'].map(name => [name, { schedule: (...args) => scheduled.push({ name, args }) }])), drums: { play() {} }, stopAll() {} };
  const transport = new M.Transport(audio, params, { seed: 240629, onEvent: e => events.push(e), onPattern: () => patterns.push(transport.patternName) });
  transport.loop = false; transport.start('dialogue'); const timer = transport.timer; transport.start('dialogue'); assert.equal(transport.timer, timer);
  for (let time = 0; time <= 121; time += 0.025) { audio.context.currentTime = time; transport.schedule(); transport.visuals(); }
  assert.equal(transport.playing, false); assert.equal(transport.timer, null); assert.equal(transport.queue.length, 0);
  assert.deepEqual(patterns, ['silence', 'contact', 'conflict', 'together', 'farewell']);
  assert.equal(new Set(events.filter(e => e.kind === 'step').map(e => e.act)).size, 5);
  assert(scheduled.some(e => e.name === 'common'));
  transport.setPattern('empty'); transport.start('dialogue', 18); assert.equal(transport.patternName, 'empty'); transport.stop();
  assert.equal(transport.queue.length, 0);
});
test('BPM changes timing and Swing preserves the duration of a pair of steps', () => {
  function times(bpm, swing) {
    const params = { ...initial(), bpm, swing }, audio = { context: { currentTime: 0 }, drums: { play() {} }, stopAll() {} };
    const transport = new M.Transport(audio, params); transport.start('manual');
    for (let t = 0; t < 2; t += 0.02) { audio.context.currentTime = t; transport.schedule(); }
    const result = transport.segments.map(s => s.time); transport.stop(); return result;
  }
  const slow = times(60, 0), fast = times(180, 0), swing = times(60, 30);
  assert(Math.abs(slow[1] - slow[0] - 0.25) < 0.00001);
  assert(Math.abs(fast[1] - fast[0] - 1 / 12) < 0.00001);
  assert(swing[1] - swing[0] > swing[2] - swing[1]);
  assert(Math.abs(swing[2] - swing[0] - 0.5) < 0.00001);
});
test('recent user phrase takes priority over subsequent autonomous notes', () => {
  const memory = new M.Memory();
  memory.remember({ voice: 'english', pitch: 60, step: 0, duration: 2, velocity: 0.8, onsetBeat: 4, phrase: 'hand', origin: 'manual' });
  memory.remember({ voice: 'english', pitch: 62, step: 6, duration: 2, velocity: 0.8, onsetBeat: 5, phrase: 'auto', origin: 'dialogue' });
  assert.equal(memory.phrase('english', true)[0].phrase, 'hand');
});
console.log(JSON.stringify({ passed: checks, seed: 240629, composition: perform(240629).stats }, null, 2));
