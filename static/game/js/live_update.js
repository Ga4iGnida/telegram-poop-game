// Module: live_update.js
// Авто-обновление без ручного F5: следим за версиями статических скриптов
// (параметры ?v= в /game/index.html). Когда деплой меняет версию — ждём безопасную
// точку (не посреди анимации/хода врага), сохраняем забег, перезагружаемся сами
// и молча возвращаем игрока в бой (resumeSavedRun) — без потери прогресса.
(function () {
  const RESUME_KEY = "live_update_resume";
  const CHECK_MS = 45000;
  let applying = false;

  function currentVersions() {
    const out = {};
    document.querySelectorAll('script[src*="/game/"]').forEach((s) => {
      const m = (s.getAttribute("src") || "").match(/^(.*\.js)\?v=([^&"]+)$/);
      if (m) out[m[1]] = m[2];
    });
    document.querySelectorAll('link[rel="stylesheet"][href*="/game/"]').forEach((s) => {
      const m = (s.getAttribute("href") || "").match(/^(.*\.css)\?v=([^&"]+)$/);
      if (m) out[m[1]] = m[2];
    });
    return out;
  }

  function parseVersions(html) {
    const out = {};
    const re = /(?:src|href)="(\/game\/[^"]+\.(?:js|css))\?v=([^"]+)"/g;
    let m;
    while ((m = re.exec(html)) !== null) out[m[1]] = m[2];
    return out;
  }

  function versionChanged(fresh, cur) {
    const keys = new Set(Object.keys(fresh).concat(Object.keys(cur)));
    for (const k of keys) if (fresh[k] !== cur[k]) return true;
    return false;
  }

  // state.busy = игра посреди анимации/хода врага: снимок сейчас даст «двойной ход» после возврата.
  function safeToApply() {
    return !(typeof state !== "undefined" && state && state.busy);
  }

  async function waitSafePoint(maxMs) {
    const t0 = Date.now();
    while (!safeToApply() && Date.now() - t0 < maxMs) {
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  async function checkForUpdate() {
    if (applying) return;
    let html = "";
    try {
      const r = await fetch("/game/index.html", { cache: "no-store" });
      if (!r.ok) return;
      html = await r.text();
    } catch (_) {
      return;
    }
    if (!versionChanged(parseVersions(html), currentVersions())) return;
    applying = true;
    try { await waitSafePoint(15000); } catch (_) {}
    try { if (typeof saveRunProgress === "function") saveRunProgress(); } catch (_) {}
    // Помечаем только те забеги, которые реально восстанавливаются (соло-рейд живёт чекпойнтами сервера).
    const resumeMode = (typeof state !== "undefined" && state && state.hero && state.hero.hp > 0
      && (state.boss || state.endless))
      ? (state.mode === "raid" ? !!(state.raid && !state.raid.isSolo) : true)
      : false;
    if (resumeMode) {
      try { sessionStorage.setItem(RESUME_KEY, "1"); } catch (_) {}
    }
    try { if (typeof showToast === "function") showToast("Обновление — применяю"); } catch (_) {}
    setTimeout(() => { try { location.reload(); } catch (_) {} }, 500);
  }

  // Возврат в бой после обновления: ждём готовности (CONFIG/сейв под нужным ключом).
  function tryAutoResume() {
    let flag = null;
    try { flag = sessionStorage.getItem(RESUME_KEY); } catch (_) {}
    if (!flag) return;
    let tries = 0;
    const t = setInterval(() => {
      tries += 1;
      const hasSave = (typeof loadSavedRun === "function" && loadSavedRun())
        || (typeof loadRaidSavedRun === "function" && loadRaidSavedRun());
      if (hasSave && typeof CONFIG !== "undefined" && CONFIG && typeof resumeSavedRun === "function") {
        clearInterval(t);
        try { sessionStorage.removeItem(RESUME_KEY); } catch (_) {}
        try { resumeSavedRun(); } catch (_) {}
      } else if (tries > 50) { // ~20 c — не дождались: остаётся кнопка «Продолжить»
        clearInterval(t);
        try { sessionStorage.removeItem(RESUME_KEY); } catch (_) {}
      }
    }, 400);
  }

  window.addEventListener("focus", () => { checkForUpdate(); });
  // На скрытии обновление применяем «под копотом» — игрок не видит перезагрузку вовсе.
  document.addEventListener("visibilitychange", () => { checkForUpdate(); });
  setInterval(() => { if (document.visibilityState === "visible") checkForUpdate(); }, CHECK_MS);

  tryAutoResume();
})();
