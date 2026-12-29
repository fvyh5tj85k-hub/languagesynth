/* Performance interface: manual gestures and the score share one audio engine. */
(function () {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const VOICES = ['english', 'japanese', 'common'];
  const DRUMS = ['kick', 'snare', 'hat', 'clap'];
  const DEMO_SEED = 240629;
  const NOTES = {
    english: [{ key: 'A', code: 'KeyA', pitch: 60 }, { key: 'S', code: 'KeyS', pitch: 62 }, { key: 'D', code: 'KeyD', pitch: 64 }, { key: 'F', code: 'KeyF', pitch: 67 }],
    japanese: [{ key: 'J', code: 'KeyJ', pitch: 69 }, { key: 'K', code: 'KeyK', pitch: 72 }, { key: 'L', code: 'KeyL', pitch: 74 }, { key: ';', code: 'Semicolon', pitch: 76 }],
    common: [{ key: 'Z', code: 'KeyZ', pitch: 50 }, { key: 'X', code: 'KeyX', pitch: 57 }, { key: 'C', code: 'KeyC', pitch: 60 }, { key: 'V', code: 'KeyV', pitch: 64 }],
  };
  const defaults = () => ({
    perspective: 24, understanding: 63, misunderstanding: 60, variation: 55, skipChance: 35, repeatChance: 35, density: 35, colour: 38, filter: 70,
    englishLevel: 0.7, japaneseLevel: 0.6, commonLevel: 0, rhythmLevel: 0.4, tension: 8,
    bpm: 96, swing: 12, drumVolume: 55, master: 66,
  });
  const voiceDefaults = () => Object.fromEntries(VOICES.map(name => [name, {
    ...ZAudio.CONFIG[name], volume: name === 'japanese' ? 0.68 : name === 'common' ? 0.7 : 0.72, muted: false,
    effects: { distortion: name === 'common' ? 0.04 : 0.22, delay: 0.32, reverb: name === 'common' ? 0.65 : 0.38, chorus: 0.3 },
  }]));
  const app = { params: defaults(), voices: voiceDefaults(), mode: 'manual', seed: DEMO_SEED, audio: null, transport: null, loop: true };
  let storage; try { storage = localStorage; } catch (_) { storage = null; }
  app.sequences = new ZInteraction.SequenceBank(storage); app.exchange = null;
  const pendingOverrides = new Map(); let selectedSequence = 'english', rhythmSerial = 0;
  const ranges = new Map(), buttonsByCode = new Map(), held = new Map(), manualNotes = new Map();
  const lastManual = { english: { time: -9, serial: 0 }, japanese: { time: -9, serial: 0 }, common: { time: -9, serial: 0 } };
  let visuals = [], lastEvent = null, lastFrame = 0, uiFrame = 0, frameHandle;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const pitchName = pitch => `${['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'][pitch % 12]}${Math.floor(pitch / 12) - 1}`;
  const pct = v => `${Math.round(v)}%`;
  const formatSeconds = v => `${v < 0.1 ? v.toFixed(3) : v.toFixed(2)}s`;

  function updateDial(input) {
    const ratio = (Number(input.value) - Number(input.min)) / (Number(input.max) - Number(input.min));
    input.parentElement.style.setProperty('--angle', (-135 + ratio * 270) + 'deg');
  }
  function decorateDial(input) {
    const wrapper = input.parentElement; wrapper.classList.add('control--dial');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 64 64'); svg.setAttribute('class', 'dial-graphic'); svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = '<path d="M15 49 A24 24 0 1 1 49 49"/><circle cx="32" cy="32" r="17"/><path class="dial-needle" d="M32 32V13"/>'; wrapper.append(svg); updateDial(input);
    let drag = null;
    input.addEventListener('pointerdown', event => { if (event.button !== 0) return; event.preventDefault(); input.focus({ preventScroll: true }); input.setPointerCapture(event.pointerId); drag = { y: event.clientY, value: Number(input.value), pointer: event.pointerId }; });
    input.addEventListener('pointermove', event => { if (!drag || drag.pointer !== event.pointerId) return; const raw = drag.value + (drag.y - event.clientY) / 140 * (Number(input.max) - Number(input.min)); input.value = ZMusic.clamp(raw, Number(input.min), Number(input.max)); input.dispatchEvent(new Event('input', { bubbles: true })); });
    ['pointerup','pointercancel','lostpointercapture'].forEach(type => input.addEventListener(type, () => { drag = null; }));
  }
  function registerRange(input, output, format, callback) {
    ranges.set(input.id, { input, output, format });
    input.setAttribute('aria-valuetext', format(Number(input.value)));
    if (input.id.startsWith('japanese-')) decorateDial(input);
    input.addEventListener('input', () => {
      const value = Number(input.value); updateDial(input); output.value = format(value); input.setAttribute('aria-valuetext', format(value)); callback(value);
    });
  }
  function range(parent, id, label, min, max, step, value, format, callback) {
    const wrapper = document.createElement('label'); wrapper.className = 'control'; wrapper.htmlFor = id;
    const text = document.createElement('span'); text.append(label);
    const output = document.createElement('output'); output.htmlFor = id; output.value = format(value); text.append(output);
    const input = document.createElement('input'); Object.assign(input, { id, type: 'range', min, max, step, value });
    wrapper.append(text, input); parent.append(wrapper); registerRange(input, output, format, callback);
  }
  function reflectRange(id, value) {
    const binding = ranges.get(id); if (!binding) return;
    if (document.activeElement !== binding.input || !app.transport?.automation.overrides.has(id)) binding.input.value = value;
    updateDial(binding.input); binding.output.value = binding.format(value); binding.input.setAttribute('aria-valuetext', binding.format(value));
  }
  function applyAudio() { app.audio?.apply(app.params, Boolean(app.transport?.playing && app.transport.mode === 'dialogue')); }
  function setParam(key, value, manual = true) {
    app.params[key] = value;
    if (manual && key in ZMusic.TRACKS) { pendingOverrides.set(key, value); app.transport?.automation.manual(key, value, app.transport.controlBeat()); }
    reflectRange(key, value); applyAudio();
  }
  function ensureAudio() {
    if (!app.audio) {
      try {
        app.audio = new ZAudio.AudioEngine(app.voices, app.params);
        app.transport = new ZMusic.Transport(app.audio, app.params, { seed: app.seed, onEvent: onMusicEvent, onPattern: drawPattern, onState: syncState, apply: applyAudio });
        app.transport.sequences = app.sequences;
        app.transport.loop = app.loop;
        pendingOverrides.forEach((value, key) => app.transport.automation.manual(key, value, app.transport.controlBeat()));
        app.exchange = new ZInteraction.PhraseExchange(app.audio, app.params, app.transport.memory, { seed: app.seed,
          onPhrase: () => { drawMemory(); $('#replay-phrase').disabled = !app.exchange.lastInput.length; },
          onEvent: e => {
            const beat = app.transport.position(), event = app.transport.memory.remember({ ...e, onsetBeat: beat, duration: e.seconds / (60 / app.params.bpm) * 4,
              bar: Math.floor(beat / 4) % 48, step: beat % 4 * 4, velocity: 0.8, intensity: 0.8 });
            app.transport.audit.push(event); if (app.transport.audit.length > 512) app.transport.audit.shift(); onMusicEvent(event);
          } });
        app.exchange.enabled = $('#auto-answer').getAttribute('aria-pressed') === 'true';
        app.transport.automation.enabled = $('#automation').getAttribute('aria-pressed') === 'true';
      } catch (error) { $('#audio-status').textContent = `AUDIO ERROR: ${error.message}`; return null; }
    }
    applyAudio();
    app.audio.resume().catch(() => { $('#audio-status').textContent = 'Нажмите START ещё раз для включения звука'; });
    return app.audio;
  }
  function syncWaves() {
    document.querySelectorAll('.wave-option').forEach(button => button.setAttribute('aria-pressed', String(app.voices[button.dataset.synth].wave === button.dataset.wave)));
  }
  function syncState() {
    const playing = Boolean(app.transport?.playing);
    $('#mode-manual').setAttribute('aria-pressed', String(app.mode === 'manual'));
    $('#mode-dialogue').setAttribute('aria-pressed', String(app.mode === 'dialogue'));
    $('#rhythm-play').setAttribute('aria-pressed', String(playing && app.transport.rhythmEnabled));
    $('#rhythm-play').textContent = playing && app.transport.rhythmEnabled ? (app.transport.mode === 'dialogue' ? 'MUTE RHYTHM' : 'STOP RHYTHM') : 'PLAY RHYTHM';
    $('#start-dialogue').textContent = playing && app.mode === 'dialogue' ? 'DIALOGUE PLAYING' : 'START DIALOGUE';
    $('#start-dialogue').setAttribute('aria-pressed', String(playing && app.mode === 'dialogue'));
    $('#audio-status').textContent = playing ? (app.mode === 'dialogue' ? 'LISTENING / RESPONDING' : 'MANUAL RHYTHM') : 'READY / PLAY A NOTE';
    $('#state-light').classList.toggle('on', playing);
    $('#seed-label').textContent = `SEED ${app.seed}`; if (document.activeElement !== $('#seed-entry')) $('#seed-entry').value = app.seed;
    $('#hold-act').disabled = !playing || app.mode !== 'dialogue';
    $('#hold-act').setAttribute('aria-pressed', String(Boolean(app.transport?.holding)));
    $('#hold-act').textContent = app.transport?.holding ? 'CONTINUE' : 'HOLD ACT';
    if (!playing) { drawStep(-1); document.body.removeAttribute('data-act'); }
  }
  function startDialogue(bar = 0) {
    if (!ensureAudio()) return;
    app.mode = 'dialogue';
    if (bar) app.transport.seek(bar); else app.transport.start('dialogue');
    syncState();
  }
  function stop() {
    releaseAll(); app.exchange?.cancel(); app.transport?.stop(); applyAudio(); visuals = []; lastEvent = null;
    document.querySelectorAll('.key,.drum-pad').forEach(el => el.classList.remove('is-active', 'is-hit'));
    syncState();
  }
  function setMode(mode) { if (mode !== app.mode) { stop(); app.mode = mode; syncState(); } }
  function resetDemo() {
    stop(); pendingOverrides.clear(); Object.assign(app.params, defaults());
    app.sequences.serial = 0; VOICES.forEach(name => app.sequences.reset(name)); selectSequence(selectedSequence);
    app.exchange?.clear(); if (app.exchange) { app.exchange.seed = DEMO_SEED; app.exchange.serial = 0; app.exchange.setEnabled(true); }
    $('#auto-answer').setAttribute('aria-pressed', 'true'); $('#auto-answer').textContent = 'AUTO ANSWER ON';
    const nextVoices = voiceDefaults();
    VOICES.forEach(name => {
      Object.assign(app.voices[name], nextVoices[name]);
      if (app.audio) { app.audio.synths[name].settings = app.voices[name]; app.audio.synths[name].setWaveform(app.voices[name].wave); }
      document.querySelector(`[data-mute="${name}"]`).setAttribute('aria-pressed', 'false');
      reflectVoice(name);
    });
    app.seed = DEMO_SEED; app.mode = 'manual';
    if (app.transport) {
      app.transport.score.reset(DEMO_SEED); app.transport.stoppedBeat = 0; app.transport.tick = 0;
      app.transport.setPattern('contact', false); app.transport.holding = false; app.transport.heldAct = null; app.transport.rhythmEnabled = true; app.transport.loop = true; app.transport.automation.enabled = true; app.transport.automation.reset();
    }
    app.loop = true; $('#loop').checked = true; $('#automation').setAttribute('aria-pressed', 'true'); $('#automation').textContent = 'AUTOMATION ON';
    $('#pattern').value = 'auto'; syncWaves(); applyAudio(); syncState(); reflectParams(); drawPattern();
  }
  function newConversation() {
    const seed = new Uint32Array(1); crypto.getRandomValues(seed); app.seed = seed[0] || 1;
    app.exchange?.cancel(); if (app.exchange) { app.exchange.seed = app.seed; app.exchange.serial = 0; } app.transport?.restart(app.seed); syncState();
  }
  function reflectVoice(name) {
    const v = app.voices[name];
    ['volume', 'attack', 'release', 'pan', 'cutoff'].forEach(key => reflectRange(`${name}-${key}`, v[key]));
    Object.entries(v.effects).forEach(([key, value]) => reflectRange(`${name}-${key}`, value));
  }
  function reflectParams() { Object.keys(app.params).forEach(key => reflectRange(key, app.params[key])); }

  const WAVE_PATHS = { sine: 'M1 12 Q9 -7 17 12 T33 12 T49 12 T63 12', triangle: 'M1 12 L9 2 25 22 41 2 57 22 63 12', square: 'M1 22 V2 H17 V22 H33 V2 H49 V22 H63 V2', sawtooth: 'M1 22 L21 2 V22 L41 2 V22 L63 2 V22' };
  function createVoice(name) {
    const parent = $(`[data-interface="${name}"]`), settings = app.voices[name];
    const top = document.createElement('div'); top.className = 'sound-topline';
    const waves = document.createElement('div'); waves.className = 'wave-switch'; waves.setAttribute('role', 'group'); waves.setAttribute('aria-label', `${name} waveform`);
    ZAudio.CONFIG[name].waveforms.forEach(wave => {
      const button = document.createElement('button'); button.className = 'wave-option'; button.dataset.synth = name; button.dataset.wave = wave;
      button.innerHTML = `<svg viewBox="0 0 64 24" aria-hidden="true"><path d="${WAVE_PATHS[wave]}"/></svg>${wave.toUpperCase()}`;
      button.setAttribute('aria-pressed', String(settings.wave === wave));
      button.addEventListener('click', () => { settings.wave = wave; app.audio?.synths[name].setWaveform(wave); syncWaves(); }); waves.append(button);
    });
    top.append(waves);
    range(top, `${name}-volume`, 'VOLUME', 0, 1, 0.01, settings.volume, v => pct(v * 100), v => { settings.volume = v; applyAudio(); }); parent.append(top);
    const keys = document.createElement('div'); keys.className = 'keys'; keys.setAttribute('role', 'group'); keys.setAttribute('aria-label', `${name} notes`);
    NOTES[name].forEach(note => {
      const button = document.createElement('button'); button.className = 'key'; button.dataset.synth = name; button.dataset.pitch = note.pitch;
      button.dataset.key = note.key; button.setAttribute('aria-label', `${name}, ${pitchName(note.pitch)}, клавиша ${note.key}`);
      button.innerHTML = `<span>${note.key}</span><small>${pitchName(note.pitch)}</small>`; keys.append(button); buttonsByCode.set(note.code, button);
      button.addEventListener('pointerdown', event => { if (event.button !== 0) return; event.preventDefault(); button.setPointerCapture(event.pointerId); press(button, `pointer-${event.pointerId}`); });
      ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(type => button.addEventListener(type, event => release(button, `pointer-${event.pointerId}`)));
      button.addEventListener('click', event => { if (event.detail === 0) { const source = `accessible-${performance.now()}`; press(button, source); setTimeout(() => release(button, source), 250); } });
    }); if (name === 'japanese') $('#voice-japanese .artwork').append(keys); else parent.append(keys);
    if (name === 'japanese') keys.classList.add('keys--organic');
    const details = document.createElement('details'); details.className = 'sound-details';
    details.innerHTML = '<summary>SOUND / ENVELOPE / EFFECTS</summary><div class="settings-grid"></div>';
    const grid = details.querySelector('.settings-grid');
    [
      ['attack', 'ATTACK', 0.005, 1.5, 0.001, formatSeconds],
      ['release', 'RELEASE', 0.05, 3, 0.01, formatSeconds],
      ['pan', 'PAN', -1, 1, 0.01, v => v === 0 ? 'CENTRE' : `${v < 0 ? 'L' : 'R'} ${Math.round(Math.abs(v) * 100)}`],
      ['cutoff', 'LOW-PASS', 600, 10000, 50, v => `${(v / 1000).toFixed(1)}kHz`],
    ].forEach(([key, label, min, max, step, format]) => range(grid, `${name}-${key}`, label, min, max, step, settings[key], format, v => { settings[key] = v; applyAudio(); }));
    Object.entries(settings.effects).forEach(([fx, value]) => range(grid, `${name}-${fx}`, fx.toUpperCase(), 0, 1, 0.01, value, v => pct(v * 100), v => { settings.effects[fx] = v; applyAudio(); }));
    parent.append(details);
    const sequenceButton = document.createElement('button'); sequenceButton.className = 'sequence-open'; sequenceButton.dataset.sequenceVoice = name; sequenceButton.textContent = 'SEQUENCE / EDIT PHRASE';
    sequenceButton.addEventListener('click', () => { selectSequence(name); $('#sequence-editor').open = true; if ($('#sequence-editor').getBoundingClientRect().top > innerHeight - 80) $('#sequence-editor').scrollIntoView({ block: 'nearest', behavior: reducedMotion.matches ? 'instant' : 'smooth' }); }); parent.append(sequenceButton);
  }
  VOICES.forEach(createVoice);
  document.querySelectorAll('[data-mute]').forEach(button => button.addEventListener('click', () => {
    const name = button.dataset.mute; app.voices[name].muted = !app.voices[name].muted;
    button.setAttribute('aria-pressed', String(app.voices[name].muted)); applyAudio();
  }));
  function press(button, source) {
    const audio = ensureAudio(); if (!audio) return;
    const name = button.dataset.synth, pitch = Number(button.dataset.pitch), now = audio.context.currentTime;
    const added = audio.synths[name].noteOn(pitch, source); button.classList.add('is-active');
    if (added) {
      const last = lastManual[name]; if (now - last.time > 0.9) last.serial++; last.time = now;
      app.exchange.begin(name, pitch, now);
      manualNotes.set(`${name}:${pitch}`, { time: now, beat: app.transport.playing ? app.transport.position() : now / (60 / app.params.bpm), phrase: `manual-${name}-${last.serial}` });
      onMusicEvent({ kind: 'note', voice: name, pitch, origin: 'manual', source: 'hand', time: now, endTime: now + 0.3, velocity: 0.85 });
    }
  }
  function release(button, source) {
    if (!app.audio) return;
    const name = button.dataset.synth, pitch = Number(button.dataset.pitch);
    const ended = app.audio.synths[name].noteOff(pitch, source);
    if (ended) {
      const key = `${name}:${pitch}`, note = manualNotes.get(key);
      if (note) {
        const durationBeats = Math.max(0.1, (app.audio.context.currentTime - note.time) / (60 / app.params.bpm));
        const remembered = app.transport.memory.remember({ voice: name, pitch, duration: durationBeats * 4, durationBeats,
          step: ((note.beat * 4) % 16 + 16) % 16, onsetBeat: note.beat, velocity: 0.85, intensity: 0.85,
          phrase: note.phrase, origin: 'manual', source: 'hand', error: null });
        app.exchange.end(name, pitch, app.audio.context.currentTime, remembered, note.time, durationBeats * 60 / app.params.bpm);
        manualNotes.delete(key);
      }
    }
    button.classList.toggle('is-active', app.audio.synths[name].voices.has(pitch));
  }
  function releaseAll() {
    if (!app.audio) return;
    document.querySelectorAll('.key').forEach(button => {
      const synth = app.audio.synths[button.dataset.synth], voice = synth.voices.get(Number(button.dataset.pitch));
      if (voice) [...voice.sources].forEach(source => release(button, source));
      button.classList.remove('is-active');
    }); held.clear(); manualNotes.clear();
  }
  registerRange($('#perspective'), $('#perspective-value'), v => String(Math.round(v)), v => setParam('perspective', v));
  registerRange($('#understanding'), $('#understanding-value'), pct, v => setParam('understanding', v));
  [['bpm', 'BPM', 60, 180, 1, v => String(Math.round(v))], ['swing', 'SWING', 0, 60, 1, pct], ['drumVolume', 'DRUMS', 0, 100, 1, pct]]
    .forEach(([key, label, min, max, step, format]) => range($('#rhythm-controls'), key, label, min, max, step, app.params[key], format, v => setParam(key, v)));
  [['misunderstanding', 'ERROR CHANCE'], ['density', 'DENSITY'], ['colour', 'COLOUR']].forEach(([key, label]) =>
    range($('#relationship-controls'), key, label, 0, 100, 1, app.params[key], pct, v => setParam(key, v)));
  [['variation', 'VARIATION'], ['skipChance', 'SKIPS'], ['repeatChance', 'REPEATS']].forEach(([key, label]) => range($('#reply-controls'), key, label, 0, 100, 1, app.params[key], pct, v => setParam(key, v)));
  range($('#master-controls'), 'master', 'MASTER OUTPUT', 0, 100, 1, app.params.master, pct, v => setParam('master', v));

  const sequencer = $('#sequencer'); sequencer.append(document.createElement('span'));
  for (let step = 0; step < 16; step++) { const n = document.createElement('span'); n.className = 'step-number'; n.textContent = String(step + 1).padStart(2, '0'); sequencer.append(n); }
  DRUMS.forEach((name, row) => {
    const pad = document.createElement('button'); pad.className = 'drum-pad'; pad.dataset.drum = name; pad.textContent = name.toUpperCase(); pad.setAttribute('aria-label', `Сыграть ${name}`);
    pad.addEventListener('click', () => { if (ensureAudio()) { app.audio.drums.play(name); flashDrum(row); } }); sequencer.append(pad);
    for (let step = 0; step < 16; step++) {
      const cell = document.createElement('button'); cell.className = `step${step % 4 === 0 ? ' group-start' : ''}`; cell.dataset.row = row; cell.dataset.step = step;
      cell.setAttribute('aria-label', `${name}, шаг ${step + 1}`);
      cell.addEventListener('click', () => {
        if (!ensureAudio()) return;
        app.transport.pattern[row][step] = !app.transport.pattern[row][step]; app.transport.patternMode = 'user'; $('#pattern').value = 'manual';
        if (!$('#pattern option[value=manual]')) { const option = new Option('YOUR PATTERN', 'manual'); $('#pattern').add(option); }
        $('#pattern').value = 'manual'; drawPattern();
      }); sequencer.append(cell);
    }
  });
  const stepButtons = [...document.querySelectorAll('.step')];
  function drawPattern() {
    const pattern = app.transport?.pattern || ZMusic.matrix('contact');
    stepButtons.forEach(button => { const on = pattern[button.dataset.row][button.dataset.step]; button.classList.toggle('is-on', on); button.setAttribute('aria-pressed', String(on)); });
  }
  function drawStep(step) { stepButtons.forEach(button => button.classList.toggle('is-current', Number(button.dataset.step) === step)); document.querySelectorAll('.melody-cell').forEach(cell => cell.classList.toggle('is-current', Number(cell.dataset.step) === step)); }
  const flashUntil = new Map();
  function flashDrum(row) { document.querySelector(`[data-drum="${DRUMS[row]}"]`).classList.add('is-hit'); flashUntil.set(row, performance.now() + 100); }
  $('#pattern').addEventListener('change', event => {
    if (!ensureAudio()) return;
    if (event.target.value === 'manual') return;
    if (event.target.value === 'auto') { app.transport.patternMode = 'auto'; app.transport.lastAct = null; app.transport.setPattern(ZMusic.actAt(app.transport.position()).pattern, false); }
    else app.transport.setPattern(event.target.value);
  });
  $('#clear-pattern').addEventListener('click', () => { if (ensureAudio()) { app.transport.setPattern('empty'); if (!$('#pattern option[value=manual]')) $('#pattern').add(new Option('YOUR PATTERN', 'manual')); $('#pattern').value = 'manual'; } });
  $('#rhythm-play').addEventListener('click', () => {
    if (!ensureAudio()) return;
    if (app.transport.playing) {
      if (app.transport.mode === 'manual' && app.transport.rhythmEnabled && !Object.values(app.sequences.voices).some(v => v.mode === 'user')) stop();
      else { app.transport.rhythmEnabled = !app.transport.rhythmEnabled; if (!app.transport.rhythmEnabled) app.audio.drums.stopAll(); syncState(); }
    } else { app.mode = 'manual'; app.transport.rhythmEnabled = true; app.transport.start('manual'); syncState(); }
  });
  $('#mode-manual').addEventListener('click', () => setMode('manual'));
  $('#mode-dialogue').addEventListener('click', () => setMode('dialogue'));
  $('#start-dialogue').addEventListener('click', () => startDialogue());
  $('#stop').addEventListener('click', stop);
  $('#new-conversation').addEventListener('click', newConversation);
  $('#demo-preset').addEventListener('click', resetDemo);
  $('#automation').addEventListener('click', () => {
    const button = $('#automation'), enabled = button.getAttribute('aria-pressed') !== 'true';
    button.setAttribute('aria-pressed', String(enabled)); button.textContent = enabled ? 'AUTOMATION ON' : 'AUTOMATION OFF';
    if (enabled) pendingOverrides.clear(); app.transport?.automation.toggle(enabled, app.transport.controlBeat());
  });
  $('#loop').addEventListener('change', event => { app.loop = event.target.checked; if (app.transport) app.transport.loop = app.loop; });
  ZMusic.ACTS.forEach((act, index) => {
    const button = document.createElement('button'); button.className = 'act'; button.textContent = act.name; button.dataset.act = index;
    button.title = `${act.title} · такт ${act.start + 1} · начать с этого акта`; button.setAttribute('aria-label', `Перейти к ${act.name}, такт ${act.start + 1}`); button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => { if (!ensureAudio()) return; app.mode = 'dialogue'; app.transport.seek(act.start); syncState(); }); $('#acts').append(button);
  });
  $('#resume-automation').addEventListener('click', () => {
    pendingOverrides.clear(); if (app.transport) { app.transport.automation.enabled = true; app.transport.automation.resume(app.transport.controlBeat()); }
    $('#automation').setAttribute('aria-pressed', 'true'); $('#automation').textContent = 'AUTOMATION ON';
  });
  $('#hold-act').addEventListener('click', () => { if (app.transport?.playing) app.transport.holdAct(!app.transport.holding); });
  $('#auto-answer').addEventListener('click', () => {
    const enabled = $('#auto-answer').getAttribute('aria-pressed') !== 'true'; $('#auto-answer').setAttribute('aria-pressed', String(enabled)); $('#auto-answer').textContent = enabled ? 'AUTO ANSWER ON' : 'AUTO ANSWER OFF';
    app.exchange?.setEnabled(enabled);
  });
  $('#replay-phrase').addEventListener('click', () => { if (ensureAudio()) app.exchange.replay(); });
  $('#clear-memory').addEventListener('click', () => { app.exchange?.clear(); app.transport?.score.cache.clear(); drawMemory(); });
  $('#help-toggle').addEventListener('click', () => { const panel = $('#help-panel'); panel.hidden = !panel.hidden; $('#help-toggle').setAttribute('aria-expanded', String(!panel.hidden)); });
  $('#apply-seed').addEventListener('click', () => {
    const value = Number($('#seed-entry').value);
    if (!Number.isInteger(value) || value < 1 || value > 4294967295) { $('#seed-status').textContent = 'USE AN INTEGER FROM 1 TO 4294967295'; return; }
    app.exchange?.cancel(); app.seed = value;
    if (app.exchange) { app.exchange.seed = value; app.exchange.serial = 0; }
    app.transport?.restart(value); $('#seed-status').textContent = 'SEED APPLIED / ' + value; syncState();
  });
  $('#generate-pattern').addEventListener('click', () => {
    if (!ensureAudio()) return;
    const rng = new ZMusic.Random(app.seed ^ ++rhythmSerial * 3571);
    app.transport.pattern = Array.from({ length: 4 }, (_, row) => Array.from({ length: 16 }, (_, step) => row === 0 ? [0,8].includes(step) || rng.next() < 0.09 : row === 1 ? [4,12].includes(step) : row === 2 ? step % 2 === 0 && rng.next() < 0.8 : step === 12 && rng.next() < 0.6));
    app.transport.patternMode = 'user'; app.transport.patternName = 'generated';
    if (!$('#pattern option[value=manual]')) $('#pattern').add(new Option('YOUR PATTERN', 'manual')); $('#pattern').value = 'manual'; drawPattern();
  });
  VOICES.forEach(name => { const button = document.createElement('button'); button.textContent = name === 'common' ? 'COMMON LANGUAGE' : name.toUpperCase(); button.dataset.sequenceTab = name; button.addEventListener('click', () => selectSequence(name)); $('#sequence-tabs').append(button); });
  function selectSequence(name) {
    selectedSequence = name;
    document.querySelectorAll('[data-sequence-tab]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.sequenceTab === name)));
    const target = $('#melody-steps'); target.replaceChildren();
    app.sequences.voices[name].steps.forEach((pitch, step) => {
      const label = document.createElement('label'); label.className = 'melody-cell'; label.dataset.step = step;
      label.append(String(step + 1).padStart(2, '0')); const select = document.createElement('select'); select.dataset.melodyStep = step; select.setAttribute('aria-label', name + ', шаг ' + (step + 1));
      select.add(new Option('REST', 'rest')); ZInteraction.PITCHES[name].forEach(p => select.add(new Option(pitchName(p), p)));
      select.value = pitch === null ? 'rest' : String(pitch); select.addEventListener('change', () => { app.sequences.edit(name, step, select.value === 'rest' ? null : Number(select.value)); sequenceStatus(); });
      label.append(select); target.append(label);
    }); sequenceStatus();
  }
  function sequenceStatus(message) {
    const data = app.sequences.voices[selectedSequence]; $('#sequence-state').textContent = message || (data.mode === 'user' ? 'USER PATTERN / LOCKED' : 'AUTHOR / FOLLOW THE SCORE');
    $('#sequence-load').disabled = !data.saved;
  }
  $('#sequence-clear').addEventListener('click', () => { app.sequences.clear(selectedSequence); selectSequence(selectedSequence); });
  $('#sequence-generate').addEventListener('click', () => { app.sequences.generate(selectedSequence, app.seed); selectSequence(selectedSequence); });
  $('#sequence-save').addEventListener('click', () => { const persisted = app.sequences.save(selectedSequence); sequenceStatus(persisted ? 'SAVED ON THIS DEVICE' : 'SAVED FOR THIS TAB'); });
  $('#sequence-load').addEventListener('click', () => { app.sequences.load(selectedSequence); selectSequence(selectedSequence); });
  $('#sequence-author').addEventListener('click', () => { app.sequences.reset(selectedSequence); selectSequence(selectedSequence); });
  $('#sequence-play').addEventListener('click', () => {
    if (!ensureAudio()) return; app.sequences.voices[selectedSequence].mode = 'user';
    if (!app.transport.playing) { app.mode = 'manual'; app.transport.rhythmEnabled = false; app.transport.start('manual'); }
    sequenceStatus('SEQUENCE LIVE / EDIT WHILE PLAYING'); syncState();
  });
  selectSequence(selectedSequence);
  function curvePath(key) {
    return Array.from({ length: 193 }, (_, i) => `${i ? 'L' : 'M'}${(i / 192 * 640).toFixed(2)},${(76 - ZMusic.trajectory(key, i === 192 ? i - 0.0001 : i) * 0.66).toFixed(2)}`).join(' ');
  }
  $('#understanding-curve').setAttribute('d', curvePath('understanding')); $('#tension-curve').setAttribute('d', curvePath('tension'));
  const svgNS = 'http://www.w3.org/2000/svg', marks = document.createElementNS(svgNS, 'g'); marks.id = 'voice-marks'; $('#timeline').prepend(marks);
  function onMusicEvent(event) {
    if (event.kind === 'finish') { app.exchange?.cancel(); applyAudio(); syncState(); return; }
    if (event.kind === 'step') { drawStep(event.step); event.hits.forEach(flashDrum); return; }
    if (event.voice && !app.voices[event.voice].muted) {
      lastEvent = event;
      visuals.push({ ...event, born: performance.now() }); if (visuals.length > 32) visuals.shift();
      const caption = $(`#event-${event.voice}`);
      if (caption) caption.textContent = event.kind === 'error' ? `A NOTE LEFT UNSAID / ${event.error.toUpperCase()}`
        : event.origin === 'manual' ? `${pitchName(event.pitch)} / YOUR WORDS, THEIR MEMORY`
        : `${pitchName(event.pitch)} / ${event.source === 'memory' || event.source === 'manual-memory' ? 'AN ANSWER REMEMBERED' : 'THE QUESTION'}${event.error ? ` / ${event.error.toUpperCase()}` : ''}`;
    }
  }
  function drawMemory() {
    if (!app.transport) return;
    const memory = app.transport.memory;
    $('#memory-label').textContent = `${memory.events.english.length + memory.events.japanese.length} NOTES`;
    const collecting = Object.values(app.exchange?.collectors || {}).flatMap(c => c.notes).sort((a,b) => a.onset-b.onset);
    const phrases = [collecting.length ? collecting : app.exchange?.lastInput || [], app.exchange?.lastOutput || []];
    ['english','japanese'].forEach((name, i) => {
      const target = $('#memory-' + name); target.replaceChildren();
      if (!phrases[i].length) target.textContent = i ? 'AWAITING AN ANSWER' : 'PLAY A S D F / J K L ;';
      phrases[i].forEach(event => { const chip = document.createElement('span'); chip.className = 'phrase-note'; chip.textContent = pitchName(event.pitch); chip.title = (event.seconds || 0).toFixed(2) + 's' + (event.error ? ' / ' + event.error : ''); target.append(chip); });
    });
    const recent = app.transport.audit.slice(-180); marks.replaceChildren();
    recent.forEach(event => {
      const rect = document.createElementNS(svgNS, 'rect'); rect.setAttribute('x', event.bar / 48 * 640 + event.step / 16 / 48 * 640);
      rect.setAttribute('y', event.voice === 'english' ? 84 : event.voice === 'japanese' ? 91 : 98);
      rect.setAttribute('width', Math.max(1, event.duration / 16 / 48 * 640)); rect.setAttribute('height', 2);
      rect.setAttribute('fill', event.voice === 'japanese' ? '#794a38' : event.voice === 'common' ? '#3d1022' : '#151a3d'); marks.append(rect);
    });
  }
  function drawConversation() {
    const context = $('#dialogue-visual').getContext('2d'); context.clearRect(0, 0, 600, 160);
    const u = app.params.understanding / 100, p = app.params.perspective / 100, now = performance.now();
    visuals = visuals.filter(e => now - e.born < 1400);
    const impulse = visuals.reduce((sum, e) => sum + (1 - (now - e.born) / 1400) * (e.error ? -1 : 1), 0);
    context.strokeStyle = '#3d1022'; context.lineWidth = 1.6;
    context.beginPath(); context.moveTo(20,35); context.lineTo(20,15); context.lineTo(45,15); context.moveTo(555,15); context.lineTo(580,15); context.lineTo(580,35); context.moveTo(20,125); context.lineTo(20,145); context.lineTo(45,145); context.moveTo(555,145); context.lineTo(580,145); context.lineTo(580,125); context.stroke();
    ['english','japanese'].forEach((voice, index) => {
      const clarity = index ? p : 1-p, left = index ? 318-u*265 : 35, right = index ? 565 : 282+u*265;
      context.strokeStyle = index ? '#794a38' : '#151a3d'; context.globalAlpha = 0.45+clarity*0.45;
      for(let strand=0;strand<3;strand++) {
        context.beginPath(); context.lineWidth = strand ? 0.8 : 1.6;
        for(let i=0;i<=70;i++) {
          const t=i/70, phase=t*Math.PI*2+strand*0.25, triangle=2/Math.PI*Math.asin(Math.sin(phase));
          const own = index ? Math.sin(phase+1.6) : triangle;
          const shared = Math.sin(phase+strand*0.12);
          const y=80+(own*(1-u)+shared*u)*(32-strand*5)+Math.sin(t*Math.PI)*(index?1:-1)*impulse*2;
          const x=left+(right-left)*t; if(i)context.lineTo(x,y);else context.moveTo(x,y);
        } context.stroke();
      }
    }); context.globalAlpha=1;
    if(u>=0.72) { context.strokeStyle='#3d1022'; context.lineWidth=1; context.beginPath(); context.ellipse(300,80,150*u,37*u,-0.12,0,Math.PI*2); context.stroke(); }
    visuals.forEach(event => {
      const age=(now-event.born)/1400, progress=reducedMotion.matches?0:ZMusic.EASING.easeInOut(age);
      const x=event.voice==='english'?45+progress*510:event.voice==='japanese'?555-progress*510:300;
      const y=80+Math.sin(age*Math.PI)*(event.error?25:-18);
      context.globalAlpha=1-age; context.fillStyle=event.error?'#794a38':'#3d1022'; context.beginPath(); context.arc(x,y,3,0,Math.PI*2);context.fill();
    }); context.globalAlpha=1;
    $('#interaction-label').textContent=visuals.some(e=>e.error)?'A DIFFERENT INTERPRETATION':visuals.some(e=>e.origin==='interpretation')?'YOUR PHRASE. THEIR VOICE.':u>=0.72?'A COMMON LANGUAGE IS POSSIBLE.':'PLAY A PHRASE — RECEIVE AN ANSWER.';
  }
  function frame(timestamp) {
    frameHandle = requestAnimationFrame(frame);
    if (timestamp - lastFrame < 32) return; lastFrame = timestamp; uiFrame++;
    if (app.audio) {
      app.transport.visuals(); app.exchange.update();
      const [left, right] = app.audio.master.levels(); $('#meter-left').value = Math.min(1, left * 5); $('#meter-right').value = Math.min(1, right * 5);
      VOICES.forEach(name => {
        const synth = app.audio.synths[name], energy = Math.min(1, synth.rms() * 12), element = $(`#voice-${name}`);
        element.style.setProperty('--energy', energy); element.style.setProperty('--approach', app.params.understanding / 100);
        element.style.setProperty('--clarity', name === 'english' ? 1 - app.params.perspective / 100 : app.params.perspective / 100);
        element.style.setProperty('--tilt', energy * app.params.tension / 100 * (lastEvent?.error ? 1 : 0.2)); element.classList.toggle('is-sounding', energy > 0.01);
      });
      const beat = app.transport.position(), compositionBeat = ((beat % 192) + 192) % 192, act = ZMusic.actAt(beat);
      if (app.transport.playing && app.transport.mode === 'dialogue') {
        document.body.dataset.act = act.name; $('#act-caption').textContent = `${act.name} / ${act.title}`;
        document.querySelectorAll('.act').forEach((button, i) => { const current = ZMusic.ACTS[i] === act; button.classList.toggle('is-current', current); button.setAttribute('aria-pressed', String(current)); });
      } else $('#act-caption').textContent = app.mode === 'manual' ? 'MANUAL / YOUR CONVERSATION' : 'DIALOGUE / READY TO BEGIN';
      const x = compositionBeat / 192 * 640; $('#playhead').setAttribute('x1', x); $('#playhead').setAttribute('x2', x);
      $('#curve-position').setAttribute('cx', x); $('#curve-position').setAttribute('cy', 76 - app.params.understanding * 0.66);
      $('#position').textContent = `${String(Math.floor(compositionBeat / 4) + 1).padStart(2, '0')}.${Math.floor(compositionBeat % 4) + 1} / 48 BARS`;
      const seconds = compositionBeat * 60 / app.params.bpm, total = 192 * 60 / app.params.bpm;
      const time = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`; $('#clock').textContent = `${time(seconds)} / ~${time(total)}`;
      const overrides = [...app.transport.automation.overrides.entries()].filter(([, value]) => value.until + value.duration > app.transport.controlBeat());
      $('#override-status').textContent = !app.transport.automation.enabled ? 'PARAMETERS HELD' : overrides.length ? `HAND / ${overrides[0][0].toUpperCase()}` : app.transport.playing && app.mode === 'dialogue' ? `CURVES / ${act.easing.toUpperCase()}` : 'CURVES WAITING';
    }
    const u = app.params.understanding / 100;
    $('#error-indicator').value = pct(ZInteraction.errorProbability(app.params) * 100); $('#sync-indicator').value = pct(u * 100);
    $('#common-indicator').value = pct(Math.min(1, app.audio ? app.audio.synths.common.rms() * 12 : 0) * 100);
    const pending = app.transport?.pendingAct ?? app.transport?.pendingDisplay?.bar;
    $('#transition-status').textContent = pending !== null && pending !== undefined ? 'NEXT BAR / ' + ZMusic.actAt(pending * 4).name : app.transport?.holding ? 'ACT HELD / CONTINUE TO DEVELOP' : 'SHAPE THE CONVERSATION.';
    $('#transition-status').classList.toggle('is-pending', pending !== null && pending !== undefined);
    VOICES.forEach(name => {
      document.querySelector('[data-pan="' + name + '"]').style.left = (50 + app.voices[name].pan * 43) + '%';
      if (app.audio) document.querySelectorAll('.key[data-synth="' + name + '"]').forEach(button => button.classList.toggle('is-playing', [...app.audio.synths[name].events].some(e => e.pitch === Number(button.dataset.pitch) && e.start <= app.audio.context.currentTime && e.end > app.audio.context.currentTime)));
    });
    flashUntil.forEach((until, row) => { if (timestamp > until) { document.querySelector(`[data-drum="${DRUMS[row]}"]`).classList.remove('is-hit'); flashUntil.delete(row); } });
    if (uiFrame % 3 === 0) { reflectParams(); drawMemory(); }
    drawConversation();
  }
  window.addEventListener('keydown', event => {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.target.matches('input:not([type=range]),textarea,select,[contenteditable=true]')) return;
    if (event.code === 'Space' && !event.target.matches('button,input,summary')) { event.preventDefault(); if (app.transport?.playing) stop(); else if (app.mode === 'dialogue') startDialogue(); else $('#rhythm-play').click(); return; }
    const button = buttonsByCode.get(event.code); if (!button) return;
    event.preventDefault(); held.set(event.code, button); press(button, `keyboard-${event.code}`);
  });
  window.addEventListener('keyup', event => { const button = held.get(event.code); if (button) { release(button, `keyboard-${event.code}`); held.delete(event.code); } });
  window.addEventListener('blur', () => { releaseAll(); app.exchange?.cancel(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  window.addEventListener('pagehide', event => { stop(); cancelAnimationFrame(frameHandle); if (!event.persisted) app.audio?.close(); });
  window.addEventListener('pageshow', event => { if (event.persisted) frameHandle = requestAnimationFrame(frame); });
  drawPattern(); syncState(); reflectParams(); frameHandle = requestAnimationFrame(frame);
  // Read-only access to the actual components also supports reproducible browser QA.
  window.Zuroka = Object.assign(app, { start: startDialogue, stop, setParam, resetDemo, newConversation, ensureAudio, NOTES });
})();
