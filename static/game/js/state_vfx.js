// Module: state_vfx.js
const TOKEN_STORAGE_KEY = "tanya_game_token_v1";
const params = new URLSearchParams(window.location.search);
function getTokenUid(tok) {
  try {
    if (!tok || !tok.includes(".")) return 0;
    const b64 = tok.slice(0, tok.lastIndexOf(".")).replace(/-/g, "+").replace(/_/g, "/");
    const pad = b64.length % 4 ? "=".repeat(4 - (b64.length % 4)) : "";
    const payload = JSON.parse(atob(b64 + pad));
    return Number(payload && payload.uid) || 0;
  } catch (_) { return 0; }
}
let TOKEN = params.get("token") || "";
if (TOKEN) {
  try {
    const tgUid = Number(window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initDataUnsafe && window.Telegram.WebApp.initDataUnsafe.user && window.Telegram.WebApp.initDataUnsafe.user.id) || 0;
    const tokUid = getTokenUid(TOKEN);
    if (tgUid && tokUid && tgUid !== tokUid) TOKEN = "";
  } catch (_) {}
  try {
    if (window.sessionStorage) {
      if (TOKEN) window.sessionStorage.setItem(TOKEN_STORAGE_KEY, TOKEN);
      else window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch (_) {}
  try {
    params.delete("token");
    const qs = params.toString();
    window.history.replaceState(null, "", window.location.pathname + (qs ? `?${qs}` : "") + window.location.hash);
  } catch (_) {}
} else {
  try { TOKEN = (window.sessionStorage && window.sessionStorage.getItem(TOKEN_STORAGE_KEY)) || ""; } catch (_) {}
}
let GUEST_MODE = false;

let _storyLoadPromise = null;
function ensureStoryLoaded() {
  if (CONFIG && CONFIG.story) return Promise.resolve(CONFIG.story);
  if (_storyLoadPromise) return _storyLoadPromise;
  if (typeof fetch !== "function") return Promise.resolve(null);
  _storyLoadPromise = fetchWithTimeout("/game/data/story.json?v=20261220_1", {}, 8500)
    .then((r) => (r.ok ? r.json() : null))
    .then((st) => {
      if (st && CONFIG) CONFIG.story = st;
      return st;
    })
    .catch(() => null)
    .finally(() => { _storyLoadPromise = null; });
  return _storyLoadPromise;
}

function authHeaders(extra = {}) {
  return TOKEN ? { ...extra, Authorization: `Bearer ${TOKEN}` } : { ...extra };
}

const _analyticsFeed = [];
const ANALYTICS_EVENT_LABELS = {
  app_open: "Открытие игры",
  run_start: "Старт забега",
  run_end: "Финиш забега",
  battle_start: "Начало боя",
  battle_end: "Бой завершён",
  tutorial_start: "Обучение начато",
  tutorial_finish: "Обучение пройдено",
  shop_open: "Магазин",
  case_open: "Кейс открыт",
  result_share: "Поделился результатом",
  daily_tape_open: "Дневная кассета",
};

function trackEvent(event, props = {}) {
  try {
    if (!event) return;
    _analyticsFeed.unshift({ event, props, ts: Date.now() });
    if (_analyticsFeed.length > 50) _analyticsFeed.length = 50;
    const body = JSON.stringify({ event, props });
    // Auth header lets the server attach the real uid (beacon cannot send headers).
    if (typeof fetch === "function") {
      fetch("/api/game/analytics", {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body,
        keepalive: true,
      }).catch(() => {});
      return;
    }
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      navigator.sendBeacon("/api/game/analytics", new Blob([body], { type: "application/json" }));
    }
  } catch (_) {}
}

function analyticsDayUtc7(ts = Date.now()) {
  return new Date(ts + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

function dailyTapeRow(item) {
  const label = ANALYTICS_EVENT_LABELS[item.event] || item.event;
  const when = item.created_at ? new Date(item.created_at) : new Date(item.ts || Date.now());
  const time = Number.isNaN(when.getTime()) ? "" : when.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  const props = item.props && Object.keys(item.props).length ? ` · ${escHtml(JSON.stringify(item.props))}` : "";
  return `<div>${time} · ${escHtml(label)}${props}</div>`;
}

function renderDailyTape(events, source) {
  const list = $("daily-tape-list");
  const sub = $("daily-tape-sub");
  if (!list) return;
  if (sub) sub.textContent = source === "server" ? "Запись с сервера за сегодня (UTC+7)." : "Локальная запись за сегодня.";
  list.innerHTML = events.length
    ? events.map(dailyTapeRow).join("")
    : `<p class="muted">Пока пусто. Сыграй забег или открой обучение — кассета всё запишет.</p>`;
}

async function openDailyTape() {
  trackEvent("daily_tape_open");
  const day = analyticsDayUtc7();
  renderDailyTape(_analyticsFeed.filter((e) => analyticsDayUtc7(e.ts) === day), "local");
  const modal = $("modal-daily-tape");
  if (modal) modal.classList.remove("hidden");
  if (!TOKEN) return;
  try {
    const r = await fetch("/api/game/analytics/today", { headers: authHeaders(), cache: "no-store" });
    const d = await r.json();
    if (d && d.ok && Array.isArray(d.events) && d.events.length) renderDailyTape(d.events, "server");
  } catch (_) {}
}

const _avatarBlobCache = new Map();
function getCachedAvatarBlob(uid) {
  return _avatarBlobCache.get(String(uid)) || null;
}

function fetchAvatarBlobUrl(uid, fallbackUrl = "/game/assets/chars/tanya.webp") {
  const key = String(uid || 0);
  if (!uid || !TOKEN || typeof fetch !== "function" || typeof URL === "undefined" || !URL.createObjectURL) {
    return Promise.resolve(fallbackUrl);
  }
  const existing = _avatarBlobCache.get(key);
  if (typeof existing === "string") return Promise.resolve(existing);
  if (existing && typeof existing.then === "function") return existing;
  const p = fetch(`/api/game/avatar/${uid}`, { headers: authHeaders() })
    .then((r) => (r.ok ? r.blob() : null))
    .then((blob) => {
      if (!blob || !blob.size) {
        _avatarBlobCache.delete(key);
        return fallbackUrl;
      }
      const objUrl = URL.createObjectURL(blob);
      _avatarBlobCache.set(key, objUrl);
      return objUrl;
    })
    .catch(() => {
      _avatarBlobCache.delete(key);
      return fallbackUrl;
    });
  _avatarBlobCache.set(key, p);
  return p;
}

function hydrateAvatarBlobs(rootEl) {
  if (!rootEl || typeof rootEl.querySelectorAll !== "function") return;
  const imgs = rootEl.querySelectorAll("img[data-avatar-uid]");
  imgs.forEach((img) => {
    const uid = Number(img.dataset.avatarUid || 0);
    const fallback = img.dataset.avatarFallback || img.getAttribute("src") || "/game/assets/chars/tanya.webp";
    if (!uid || !TOKEN) return;
    fetchAvatarBlobUrl(uid, fallback).then((url) => {
      if (url && img.isConnected) img.src = url;
      if (url === fallback && img.dataset.avatarRaidFail === "1") {
        window.__raidNoAva = window.__raidNoAva || {};
        window.__raidNoAva[uid] = 1;
        img.classList.add("is-fallback");
        const n = img.parentElement && img.parentElement.querySelector(".live-raider-name");
        if (n) n.textContent = `ID ${uid}`;
      }
    });
  });
}

let CONFIG = null;
let META = null;
let PLAYER = { user_id: 0, username: "", display_name: "Гость", authorized: false, stats: null };
let LEADERBOARD = [];
let ENDLESS_LEADERBOARD = [];
let TOTAL_PLAYERS = 0;
let PLAYER_RANK = null;

let state = null;
let selectedHandIdx = null;
let previewingUlt = false;
let dealAnimationNeeded = false;
let storyQueue = null;
let specialReplay = null;
let storySkipAll = false;
let introSoundOn = false;
let tutActive = false;
let tutStepIdx = 0;
let currentSpotEl = null;

const $ = (id) => document.getElementById(id);

function sfx(name, ...args) {
  if (window.GameSFX && typeof window.GameSFX[name] === "function") {
    return window.GameSFX[name](...args);
  }
  return undefined;
}

const UI_PREFS_KEY = "tanya_ui_prefs_v1";
const ANIM_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5];
const FLASH_CLASSES = ["flash-hit", "flash-shield", "flash-heal", "ult-boss-hit", "stvfx-burn-flash", "stvfx-frost-flash"];
const SHAKE_CLASSES = ["shake", "crit-shake", "heavy-shake", "ult-quake"];
const DEFAULT_UI_PREFS = {
  fontMode: "pixel",
  fontScalePct: 100,
  introEnabled: true,
  handSort: "none",
  animSpeed: 1,
  flashesDisabled: false,
  animationsDisabled: false,
  screenShake: true,
  crtEnabled: true,
  tapeCover: "door",
  tapeHideName: false,
};
let uiPrefs = { ...DEFAULT_UI_PREFS };

function loadUiPrefs() {
  try {
    const raw = window.localStorage && window.localStorage.getItem(UI_PREFS_KEY);
    if (!raw) return;
    const p = JSON.parse(raw);
    if (p.fontMode === "pixel" || p.fontMode === "normal") uiPrefs.fontMode = p.fontMode;
    if (typeof p.fontScalePct === "number") {
      uiPrefs.fontScalePct = Math.max(80, Math.min(135, Math.round(p.fontScalePct)));
    }
    if (typeof p.introEnabled === "boolean") uiPrefs.introEnabled = p.introEnabled;
    if (p.handSort === "none" || p.handSort === "cost_desc" || p.handSort === "cost_asc" || p.handSort === "type") uiPrefs.handSort = p.handSort;
    const speed = Number(p.animSpeed);
    if (ANIM_SPEEDS.indexOf(speed) !== -1) uiPrefs.animSpeed = speed;
    if (typeof p.flashesDisabled === "boolean") uiPrefs.flashesDisabled = p.flashesDisabled;
    if (typeof p.animationsDisabled === "boolean") uiPrefs.animationsDisabled = p.animationsDisabled;
    if (typeof p.screenShake === "boolean") uiPrefs.screenShake = p.screenShake;
    if (typeof p.crtEnabled === "boolean") uiPrefs.crtEnabled = p.crtEnabled;
    if (typeof p.tapeCover === "string") uiPrefs.tapeCover = p.tapeCover;
    if (typeof p.tapeHideName === "boolean") uiPrefs.tapeHideName = p.tapeHideName;
  } catch (_) {}
}

function saveUiPrefs() {
  try {
    if (!window.localStorage) return false;
    window.localStorage.setItem(UI_PREFS_KEY, JSON.stringify(uiPrefs));
    return true;
  } catch (_) { return false; }
}

function hasNativeAnimSpeed() {
  return !!(document && typeof document.getAnimations === "function");
}

function setAnimPlaybackRate(anim, speed) {
  if (!anim) return;
  try {
    anim.playbackRate = speed;
  } catch (_) {}
}

function applyAnimationSpeed() {
  const speed = ANIM_SPEEDS.indexOf(uiPrefs.animSpeed) !== -1 ? uiPrefs.animSpeed : 1;
  const native = hasNativeAnimSpeed();
  const root = document.documentElement;
  // С getAnimations играем скоростью через playbackRate, иначе двойное замедление.
  if (root && root.style && typeof root.style.setProperty === "function") {
    root.style.setProperty("--anim-scale", native ? "1" : String((1 / speed).toFixed(4)));
  }
  if (!native || uiPrefs.animationsDisabled) return;
  let anims = [];
  try {
    anims = document.getAnimations() || [];
  } catch (_) {
    return;
  }
  for (let i = 0; i < anims.length; i++) setAnimPlaybackRate(anims[i], speed);
}

function applyPlaybackRateToTarget(target) {
  if (!target || uiPrefs.animationsDisabled || typeof target.getAnimations !== "function") return;
  const speed = ANIM_SPEEDS.indexOf(uiPrefs.animSpeed) !== -1 ? uiPrefs.animSpeed : 1;
  let anims = [];
  try {
    anims = target.getAnimations() || [];
  } catch (_) {
    return;
  }
  for (let i = 0; i < anims.length; i++) setAnimPlaybackRate(anims[i], speed);
}

if (document && typeof document.addEventListener === "function") {
  document.addEventListener("animationstart", (e) => applyPlaybackRateToTarget(e.target), true);
  document.addEventListener("transitionrun", (e) => applyPlaybackRateToTarget(e.target), true);
}

function hideFlashOverlays() {
  ["anime-impact-flash", "anime-speedlines"].forEach((id) => {
    const el = $(id);
    if (el && el.classList) el.classList.add("hidden");
  });
  const vig = $("dmg-vignette");
  if (vig && vig.classList) vig.classList.remove("active");
  const frames = document.querySelectorAll ? document.querySelectorAll(".crit-frame") : [];
  for (let i = 0; i < frames.length; i++) frames[i].remove();
  if (document.querySelectorAll) {
    FLASH_CLASSES.forEach((cls) => {
      const nodes = document.querySelectorAll("." + cls);
      for (let i = 0; i < nodes.length; i++) nodes[i].classList.remove(cls);
    });
  }
}

function clearShakeClasses() {
  if (!document.querySelectorAll) return;
  SHAKE_CLASSES.forEach((cls) => {
    const nodes = document.querySelectorAll("." + cls);
    for (let i = 0; i < nodes.length; i++) nodes[i].classList.remove(cls);
  });
}

function applyUiSettings() {
  const body = document.body;
  const root = document.documentElement;
  if (body && body.classList) {
    body.classList.toggle("font-normal", uiPrefs.fontMode === "normal");
    body.classList.toggle("font-large", uiPrefs.fontScalePct > 110);
  }
  if (root && root.classList) {
    const flashesOff = !!uiPrefs.flashesDisabled || !!uiPrefs.animationsDisabled;
    root.classList.toggle("no-flash", flashesOff);
    root.classList.toggle("animations-off", !!uiPrefs.animationsDisabled);
    root.classList.toggle("no-shake", uiPrefs.screenShake === false);
  }
  if (root && root.style && typeof root.style.setProperty === "function") {
    root.style.setProperty("--ui-font-scale", String((uiPrefs.fontScalePct / 100).toFixed(2)));
  }
  applyAnimationSpeed();
  if (uiPrefs.flashesDisabled || uiPrefs.animationsDisabled) hideFlashOverlays();
  if (uiPrefs.animationsDisabled || uiPrefs.screenShake === false) clearShakeClasses();
  syncSettingsUI();
}

function syncSoundButtonIcon() {
  const on = window.GameSFX && typeof window.GameSFX.isEnabled === "function" ? window.GameSFX.isEnabled() : true;
  const btn = $("btn-sound");
  if (btn) {
    btn.innerHTML = ico(on ? "sound" : "sound_off", "px-ico-md", "Звук");
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    btn.setAttribute("aria-label", on ? "Звук включён" : "Звук выключен");
  }
}

function markSegBtn(el, active) {
  if (!el) return;
  if (el.classList) el.classList.toggle("active", !!active);
  el.setAttribute("aria-pressed", active ? "true" : "false");
}

function syncSettingsUI() {
  const sfxPct = Math.round((sfx("getSfxVolume") ?? 0.75) * 100);
  const musPct = Math.round((sfx("getMusicVolume") ?? 0.45) * 100);
  if ($("val-sfx-vol")) $("val-sfx-vol").textContent = `${sfxPct}%`;
  if ($("set-sfx-vol")) $("set-sfx-vol").value = String(sfxPct);
  if ($("val-music-vol")) $("val-music-vol").textContent = `${musPct}%`;
  if ($("set-music-vol")) $("set-music-vol").value = String(musPct);

  if ($("val-font-mode")) $("val-font-mode").textContent = uiPrefs.fontMode === "normal" ? "Обычный" : "Пиксельный";
  markSegBtn($("btn-font-pixel"), uiPrefs.fontMode === "pixel");
  markSegBtn($("btn-font-normal"), uiPrefs.fontMode === "normal");

  if ($("val-intro-mode")) $("val-intro-mode").textContent = uiPrefs.introEnabled ? "Включено" : "Отключено";
  markSegBtn($("btn-intro-on"), !!uiPrefs.introEnabled);
  markSegBtn($("btn-intro-off"), !uiPrefs.introEnabled);

  if ($("val-font-scale")) $("val-font-scale").textContent = `${uiPrefs.fontScalePct}%`;
  if ($("set-font-scale")) $("set-font-scale").value = String(uiPrefs.fontScalePct);

  const presets = $("font-presets");
  if (presets && presets.children) {
    Array.from(presets.children).forEach((el) => {
      if (el.dataset && el.dataset.scale) markSegBtn(el, Number(el.dataset.scale) === uiPrefs.fontScalePct);
    });
  }

  if ($("val-anim-speed")) $("val-anim-speed").textContent = `${uiPrefs.animSpeed}x`;
  const speeds = $("set-anim-speed");
  if (speeds && speeds.children) {
    Array.from(speeds.children).forEach((el) => {
      if (el.dataset && el.dataset.speed) markSegBtn(el, Number(el.dataset.speed) === uiPrefs.animSpeed);
    });
  }

  if ($("val-flash-mode")) $("val-flash-mode").textContent = uiPrefs.flashesDisabled ? "Отключены" : "Включены";
  markSegBtn($("btn-flash-on"), !uiPrefs.flashesDisabled);
  markSegBtn($("btn-flash-off"), !!uiPrefs.flashesDisabled);

  if ($("val-anim-mode")) $("val-anim-mode").textContent = uiPrefs.animationsDisabled ? "Отключены" : "Включены";
  markSegBtn($("btn-anim-on"), !uiPrefs.animationsDisabled);
  markSegBtn($("btn-anim-off"), !!uiPrefs.animationsDisabled);

  if ($("val-shake-mode")) $("val-shake-mode").textContent = uiPrefs.screenShake ? "Включена" : "Отключена";
  markSegBtn($("btn-shake-on"), !!uiPrefs.screenShake);
  markSegBtn($("btn-shake-off"), !uiPrefs.screenShake);

  if ($("val-crt-mode")) $("val-crt-mode").textContent = uiPrefs.crtEnabled ? "Включены" : "Отключены";
  markSegBtn($("btn-crt-on"), !!uiPrefs.crtEnabled);
  markSegBtn($("btn-crt-off"), !uiPrefs.crtEnabled);
  if (typeof document !== "undefined" && document.body) {
    document.body.classList.toggle("no-crt", !uiPrefs.crtEnabled);
  }
}

function syncScreenInfo() {
  const info = $("settings-screen-info");
  if (!info) return;
  const w = (window && window.innerWidth) || 420;
  const h = (window && window.innerHeight) || 740;
  info.textContent = `Экран ${w}x${h}`;
}

function openSettingsModal() {
  sfx("unlockAudio");
  sfx("click");
  syncSettingsUI();
  syncScreenInfo();
  const coach = $("tut-coach");
  if (coach && !coach.classList.contains("hidden")) {
    coach.classList.add("hidden");
    window.__coachPausedBySettings = true;
  }
  if ($("modal-settings")) $("modal-settings").classList.remove("hidden");
}
function closeSettingsModal() {
  sfx("click");
  if ($("modal-settings")) $("modal-settings").classList.add("hidden");
  if (window.__coachPausedBySettings) {
    window.__coachPausedBySettings = false;
    const coach = $("tut-coach");
    if (coach && tutActive) coach.classList.remove("hidden");
  }
  if (tutActive) positionTutorialUI();
}

function setFontMode(mode) {
  uiPrefs.fontMode = mode === "normal" ? "normal" : "pixel";
  saveUiPrefs();
  applyUiSettings();
  sfx("click");
}

function setFontScalePct(pct) {
  uiPrefs.fontScalePct = Math.max(80, Math.min(135, Math.round(Number(pct) || 100)));
  saveUiPrefs();
  applyUiSettings();
  if (tutActive) positionTutorialUI();
}

function setIntroEnabled(enabled) {
  uiPrefs.introEnabled = !!enabled;
  saveUiPrefs();
  syncSettingsUI();
  sfx("click");
}

function setAnimSpeed(speed) {
  const next = Number(speed);
  uiPrefs.animSpeed = ANIM_SPEEDS.indexOf(next) !== -1 ? next : 1;
  saveUiPrefs();
  applyUiSettings();
  sfx("click");
}

function setUiToggle(key, enabled) {
  if (key !== "flashesDisabled" && key !== "animationsDisabled" && key !== "screenShake" && key !== "crtEnabled") return;
  uiPrefs[key] = !!enabled;
  saveUiPrefs();
  applyUiSettings();
  sfx("click");
}

loadUiPrefs();

function hasSeenTutorial() {
  try {
    return !!(window.localStorage && window.localStorage.getItem("tanya_tut_seen_v2") === "1");
  } catch (_) {
    return false;
  }
}

function markTutorialSeen() {
  try {
    if (window.localStorage) window.localStorage.setItem("tanya_tut_seen_v2", "1");
  } catch (_) {}
}

const INTRO_SUBS = [
  { start: 0.35, end: 4.75, speaker: "", text: "Немировича 147. Старое дерьмо должно было остаться в прошлом…" },
  { start: 5.15, end: 9.70, speaker: "", text: "Но годы контроля, вечных ссор и чипсов в запеканке вернулись." },
  { start: 10.10, end: 14.65, speaker: "", text: "Слежки в телефоне, слухи за спиной, измены и угрозы." },
  { start: 15.05, end: 19.65, speaker: "", danger: "Никита 10/10", text: "Все 12 бывших у подъезда. Среди них — Никита 10/10 и та, о которой не говорят." },
  { start: 20.05, end: 24.60, speaker: "Лиза:", text: "Я сверила табличку — плюсов ноль." },
  { start: 25.00, end: 29.55, speaker: "Рита:", text: "Карбонара на плите. Бабушкина бита при мне." },
  { start: 29.95, end: 34.55, speaker: "Таня:", text: "Пора закрыть эту шкалу. Иди в пень. Факт." }
];

function syncIntroVolume() {
  const vid = $("intro-video");
  const muteBtn = $("btn-intro-mute");
  if (!vid) return;
  const musVol = (window.GameSFX && typeof window.GameSFX.getMusicVolume === "function") ? window.GameSFX.getMusicVolume() : 0.45;
  const targetVol = Math.max(0.25, Math.min(1, musVol * 1.45));
  try {
    vid.muted = !introSoundOn;
    vid.volume = targetVol;
  } catch (_) {}
  if (muteBtn) {
    muteBtn.textContent = introSoundOn ? "ЗВУК: ВКЛ" : "ВКЛЮЧИТЬ ЗВУК";
  }
}

function updateIntroSubtitles(t, dur = 0) {
  const subBox = $("intro-sub-box");
  const spkEl = $("intro-sub-speaker");
  const txtEl = $("intro-sub-text");
  const titleEl = $("intro-title-card");
  const progEl = $("intro-progress-fill");
  if (progEl && dur > 0) {
    progEl.style.width = `${Math.max(0, Math.min(100, (t / dur) * 100)).toFixed(1)}%`;
  }
  if (!subBox || !txtEl) return;

  if (titleEl) {
    titleEl.classList.toggle("hidden", !(t >= 34.72));
  }

  const active = INTRO_SUBS.find((s) => t >= s.start && t <= s.end);
  if (!active) {
    subBox.classList.add("hidden");
    return;
  }
  if (spkEl) {
    spkEl.textContent = active.speaker || "";
    spkEl.classList.toggle("hidden", !active.speaker);
    spkEl.classList.remove("is-danger");
  }
  if (active.danger && active.text.includes(active.danger)) {
    const parts = active.text.split(active.danger);
    txtEl.innerHTML = `${escHtml(parts[0])}<span class="intro-sub-speaker is-danger">${escHtml(active.danger)}</span>${escHtml(parts[1] || "")}`;
  } else {
    txtEl.textContent = active.text;
  }
  subBox.classList.remove("hidden");
}

function closeIntroVideo() {
  const overlay = $("intro-overlay");
  const vid = $("intro-video");
  const tapGate = $("intro-tap-gate");
  if (vid && typeof vid.pause === "function") {
    try { vid.pause(); } catch (_) {}
  }
  if (tapGate) tapGate.classList.add("hidden");
  if (overlay) overlay.classList.add("hidden");
  sfx("setMutedByVideo", false);
  syncMusicMood("menu");
}

function openIntroVideo(withSound = false) {
  const overlay = $("intro-overlay");
  const vid = $("intro-video");
  const tapGate = $("intro-tap-gate");
  if (!overlay || !vid || typeof vid.play !== "function") {
    return;
  }

  sfx("setMutedByVideo", true);
  overlay.classList.remove("hidden");
  if (tapGate) tapGate.classList.add("hidden");
  if ($("intro-title-card")) $("intro-title-card").classList.add("hidden");
  if ($("intro-sub-box")) $("intro-sub-box").classList.add("hidden");
  if ($("intro-progress-fill")) $("intro-progress-fill").style.width = "0%";

  introSoundOn = !!withSound;
  try { vid.currentTime = 0; } catch (_) {}
  syncIntroVolume();
  updateIntroSubtitles(0, 0);

  vid.ontimeupdate = () => updateIntroSubtitles(vid.currentTime || 0, vid.duration || 0);
  vid.onended = () => closeIntroVideo();
  vid.onerror = () => closeIntroVideo();

  try {
    const res = vid.play();
    if (res && typeof res.catch === "function") {
      res.catch(() => {
        if (introSoundOn) {
          introSoundOn = false;
          syncIntroVolume();
          try {
            const retry = vid.play();
            if (retry && typeof retry.catch === "function") {
              retry.catch(() => { if (tapGate) tapGate.classList.remove("hidden"); });
            }
          } catch (_) {
            if (tapGate) tapGate.classList.remove("hidden");
          }
        } else if (tapGate) {
          tapGate.classList.remove("hidden");
        }
      });
    }
  } catch (_) {
    if (tapGate) tapGate.classList.remove("hidden");
  }
}

function escHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const SVG_ICONS = new Set(["burn", "frost", "weak", "vuln", "stun", "combo"]);
function ico(name, size = "px-ico", alt = "") {
  const ext = SVG_ICONS.has(name) ? "svg" : "png";
  return `<img src="/game/assets/icons/icon_${name}.${ext}" class="${size}" alt="${alt}" />`;
}

const screens = {
  menu: $("screen-menu"),
  story: $("screen-story"),
  deckbuilder: $("screen-deckbuilder"),
  dossier: $("screen-dossier"),
  leaderboard: $("screen-leaderboard"),
  battle: $("screen-battle"),
  reward: $("screen-reward"),
  end: $("screen-end"),
  profile: $("screen-profile"),
  shop: $("screen-shop"),
  achievements: $("screen-achievements"),
  events: $("screen-events"),
  tutorial: $("screen-tutorial-hub")
};

function syncMusicMood(screenName = null) {
  if (screenName === "battle") {
    if (state && state.mode === "raid") {
      sfx("setMusicMood", state.raid && state.raid.isSolo ? "archive" : "raid");
    } else if (state && state.mode === "endless") {
      sfx("setMusicMood", "endless");
    } else if (state?.boss?.phase2) {
      sfx("setMusicMood", "phase2");
    } else if (state && state.actId && ["act2", "act3", "act4", "act5"].includes(state.actId)) {
      sfx("setMusicMood", state.actId);
    } else if (state && state.boss && !state.boss.isCreep && (state.boss.rating >= 8 || state.actId)) {
      sfx("setMusicMood", "boss");
    } else if (state && state.boss) {
      sfx("setMusicMood", "battle");
    } else {
      sfx("setMusicMood", "story");
    }
  } else if (screenName === "reward" && state?.mode === "story") {
    sfx("setMusicMood", state.boss?.isCreep ? "story" : "victory");
  } else if (screenName === "end") {
    sfx("setMusicMood", state && state.runWon ? "victory" : "defeat");
  } else if (screenName === "story") {
    sfx("setMusicMood", "story");
  } else if (screenName === "dossier") {
    sfx("setMusicMood", "archive");
  } else {
    sfx("setMusicMood", "menu");
  }
}

function showScreen(name) {
  if (name !== "end") sfx("screenTransition");
  if (name === "battle") {
    storySkipAll = false;
    if (typeof screen !== "undefined" && screen.orientation && typeof screen.orientation.lock === "function") {
      screen.orientation.lock("landscape").catch(() => {});
    }
  } else if (typeof screen !== "undefined" && screen.orientation && typeof screen.orientation.unlock === "function") {
    try { screen.orientation.unlock(); } catch (_) {}
  }
  cancelJenyaSlot();
  cancelUltScene();
  closeTutorial(false);
  closeStoryModal(false);
  if (name !== "battle" && $("modal-fork")) $("modal-fork").classList.add("hidden");
  if (name !== "battle" && name !== "reward") {
    if ($("modal-raid-bonuses")) $("modal-raid-bonuses").classList.add("hidden");
    if (typeof stopRaidFeedPolling === "function") stopRaidFeedPolling();
  }
  if ($("modal-enemy")) $("modal-enemy").classList.add("hidden");
  if ($("modal-battle-tip")) $("modal-battle-tip").classList.add("hidden");
  if ($("modal-tut-hub")) $("modal-tut-hub").classList.add("hidden");
  if ($("modal-ally")) $("modal-ally").classList.add("hidden");
  Object.values(screens).forEach((el) => el.classList.remove("active"));
  if (screens[name]) screens[name].classList.add("active");
  if (typeof syncBottomNav === "function") syncBottomNav(name);
  if (name === "end" && screens.end) screens.end.scrollTop = 0;
  if (typeof syncEndTape === "function") syncEndTape(name);
  if (name !== "battle" && name !== "reward" && name !== "end" && document.body) {
    delete document.body.dataset.biome;
  }
  triggerAnim($("app"), "screen-swap");
  syncMusicMood(name);
  // Telegram geometry / navigation guards
  const tg = window.Telegram && window.Telegram.WebApp;
  if (tg && tg.BackButton) {
    try {
      if (name === "menu") { if (typeof tg.BackButton.hide === "function") tg.BackButton.hide(); }
      else { if (typeof tg.BackButton.show === "function") tg.BackButton.show(); }
    } catch (_) {}
  }
  if (name === "battle") {
    try {
      if (typeof tg?.isVersionAtLeast === "function" && tg.isVersionAtLeast("7.7") && typeof tg.disableVerticalSwipes === "function") tg.disableVerticalSwipes();
    } catch (_) {}
    try {
      if (typeof tg?.isVersionAtLeast === "function" && tg.isVersionAtLeast("6.2") && typeof tg.enableClosingConfirmation === "function") tg.enableClosingConfirmation();
    } catch (_) {}
    startStvfxLoop();
  } else {
    stopStvfxLoop();
    if (stvfxBossRef !== null) stvfxTeardownAll();
    try {
      if (typeof tg?.isVersionAtLeast === "function" && tg.isVersionAtLeast("7.7") && typeof tg.enableVerticalSwipes === "function") tg.enableVerticalSwipes();
    } catch (_) {}
    try {
      if (typeof tg?.isVersionAtLeast === "function" && tg.isVersionAtLeast("6.2") && typeof tg.disableClosingConfirmation === "function") tg.disableClosingConfirmation();
    } catch (_) {}
  }
  if (typeof syncMenuScrollHint === "function") syncMenuScrollHint();
}

function shuffle(arr, rng = Math.random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Этап «FINAL VISUAL POLISH» Фаза 2: единый множитель видимых таймингов (все анимации ×2).
// Базой считается число на месте вызова — VIS() применяется ровно один раз, не оборачивай повторно.
// Скорость анимаций из настроек подтягивает и JS-паузы, чтобы cleanup/тайминги не разъезжались.
function VIS(ms) {
  const speed = ANIM_SPEEDS.indexOf(uiPrefs.animSpeed) !== -1 ? uiPrefs.animSpeed : 1;
  return Math.round((ms * 2) / speed);
}

function triggerAnim(el, cls) {
  if (!el || uiPrefs.animationsDisabled) return;
  if (uiPrefs.flashesDisabled && (FLASH_CLASSES.indexOf(cls) !== -1 || (cls === "active" && el.id === "dmg-vignette"))) return;
  if (uiPrefs.screenShake === false && SHAKE_CLASSES.indexOf(cls) !== -1) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

function setCssVar(el, name, val) {
  if (el && el.style && typeof el.style.setProperty === "function") {
    el.style.setProperty(name, val);
  }
}

function flashScreenOverlay(id, ms = 360) {
  const el = $(id);
  if (!el) return;
  if (uiPrefs.flashesDisabled || uiPrefs.animationsDisabled) {
    el.classList.add("hidden");
    return;
  }
  el.classList.remove("hidden");
  triggerAnim(el, id);
  clearTimeout(el._hideTimer);
  el._hideTimer = setTimeout(() => el.classList.add("hidden"), VIS(ms));
}

const PX_POOL_LIMIT = 24;
const pxPool = new Map();
function pxTake(clsName) {
  const pool = pxPool.get(clsName);
  const node = pool && pool.pop();
  if (node) {
    node.style.cssText = "";
    return node;
  }
  const fresh = document.createElement("span");
  fresh.className = clsName;
  return fresh;
}
function pxRelease(node) {
  node.remove();
  const clsName = String(node.className || "").split(" ")[0];
  if (!clsName) return;
  let pool = pxPool.get(clsName);
  if (!pool) pxPool.set(clsName, pool = []);
  if (pool.length < PX_POOL_LIMIT) pool.push(node);
}

function spawnParticles(layer, count, clsName, opts = {}) {
  if (!layer || prefersReducedMotion()) return;
  const total = Math.min(PX_POOL_LIMIT, count);
  for (let i = 0; i < total; i++) {
    const node = pxTake(clsName);
    node.className = clsName;
    if (opts.color) setCssVar(node, "--fx-col", opts.color);
    if (opts.spread) {
      const ang = (Math.PI * 2 * i) / total + (Math.random() * 0.45 - 0.22);
      const dist = (opts.dist || 36) + Math.round(Math.random() * 18);
      setCssVar(node, "--dx", `${Math.round(Math.cos(ang) * dist)}px`);
      setCssVar(node, "--dy", `${Math.round(Math.sin(ang) * dist)}px`);
    } else if (opts.rise) {
      node.style.left = `${14 + Math.round(Math.random() * 68)}%`;
      node.style.top = `${35 + Math.round(Math.random() * 45)}%`;
      setCssVar(node, "--dx", `${Math.round(Math.random() * 18 - 9)}px`);
    }
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      pxRelease(node);
    };
    node.addEventListener?.("animationend", release, { once: true });
    layer.appendChild(node);
    setTimeout(release, VIS((opts.dur || 420) + 120));
  }
}

function spawnSlash(layer, angleDeg, isEnemy = false) {
  if (!layer || prefersReducedMotion()) return;
  const slash = document.createElement("span");
  slash.className = isEnemy ? "px-slash is-enemy" : "px-slash";
  setCssVar(slash, "--ang", `${angleDeg}deg`);
  layer.appendChild(slash);
  slash.addEventListener?.("animationend", () => slash.remove(), { once: true });
  setTimeout(() => slash.remove(), VIS(560));
}

function spawnShockwave(layer, color = "#ffd24d") {
  if (!layer || prefersReducedMotion()) return;
  const wave = document.createElement("span");
  wave.className = "px-shockwave";
  setCssVar(wave, "--fx-col", color);
  layer.appendChild(wave);
  wave.addEventListener?.("animationend", () => wave.remove(), { once: true });
  setTimeout(() => wave.remove(), VIS(660));
}

function spawnCallout(layer, label, color = "#ffd24d") {
  if (!layer || !label || prefersReducedMotion()) return;
  const tag = document.createElement("span");
  tag.className = "px-callout";
  tag.textContent = label;
  setCssVar(tag, "--fx-col", color);
  // Читаемость: 1900 мс на 8 знаков, +90 мс за каждый следующий (до 2800 мс).
  const life = Math.min(VIS(1400), VIS(950) + Math.max(0, label.length - 8) * VIS(45));
  tag.style.animationDuration = `${life}ms`;
  layer.appendChild(tag);
  tag.addEventListener?.("animationend", () => tag.remove(), { once: true });
  setTimeout(() => tag.remove(), life + 120);
}

function playAnimeFX(kind, layerId = "boss-float-layer", opts = {}) {
  if (prefersReducedMotion()) return;
  const layer = $(layerId);
  const fxPortrait = layerId && layerId.indexOf("hero") === 0 ? $("hero-portrait-box") : $("boss-portrait-box");
  if (opts.label) spawnCallout(layer, opts.label, opts.color || "#ffd24d");

  switch (kind) {
    case "slash":
      spawnSlash(layer, Math.random() < 0.5 ? -28 : 26, false);
      spawnParticles(layer, 6, "px-spark", { color: "#ffd24d", spread: true, dist: 34, dur: 380 });
      break;
    case "heavy":
      spawnSlash(layer, -32, false);
      setTimeout(() => spawnSlash(layer, 28, false), VIS(55));
      spawnShockwave(layer, opts.color || "#ffd24d");
      spawnParticles(layer, 10, "px-spark", { color: opts.color || "#ffcf5c", spread: true, dist: 46, dur: 420 });
      flashScreenOverlay("anime-speedlines", 360);
      flashScreenOverlay("anime-impact-flash", 150);
      triggerAnim($("app"), "heavy-shake");
      break;
    case "crit": {
      const selVfx = (META && META.profile && META.profile.selected_cosmetics && META.profile.selected_cosmetics.vfx) || "vfx_default";
      const colorMap = {
        vfx_toxic: "#4fe378",
        vfx_vhs: "#ff3df5",
        vfx_fine: "#ff6b4a",
        vfx_top_prism: "#00f5d4",
        vfx_star_nova: "#5de2ff",
        vfx_crimson_lightning: "#ff2d55",
      };
      const critColor = colorMap[selVfx] || "#ffd24d";
      if (selVfx === "vfx_fine") {
        spawnCallout(layer, "ЧЕК: ШТРАФ!", "#ff6b4a");
        spawnParticles(layer, 12, "px-spark", { color: "#fff3d6", spread: true, dist: 56, dur: 480 });
      } else if (selVfx === "vfx_toxic") {
        spawnCallout(layer, "КИСЛОТНЫЙ КРИТ!", "#4fe378");
        spawnParticles(layer, 14, "px-poison", { color: "#4fe378", spread: true, dist: 58, dur: 520 });
      } else if (selVfx === "vfx_vhs") {
        spawnCallout(layer, "VHS СБОЙ!", "#ff3df5");
        triggerAnim($("app"), "anime-vhs-glitch");
        flashScreenOverlay("anime-speedlines", 300);
      } else if (selVfx === "vfx_top_prism") {
        spawnCallout(layer, "ПРИЗМА ТОП-1!", "#00f5d4");
        spawnSlash(layer, 0, false);
        spawnParticles(layer, 14, "px-spark", { color: "#ff3df5", spread: true, dist: 62, dur: 540 });
        triggerAnim($("app"), "anime-vhs-glitch");
      } else if (selVfx === "vfx_star_nova") {
        spawnCallout(layer, "ЗВЁЗДНАЯ СВЕРХНОВАЯ!", "#5de2ff");
        spawnSlash(layer, 0, false);
        spawnShockwave(layer, "#ffd24d");
        spawnParticles(layer, 16, "px-spark", { color: "#5de2ff", spread: true, dist: 68, dur: 560 });
        flashScreenOverlay("anime-speedlines", 320);
      } else if (selVfx === "vfx_crimson_lightning") {
        spawnCallout(layer, "АЛАЯ МОЛНИЯ!", "#ff2d55");
        spawnSlash(layer, -18, true);
        spawnSlash(layer, 18, true);
        spawnParticles(layer, 16, "px-spark", { color: "#ff2d55", spread: true, dist: 66, dur: 520 });
        triggerAnim($("app"), "heavy-shake");
      }
      spawnSlash(layer, -34, false);
      setTimeout(() => spawnSlash(layer, 32, false), VIS(45));
      spawnShockwave(layer, critColor);
      spawnParticles(layer, 10, "px-spark", { color: critColor, spread: true, dist: 46, dur: 420 });
      flashScreenOverlay("anime-impact-flash", 140);
      if (!prefersReducedMotion()) {
        if (document.body && typeof document.body.appendChild === "function") {
          const frame = document.createElement("div");
          frame.className = `crit-frame crit-${selVfx}`;
          frame.style.borderColor = critColor;
          document.body.appendChild(frame);
          setTimeout(() => frame.remove(), VIS(260));
        }
        triggerAnim($("app"), "crit-shake");
      }
      break;
    }
    case "enemy_slash":
      spawnSlash(layer, Math.random() < 0.5 ? 32 : -30, true);
      spawnParticles(layer, 6, "px-spark", { color: "#ff4733", spread: true, dist: 32, dur: 380 });
      if (opts.heavy) {
        spawnShockwave(layer, "#ff4733");
        flashScreenOverlay("anime-speedlines", 320);
        triggerAnim($("app"), "heavy-shake");
      }
      break;
    case "parry":
      if (layer) {
        const br = document.createElement("span");
        br.className = "px-barrier";
        layer.appendChild(br);
        setTimeout(() => br.remove(), VIS(440));
      }
      spawnShockwave(layer, "#7cc9ff");
      spawnParticles(layer, 6, "px-spark", { color: "#7cc9ff", spread: true, dist: 32, dur: 380 });
      break;
    case "barrier":
      if (layer) {
        const br = document.createElement("span");
        br.className = "px-barrier";
        layer.appendChild(br);
        setTimeout(() => br.remove(), VIS(440));
      }
      spawnParticles(layer, 5, "px-spark", { color: "#7cc9ff", rise: true, dur: 460 });
      break;
    case "heal":
      triggerAnim($("hero-stats-box"), "anime-heal-aura");
      spawnParticles(layer, 6, "px-plus", { rise: true, dur: 580 });
      break;
    case "poison":
      triggerAnim(fxPortrait, "anime-poison-hit");
      spawnParticles(layer, 7, "px-bubble", { rise: true, dur: 600 });
      break;
    case "debuff":
      triggerAnim(fxPortrait, "anime-vhs-glitch");
      spawnShockwave(layer, "#ff2a6d");
      spawnParticles(layer, 6, "px-spark", { color: "#c96eff", spread: true, dist: 32, dur: 380 });
      break;
    case "stun":
      triggerAnim(fxPortrait, "anime-stun-wobble");
      spawnParticles(layer, 3, "px-star", { rise: true, dur: 640 });
      break;
    case "energy":
      triggerAnim($("energy-badge"), "anime-energy-surge");
      spawnShockwave(layer, "#ffd24d");
      spawnParticles(layer, 6, "px-spark", { color: "#ffd24d", spread: true, dist: 30, dur: 380 });
      break;
    case "boss_charge":
      triggerAnim($("boss-portrait-box"), "anime-boss-charge");
      spawnShockwave(layer, "#ff4733");
      break;
    case "ko":
      flashScreenOverlay("anime-impact-flash", 160);
      flashScreenOverlay("anime-speedlines", 420);
      spawnShockwave(layer, "#ffd24d");
      spawnParticles(layer, 12, "px-spark", { color: "#ffd24d", spread: true, dist: 50, dur: 440 });
      triggerAnim($("app"), "heavy-shake");
      break;
    // ПАТЧ 2.1 (c-state-vfx): ДоТы Мороз/Молния в общем механизме аниме-FX.
    // Портрет берём по слою, чтобы вражеские ДоТы на герое вспыхивали на его портрете.
    case "frost": {
      const pb = layerId === "hero-float-layer" ? $("hero-portrait-box") : $("boss-portrait-box");
      triggerAnim(pb, "stvfx-frost-flash");
      spawnShockwave(layer, "#9fd8ff");
      spawnParticles(layer, 7, "px-spark", { color: "#9fd8ff", spread: true, dist: 36, dur: 460 });
      spawnParticles(layer, 4, "px-ice-shard", { color: "#cfefff", rise: true, dur: 620 });
      break;
    }
    case "lightning": {
      if (layer) {
        const bolt = document.createElement("span");
        bolt.className = "stvfx-bolt";
        layer.appendChild(bolt);
        setTimeout(() => bolt.remove(), VIS(500));
        const wf = document.createElement("span");
        wf.className = "stvfx-whiteflash";
        layer.appendChild(wf);
        setTimeout(() => wf.remove(), VIS(240));
      }
      spawnParticles(layer, 6, "px-spark", { color: "#fff4cf", spread: true, dist: 34, dur: 420 });
      break;
    }
  }
}

let floatSlot = 0;
function spawnFloat(layerId, text, kind = "dmg") {
  const layer = $(layerId);
  if (!layer) return;
  // Патч 2.1 (c-state-vfx): ДоТ-цифры красятся по слову в тексте —
  // яд зелёным, ожог оранжевым, мороз голубым (если тип не задан явно).
  if (kind === "dmg") {
    if (text.includes("ЯД")) kind = "poison";
    else if (text.includes("ОЖОГ")) kind = "burn";
    else if (text.includes("МОРОЗ")) kind = "frost";
  }
  const span = document.createElement("span");
  span.className = `float-num float-${kind}`;
  span.textContent = text;
  span.style.left = `${40 + Math.round(Math.random() * 20)}%`;
  // Разводим одновременные цифры по вертикали, чтобы мультихит не складывался в стопку.
  span.style.top = `${14 + (floatSlot++ % 6) * 7}%`;
  layer.appendChild(span);
  const done = () => span.remove();
  span.addEventListener?.("animationend", done, { once: true });
  setTimeout(done, VIS(1320));
}

function showAllyCutin(allyId, skillName = "", effectTxt = "") {
  const ally = CONFIG && CONFIG.allies[allyId];
  if (!ally) return;
  const el = $("ally-cutin");
  $("cutin-avatar").src = ally.avatar;
  $("cutin-name").textContent = skillName ? `${ally.name} · ${skillName}` : ally.name;
  $("cutin-quote").textContent = ally.quote;
  const effEl = $("cutin-effect");
  if (effEl) effEl.textContent = effectTxt || "";
  el.classList.remove("hidden");
  triggerAnim(el, "ally-cutin");
  clearTimeout(el._hideTimer);
  el._hideTimer = setTimeout(() => el.classList.add("hidden"), VIS(1900));
}

function shakeBoss() {
  triggerAnim($("boss-zone"), "shake");
  triggerAnim($("boss-portrait-box"), "flash-hit");
}

function shakeApp() {
  triggerAnim($("app"), "shake");
  triggerAnim($("dmg-vignette"), "active");
}

// Тактильный отклик Telegram WebApp. Вне Telegram/при отключённом API тихо ничего не делает.
function haptic(style = "light") {
  try {
    const tg = window.Telegram && window.Telegram.WebApp;
    if (!tg || !tg.HapticFeedback) return false;
    if (style === "success" && typeof tg.HapticFeedback.notificationOccurred === "function") {
      tg.HapticFeedback.notificationOccurred("success");
      return true;
    }
    if (typeof tg.HapticFeedback.impactOccurred === "function") {
      tg.HapticFeedback.impactOccurred(style === "success" ? "medium" : style);
      return true;
    }
  } catch (_) {}
  return false;
}

function prefersReducedMotion() {
  if (uiPrefs && uiPrefs.animationsDisabled) return true;
  try {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  } catch (_) {
    return false;
  }
}

// Полноэкранные вспышки/сцены: уважаем и ОС, и все три переключателя настроек.
function canPlayFullScreenFx() {
  if (prefersReducedMotion()) return false;
  return !uiPrefs.flashesDisabled && uiPrefs.screenShake !== false;
}

// Пиксельная мем-плашка на поле боя (ПОХУЙ!/ШТРАФ!/КРИТ! и т.п.). Живёт 1800 мс, не блокирует ход.
function spawnSticker(layerId, text, variant = "default") {
  const layer = $(layerId);
  if (!layer || prefersReducedMotion()) return;
  const el = document.createElement("span");
  el.className = `meme-sticker meme-${variant}`;
  el.textContent = text;
  el.style.left = `${28 + Math.round(Math.random() * 34)}%`;
  el.style.top = `${18 + Math.round(Math.random() * 26)}%`;
  setCssVar(el, "--meme-tilt", `${Math.round(Math.random() * 8 - 4)}deg`);
  layer.appendChild(el);
  setTimeout(() => el.remove(), VIS(900));
}

// Hand discard on End Turn: fixed-position clones fall away; original DOM is re-rendered untouched.
function playHandDiscard() {
  if (prefersReducedMotion()) return;
  const hand = $("hand-cards");
  if (!hand || !hand.children) return;
  if (!document.body || typeof document.body.appendChild !== "function") return;
  Array.from(hand.children).slice(0, 4).forEach((card, i) => {
    if (typeof card.cloneNode !== "function" || typeof card.getBoundingClientRect !== "function") return;
    const r = card.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const ghost = card.cloneNode(true);
    ghost.classList.add("card-discard-ghost");
    ghost.style.left = `${r.left}px`;
    ghost.style.top = `${r.top}px`;
    ghost.style.width = `${r.width}px`;
    ghost.style.height = `${r.height}px`;
    ghost.style.animationDelay = `${VIS(i * 30)}ms`;
    document.body.appendChild(ghost);
    setTimeout(() => ghost.remove(), VIS(420));
  });
}

// Top-center pixel plate: achievements, notices. Auto-dismiss <=900 ms, non-blocking.
function showToast(text, variant = "") {
  if (!text) return;
  const layer = $("toast-layer");
  if (!layer || typeof layer.appendChild !== "function") return;
  const msg = String(text);
  const isError = variant === "error"
    || (variant !== "stamp" && /ошибк|недоступн|не подтвержд|не сохран|не удалось|заблокирован|отклон/i.test(msg));
  const plate = document.createElement("div");
  plate.className = variant === "stamp"
    ? "toast-plate is-stamp"
    : (isError ? "toast-plate is-error" : "toast-plate");
  if (isError) {
    const span = document.createElement("span");
    span.className = "toast-msg";
    span.textContent = msg;
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "toast-close";
    closeBtn.setAttribute("aria-label", "Закрыть");
    closeBtn.textContent = "✕";
    closeBtn.onclick = () => plate.remove();
    plate.appendChild(span);
    plate.appendChild(closeBtn);
  } else {
    plate.textContent = msg;
  }
  layer.appendChild(plate);
  sfx(variant === "stamp" ? "stamp" : "toast");
  if (!isError) setTimeout(() => plate.remove(), VIS(900));
}

// Win/lose styling for the end screen (stamp slam vs desaturated fade).
function markEndResult(won) {
  const scr = $("screen-end");
  if (!scr) return;
  scr.classList.toggle("end-win", !!won);
  scr.classList.toggle("end-lose", !won);
  if (won) sfx("stamp");
  maybeShowGuestLinkBanner();
}

const GUEST_BANNER_KEY = "tanya_guest_link_banner_v1";

// Мягкий баннер после первого завершённого боя: прогресс гостя не сохранится.
function maybeShowGuestLinkBanner() {
  if (!GUEST_MODE) return;
  const el = $("guest-link-banner");
  if (!el) return;
  let seen = "";
  try { seen = (window.localStorage && window.localStorage.getItem(GUEST_BANNER_KEY)) || ""; } catch (_) {}
  if (seen) return;
  try { if (window.localStorage) window.localStorage.setItem(GUEST_BANNER_KEY, "shown"); } catch (_) {}
  const link = $("btn-guest-link-tg");
  if (link) {
    link.href = `https://t.me/${(PLAYER && PLAYER.bot_username) || "Ga4iGnida_bot"}?start=game`;
    if (!link.dataset.wired) {
      link.dataset.wired = "1";
      link.onclick = (e) => {
        e.preventDefault();
        sfx("click");
        const tgApi = window.Telegram && window.Telegram.WebApp;
        if (tgApi && typeof tgApi.openTelegramLink === "function") tgApi.openTelegramLink(link.href);
        else if (typeof window.open === "function") window.open(link.href, "_blank");
        else location.href = link.href;
      };
    }
  }
  const close = $("btn-guest-link-close");
  if (close && !close.dataset.wired) {
    close.dataset.wired = "1";
    close.onclick = () => {
      sfx("click");
      try { if (window.localStorage) window.localStorage.setItem(GUEST_BANNER_KEY, "dismissed"); } catch (_) {}
      el.classList.add("hidden");
    };
  }
  el.classList.remove("hidden");
}

// --- Женя «Я ОБОЖАЮ ПОБЕЖДАТЬ!»: постановочная сцена слот-автомата (пилот) ---
// Механика уже применена в battle.js: сцена показывает ФАКТИЧЕСКИ выпавшие барабаны.
const SLOT_JENYA_ART = "/game/assets/cards/ult_jenya_slot_machine.webp";
const SLOT_JENYA_SYMBOLS = ["damage", "shield", "poison", "burn", "frost", "stun"];
// Лента длиннее экрана: 20 ячеек по 1/3 высоты окна, символов на экране — 3.
const SLOT_JENYA_CELLS = 20;
const SLOT_JENYA_FINAL = 17;      // индекс символа-результата в ленте
const SLOT_JENYA_SPIN = [VIS(950), VIS(1300), VIS(1650)];
let slotJenyaEls = null;
let slotJenyaRun = null;

function slotJenyaSymSrc(id) {
  return `/game/assets/skills/slot_sym_${id}.png`;
}

// Смещение ленты в % её высоты: ячейка k встаёт ровно в центральную линию окна.
function slotJenyaOffset(k) {
  return `translateY(${(-(k - 1) * 100 / SLOT_JENYA_CELLS).toFixed(3)}%)`;
}

// Один раз собираем сцену. Окно барабанов привязано к тёмному экрану арта
// (замер по 1024²: x 250..660, y 150..500) — проценты от квадрата корпуса.
function slotJenyaBuild() {
  if (slotJenyaEls) return slotJenyaEls;
  if (!document.body) return null;
  const avatar = (CONFIG && CONFIG.heroes && CONFIG.heroes.jenya && CONFIG.heroes.jenya.avatar) || "/game/assets/chars/jenya_hero.webp";
  const lamps = Array.from({ length: 7 }, (_, i) => `<span class="slot-lamp" style="--i:${i}"></span>`).join("");
  const reels = [0, 1, 2].map((i) => `<div class="slot-reel" data-i="${i}"><div class="slot-strip"></div></div>`).join("");
  const plates = [0, 1, 2].map((i) => `<div class="slot-plate" data-i="${i}"></div>`).join("");
  const root = document.createElement("div");
  root.id = "slot-scene";
  root.className = "slot-scene hidden";
  root.innerHTML = `
    <div class="slot-dim"></div>
    <div class="slot-stage">
      <div class="slot-machine">
        <img class="slot-body" src="${SLOT_JENYA_ART}" alt="" />
        <div class="slot-lamps">${lamps}</div>
        <div class="slot-screen">
          <div class="slot-reels">${reels}</div>
          <div class="slot-result-line"></div>
        </div>
        <div class="slot-floats"></div>
        <div class="slot-cutin">
          <img src="${avatar}" alt="Женя" />
          <div>
            <span class="slot-cutin-tag">УЛЬТА · ЖЕНЯ</span>
            <strong>Я ОБОЖАЮ ПОБЕЖДАТЬ!</strong>
          </div>
        </div>
      </div>
      <div class="slot-plates">${plates}</div>
      <div class="slot-reaction">ЖЕНЯ: «Я ЖЕ ГОВОРИЛ!»</div>
      <div class="slot-jackpot hidden">ДЖЕКПОТ!</div>
    </div>`;
  document.body.appendChild(root);
  slotJenyaEls = {
    root,
    stage: root.querySelector(".slot-stage"),
    machine: root.querySelector(".slot-machine"),
    reels: Array.from(root.querySelectorAll(".slot-reel")),
    plates: Array.from(root.querySelectorAll(".slot-plate")),
    floats: root.querySelector(".slot-floats"),
    cutin: root.querySelector(".slot-cutin"),
    reaction: root.querySelector(".slot-reaction"),
    jackpot: root.querySelector(".slot-jackpot")
  };
  return slotJenyaEls;
}

// Лента: 20 символов, финальный — фактический исход из механики (без рандома в анимации).
function slotJenyaFillReel(reel, i, finalSym) {
  const strip = reel.querySelector(".slot-strip");
  reel.style.setProperty("--n", String(SLOT_JENYA_CELLS));
  let html = "";
  for (let c = 0; c < SLOT_JENYA_CELLS; c++) {
    const ci = (i * 2 + c * 5) % 6;
    // Соседи по ленте не должны случайно совпасть с результатом (ложное «три в ряд»).
    const sym = c === SLOT_JENYA_FINAL
      ? finalSym
      : (SLOT_JENYA_SYMBOLS[ci] === finalSym ? SLOT_JENYA_SYMBOLS[(ci + 1) % 6] : SLOT_JENYA_SYMBOLS[ci]);
    html += `<div class="slot-cell"><img src="${slotJenyaSymSrc(sym)}" alt="" /></div>`;
  }
  strip.innerHTML = html;
  strip.style.transition = "none";
  strip.style.transform = slotJenyaOffset(SLOT_JENYA_FINAL - 9 - i);
  return strip;
}

function slotJenyaFloat(els, col, text, kind) {
  const span = document.createElement("span");
  span.className = `float-num float-${kind} slot-float`;
  span.textContent = text;
  span.style.left = `${16.7 + col * 33.3}%`;
  span.style.top = `34%`;
  els.floats.appendChild(span);
  setTimeout(() => span.remove(), VIS(1250));
}

function slotJenyaStop(els, i, outcome) {
  const reel = els.reels[i];
  reel.classList.remove("is-spinning");
  reel.classList.add("is-stopped");
  triggerAnim(reel, "slot-reel-hit");
  const plate = els.plates[i];
  if (plate && outcome) {
    plate.className = `slot-plate k-${outcome.sym} is-on`;
    plate.textContent = outcome.plate;
  }
  if (outcome) slotJenyaFloat(els, i, outcome.pop || outcome.plate, outcome.sym === "damage" ? "dmg" : outcome.sym);
  sfx(i === 2 ? "energy" : "click");
}

function slotJenyaGoldRain(els) {
  const fall = Math.max(140, Math.round(els.stage.getBoundingClientRect().height));
  // ≤24 живых золотых частиц: 16 капель + 8 искр ниже по коду
  for (let i = 0; i < 16; i++) {
    const coin = document.createElement("span");
    coin.className = "px-spark slot-rain";
    coin.style.left = `${6 + Math.random() * 88}%`;
    coin.style.setProperty("--fall", `${fall}px`);
    coin.style.animationDelay = `${VIS(Math.round(Math.random() * 420))}ms`;
    els.stage.appendChild(coin);
    setTimeout(() => coin.remove(), VIS(1700));
  }
}

function slotJenyaClose(els, run) {
  els.root.classList.add("is-closing");
  setTimeout(() => {
    if (run.cancelled) return;
    els.root.classList.add("hidden");
    els.root.classList.remove("is-closing");
    slotJenyaRun = null;
    if (run.onDone) run.onDone();
  }, VIS(300));
}

// Прерывание (конец боя/смена экрана): гасим визуал и busy, механика не переприменяется.
function cancelJenyaSlot() {
  const run = slotJenyaRun;
  slotJenyaRun = null;
  if (!run) return;
  run.cancelled = true;
  run.timers.forEach((t) => clearTimeout(t));
  run.timers.length = 0;
  if (slotJenyaEls) {
    slotJenyaEls.root.classList.add("hidden");
    slotJenyaEls.root.classList.remove("is-closing");
    slotJenyaEls.machine.classList.remove("is-lamps", "is-lever", "is-jackpot", "is-shake", "slot-drop");
    slotJenyaEls.reels.forEach((r) => r.classList.remove("is-spinning", "is-stopped"));
    slotJenyaEls.jackpot.classList.add("hidden");
    slotJenyaEls.reaction.classList.remove("is-on");
    slotJenyaEls.floats.innerHTML = "";
  }
  if (run.onCancel) run.onCancel();
}

function playJenyaSlot(data, cb = {}) {
  const els = slotJenyaBuild();
  if (!els) {
    if (cb.onDone) cb.onDone();
    return null;
  }
  cancelJenyaSlot();
  const run = { timers: [], cancelled: false, onDone: cb.onDone || null, onCancel: cb.onCancel || null };
  slotJenyaRun = run;
  const at = (ms, fn) => {
    run.timers.push(setTimeout(() => { if (!run.cancelled) fn(); }, ms));
  };

  const outcomes = (data && data.outcomes) || [];
  const jackpot = !!(data && data.jackpot);

  els.root.classList.remove("hidden", "is-closing");
  els.jackpot.classList.add("hidden");
  els.reaction.classList.remove("is-on");
  els.machine.classList.remove("is-lamps", "is-lever", "is-jackpot", "is-shake", "slot-drop");
  els.plates.forEach((p) => { p.className = "slot-plate"; p.textContent = ""; });
  els.floats.innerHTML = "";
  els.cutin.classList.remove("is-on");

  // Центр boss-зоны, но так, чтобы автомат и плашки не уезжали за верх экрана.
  let machineW = 340;
  try { machineW = Math.min(340, Math.round((window.innerWidth || 390) * 0.88)); } catch (_) {}
  els.stage.style.setProperty("--slot-w", `${machineW}px`);
  let top = 210;
  try {
    const zone = $("boss-zone");
    const r = zone && zone.getBoundingClientRect ? zone.getBoundingClientRect() : null;
    if (r && r.height) top = Math.max(r.top + r.height / 2, machineW / 2 + 36);
  } catch (_) {}
  els.stage.style.top = `${Math.round(top)}px`;

  // Ленты: стартовая позиция сверху ленты, финальный символ — фактический исход.
  els.reels.forEach((reel, i) => {
    const finalSym = (outcomes[i] && outcomes[i].sym) || SLOT_JENYA_SYMBOLS[i];
    reel.classList.remove("is-spinning", "is-stopped", "slot-reel-hit");
    slotJenyaFillReel(reel, i, finalSym);
  });

  sfx("ult");
  triggerAnim(els.machine, "slot-drop");
  at(VIS(340), () => els.cutin.classList.add("is-on"));
  at(VIS(900), () => {
    els.machine.classList.remove("is-lever");
    els.machine.classList.add("is-lever", "is-lamps");
    spawnParticles(els.stage, 6, "px-spark", { color: "#ffd24d", spread: true, dist: 26, dur: 360 });
    sfx("click");
  });

  const SPIN_START = VIS(1000);
  // Остановки: 3900 / 4600 / 5300 мс. Каждая лента проезжает 9–11 символов
  // и тормозит cubic-bezier с сильным ease-out — итог ровно на линии результата.
  els.reels.forEach((reel, i) => {
    at(SPIN_START, () => {
      const strip = reel.querySelector(".slot-strip");
      strip.style.transition = `transform ${SLOT_JENYA_SPIN[i]}ms cubic-bezier(.12, .7, .06, 1)`;
      strip.style.transform = slotJenyaOffset(SLOT_JENYA_FINAL);
      reel.classList.add("is-spinning");
    });
    at(SPIN_START + SLOT_JENYA_SPIN[i], () => slotJenyaStop(els, i, outcomes[i]));
  });

  const resultAt = SPIN_START + SLOT_JENYA_SPIN[SLOT_JENYA_SPIN.length - 1] + VIS(380); // пауза напряжения
  at(resultAt, () => {
    els.machine.classList.remove("is-lamps");
    els.machine.classList.remove("is-lever");
    if (jackpot) {
      els.jackpot.classList.remove("hidden");
      els.reaction.classList.add("is-on");
      els.machine.classList.add("is-jackpot", "is-shake");
      slotJenyaGoldRain(els);
      spawnParticles(els.stage, 8, "px-spark", { color: "#ffd24d", spread: true, dist: 90, dur: 800 });
      sfx("allyUlt");
      haptic("success");
      at(VIS(1500), () => slotJenyaClose(els, run));
    } else {
      const accent = document.createElement("span");
      accent.className = "slot-accent";
      els.machine.appendChild(accent);
      setTimeout(() => accent.remove(), VIS(520));
      spawnParticles(els.stage, 8, "px-spark", { color: "#ffd24d", spread: true, dist: 54, dur: 520 });
      sfx("energy");
      at(VIS(420), () => slotJenyaClose(els, run));
    }
  });

  return { cancel: cancelJenyaSlot };
}

// --- Этап C: постановочные сцены остальных 11 ульт ---
// Механика уже применена в battle.js; сцена показывает ФАКТ и держит busy.
// Пиксель-канон: только существующие арты, солидные заливки, steps()-анимации.
const ULT_SCENE_MS = {
  tanya: VIS(3400), rita: VIS(2700), liza: VIS(2700), artem: VIS(2400), ruslan: VIS(2600),
  liza_ally: VIS(2100), rita_ally: VIS(2100), tanya_ally: VIS(1900),
  artem_ally: VIS(2000), jenya_ally: VIS(2200), ruslan_ally: VIS(2200)
};
const ULT_ART = {
  tanyaChairFly: "/game/assets/skills/tanya_chair_fly.png",
  ritaBat: "/game/assets/skills/rita_bat.jpg",
  lizaTable: "/game/assets/skills/liza_table.jpg",
  lizaShield: "/game/assets/skills/liza_shield.jpg",
  lizaCandle: "/game/assets/skills/liza_candle.jpg",
  lizaPoison: "/game/assets/skills/liza_poison_ult.webp",
  artemZero: "/game/assets/skills/artem_zero.jpg",
  artemUlt: "/game/assets/skills/artem_ally_ult.jpg?v=20261202_18",
  ruslanAudit: "/game/assets/skills/ruslan_audit.jpg",
  ruslanFine: "/game/assets/skills/ruslan_fine.jpg",
  tanyaUlt: "/game/assets/skills/tanya_ally_ult.jpg",
  jenyaUlt: "/game/assets/skills/jenya_ally_ult.jpg",
  ruslanUlt: "/game/assets/skills/ruslan_ally_ult.jpg"
};
let ultSceneEls = null;
let ultSceneRun = null;

function ultcHeroArt(hid) {
  return (CONFIG && CONFIG.heroes && CONFIG.heroes[hid] && CONFIG.heroes[hid].avatar) || "/game/assets/chars/tanya.webp";
}

function ultcImg(src, cls, d) {
  return `<img class="${cls}" src="${escHtml(src)}" alt="" style="--d:${Number(d) || 0}ms" />`;
}

function ultcPlate(text, cls, d) {
  return `<div class="ultc-plate ${cls || ""}" style="--d:${Number(d) || 0}ms">${escHtml(text)}</div>`;
}

function ultSceneBuild() {
  if (ultSceneEls) return ultSceneEls;
  if (!document.body || typeof document.body.appendChild !== "function") return null;
  const root = document.createElement("div");
  root.id = "ult-scene";
  root.className = "ult-scene hidden";
  root.innerHTML = `
    <div class="ultc-dim"></div>
    <div class="ultc-stage">
      <div class="ultc-cutin"><span class="ultc-tag"></span><strong></strong></div>
      <div class="ultc-set"></div>
    </div>
    <div class="ultc-fly"></div>`;
  document.body.appendChild(root);
  ultSceneEls = {
    root,
    stage: root.querySelector(".ultc-stage"),
    tag: root.querySelector(".ultc-tag"),
    title: root.querySelector(".ultc-cutin strong"),
    set: root.querySelector(".ultc-set"),
    fly: root.querySelector(".ultc-fly")
  };
  return ultSceneEls;
}

// Разметка сцены: --d = задержка фазы, --i = индекс для веера/волны.
function ultSceneBody(stage) {
  const d = stage || {};
  switch (d.kind) {
    case "tanya": {
      return `<div class="ultc-tanya">
        ${ultcImg(ultcHeroArt("tanya"), "ultc-hero-art", 0)}
        ${ultcPlate(`-${Number(d.total) || 0} УРОНА`, "ultc-total", 2680)}
      </div>`;
    }
    case "rita": {
      const loot = [];
      if (Number(d.shield) > 0) loot.push(`<div class="ultc-ribbon r-white" style="--d:1150ms">ЩИТ +${Number(d.shield)}</div>`);
      if (Number(d.atk) > 0) loot.push(`<div class="ultc-ribbon r-red" style="--d:1400ms">АТК +${Number(d.atk)}</div>`);
      const comp = Number(d.comp) > 0 ? `
        ${ultcPlate(`+${Number(d.comp)}% УРОНА · ${Number(d.compTurns) || 2} Х.`, "ultc-comp", 1500)}
        <div class="ultc-shrug" style="--d:1300ms">¯\\_(ツ)_/¯</div>` : "";
      const stunMark = d.stun
        ? `<div class="ultc-star" style="--d:820ms"><img src="/game/assets/skills/slot_sym_stun.png" alt="СТАН" /></div>`
        : (Number(d.pure) > 0 ? ultcPlate(`ПОВТОР СТАНА → +${Number(d.pure)}`, "ultc-comp", 800) : "");
      const resultTxt = Number(d.pure) > 0 ? `+${Number(d.pure)} ЧИСТОГО (ПОВТОР)` : (Number(d.shield) || Number(d.atk) ? "ЛЕНТЫ НАМОТАНЫ" : "ПУСТОЙ КАСТ");
      return `<div class="ultc-rita">
        ${ultcImg(ultcHeroArt("rita"), "ultc-hero-art", 0)}
        <div class="ultc-leash" style="--d:520ms"></div>
        ${stunMark}
        ${loot.join("")}${comp}
        ${ultcPlate(resultTxt, "ultc-total", 2100)}
      </div>`;
    }
    case "liza": {
      const poisonVal = Number(d.poison) || 10;
      const weakT = Number(d.weak) || 2;
      const vulnT = Number(d.vuln) || 2;
      return `<div class="ultc-liza is-toxic">
        ${ultcImg(ultcHeroArt("liza"), "ultc-hero-art", 0)}
        <img class="ultc-folder" src="${escHtml(ULT_ART.lizaPoison)}" onerror="this.onerror=null;this.src='${escHtml(ULT_ART.lizaTable)}'" alt="" style="--d:150ms" />
        <div class="ultc-coins">${[0, 1, 2, 3, 4].map((i) => `<span style="--d:${650 + i * 70}ms;--i:${i};background:radial-gradient(circle,#9aff6e,#27b346);box-shadow:0 0 10px #4dff6e"></span>`).join("")}</div>
        <div class="ultc-beam" style="--d:600ms;background:linear-gradient(90deg,transparent,#4dff6e,#b8ff6e,transparent)"></div>
        <div class="ultc-ring" style="--d:1450ms;border-color:#4dff6e"></div>
        ${ultcPlate(`ЯД +${poisonVal} · СЛАБ. ${weakT}Х · УЯЗВ. ${vulnT}Х`, "ultc-total", 1800)}
        <div class="ultc-paper" style="--d:2050ms;background:#102916;color:#9aff6e;border-color:#4dff6e">ТОКСИЧНО!</div>
      </div>`;
    }
    case "artem": {
      return `<div class="ultc-artem">
        ${ultcImg(ultcHeroArt("artem"), "ultc-hero-art", 0)}
        ${ultcImg(ULT_ART.artemZero, "ultc-aura", 400)}
        <div class="ultc-deflect">
          ${["-0", "ЯД", "СЛАБОСТЬ"].map((t, i) => `<span style="--d:${700 + i * 160}ms">${t}</span>`).join("")}
        </div>
        ${ultcImg(ULT_ART.artemUlt, "ultc-gold", 1600)}
        ${ultcPlate(`ХОД ВРАГА ПРОПУЩЕН · +${Number(d.cut) || 50}%`, "ultc-total", 1700)}
      </div>`;
    }
    case "ruslan": {
      return `<div class="ultc-ruslan">
        ${ultcImg(ultcHeroArt("ruslan"), "ultc-hero-art", 0)}
        ${ultcImg(ULT_ART.ruslanAudit, "ultc-folder", 120)}
        ${ultcPlate(`ШТРАФ ${Number(d.pct) || 5}%/ХОД · ${Number(d.turns) || 3} Х. · +${Number(d.heal) || 3} HP`, "ultc-total", 1800)}
      </div>`;
    }
    case "liza_ally": {
      return `<div class="ultc-liza-ally ${d.armed ? "is-armed" : "is-spent"}">
        <div class="ultc-blackout"></div>
        ${ultcImg(ULT_ART.lizaCandle, "ultc-candle", 450)}
        <div class="ultc-prep" style="--d:900ms">ЗАПАС · ПОДГОТОВКА</div>
        ${ultcPlate(d.armed ? `КИРИЛЛ: ${Number(d.pct) || 50}% HP В ЗАПАСЕ` : "КИРИЛЛ УЖЕ ПОЛУЧАЛ", "ultc-total", 1500)}
      </div>`;
    }
    case "rita_ally": {
      return `<div class="ultc-rita-ally">
        ${ultcImg(ULT_ART.ritaBat, "ultc-bat", 150)}
        <div class="ultc-sweep" style="--d:650ms"></div>
        <div class="ultc-pins">${(d.summons || []).map((n, i) => `<span style="--d:${900 + i * 160}ms;--i:${i}">СТАН: ${escHtml(n)}</span>`).join("")}</div>
        ${ultcPlate(`-${Number(d.dealt) || 0} БОССУ · АОЕ ${Number(d.aoe) || 0}`, "ultc-total", 1500)}
      </div>`;
    }
    case "tanya_ally": {
      return `<div class="ultc-tanya-ally">
        ${ultcImg(ultcHeroArt("tanya"), "ultc-hero-art", 0)}
        ${ultcImg(ULT_ART.tanyaUlt, "ultc-fist", 250)}
        <div class="ultc-dash" style="--d:650ms"></div>
        <div class="ultc-crack" style="--d:1000ms">РАСКОЛ</div>
        ${ultcPlate(`-${Number(d.dealt) || 0} · РАСКОЛ ${Number(d.blockBefore) || 0}→${Number(d.blockAfter) || 0}`, "ultc-total", 1300)}
      </div>`;
    }
    case "artem_ally": {
      return `<div class="ultc-artem-ally">
        ${ultcImg(ULT_ART.artemUlt, "ultc-dome-art", 200)}
        <div class="ultc-dome" style="--d:500ms"></div>
        <div class="ultc-through">${["ЯД", "ОЖОГ", "СЛАБОСТЬ"].map((t, i) => `<span style="--d:${800 + i * 160}ms">${t}</span>`).join("")}</div>
        ${ultcPlate(`−${Number(d.cut) || 50}% УРОНА КОМАНДЕ · ДЕБАФФЫ ПРОХОДЯТ`, "ultc-total", 1450)}
      </div>`;
    }
    case "jenya_ally": {
      const names = ["КРИТ", "ЯРОСТЬ", "ЩИТ", "ЭНЕРГОС", "УРОН"];
      const ids = ["crit", "rage", "shield", "energy", "dmg"];
      const idx = Math.max(0, ids.indexOf(d.pick && d.pick.id));
      return `<div class="ultc-jenya-ally">
        ${ultcImg(ULT_ART.jenyaUlt, "ultc-wheel-art", 0)}
        <div class="ultc-wheel" style="--d:300ms;--rot:${-idx * 72 - 720}deg">
          ${names.map((n, i) => `<span style="--a:${i * 72}deg">${n}</span>`).join("")}
        </div>
        <div class="ultc-arrow">▼</div>
        ${ultcPlate(d.pick ? `${d.pick.name} · ${d.pick.desc}` : "ЭМОЦИИ СДУЛИСЬ", "ultc-total", 1500)}
      </div>`;
    }
    case "ruslan_ally": {
      return `<div class="ultc-ruslan-ally">
        ${ultcImg(ULT_ART.ruslanUlt, "ultc-orders", 150)}
        <div class="ultc-blue-stamps">${[0, 1, 2].map((i) => `<span style="--d:${500 + i * 140}ms">СНЯТО</span>`).join("")}</div>
        <div class="ultc-ice" style="--d:1000ms"></div>
        <div class="ultc-dots"><span>ЯД</span><span>ОЖОГ</span></div>
        ${ultcPlate(`БАФФЫ СНЯТЫ · ЗАМОРОЗКА ${Number(d.ban) || 2} Х.`, "ultc-total", 1500)}
      </div>`;
    }
    default: return "";
  }
}

// Таня: стулья летят из портрета героя в портрет босса — 4 удара по очереди.
// Координаты обоих портретов читаются перед КАЖДЫМ ударом (resize-safe),
// цифры и эффекты берутся из уже посчитанной stage.hits[i] — только показ.
function ultcFlyHit(hit, run) {
  const els = ultSceneEls;
  if (!els || !els.fly || run.cancelled) return;
  const hero = $("hero-portrait-box");
  const boss = $("boss-portrait-box");
  if (!hero || !boss || typeof hero.getBoundingClientRect !== "function") return;
  const a = hero.getBoundingClientRect();
  const b = boss.getBoundingClientRect();
  if (!a.width || !b.width) return;
  const fromX = a.left + a.width / 2;
  const fromY = a.top + a.height / 2;
  const hitX = Math.round(b.left + b.width / 2 + (Math.random() * 16 - 8));
  const hitY = Math.round(b.top + b.height / 2 + (Math.random() * 16 - 8));

  const chair = document.createElement("span");
  chair.className = "ultc-fly-chair";
  chair.style.left = `${Math.round(fromX)}px`;
  chair.style.top = `${Math.round(fromY)}px`;
  chair.style.setProperty("--dx", `${hitX - Math.round(fromX)}px`);
  chair.style.setProperty("--dy", `${hitY - Math.round(fromY)}px`);
  chair.innerHTML = `<img src="${ULT_ART.tanyaChairFly}" alt="" />`;
  els.fly.appendChild(chair);
  run.timers.push(setTimeout(() => chair.remove(), VIS(470)));

  run.timers.push(setTimeout(() => {
    if (run.cancelled) return;
    chair.remove();
    const impact = document.createElement("span");
    impact.className = "ultc-fly-impact";
    impact.style.left = `${hitX}px`;
    impact.style.top = `${hitY}px`;
    els.fly.appendChild(impact);
    run.timers.push(setTimeout(() => impact.remove(), VIS(320)));

    const num = document.createElement("span");
    num.className = "ultc-fly-dmg";
    num.style.left = `${hitX}px`;
    num.style.top = `${hitY - 20}px`;
    num.textContent = `-${Math.max(0, Math.round(Number(hit.dmg) || 0))}`;
    els.fly.appendChild(num);
    run.timers.push(setTimeout(() => num.remove(), VIS(760)));

    if (hit.fx) {
      const fx = document.createElement("span");
      fx.className = "ultc-fly-fx";
      fx.style.left = `${hitX}px`;
      fx.style.top = `${hitY + 24}px`;
      fx.textContent = hit.fx;
      els.fly.appendChild(fx);
      run.timers.push(setTimeout(() => fx.remove(), VIS(760)));
    }
    shakeBoss();
    sfx("hit");
  }, VIS(380)));
}

function ultcChairVolley(hits, run) {
  hits.slice(0, 6).forEach((h, i) => {
    run.timers.push(setTimeout(() => {
      if (!run.cancelled) ultcFlyHit(h, run);
    }, VIS(520) + i * VIS(620)));
  });
}

// Руслан: бланки летят от его портрета к цели, печать и квитанция фиксируются на цели.
// Координаты читаются в момент каждого события — без привязки к viewport.
function ultcRuslanAudit(run) {
  const els = ultSceneEls;
  if (!els || !els.fly || run.cancelled) return;
  const targets = () => {
    const hero = $("hero-portrait-box");
    const boss = $("boss-portrait-box");
    if (!hero || !boss || typeof hero.getBoundingClientRect !== "function") return null;
    const a = hero.getBoundingClientRect();
    const b = boss.getBoundingClientRect();
    if (!a.width || !b.width) return null;
    return { fx: a.left + a.width / 2, fy: a.top + a.height / 2, tx: b.left + b.width / 2, ty: b.top + b.height / 2 };
  };
  for (let i = 0; i < 4; i++) {
    run.timers.push(setTimeout(() => {
      if (run.cancelled) return;
      const g = targets();
      if (!g) return;
      const sheet = document.createElement("span");
      sheet.className = "ultc-fly-paper";
      sheet.style.left = `${Math.round(g.fx)}px`;
      sheet.style.top = `${Math.round(g.fy)}px`;
      sheet.style.setProperty("--dx", `${Math.round(g.tx - g.fx + (i - 1.5) * 10)}px`);
      sheet.style.setProperty("--dy", `${Math.round(g.ty - g.fy + (i - 1.5) * 8)}px`);
      sheet.style.setProperty("--rot", `${-14 + i * 9}deg`);
      els.fly.appendChild(sheet);
      run.timers.push(setTimeout(() => sheet.remove(), VIS(470)));
    }, VIS(420) + i * VIS(520)));
  }
  run.timers.push(setTimeout(() => {
    if (run.cancelled) return;
    const g = targets();
    if (!g) return;
    const stamp = document.createElement("span");
    stamp.className = "ultc-fly-stamp";
    stamp.textContent = "Х";
    stamp.style.left = `${Math.round(g.tx + 72)}px`;
    stamp.style.top = `${Math.round(g.ty - 18)}px`;
    els.fly.appendChild(stamp);
  }, VIS(1500)));
  run.timers.push(setTimeout(() => {
    if (run.cancelled) return;
    const g = targets();
    if (!g) return;
    const chit = document.createElement("span");
    chit.className = "ultc-fly-chit";
    chit.innerHTML = `<img src="${ULT_ART.ruslanFine}" alt="" />`;
    chit.style.left = `${Math.round(g.tx + 44)}px`;
    chit.style.top = `${Math.round(g.ty + 16)}px`;
    els.fly.appendChild(chit);
  }, VIS(1700)));
}

function ultSceneClose(run) {
  const els = ultSceneEls;
  if (!els) return;
  els.root.classList.add("is-closing");
  run.timers.push(setTimeout(() => {
    if (run.cancelled) return;
    els.root.classList.add("hidden");
    els.root.classList.remove("is-closing");
    ultSceneRun = null;
    if (run.onDone) run.onDone();
  }, VIS(280)));
}

function cancelUltScene() {
  const run = ultSceneRun;
  ultSceneRun = null;
  if (!run) return;
  run.cancelled = true;
  run.timers.forEach((t) => clearTimeout(t));
  run.timers.length = 0;
  if (ultSceneEls) {
    ultSceneEls.root.classList.add("hidden");
    ultSceneEls.root.classList.remove("is-closing");
    ultSceneEls.set.innerHTML = "";
    if (ultSceneEls.fly) ultSceneEls.fly.innerHTML = "";
  }
  if (run.onCancel) run.onCancel();
}

function playUltScene(stage, cb = {}) {
  if (!canPlayFullScreenFx()) {
    if (cb.onDone) cb.onDone();
    return null;
  }
  const kind = stage && stage.kind;
  const dur = ULT_SCENE_MS[kind];
  if (!kind || !dur) {
    if (cb.onDone) cb.onDone();
    return null;
  }
  const els = ultSceneBuild();
  if (!els || !els.set || !els.stage) {
    if (cb.onDone) cb.onDone();
    return null;
  }
  cancelUltScene();
  const run = { timers: [], cancelled: false, onDone: cb.onDone || null, onCancel: cb.onCancel || null };
  ultSceneRun = run;
  els.root.dataset.kind = kind;
  els.root.classList.remove("hidden", "is-closing");
  if (els.fly) els.fly.innerHTML = "";
  els.tag.textContent = "УЛЬТА";
  els.title.textContent = cb.ultName || "УЛЬТА!";
  els.set.innerHTML = ultSceneBody(stage);
  if (kind === "tanya" && Array.isArray(stage.hits) && stage.hits.length) {
    ultcChairVolley(stage.hits, run);
  }
  if (kind === "ruslan") ultcRuslanAudit(run);
  sfx("ult");
  run.timers.push(setTimeout(() => ultSceneClose(run), dur));
  return { cancel: cancelUltScene };
}

document.addEventListener("visibilitychange", () => {
  // Keep the background tab cheap: animation/timer work is resynced by the
  // existing visibility path when the user returns.
  if (document.hidden) {
    stopStvfxLoop();
    try { hideFlashOverlays(); } catch (_) {}
  } else if (screens && screens.battle && screens.battle.classList.contains("active")) {
    startStvfxLoop();
  }
  if (document.visibilityState === "hidden") cancelUltScene();
});


function logMsg(txt) {
  $("battle-log").textContent = txt;
}

function setLoadingProgress(pct, text) {
  const fill = $("loading-bar-fill");
  const status = $("loading-status");
  const pctEl = $("loading-pct");
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  if (fill && fill.style) fill.style.width = `${clamped}%`;
  if (status && text) status.textContent = text;
  if (pctEl) pctEl.textContent = `${clamped}%`;
}

function collectPreloadUrls() {
  const urls = new Set([
    "/game/assets/bg_panelka.jpg",
    "/game/assets/card_back.jpg",
    "/game/assets/skills/tanya_chair_fly.png"
  ]);
  const activeHeroId = (typeof getActiveHeroId === "function" && getActiveHeroId("story")) || (META && META.profile && META.profile.active_hero) || "tanya";
  const activeHero = (CONFIG && CONFIG.heroes && CONFIG.heroes[activeHeroId]) || (CONFIG && CONFIG.hero);
  if (activeHero && activeHero.avatar) urls.add(activeHero.avatar);
  const activeAllies = (typeof getActiveAllies === "function" && getActiveAllies(activeHeroId)) || ["liza", "rita"];
  activeAllies.forEach((aid) => {
    const al = CONFIG && CONFIG.allies && CONFIG.allies[aid];
    if (al && al.avatar) urls.add(al.avatar);
  });
  if (activeHeroId === "jenya" || activeAllies.includes("jenya")) {
    urls.add("/game/assets/cards/ult_jenya_slot_machine.webp");
    SLOT_JENYA_SYMBOLS.forEach((s) => urls.add(slotJenyaSymSrc(s)));
  }
  const icons = [
    "bonuses", "crown", "energy", "home", "hp", "lock", "music", "next", "poison",
    "poop", "rage", "settings", "shield", "sound", "sound_off", "sword", "trophy"
  ];
  icons.forEach((ic) => urls.add(`/game/assets/icons/icon_${ic}.png`));

  const deckIds = (typeof getCurrentDeck === "function" && getCurrentDeck())
    || (META && META.profile && Array.isArray(META.profile.deck) && META.profile.deck)
    || (CONFIG && Array.isArray(CONFIG.default_deck) ? CONFIG.default_deck : []);
  const seenCards = new Set();
  deckIds.forEach((cid) => {
    if (!cid || seenCards.has(cid)) return;
    seenCards.add(cid);
    const c = (typeof findCardDef === "function" && findCardDef(cid)) || (CONFIG && CONFIG.cards && CONFIG.cards[cid]);
    if (c && c.art) urls.add(c.art);
  });

  // Только текущий этап: остальные боссы/крепы грузятся по требованию в бою.
  const savedRun = (typeof loadSavedRun === "function" && loadSavedRun()) || null;
  const stageIdx = savedRun ? Math.max(0, Number(savedRun.stageIndex) || 0) : 0;
  const boss = CONFIG && Array.isArray(CONFIG.bosses) ? CONFIG.bosses[stageIdx] : null;
  if (boss) {
    if (boss.art) urls.add(boss.art);
    if (boss.phase2 && boss.phase2.art) urls.add(boss.phase2.art);
    (boss.creeps || []).forEach((cr) => { if (cr && cr.art) urls.add(cr.art); });
  }
  return Array.from(urls);
}

function preloadAllAssets() {
  if (typeof Image === "undefined") return Promise.resolve();
  const urls = collectPreloadUrls();
  if (!urls.length) return Promise.resolve();
  let done = 0;
  const total = urls.length;
  return new Promise((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      resolve();
    };
    const safety = setTimeout(finish, 6500);
    urls.forEach((url) => {
      const img = new Image();
      const step = () => {
        done += 1;
        const pct = 35 + (done / total) * 55;
        setLoadingProgress(pct, `Загрузка артов (${done}/${total})...`);
        if (done >= total) {
          clearTimeout(safety);
          finish();
        }
      };
      img.onload = step;
      img.onerror = step;
      img.src = url;
    });
  });
}

function waitFontsAndVideo() {
  const tasks = [];
  if (typeof document !== "undefined" && document.fonts && document.fonts.ready) {
    tasks.push(Promise.race([
      document.fonts.ready.catch(() => {}),
      new Promise((r) => setTimeout(r, 2500))
    ]));
  }
  // Видео интро грузится по требованию из гейта: бут его canplay не ждёт.
  return Promise.all(tasks);
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  if (typeof AbortController === "undefined") {
    return fetch(url, options);
  }
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(tid);
  }
}

let _authRefreshPromise = null;
function refreshTelegramToken() {
  if (_authRefreshPromise) return _authRefreshPromise;
  _authRefreshPromise = (async () => {
    const tg = window.Telegram && window.Telegram.WebApp;
    if (!tg || !tg.initData || typeof fetch !== "function") return false;
    try {
      const resp = await fetchWithTimeout("/api/game/auth/telegram", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ initData: tg.initData }),
      }, 8000);
      const data = await resp.json();
      if (data && data.ok && data.token) {
        TOKEN = data.token;
        try { if (window.sessionStorage) window.sessionStorage.setItem(TOKEN_STORAGE_KEY, TOKEN); } catch (_) {}
        return true;
      }
    } catch (_) {}
    return false;
  })();
  return _authRefreshPromise.finally(() => { _authRefreshPromise = null; });
}

// 401/403 на истёкшем токене: один refresh через initData и один повтор.
// Повторяем только GET и идемпотентные POST (score/save/deck).
const API_RETRY_POSTS = /\/api\/game\/(score|save|deck|meta|shop|payments|privacy)(\/|\?|$)/;
// Retried with backoff on transient failures. Only idempotent writes: the
// server deduplicates by run/battle id, action id and purchase id.
const API_RETRYABLE_WRITES = /\/api\/game\/(score|save|deck)(\/|\?|$)/;
const API_RETRY_STATUSES = [429, 502, 503, 504];
async function apiFetch(url, options = {}, timeoutMs = 8000) {
  let resp = await fetchWithTimeout(url, options, timeoutMs);
  const method = String(options.method || "GET").toUpperCase();
  if (method === "POST" && API_RETRYABLE_WRITES.test(url)) {
    for (let attempt = 1; attempt <= 3 && API_RETRY_STATUSES.includes(resp.status); attempt += 1) {
      const retryAfter = Number(resp.headers && resp.headers.get && resp.headers.get("retry-after"));
      const delay = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(8000, retryAfter * 1000)
        : 400 * Math.pow(2, attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delay));
      resp = await fetchWithTimeout(url, options, timeoutMs);
    }
  }
  if (resp.status !== 401 && resp.status !== 403) return resp;
  const canRetry = method === "GET" || (method === "POST" && API_RETRY_POSTS.test(url));
  if (!TOKEN || !canRetry) return resp;
  const refreshed = await refreshTelegramToken();
  if (!refreshed) {
    if (typeof showToast === "function") showToast("Сессия истекла — войди через Telegram. Прогресс забега сохранён локально.");
    return resp;
  }
  const headers = { ...(options.headers || {}), ...authHeaders() };
  let body = options.body;
  if (typeof body === "string" && body) {
    try {
      const parsed = JSON.parse(body);
      if (parsed && typeof parsed === "object" && "token" in parsed) {
        parsed.token = TOKEN;
        body = JSON.stringify(parsed);
      }
    } catch (_) {}
  }
  return fetchWithTimeout(url, { ...options, headers, body }, timeoutMs);
}

// Config is the one payload the game cannot boot without: any failure is fatal and retryable.
async function fetchGameConfig() {
  const resp = await fetchWithTimeout("/api/game/config", { headers: authHeaders(), cache: TOKEN ? "no-store" : "default" }, 8000);
  if (!resp.ok) {
    const err = new Error(`Config HTTP ${resp.status}`);
    err.code = `E-CONFIG-${resp.status}`;
    throw err;
  }
  let data;
  try {
    data = await resp.json();
  } catch (_) {
    const err = new Error("Config is not valid JSON");
    err.code = "E-CONFIG-JSON";
    throw err;
  }
  if (!data || data.ok !== true || !data.game) {
    const err = new Error("Config payload is empty");
    err.code = "E-CONFIG-EMPTY";
    throw err;
  }
  return data;
}

function failBoot(code, text) {
  if (typeof window.showFatalError === "function") window.showFatalError(code, text);
  else console.error("Boot failed:", code, text);
}

async function init() {
  applyUiSettings();
  syncSoundButtonIcon();
  setLoadingProgress(10, "Подключение к серверу...");
  if (window.Telegram && window.Telegram.WebApp) {
    const tg = window.Telegram.WebApp;
    try { if (typeof tg.ready === "function") tg.ready(); } catch (_) {}
    try { if (typeof tg.expand === "function") tg.expand(); } catch (_) {}
    try { if (typeof tg.setHeaderColor === "function") tg.setHeaderColor("#0e1110"); } catch (_) {}
    try { if (typeof tg.setBackgroundColor === "function") tg.setBackgroundColor("#0e1110"); } catch (_) {}
    try { if (typeof tg.isVersionAtLeast === "function" && tg.isVersionAtLeast("8.0") && typeof tg.setBottomBarColor === "function") tg.setBottomBarColor("#0e1110"); } catch (_) {}
    const applyGeometry = () => {
      try {
        const h = (typeof tg.isVersionAtLeast === "function" && tg.isVersionAtLeast("6.1") && tg.viewportStableHeight)
          ? tg.viewportStableHeight : null;
        document.documentElement.style.setProperty("--app-height", h ? `${h}px` : "100dvh");
      } catch (_) { document.documentElement.style.setProperty("--app-height", "100dvh"); }
      try {
        const top = (tg.safeAreaInset && tg.safeAreaInset.top) || 0;
        const cTop = (tg.contentSafeAreaInset && tg.contentSafeAreaInset.top) || 0;
        const bottom = (tg.safeAreaInset && tg.safeAreaInset.bottom) || 0;
        const cBottom = (tg.contentSafeAreaInset && tg.contentSafeAreaInset.bottom) || 0;
        document.documentElement.style.setProperty("--tg-safe-area-inset-top", `${top}px`);
        document.documentElement.style.setProperty("--tg-content-safe-area-inset-top", `${cTop}px`);
        document.documentElement.style.setProperty("--tg-safe-area-inset-bottom", `${bottom}px`);
        document.documentElement.style.setProperty("--tg-content-safe-area-inset-bottom", `${cBottom}px`);
      } catch (_) {}
    };
    applyGeometry();
    try {
      if (typeof tg.isVersionAtLeast === "function" && tg.isVersionAtLeast("8.0") && typeof tg.onEvent === "function") {
        tg.onEvent("safeAreaChanged", applyGeometry);
        tg.onEvent("contentSafeAreaChanged", applyGeometry);
      }
    } catch (_) {}
    try {
      if (typeof tg.onEvent === "function") tg.onEvent("viewportChanged", applyGeometry);
    } catch (_) {}
    if (tg.BackButton && typeof tg.BackButton.onClick === "function") {
      try {
        tg.BackButton.onClick(() => {
          const openModals = Array.from(document.querySelectorAll(".modal:not(.hidden), .modal.open"));
          if (openModals.length) {
            const top = openModals[openModals.length - 1];
            const closeBtn = top.querySelector('[data-modal-close], [id^="btn-close-"], #btn-patch-close');
            if (closeBtn) { closeBtn.click(); return; }
          }
          // Как «Свернуть» в бою: не терять забег при выходе из Mini App.
          const inBattle = screens.battle && screens.battle.classList.contains("active");
          if (inBattle) {
            if (typeof saveRunProgress === "function") saveRunProgress();
            if (typeof updateContinueButton === "function") updateContinueButton();
            if (typeof renderMenuProfile === "function") renderMenuProfile();
          }
          showScreen("menu");
        });
      } catch (_) {}
    }
    try { if (tg.BackButton && typeof tg.BackButton.hide === "function") tg.BackButton.hide(); } catch (_) {}
    // Refresh on every Mini App open: the server token is short-lived (24h).
    if (tg.initData) {
      let authData = null;
      for (let attempt = 0; attempt < 2 && !authData; attempt++) {
        try {
          const authResp = await fetchWithTimeout("/api/game/auth/telegram", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ initData: tg.initData }),
          }, 6000);
          if (authResp.ok) {
            const data = await authResp.json();
            if (data && data.ok && data.token) authData = data;
          }
        } catch (_) {}
      }
      if (authData) {
        TOKEN = authData.token;
        try { if (window.sessionStorage) window.sessionStorage.setItem(TOKEN_STORAGE_KEY, TOKEN); } catch (_) {}
      } else {
        const tgUid = Number(tg.initDataUnsafe && tg.initDataUnsafe.user && tg.initDataUnsafe.user.id) || 0;
        const tokUid = getTokenUid(TOKEN);
        if (tgUid && tokUid && tgUid !== tokUid) {
          TOKEN = "";
          try { if (window.sessionStorage) window.sessionStorage.removeItem(TOKEN_STORAGE_KEY); } catch (_) {}
        }
        if (typeof showToast === "function") {
          showToast("Не удалось войти через Telegram — прогресс не сохранится в профиле.");
        }
      }
    }
  }

  let data;
  try {
    data = await fetchGameConfig();
  } catch (e) {
    console.error("Config load error:", e);
    failBoot((e && e.code) || "E-CONFIG", "Сервер не отдал данные игры. Проверь связь и нажми «Повторить».");
    return;
  }
  CONFIG = data.game;
  // The campaign picker does not need a second render on every preload.
  ensureStoryLoaded();
  META = data.meta || null;
  PLAYER = data.player;
  SERVER_SAVED_RUN = data.saved_run || null;
  if (data.custom_deck) {
    window.SERVER_CUSTOM_DECK = data.custom_deck;
    try {
      localStorage.setItem(getDeckSaveKey(), JSON.stringify(data.custom_deck));
    } catch (_) {}
  }
  if (PLAYER && PLAYER.authorized && PLAYER.user_id) {
    try {
      const guestRun = localStorage.getItem("tanya_saved_run_guest");
      if (guestRun && !SERVER_SAVED_RUN && !localStorage.getItem(getRunSaveKey())) {
        localStorage.setItem(getRunSaveKey(), guestRun);
        localStorage.removeItem("tanya_saved_run_guest");
      }
      const guestDeck = localStorage.getItem("tanya_custom_deck_guest");
      if (guestDeck && !data.custom_deck && !localStorage.getItem(getDeckSaveKey())) {
        localStorage.setItem(getDeckSaveKey(), guestDeck);
        localStorage.removeItem("tanya_custom_deck_guest");
        const parsedDeck = normalizeCustomDeck(JSON.parse(guestDeck));
        window.SERVER_CUSTOM_DECK = parsedDeck;
        apiFetch("/api/game/deck", {
          method: "POST",
          headers: authHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ token: TOKEN, deck: parsedDeck }),
        }).catch(() => {});
      }
    } catch (_) {}
  }
  LEADERBOARD = data.leaderboard || [];
  ENDLESS_LEADERBOARD = data.endless_leaderboard || [];
  TOTAL_PLAYERS = data.total_players || 0;
  PLAYER_RANK = data.player_rank || null;
  if (data.raid) RAID_STATE = data.raid;
  RAID_PARTICIPANT = data.raid_participant || null;
  RAID_LEADERBOARD = data.raid_leaderboard || [];

  setLoadingProgress(30, "Загрузка шрифтов и звука...");
  await waitFontsAndVideo();
  // Non-critical art must not block the menu. The browser will fetch card/boss
  // art on demand; the rest warms in the background.
  preloadAllAssets().catch(() => {});
  setLoadingProgress(98, "Подготовка колоды...");

  renderRaidMenuBanner();
  renderMenuProfile();
  renderStoryChronicle();
  renderDossier();
  renderLeaderboard();
  updateContinueButton();
  if (TOKEN && typeof refreshServerActiveBattle === "function") refreshServerActiveBattle();
  updateDeckButtonLabel();
  showScreen("menu");
  setLoadingProgress(100, "Готово!");

  const loader = $("loading-screen");
  if (loader) loader.classList.add("hidden");
  // After this point runtime errors must not raise the blocking boot overlay.
  window.__appReady = true;
  trackEvent("app_open", { auth: Boolean(PLAYER && PLAYER.authorized), guest: !TOKEN });

  if (!TOKEN || !(PLAYER && PLAYER.authorized)) {
    // Прямая ссылка без токена: молча играем гостем, без блокирующего модала входа.
    GUEST_MODE = true;
    try { if (window.sessionStorage) window.sessionStorage.setItem("tanya_guest_mode", "1"); } catch (_) {}
  }

  openPatchNotesIfNew();

  if (uiPrefs.introEnabled) {
    openIntroVideo(false);
  }
}

let knownReadyAchs = null;

function showAchievementToast(ach) {
  if (!ach) return;
  const layer = $("toast-layer");
  if (!layer || typeof layer.appendChild !== "function") return;
  const card = document.createElement("div");
  card.className = "steam-ach-toast";
  card.innerHTML = `
    <img class="px-ico-lg steam-ach-ico" src="${escHtml(ach.icon || "/game/assets/icons/icon_trophy.png")}" alt="" />
    <div class="steam-ach-body">
      <div class="steam-ach-kicker">ДОСТИЖЕНИЕ ОТКРЫТО!</div>
      <strong>${escHtml(ach.name || "")}</strong>
    </div>
  `;
  layer.appendChild(card);
  sfx("achvFanfare");
  setTimeout(() => card.remove(), VIS(2600));
}

function checkAchievementToasts(achs) {
  if (!Array.isArray(achs)) return;
  const curReady = new Set(achs.filter((a) => a.ready || a.claimed).map((a) => a.id));
  if (knownReadyAchs === null) {
    knownReadyAchs = curReady;
    return;
  }
  achs.forEach((a) => {
    if ((a.ready || a.claimed) && !knownReadyAchs.has(a.id)) {
      knownReadyAchs.add(a.id);
      showAchievementToast(a);
    }
  });
}

function syncBottomNav(name) {
  const nav = $("bottom-nav");
  if (!nav) return;
  const hideOn = name === "battle" || name === "reward" || name === "end";
  nav.classList.toggle("hidden", hideOn);
  const app = $("app");
  if (app) app.classList.toggle("has-bottom-nav", !hideOn);
  const map = {
    menu: "menu",
    story: "menu",
    tutorial: "menu",
    dossier: "menu",
    deckbuilder: "deckbuilder",
    shop: "shop",
    events: "events",
    leaderboard: "events",
    profile: "profile",
    achievements: "profile",
  };
  const activeKey = map[name] || "menu";
  nav.querySelectorAll("[data-nav]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.nav === activeKey);
  });
}

function syncBottomNavBadges() {
  const shopNotifs = typeof getShopNotifCounts === "function" ? getShopNotifCounts() : { total: 0 };
  const t = (META && META.talents) || {};
  const readyAchs = (META && Array.isArray(META.achievements)) ? META.achievements.filter((a) => a.ready).length : 0;
  const profCount = (Number(t.skill_points_avail) || 0) + (Number(t.ascendancy_points_avail) || 0) + readyAchs;
  const setB = (id, count) => {
    const el = $(id);
    if (!el) return;
    if (count > 0) {
      el.textContent = count > 9 ? "9+" : String(count);
      el.classList.remove("hidden");
    } else {
      el.textContent = "";
      el.classList.add("hidden");
    }
  };
  setB("nav-badge-shop", shopNotifs.total || 0);
  setB("nav-badge-profile", profCount);
}

function renderMenuProfile() {
  const nameTxt = PLAYER.username ? `${PLAYER.display_name} (@${PLAYER.username})` : PLAYER.display_name;
  const vipActive = Boolean(META && META.monetization && META.monetization.vip && META.monetization.vip.active);
  const nameEl = $("player-name-label");
  if (nameEl) {
    nameEl.innerHTML = `${escHtml(nameTxt)}${vipActive ? ` <span class="vip-pill">VIP</span>` : ""}`;
  }
  const best = PLAYER.stats ? (PLAYER.stats.leaderboard_score ?? PLAYER.stats.best_score) : 0;
  const wins = PLAYER.stats ? PLAYER.stats.wins_count : 0;
  $("player-best-label").textContent = `Рекорд: ${best} · Побед: ${wins}`;

  const mbar = $("menu-meta-bar");
  if (mbar && META && META.profile) {
    checkAchievementToasts(META.achievements);
    const p = META.profile;
    const t = META.talents || {};
    mbar.classList.remove("hidden");
    const lvEl = $("menu-lv-badge");
    const xpFill = $("menu-xp-fill");
    const xpTxt = $("menu-xp-txt");
    const tugEl = $("menu-tugriki-badge");
    const spEl = $("menu-sp-badge");
    if (lvEl) lvEl.textContent = `Ур. ${p.level}`;
    const pct = p.xp_next > 0 ? Math.min(100, Math.round((p.xp / p.xp_next) * 100)) : 100;
    if (xpFill) xpFill.style.width = `${pct}%`;
    if (xpTxt) xpTxt.textContent = p.xp_next > 0 ? `${p.xp}/${p.xp_next} XP` : "MAX LV";
    if (tugEl) {
      const totalTug = Math.max(0, Number(p.tugriki) || 0);
      const paidTug = Math.min(totalTug, Math.max(0, Number(p.tugriki_paid) || 0));
      const earnedTug = Math.max(0, totalTug - paidTug);
      tugEl.innerHTML = paidTug > 0
        ? `<span class="cur-tug">🪙 ${earnedTug}</span> <span class="cur-zt">💠 ${paidTug} ЗТ</span>`
        : `<span class="cur-tug">🪙 ${earnedTug}</span>`;
      tugEl.title = `🪙 Тугрики: ${earnedTug} | 💠 Звёздные тугрики (ЗТ): ${paidTug}`;
    }
    const availSp = Number(t.skill_points_avail) || 0;
    const availAp = Number(t.ascendancy_points_avail) || 0;
    if (spEl) spEl.textContent = `${availSp} SP`;
    const profLbl = $("btn-profile-label");
    if (profLbl) {
      const pts = availSp + availAp;
      profLbl.textContent = pts > 0 ? `ПРОФИЛЬ (+${pts})` : "ПРОФИЛЬ И ДЕРЕВО";
    }
    $("btn-profile")?.classList.toggle("has-notif", availSp + availAp > 0);
    const shopNotifs = typeof getShopNotifCounts === "function" ? getShopNotifCounts() : { quests: 0, freeCases: 0, total: 0 };
    const shopLbl = $("btn-shop-label");
    if (shopLbl) {
      shopLbl.textContent = shopNotifs.freeCases > 0
        ? `МАГАЗИН (FREE!)`
        : shopNotifs.total > 0 ? `МАГАЗИН (${shopNotifs.total}!)` : "МАГАЗИН И STARS";
    }
    $("btn-shop")?.classList.toggle("has-notif", shopNotifs.total > 0);
    const readyAchs = (META.achievements || []).filter((a) => a.ready).length;
    const achLbl = $("btn-ach-label");
    if (achLbl) achLbl.textContent = readyAchs > 0 ? `ДОСТИЖЕНИЯ (${readyAchs}!)` : "ДОСТИЖЕНИЯ";
    $("btn-achievements")?.classList.toggle("has-notif", readyAchs > 0);
  }
  syncBottomNavBadges();

  const dossierLbl = $("btn-dossier-label");
  if (dossierLbl && typeof getCaseProgress === "function") {
    const { closed, total } = getCaseProgress();
    const archiveTotal = total || ((CONFIG && CONFIG.bosses) ? CONFIG.bosses.length : 12);
    dossierLbl.textContent = archiveTotal > 0 && closed >= archiveTotal
      ? `АРХИВ ${closed}/${archiveTotal}`
      : closed > 0 ? `ДЕЛА ${closed}/${archiveTotal}` : "ДОСЬЕ (1–10)";
  }

  const banner = $("admin-event-banner");
  const st = (CONFIG && CONFIG.admin_settings) || {};
  const mult = (CONFIG && CONFIG.multipliers) || {};
  const hasMaintBypass = !!(PLAYER.is_admin || PLAYER.is_tester);
  const maint = !!st.maintenance && !hasMaintBypass;
  const notes = [];
  if (st.maintenance) {
    notes.push(hasMaintBypass ? (PLAYER.is_admin ? "РЕЖИМ ТЕХРАБОТ (тест для админа)" : "РЕЖИМ ТЕХРАБОТ (тест-доступ)") : (st.maintenance_msg || "Техработы — скоро вернёмся!"));
  }
  if (st.freeze_leaderboard) notes.push("Рейтинг заморожен (очки временно не пишутся)");
  if (mult.score && mult.score !== 1) notes.push(`Очки x${mult.score}`);
  if (st.announcement) notes.push(st.announcement);

  if (banner) {
    if (notes.length) {
      banner.className = maint ? "event-banner is-maint" : "event-banner";
      banner.innerHTML = `${ico(maint ? "lock" : "trophy", "px-ico-sm")}<span>${escHtml(notes.join(" · "))}</span>`;
    } else {
      banner.className = "event-banner hidden";
      banner.innerHTML = "";
    }
  }
  const startBtn = $("btn-start-run");
  const tutBtn = $("btn-tutorial");
  if (startBtn) startBtn.disabled = maint;
  if (tutBtn) tutBtn.disabled = maint;
  applyMenuDisclosure();
}

function isMenuNewbie() {
  const st = (META && META.profile && META.profile.stats) || {};
  const campCleared = Boolean(
    META && META.campaign && Array.isArray(META.campaign.acts)
    && META.campaign.acts.some((a) => a && (Number(a.act) === 1 || a.act_id === "act_1") && a.cleared),
  );
  const clearedAct1 = Boolean(META && META.profile && META.profile.story_cleared_tanya)
    || Boolean(st.act1_cleared)
    || Number(st.story_wins || 0) > 0
    || Boolean(st.story_stage_clears && Number(st.story_stage_clears["8"]) > 0)
    || campCleared;
  const wins = (PLAYER && PLAYER.stats && PLAYER.stats.wins_count) || 0;
  const maxStage = (PLAYER && PLAYER.stats && Number(PLAYER.stats.max_stage)) || 0;
  return !clearedAct1 && wins === 0 && maxStage < 8;
}

function applyMenuDisclosure() {
  const screen = $("screen-menu");
  const newbie = isMenuNewbie();
  if (screen) screen.classList.toggle("menu-newbie", newbie);

  const startBtn = $("btn-start-run");
  let label = null;
  if (startBtn) {
    if (typeof startBtn.querySelector === "function") label = startBtn.querySelector("span:last-child");
    else if (startBtn.children && startBtn.children.length) {
      for (let i = startBtn.children.length - 1; i >= 0; i--) {
        if (String(startBtn.children[i].tagName || "").toUpperCase() === "SPAN") { label = startBtn.children[i]; break; }
      }
    }
  }
  if (label) label.textContent = newbie ? "ИГРАТЬ В СЮЖЕТ" : "АКТЫ И СЮЖЕТ";

  const raidBtn = $("btn-raid-event");
  const raidBar = $("menu-raid-bar");
  const endlessBtn = $("btn-endless");
  const lockedHint = $("menu-locked-hint");
  const eventsHubBtn = $("btn-events-hub");

  if (newbie) {
    if (raidBtn) raidBtn.classList.add("hidden");
    if (raidBar) raidBar.classList.add("hidden");
    // Keep the two mode buttons visible but disabled: hiding them left a ragged,
    // asymmetrical menu and made the disclosure hint look like a missing button.
    if (endlessBtn) { endlessBtn.classList.remove("hidden"); endlessBtn.disabled = true; }
    if (eventsHubBtn) { eventsHubBtn.classList.remove("hidden"); eventsHubBtn.disabled = true; }
    if (lockedHint) lockedHint.classList.remove("hidden");
  } else {
    if (raidBtn) raidBtn.classList.remove("hidden");
    if (raidBar) raidBar.classList.remove("hidden");
    if (endlessBtn) { endlessBtn.classList.remove("hidden"); endlessBtn.disabled = false; }
    if (eventsHubBtn) { eventsHubBtn.classList.remove("hidden"); eventsHubBtn.disabled = false; }
    if (lockedHint) lockedHint.classList.add("hidden");
  }
}

function getPatchSeenKey() {
  const uid = (PLAYER && PLAYER.user_id) ? PLAYER.user_id : "guest";
  return `tanya_patch_seen_${uid}`;
}

function openPatchNotesIfNew() {
  const st = (CONFIG && CONFIG.admin_settings) || {};
  const pid = String(st.patch_note_id || "").trim();
  const ptxt = String(st.patch_note_text || "").trim();
  if (!pid || !ptxt) return;
  try {
    if (localStorage.getItem(getPatchSeenKey()) === pid) return;
  } catch (_) {}
  const modal = $("modal-patch-notes");
  const body = $("patch-notes-body");
  const dmBtn = $("btn-patch-enable-dm");
  if (!modal || !body) return;
  body.textContent = ptxt;
  if (dmBtn) {
    if (PLAYER && PLAYER.dm_blocked && PLAYER.bot_username) {
      dmBtn.classList.remove("hidden");
      dmBtn.onclick = () => {
        sfx("click");
        const url = `https://t.me/${PLAYER.bot_username}?start=news`;
        if (window.Telegram && window.Telegram.WebApp && typeof window.Telegram.WebApp.openTelegramLink === "function") {
          window.Telegram.WebApp.openTelegramLink(url);
        } else if (typeof window.open === "function") {
          window.open(url, "_blank");
        }
      };
    } else {
      dmBtn.classList.add("hidden");
    }
  }
  const closeFn = () => {
    sfx("click");
    try { localStorage.setItem(getPatchSeenKey(), pid); } catch (_) {}
    modal.classList.add("hidden");
  };
  if ($("btn-patch-close")) $("btn-patch-close").onclick = closeFn;
  modal.classList.remove("hidden");
}

// ============================================================================
// ПАТЧ 2.1 · ВИЗУАЛ СОСТОЯНИЙ (issue c-state-vfx)
// Самодостаточный слой: поллит state.boss / state.hero (все поля опциональны),
// рисует оверлеи/иконки на портретах и принимает guard-вызовы боевого движка
// через window.GameStateVFX. Боевая логика не трогается вообще.
// ============================================================================

const STVFX_UNIT = 2; // экранных пикселей на «пиксель» арта

// --- 8×8 пиксель-иконки состояний (box-shadow, без растровых ассетов) ---
const STVFX_ICONS = {
  poison: {
    pal: { D: "#1c3a10", G: "#a4ff54", W: "#e9ffc4" },
    rows: ["...DD...", "..DGD...", "..DGGD..", ".DGGGGD.", ".DGWGGD.", ".DGGGGD.", ".DGGGGD.", "..DDDD.."]
  },
  burn: {
    pal: { R: "#b52a14", O: "#ff7a2b", Y: "#ffd24d" },
    rows: ["....R...", "...RR...", "..ROR...", ".ROOYR..", ".ROYYR..", "ROYOYOR.", "ROYYOOR.", ".RRRRR.."]
  },
  frost: {
    pal: { C: "#cfefff", B: "#7cc9ff", W: "#ffffff" },
    rows: ["...C....", ".C.B.C..", "..BBB...", "BBCWBBB.", "..BBB...", ".C.B.C..", "...C....", "...C...."]
  },
  lightning: {
    pal: { Y: "#ffd24d", W: "#fff9e0" },
    rows: ["....YY..", "...YW...", "..YYY...", ".YYYYY..", "..YWY...", "..YY....", ".YY.....", ".Y......"]
  },
  stun: {
    pal: { Y: "#ffd24d", W: "#fff4cf" },
    rows: ["...Y....", "...Y....", ".Y.W.Y..", "..YWY...", "YYYWYYYY", "..YYY...", ".Y.Y.Y..", "...Y...."]
  },
  vuln: {
    pal: { S: "#b8c4cc", R: "#ff2a6d" },
    rows: [".SSSSSS.", "SSSRSSSS", "SSSRSSSS", ".SSRSSS.", ".SSSRSS.", ".SSSSSS.", "..SSSS..", "...SS..."]
  },
  crack: {
    pal: { S: "#b8c4cc", R: "#ff4733", D: "#4a5157" },
    rows: [".SS..SS.", "SSR..SRS", "SS...RSS", ".S....S.", ".S....S.", ".D....D.", "..DDDD..", "........"]
  },
  weak: {
    pal: { W: "#cfd6dd" },
    rows: ["...WW...", "...WW...", "...WW...", ".WWWWWW.", "..WWWW..", "...WW...", "...WW...", "........"]
  },
  depress: {
    pal: { L: "#8a94a0", D: "#5b636e", B: "#7cc9ff" },
    rows: ["..LLLL..", ".LLLLLL.", "LLLLLLLL", "LLDLLDLL", ".B..B.B.", "..B..B..", ".B..B.B.", "........"]
  },
  rage: {
    pal: { R: "#ff4733", Y: "#ffd24d" },
    rows: ["R..RR..R", ".RRRRRR.", ".RYRRYR.", ".RRRRRR.", "..RRRR..", ".R.RR.R.", "R..RR..R", "........"]
  },
  star: {
    pal: { Y: "#ffd24d" },
    rows: ["...Y....", ".Y...Y..", "..Y.Y...", "YYY.YYY.", "..Y.Y...", ".Y...Y..", "...Y....", "........"]
  }
};

// Палитра состояний: цвет цифр/логов + иконка + русское слово.
const STVFX_KIND = {
  poison:    { color: "#a4ff54", ico: "poison",    word: "Яд" },
  burn:      { color: "#ff7a2b", ico: "burn",      word: "Ожог" },
  frost:     { color: "#9fd8ff", ico: "frost",     word: "Мороз" },
  lightning: { color: "#fff4cf", ico: "lightning", word: "Молния" },
  stun:      { color: "#ffd24d", ico: "stun",      word: "Стан" },
  vuln:      { color: "#ff2a6d", ico: "vuln",      word: "Уязвимость" },
  crack:     { color: "#c9d3da", ico: "crack",     word: "Раскол брони" },
  weak:      { color: "#aab4be", ico: "weak",      word: "Слабость" },
  depress:   { color: "#8fa3c8", ico: "depress",   word: "Депрессия" },
  rage:      { color: "#ff4733", ico: "rage",      word: "Ярость" },
  star:      { color: "#ffd24d", ico: "star",      word: "" }
};

// Читает все состояния цели (все поля опциональны — старые сейвы не ломаются).
// Возвращает {kind: число} в порядке: ДоТы → дебаффы → бафы.
function stvfxReadStates(t) {
  const out = {};
  if (!t) return out;
  const num = (v) => Math.max(0, Number(v) || 0);
  if (num(t.poison) > 0) out.poison = Math.round(num(t.poison));
  if (num(t.burn) > 0 && num(t.burnTurns) > 0) out.burn = Math.round(num(t.burn));
  if (num(t.frostTurns) > 0) out.frost = Math.round(num(t.frostTurns));
  if (t.stunned) out.stun = 0;
  const vuln = num(t.vulnerableTurns) || num(t.vulnTurns);
  if (vuln > 0) out.vuln = Math.round(vuln);
  if (num(t.weakTurns) > 0) out.weak = Math.round(num(t.weakTurns));
  if (num(t.depressionTurns) > 0) out.depress = Math.round(num(t.depressionTurns));
  // «Раскол брони»: поле зафиксирует ДоТ-движок, ловим известных кандидатов
  const crack = num(t.armorCrackTurns) || num(t.crackTurns) || num(t.armorBreakTurns) || num(t.sunderTurns);
  if (crack > 0) out.crack = Math.round(crack);
  if (num(t.atkBonus) > 0) out.rage = Math.round(num(t.atkBonus));
  return out;
}

// --- CSS слоя: инжект <style>, чтобы не трогать index.html/style.css ---
function stvfxIconShadow(ic) {
  const parts = [];
  ic.rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const c = row[x];
      if (c === "." || !ic.pal[c]) continue;
      parts.push(`${x * STVFX_UNIT}px ${y * STVFX_UNIT}px 0 ${ic.pal[c]}`);
    }
  });
  return parts.join(", ");
}

function stvfxBuildIconCss() {
  return Object.keys(STVFX_ICONS).map((name) => {
    return `.stvfx-ico-${name} { box-shadow: ${stvfxIconShadow(STVFX_ICONS[name])}; }`;
  }).join("\n");
}

const STVFX_CSS = `
/* ===== ПАТЧ 2.1: визуал состояний (c-state-vfx) ===== */
.stvfx-ov { position: absolute; inset: -2px; pointer-events: none; z-index: 37; }
.stvfx-ov.stvfx-hidden { display: none; }
.stvfx-ov.stvfx-in { animation: stvfx-in 0.68s steps(4); }
.stvfx-ov.stvfx-out { animation: stvfx-out 1.1s steps(5) forwards; }

@keyframes stvfx-in {
  0% { opacity: 0; transform: scale(1.3); }
  60% { opacity: 1; transform: scale(0.95); }
  100% { transform: scale(1); }
}
@keyframes stvfx-out {
  0% { opacity: 1; }
  100% { opacity: 0; transform: scale(0.65); }
}

/* ОЖОГ: жар снизу + три ступенчатых огонька */
.stvfx-burn-tint {
  position: absolute; inset: 0;
  background: linear-gradient(180deg, rgba(255,122,43,0) 30%, rgba(255,90,20,0.32));
  animation: stvfx-heat 1.8s steps(3) infinite;
}
@keyframes stvfx-heat { 0%, 100% { opacity: 0.8; } 50% { opacity: 1; } }
.stvfx-flame {
  position: absolute; bottom: 1px; width: 2px; height: 2px; background: #ff7a2b;
  transform-origin: 50% 100%;
  box-shadow: 2px 0 0 #ff7a2b, 0 -2px 0 #ff7a2b, 2px -2px 0 #ff7a2b, 4px -2px 0 #ff7a2b,
    0 -4px 0 #ff7a2b, 2px -4px 0 #ffd24d, 4px -4px 0 #ff7a2b, 0 -6px 0 #ff7a2b,
    2px -6px 0 #ffd24d, 4px -6px 0 #ff7a2b, -2px -8px 0 #ff4733, 0 -8px 0 #ff7a2b,
    2px -8px 0 #ffd24d, 4px -8px 0 #ff7a2b, 6px -8px 0 #ff4733, -2px -10px 0 #ff4733,
    0 -10px 0 #ff4733, 2px -10px 0 #ff7a2b, 4px -10px 0 #ff7a2b, 6px -10px 0 #ff4733;
  animation: stvfx-flick 1.12s steps(3) infinite;
}
.stvfx-flame.f1 { left: 12%; }
.stvfx-flame.f2 { left: 45%; animation-delay: 0.38s; }
.stvfx-flame.f3 { left: 71%; animation-delay: 0.66s; }
@keyframes stvfx-flick {
  0% { transform: scaleY(1); }
  50% { transform: scaleY(1.22) translateY(-1px); }
  100% { transform: scaleY(0.86); }
}

/* ЯД: зелёный отлив + капли, стекающие по спрайту */
.stvfx-poison-tint {
  position: absolute; inset: 0; background: rgba(74, 226, 104, 0.12);
  animation: stvfx-heat 2.2s steps(3) infinite;
}
.stvfx-drip {
  position: absolute; top: -1px; width: 2px; height: 2px; background: #a4ff54;
  box-shadow: 2px 0 0 #a4ff54, 0 2px 0 #a4ff54, 2px 2px 0 #e9ffc4, 4px 2px 0 #a4ff54,
    0 4px 0 #a4ff54, 2px 4px 0 #a4ff54, 4px 4px 0 #a4ff54, 2px 6px 0 #4fae2a;
  animation: stvfx-dripfall 2.7s steps(7) infinite;
}
.stvfx-drip.d1 { left: 26%; }
.stvfx-drip.d2 { left: 60%; animation-delay: 1.4s; }
@keyframes stvfx-dripfall {
  0% { transform: translateY(-3px); opacity: 0; }
  15% { opacity: 1; }
  70% { transform: translateY(26px); opacity: 1; }
  75%, 100% { transform: translateY(26px); opacity: 0; }
}

/* МОРОЗ: мягкий ледяной тон без квадратной рамки + кристаллы инея */
.stvfx-frost-tint {
  position: absolute; inset: 0;
  background: radial-gradient(circle at 50% 60%, rgba(159, 216, 255, 0.24), transparent 76%);
}
.stvfx-ice {
  position: absolute; width: 2px; height: 2px; background: #cfefff;
  box-shadow: 2px 0 0 #cfefff, 0 2px 0 #7cc9ff, 2px 2px 0 #ffffff, 4px 2px 0 #7cc9ff, 2px 4px 0 #cfefff;
  animation: stvfx-frostpulse 3.2s steps(3) infinite;
}
.stvfx-ice.i1 { top: 2px; left: 3px; }
.stvfx-ice.i2 { bottom: 5px; right: 3px; animation-delay: 1.2s; }
@keyframes stvfx-frostpulse { 0%, 100% { opacity: 0.7; } 50% { opacity: 1; } }

/* МОЛНИЯ: мгновенная дуга + белая вспышка */
.stvfx-bolt {
  position: absolute; left: 30%; top: 4%; width: 2px; height: 2px; background: #ffd24d;
  box-shadow: 4px 2px 0 #fff9e0, 6px 2px 0 #ffd24d, 8px 4px 0 #ffd24d, 12px 6px 0 #fff9e0,
    14px 6px 0 #ffd24d, 16px 8px 0 #ffd24d, 20px 10px 0 #ffd24d, 18px 12px 0 #fff9e0,
    16px 14px 0 #ffd24d, 14px 16px 0 #ffd24d, 10px 18px 0 #ffd24d, 8px 20px 0 #ffd24d,
    6px 22px 0 #ffd24d, 4px 24px 0 #ffd24d;
  z-index: 39;
  animation: stvfx-boltflash 0.96s steps(3) forwards;
}
@keyframes stvfx-boltflash {
  0% { opacity: 0; transform: translate(-4px, -2px); }
  30% { opacity: 1; transform: none; }
  60% { opacity: 0.6; }
  100% { opacity: 0; transform: translate(2px, 2px); }
}
.stvfx-whiteflash {
  position: absolute; inset: 0; background: #ffffff; opacity: 0.85;
  z-index: 39; animation: stvfx-wf 0.44s steps(2) forwards;
}
@keyframes stvfx-wf { 0% { opacity: 0.85; } 100% { opacity: 0; } }

/* Кольцо-вспышка ожога на портрете (мягкое свечение без квадрата) */
.stvfx-burn-flash { animation: stvfx-burnflash 0.85s ease-out; }
@keyframes stvfx-burnflash {
  0%, 100% { filter: none; }
  40% { filter: drop-shadow(0 0 10px #ff7a2b) brightness(1.18) saturate(1.3); }
}

/* Кольцо-вспышка мороза на портрете (мягкое свечение без квадрата) */
.stvfx-frost-flash { animation: stvfx-frostflash 0.9s ease-out; }
@keyframes stvfx-frostflash {
  0%, 100% { filter: none; }
  45% { filter: drop-shadow(0 0 10px #9fd8ff) brightness(1.15) saturate(0.8); }
}

/* Пиксель-осколок льда (частицы для frost-FX) */
.px-ice-shard {
  position: absolute;
  width: 5px; height: 5px;
  background: var(--fx-col, #cfefff);
  box-shadow: 2px -2px 0 #7cc9ff, -2px 2px 0 #7cc9ff, 2px 2px 0 #ffffff;
  pointer-events: none; z-index: 48;
  animation: px-rise 1.84s steps(7) forwards;
}

/* Полоска иконок состояний на портрете больше не нужна: постоянные статусы — в status-row карточки. */
.stvfx-ico-box { position: relative; width: 16px; height: 16px; display: inline-block; flex-shrink: 0; }
.stvfx-ico { position: absolute; left: 0; top: 0; width: 2px; height: 2px; }

/* Фид ульты: «что именно накрутило» */
.stvfx-feed {
  position: absolute; left: 50%; top: 96px; transform: translateX(-50%);
  display: flex; flex-direction: column; align-items: center; gap: 4px;
  z-index: 55; pointer-events: none;
}
.stvfx-ult-item {
  display: flex; align-items: center; gap: 6px;
  background: #0f100c; border: 2px solid #000;
  box-shadow: 2px 2px 0 #000, inset 0 0 0 1px #4a4d3c;
  padding: 3px 8px; font-family: var(--font-pixel);
  font-size: calc(9px * var(--fs)); text-shadow: 1px 1px 0 #000; white-space: nowrap;
  animation: stvfx-feed-in 0.48s steps(3);
}
.stvfx-ult-item.is-summary {
  border-color: #ffd24d;
  box-shadow: 2px 2px 0 #000, inset 0 0 0 1px #ffd24d;
}
@keyframes stvfx-feed-in {
  0% { opacity: 0; transform: translateY(-6px); }
  100% { opacity: 1; transform: none; }
}

/* Раздельные цифры тика ДоТов (ядро spawnFloat уже есть в этом файле) */
.float-num.float-poison { color: #a4ff54; }
.float-num.float-burn { color: #ff7a2b; }
.float-num.float-frost { color: #9fd8ff; }
.float-num.float-lightning { color: #fff4cf; font-size: calc(15px * var(--fs) * var(--pixel-adjust)); }

@media (prefers-reduced-motion: reduce) {
  .stvfx-ov, .stvfx-ov *, .stvfx-ult-item { animation: none !important; }
}
`;

function stvfxInjectCss() {
  if ($("stvfx-css") || !document.head) return;
  const style = document.createElement("style");
  style.id = "stvfx-css";
  style.textContent = STVFX_CSS + "\n" + stvfxBuildIconCss();
  document.head.appendChild(style);
}

// HTML иконки состояния (16×16, чистый CSS-пиксель-арт) — можно юзать и из других слоёв.
function stvfxIcoHtml(name) {
  const kd = STVFX_KIND[name];
  if (!kd) return "";
  return `<i class="stvfx-ico-box"><i class="stvfx-ico stvfx-ico-${kd.ico}"></i></i>`;
}

// --- Оверлеи на спрайте: ДоТы, лимит 3 одновременно, приоритет свежих ---
const STVFX_OVERLAY_KINDS = ["burn", "poison", "frost"];
const STVFX_MAX_OVERLAYS = 3;

const stvfxTracked = {
  boss: { portraitId: "boss-portrait-box", layerId: "boss-float-layer", kinds: {} },
  hero: { portraitId: "hero-portrait-box", layerId: "hero-float-layer", kinds: {} }
};
let stvfxBossRef = null;

function stvfxOverlayMarkup(kind) {
  if (kind === "burn") return `<span class="stvfx-flame f1"></span><span class="stvfx-flame f2"></span><span class="stvfx-flame f3"></span>`;
  if (kind === "poison") return `<span class="stvfx-drip d1"></span><span class="stvfx-drip d2"></span>`;
  if (kind === "frost") return `<span class="stvfx-ice i1"></span><span class="stvfx-ice i2"></span>`;
  return "";
}

function stvfxMountOverlay(portrait, kind) {
  const el = document.createElement("div");
  el.className = `stvfx-ov stvfx-in stvfx-ov-${kind}`;
  el.dataset.stvfxKind = kind;
  el.innerHTML = stvfxOverlayMarkup(kind);
  portrait.appendChild(el);
  return el;
}

// Снятие состояния: анимация угасания + пиксельный «хвост» (дым/пузыри/осколки)
function stvfxUnmountOverlay(cfg, kind) {
  const rec = cfg.kinds[kind];
  if (!rec) return;
  delete cfg.kinds[kind];
  const el = rec.el;
  if (!el || !el.parentNode) return;
  el.classList.remove("stvfx-in", "stvfx-hidden");
  el.classList.add("stvfx-out");
  setTimeout(() => el.remove(), VIS(580));
  const layer = $(cfg.layerId);
  if (kind === "burn") spawnParticles(layer, 4, "px-spark", { color: "#8a8a8a", rise: true, dur: 520 });
  if (kind === "poison") spawnParticles(layer, 4, "px-bubble", { rise: true, dur: 520 });
  if (kind === "frost") spawnParticles(layer, 5, "px-spark", { color: "#9fd8ff", spread: true, dist: 26, dur: 460 });
}

function stvfxClearTarget(cfg, animated) {
  Object.keys(cfg.kinds).forEach((kind) => {
    if (animated) stvfxUnmountOverlay(cfg, kind);
    else {
      const el = cfg.kinds[kind] && cfg.kinds[kind].el;
      if (el) el.remove();
      delete cfg.kinds[kind];
    }
  });
}

function stvfxSyncOverlays(which, t, reset) {
  const cfg = stvfxTracked[which];
  const portrait = $(cfg.portraitId);
  if (!portrait) return;
  if (reset) stvfxClearTarget(cfg, false);
  const active = stvfxReadStates(t);
  const now = performance.now();

  for (const kind of STVFX_OVERLAY_KINDS) {
    const is = kind in active;
    const was = !!cfg.kinds[kind];
    if (is && !was) cfg.kinds[kind] = { el: stvfxMountOverlay(portrait, kind), since: now };
    else if (!is && was) stvfxUnmountOverlay(cfg, kind);
  }
  // Лимит 2–3 оверлея: видим только самые свежие, старшие тихо ждут
  const visible = Object.keys(cfg.kinds)
    .sort((a, b) => cfg.kinds[b].since - cfg.kinds[a].since)
    .slice(0, STVFX_MAX_OVERLAYS);
  Object.keys(cfg.kinds).forEach((k) => {
    const el = cfg.kinds[k] && cfg.kinds[k].el;
    if (el) el.classList.toggle("stvfx-hidden", visible.indexOf(k) === -1);
  });
}

function stvfxTeardownAll() {
  stvfxClearTarget(stvfxTracked.boss, false);
  stvfxClearTarget(stvfxTracked.hero, false);
  stvfxBossRef = null;
}

function stvfxTick() {
  try {
    if (typeof document !== "undefined" && document.hidden) return;
    // The user explicitly disabled effects: do not keep scanning/syncing
    // overlays every 320 ms. This is a real FPS win on low-end phones.
    if (uiPrefs && uiPrefs.animationsDisabled) {
      if (stvfxBossRef !== null) stvfxTeardownAll();
      return;
    }
    const battleActive = screens.battle && screens.battle.classList.contains("active");
    if (!battleActive || !state || !state.boss) {
      if (stvfxBossRef !== null) stvfxTeardownAll();
      return;
    }
    const bossChanged = state.boss !== stvfxBossRef;
    if (bossChanged) stvfxBossRef = state.boss;
    stvfxSyncOverlays("boss", state.boss, bossChanged);
    stvfxSyncOverlays("hero", state.hero, false);
  } catch (_) { /* визуальный слой не имеет права ломать бой */ }
}

// --- API для боевого слоя (battle.js зовёт через window.GameStateVFX?....) ---

// Мгновенная вспышка ДоТа. kind: "lightning"|"poison"|"burn"|"frost";
// n — урон тика (тогда всплывает раздельная цветная цифра);
// target: "boss" (по умолчанию) | "hero" — враги тоже вешают ДоТы.
function stvfxDotFlash(kind, n, target) {
  try {
    const which = target === "hero" ? "hero" : "boss";
    const cfg = stvfxTracked[which];
    const portrait = $(cfg.portraitId);
    const layer = $(cfg.layerId);
    if (!portrait || !layer) return;
    if (kind === "lightning") {
      const bolt = document.createElement("span");
      bolt.className = "stvfx-bolt";
      layer.appendChild(bolt);
      setTimeout(() => bolt.remove(), VIS(500));
      const wf = document.createElement("span");
      wf.className = "stvfx-whiteflash";
      layer.appendChild(wf);
      setTimeout(() => wf.remove(), VIS(240));
      spawnParticles(layer, 6, "px-spark", { color: "#fff4cf", spread: true, dist: 34, dur: 420 });
      triggerAnim(portrait, "stvfx-burn-flash");
      spawnFloat(cfg.layerId, n ? `-${n}` : "МОЛНИЯ!", "lightning");
      return;
    }
    if (kind === "burn") {
      triggerAnim(portrait, "stvfx-burn-flash");
      spawnParticles(layer, 5, "px-spark", { color: "#ff7a2b", rise: true, dur: 480 });
    } else if (kind === "poison") {
      triggerAnim(portrait, "anime-poison-hit");
      spawnParticles(layer, 5, "px-bubble", { rise: true, dur: 520 });
    } else if (kind === "frost") {
      spawnParticles(layer, 5, "px-spark", { color: "#9fd8ff", spread: true, dist: 28, dur: 440 });
    }
    spawnFloat(cfg.layerId, n ? `-${n}` : `${STVFX_KIND[kind] ? STVFX_KIND[kind].word : ""}!`, kind || "dmg");
  } catch (_) {}
}

// Ключевые слова меток ульты → иконка/цвет (Стан!, Ожог+4, Уязв., Раскол и т.п.)
function stvfxGuessKind(txt) {
  const s = String(txt || "").toLowerCase();
  if (s.includes("стан")) return "stun";
  if (s.includes("ожог") || s.includes("жар")) return "burn";
  if (s.includes("яд")) return "poison";
  if (s.includes("молни") || s.includes("разряд") || s.includes("шок") || s.includes("гром")) return "lightning";
  if (s.includes("мороз") || s.includes("лёд") || s.includes("лед")) return "frost";
  if (s.includes("уязв")) return "vuln";
  if (s.includes("раскол")) return "crack";
  if (s.includes("слаб")) return "weak";
  if (s.includes("депресс")) return "depress";
  if (s.includes("ярость")) return "rage";
  return "star";
}

function stvfxEnsureFeed() {
  const zone = $("boss-zone");
  if (!zone) return null;
  let feed = zone.querySelector(":scope > .stvfx-feed");
  if (!feed) {
    feed = document.createElement("div");
    feed.className = "stvfx-feed";
    zone.appendChild(feed);
  }
  return feed;
}

function stvfxFeedItem(feed, text, isSummary) {
  if (!feed) return;
  const kd = STVFX_KIND[stvfxGuessKind(text)] || STVFX_KIND.star;
  const el = document.createElement("div");
  el.className = `stvfx-ult-item${isSummary ? " is-summary" : ""}`;
  el.innerHTML = `${stvfxIcoHtml(stvfxGuessKind(text))}<span style="color:${isSummary ? "#ffd24d" : kd.color}">${escHtml(text)}</span>`;
  feed.appendChild(el);
  while (feed.children.length > 5) feed.firstElementChild.remove();
  setTimeout(() => el.remove(), VIS(1700));
}

function stvfxPlural(n) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return "эффект";
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return "эффекта";
  return "эффектов";
}

// Ульта: applied — список строковых меток, что именно накинуло
// («Стан!», «Ожог+4», «Уязв.», «Раскол»...). Всплывают по очереди, в конце сводка.
function stvfxUltApplied(applied) {
  try {
    const list = (Array.isArray(applied) ? applied : [applied]).filter(Boolean).map(String);
    if (!list.length) return;
    const feed = stvfxEnsureFeed();
    list.slice(0, 6).forEach((raw, i) => {
      setTimeout(() => stvfxFeedItem(feed, raw, false), i * VIS(240));
    });
    if (list.length >= 2) {
      setTimeout(() => stvfxFeedItem(feed, `ИТОГ УЛЬТЫ: ${list.length} ${stvfxPlural(list.length)}`, true), list.length * VIS(240) + VIS(120));
    }
  } catch (_) {}
}

window.GameStateVFX = {
  onUltApplied: stvfxUltApplied,
  onDotFlash: stvfxDotFlash,
  playJenyaSlot,
  cancelJenyaSlot,
  playUltScene,
  cancelUltScene,
  icon: stvfxIcoHtml
};

// Мини-самопроверка арта: каждая иконка обязана быть сеткой 8×8 с известными цветами.
(function stvfxSelfCheck() {
  Object.keys(STVFX_ICONS).forEach((name) => {
    const ic = STVFX_ICONS[name];
    if (ic.rows.length !== 8 || ic.rows.some((r) => r.length !== 8)) console.warn("[state_vfx] иконка не 8×8:", name);
    ic.rows.forEach((r) => { for (const ch of r) if (ch !== "." && !ic.pal[ch]) console.warn("[state_vfx] неизвестный цвет:", name, ch); });
  });
})();

let stvfxTimer = null;

function stopStvfxLoop() {
  if (stvfxTimer !== null) {
    clearInterval(stvfxTimer);
    stvfxTimer = null;
  }
}

function startStvfxLoop() {
  if (typeof document !== "undefined" && document.hidden) return;
  if (uiPrefs && uiPrefs.animationsDisabled) {
    stopStvfxLoop();
    return;
  }
  if (stvfxTimer === null) {
    stvfxTick();
    stvfxTimer = setInterval(stvfxTick, 320);
  }
}

stvfxInjectCss();
if (typeof screens !== "undefined" && screens.battle && screens.battle.classList.contains("active")) {
  startStvfxLoop();
}

// Reusable dialog a11y: focus restore/trap, inert background, Escape via the
// dialog's own close button, scroll lock. Existing code keeps toggling .hidden.
(function modalA11y() {
  if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const stack = [];
  let lastFocus = null;

  const isOpen = (m) => !!m && !!m.classList && !m.classList.contains("hidden");

  function focusables(modal) {
    const box = modal.querySelector(".modal-box") || modal;
    return Array.from(box.querySelectorAll(FOCUSABLE)).filter((el) => !el.hasAttribute("hidden") && !el.closest(".hidden"));
  }

  function focusFirst(modal) {
    const box = modal.querySelector(".modal-box") || modal;
    const first = focusables(modal)[0];
    if (!first && !box.hasAttribute("tabindex")) box.setAttribute("tabindex", "-1");
    try { (first || box).focus({ preventScroll: true }); } catch (_) {}
  }

  const backgroundEls = new Map();

  function markBackground(el) {
    if (!el || el.tagName === "SCRIPT") return;
    if (!backgroundEls.has(el)) backgroundEls.set(el, el.getAttribute("aria-hidden"));
    el.setAttribute("inert", "");
    el.setAttribute("aria-hidden", "true");
  }

  function clearBackground() {
    backgroundEls.forEach((oldAria, el) => {
      el.removeAttribute("inert");
      if (oldAria === null) el.removeAttribute("aria-hidden");
      else el.setAttribute("aria-hidden", oldAria);
    });
    backgroundEls.clear();
  }

  function syncBackground() {
    clearBackground();
    const open = stack.length > 0;
    const app = $("app");
    if (open) {
      const top = stack[stack.length - 1];
      if (app && app.contains(top)) {
        // Модалки живут и внутри #app: инертим только соседей по ветке, не сам диалог.
        let node = top;
        while (node && node !== app) {
          const parent = node.parentElement;
          if (!parent) break;
          Array.from(parent.children).forEach((child) => {
            if (child !== node) markBackground(child);
          });
          node = parent;
        }
      } else if (app) {
        markBackground(app);
      }
    }
    if (document.body && document.body.classList) document.body.classList.toggle("modal-open", open);
  }

  function openModal(modal) {
    if (stack.indexOf(modal) !== -1) return;
    if (!stack.length) lastFocus = document.activeElement;
    stack.push(modal);
    clearBackground();
    focusFirst(modal);
    syncBackground();
  }

  function closeModal(modal) {
    const idx = stack.indexOf(modal);
    if (idx === -1) return;
    stack.splice(idx, 1);
    syncBackground();
    if (stack.length) {
      focusFirst(stack[stack.length - 1]);
      return;
    }
    const back = lastFocus;
    lastFocus = null;
    if (back && back.isConnected) {
      try {
        if (back === document.body || back.getClientRects().length) back.focus({ preventScroll: true });
      } catch (_) {}
    }
  }

  document.addEventListener("keydown", (event) => {
    if (!stack.length) return;
    const top = stack[stack.length - 1];
    if (event.key === "Escape") {
      const closeBtn = top.querySelector('[data-modal-close], [id^="btn-close-"], #btn-patch-close');
      event.stopPropagation();
      if (closeBtn) {
        event.preventDefault();
        closeBtn.click();
      }
      return;
    }
    if (event.key !== "Tab") return;
    const items = focusables(top);
    if (!items.length) {
      event.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !top.contains(active))) {
      event.preventDefault();
      try { last.focus(); } catch (_) {}
    } else if (!event.shiftKey && (active === last || !top.contains(active))) {
      event.preventDefault();
      try { first.focus(); } catch (_) {}
    }
  }, true);

  const observer = new MutationObserver((records) => {
    records.forEach((record) => {
      const modal = record.target;
      if (!modal || !modal.classList || !modal.classList.contains("modal")) return;
      if (isOpen(modal)) openModal(modal);
      else closeModal(modal);
    });
  });

  document.querySelectorAll(".modal").forEach((modal) => {
    observer.observe(modal, { attributes: true, attributeFilter: ["class"] });
    if (isOpen(modal)) openModal(modal);
  });
})();

