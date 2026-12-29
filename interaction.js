/* Direct, one-hop musical conversation and editable, bounded 16-step patterns. */
(function (root) {
  'use strict';
  const PITCHES = { english: [60, 62, 64, 67], japanese: [69, 72, 74, 76], common: [50, 57, 60, 64] };
  class SequenceBank {
    constructor(storage = null) {
      this.storage = storage; this.serial = 0;
      this.voices = Object.fromEntries(Object.keys(PITCHES).map(name => [name, { mode: 'author', steps: this.author(name), saved: this.read(name) }]));
    }
    author(name) { return Array.from({ length: 16 }, (_, i) => i % 4 === 0 ? PITCHES[name][i / 4] : null); }
    valid(name, steps) { return Array.isArray(steps) && steps.length === 16 && steps.every(p => p === null || PITCHES[name].includes(p)); }
    read(name) {
      try { const data = JSON.parse(this.storage?.getItem(`zuroka.sequence.${name}`) || 'null'); return this.valid(name, data) ? data : null; }
      catch (_) { return null; }
    }
    edit(name, step, pitch) {
      if (!Number.isInteger(step) || step < 0 || step > 15 || (pitch !== null && !PITCHES[name].includes(pitch))) return;
      this.voices[name].steps[step] = pitch; this.voices[name].mode = 'user';
    }
    clear(name) { this.voices[name].steps.fill(null); this.voices[name].mode = 'user'; }
    generate(name, seed) {
      const rng = new ZMusic.Random(seed ^ ++this.serial * 193 ^ name.length * 971);
      this.voices[name].steps = Array.from({ length: 16 }, (_, i) => i === 0 || rng.next() > 0.62 ? rng.pick(PITCHES[name]) : null);
      this.voices[name].mode = 'user';
    }
    save(name) {
      const steps = [...this.voices[name].steps]; this.voices[name].saved = steps;
      try { this.storage?.setItem(`zuroka.sequence.${name}`, JSON.stringify(steps)); return Boolean(this.storage); } catch (_) { return false; }
    }
    load(name) { if (this.voices[name].saved) { this.voices[name].steps = [...this.voices[name].saved]; this.voices[name].mode = 'user'; return true; } return false; }
    reset(name) { this.voices[name].steps = this.author(name); this.voices[name].mode = 'author'; }
    eventsAt(step) {
      return Object.entries(this.voices).filter(([, v]) => v.mode === 'user' && v.steps[step] !== null).map(([voice, v]) => ({
        voice, pitch: v.steps[step], step, duration: voice === 'common' ? 3 : 1.5, velocity: voice === 'japanese' ? 0.6 : 0.75,
        origin: 'sequence', source: 'user-sequence', phrase: `sequence-${voice}`, error: null,
      }));
    }
  }
  function errorProbability(params) {
    return params.misunderstanding / 100 * (1 - params.understanding / 100) * (0.25 + (params.variation ?? 55) / 100 * 0.6);
  }
  class PhraseExchange {
    constructor(audio, params, memory, options = {}) {
      this.audio = audio; this.params = params; this.memory = memory; this.seed = options.seed || 240629;
      this.enabled = true; this.serial = 0; this.collectors = {}; this.jobs = []; this.lastInput = []; this.lastOutput = [];
      this.onPhrase = options.onPhrase || (() => {}); this.onEvent = options.onEvent || (() => {});
    }
    begin(voice, pitch, time) {
      if (voice === 'common') return;
      const previous = this.collectors[voice];
      if (previous?.notes.length && !previous.active.size && time - previous.last > 0.65) this.complete(voice);
      const collector = this.collectors[voice] ||= { notes: [], active: new Set(), last: time };
      collector.active.add(pitch); collector.last = time;
    }
    end(voice, pitch, time, event, onset, duration) {
      const collector = this.collectors[voice]; if (!collector) return;
      collector.active.delete(pitch); collector.last = time;
      collector.notes.push({ ...event, onset, seconds: ZMusic.clamp(duration, 0.06, 2.5) });
      if (collector.notes.length > 16) collector.notes.shift();
    }
    interpretation(input) {
      const voice = input[0].voice === 'english' ? 'japanese' : 'english';
      const rng = new ZMusic.Random(this.seed ^ ++this.serial * 65537), u = this.params.understanding / 100, p = errorProbability(this.params);
      const first = Math.min(...input.map(e => e.onset)), beat = 60 / this.params.bpm;
      const result = [];
      input.forEach((e, i) => {
        let pitch = ZMusic.inRegister(e.pitch + (voice === 'japanese' ? 12 : -12), voice);
        let offset = ZMusic.clamp(e.onset - first, 0, 7), seconds = e.seconds, error = null;
        if (rng.next() < p) {
          if (i && rng.next() < (this.params.skipChance ?? 35) / 100) return;
          pitch = ZMusic.neighbour(pitch, rng.next() < 0.5 ? -1 : 1, voice); error = 'substitute';
          offset += beat * (1 - u) * rng.next(); seconds *= 0.65 + rng.next() * 0.6;
        }
        if (u < 0.75) { offset = offset * (1 + (1 - u) * 0.12); seconds *= 0.8 + u * 0.2; }
        const note = { ...e, voice, pitch, offset, seconds, error, origin: 'interpretation', source: 'manual-memory', fromEvent: e.id };
        result.push(note);
        if (rng.next() < p * (this.params.repeatChance ?? 35) / 100) result.push({ ...note, offset: offset + beat / 2, seconds: Math.min(seconds, beat / 3), error: 'repeat' });
      });
      return result.sort((a, b) => a.offset - b.offset);
    }
    complete(voice) {
      const collector = this.collectors[voice]; delete this.collectors[voice];
      if (!collector?.notes.length) return;
      this.lastInput = collector.notes.sort((a, b) => a.onset - b.onset);
      this.lastOutput = []; this.onPhrase(this.lastInput, []);
      if (this.enabled) this.respond(this.audio.context.currentTime + 0.12);
    }
    respond(time) {
      if (!this.lastInput.length) return;
      this.lastOutput = this.interpretation(this.lastInput);
      const phrase = `direct-${this.serial}`;
      this.lastOutput.forEach((e, i) => this.jobs.push({ ...e, phrase, id: `reply-${this.serial}-${i}`, time: time + e.offset }));
      if (this.params.understanding > 72) [50,57].forEach((pitch,i) => this.jobs.push({
        voice: 'common', pitch, seconds: 1.8, time: time + 0.25, id: 'reply-common-' + this.serial + '-' + i,
        phrase, origin: 'interpretation', source: 'common-language', fromEvent: this.lastInput[0].id,
        velocity: (this.params.understanding - 72) / 28 * 0.44,
      }));
      this.jobs.sort((a, b) => a.time - b.time); this.onPhrase(this.lastInput, this.lastOutput);
    }
    replay() {
      if (!this.lastInput.length) return false;
      this.cancelJobs();
      const first = this.lastInput[0].onset, start = this.audio.context.currentTime + 0.08;
      let end = start;
      this.lastInput.forEach((e, i) => {
        const time = start + e.onset - first; end = Math.max(end, time + e.seconds);
        this.jobs.push({ ...e, time, id: `replay-${++this.serial}-${i}`, origin: 'replay', source: 'your-phrase' });
      });
      if (this.enabled) this.jobs.push({ kind: 'answer-request', time: end + 0.65 });
      this.jobs.sort((a, b) => a.time - b.time); return true;
    }
    setEnabled(enabled) {
      this.enabled = enabled;
      if (!enabled) {
        this.jobs = this.jobs.filter(e => e.origin === 'replay');
        this.pendingVisuals = (this.pendingVisuals || []).filter(e => e.origin === 'replay');
        Object.values(this.audio.synths).forEach(s => s.cancelPrefix('reply-'));
      }
    }
    cancelJobs() {
      this.jobs = []; this.pendingVisuals = [];
      Object.values(this.audio.synths).forEach(s => { s.cancelPrefix('reply-'); s.cancelPrefix('replay-'); });
    }
    cancel() { this.collectors = {}; this.cancelJobs(); }
    clear() { this.cancel(); this.lastInput = []; this.lastOutput = []; this.memory.clear(); this.onPhrase([], []); }
    update() {
      const now = this.audio.context.currentTime;
      Object.entries(this.collectors).forEach(([voice, c]) => { if (!c.active.size && now - c.last > 0.65) this.complete(voice); });
      while (this.jobs.length && this.jobs[0].time < now + 0.12) {
        const e = this.jobs.shift();
        if (e.kind === 'answer-request') { if (this.enabled) this.respond(Math.max(e.time, now + 0.04)); continue; }
        const time = Math.max(e.time, now + 0.005);
        this.audio.synths[e.voice].schedule(e.pitch, time, e.seconds, e.velocity || 0.8, e.id);
        this.pendingVisuals ||= []; this.pendingVisuals.push({ ...e, time, kind: 'note', endTime: time + e.seconds, velocity: e.velocity || 0.8 });
      }
      this.pendingVisuals ||= [];
      while (this.pendingVisuals.length && this.pendingVisuals[0].time <= now) {
        const e = this.pendingVisuals.shift();
        this.onEvent(e);
      }
    }
  }
  root.ZInteraction = { PITCHES, SequenceBank, PhraseExchange, errorProbability };
})(typeof window !== 'undefined' ? window : globalThis);
