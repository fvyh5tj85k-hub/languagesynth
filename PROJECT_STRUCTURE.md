# Структура Zuroka Melys — второй модуль

> Материал предыдущего этапа. Для итогового просмотра 29 декабря используйте [FINAL_REVIEW.md](FINAL_REVIEW.md): там описаны финальные интерфейсы, прямой обмен фразами, sticky automation, редакторы и актуальные сценарии.


## Файлы и ответственность

| Файл / компонент | Ответственность |
|---|---|
| `index.html` | Семантические зоны, исходные изображения, транспорт, таймлайн |
| `styles.css` | Авторская палитра, композиция, адаптивность, ограниченное движение |
| `audio.js`: EffectsChain | Low-pass, четыре независимые параллельные ветви и LFO |
| `audio.js`: PolySynth | Отдельный осциллятор и огибающая на событие, полифония, источники ручного удержания |
| `audio.js`: DrumMachine | Четыре синтезируемых удара, ограниченный набор активных источников |
| `audio.js`: MasterOutput | Общая громкость, компрессор, защитный ceiling и реальные метры |
| `audio.js`: AudioEngine | Единственный AudioContext, три голоса, общий граф и очистка хвостов |
| `music.js`: ACTS / TRACKS | 48 тактов, пять актов и контрольные значения параметров |
| `music.js`: Random / Score | Воспроизводимые решения, авторские темы, ответы и ошибки |
| `music.js`: Memory | Ограниченный буфер событий с принадлежностью к фразе и происхождением |
| `music.js`: Automation | Пять easing-функций, override, удержание и возврат |
| `music.js`: Transport | Один таймер планирования, Swing, общий аудиотранспорт и очередь визуальных событий |
| `synth.js` | Привязка контролов, режимы, пэды, ручная память, Canvas, таймлайн |
| `tests/` | Проверки чистой логики, браузера и OfflineAudioContext |

Скрипты подключены с defer в порядке music → audio → synth. Нет модульных fetch, поэтому file:// работает без сервера. Глобальные пространства ZMusic и ZAudio отделяют музыкальную логику от аудиосигнала. `window.Zuroka` открывает реальные компоненты для проверки через консоль; это не отдельный аудиодвижок.

## 1. Аудиосигнал

В этой схеме сплошные стрелки — только соединения AudioNode. Управляющие связи вынесены в следующие схемы.

```mermaid
flowchart LR
  EO[English oscillators] --> EE[English envelopes]
  JO[Japanese oscillators] --> JE[Japanese envelopes]
  CO[Common oscillators] --> CE[Common envelopes]
  EE --> EF[Own low-pass and parallel FX]
  JE --> JF[Own low-pass and parallel FX]
  CE --> CF[Own low-pass and parallel FX]
  EF --> EP[StereoPanner -0.5 and volume]
  JF --> JP[StereoPanner +0.5 and volume]
  CF --> CP[StereoPanner 0 and volume]
  DR[Kick Snare Hat Clap] --> DG[Drum level and clap room]
  EP --> M[Master gain]
  JP --> M
  CP --> M
  DG --> M
  M --> DC[DynamicsCompressor]
  DC --> LIM[Soft ceiling]
  LIM --> G[Stop gate]
  G --> OUT[Audio destination]
  G --> SPLIT[ChannelSplitter]
  SPLIT --> LA[Left Analyser RMS]
  SPLIT --> RA[Right Analyser RMS]
```

Каждый Own FX содержит dry, WaveShaper, Delay с low-pass feedback, Convolver и модулируемый Delay. У chorus отдельный LFO. Японский low-pass ограничивает резкость квадратной и пилообразной волн. Ручной и автономный осцилляторы проходят через одну цепочку своего персонажа.

## 2. Управляющее взаимодействие голосов

Все пунктирные стрелки ниже обозначают данные и команды, а не аудиопровода.

```mermaid
flowchart LR
  E[ENGLISH - THE QUESTION] -. remembers .-> MJ[Memory of English]
  MJ -. reply material .-> J[JAPANESE - THE ANSWER]
  J -. remembers .-> ME[Memory of Japanese]
  ME -. reply material .-> E
  U[UNDERSTANDING] -. contour and timing .-> E
  U -. contour and timing .-> J
  U -. emergence threshold .-> C[COMMON LANGUAGE]
  H[Shared D Dorian harmony] -. open chords .-> C
  HAND[User performance] -. plays and records .-> E
  HAND -. plays and records .-> J
  HAND -. plays .-> C
```

COMMON LANGUAGE не отвечает тем же методом, что два собеседника: это отдельный синтезатор с объединяющей гармонической партией. Его собственные события также хранятся в памяти для визуализации и анализа. Основной диалог-ответ происходит между English и Japanese.

## 3. Настоящая музыкальная память

```mermaid
flowchart TD
  AUTO[Scheduled audible note] -. event .-> STORE[Memory.remember]
  MANUAL[Manual note release] -. measured duration .-> STORE
  STORE -. bounded buffer .-> DATA[96 events per voice]
  DATA -. select latest phrase .-> SELECT[Memory.phrase]
  HAND[Recent manual phrase] -. priority within eight beats .-> SELECT
  SELECT -. pitch rhythm duration intensity phrase ID .-> REPLY[Score.reply]
  REPLY -. transpose and preserve contour .-> RESPONSE[Response events]
  RESPONSE -. original event IDs .-> PROVENANCE[fromEvent ancestry]
```

Событие: `id, voice, pitch, step, duration, durationBeats, onsetBeat, velocity, intensity, phrase, origin, source, fromEvent, error`. Ручная длина определяется при отпускании. Автономное событие записывается при планировании в коротком lookahead-окне; визуально показывается по достижении его аудиовремени. MUTE относится к выходному сигналу: память внутренней партитуры продолжает развиваться.

## 4. Автоматизация и ручное вмешательство

```mermaid
flowchart TD
  POS[Audio-time musical position] -. selects act .-> TRACKS[Boundary values in TRACKS]
  TRACKS -. curve .-> EASE[Linear / In / Out / InOut / Smoothstep]
  EASE -. target .-> MIX[Override mixer]
  HAND[Manual gesture] -. hold 8 beats and return 4 beats .-> MIX
  SWITCH[AUTOMATION OFF] -. freezes .-> MIX
  MIX -. musical parameters .-> SCORE[Score and error probability]
  MIX -. colour and filter .-> FX[AudioParam.setTargetAtTime]
  MIX -. performance expression .-> VELOCITY[Autonomous note envelopes]
  MIX -. rhythm expression .-> DRUMS[Drum gain]
```

Автоматизированные исполнительские уровни являются множителями автономных нот; ручной VOLUME остаётся независимым. U, PERSPECTIVE, M, DENSITY, COLOUR поддерживают ручной override. Индивидуальные волны, эффекты, PAN, ATTACK/RELEASE, BPM, Swing, VOLUME, MUTE и MASTER не перезаписываются автоматизацией.

## 5. Генеративный музыкальный движок

```mermaid
flowchart LR
  SEED[Fixed or new seed] -. bar-local PRNG .-> RNG[Random]
  BAR[Act and bar number] -. scene .-> PLAN[Score.planBar]
  THEMES[Question / Answer / Shared chords] -. authored material .-> PLAN
  MEM[Memory of other voice] -. response .-> PLAN
  RNG -. bounded choices .-> PLAN
  PLAN -. sixteenth-note events .-> TR[One Transport]
  BPM[BPM and Swing] -. event times .-> TR
  TR -. currentTime + lookahead .-> AUDIO[AudioEngine.schedule]
  TR -. timed queue .-> VIS[Canvas / pads / score marks]
  TR -. bar boundaries .-> PAT[Act-specific drum pattern]
```

Сетка — 16 шагов на такт, 48 тактов на цикл. Планировщик работает каждые 25 мс, горизонт — 120 мс. Сам запуск выполняет Web Audio. При задержке основного потока просроченные шаги пропускаются, а не проигрываются залпом. Визуальный слой обслуживается примерно с частотой до 30 кадров/с и читает аудиовремя.

## 6. Взаимопонимание, ошибки и события

```mermaid
flowchart TD
  U[Understanding U] -. phrase length and likeness .-> REPLY[Response from memory]
  U -. inverse factor .-> P[Probability = M * one minus U * 0.85]
  M[Misunderstanding M] -. direct factor .-> P
  P -. seeded decision .-> ERR[Omit / substitute / repeat / late / interrupt / length / intensity]
  SCALE[D Dorian and voice register] -. bounded pitch .-> ERR
  REPLY -. remembered event .-> ERR
  ERR -. transformed event with ancestry .-> PLAY[Scheduled note or intentional silence]
  U -. above 72 percent .-> COMMON[Common Language chord opportunities]
  PERS[Perspective] -. separate audio-only control .-> FX[Effects and filter]
```

Ошибки не являются выходом за произвольные частоты: замены остаются диатоническими. DENSITY отдельно определяет прореживание; UNDERSTANDING дополнительно меняет форму ответа, поэтому эти контролы не дублируют друг друга.

## Жизненный цикл и защита ресурсов

1. Первый музыкальный жест создаёт один AudioContext. Повторный START не создаёт новый контекст или второй таймер.
2. Ручные источники одной высоты объединяют владельцев нажатия. Автономные ноты имеют уникальные ID и не выключают ручную ноту той же высоты.
3. При ended осциллятор/шумовой источник и его временные узлы отключаются и удаляются из набора активных событий.
4. STOP останавливает будущие источники, закрывает master gate за 12 мс, через 20 мс очищает delay/reverb и открывает выход с короткой рампой. Не накапливаются новые LFO: прежние останавливаются и отключаются.
5. При переходе между актами применяется та же очистка, затем новые ноты начинаются с запасом 60 мс. Пользовательский ритм и выключенная автоматизация сознательно сохраняются.
6. Память, план тактов, история для графики и аудит ограничены по размеру. При скрытии вкладки исполнение останавливается.
7. Персонажи реагируют на RMS своих выходов и события из реальной очереди. prefers-reduced-motion отключает трансформации и движение частиц, сохраняя значения и индикацию.
