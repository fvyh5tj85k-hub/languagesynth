/* Musical control data. This file has no DOM, network or audio-device dependencies. */
(function (root) {
  'use strict';
  const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
  const TOTAL_BARS = 48;
  const ACTS = [
    { name: 'SILENCE', title: 'Ещё не слышать', start: 0, end: 8, easing: 'easeIn', pattern: 'silence' },
    { name: 'CONTACT', title: 'Попытка ответа', start: 8, end: 18, easing: 'easeOut', pattern: 'contact' },
    { name: 'CONFLICT', title: 'Слова пересекаются', start: 18, end: 30, easing: 'easeInOut', pattern: 'conflict' },
    { name: 'UNDERSTANDING', title: 'Найти общий язык', start: 30, end: 42, easing: 'smoothstep', pattern: 'together' },
    { name: 'FAREWELL', title: 'Оставить место тишине', start: 42, end: 48, easing: 'linear', pattern: 'farewell' },
  ];
  const EASING = {
    linear: t => t,
    easeIn: t => t * t,
    easeOut: t => 1 - (1 - t) ** 2,
    easeInOut: t => t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2,
    smoothstep: t => t * t * (3 - 2 * t),
  };
  // Values at the six boundaries; the ending returns towards the opening palette.
  const TRACKS = {
    understanding: [16, 28, 54, 22, 96, 16],
    perspective: [24, 70, 30, 82, 50, 24],
    misunderstanding: [48, 42, 58, 88, 8, 48],
    density: [20, 38, 63, 94, 58, 20],
    colour: [30, 43, 52, 83, 35, 30],
    filter: [52, 67, 78, 42, 84, 52],
    englishLevel: [0.52, 0.72, 0.82, 0.9, 0.7, 0.12],
    japaneseLevel: [0.32, 0.55, 0.7, 0.84, 0.62, 0.08],
    commonLevel: [0, 0, 0, 0, 0.78, 0],
    rhythmLevel: [0.15, 0.45, 0.72, 0.92, 0.62, 0],
    tension: [8, 20, 45, 96, 14, 8],
  };
  const PATTERNS = {
    silence: [[0], [], [10], []],
    contact: [[0, 8], [12], [2, 6, 10, 14], []],
    conflict: [[0, 3, 8, 10], [4, 12], [0, 2, 3, 6, 8, 10, 11, 14], [7, 15]],
    together: [[0, 8], [4, 12], [0, 2, 4, 6, 8, 10, 12, 14], [12]],
    farewell: [[0], [], [6, 14], []],
    empty: [[], [], [], []],
  };
  const matrix = name => PATTERNS[name].map(row => Array.from({ length: 16 }, (_, i) => row.includes(i)));
  class Random {
    constructor(seed) { this.seed = seed >>> 0; }
    next() {
      let t = this.seed += 0x6D2B79F5;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    }
    pick(values) { return values[Math.floor(this.next() * values.length)]; }
  }
  function actAt(beat) {
    const bar = ((beat / 4) % TOTAL_BARS + TOTAL_BARS) % TOTAL_BARS;
    return ACTS.find(a => bar >= a.start && bar < a.end) || ACTS[0];
  }
  function trajectory(key, beat) {
    const act = actAt(beat), index = ACTS.indexOf(act);
    const bar = ((beat / 4) % TOTAL_BARS + TOTAL_BARS) % TOTAL_BARS;
    const t = EASING[act.easing](clamp((bar - act.start) / (act.end - act.start)));
    return TRACKS[key][index] + (TRACKS[key][index + 1] - TRACKS[key][index]) * t;
  }
  class Automation {
    constructor(params) { this.params = params; this.enabled = true; this.overrides = new Map(); }
    manual(key, value, beat) {
      this.params[key] = value;
      if (key in TRACKS) this.overrides.set(key, { value, until: Infinity, duration: 4, sticky: true });
    }
    toggle(enabled, beat) { this.enabled = enabled; if (enabled) this.resume(beat); }
    resume(beat) {
      Object.keys(TRACKS).forEach(key => this.overrides.set(key, { value: this.params[key], until: beat, duration: 4 }));
    }
    transition(beat) {
      Object.keys(TRACKS).forEach(key => { if (!this.overrides.get(key)?.sticky) this.overrides.set(key, { value: this.params[key], until: beat, duration: 4 }); });
    }
    update(beat, clock = beat) {
      if (!this.enabled) return;
      Object.keys(TRACKS).forEach(key => {
        let value = trajectory(key, beat);
        const hand = this.overrides.get(key);
        if (hand) {
          if (clock <= hand.until) value = hand.value;
          else if (clock < hand.until + hand.duration) {
            const t = EASING.smoothstep((clock - hand.until) / hand.duration);
            value = hand.value + (value - hand.value) * t;
          } else this.overrides.delete(key);
        }
        this.params[key] = value;
      });
    }
    reset() { this.overrides.clear(); }
  }
  class Memory {
    constructor(limit = 96) { this.limit = limit; this.events = { english: [], japanese: [], common: [] }; this.serial = 0; }
    remember(event) {
      const stored = { ...event, id: event.id || `heard-${++this.serial}` };
      const list = this.events[event.voice];
      list.push(stored);
      if (list.length > this.limit) list.splice(0, list.length - this.limit);
      return stored;
    }
    phrase(voice, preferManual = false) {
      const list = this.events[voice];
      if (!list.length) return [];
      const latest = list[list.length - 1];
      const hand = preferManual && [...list].reverse().find(e => e.origin === 'manual' && e.onsetBeat >= latest.onsetBeat - 8);
      const phrase = (hand || latest).phrase;
      return list.filter(e => e.phrase === phrase).slice(-8);
    }
    clear() { Object.values(this.events).forEach(list => list.splice(0)); this.serial = 0; }
  }
  const DORIAN = [0, 2, 3, 5, 7, 9, 10]; // Relative to D, including F natural and B natural.
  const QUESTION = [62, 65, 69, 67, 64, 62];
  const ANSWER = [74, 76, 79, 77, 76, 74];
  function inRegister(pitch, voice) {
    const lo = voice === 'english' ? 48 : 69;
    const hi = voice === 'english' ? 71 : 84;
    while (pitch < lo) pitch += 12;
    while (pitch > hi) pitch -= 12;
    return pitch;
  }
  function neighbour(pitch, direction, voice) {
    let next = pitch;
    do { next += direction; } while (!DORIAN.includes(((next - 2) % 12 + 12) % 12));
    return inRegister(next, voice);
  }
  class Score {
    constructor(seed, memory) { this.seed = seed >>> 0; this.memory = memory; this.cache = new Map(); this.responses = []; }
    reset(seed = this.seed) { this.seed = seed >>> 0; this.memory.clear(); this.cache.clear(); this.responses = []; }
    theme(voice, bar, sparse = false) {
      const pitches = voice === 'english' ? QUESTION : ANSWER;
      const steps = sparse ? [0, 6, 12] : voice === 'english' ? [0, 3, 6, 9, 12, 14] : [1, 4, 6, 10, 12, 14];
      return steps.map((step, i) => ({
        pitch: pitches[i % pitches.length], step, duration: sparse ? 4 : voice === 'english' ? 2.4 : 1.3,
        velocity: voice === 'english' ? 0.76 : 0.56,
        phrase: `${voice}-theme-${bar}`, source: 'theme', fromEvent: null, error: null,
      }));
    }
    reply(voice, bar, params, rng) {
      const other = voice === 'english' ? 'japanese' : 'english';
      const heard = this.memory.phrase(other, true);
      if (!heard.length) return this.theme(voice, bar);
      const u = params.understanding / 100;
      const take = Math.max(2, Math.ceil(heard.length * (0.4 + u * 0.6)));
      const firstStep = Math.min(...heard.map(e => e.step));
      const phrase = heard.slice(0, take).map((event, i) => ({
        pitch: inRegister(event.pitch, voice),
        step: clamp(Math.round(event.step - firstStep + (u > 0.65 ? 1 : 2)), 0, 15),
        duration: clamp(event.duration * (voice === 'english' ? 1.15 : 0.8), 0.65, 4),
        velocity: clamp(event.velocity * 0.88, 0.3, 0.8),
        phrase: `${voice}-reply-${bar}`, source: event.origin === 'manual' ? 'manual-memory' : 'memory',
        fromEvent: event.id, error: null,
      }));
      // Low understanding keeps the remembered rhythm but can replace the contour
      // with the character's own authored answer, still preserving event ancestry.
      if (u < 0.5) phrase.forEach((e, i) => { if (rng.next() > u) e.pitch = (voice === 'english' ? QUESTION : ANSWER)[i % 6]; });
      this.responses.push({ bar, voice, fromVoice: other, eventIds: heard.map(e => e.id), understanding: params.understanding });
      if (this.responses.length > 64) this.responses.shift();
      return phrase;
    }
    misunderstand(events, voice, params, rng) {
      const probability = params.misunderstanding / 100 * (1 - params.understanding / 100) * 0.85;
      const result = [];
      events.forEach((original, i) => {
        const event = { ...original };
        if (rng.next() < probability) {
          const kind = rng.pick(['omit', 'substitute', 'duration', 'late', 'repeat', 'interrupt', 'intensity']);
          event.error = kind;
          if (kind === 'omit' && i > 0) { result.push({ ...event, silent: true }); return; }
          if (kind === 'substitute') event.pitch = neighbour(event.pitch, rng.next() < 0.5 ? -1 : 1, voice);
          if (kind === 'duration') event.duration *= rng.next() < 0.5 ? 0.55 : 1.4;
          if (kind === 'late') event.step = Math.min(15, event.step + 1);
          if (kind === 'interrupt') event.step = Math.max(0, event.step - 2);
          if (kind === 'intensity') event.velocity *= 0.55;
          if (kind === 'repeat' && event.step < 15) result.push({ ...event, step: event.step + 1, duration: 0.7 });
        }
        result.push(event);
      });
      return result.sort((a, b) => a.step - b.step);
    }
    planBar(absoluteBar, params) {
      if (this.cache.has(absoluteBar)) return this.cache.get(absoluteBar);
      const bar = absoluteBar % TOTAL_BARS, cycle = Math.floor(absoluteBar / TOTAL_BARS);
      const act = actAt(bar * 4), index = ACTS.indexOf(act);
      const rng = new Random(this.seed ^ Math.imul(absoluteBar + 1, 2654435761));
      const phrases = { english: [], japanese: [], common: [] };
      if (index === 0) {
        if (bar % 2 === 0) phrases.english = this.theme('english', absoluteBar, true);
        if (bar === 3 || bar === 7) phrases.japanese = this.reply('japanese', absoluteBar, params, rng).slice(0, 2);
      } else if (index === 1) {
        const voice = bar % 2 === 0 ? 'english' : 'japanese';
        phrases[voice] = voice === 'english' && bar % 4 === 0 ? this.theme(voice, absoluteBar) : this.reply(voice, absoluteBar, params, rng);
      } else if (index === 2) {
        phrases.english = bar % 3 === 0 ? this.reply('english', absoluteBar, params, rng) : this.theme('english', absoluteBar);
        phrases.japanese = this.reply('japanese', absoluteBar, params, rng);
        phrases.japanese.forEach(e => { e.step = Math.max(0, e.step - 1); e.duration *= 0.75; });
      } else if (index === 3) {
        if (bar % 2 === 0) phrases.english = this.theme('english', absoluteBar);
        else phrases.japanese = this.reply('japanese', absoluteBar, params, rng);
        if (params.understanding > 78 && bar % 4 === 3) phrases.english = this.reply('english', absoluteBar, params, rng).slice(0, 3);
      } else {
        if (bar === 42 || bar === 44) phrases.english = this.theme('english', absoluteBar, true).slice(0, 2);
        if (bar === 43 || bar === 46) phrases.japanese = this.reply('japanese', absoluteBar, params, rng).slice(0, bar === 46 ? 2 : 3);
      }
      ['english', 'japanese'].forEach(voice => {
        let phrase = phrases[voice];
        // Phrase openings survive thinning, giving each theme a recognisable anchor.
        phrase = phrase.filter((e, i) => i === 0 || rng.next() < 0.3 + params.density / 100 * 0.7);
        if (cycle % 2 && phrase.length > 2) phrase[phrase.length - 1].duration *= 1.2;
        phrases[voice] = this.misunderstand(phrase, voice, params, rng);
      });
      if (params.understanding >= 72 && bar % 2 === 0 && bar >= 8) {
        const chords = [[50, 57, 60, 64], [55, 59, 62, 64], [48, 55, 59, 62], [45, 52, 55, 60]];
        const chord = bar >= 42 ? chords[0] : chords[Math.floor(bar / 2) % chords.length];
        phrases.common = chord.map(pitch => ({ pitch, step: 0, duration: 10, velocity: 0.48, phrase: `common-${absoluteBar}`, source: 'shared-harmony', error: null }));
      }
      if (bar === 47) phrases.common = [50, 57, 64].map(pitch => ({ pitch, step: 0, duration: 7, velocity: 0.3, phrase: `farewell-${absoluteBar}`, source: 'resolution', error: null }));
      const result = Object.entries(phrases).flatMap(([voice, notes]) => notes.map((n, i) => ({ ...n, voice, id: `s${this.seed}-b${absoluteBar}-${voice}-${i}`, bar, absoluteBar, act: act.name, origin: 'dialogue' })));
      this.cache.set(absoluteBar, result);
      // Only a few bars are needed; restarting or seeking resets the memory separately.
      if (this.cache.size > 4) this.cache.delete(this.cache.keys().next().value);
      return result;
    }
  }

  class Transport {
    constructor(audio, params, options = {}) {
      this.audio = audio; this.context = audio.context; this.params = params;
      this.memory = new Memory(); this.score = new Score(options.seed || 240629, this.memory);
      this.automation = new Automation(params);
      this.mode = 'manual'; this.playing = false; this.tick = 0; this.nextTime = 0;
      this.timer = null; this.queue = []; this.segments = []; this.pattern = matrix('contact');
      this.patternMode = 'auto'; this.patternName = 'contact'; this.lastAct = null;
      this.audit = []; this.onEvent = options.onEvent || (() => {}); this.onPattern = options.onPattern || (() => {});
      this.onState = options.onState || (() => {}); this.apply = options.apply || (() => {});
      this.stoppedBeat = 0; this.loop = true; this.finishing = false;
      this.clockTick = 0; this.scoreEpoch = 0; this.pendingAct = null; this.pendingDisplay = null; this.holding = false; this.heldAct = null; this.rhythmEnabled = true; this.sequences = null;
    }
    position(time = this.context.currentTime) {
      if (!this.playing) return this.stoppedBeat;
      const segment = [...this.segments].reverse().find(s => s.time <= time);
      return segment ? segment.beat + Math.max(0, time - segment.time) / segment.secondsPerBeat : this.tick / 4;
    }
    controlBeat(time = this.context.currentTime) {
      const segment = [...this.segments].reverse().find(s => s.time <= time);
      return segment ? segment.clockBeat + Math.max(0, time - segment.time) / segment.secondsPerBeat : this.clockTick / 4;
    }
    requestAct(bar) {
      if (!this.playing || this.mode !== 'dialogue') { this.start('dialogue', bar); return; }
      this.pendingAct = bar; this.onState();
    }
    holdAct(enabled) { this.holding = enabled; this.heldAct = ACTS.indexOf(actAt(this.position())); this.onState(); }
    start(mode = 'dialogue', bar = 0) {
      if (this.playing && this.mode === mode) return;
      this.stop(); this.mode = mode; this.tick = bar * 16; this.stoppedBeat = bar * 4;
      this.automation.overrides.forEach((value,key) => { if (!value.sticky) this.automation.overrides.delete(key); });
      this.score.reset(); this.lastAct = null; this.audit = []; this.finishing = false;
      this.clockTick = 0; this.scoreEpoch = 0; this.pendingAct = null; this.pendingDisplay = null;
      this.nextTime = this.context.currentTime + 0.06; this.playing = true;
      if (mode === 'dialogue') this.automation.update(this.tick / 4);
      this.apply(); this.schedule(); this.timer = setInterval(() => this.schedule(), 25); this.onState();
    }
    seek(bar) { this.requestAct(bar); }
    stop() {
      this.stoppedBeat = this.playing ? this.position() : this.stoppedBeat;
      this.playing = false; this.holding = false; this.heldAct = null; clearInterval(this.timer); this.timer = null;
      this.queue = []; this.segments = []; this.pendingAct = null; this.pendingDisplay = null; this.audio.stopAll(); this.onState();
    }
    restart(seed = this.score.seed) {
      const wasPlaying = this.playing, mode = this.mode;
      this.stop(); this.score.reset(seed); this.stoppedBeat = 0; this.tick = 0;
      if (wasPlaying) this.start(mode); else this.onState();
    }
    setPattern(name, user = true) {
      this.pattern = matrix(name); this.patternName = name; this.patternMode = user ? 'user' : 'auto'; this.onPattern();
    }
    schedule() {
      if (!this.playing || this.finishing) return;
      const now = this.context.currentTime;
      this.automationBeat = this.position(now);
      if (this.mode === 'dialogue') this.automation.update(this.automationBeat, this.controlBeat(now));
      this.apply();
      // Recover from a blocked main thread without launching a burst of past notes.
      if (this.nextTime < now - 0.2) {
        const skip = Math.ceil((now - this.nextTime) / (60 / this.params.bpm / 2)) * 2;
        this.tick += skip; this.clockTick += skip; this.nextTime = now + 0.04;
      }
      while (this.nextTime < now + 0.12) {
        if (this.mode === 'dialogue' && this.tick % 16 === 0) {
          let destination = this.pendingAct;
          if (destination === null && this.holding) {
            const held = ACTS[this.heldAct ?? ACTS.indexOf(actAt(Math.max(0, this.tick / 4 - 0.01)))];
            if (this.tick / 16 % TOTAL_BARS >= held.end || this.tick / 16 % TOTAL_BARS < held.start) destination = held.start;
          }
          if (destination !== null) {
            this.tick = Math.floor(this.tick / (TOTAL_BARS * 16)) * TOTAL_BARS * 16 + destination * 16;
            this.scoreEpoch++; this.score.cache.clear(); this.lastAct = null;
            if (this.holding) this.heldAct = ACTS.indexOf(actAt(destination * 4));
            this.pendingDisplay = { bar: destination, time: this.nextTime }; this.pendingAct = null;
            this.automation.transition(this.clockTick / 4);
            this.queue.push({ kind: 'act', time: this.nextTime, bar: destination }); this.onState();
          }
        }
        if (this.mode === 'dialogue' && !this.loop && this.tick >= TOTAL_BARS * 16) {
          this.finishing = true;
          this.queue.push({ kind: 'finish', time: this.nextTime });
          clearInterval(this.timer); this.timer = null; break;
        }
        const time = this.nextTime, step = this.tick % 16, absoluteBar = Math.floor(this.tick / 16);
        const bar = absoluteBar % TOTAL_BARS, act = actAt(bar * 4);
        const secondsPerBeat = 60 / this.params.bpm;
        if (step === 0 && this.mode === 'dialogue') {
          if (this.patternMode === 'auto' && act.name !== this.lastAct) this.setPattern(act.pattern, false);
          this.lastAct = act.name;
        }
        this.segments.push({ time, beat: this.tick / 4, clockBeat: this.clockTick / 4, secondsPerBeat });
        if (this.segments.length > 32) this.segments.shift();
        const hits = [];
        const ending = this.mode === 'dialogue' && bar >= 46;
        this.pattern.forEach((row, i) => {
          if (this.rhythmEnabled && row[step] && !ending) { this.audio.drums.play(['kick', 'snare', 'hat', 'clap'][i], time); hits.push(i); }
        });
        this.queue.push({ kind: 'step', time, step, bar, act: act.name, hits });
        const authored = this.mode === 'dialogue' ? this.score.planBar(absoluteBar + this.scoreEpoch * TOTAL_BARS, this.params).filter(e => e.step === step && this.sequences?.voices[e.voice].mode !== 'user') : [];
        const edited = (this.sequences?.eventsAt(step) || []).map((e, i) => ({ ...e, id: 'sequence-' + this.clockTick + '-' + e.voice + '-' + i, bar, absoluteBar, act: act.name }));
        if (authored.length || edited.length) {
          [...authored, ...edited].forEach(event => {
            if (event.silent) { this.queue.push({ ...event, time, kind: 'error' }); return; }
            const expression = event.voice === 'common'
              ? Math.max(this.params.commonLevel, (this.params.understanding / 100 - 0.72) * 1.5)
              : this.params[`${event.voice}Level`];
            // Farewell follows the score envelope, including its final silence.
            const level = event.origin === 'sequence' ? 1 : bar >= 42 && event.voice === 'common' ? this.params.commonLevel : expression;
            const durationSeconds = event.duration * secondsPerBeat / 4;
            this.audio.synths[event.voice].schedule(event.pitch, time, durationSeconds, event.velocity * Math.max(0, level), event.id);
            const heard = this.memory.remember({ ...event, onsetBeat: this.tick / 4, durationBeats: event.duration / 4, intensity: event.velocity * Math.max(0, level) });
            this.audit.push({ ...heard, time, durationSeconds });
            if (this.audit.length > 512) this.audit.shift();
            this.queue.push({ ...heard, time, kind: 'note', endTime: time + durationSeconds });
          });
        }
        const swing = clamp(this.params.swing / 100, 0, 0.6) * 0.66;
        this.nextTime += secondsPerBeat / 4 * (this.tick % 2 === 0 ? 1 + swing : 1 - swing);
        this.tick++; this.clockTick++;
      }
    }
    visuals() {
      const now = this.context.currentTime;
      while (this.queue.length && this.queue[0].time <= now) {
        const event = this.queue.shift();
        if (event.kind === 'finish') { this.stop(); this.stoppedBeat = TOTAL_BARS * 4 - 0.0001; }
        if (event.kind === 'act') { this.pendingDisplay = null; this.onState(); }
        this.onEvent(event);
      }
    }
  }
  root.ZMusic = { ACTS, TOTAL_BARS, TRACKS, EASING, PATTERNS, matrix, Random, Memory, Automation, Score, Transport, trajectory, actAt, clamp, QUESTION, ANSWER, DORIAN, inRegister, neighbour };
})(typeof window !== 'undefined' ? window : globalThis);
