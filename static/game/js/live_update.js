// Module: live_update.js
// Auto-update without a manual F5. The Worker exposes its current version id
// (/api/game/version). When a deploy changes it, save the active run locally,
// reload once, then restore the run from the existing resume path.
(function () {
  const RESUME_KEY = "live_update_resume";
  const VERSION_URL = "/api/game/version";
  const CHECK_MS = 45000;
  let loadedVersion = null;
  let applying = false;
  let checking = false;

  // Read-only gate for future PHASE features. Missing/false flags stay off.
  function gameFeatureEnabled(name) {
    const features = (typeof CONFIG !== "undefined" && CONFIG && CONFIG.admin_settings && CONFIG.admin_settings.features) || {};
    return features[name] === true;
  }
  window.gameFeatureEnabled = gameFeatureEnabled;

  function gameLegacyPolicy() {
    return (typeof CONFIG !== "undefined" && CONFIG && CONFIG.admin_settings && CONFIG.admin_settings.legacy_policy) || {};
  }
  window.gameLegacyPolicy = gameLegacyPolicy;

  function safeToApply() {
    return !(typeof state !== "undefined" && state && state.busy);
  }

  async function readVersion() {
    try {
      const r = await fetch(VERSION_URL, { cache: "no-store" });
      if (!r.ok) return "";
      const d = await r.json();
      return d && d.ok && typeof d.version === "string" ? d.version : "";
    } catch (_) {
      return "";
    }
  }

  async function checkForUpdate() {
    if (applying || checking) return;
    checking = true;
    let version = "";
    try {
      version = await readVersion();
    } finally {
      checking = false;
    }
    if (!version) return;
    if (!loadedVersion) {
      loadedVersion = version;
      return;
    }
    if (version === loadedVersion || !safeToApply()) return;

    applying = true;
    try {
      if (typeof saveRunProgress === "function") saveRunProgress();
    } catch (_) {}

    const activeRun = typeof state !== "undefined" && state && state.hero && state.hero.hp > 0
      && (state.boss || state.endless);
    if (activeRun) {
      try { sessionStorage.setItem(RESUME_KEY, "1"); } catch (_) {}
    }
    try {
      if (typeof showToast === "function") showToast("Вышло обновление — сохраняю прогресс…");
    } catch (_) {}
    setTimeout(() => {
      try { location.reload(); } catch (_) {}
    }, 700);
  }

  function tryAutoResume() {
    let flag = null;
    try { flag = sessionStorage.getItem(RESUME_KEY); } catch (_) {}
    if (!flag) return;
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      const hasSave = (typeof loadSavedRun === "function" && loadSavedRun())
        || (typeof loadRaidSavedRun === "function" && loadRaidSavedRun());
      if (window.__appReady && hasSave && typeof CONFIG !== "undefined" && CONFIG && typeof resumeSavedRun === "function") {
        clearInterval(timer);
        try { sessionStorage.removeItem(RESUME_KEY); } catch (_) {}
        try { resumeSavedRun(); } catch (_) {}
      } else if (tries > 50) {
        clearInterval(timer);
        try { sessionStorage.removeItem(RESUME_KEY); } catch (_) {}
      }
    }, 400);
  }

  let updateTimer = null;

  function stopUpdateTimer() {
    if (updateTimer !== null) {
      clearInterval(updateTimer);
      updateTimer = null;
    }
  }

  function startUpdateTimer() {
    if (document.visibilityState === "hidden" || updateTimer !== null) return;
    updateTimer = setInterval(() => {
      if (document.visibilityState === "visible") checkForUpdate();
    }, CHECK_MS);
  }

  window.addEventListener("focus", checkForUpdate);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      checkForUpdate();
      startUpdateTimer();
    } else {
      stopUpdateTimer();
    }
  });
  startUpdateTimer();

  tryAutoResume();
  checkForUpdate();
})();
