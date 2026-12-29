/* Web Audio graph, extended from the first module. One context, three voices. */
(function (root) {
  'use strict';
  const CONFIG = {
    english: { waveforms: ['sine', 'triangle'], wave: 'sine', pan: -0.5, level: 0.9, attack: 0.035, release: 0.65, cutoff: 6800 },
    japanese: { waveforms: ['square', 'sawtooth'], wave: 'square', pan: 0.5, level: 0.48, attack: 0.012, release: 0.24, cutoff: 3100 },
    common: { waveforms: ['sine', 'triangle'], wave: 'triangle', pan: 0, level: 0.7, attack: 0.38, release: 1.65, cutoff: 4200 },
  };
  const frequency = midi => 440 * 2 ** ((midi - 69) / 12);
  function smooth(parameter, value, context, at = context.currentTime) {
    parameter.setTargetAtTime(value, at, 0.045);
  }
  function hold(parameter, now, fallback) {
    if (typeof parameter.cancelAndHoldAtTime === 'function') parameter.cancelAndHoldAtTime(now);
    else { parameter.cancelScheduledValues(now); parameter.setValueAtTime(fallback, now); }
  }
  function createDistortionCurve(amount = 24) {
    const curve = new Float32Array(4096);
    for (let i = 0; i < curve.length; i++) {
      const x = i * 2 / (curve.length - 1) - 1;
      curve[i] = Math.tanh(x * (1 + amount / 8)) / Math.tanh(1 + amount / 8);
    }
    return curve;
  }
  function createReverbImpulse(context, duration = 1.7, seed = 193) {
    const impulse = context.createBuffer(2, Math.floor(context.sampleRate * duration), context.sampleRate);
    const rng = new ZMusic.Random(seed);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < data.length; i++) data[i] = (rng.next() * 2 - 1) * (1 - i / data.length) ** 2.6;
    }
    return impulse;
  }
  class EffectsChain {
    constructor(context, impulse) {
      this.context = context;
      this.input = context.createGain(); this.output = context.createGain();
      this.filter = context.createBiquadFilter(); this.filter.type = 'lowpass'; this.filter.Q.value = 0.55;
      this.cleanGain = context.createGain(); this.drive = context.createGain();
      this.distortion = context.createWaveShaper(); this.distortion.curve = createDistortionCurve(); this.distortion.oversample = '2x';
      this.distortionGain = context.createGain();
      this.delay = context.createDelay(1); this.delay.delayTime.value = 0.3125;
      this.delayFeedback = context.createGain(); this.delayFilter = context.createBiquadFilter();
      this.delayFilter.type = 'lowpass'; this.delayFilter.frequency.value = 2800;
      this.delayGain = context.createGain(); this.reverb = context.createConvolver(); this.reverb.buffer = impulse;
      this.reverbGain = context.createGain(); this.chorusDelay = context.createDelay(0.05); this.chorusDelay.delayTime.value = 0.016;
      this.chorusGain = context.createGain(); this.modulationOscillator = context.createOscillator();
      this.modulationOscillator.frequency.value = 0.55; this.modulationDepth = context.createGain();
      [this.distortionGain, this.delayGain, this.reverbGain, this.chorusGain, this.delayFeedback, this.modulationDepth].forEach(n => n.gain.value = 0);
      this.input.connect(this.filter);
      this.filter.connect(this.cleanGain).connect(this.output);
      this.filter.connect(this.drive).connect(this.distortion).connect(this.distortionGain).connect(this.output);
      this.filter.connect(this.delay).connect(this.delayGain).connect(this.output);
      this.delay.connect(this.delayFilter).connect(this.delayFeedback).connect(this.delay);
      this.filter.connect(this.reverb).connect(this.reverbGain).connect(this.output);
      this.filter.connect(this.chorusDelay).connect(this.chorusGain).connect(this.output);
      this.modulationOscillator.connect(this.modulationDepth).connect(this.chorusDelay.delayTime);
      this.modulationOscillator.start();
    }
    setAmounts({ distortion: d, delay: t, reverb: r, chorus: c }, cutoff, bpm) {
      smooth(this.cleanGain.gain, 1 - d * 0.28 - c * 0.12, this.context);
      smooth(this.drive.gain, 1 + d * 7, this.context);
      smooth(this.distortionGain.gain, d * 0.12, this.context);
      smooth(this.delayGain.gain, t * 0.3, this.context);
      smooth(this.delayFeedback.gain, t * 0.4, this.context);
      smooth(this.delay.delayTime, Math.min(0.8, 60 / bpm * 0.75), this.context);
      smooth(this.reverbGain.gain, r * 0.36, this.context);
      smooth(this.chorusGain.gain, c * 0.28, this.context);
      smooth(this.modulationDepth.gain, c * 0.0035, this.context);
      smooth(this.filter.frequency, cutoff, this.context);
    }
    dispose() {
      this.modulationOscillator.stop();
      Object.values(this).forEach(n => { if (n && typeof n.disconnect === 'function') n.disconnect(); });
    }
  }
  class PolySynth {
    constructor(context, name, destination, impulse, settings) {
      this.context = context; this.name = name; this.config = CONFIG[name]; this.settings = settings;
      this.impulse = impulse; this.waveform = settings.wave; this.voices = new Map(); this.events = new Set();
      this.input = context.createGain(); this.pan = context.createStereoPanner(); this.output = context.createGain();
      this.analyser = context.createAnalyser(); this.analyser.fftSize = 256; this.samples = new Float32Array(256);
      this.effects = new EffectsChain(context, impulse);
      this.input.connect(this.effects.input); this.effects.output.connect(this.pan).connect(this.output).connect(destination);
      this.output.connect(this.analyser);
      this.pan.pan.value = settings.pan; this.output.gain.value = settings.volume * this.config.level;
    }
    update(params) {
      const dirty = this.name === 'english' ? params.perspective / 100 : this.name === 'japanese' ? 1 - params.perspective / 100 : 0.55;
      const conflict = 0.8 + (1 - params.understanding / 100) * 0.4;
      const amount = (0.25 + params.colour / 100 * 1.2) * dirty * conflict;
      const effective = Object.fromEntries(Object.entries(this.settings.effects).map(([k, v]) => [k, Math.min(1, v * amount)]));
      const cutoff = Math.max(450, this.settings.cutoff * (0.35 + params.filter / 100 * 0.65) * (1 - dirty * 0.55));
      this.effects.setAmounts(effective, cutoff, params.bpm);
      smooth(this.output.gain, this.settings.muted ? 0 : this.settings.volume * this.config.level, this.context);
      smooth(this.pan.pan, this.settings.pan, this.context);
    }
    setWaveform(wave) {
      if (!this.config.waveforms.includes(wave)) return;
      this.waveform = this.settings.wave = wave;
      this.events.forEach(v => { v.oscillator.type = wave; });
    }
    createNote(pitch, time, velocity, id) {
      const oscillator = this.context.createOscillator(), envelope = this.context.createGain();
      oscillator.type = this.waveform; oscillator.frequency.value = frequency(pitch);
      const attack = this.settings.attack, peak = 0.105 * Math.max(0, velocity), sustain = peak * 0.72;
      envelope.gain.setValueAtTime(0, time);
      envelope.gain.linearRampToValueAtTime(peak, time + attack);
      envelope.gain.linearRampToValueAtTime(sustain, time + attack + 0.12);
      oscillator.connect(envelope).connect(this.input);
      const voice = { oscillator, envelope, pitch, id, start: time, attack, peak, sustain, sources: new Set(), end: Infinity };
      this.events.add(voice);
      oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); this.events.delete(voice); };
      oscillator.start(time);
      return voice;
    }
    levelAt(voice, time) {
      const elapsed = Math.max(0, time - voice.start);
      return elapsed < voice.attack ? voice.peak * elapsed / voice.attack : elapsed < voice.attack + 0.12
        ? voice.peak + (voice.sustain - voice.peak) * (elapsed - voice.attack) / 0.12 : voice.sustain;
    }
    release(voice, time, release = this.settings.release) {
      const at = Math.max(time, voice.start), level = this.levelAt(voice, at);
      // Explicit cancellation is deterministic both in realtime and OfflineAudioContext.
      voice.envelope.gain.cancelScheduledValues(at);
      if (at > this.context.currentTime + 0.001) voice.envelope.gain.linearRampToValueAtTime(level, at);
      else voice.envelope.gain.setValueAtTime(level, at);
      voice.envelope.gain.linearRampToValueAtTime(0, at + release);
      voice.end = at + release + 0.005;
      voice.oscillator.stop(voice.end);
    }
    schedule(pitch, time, duration, velocity = 0.7, id = '') {
      if (velocity < 0.002) return null;
      const voice = this.createNote(pitch, time, velocity, id);
      this.release(voice, time + duration);
      return voice;
    }
    noteOn(pitch, source) {
      const existing = this.voices.get(pitch);
      if (existing) { existing.sources.add(source); return false; }
      const voice = this.createNote(pitch, this.context.currentTime, 0.85, `manual-${source}`);
      voice.sources.add(source); this.voices.set(pitch, voice); return true;
    }
    noteOff(pitch, source) {
      const voice = this.voices.get(pitch); if (!voice) return null;
      voice.sources.delete(source); if (voice.sources.size) return null;
      this.release(voice, this.context.currentTime); this.voices.delete(pitch); return voice;
    }
    releaseAll() { this.voices.forEach((v, pitch) => [...v.sources].forEach(source => this.noteOff(pitch, source))); }
    stopAll() {
      const now = this.context.currentTime;
      this.events.forEach(voice => {
        // Future sources are stopped before they start; active ones get a short fade.
        try {
          hold(voice.envelope.gain, now, this.levelAt(voice, now));
          voice.envelope.gain.linearRampToValueAtTime(0, now + 0.012);
          voice.oscillator.stop(now + 0.015);
        } catch (_) { /* A completed source may await its ended event. */ }
      });
      this.voices.clear();
    }
    cancelPrefix(prefix) {
      const now = this.context.currentTime;
      this.events.forEach(voice => {
        if (!voice.id?.startsWith(prefix)) return;
        try { hold(voice.envelope.gain, now, this.levelAt(voice, now)); voice.envelope.gain.linearRampToValueAtTime(0, now + 0.015); voice.oscillator.stop(now + 0.02); } catch (_) { /* Already ended. */ }
      });
    }
    resetEffects() {
      // Called behind the closed master gate: no old delay or reverb survives.
      this.input.disconnect(); this.effects.dispose();
      this.effects = new EffectsChain(this.context, this.impulse);
      this.input.connect(this.effects.input); this.effects.output.connect(this.pan);
    }
    rms() {
      this.analyser.getFloatTimeDomainData(this.samples);
      return Math.sqrt(this.samples.reduce((sum, v) => sum + v * v, 0) / this.samples.length);
    }
  }
  class MasterOutput {
    constructor(context) {
      this.context = context; this.input = context.createGain(); this.compressor = context.createDynamicsCompressor();
      this.compressor.threshold.value = -18; this.compressor.knee.value = 18; this.compressor.ratio.value = 5;
      this.compressor.attack.value = 0.005; this.compressor.release.value = 0.24;
      this.ceiling = context.createWaveShaper();
      // Transparent below 0.82; a bounded soft ceiling protects accidental large chords.
      const curve = new Float32Array(4097);
      for (let i = 0; i < curve.length; i++) {
        const x = i * 2 / (curve.length - 1) - 1, a = Math.abs(x);
        curve[i] = Math.sign(x) * (a < 0.82 ? a : 0.82 + 0.14 * Math.tanh((a - 0.82) / 0.14));
      }
      this.ceiling.curve = curve; this.gate = context.createGain();
      this.input.connect(this.compressor).connect(this.ceiling).connect(this.gate).connect(context.destination);
      this.splitter = context.createChannelSplitter(2); this.gate.connect(this.splitter);
      this.analysers = [context.createAnalyser(), context.createAnalyser()];
      this.buffers = this.analysers.map((a, i) => { a.fftSize = 512; this.splitter.connect(a, i); return new Float32Array(512); });
    }
    levels() {
      return this.analysers.map((a, i) => { a.getFloatTimeDomainData(this.buffers[i]); return Math.sqrt(this.buffers[i].reduce((s, v) => s + v * v, 0) / this.buffers[i].length); });
    }
  }
  class DrumMachine {
    constructor(context, destination, impulse) {
      this.context = context; this.output = context.createGain(); this.output.gain.value = 0.4; this.output.connect(destination);
      this.impulse = impulse; this.active = new Set(); this.gains = new Map();
      this.noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
      const data = this.noise.getChannelData(0), rng = new ZMusic.Random(1239);
      for (let i = 0; i < data.length; i++) data[i] = rng.next() * 2 - 1;
      this.room();
    }
    room() {
      this.space = this.context.createConvolver(); this.space.buffer = this.impulse;
      this.spaceGain = this.context.createGain(); this.spaceGain.gain.value = 0.1;
      this.space.connect(this.spaceGain).connect(this.output);
    }
    track(source, nodes, time, duration) {
      this.active.add(source); this.gains.set(source, nodes[nodes.length - 1]);
      source.onended = () => { source.disconnect(); nodes.forEach(n => n.disconnect()); this.active.delete(source); this.gains.delete(source); };
      source.start(time); source.stop(time + duration);
    }
    kick(time = this.context.currentTime) {
      const o = this.context.createOscillator(), g = this.context.createGain();
      o.frequency.setValueAtTime(140, time); o.frequency.exponentialRampToValueAtTime(44, time + 0.15);
      g.gain.setValueAtTime(0, time); g.gain.linearRampToValueAtTime(0.65, time + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, time + 0.36);
      o.connect(g).connect(this.output); this.track(o, [g], time, 0.38);
    }
    noiseHit(time, duration, frequency, type, level, clap = false) {
      const n = this.context.createBufferSource(), f = this.context.createBiquadFilter(), g = this.context.createGain();
      n.buffer = this.noise; f.type = type; f.frequency.value = frequency; f.Q.value = 0.7;
      g.gain.setValueAtTime(0, time);
      if (clap) {
        for (let i = 0; i < 3; i++) { const t = time + i * 0.018; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(level, t + 0.002); g.gain.exponentialRampToValueAtTime(0.01, t + 0.016); }
        g.gain.setValueAtTime(level * 0.6, time + 0.054); g.gain.exponentialRampToValueAtTime(0.0001, time + duration);
      } else { g.gain.linearRampToValueAtTime(level, time + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, time + duration); }
      n.connect(f).connect(g).connect(this.output); if (clap) g.connect(this.space);
      this.track(n, [f, g], time, duration + 0.01);
    }
    snare(time = this.context.currentTime) {
      this.noiseHit(time, 0.17, 1500, 'highpass', 0.32);
      const o = this.context.createOscillator(), g = this.context.createGain(); o.type = 'triangle'; o.frequency.value = 180;
      g.gain.setValueAtTime(0, time); g.gain.linearRampToValueAtTime(0.16, time + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, time + 0.12);
      o.connect(g).connect(this.output); this.track(o, [g], time, 0.14);
    }
    hat(time = this.context.currentTime) { this.noiseHit(time, 0.045, 7200, 'highpass', 0.18); }
    clap(time = this.context.currentTime) { this.noiseHit(time, 0.22, 1400, 'bandpass', 0.36, true); }
    play(name, time) { this[name](time); }
    stopAll() {
      this.active.forEach(source => {
        try {
          const now = this.context.currentTime, gain = this.gains.get(source).gain;
          hold(gain, now, gain.value); gain.linearRampToValueAtTime(0, now + 0.012); source.stop(now + 0.015);
        } catch (_) { /* Already ended. */ }
      });
          }
    resetRoom() {
      this.space.disconnect(); this.spaceGain.disconnect(); this.room();
    }
  }
  class AudioEngine {
    constructor(voices, params, context = null) {
      const Context = root.AudioContext || root.webkitAudioContext;
      this.context = context || new Context(); this.master = new MasterOutput(this.context);
      this.impulse = createReverbImpulse(this.context);
      this.synths = Object.fromEntries(Object.keys(CONFIG).map(name => [name, new PolySynth(this.context, name, this.master.input, this.impulse, voices[name])]));
      this.drums = new DrumMachine(this.context, this.master.input, this.impulse);
      this.apply(params, false);
    }
    async resume() { if (this.context.state === 'suspended') await this.context.resume(); }
    apply(params, dialogue = false) {
      this.lastParams = params; this.lastDialogue = dialogue;
      Object.values(this.synths).forEach(s => s.update(params));
      const drumLevel = params.drumVolume / 100 * 0.65 * (dialogue ? params.rhythmLevel : 1);
      smooth(this.drums.output.gain, drumLevel, this.context);
      smooth(this.master.input.gain, params.master / 100, this.context);
    }
    stopAll() {
      const now = this.context.currentTime;
      clearTimeout(this.resetTimer);
      hold(this.master.gate.gain, now, this.master.gate.gain.value);
      this.master.gate.gain.linearRampToValueAtTime(0, now + 0.012);
      Object.values(this.synths).forEach(s => s.stopAll()); this.drums.stopAll();
      this.resetTimer = setTimeout(() => {
        Object.values(this.synths).forEach(s => s.resetEffects()); this.drums.resetRoom();
        if (this.lastParams) this.apply(this.lastParams, this.lastDialogue);
        this.master.gate.gain.cancelScheduledValues(this.context.currentTime);
        this.master.gate.gain.setValueAtTime(0, this.context.currentTime);
        this.master.gate.gain.linearRampToValueAtTime(1, this.context.currentTime + 0.012);
      }, 20);
    }
    close() { this.stopAll(); clearTimeout(this.resetTimer); Object.values(this.synths).forEach(s => s.effects.dispose()); return this.context.close(); }
  }
  root.ZAudio = { CONFIG, frequency, smooth, createReverbImpulse, createDistortionCurve, EffectsChain, PolySynth, MasterOutput, DrumMachine, AudioEngine };
})(typeof window !== 'undefined' ? window : globalThis);
