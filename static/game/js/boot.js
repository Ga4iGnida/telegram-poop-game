// Module: boot.js
function syncMenuScrollHint() {
  const screen = $("screen-menu");
  const hint = $("menu-scroll-hint");
  if (!screen || !hint) return;
  const active = screen.classList.contains("active");
  const canScroll = screen.scrollHeight > screen.clientHeight + 2;
  const atBottom = screen.scrollTop + screen.clientHeight >= screen.scrollHeight - 4;
  hint.classList.toggle("hidden", !active || !canScroll || atBottom);
}
const menuScrollScreen = $("screen-menu");
if (menuScrollScreen) menuScrollScreen.addEventListener("scroll", syncMenuScrollHint, { passive: true });
window.addEventListener("resize", syncMenuScrollHint);
// Keyboard activation for clickable divs that cannot be native buttons.
document.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  const target = event.target && event.target.closest ? event.target.closest('[role="button"][data-kbd="1"]') : null;
  if (!target) return;
  event.preventDefault();
  event.stopPropagation();
  target.click();
}, true);
document.querySelectorAll(".modal").forEach((modal) => {
  if (!modal.hasAttribute("role")) modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
});
updateContinueButton();
window.addEventListener("beforeunload", saveRunProgress);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") saveRunProgress();
});
$("btn-tutorial").onclick = () => {
  openTutorialHub();
};
if ($("btn-start-run")) {
  $("btn-start-run").onclick = () => {
    window.GameSFX.click();
    storySkipAll = false;
    renderStoryChronicle();
    showScreen("story");
  };
}
if ($("btn-watch-intro")) {
  $("btn-watch-intro").onclick = () => {
    sfx("click");
    openIntroVideo(true);
  };
}
if ($("btn-intro-play-tap")) {
  $("btn-intro-play-tap").onclick = () => {
    const vid = $("intro-video");
    const tapGate = $("intro-tap-gate");
    if (tapGate) tapGate.classList.add("hidden");
    syncIntroVolume();
    if (vid && typeof vid.play === "function") {
      try { vid.play().catch(() => closeIntroVideo()); } catch (_) { closeIntroVideo(); }
    }
  };
}
if ($("btn-intro-mute")) {
  $("btn-intro-mute").onclick = () => {
    const vid = $("intro-video");
    if (!vid) return;
    if (introSoundOn) {
      introSoundOn = false;
      syncIntroVolume();
      return;
    }
    // Разблокировка строго синхронно внутри клика: иначе iOS режет play() и AudioContext.
    introSoundOn = true;
    sfx("unlockAudio");
    syncIntroVolume();
    try {
      const res = vid.play();
      if (res && typeof res.catch === "function") res.catch(() => {});
    } catch (_) {}
  };
}
if ($("btn-intro-skip")) $("btn-intro-skip").onclick = () => {
  sfx("unlockAudio"); sfx("click");
  closeIntroVideo();
  showToast("ЦЕЛЬ: пройти все 5 Актов — от подъезда Немировича, 147 до Супер-Бывшей!");
};
if ($("btn-intro-gate-skip")) $("btn-intro-gate-skip").onclick = () => {
  sfx("unlockAudio"); sfx("click");
  closeIntroVideo();
  showToast("ЦЕЛЬ: пройти 12 бывших, опустить Никиту 10/10 и закрыть Бывшую, с которой пять лет.");
};
if ($("btn-boosty")) {
  $("btn-boosty").onclick = (event) => {
    const url = "https://boosty.to/ga4ignida";
    const tg = window.Telegram && window.Telegram.WebApp;
    event.preventDefault();
    if (tg && typeof tg.openLink === "function") {
      try {
        tg.openLink(url);
        return;
      } catch (_) { /* fall through to a normal browser open */ }
    }
    // WKWebView can return a truthy stub for window.open and then open
    // nothing. Navigate in the same WebView instead.
    window.location.href = url;
  };
}

$("btn-dossier").onclick = () => { window.GameSFX.click(); showScreen("dossier"); };
if ($("btn-profile")) $("btn-profile").onclick = () => { sfx("click"); renderProfileScreen(); showScreen("profile"); };
if ($("btn-shop")) $("btn-shop").onclick = () => { sfx("click"); renderShopScreen(); showScreen("shop"); };
if ($("btn-achievements")) $("btn-achievements").onclick = () => { sfx("click"); renderAchievementsScreen(); showScreen("achievements"); };
if ($("btn-daily-tape")) $("btn-daily-tape").onclick = () => { sfx("click"); openDailyTape(); };
if ($("btn-close-daily-tape")) $("btn-close-daily-tape").onclick = () => { sfx("click"); $("modal-daily-tape").classList.add("hidden"); };
if ($("modal-daily-tape")) $("modal-daily-tape").onclick = (event) => {
  if (event.target === $("modal-daily-tape")) $("modal-daily-tape").classList.add("hidden");
};

$("btn-story-back").onclick = () => {
  if (!storyQueue || storyQueue.idx === 0) return;
  storyQueue.idx -= 1;
  sfx("storyNext");
  renderStoryLine();
};

const storyDialogEl = document.querySelector("#modal-story .story-dialog-box");
if (storyDialogEl) {
  storyDialogEl.onclick = () => {
    if ($("modal-story") && !$("modal-story").classList.contains("hidden")) {
      $("btn-story-next").click();
    }
  };
}

document.addEventListener("keydown", (event) => {
  const tag = event.target && event.target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  const storyModal = $("modal-story");
  if (storyModal && !storyModal.classList.contains("hidden")) {
    if (event.key === " " || event.key === "Enter" || event.key === "ArrowRight") {
      event.preventDefault();
      $("btn-story-next")?.click();
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      $("btn-story-back")?.click();
    }
    return;
  }
  if (!screens || !screens.battle || !screens.battle.classList.contains("active")) return;
  if (document.querySelector(".modal:not(.hidden)")) return;
  if (state && state.busy) return;
  if (event.key >= "1" && event.key <= "9") {
    const idx = Number(event.key) - 1;
    if (state && Array.isArray(state.hand) && idx < state.hand.length) {
      event.preventDefault();
      if (selectedHandIdx === idx) $("btn-play-selected")?.click();
      else if (typeof selectHandCard === "function") selectHandCard(idx);
    }
  } else if ((event.key === "Enter" || event.key === " ") && selectedHandIdx !== null) {
    event.preventDefault();
    $("btn-play-selected")?.click();
  } else if (event.key === "e" || event.key === "E" || event.key === "у" || event.key === "У") {
    event.preventDefault();
    $("btn-end-turn")?.click();
  } else if (event.key === "q" || event.key === "Q" || event.key === "й" || event.key === "Й") {
    if ($("btn-ult") && !$("btn-ult").disabled) {
      event.preventDefault();
      $("btn-ult").click();
    }
  }
});

$("btn-story-next").onclick = () => {
  sfx("storyNext");
  if (!storyQueue) {
    closeStoryModal(true);
    return;
  }
  if (storyQueue.idx >= storyQueue.lines.length - 1) {
    closeStoryModal(true);
  } else {
    storyQueue.idx += 1;
    renderStoryLine();
  }
};
$("btn-story-skip").onclick = () => {
  window.GameSFX.click();
  storySkipAll = true;
  closeStoryModal(true);
  // Цепочка сцен раскрывается синхронно; сбрасываем флаг сразу после неё.
  setTimeout(() => { storySkipAll = false; }, 0);
};

$("btn-tut-next").onclick = () => {
  window.GameSFX.click();
  const steps = (typeof getActiveTutorialSteps === "function" ? getActiveTutorialSteps() : (CONFIG && CONFIG.tutorial)) || [];
  if (tutStepIdx >= steps.length - 1) {
    closeTutorial(true);
  } else {
    tutStepIdx += 1;
    renderTutorialStep();
  }
};
$("btn-tut-skip").onclick = () => {
  window.GameSFX.click();
  closeTutorial(true);
};
async function loadLeaderboardData() {
  lbLoadError = null;
  try {
    const r = await apiFetch(`/api/game/leaderboard?t=${Date.now()}`, { cache: "no-store", headers: authHeaders() }, 8000);
    if (!r.ok) throw new Error(`leaderboard HTTP ${r.status}`);
    const d = await r.json();
    if (!d || d.ok !== true) throw new Error("leaderboard rejected");
    LEADERBOARD = d.leaderboard || [];
    if (d.endless_leaderboard) ENDLESS_LEADERBOARD = d.endless_leaderboard;
    if (d.raid) RAID_STATE = d.raid;
    if (d.raid_leaderboard) RAID_LEADERBOARD = d.raid_leaderboard;
    if (d.total_players) TOTAL_PLAYERS = d.total_players;
    PLAYER_RANK = d.player_rank || null;
    renderRaidMenuBanner();
  } catch (_) {
    lbLoadError = "Рейтинг не загрузился. Проверь связь и попробуй ещё раз.";
  }
  renderLeaderboard();
  showScreen("leaderboard");
}
window.reloadLeaderboardData = loadLeaderboardData;
$("btn-leaderboard").onclick = () => {
  window.GameSFX.click();
  loadLeaderboardData();
};

document.querySelectorAll("[data-goto]").forEach((btn) => {
  btn.onclick = () => {
    window.GameSFX.click();
    showScreen(btn.dataset.goto);
  };
});
document.querySelectorAll("#bottom-nav [data-nav]").forEach((btn) => {
  btn.onclick = () => {
    sfx("click");
    const target = btn.dataset.nav;
    if (target === "menu") {
      if (typeof renderMenuProfile === "function") renderMenuProfile();
      showScreen("menu");
    } else if (target === "deckbuilder") {
      if (typeof renderDeckBuilder === "function") renderDeckBuilder();
      showScreen("deckbuilder");
    } else if (target === "shop") {
      if (typeof renderShopScreen === "function") renderShopScreen();
      showScreen("shop");
    } else if (target === "events") {
      if (typeof showEventsHub === "function") showEventsHub();
      else showScreen("events");
    } else if (target === "profile") {
      if (typeof renderProfileScreen === "function") renderProfileScreen();
      showScreen("profile");
    }
  };
});
document.querySelectorAll("#story-tabs .db-filter-btn").forEach((btn) => {
  btn.onclick = () => {
    window.GameSFX.click();
    storyTab = btn.dataset.storyTab || "main";
    renderStoryChronicle();
  };
});
document.querySelectorAll("#dossier-tabs .db-filter-btn").forEach((btn) => {
  btn.onclick = () => {
    window.GameSFX.click();
    dossierTab = btn.dataset.dossierTab || "main";
    renderDossier();
  };
});

$("btn-ally-liza").onclick = () => openAllyModal("liza");
$("btn-ally-rita").onclick = () => openAllyModal("rita");
if ($("btn-close-raid-tut")) $("btn-close-raid-tut").onclick = () => { sfx("click"); closeRaidTutorial(); };
if ($("btn-raid-tut-go")) $("btn-raid-tut-go").onclick = () => { sfx("click"); closeRaidTutorial(); };
if ($("btn-raid-bonuses")) $("btn-raid-bonuses").onclick = () => { sfx("click"); openRaidBonusesModal(); };
if ($("btn-close-raid-bonuses")) $("btn-close-raid-bonuses").onclick = () => { sfx("click"); $("modal-raid-bonuses").classList.add("hidden"); };
if ($("btn-close-raid-bonuses-ok")) $("btn-close-raid-bonuses-ok").onclick = () => { sfx("click"); $("modal-raid-bonuses").classList.add("hidden"); };
if ($("btn-close-raid-victory")) {
  $("btn-close-raid-victory").onclick = () => {
    sfx("click");
    closeRaidVictoryModal();
    showScreen("menu");
  };
}
$("btn-close-ally").onclick = () => {
  $("modal-ally").classList.add("hidden");
  if (tutActive) positionTutorialUI();
};
$("boss-portrait-box").onclick = () => {
  if (!state || !state.boss) return;
  window.GameSFX.click();
  openEnemyModal(state.boss);
};
$("boss-name-row").onclick = () => {
  if (!state || !state.boss) return;
  window.GameSFX.click();
  openEnemyModal(state.boss);
};
$("btn-close-enemy").onclick = () => $("modal-enemy").classList.add("hidden");
$("btn-close-battle-tip").onclick = () => $("modal-battle-tip").classList.add("hidden");
$("modal-battle-tip").onclick = (event) => {
  if (event.target === $("modal-battle-tip")) $("modal-battle-tip").classList.add("hidden");
};
document.addEventListener("click", (event) => {
  const chip = event.target && event.target.closest ? event.target.closest("[data-battle-tip]") : null;
  if (!chip || !chip.closest("#screen-battle")) return;
  event.preventDefault();
  event.stopPropagation();
  const title = chip.dataset.battleTipTitle || chip.textContent.trim() || "Подсказка";
  $("battle-tip-title").textContent = title;
  $("battle-tip-body").textContent = chip.dataset.battleTip;
  $("modal-battle-tip").classList.remove("hidden");
}, true);
$("btn-ult").onclick = triggerUlt;
$("hero-rage-wrap").onclick = () => {
  window.GameSFX.click();
  showUltPreview();
};
$("btn-end-turn").onclick = endTurn;

$("btn-play-selected").onclick = () => {
  if (previewingUlt) {
    triggerUlt();
  } else if (selectedHandIdx !== null) {
    playHandCard(selectedHandIdx);
  }
};
$("btn-cancel-selected").onclick = () => {
  sfx("cardCancel");
  selectedHandIdx = null;
  previewingUlt = false;
  $("card-preview").classList.add("hidden");
  if (tutActive) {
    const steps = (typeof getActiveTutorialSteps === "function" ? getActiveTutorialSteps() : (CONFIG && CONFIG.tutorial)) || [];
    if (steps[tutStepIdx] && steps[tutStepIdx].id === "play_card") {
      tutStepIdx = 0;
      renderTutorialStep();
    }
  }
  renderBattle();
};

$("btn-play-again").onclick = () => {
  if (specialReplay && specialReplay.run === state) {
    const { target, options } = specialReplay;
    specialReplay = null;
    sfx("click");
    window.startSpecialBossBattle(target, options);
    return;
  }
  if (state && state.mode === "raid" && state.raid && state.raid.isSolo) {
    if (typeof showEventsHub === "function") showEventsHub();
    else showScreen("menu");
  } else if (state && state.mode === "raid") startRaidRun();
  else if (state && state.mode === "endless") startEndlessRun();
  else startNewRun(false);
};
if ($("btn-end-menu")) $("btn-end-menu").onclick = () => {
  sfx("click");
  if (typeof closeRaidVictoryModal === "function") closeRaidVictoryModal();
  showScreen("menu");
  updateContinueButton();
  renderMenuProfile();
};
$("btn-end-to-top").onclick = () => {
  lbTab = (state && state.mode === "raid") ? "raid" : (state && state.mode === "endless") ? "endless" : "global";
  renderLeaderboard();
  showScreen("leaderboard");
};
$("btn-share-score").onclick = () => {
  trackEvent("result_share", { mode: (state && state.mode) || "story" });
  const heroObj = (CONFIG && CONFIG.heroes && state && CONFIG.heroes[state.heroId || "tanya"]) || (CONFIG && CONFIG.hero) || { name: "Таня" };
  const hmTier = (window.HARDMODE_TIER || 0);
  const hmTxt = hmTier > 0 ? ` · Хардмод +${hmTier}` : "";
  const sp = typeof getActStageProgress === "function" ? getActStageProgress() : { stage: state ? state.stageIndex + 1 : 1, total: 8 };
  const modeName = (state && state.mode === "raid")
    ? `Рейд: ${(state.boss && state.boss.name) || (RAID_STATE && RAID_STATE.boss_name) || "Ивент"}`
    : (state && state.mode === "endless")
      ? `Бесконечность (волна ${state.endlessWave || 1})`
      : `Сюжет · Этап ${sp.stage}/${sp.total}${hmTxt}`;
  const valTxt = (state && state.mode === "raid" && state.raid)
    ? `${(state.raid.runDamage || 0).toLocaleString("ru-RU")} урона`
    : `${state ? state.score : 0} очков`;
  const deckNames = (state && Array.isArray(state.deck))
    ? [...new Set(state.deck)].slice(0, 4).map((cid) => (CONFIG && CONFIG.cards && CONFIG.cards[cid] && CONFIG.cards[cid].name) || cid).join(", ")
    : "";
  const deckLine = deckNames ? `\nКолода: ${deckNames}…` : "";
  const shareText = `🏆 Таня vs Бывшие (${heroObj.name})\n${modeName}: ${valTxt}!${deckLine}\nПопробуй побить мой рекорд:`;
  const shareUrl = `https://t.me/share/url?url=${encodeURIComponent("https://t.me/Ga4iGnida_bot")}&text=${encodeURIComponent(shareText)}`;
  if (window.Telegram && window.Telegram.WebApp && typeof window.Telegram.WebApp.openTelegramLink === "function") {
    window.Telegram.WebApp.openTelegramLink(shareUrl);
  } else if (window.TelegramGameProxy && typeof window.TelegramGameProxy.shareScore === "function") {
    window.TelegramGameProxy.shareScore();
  } else if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    navigator.clipboard.writeText(`${shareText} https://t.me/Ga4iGnida_bot`).catch(() => {});
    alert(`Результат скопирован: ${valTxt}`);
  } else {
    alert(`Твой результат (${modeName}): ${valTxt}`);
  }
};

window.addEventListener("resize", () => {
  syncSettingsUI();
  if (tutActive) positionTutorialUI();
});

// Telegram Login Widget callback (called after redirect from Telegram).
// The widget sends back a user object that already contains a signed `hash`.
// We forward it verbatim to the server — no client-side HMAC recomputation.
window.onTelegramLoginWidgetAuth = async function(user) {
  window.GameSFX.click();
  if (!user || !user.id) {
    showToast("Не удалось авторизоваться через Telegram. Попробуй ещё раз.");
    document.getElementById("modal-auth-guest").classList.add("hidden");
    return;
  }
  // Send the original widget payload (already containing Telegram-signed hash).
  document.getElementById("modal-auth-guest").classList.add("hidden");
  try {
    const r = await fetch("/api/game/auth/login-widget", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ user }),
    });
    const d = await r.json();
    if (d.ok && d.token) {
      sessionStorage.setItem("tanya_game_token_v1", d.token);
      location.reload();
      return;
    }
    throw new Error(d.error || "Server error");
  } catch (err) {
    // Modal was already closed above; re-open only on failure so user can retry.
    document.getElementById("modal-auth-guest").classList.remove("hidden");
    showToast("Ошибка авторизации: " + (err.message || err));
  }
};

// Прямая ссылка без токена: модал входа иначе недостижим. Гость — только локально.
window.openGuestAuth = function () {
  const modal = document.getElementById("modal-auth-guest");
  if (modal) modal.classList.remove("hidden");
};
if ($("btn-auth-guest-play")) $("btn-auth-guest-play").onclick = () => {
  window.GameSFX.click();
  const modal = document.getElementById("modal-auth-guest");
  if (modal) modal.classList.add("hidden");
  showToast("Гостевой режим: прогресс хранится только на этом устройстве.");
};
document.addEventListener("click", (event) => {
  const btn = event.target && event.target.closest ? event.target.closest("[data-open-auth]") : null;
  if (!btn) return;
  event.preventDefault();
  window.GameSFX.click();
  window.openGuestAuth();
});

window.addEventListener("DOMContentLoaded", init);
