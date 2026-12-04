// Module: deck.js
function findCardDef(cardId) {
  if (CONFIG && CONFIG.cards && CONFIG.cards[cardId]) return CONFIG.cards[cardId];
  if (CONFIG && CONFIG.heroes) {
    for (const h of Object.values(CONFIG.heroes)) {
      const uc = (h.unique_cards || []).find((x) => x.id === cardId);
      if (uc) return uc;
    }
  }
  return null;
}

function getCardView(cardId, explicitLvl = null) {
  const card = findCardDef(cardId);
  if (!card) return { id: cardId, name: cardId || "Карта", cost: 1, type: "attack", lvl: 1, stats: {}, art: "/game/assets/card_back.jpg", short_desc: "", desc: "", displayName: cardId || "Карта" };
  const lvl = explicitLvl || getCardLevel(cardId);
  const st = (card.levels && card.levels[Math.max(0, Math.min(card.levels.length - 1, lvl - 1))]) || {};
  return {
    ...card,
    lvl,
    stats: st,
    cooldown: st.cooldown != null ? st.cooldown : card.cooldown,
    short_desc: st.short_desc || card.short_desc,
    desc: st.desc || card.desc,
    displayName: lvl > 1 ? `${card.name} +${lvl - 1}` : card.name
  };
}

function getActiveHeroId(mode = "story") {
  const hid = (META && META.profile && META.profile.active_hero) || "tanya";
  // Выбранный герой используется во всех режимах; сюжетный текст по-прежнему от лица Тани.
  return (CONFIG && CONFIG.heroes && CONFIG.heroes[hid]) ? hid : "tanya";
}

function getActiveHeroObj(mode = "story") {
  const hid = getActiveHeroId(mode);
  return (CONFIG && CONFIG.heroes && CONFIG.heroes[hid]) || CONFIG.hero;
}

function getActiveAllies(heroId = null) {
  const hid = heroId || getActiveHeroId("endless");
  const raw = (META && META.profile && META.profile.active_allies) || ["liza", "rita"];
  const allIds = Object.keys((CONFIG && CONFIG.allies) || { liza: 1, rita: 1 });
  const res = [];
  raw.forEach((aid) => {
    if (allIds.includes(aid) && aid !== hid && !res.includes(aid) && res.length < 2) res.push(aid);
  });
  allIds.forEach((aid) => {
    if (aid !== hid && !res.includes(aid) && res.length < 2) res.push(aid);
  });
  return res;
}

let SERVER_SAVED_RUN = null;

function getRunSaveKey() {
  const uid = (PLAYER && PLAYER.user_id) ? PLAYER.user_id : "guest";
  return `tanya_saved_run_${uid}`;
}

function getRaidSaveKey() {
  const uid = (PLAYER && PLAYER.user_id) ? PLAYER.user_id : "guest";
  return `tanya_raid_saved_run_${uid}`;
}

// Пул рейда считается за сутки UTC+7 — тот же день, что в db/events.py.
function raidDayKey() {
  return new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
}

function buildRunSavePayload() {
  return {
    v: 2,
    mode: state.mode || "story",
    endlessWave: state.endlessWave || 1,
    stageIndex: state.stageIndex || 0,
    waveIndex: state.waveIndex || 0,
    score: state.score || 0,
    actScore: state.actScore || 0,
    totalTurns: state.totalTurns || 0,
    totalDamage: state.totalDamage || 0,
    runId: state.runId || null,
    deck: state.deck || [],
    cardLevels: state.cardLevels || {},
    hero: state.hero,
    allies: state.allies,
    boss: state.boss,
    drawPile: state.drawPile || [],
    hand: state.hand || [],
    discardPile: state.discardPile || [],
    lockedCardIdx: state.lockedCardIdx ?? -1,
    battleTurn: state.battleTurn || 1,
    pendingReward: state.pendingReward || null,
    heroId: state.heroId || "tanya",
    activeAllies: state.activeAllies || [],
    items: state.items || [],
    summons: state.summons || [],
    enemySummons: state.enemySummons || [],
    lastPlayedCardId: state.lastPlayedCardId || null,
    cardCooldowns: state.cardCooldowns || {},
    costMods: state.costMods || {},
    itemRerollUsed: !!state._itemRerollUsed,
    synergiesTriggered: state.synergiesTriggered || 0,
    starterLv1: !!state.starterLv1,
    tutorial: (typeof tutActive !== "undefined" && tutActive) ? { step: tutStepIdx } : null,
    fork: state.fork || null,
    endless: state.endless || null,
    raid: state.raid || null,
    hardmodeTier: (window.HARDMODE_TIER || 0),
    ts: Date.now()
  };
}

function saveRunProgress(localOnly) {
  if (!state || !state.hero || state.hero.hp <= 0) return;
  // A turn in progress has already changed hand/HP/boss state. Persisting it
  // without the pending enemy phase lets a reload skip damage or replay it.
  if (state.busy) return;
  if (state.mode === "raid") {
    // Отдельный ключ: серверный сейв истории не должен затирать рейд на загрузке.
    try {
      const payload = buildRunSavePayload();
      if (state.raid) payload.raid = { ...state.raid, eventId: state.raid.isSolo ? state.raid.eventId : (RAID_STATE ? RAID_STATE.event_id : null) };
      payload.dayKey = raidDayKey();
      localStorage.setItem(getRaidSaveKey(), JSON.stringify(payload));
    } catch (_) {}
    if (localOnly !== true) syncRaidToServer(false);
    return;
  }
  try {
    const payload = buildRunSavePayload();
    SERVER_SAVED_RUN = payload;
    localStorage.setItem(getRunSaveKey(), JSON.stringify(payload));
    if (TOKEN && typeof fetch === "function") {
      fetch("/api/game/save", {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: TOKEN, save: payload })
      }).then((resp) => {
        if (!resp.ok) console.warn("save HTTP", resp.status);
      }).catch((err) => {
        console.warn("save failed", err);
      });
    }
  } catch (_) {}
}

function loadSavedRun() {
  const candidates = [];
  if (SERVER_SAVED_RUN && SERVER_SAVED_RUN.hero && SERVER_SAVED_RUN.hero.hp > 0 && (SERVER_SAVED_RUN.boss || SERVER_SAVED_RUN.endless)) {
    candidates.push(SERVER_SAVED_RUN);
  }
  try {
    const raw = localStorage.getItem(getRunSaveKey());
    if (raw) {
      const data = JSON.parse(raw);
      if (data && data.hero && data.hero.hp > 0 && (data.boss || data.endless)) candidates.push(data);
    }
  } catch (_) {}
  // A reload caused by live_update must prefer the freshest local snapshot:
  // the keepalive server save may not have landed yet.
  candidates.sort((a, b) => (Number(b.ts) || 0) - (Number(a.ts) || 0));
  return candidates[0] || null;
}

function loadRaidSavedRun() {
  try {
    const raw = localStorage.getItem(getRaidSaveKey());
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || !data.hero || data.hero.hp <= 0 || !data.boss || !data.raid) return null;
    return data;
  } catch (_) {
    return null;
  }
}

function clearRaidSavedRun() {
  try {
    localStorage.removeItem(getRaidSaveKey());
  } catch (_) {}
}

function clearSavedRun() {
  SERVER_SAVED_RUN = null;
  try {
    localStorage.removeItem(getRunSaveKey());
  } catch (_) {}
  clearRaidSavedRun();
  if (TOKEN && typeof fetch === "function") {
    try {
      fetch("/api/game/save", {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: TOKEN, clear: true })
      }).catch(() => {});
    } catch (_) {}
  }
  updateContinueButton();
}

function syncStartButtonPriority() {
  const continueBtn = $("btn-continue-run");
  const startBtn = $("btn-start-run");
  if (!startBtn) return;
  const hasContinue = Boolean(continueBtn && !continueBtn.classList.contains("hidden"));
  startBtn.classList.toggle("btn-primary", !hasContinue);
  startBtn.classList.toggle("btn-secondary", hasContinue);
}

function updateContinueButton() {
  const btn = $("btn-continue-run");
  const lbl = $("btn-continue-label");
  if (!btn) return;
  const raidSaved = loadRaidSavedRun();
  if (raidSaved && RAID_STATE && RAID_STATE.active) {
    btn.classList.remove("hidden");
    if (lbl) {
      const ph = (raidSaved.boss && raidSaved.boss.phaseNum) || (raidSaved.raid && raidSaved.raid.phaseIndex ? raidSaved.raid.phaseIndex + 1 : 1);
      const hpTxt = `${raidSaved.hero.hp}/${raidSaved.hero.maxHp} HP`;
      lbl.textContent = `ПРОДОЛЖИТЬ РЕЙД · ФАЗА ${ph}/5 · ${hpTxt}`;
    }
    syncStartButtonPriority();
    return;
  }
  const saved = loadSavedRun();
  if (!saved) {
    btn.classList.add("hidden");
    syncStartButtonPriority();
    return;
  }
  btn.classList.remove("hidden");
  if (lbl) {
    const hpTxt = `${saved.hero.hp}/${saved.hero.maxHp} HP`;
    lbl.textContent = saved.mode === "endless"
      ? `ПРОДОЛЖИТЬ (БЕСКОНЕЧНЫЙ · ВОЛНА ${saved.endlessWave || 1} · ${hpTxt})`
      : `ПРОДОЛЖИТЬ (ЭТ. ${(saved.stageIndex || 0) + 1}/${(CONFIG && CONFIG.bosses) ? CONFIG.bosses.length : 12} · ${hpTxt})`;
  }
  syncStartButtonPriority();
}

function applySavedRunState(saved) {
  state = {
    ...saved,
    busy: false
  };
  state.heroId = state.heroId || "tanya";
  state.battleLog = [];
  state.battleLogTotal = Math.max(0, Number(state.totalDamage) || 0);
  state.activeAllies = state.activeAllies || [];
  state.items = state.items || [];
  state.summons = state.summons || [];
  state.enemySummons = state.enemySummons || [];
  state.lastPlayedCardId = state.lastPlayedCardId || null;
  state.cardCooldowns = state.cardCooldowns || {};
  state.costMods = state.costMods || {};
  state._itemRerollUsed = !!saved.itemRerollUsed;
  state.synergiesTriggered = state.synergiesTriggered || 0;
  // A resumed battle starts a fresh log: skip counters already earned before the reload.
  state.battleLogCounters = {
    s: state.synergiesTriggered,
    u: Math.max(0, Math.round(Number(state.summonsSpawned) || 0)),
    k: Math.max(0, Math.round(Number(state.raid && state.raid.kentsKilled) || 0)),
  };
  if (!Number.isFinite(Number(state.actScore))) {
    state.actScore = (Number(state.stageIndex) || 0) < 8 ? Number(state.score) || 0 : 0;
  }
  state.fork = state.fork || null;
  state.endless = state.endless || null;
  // Сейвы до развилок (v1) считали шагами 0=крип1, 1=крип2, 2=босс; теперь 1 — развилка.
  if ((saved.v || 1) < 2 && state.mode !== "raid" && (state.waveIndex || 0) > 0) {
    state.waveIndex = Math.min(3, (state.waveIndex || 0) + 1);
  }
  // renderBattle сбрасывает суммонов при смене ссылки на босса — после релоада сохраняем их.
  state._summonBossRef = state.boss;
  if (saved.tutorial && typeof saved.tutorial.step === "number" && !hasSeenTutorial()) {
    state._resumeTutorial = Math.max(0, Math.min(8, saved.tutorial.step));
  }
  selectedHandIdx = null;
  previewingUlt = false;
  dealAnimationNeeded = false;
}

function showResumedBattle() {
  if (state.pendingReward) {
    openRewardScreen(state.pendingReward, state.pendingReward.earned || 0, { minRarity: state.pendingReward.minRarity || null });
    return;
  }
  if (state.mode === "endless" && state.endless) {
    if (resumeEndlessNode()) return;
  }
  // Незакрытая развилка этапа: возвращаем игрока к выбору пути/события/лагеря.
  const fk = state.fork;
  if (state.mode !== "raid" && fk && !fk.done && fk.st === (state.stageIndex || 0)) {
    if (!fk.path) { openForkScreen(); return; }
    if (fk.path === "b") { openStoryEvent((forkData().events || []).find((e) => e.id === fk.ev)); return; }
    if (fk.path === "v") { openCampScreen(); return; }
  }
  if (!state.boss) return;
  sortHandCards();
  showScreen("battle");
  try { if (typeof renderSummons === "function") renderSummons(); } catch (_) {}
  renderBattle();
  logMsg("Прогресс забега восстановлен!");
  if (state._resumeTutorial != null && !hasSeenTutorial()) {
    const step = state._resumeTutorial;
    delete state._resumeTutorial;
    openTutorial(step);
  }
}

async function resumeSavedRun() {
  const raidSaved = loadRaidSavedRun();
  // A raid save from a finished/replaced event must not shadow the story save.
  // Only resume a raid when the live event matches; otherwise drop just the raid key.
  const raidActive = Boolean(raidSaved && RAID_STATE && RAID_STATE.active !== false
    && String(raidSaved.raid && raidSaved.raid.eventId || "") === String(RAID_STATE.event_id || ""));
  if (raidSaved && !raidActive) clearRaidSavedRun();
  if (raidActive) {
    applySavedRunState(raidSaved);
    state.raid.bonuses = state.raid.bonuses || {};
    await refreshRaidStateFromServer();
    if (!RAID_STATE || RAID_STATE.active === false || (RAID_STATE.current_hp ?? 1) <= 0
      || RAID_STATE.event_id !== raidSaved.raid.eventId) {
      clearRaidSavedRun();
      updateContinueButton();
      return;
    }
    // Пул идёт за сутки UTC+7: вчерашний урон сервер не зачтёт (max(0, run_damage - prev_daily)).
    if (raidSaved.dayKey !== raidDayKey()) state.raid.runDamage = 0;
    if (state.boss && !state.boss.isKent) {
      const srvHp = Math.max(0, RAID_STATE.current_hp ?? state.boss.hp);
      state.boss.hp = Math.min(state.boss.hp, srvHp);
    }
    syncBossRaidPhaseUI();
    startRaidFeedPolling();
    const missingSpins = Math.max(0, (state.raid.kentsKilled || 0) - (state.raid.rouletteHistory || []).length);
    if (missingSpins > 0) {
      state.busy = true;
      renderBattle();
      openRaidRoulette({
        catchupLeft: missingSpins,
        catchupTotal: missingSpins,
        onDone: () => {
          state.busy = false;
          state.hero.energy = state.hero.maxEnergy + (state.raid.bonuses.energy || 0);
          state.hero.block = state.raid.bonuses.turn_block || 0;
          renderBattle();
        }
      });
    }
    showResumedBattle();
    return;
  }
  const saved = loadSavedRun();
  if (!saved) return;
  applySavedRunState(saved);
  // Ступень хардмода живёт только в window.HARDMODE_TIER и умирает при релоаде
  // страницы: без восстановления финал +1 уходит на сервер как «Обычный» и AP не платят.
  if (typeof applyHardmodeToConfig === "function") applyHardmodeToConfig(saved.hardmodeTier || 0);
  showResumedBattle();
}

function getDefaultStarterDeck() {
  const out = [];
  if (!CONFIG || !CONFIG.cards) return out;
  Object.values(CONFIG.cards).forEach((card) => {
    if (card.starter) {
      for (let i = 0; i < (card.copies || 1); i++) out.push(card.id);
    }
  });
  return out;
}

function getDefaultStarterDeckObj() {
  return { cards: getDefaultStarterDeck(), legendary: null, extraLegendary: null };
}

function getExtraLegendarySlots() {
  const h = getActiveHeroObj("endless") || {};
  return (h.extra_legendary_slots || 0) >= 1 ? 1 : 0;
}

function getDeckSaveKey() {
  const uid = (PLAYER && PLAYER.user_id) ? PLAYER.user_id : "guest";
  return `tanya_custom_deck_${uid}`;
}

// META.cards = { cardId: level }; starters are inserted into player_cards by the server.
// META missing → only starter cards are considered owned.
function isCardOwned(cardId) {
  if (META && META.cards) return Object.prototype.hasOwnProperty.call(META.cards, cardId);
  if (!CONFIG || !CONFIG.cards) return false;
  return !!(CONFIG.cards[cardId] && CONFIG.cards[cardId].starter);
}

// Баланс: минимальный размер колоды. Мини-колода (4-6 карт) означает «идеальную руку»
// каждый ход и гарантированные синергии — цикл-деки ломают кард-риск (сим: 27% сюжета на 4 картах).
const MIN_DECK_SIZE = 8;

function cardMaxCopies(card) {
  if (!card) return 2;
  const cv = typeof getCardView === "function" ? getCardView(card.id) : card;
  return Number((cv && cv.cooldown) || card.cooldown || 0) > 0 ? 1 : 2;
}

function normalizeCustomDeck(rawObj) {
  const fallback = getDefaultStarterDeckObj();
  if (!CONFIG || !CONFIG.cards || !rawObj) return fallback;
  const cards = [];
  const legs = [];
  const takeLeg = (cid) => {
    if (!cid || legs.includes(cid) || legs.length >= 1 + getExtraLegendarySlots()) return;
    const c = CONFIG.cards[cid];
    if (!c || c.rarity !== "legendary" || !isCardOwned(cid)) return;
    legs.push(cid);
  };
  const takeCard = (cid) => {
    const c = CONFIG.cards[cid];
    if (!c) return;
    if (c.rarity === "legendary") return takeLeg(cid);
    if (cards.length >= 10 || !isCardOwned(cid)) return;
    if (cards.filter((x) => x === cid).length >= cardMaxCopies(c)) return;
    cards.push(cid);
  };
  if (Array.isArray(rawObj)) {
    rawObj.forEach(takeCard);
  } else if (typeof rawObj === "object" && Array.isArray(rawObj.cards)) {
    takeLeg(rawObj.legendary);
    takeLeg(rawObj.extraLegendary);
    rawObj.cards.forEach(takeCard);
  } else {
    return fallback;
  }
  if (cards.length < MIN_DECK_SIZE) return fallback;
  return { cards, legendary: legs[0] || null, extraLegendary: legs[1] || null };
}

function loadCustomDeck() {
  const fallback = getDefaultStarterDeckObj();
  if (!CONFIG || !CONFIG.cards) return fallback;
  if (typeof window !== "undefined" && window.SERVER_CUSTOM_DECK) {
    return normalizeCustomDeck(window.SERVER_CUSTOM_DECK);
  }
  try {
    const raw = localStorage.getItem(getDeckSaveKey());
    if (!raw) return fallback;
    return normalizeCustomDeck(JSON.parse(raw));
  } catch (_) {
    return fallback;
  }
}

function getStartingDeckList(forceTut = false) {
  if (forceTut) return getDefaultStarterDeck();
  const d = loadCustomDeck();
  const legs = [d.legendary, d.extraLegendary].filter(Boolean);
  return [...d.cards, ...legs];
}

function saveCustomDeck(deckObj) {
  const payload = {
    cards: Array.isArray(deckObj.cards) ? deckObj.cards.slice() : [],
    legendary: deckObj.legendary || null,
    extraLegendary: deckObj.extraLegendary || null
  };
  if (typeof window !== "undefined") window.SERVER_CUSTOM_DECK = payload;
  try {
    localStorage.setItem(getDeckSaveKey(), JSON.stringify(payload));
  } catch (_) {}
  if (TOKEN) {
    try {
      fetch("/api/game/deck", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: TOKEN, deck: payload })
      }).catch(() => {});
    } catch (_) {}
  }
  updateDeckButtonLabel();
}

function updateDeckButtonLabel() {
  const lbl = $("btn-deck-label");
  if (!lbl || !CONFIG) return;
  const deck = loadCustomDeck();
  const legCount = (deck.legendary ? 1 : 0) + (deck.extraLegendary ? 1 : 0);
  lbl.textContent = legCount === 2
    ? `КОЛОДА (${deck.cards.length}/10 +2 ЛЕГ)`
    : legCount === 1
      ? `КОЛОДА (${deck.cards.length}/10 + ЛЕГ)`
      : `КОЛОДА (${deck.cards.length}/10)`;
}

let workingDeck = null;
let dbFilter = "all";
let dbShowAll = false;
let dbPresetHintTimer = null;

function getDeckPresetsKey() {
  const uid = (PLAYER && PLAYER.user_id) ? PLAYER.user_id : "guest";
  return `tanya_deck_presets_${uid}`;
}

function loadDeckPresets() {
  try {
    const raw = localStorage.getItem(getDeckPresetsKey());
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((p) => p && typeof p.name === "string" && p.name.trim() && Array.isArray(p.cards) && p.cards.length === 10)
      .slice(0, 5)
      .map((p) => {
        const norm = normalizeCustomDeck({ cards: p.cards, legendary: p.legendary || null, extraLegendary: p.extraLegendary || null });
        return { name: p.name.trim().slice(0, 20), cards: norm.cards, legendary: norm.legendary, extraLegendary: norm.extraLegendary };
      });
  } catch (_) {
    return [];
  }
}

function saveDeckPresets(presets) {
  try {
    localStorage.setItem(getDeckPresetsKey(), JSON.stringify((presets || []).slice(0, 5)));
  } catch (_) {}
}

function showDeckPresetHint(msg) {
  const el = $("db-preset-hint");
  if (!el) return;
  el.textContent = msg;
  el.classList.remove("hidden");
  if (dbPresetHintTimer) clearTimeout(dbPresetHintTimer);
  dbPresetHintTimer = setTimeout(() => {
    el.classList.add("hidden");
  }, VIS(2600));
}

function isSameDeckObj(a, b) {
  if (!a || !b || (a.legendary || null) !== (b.legendary || null)) return false;
  if ((a.extraLegendary || null) !== (b.extraLegendary || null)) return false;
  if (!Array.isArray(a.cards) || !Array.isArray(b.cards) || a.cards.length !== b.cards.length) return false;
  const sa = a.cards.slice().sort().join(",");
  const sb = b.cards.slice().sort().join(",");
  return sa === sb;
}

let deckLoadoutOpen = false;

function renderDeckLoadoutBox() {
  const box = $("db-loadout-box");
  if (!box || !CONFIG || !CONFIG.heroes) return;
  const unlocked = new Set((META && META.profile && META.profile.unlocked_heroes) || ["tanya"]);
  const activeHero = getActiveHeroId("endless");
  const activeAllies = getActiveAllies(activeHero);
  const alliesMeta = (META && META.allies) || {};
  const heroObj = CONFIG.heroes[activeHero] || CONFIG.hero;
  const heroUlt = heroObj.ult || {};
  const uNames = (heroObj.unique_cards || []).map((c) => c.name).join(", ");
  const allyNames = activeAllies.map((aid) => ((CONFIG.allies && CONFIG.allies[aid] && CONFIG.allies[aid].name) || aid)).join(", ");

  let html = `
    <div class="loadout-collapse-bar">
      <div class="loadout-summary-txt">
        <b>Отряд:</b> ${escHtml(heroObj.name)} + ${escHtml(allyNames || "—")}
      </div>
      <button type="button" id="btn-toggle-loadout" class="btn-small">
        ${deckLoadoutOpen ? "Свернуть ▲" : "Сменить ГГ / Напарников ▼"}
      </button>
    </div>
    <div class="muted loadout-uniques">Ульта ГГ — <b>${escHtml(heroUlt.name || "—")}</b>: ${escHtml(heroUlt.desc || "")} · Готова при 100% Ярости. Выбранный герой играет и в сюжете, и в Бесконечности; история рассказана от лица Тани.</div>
  `;
  if (deckLoadoutOpen) {
    html += `<div class="loadout-row"><span class="loadout-lbl">Главный герой:</span><div class="loadout-hero-grid">`;
    Object.values(CONFIG.heroes).forEach((h) => {
      const isUnl = unlocked.has(h.id);
      const isAct = h.id === activeHero;
      html += `<button type="button" class="loadout-unit-card ${isAct ? "is-active" : ""} ${!isUnl ? "is-locked" : ""}" data-lhero="${h.id}" ${!isUnl ? "disabled" : ""}>
        <img src="${escHtml(h.avatar)}" alt="" />
        <div class="loadout-unit-meta">
          <strong>${escHtml(h.name)}</strong>
          <span>${isAct ? "Выбран" : isUnl ? "Доступен" : "Закрыт"}</span>
        </div>
      </button>`;
    });
    html += `</div></div><div class="loadout-row"><span class="loadout-lbl">Напарники (выбери 2 · XP получают только выбранные):</span><div class="loadout-ally-grid">`;
    Object.values(CONFIG.allies || {}).forEach((al) => {
      if (al.id === activeHero) return;
      const isSel = activeAllies.includes(al.id);
      const alMeta = alliesMeta[al.id] || {};
      const alLv = alMeta.level || 1;
      const alXp = Number(alMeta.xp) || 0;
      const alNext = Number(alMeta.xp_next) || 0;
      const xpTxt = alNext > 0 ? ` · ${alXp}/${alNext} XP` : "";
      html += `<button type="button" class="loadout-unit-card ${isSel ? "is-active" : ""}" data-lally="${al.id}">
        <img src="${escHtml(al.avatar)}" alt="" />
        <div class="loadout-unit-meta">
          <strong>${escHtml(al.name)}</strong>
          <span>Ур.${alLv}${xpTxt}${isSel ? " · В отряде" : ""}</span>
        </div>
        <span class="loadout-ally-info" data-ally-info="${al.id}" title="Скиллы и условия">?</span>
      </button>`;
    });
    html += `</div></div><div class="muted loadout-uniques">Уник. карты ГГ: <b>${escHtml(uNames || "—")}</b> · Пассивка: ${escHtml((heroObj.passive && heroObj.passive.desc) || "")}</div>`;
  }
  box.innerHTML = html;
  const tog = $("btn-toggle-loadout");
  if (tog) {
    tog.onclick = () => {
      sfx("click");
      deckLoadoutOpen = !deckLoadoutOpen;
      renderDeckLoadoutBox();
    };
  }

  const saveLoadout = async (newHero, newAllies) => {
    if (!META || !META.profile) return;
    const res = await metaApiPost("/api/game/meta/loadout", { hero_id: newHero, allies: newAllies });
    if (res && res.ok) {
      META.profile = res.profile;
      META.allies = res.allies || META.allies;
      renderDeckBuilder();
    }
  };
  if (typeof box.querySelectorAll === "function") {
    box.querySelectorAll("[data-lhero]").forEach((b) => {
      b.onclick = () => {
        sfx("click");
        const nh = b.dataset.lhero;
        const na = getActiveAllies(nh);
        saveLoadout(nh, na);
      };
    });
    box.querySelectorAll("[data-ally-info]").forEach((infoEl) => {
      infoEl.onclick = (ev) => {
        if (ev && ev.stopPropagation) ev.stopPropagation();
        sfx("click");
        if (typeof openAllyModal === "function") openAllyModal(infoEl.dataset.allyInfo, true);
      };
    });
    box.querySelectorAll("[data-lally]").forEach((b) => {
      b.onclick = () => {
        sfx("click");
        const aid = b.dataset.lally;
        let na = activeAllies.slice();
        if (na.includes(aid)) {
          if (na.length <= 1) return;
          na = na.filter((x) => x !== aid);
        } else {
          if (na.length >= 2) na.shift();
          na.push(aid);
        }
        saveLoadout(activeHero, na);
      };
    });
  }
}

function renderDeckPresets() {
  const tpBtn = $("btn-toggle-presets");
  const tpBody = $("db-presets-body");
  if (tpBtn && tpBody && !tpBtn._wired) {
    tpBtn._wired = true;
    tpBtn.onclick = () => {
      sfx("click");
      const hidden = tpBody.classList.toggle("hidden");
      tpBtn.textContent = hidden ? "Пресеты ▼" : "Свернуть ▲";
    };
  }
  const listEl = $("db-presets-list");
  const saveBtn = $("btn-db-save-preset");
  // Keep the button clickable: saveCurrentDeckAsPreset() explains what is missing
  // (9/10 cards, empty name, 5/5 presets) instead of a silent disabled button.
  if (saveBtn) saveBtn.disabled = false;
  if (!listEl) return;
  const presets = loadDeckPresets();
  listEl.innerHTML = "";
  if (!presets.length) {
    const empty = document.createElement("span");
    empty.className = "muted";
    empty.style.fontSize = "11.5px";
    empty.textContent = "Нет сохранённых колод (макс. 5). Собери 10 карт и назови колоду.";
    listEl.appendChild(empty);
    return;
  }
  presets.forEach((p, idx) => {
    const chip = document.createElement("div");
    chip.className = `db-preset-chip ${isSameDeckObj(workingDeck, p) ? "active" : ""}`;
    const loadBtn = document.createElement("button");
    loadBtn.type = "button";
    loadBtn.className = "db-preset-load";
    loadBtn.textContent = p.extraLegendary ? `${p.name} [+2]` : p.legendary ? `${p.name} [+ЛЕГ]` : p.name;
    loadBtn.onclick = () => {
      sfx("cardSelect");
      workingDeck = { cards: p.cards.slice(), legendary: p.legendary || null, extraLegendary: p.extraLegendary || null };
      saveCustomDeck(workingDeck);
      renderDeckBuilder();
      showDeckPresetHint(`Колода «${p.name}» выбрана!`);
    };
    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "db-preset-del";
    delBtn.title = "Удалить колоду";
    delBtn.textContent = "×";
    delBtn.onclick = (e) => {
      if (e && e.stopPropagation) e.stopPropagation();
      sfx("cardCancel");
      const next = loadDeckPresets().filter((_, i) => i !== idx);
      saveDeckPresets(next);
      renderDeckPresets();
    };
    chip.appendChild(loadBtn);
    chip.appendChild(delBtn);
    listEl.appendChild(chip);
  });
}

function saveCurrentDeckAsPreset() {
  if (!workingDeck || workingDeck.cards.length !== 10) {
    sfx("cardCancel");
    showDeckPresetHint("Сначала выбери ровно 10 обычных карт!");
    return;
  }
  const input = $("db-preset-name");
  const rawName = (input ? input.value : "").trim().slice(0, 20);
  if (!rawName) {
    sfx("cardCancel");
    showDeckPresetHint("Введи название колоды (например: Сюжет, Ивент)!");
    return;
  }
  const presets = loadDeckPresets();
  const existingIdx = presets.findIndex((p) => p.name.toLowerCase() === rawName.toLowerCase());
  const norm = normalizeCustomDeck(workingDeck);
  const entry = {
    name: rawName,
    cards: norm.cards,
    legendary: norm.legendary,
    extraLegendary: norm.extraLegendary
  };
  if (existingIdx >= 0) {
    presets[existingIdx] = entry;
  } else if (presets.length >= 5) {
    sfx("cardCancel");
    showDeckPresetHint("Максимум 5 колод! Удали одну, чтобы сохранить новую.");
    return;
  } else {
    presets.push(entry);
  }
  saveDeckPresets(presets);
  saveCustomDeck(workingDeck);
  if (input) input.value = "";
  sfx("cardSelect");
  renderDeckPresets();
  showDeckPresetHint(`Колода «${rawName}» сохранена!`);
}

const RARITY_RU = { common: "ОБЫЧНАЯ", rare: "РЕДКАЯ", epic: "ЭПИЧЕСКАЯ", legendary: "ЛЕГЕНДАРНАЯ" };

function matchesDeckFilter(card, filterKey) {
  const isLeg = card.rarity === "legendary";
  if (filterKey === "all") return true;
  if (filterKey === "legendary") return isLeg;
  if (isLeg) return false;
  const types = {
    attack: ["attack"],
    defense: ["defense"],
    toxic: ["toxic", "debuff"],
    control: ["control"],
    tactic: ["tactic"],
    support: ["support", "heal"],
    summon: ["summon"]
  };
  const list = types[filterKey];
  return list ? list.includes(card.type) : card.type === filterKey;
}

function renderDeckBuilder() {
  if (!CONFIG || !CONFIG.cards) return;
  if (!workingDeck || !Array.isArray(workingDeck.cards)) {
    const loaded = loadCustomDeck();
    workingDeck = { cards: loaded.cards.slice(), legendary: loaded.legendary || null, extraLegendary: loaded.extraLegendary || null };
  }
  if (workingDeck.extraLegendary && !getExtraLegendarySlots()) workingDeck.extraLegendary = null;
  const list = $("deckbuilder-list");
  if (!list) return;
  list.innerHTML = "";

  const filterBtns = document.querySelectorAll("#db-filters .db-filter-btn");
  filterBtns.forEach((fbtn) => {
    const fk = fbtn.dataset.filter || "all";
    fbtn.classList.toggle("active", fk === dbFilter);
    fbtn.onclick = () => {
      sfx("click");
      dbFilter = fk;
      renderDeckBuilder();
    };
  });

  if ($("db-count-badge")) $("db-count-badge").textContent = `Обычные: ${workingDeck.cards.length} / 10`;
  const legMax = 1 + getExtraLegendarySlots();
  const legCount = (workingDeck.legendary ? 1 : 0) + (workingDeck.extraLegendary ? 1 : 0);
  if ($("db-leg-badge")) $("db-leg-badge").textContent = `Легенда: ${legCount} / ${legMax}`;
  renderDeckLoadoutBox();
  renderDeckPresets();

  const showAllBtn = $("btn-db-show-all");
  if (showAllBtn) {
    showAllBtn.classList.toggle("active", dbShowAll);
    showAllBtn.textContent = dbShowAll ? "Только мои" : "Все 68 карт";
    showAllBtn.onclick = () => {
      sfx("click");
      dbShowAll = !dbShowAll;
      renderDeckBuilder();
    };
  }

  const allCards = Object.values(CONFIG.cards).slice().sort((a, b) => {
    const ao = isCardOwned(a.id) ? 0 : 1;
    const bo = isCardOwned(b.id) ? 0 : 1;
    if (ao !== bo) return ao - bo;
    const al = a.rarity === "legendary" ? 0 : 1;
    const bl = b.rarity === "legendary" ? 0 : 1;
    if (al !== bl) return al - bl;
    return (a.cost || 0) - (b.cost || 0);
  }).filter((c) => matchesDeckFilter(c, dbFilter) && (dbShowAll || isCardOwned(c.id)));

  allCards.forEach((c) => {
    const owned = isCardOwned(c.id);
    const isLeg = c.rarity === "legendary";
    const rarityCls = `rarity-${c.rarity || "common"}`;
    const cardLvl = getCardLevel(c.id);
    const maxLvlCls = cardLvl >= 10 ? "lvl-max" : "";
    const pickedCount = isLeg
      ? ((workingDeck.legendary === c.id || workingDeck.extraLegendary === c.id) ? 1 : 0)
      : workingDeck.cards.filter((id) => id === c.id).length;

    const wrap = document.createElement("div");
    wrap.className = `db-card ${rarityCls} ${maxLvlCls} ${pickedCount > 0 ? "is-picked" : ""} ${isLeg ? "is-legendary" : ""} ${owned ? "" : "is-unowned"}`;
    const badge = pickedCount > 0 ? ` [${pickedCount}]` : "";

    if (!owned) {
      wrap.innerHTML = `
        <div class="db-card-head">
          <img src="${c.art}" onerror="this.src='/game/assets/card_back.jpg'" alt="" />
          <div style="flex:1">
            <div class="db-card-title">${escHtml(c.name)} (${c.cost} ОД) <span class="muted">· ${RARITY_RU[c.rarity] || RARITY_RU.common}</span></div>
            <div class="muted">${escHtml(c.short_desc)}</div>
          </div>
        </div>
        <div class="db-card-desc">${escHtml(c.desc)}</div>
        <div class="muted" style="font-size:11px;margin-top:4px;">НЕ ОТКРЫТА · Магазин / Кейсы</div>
      `;
      listEl.appendChild(wrap);
      return;
    }

    if (isLeg) {
      const legHead = document.createElement("div");
      legHead.className = "db-card-head";
      legHead.innerHTML = `
        <img src="${c.art}" onerror="this.src='/game/assets/card_back.jpg'" alt="" />
        <div style="flex:1">
          <div class="db-card-title" title="ОД — стоимость карты">${escHtml(c.name)}${badge} (${c.cost} ОД) <span class="muted">· ЛЕГЕНДАРНАЯ</span></div>
          <div class="muted">${escHtml(c.short_desc)}</div>
        </div>
      `;
      const legDesc = document.createElement("div");
      legDesc.className = "db-card-desc";
      legDesc.textContent = c.desc;
      const legCtrls = document.createElement("div");
      legCtrls.className = "db-card-controls";
      const legBtn = document.createElement("button");
      legBtn.type = "button";
      legBtn.className = "db-step-btn db-leg-toggle";
      legBtn.textContent = pickedCount > 0 ? "УБРАТЬ" : "ВЫБРАТЬ";
      legCtrls.appendChild(legBtn);
      wrap.appendChild(legHead);
      wrap.appendChild(legDesc);
      wrap.appendChild(legCtrls);

      const toggleLeg = () => {
        if (workingDeck.legendary === c.id) {
          workingDeck.legendary = workingDeck.extraLegendary || null;
          workingDeck.extraLegendary = null;
          sfx("cardCancel");
        } else if (workingDeck.extraLegendary === c.id) {
          workingDeck.extraLegendary = null;
          sfx("cardCancel");
        } else if (!workingDeck.legendary) {
          workingDeck.legendary = c.id;
          sfx("cardSelect");
        } else if (getExtraLegendarySlots() && !workingDeck.extraLegendary) {
          workingDeck.extraLegendary = c.id;
          sfx("cardSelect");
        } else {
          workingDeck.legendary = c.id;
          sfx("cardSelect");
        }
        if (workingDeck.cards.length === 10) saveCustomDeck(workingDeck);
        renderDeckBuilder();
      };
      legBtn.onclick = (e) => { if (e && e.stopPropagation) e.stopPropagation(); toggleLeg(); };
      wrap.onclick = toggleLeg;
    } else {
      const maxCop = cardMaxCopies(c);
      const head = document.createElement("div");
      head.className = "db-card-head";
      head.innerHTML = `
        <img src="${c.art}" onerror="this.src='/game/assets/card_back.jpg'" alt="" />
        <div style="flex:1">
          <div class="db-card-title" title="ОД — стоимость карты">${escHtml(c.name)}${badge} (${c.cost} ОД)${maxCop === 1 ? ' <span class="muted">· Уник. 1 копия</span>' : ""}</div>
          <div class="muted">${escHtml(c.short_desc)}</div>
        </div>
      `;
      const descEl = document.createElement("div");
      descEl.className = "db-card-desc";
      descEl.textContent = c.desc;

      const ctrls = document.createElement("div");
      ctrls.className = "db-card-controls";
      const subBtn = document.createElement("button");
      subBtn.type = "button";
      subBtn.className = "db-step-btn";
      subBtn.textContent = "-";
      subBtn.disabled = pickedCount <= 0;
      const countPill = document.createElement("span");
      countPill.className = "db-count-pill";
      countPill.textContent = `x${pickedCount}`;
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "db-step-btn";
      addBtn.textContent = "+";
      addBtn.disabled = workingDeck.cards.length >= 10 || pickedCount >= maxCop;
      ctrls.appendChild(subBtn);
      ctrls.appendChild(countPill);
      ctrls.appendChild(addBtn);

      wrap.appendChild(head);
      wrap.appendChild(descEl);
      wrap.appendChild(ctrls);

      const addCopy = () => {
        if (workingDeck.cards.length >= 10) {
          sfx("cardCancel");
          return;
        }
        if (workingDeck.cards.filter((id) => id === c.id).length >= maxCop) {
          sfx("cardCancel");
          showDeckPresetHint(maxCop === 1 ? "Карта с КД: макс. 1 копия" : "Максимум 2 копии");
          return;
        }
        workingDeck.cards.push(c.id);
        sfx("cardSelect");
        if (workingDeck.cards.length === 10) saveCustomDeck(workingDeck);
        renderDeckBuilder();
      };
      const subCopy = () => {
        const idx = workingDeck.cards.lastIndexOf(c.id);
        if (idx === -1) {
          sfx("cardCancel");
          return;
        }
        workingDeck.cards.splice(idx, 1);
        sfx("cardCancel");
        if (workingDeck.cards.length === 10) saveCustomDeck(workingDeck);
        renderDeckBuilder();
      };
      subBtn.onclick = (e) => { if (e && e.stopPropagation) e.stopPropagation(); subCopy(); };
      addBtn.onclick = (e) => { if (e && e.stopPropagation) e.stopPropagation(); addCopy(); };
      wrap.onclick = addCopy;
    }
    list.appendChild(wrap);
  });
}


// --- HARDMODE (волна D): ступени сюжетки и множители статов ---
// tier живёт в window.HARDMODE_TIER, чтобы его читал хук старта/сабмита.
let HARDMODE_TIER = 0;
window.HARDMODE_TIER = 0;

function hardmodeCfg() {
  return (CONFIG && CONFIG.hardmode) || null;
}

function hardmodeMaxTier() {
  const hm = hardmodeCfg();
  return hm ? Number(hm.max_tier) || 0 : 0;
}

// Лучшая ПОЛНОСТЬЮ пройденная ступень (из stats профиля, -1 = ещё ни одна).
function hardmodeBestTier() {
  const st = (META && META.profile && META.profile.stats) || {};
  const raw = st.hardmode_best_tier;
  return raw === undefined || raw === null || !Number.isFinite(Number(raw)) ? -1 : Number(raw);
}

// Пройденное — свободно, следующая — открыта, дальше закрыто.
function hardmodeUnlockedTier() {
  return Math.max(0, Math.min(hardmodeMaxTier(), hardmodeBestTier() + 1));
}

function hardmodeTierRow(tier) {
  const hm = hardmodeCfg();
  const tiers = (hm && hm.tiers) || [];
  return tiers[tier] || null;
}

function hardmodeTierLabel(tier) {
  const row = hardmodeTierRow(tier);
  return row ? row.label : (Number(tier) > 0 ? `+${tier}` : "Обычный");
}

// Пересобирает CONFIG.bosses из чистого снимка и применяет статы ступени.
// Вызывать ДО startNewRun: startEncounter берёт CONFIG.bosses напрямую.
function applyHardmodeToConfig(tier) {
  if (!CONFIG || !Array.isArray(CONFIG.bosses)) return;
  const t = Math.max(0, Math.min(hardmodeMaxTier(), Number(tier) || 0));
  if (!CONFIG._hmBase) CONFIG._hmBase = JSON.stringify(CONFIG.bosses);
  CONFIG.bosses = JSON.parse(CONFIG._hmBase);
  HARDMODE_TIER = t;
  window.HARDMODE_TIER = t;
  CONFIG.hardmode_tier = t;
  if (!t) return;
  const row = hardmodeTierRow(t) || {};
  const hp = Number(row.hp_mult) || 1;
  const dmg = Number(row.dmg_mult) || 1;
  const mods = ((hardmodeCfg() || {}).modifiers || [])
    .filter((m) => Number(m.tier) <= t)
    .map((m) => ({ id: m.id, val: m.val, label: m.label, desc: m.desc }));
  // Бейдж сложности в бою: battle.js рисует любые b.mechanics как чипы.
  const tierChip = {
    id: "hardmode_tier",
    val: t,
    label: `Сложность ${row.label || "+" + t} · HP ×${hp}`,
    desc: `Хардмод сюжетки: HP врагов ×${hp}, урон ×${dmg}, очки ×${row.score_mult || 1}.`,
  };
  const scaleMove = (mv) => {
    if (!mv) return;
    // Блок не множим — как _apply_enemy_override (он масштабирует HP, урон и щит фазы 2).
    if (mv.dmg > 0) mv.dmg = Math.max(1, Math.round(mv.dmg * dmg));
  };
  const scaleSummon = (s) => {
    if (!s) return;
    if (s.hp > 0) s.hp = Math.max(1, Math.round(s.hp * hp));
    if (s.atk > 0) s.atk = Math.max(1, Math.round(s.atk * dmg));
  };
  const scaleSummons = (arr) => { if (Array.isArray(arr)) arr.forEach(scaleSummon); };
  const scaleEnemy = (e) => {
    if (!e) return;
    e.max_hp = Math.max(1, Math.round((e.max_hp || 0) * hp));
    (e.moves || []).forEach(scaleMove);
    scaleSummons(e.startSummons);
    if (e.phase2) {
      if (e.phase2.shield > 0) e.phase2.shield = Math.round(e.phase2.shield * hp);
      scaleMove(e.phase2.extra_move);
      if (e.phase2.summon) scaleSummon(e.phase2.summon);
      scaleSummons(e.phase2.summons);
    }
    if (mods.length) e.mechanics = (e.mechanics || []).concat([{ ...tierChip }], mods.map((m) => ({ ...m })));
  };
  CONFIG.bosses.forEach((b) => {
    scaleEnemy(b);
    (b.creeps || []).forEach(scaleEnemy);
  });
}

function startStoryRunAtTier(tier, act = 1) {
  applyHardmodeToConfig(tier);
  if (typeof startNewRun === "function") startNewRun(false, "story", act === 2 ? 8 : 0);
}
