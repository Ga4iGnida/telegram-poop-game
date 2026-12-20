// 90s VHS Dendy WebAudio: фоновый чиптюн-секвенсер + разнообразные многослойные SFX
window.GameSFX = (() => {
  const AUDIO_STORAGE_KEY = "tanya_audio_prefs_v1";

  let ctx = null;
  let masterEnabled = true;
  let sfxVolume = 0.75;
  let musicVolume = 0.45;
  let musicMood = "menu"; // menu | story | battle | boss | endless | raid | archive | victory | defeat

  let sfxGainNode = null;
  let musicGainNode = null;
  let musicFilterNode = null;
  let masterCompNode = null;
  let noiseBuffer = null;

  let schedulerId = null;
  let nextStepTime = 0;
  let stepIndex = 0;
  let hitCombo = 0;
  let unlocked = false;
  let mutedByVideo = false;

  const AUDIO_VER = "20261217";
  const MOOD_TRACK_URLS = {
    menu: `/game/assets/music/bgm_menu.mp3?v=${AUDIO_VER}`,
    story: `/game/assets/music/bgm_story.mp3?v=${AUDIO_VER}`,
    archive: `/game/assets/music/bgm_archive.mp3?v=${AUDIO_VER}`,
    battle: `/game/assets/music/bgm_battle.mp3?v=${AUDIO_VER}`,
    boss: `/game/assets/music/bgm_boss.mp3?v=${AUDIO_VER}`,
    act2: `/game/assets/music/bgm_boss.mp3?v=${AUDIO_VER}`,
    act3: `/game/assets/music/bgm_boss.mp3?v=${AUDIO_VER}`,
    act4: `/game/assets/music/bgm_endless.mp3?v=${AUDIO_VER}`,
    act5: `/game/assets/music/bgm_boss_p2.mp3?v=${AUDIO_VER}`,
    phase2: `/game/assets/music/bgm_boss_p2.mp3?v=${AUDIO_VER}`,
    endless: `/game/assets/music/bgm_endless.mp3?v=${AUDIO_VER}`,
    raid: `/game/assets/music/bgm_raid.mp3?v=${AUDIO_VER}`,
    victory: `/game/assets/music/bgm_victory.mp3?v=${AUDIO_VER}`,
    defeat: `/game/assets/music/bgm_defeat.mp3?v=${AUDIO_VER}`,
  };
  const SFX_SAMPLE_URLS = {
    hit: `/game/assets/sfx/sfx_hit.mp3?v=${AUDIO_VER}`,
    crit: `/game/assets/sfx/sfx_crit.mp3?v=${AUDIO_VER}`,
    ult: `/game/assets/sfx/sfx_ult.mp3?v=${AUDIO_VER}`,
    phase2: `/game/assets/sfx/sfx_phase2.mp3?v=${AUDIO_VER}`,
    shieldBreak: `/game/assets/sfx/sfx_shield_break.mp3?v=${AUDIO_VER}`,
    stamp: `/game/assets/sfx/sfx_stamp.mp3?v=${AUDIO_VER}`,
    status: `/game/assets/sfx/sfx_status.mp3?v=${AUDIO_VER}`,
    betSpin: `/game/assets/sfx/sfx_bet_spin.mp3?v=${AUDIO_VER}`,
  };
  const sfxBuffers = Object.create(null);
  const sfxLoading = Object.create(null);
  const trackFailed = Object.create(null);
  let activeTrackAudio = null;
  let activeTrackMood = null;
  let trackFadeTimer = null;
  let fadeIn = 1;
  let needsPlaybackGesture = false;

  function loadAudioPrefs() {
    try {
      const raw = window.localStorage && window.localStorage.getItem(AUDIO_STORAGE_KEY);
      if (!raw) return;
      const p = JSON.parse(raw);
      if (typeof p.enabled === "boolean") masterEnabled = p.enabled;
      if (typeof p.sfxVolume === "number") sfxVolume = Math.max(0, Math.min(1, p.sfxVolume));
      if (typeof p.musicVolume === "number") musicVolume = Math.max(0, Math.min(1, p.musicVolume));
    } catch (_) {}
  }

  function saveAudioPrefs() {
    try {
      if (window.localStorage) {
        window.localStorage.setItem(
          AUDIO_STORAGE_KEY,
          JSON.stringify({ enabled: masterEnabled, sfxVolume, musicVolume })
        );
      }
    } catch (_) {}
  }

  loadAudioPrefs();

  function buildNoiseBuffer(ac) {
    if (noiseBuffer) return noiseBuffer;
    const len = Math.floor(ac.sampleRate * 0.4);
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    noiseBuffer = buf;
    return buf;
  }

  let duckFactor = 1;
  let duckTimer = null;
  const lastSfxAt = {};
  function canPlaySfx(tag, minCooldownMs = 45) {
    const now = Date.now();
    if (lastSfxAt[tag] && now - lastSfxAt[tag] < minCooldownMs) return false;
    lastSfxAt[tag] = now;
    return true;
  }
  function duckMusic(ms = 2200) {
    duckFactor = 0.5;
    syncBusGains();
    if (duckTimer) clearTimeout(duckTimer);
    duckTimer = setTimeout(() => { duckFactor = 1; syncBusGains(); }, ms);
  }

  function targetTrackVolume() {
    const active = masterEnabled && !document.hidden && !mutedByVideo;
    return active ? Math.max(0, Math.min(1, musicVolume * 0.42 * duckFactor)) : 0;
  }

  function syncBusGains() {
    if (activeTrackAudio) {
      const vol = targetTrackVolume();
      try {
        activeTrackAudio.volume = vol * fadeIn;
        if (vol <= 0 && !activeTrackAudio.paused) activeTrackAudio.pause();
        else if (vol > 0 && activeTrackAudio.paused && !activeTrackAudio.ended && unlocked && !needsPlaybackGesture) playStream(activeTrackAudio);
      } catch (_) {}
    }
    if (!ctx) return;
    const now = ctx.currentTime;
    const active = masterEnabled && !document.hidden && !mutedByVideo;
    if (sfxGainNode) {
      sfxGainNode.gain.setTargetAtTime(active ? sfxVolume : 0, now, 0.015);
    }
    if (musicGainNode) {
      musicGainNode.gain.setTargetAtTime(active ? musicVolume * 0.28 * duckFactor : 0, now, 0.04);
    }
    if (musicFilterNode) {
      const cutoff = activeTrackAudio ? 18000 : moodCfg().cutoff;
      musicFilterNode.frequency.setTargetAtTime(cutoff, now, 0.08);
    }
  }

  function ensureCtx() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      sfxGainNode = ctx.createGain();
      musicGainNode = ctx.createGain();
      musicFilterNode = ctx.createBiquadFilter();
      musicFilterNode.type = "lowpass";
      musicFilterNode.frequency.value = 2200;
      musicFilterNode.Q.value = 0.7;

      const outNode = typeof ctx.createDynamicsCompressor === "function"
        ? (masterCompNode = ctx.createDynamicsCompressor())
        : ctx.destination;
      if (masterCompNode) {
        masterCompNode.threshold.value = -14;
        masterCompNode.knee.value = 16;
        masterCompNode.ratio.value = 8;
        masterCompNode.attack.value = 0.003;
        masterCompNode.release.value = 0.14;
        masterCompNode.connect(ctx.destination);
      }

      sfxGainNode.connect(outNode);
      musicGainNode.connect(musicFilterNode);
      musicFilterNode.connect(outNode);
      syncBusGains();
    }
    if (ctx.state === "suspended" || ctx.state === "interrupted") {
      ctx.resume().catch(() => {});
      try {
        const silent = ctx.createBuffer(1, 1, 22050);
        const src = ctx.createBufferSource();
        src.buffer = silent;
        src.connect(ctx.destination);
        src.start(0);
      } catch (_) {}
    }
    return ctx;
  }

  function toneAt(ac, dest, when, freq, dur, type = "square", peak = 0.08, slideTo = null) {
    if (!ac || !dest || freq <= 0) return;
    try {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, when);
      if (slideTo && slideTo > 0) {
        osc.frequency.exponentialRampToValueAtTime(slideTo, when + dur);
      }
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.linearRampToValueAtTime(Math.max(0.0005, peak), when + Math.min(0.012, dur * 0.2));
      gain.gain.exponentialRampToValueAtTime(0.0005, when + dur);
      osc.connect(gain);
      gain.connect(dest);
      osc.onended = () => {
        try { osc.disconnect(); gain.disconnect(); } catch (_) {}
      };
      osc.start(when);
      osc.stop(when + dur + 0.02);
    } catch (_) {}
  }

  function noiseAt(ac, dest, when, dur, peak = 0.06, filterFreq = 1800, filterType = "bandpass") {
    if (!ac || !dest) return;
    try {
      const src = ac.createBufferSource();
      src.buffer = buildNoiseBuffer(ac);
      const flt = ac.createBiquadFilter();
      flt.type = filterType;
      flt.frequency.setValueAtTime(filterFreq, when);
      const gain = ac.createGain();
      gain.gain.setValueAtTime(Math.max(0.0005, peak), when);
      gain.gain.exponentialRampToValueAtTime(0.0005, when + dur);
      src.connect(flt);
      flt.connect(gain);
      gain.connect(dest);
      src.onended = () => {
        try { src.disconnect(); flt.disconnect(); gain.disconnect(); } catch (_) {}
      };
      src.start(when);
      src.stop(when + dur + 0.02);
    } catch (_) {}
  }

  function sfxTone(delaySec, freq, dur, type = "square", peak = 0.08, slideTo = null) {
    if (!masterEnabled || sfxVolume <= 0) return;
    const ac = ensureCtx();
    if (!ac || !sfxGainNode) return;
    toneAt(ac, sfxGainNode, ac.currentTime + delaySec, freq, dur, type, peak, slideTo);
  }

  function sfxNoise(delaySec, dur, peak = 0.07, filterFreq = 1600, filterType = "bandpass") {
    if (!masterEnabled || sfxVolume <= 0) return;
    const ac = ensureCtx();
    if (!ac || !sfxGainNode) return;
    noiseAt(ac, sfxGainNode, ac.currentTime + delaySec, dur, peak, filterFreq, filterType);
  }

  function jitter(base, pct = 0.06) {
    return base * (1 + (Math.random() * 2 - 1) * pct);
  }

  function preloadSfxSample(key) {
    const url = SFX_SAMPLE_URLS[key];
    if (!url || !ctx || sfxBuffers[key] || sfxLoading[key]) return;
    if (typeof ctx.decodeAudioData !== "function" || typeof fetch !== "function") return;
    sfxLoading[key] = true;
    fetch(url)
      .then((res) => (res && res.ok ? res.arrayBuffer() : Promise.reject(new Error("http"))))
      .then((buf) => ctx.decodeAudioData(buf))
      .then((decoded) => {
        sfxBuffers[key] = decoded;
        sfxLoading[key] = false;
      })
      .catch(() => { sfxLoading[key] = false; });
  }

  function preloadAllSfxSamples() {
    Object.keys(SFX_SAMPLE_URLS).forEach(preloadSfxSample);
  }

  function playSample(key, gainMul = 0.48, rateJitter = 0.05, lowpassHz = 0) {
    if (!masterEnabled || sfxVolume <= 0) return false;
    const ac = ensureCtx();
    if (!ac || !sfxGainNode) return false;
    const buf = sfxBuffers[key];
    if (!buf) {
      preloadSfxSample(key);
      return false;
    }
    try {
      const src = ac.createBufferSource();
      src.buffer = buf;
      if (rateJitter > 0) src.playbackRate.value = jitter(1, rateJitter);
      const g = ac.createGain();
      g.gain.value = gainMul;
      let flt = null;
      if (lowpassHz > 0 && typeof ac.createBiquadFilter === "function") {
        flt = ac.createBiquadFilter();
        flt.type = "lowpass";
        flt.frequency.value = lowpassHz;
        flt.Q.value = 0.65;
        src.connect(flt);
        flt.connect(g);
      } else {
        src.connect(g);
      }
      g.connect(sfxGainNode);
      src.onended = () => { try { src.disconnect(); if (flt) flt.disconnect(); g.disconnect(); } catch (_) {} };
      src.start();
      return true;
    } catch (_) {
      return false;
    }
  }

  // --- 8-bit 90s Chiptune Music Sequencer (Am - F - C - G / Dm - Am - E7 - Am) ---
  // MIDI -> Hz
  function midiHz(m) {
    return 440 * Math.pow(2, (m - 69) / 12);
  }

  // 8 тактов x 8 восьмых шагов = 64 шага
  const CHORD_BARS = [
    // Bar 0-3 (Am, F, C, G)
    { bass: [45, 45, 52, 45, 45, 57, 52, 45], arp: [57, 60, 64, 69, 64, 60, 64, 69] },
    { bass: [41, 41, 48, 41, 41, 53, 48, 41], arp: [53, 57, 60, 65, 60, 57, 60, 65] },
    { bass: [48, 48, 55, 48, 48, 60, 55, 48], arp: [60, 64, 67, 72, 67, 64, 67, 72] },
    { bass: [43, 43, 50, 43, 43, 55, 50, 43], arp: [55, 59, 62, 67, 62, 59, 62, 67] },
    // Bar 4-7 (Dm, Am, E7, Am)
    { bass: [50, 50, 57, 50, 50, 62, 57, 50], arp: [62, 65, 69, 74, 69, 65, 69, 74] },
    { bass: [45, 45, 52, 45, 45, 57, 52, 45], arp: [57, 60, 64, 69, 64, 60, 64, 69] },
    { bass: [40, 40, 47, 40, 40, 52, 47, 44], arp: [52, 56, 59, 62, 59, 56, 59, 64] },
    { bass: [45, 45, 52, 45, 45, 52, 48, 43], arp: [57, 60, 64, 69, 64, 60, 64, 67] },
  ];

  // Nostalgic 90s Soviet Dendy / Post-punk lead melody (0 = rest)
  const LEAD_A = [
    69, 0, 72, 71, 69, 0, 64, 0,
    65, 0, 69, 67, 65, 0, 64, 0,
    64, 0, 67, 65, 64, 0, 60, 0,
    62, 64, 67, 0, 64, 62, 59, 0,
    74, 0, 72, 74, 76, 0, 69, 0,
    72, 0, 71, 69, 67, 0, 64, 0,
    68, 0, 64, 68, 71, 0, 69, 68,
    69, 0, 64, 0, 57, 0, 0, 0,
  ];

  const LEAD_BOSS = [
    69, 69, 72, 69, 76, 0, 74, 72,
    69, 69, 72, 69, 77, 0, 76, 74,
    72, 72, 76, 72, 79, 0, 76, 74,
    71, 74, 71, 67, 64, 67, 71, 0,
    74, 74, 77, 74, 81, 0, 79, 77,
    76, 72, 69, 72, 76, 0, 74, 72,
    71, 68, 64, 68, 71, 74, 76, 74,
    72, 71, 69, 64, 69, 0, 0, 0,
  ];

  // Спокойная/тёмная/мажорная/минорная прогрессии для разных режимов (4 такта x 8 шагов)
  const CHORDS_STORY = [
    { bass: [45, 45, 52, 45, 45, 52, 45, 52], arp: [57, 60, 64, 69, 64, 60, 57, 60] },
    { bass: [41, 41, 48, 41, 41, 48, 41, 48], arp: [53, 57, 60, 65, 60, 57, 53, 57] },
    { bass: [48, 48, 55, 48, 48, 55, 48, 55], arp: [60, 64, 67, 72, 67, 64, 60, 64] },
    { bass: [43, 43, 50, 43, 43, 50, 43, 50], arp: [55, 59, 62, 67, 62, 59, 55, 59] },
  ];
  const CHORDS_RAID = [
    { bass: [38, 38, 45, 38, 38, 45, 50, 45], arp: [50, 53, 57, 62, 57, 53, 50, 53] },
    { bass: [36, 36, 43, 36, 36, 43, 48, 43], arp: [48, 52, 55, 60, 55, 52, 48, 52] },
    { bass: [41, 41, 48, 41, 41, 48, 53, 48], arp: [53, 57, 60, 65, 60, 57, 53, 57] },
    { bass: [33, 33, 40, 33, 33, 40, 45, 40], arp: [45, 48, 52, 57, 52, 48, 45, 48] },
  ];
  const CHORDS_ARCHIVE = [
    { bass: [45, 45, 45, 52, 45, 45, 44, 43], arp: [57, 60, 64, 60, 57, 55, 52, 55] },
    { bass: [41, 41, 41, 48, 41, 41, 40, 39], arp: [53, 57, 60, 57, 53, 52, 48, 52] },
    { bass: [38, 38, 38, 45, 38, 38, 36, 35], arp: [50, 53, 57, 53, 50, 48, 45, 48] },
    { bass: [40, 40, 40, 47, 40, 40, 39, 38], arp: [52, 56, 59, 56, 52, 50, 47, 50] },
  ];
  const CHORDS_VICTORY = [
    { bass: [48, 48, 55, 48, 48, 55, 60, 55], arp: [60, 64, 67, 72, 67, 64, 60, 64] },
    { bass: [43, 43, 50, 43, 43, 50, 55, 50], arp: [55, 59, 62, 67, 62, 59, 55, 59] },
    { bass: [45, 45, 52, 45, 45, 52, 57, 52], arp: [57, 60, 64, 69, 64, 60, 57, 60] },
    { bass: [41, 41, 48, 41, 41, 48, 53, 48], arp: [53, 57, 60, 65, 60, 57, 53, 57] },
  ];
  const CHORDS_DEFEAT = [
    { bass: [38, 38, 45, 38, 38, 45, 44, 43], arp: [50, 53, 57, 53, 50, 48, 45, 48] },
    { bass: [34, 34, 41, 34, 34, 41, 40, 39], arp: [46, 50, 53, 50, 46, 45, 41, 45] },
    { bass: [31, 31, 38, 31, 31, 38, 36, 35], arp: [43, 46, 50, 46, 43, 41, 38, 41] },
    { bass: [33, 33, 40, 33, 33, 40, 39, 38], arp: [45, 49, 52, 49, 45, 43, 40, 43] },
  ];

  const LEAD_STORY = [
    69, 0, 0, 72, 0, 71, 0, 0,
    65, 0, 0, 69, 0, 67, 0, 0,
    64, 0, 0, 67, 0, 65, 0, 0,
    62, 0, 64, 0, 59, 0, 0, 0,
  ];
  const LEAD_VICTORY = [
    72, 0, 76, 79, 76, 0, 72, 0,
    74, 0, 79, 83, 79, 0, 74, 0,
    72, 0, 76, 79, 84, 0, 79, 76,
    77, 0, 76, 74, 72, 0, 0, 0,
  ];
  const LEAD_DEFEAT = [
    62, 0, 0, 60, 0, 0, 57, 0,
    55, 0, 0, 53, 0, 0, 50, 0,
    48, 0, 0, 46, 0, 0, 43, 0,
    45, 0, 0, 0, 0, 0, 0, 0,
  ];

  // Настроение = набор таблиц + темп/тембр/срез. Один движок, разные данные.
  const MOODS = {
    menu:    { bpm: 98,  bars: CHORD_BARS,     lead: LEAD_A,       wave: "square",   cutoff: 3400, leadPeak: 0.11, arpPeak: 0.08, leadDur: 1.4,  arpThin: true },
    story:   { bpm: 84,  bars: CHORDS_STORY,   lead: LEAD_STORY,   wave: "triangle", cutoff: 1650, leadPeak: 0.1,  arpPeak: 0.07, leadDur: 1.5 },
    battle:  { bpm: 114, bars: CHORD_BARS,     lead: LEAD_A,       wave: "square",   cutoff: 2600, leadPeak: 0.15, arpPeak: 0.11, leadDur: 1.15, drums: true },
    boss:    { bpm: 124, bars: CHORD_BARS,     lead: LEAD_BOSS,    wave: "sawtooth", cutoff: 3100, leadPeak: 0.15, arpPeak: 0.11, leadDur: 1.15, drums: true, extraKick: true },
    act2:    { bpm: 122, bars: CHORD_BARS,     lead: LEAD_BOSS,    wave: "square",   cutoff: 3000, leadPeak: 0.15, arpPeak: 0.11, leadDur: 1.1,  drums: true },
    act3:    { bpm: 126, bars: CHORD_BARS,     lead: LEAD_BOSS,    wave: "sawtooth", cutoff: 3200, leadPeak: 0.15, arpPeak: 0.11, leadDur: 1.1,  drums: true, extraKick: true },
    act4:    { bpm: 132, bars: CHORD_BARS,     lead: LEAD_BOSS,    wave: "sawtooth", cutoff: 3400, leadPeak: 0.15, arpPeak: 0.12, leadDur: 1.05, drums: true, extraKick: true },
    act5:    { bpm: 140, bars: CHORDS_RAID,    lead: LEAD_BOSS,    wave: "sawtooth", cutoff: 3600, leadPeak: 0.16, arpPeak: 0.12, leadDur: 1.0,  drums: true, extraKick: true },
    phase2:  { bpm: 138, bars: CHORDS_RAID,    lead: LEAD_BOSS,    wave: "sawtooth", cutoff: 3600, leadPeak: 0.16, arpPeak: 0.12, leadDur: 1.0,  drums: true, extraKick: true },
    endless: { bpm: 136, bars: CHORD_BARS,     lead: LEAD_BOSS,    wave: "sawtooth", cutoff: 3400, leadPeak: 0.15, arpPeak: 0.12, leadDur: 1,    drums: true, extraKick: true },
    raid:    { bpm: 118, bars: CHORDS_RAID,    lead: LEAD_BOSS,    wave: "sawtooth", cutoff: 2900, leadPeak: 0.14, arpPeak: 0.11, leadDur: 1.1,  drums: true },
    archive: { bpm: 76,  bars: CHORDS_ARCHIVE, lead: LEAD_DEFEAT,  wave: "triangle", cutoff: 1450, leadPeak: 0.1,  arpPeak: 0.07, leadDur: 1.6 },
    victory: { bpm: 122, bars: CHORDS_VICTORY, lead: LEAD_VICTORY, wave: "square",   cutoff: 3400, leadPeak: 0.15, arpPeak: 0.11, leadDur: 1.2,  drums: true },
    defeat:  { bpm: 66,  bars: CHORDS_DEFEAT,  lead: LEAD_DEFEAT,  wave: "triangle", cutoff: 1200, leadPeak: 0.1,  arpPeak: 0.06, leadDur: 1.7 },
  };

  function moodCfg() {
    return MOODS[musicMood] || MOODS.menu;
  }

  function stepDurationSec() {
    return 60 / moodCfg().bpm / 2; // восьмая нота
  }

  function scheduleMusicStep(ac, s, when, stepDur) {
    if (!masterEnabled || musicVolume <= 0 || document.hidden || mutedByVideo || !musicGainNode) return;
    // Never bleed 8-bit chiptune while an MP3 mood track is available or loading; only fallback on real failure.
    if (MOOD_TRACK_URLS[musicMood] && !trackFailed[musicMood]) return;
    if (activeTrackAudio) return;
    const cfg = moodCfg();
    const bar = cfg.bars[Math.floor(s / 8) % cfg.bars.length];
    const sub = s % 8;

    // 1. Бас (Triangle)
    const bassNote = bar.bass[sub];
    if (bassNote) {
      toneAt(ac, musicGainNode, when, midiHz(bassNote), stepDur * 0.85, "triangle", 0.34);
    }

    // 2. Арпеджио (Soft square)
    const arpNote = bar.arp[sub];
    if (arpNote && (!cfg.arpThin || sub % 2 === 0)) {
      toneAt(ac, musicGainNode, when, midiHz(arpNote), stepDur * 0.55, "square", cfg.arpPeak);
    }

    // 3. Ведущая мелодия
    const leadMidi = cfg.lead[s % cfg.lead.length];
    if (leadMidi > 0) {
      toneAt(ac, musicGainNode, when, midiHz(leadMidi), stepDur * cfg.leadDur, cfg.wave, cfg.leadPeak);
    }

    // 4. Барабаны (в бою полная ритм-секция, в спокойных настроениях лёгкий хэт/пульс)
    if (cfg.drums) {
      if (sub === 0 || sub === 4 || (cfg.extraKick && sub === 6)) {
        toneAt(ac, musicGainNode, when, 132, 0.08, "sine", 0.36, 40);
      }
      if (sub === 2 || sub === 6) {
        noiseAt(ac, musicGainNode, when, 0.075, 0.16, 1600, "highpass");
      } else if (sub % 2 === 1) {
        noiseAt(ac, musicGainNode, when, 0.025, 0.07, 5200, "highpass");
      }
    } else if (sub % 4 === 0) {
      noiseAt(ac, musicGainNode, when, 0.02, 0.035, 4800, "highpass");
    }
  }

  // Потоковый HTMLAudioElement для BGM (без 60+ MB PCM в RAM и без задержки decodeAudioData).
  function fadeOutAndDispose(audioEl) {
    if (!audioEl) return;
    let step = 0;
    const startVol = audioEl.volume || 0;
    const iv = window.setInterval(() => {
      step += 1;
      const v = Math.min(targetTrackVolume(), Math.max(0, startVol * (1 - step / 8)));
      try { audioEl.volume = v; } catch (_) {}
      if (step >= 8) {
        window.clearInterval(iv);
        try { audioEl.pause(); audioEl.src = ""; } catch (_) {}
      }
    }, 35);
  }

  function playStream(el) {
    const rejected = () => {
      // Backgrounding or disposing an element can cancel play(). That is
      // not a missing track. Retry an autoplay refusal on the next gesture.
      if (activeTrackAudio === el && el.paused && !el.ended && targetTrackVolume() > 0) {
        needsPlaybackGesture = true;
      }
    };
    try { el.play()?.catch(rejected); } catch (_) { rejected(); }
  }

  function startMenuTrack() {
    const mood = musicMood;
    const url = MOOD_TRACK_URLS[mood];
    // Some acts share the same recording. Do not rewind it when the
    // narrative changes the mood label or the last boss changes form.
    if (activeTrackAudio && url && MOOD_TRACK_URLS[activeTrackMood] === url) {
      activeTrackMood = mood;
      syncBusGains();
      return;
    }
    stopMenuTrack();
    if (!url || !unlocked || targetTrackVolume() <= 0 || trackFailed[mood]) return;
    try {
      const el = new Audio(url);
      el.loop = mood !== "victory" && mood !== "defeat";
      el.preload = "auto";
      el.volume = 0;
      el.addEventListener("error", () => {
        // Disposing the previous stream also fires an error in some WebViews.
        if (activeTrackAudio !== el) return;
        trackFailed[activeTrackMood] = true;
        stopMenuTrack();
        syncBusGains();
      }, { once: true });
      activeTrackAudio = el;
      activeTrackMood = mood;
      fadeIn = 0;
      needsPlaybackGesture = false;
      playStream(el);
      let step = 0;
      trackFadeTimer = window.setInterval(() => {
        fadeIn = ++step / 10;
        try { el.volume = targetTrackVolume() * fadeIn; } catch (_) {}
        if (step >= 10) {
          window.clearInterval(trackFadeTimer);
          trackFadeTimer = null;
        }
      }, 40);
    } catch (_) {
      trackFailed[mood] = true;
      stopMenuTrack();
    }
  }

  function stopMenuTrack() {
    if (trackFadeTimer) {
      window.clearInterval(trackFadeTimer);
      trackFadeTimer = null;
    }
    needsPlaybackGesture = false;
    fadeIn = 1;
    if (!activeTrackAudio) return;
    const prev = activeTrackAudio;
    activeTrackAudio = null;
    activeTrackMood = null;
    fadeOutAndDispose(prev);
  }

  function ensureMenuTrack() {
    if (unlocked && targetTrackVolume() > 0) startMenuTrack();
  }

  function startMusicLoop() {
    ensureMenuTrack();
    if (schedulerId || !masterEnabled || musicVolume <= 0) return;
    const ac = ensureCtx();
    if (!ac) return;
    nextStepTime = Math.max(ac.currentTime + 0.05, nextStepTime || 0);
    schedulerId = window.setInterval(() => {
      if (!ctx || ctx.state !== "running" || !masterEnabled || musicVolume <= 0 || document.hidden) {
        return;
      }
      // FIX: после скрытой вкладки nextStepTime устарел — иначе все пропущенные шаги стреляют разом.
      nextStepTime = Math.max(nextStepTime, ctx.currentTime + 0.05);
      const lookahead = ctx.currentTime + 0.18;
      while (nextStepTime < lookahead) {
        const dur = stepDurationSec();
        scheduleMusicStep(ctx, stepIndex, nextStepTime, dur);
        nextStepTime += dur;
        stepIndex = (stepIndex + 1) % 64;
      }
    }, 55);
  }

  function unlockAudio() {
    if (!unlocked) unlocked = true;
    const ac = ensureCtx();
    if (ac) preloadAllSfxSamples();
    if (masterEnabled && musicVolume > 0) startMusicLoop();
  }

  if (typeof window !== "undefined" && typeof document !== "undefined") {
    const onFirstGesture = () => {
      if (!unlocked || ctx?.state === "suspended" || ctx?.state === "interrupted") {
        unlockAudio();
      }
      if (needsPlaybackGesture && targetTrackVolume() > 0) {
        needsPlaybackGesture = false;
        ensureMenuTrack();
      }
    };
    window.addEventListener("pointerdown", onFirstGesture, { passive: true });
    window.addEventListener("touchend", onFirstGesture, { passive: true });
    window.addEventListener("click", onFirstGesture, { passive: true });
    window.addEventListener("keydown", onFirstGesture, { passive: true });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        if (ctx && ctx.state === "running") ctx.suspend().catch(() => {});
      } else {
        if (ctx && (ctx.state === "suspended" || ctx.state === "interrupted")) ctx.resume().catch(() => {});
        ensureMenuTrack();
      }
      syncBusGains();
    });
  }

  return {
    unlockAudio,
    toggle() {
      masterEnabled = !masterEnabled;
      saveAudioPrefs();
      syncBusGains();
      if (masterEnabled && unlocked && musicVolume > 0) {
        startMusicLoop();
      }
      return masterEnabled;
    },
    isEnabled() {
      return masterEnabled;
    },
    setSfxVolume(vol) {
      sfxVolume = Math.max(0, Math.min(1, Number(vol) || 0));
      saveAudioPrefs();
      syncBusGains();
      return sfxVolume;
    },
    getSfxVolume() {
      return sfxVolume;
    },
    setMusicVolume(vol) {
      musicVolume = Math.max(0, Math.min(1, Number(vol) || 0));
      saveAudioPrefs();
      syncBusGains();
      if (musicVolume > 0 && masterEnabled && unlocked) {
        startMusicLoop();
      }
      return musicVolume;
    },
    getMusicVolume() {
      return musicVolume;
    },
    setMusicMood(mood) {
      const next = MOODS[mood] ? mood : "menu";
      if (next === musicMood) return;
      musicMood = next;
      startMenuTrack();
      syncBusGains();
    },
    setMutedByVideo(flag) {
      mutedByVideo = !!flag;
      if (!mutedByVideo) ensureMenuTrack();
      syncBusGains();
    },

    // --- Разнообразные SFX для каждого действия ---
    click() {
      const f = jitter(420, 0.08);
      sfxTone(0, f, 0.04, "triangle", 0.055, f * 0.65);
    },
    cardSelect() {
      const f = jitter(520, 0.06);
      sfxNoise(0, 0.035, 0.03, 2400, "bandpass");
      sfxTone(0.005, f, 0.055, "triangle", 0.05, f * 1.28);
    },
    cardCancel() {
      sfxTone(0, 320, 0.055, "triangle", 0.045, 200);
    },
    deal() {
      if (!canPlaySfx("deal")) return;
      [0, 0.05, 0.1, 0.15].forEach((d, idx) => {
        sfxNoise(d, 0.035, 0.028, 2000 + idx * 350, "bandpass");
        sfxTone(d, 380 + idx * 65, 0.035, "sine", 0.025);
      });
    },
    heavyHit() {
      sfxNoise(0, 0.14, 0.11, 950, "lowpass");
      sfxTone(0, jitter(140, 0.05), 0.24, "sawtooth", 0.11, 38);
      sfxTone(0.015, jitter(280, 0.06), 0.14, "square", 0.06, 72);
    },
    shield() {
      const f = jitter(340, 0.05);
      sfxTone(0, f, 0.09, "triangle", 0.065, f * 1.35);
      sfxTone(0.04, f * 1.5, 0.12, "sine", 0.055, f * 1.85);
    },
    heal() {
      const root = jitter(440, 0.04);
      [1, 1.25, 1.5, 2].forEach((m, i) => {
        sfxTone(i * 0.065, root * m, 0.13, "sine", 0.055);
      });
    },
    poison() {
      if (playSample("status", 0.5, 0.07)) return;
      [0, 0.06, 0.13].forEach((d, i) => {
        const f = jitter(260 + i * 70, 0.1);
        sfxNoise(d, 0.055, 0.035, 2800, "highpass");
        sfxTone(d, f, 0.09, "sine", 0.045, f * 1.45);
      });
    },
    debuff() {
      if (playSample("status", 0.48, 0.06)) return;
      sfxTone(0, 410, 0.09, "square", 0.05, 260);
      sfxTone(0.07, 300, 0.12, "sawtooth", 0.05, 165);
    },
    energy() {
      sfxTone(0, 520, 0.06, "square", 0.05, 880);
      sfxTone(0.05, 760, 0.11, "triangle", 0.06, 1180);
    },
    stun() {
      [660, 520, 700, 540].forEach((f, i) => {
        sfxTone(i * 0.055, f, 0.07, "triangle", 0.055);
      });
    },
    ally(who = "liza") {
      const notes = who === "rita" ? [392, 494, 587, 784] : [523, 622, 784];
      notes.forEach((f, i) => {
        sfxTone(i * 0.07, f, 0.11, "square", 0.055);
      });
    },
    allyUlt() {
      duckMusic(1800);
      [330, 440, 554, 659, 880].forEach((f, i) => {
        sfxTone(i * 0.055, f, 0.18, "sawtooth", 0.06);
      });
      sfxNoise(0.12, 0.18, 0.08, 1800, "bandpass");
    },
    ult() {
      duckMusic(2400);
      if (playSample("ult", 0.5, 0.02, 6500)) return;
      sfxTone(0, 180, 0.16, "sawtooth", 0.06, 680);
      sfxNoise(0.14, 0.28, 0.09, 1400, "lowpass");
      sfxTone(0.14, 115, 0.34, "sawtooth", 0.09, 36);
      [220, 330, 440, 660].forEach((f, i) => {
        sfxTone(0.16 + i * 0.05, f, 0.24, "square", 0.05);
      });
    },
    phase2() {
      duckMusic(1800);
      if (playSample("phase2", 0.48, 0.02, 6000)) return;
      sfxTone(0, 190, 0.14, "sawtooth", 0.06, 360);
      sfxTone(0.09, 285, 0.22, "square", 0.05, 480);
      sfxNoise(0.05, 0.2, 0.06, 1200, "lowpass");
    },
    stamp() {
      if (playSample("stamp", 0.44, 0.03, 4800)) return;
      sfxNoise(0, 0.09, 0.08, 900, "lowpass");
      sfxTone(0, 130, 0.14, "triangle", 0.075, 48);
    },
    betSpin() {
      if (!canPlaySfx("betSpin", 80)) return;
      if (playSample("betSpin", 0.6, 0.04)) return;
      [520, 640, 780, 920].forEach((f, i) => sfxTone(i * 0.045, f, 0.05, "square", 0.04));
    },
    bossHit() {
      sfxNoise(0, 0.09, 0.09, 800, "lowpass");
      sfxTone(0, jitter(112, 0.06), 0.19, "square", 0.08, 46);
    },
    bossBuff() {
      sfxTone(0, 190, 0.12, "sawtooth", 0.055, 340);
      sfxTone(0.08, 285, 0.14, "square", 0.045, 420);
    },
    endTurn() {
      sfxNoise(0, 0.04, 0.035, 1400, "bandpass");
      sfxTone(0, 290, 0.06, "triangle", 0.045, 190);
      sfxTone(0.06, 360, 0.08, "triangle", 0.045, 440);
    },
    formShift(stage) {
      const root = [0, 0, 165, 196, 247][stage] || 165;
      [1, 1.5, 2, 1.5].forEach((ratio, i) => sfxTone(i * 0.075, root * ratio, 0.19, "triangle", 0.048));
      sfxNoise(0, 0.22, 0.035, 760);
    },
    doorCall() {
      // Two short intercom tones, answered by the same interval on unlock.
      sfxNoise(0, 0.08, 0.035, 1400);
      sfxTone(0, 659, 0.14, "square", 0.025);
      sfxTone(0.16, 494, 0.22, "triangle", 0.06);
    },
    doorRelease() {
      sfxNoise(0, 0.065, 0.06, 950);
      [494, 659, 988].forEach((freq, i) => sfxTone(0.07 + i * 0.085, freq, 0.16, "triangle", 0.055));
    },
    doorAnswer() {
      // The descending call at the door resolves upwards around the table.
      [494, 659, 831, 988, 1318].forEach((hz, i) => {
        sfxTone(i * 0.115, hz, 0.30, "triangle", 0.037);
        sfxTone(i * 0.115, hz / 2, 0.37, "sine", 0.021);
      });
    },
    storyNext() {
      const f = jitter(600, 0.05);
      sfxTone(0, f, 0.035, "square", 0.03, f * 1.15);
    },
    win() {
      [330, 440, 554, 659, 880].forEach((f, i) => {
        sfxTone(i * 0.09, f, 0.18, "triangle", 0.07);
        sfxTone(i * 0.09, f * 0.5, 0.18, "sine", 0.05);
      });
    },
    lose() {
      [262, 233, 196, 147, 110].forEach((f, i) => {
        sfxTone(i * 0.13, f, 0.24, "sawtooth", 0.065);
      });
    },
    crit() {
      if (playSample("crit", 0.38, 0.05, 4600)) return;
      sfxNoise(0, 0.06, 0.08, 1600, "lowpass");
      sfxTone(0, jitter(120, 0.04), 0.18, "sawtooth", 0.09, 36);
      sfxTone(0.01, jitter(580, 0.05), 0.08, "triangle", 0.065, 180);
      sfxTone(0.05, 880, 0.11, "triangle", 0.05, 1180);
    },
    cardDiscard() {
      const f = jitter(380, 0.08);
      sfxNoise(0, 0.06, 0.04, 2600, "bandpass");
      sfxTone(0, f, 0.09, "triangle", 0.04, f * 0.45);
    },
    rewardEnter() {
      [523, 659, 880].forEach((f, i) => sfxTone(i * 0.06, f, 0.12, "triangle", 0.055));
      sfxNoise(0.1, 0.12, 0.03, 4200, "highpass");
    },
    screenTransition() {
      sfxNoise(0, 0.12, 0.045, 1200, "bandpass");
      sfxTone(0, 260, 0.13, "sine", 0.05, 760);
    },
    achvFanfare() {
      [523, 659, 784, 1047].forEach((f, i) => {
        sfxTone(i * 0.05, f, 0.12, "triangle", 0.07);
        sfxTone(i * 0.05, f * 0.5, 0.12, "sine", 0.04);
      });
      sfxNoise(0.12, 0.14, 0.04, 3600, "highpass");
    },
    revealAll() {
      [392, 494, 587, 698, 784, 988].forEach((f, i) => sfxTone(i * 0.04, f, 0.09, "square", 0.045));
      sfxNoise(0.18, 0.1, 0.05, 3000, "bandpass");
    },
    storyTyping() {
      // Печать идёт каждые ~3 символа: не создаём осциллятор чаще, чем раз в 100 мс.
      if (!canPlaySfx("storyTyping", 100)) return;
      sfxTone(0, jitter(980, 0.12), 0.015, "square", 0.016);
    },
    toast() {
      sfxTone(0, 660, 0.05, "triangle", 0.045, 880);
      sfxTone(0.05, 990, 0.07, "triangle", 0.04);
    },
    frost() {
      if (!canPlaySfx("frost")) return;
      sfxNoise(0, 0.11, 0.045, 4200, "highpass");
      sfxTone(0, 1320, 0.12, "sine", 0.05, 990);
      sfxTone(0.05, 1760, 0.1, "triangle", 0.035);
    },
    lightning() {
      if (!canPlaySfx("lightning")) return;
      sfxNoise(0, 0.08, 0.09, 2600, "bandpass");
      sfxTone(0, 920, 0.06, "sawtooth", 0.07, 190);
      sfxTone(0.04, 1280, 0.08, "square", 0.045, 320);
    },
    fine() {
      if (!canPlaySfx("fine")) return;
      sfxTone(0, 880, 0.06, "square", 0.05);
      sfxTone(0.06, 1318, 0.12, "triangle", 0.055);
    },
    evade() {
      if (!canPlaySfx("evade")) return;
      sfxNoise(0, 0.09, 0.045, 1800, "bandpass");
      sfxTone(0, 520, 0.08, "sine", 0.04, 920);
    },
    shieldBreak() {
      if (!canPlaySfx("shieldBreak", 90)) return;
      // Softened & lowpass-filtered so shield shattering never pierces ears.
      if (playSample("shieldBreak", 0.22, 0.04, 2600)) return;
      sfxNoise(0, 0.09, 0.035, 1500, "lowpass");
      sfxTone(0, 380, 0.09, "triangle", 0.048, 130);
      sfxTone(0.035, 260, 0.1, "sine", 0.04, 95);
    },
    hit() {
      if (!canPlaySfx("hit")) return;
      if (playSample("hit", 0.42, 0.07, 5200)) return;
      hitCombo = (hitCombo + 1) % 3;
      const base = [195, 225, 175][hitCombo];
      sfxNoise(0, 0.07, 0.065, 1200, "lowpass");
      sfxTone(0, jitter(base, 0.07), 0.13, "sawtooth", 0.07, 58);
      sfxTone(0.02, jitter(base * 1.6, 0.06), 0.07, "square", 0.035, 95);
    },
    isAudible() {
      return Boolean(masterEnabled && (sfxVolume > 0 || musicVolume > 0));
    },
    error() {
      if (!canPlaySfx("error", 80)) return;
      sfxTone(0, 220, 0.09, "sawtooth", 0.06, 150);
      sfxTone(0.08, 165, 0.14, "sawtooth", 0.065, 110);
    },
    coinClink() {
      sfxTone(0, 1318, 0.055, "square", 0.045);
      sfxTone(0.05, 1760, 0.12, "triangle", 0.055);
    },
    purchase() {
      [587, 784, 988, 1175].forEach((f, i) => sfxTone(i * 0.045, f, 0.12, "triangle", 0.06));
      sfxNoise(0.08, 0.08, 0.03, 4000, "highpass");
    },
    dailyClaim() {
      [523, 659, 784, 1047, 1318].forEach((f, i) => {
        sfxTone(i * 0.05, f, 0.14, "triangle", 0.065);
      });
    },
    levelUp() {
      [440, 554, 659, 880, 1109].forEach((f, i) => {
        sfxTone(i * 0.055, f, 0.15, "square", 0.045);
        sfxTone(i * 0.055, f * 0.5, 0.15, "triangle", 0.05);
      });
    },
    rouletteTick(pitch = 1) {
      const f = Math.max(320, Math.min(1800, 680 * (Number(pitch) || 1)));
      sfxTone(0, jitter(f, 0.03), 0.025, "square", 0.032);
    },
  };
})();
