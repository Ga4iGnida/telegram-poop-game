// Module: raid.js
let newRunArmedUntil = 0;

function startNewRun(forceTut = false, mode = "story", startStage = 0) {
  if (!CONFIG) return;
  if (CONFIG.admin_settings && CONFIG.admin_settings.maintenance && !PLAYER.is_admin && !PLAYER.is_tester) return;
  // Native confirm is unreliable in Telegram iOS WebView (it can return false
  // without showing anything). Require a deliberate second tap instead.
  const hasSavedStory = typeof loadSavedRun === "function" && Boolean(loadSavedRun());
  const hasSavedRaid = typeof loadRaidSavedRun === "function" && Boolean(loadRaidSavedRun());
  if (!forceTut && (hasSavedStory || hasSavedRaid) && Date.now() > newRunArmedUntil) {
    newRunArmedUntil = Date.now() + 5000;
    if (typeof showToast === "function") {
      showToast("Есть сохранённый забег. Нажми ещё раз, чтобы начать новый.");
    }
    return;
  }
  newRunArmedUntil = 0;
  clearSavedRun();
  // хардмод — только сюжетка: сбрасываем ступень, чтобы не текла в рейд/бесконечный
  if (mode !== "story" && typeof applyHardmodeToConfig === "function") applyHardmodeToConfig(0);
  window.GameSFX.click();
  const heroId = typeof getActiveHeroId === "function" ? getActiveHeroId(mode) : "tanya";
  const heroObj = typeof getActiveHeroObj === "function" ? getActiveHeroObj(mode) : CONFIG.hero;
  const activeAllies = typeof getActiveAllies === "function" ? getActiveAllies(heroId) : ["liza", "rita"];
  const starterDeck = getStartingDeckList(forceTut, mode === "story" ? heroId : null);
  if (!forceTut && heroObj && Array.isArray(heroObj.unique_cards)) {
    heroObj.unique_cards.forEach((uc) => starterDeck.push(uc.id));
  }
  if (!forceTut && CONFIG && CONFIG.cards) {
    const hasLeg = starterDeck.some((cid) => CONFIG.cards[cid] && CONFIG.cards[cid].rarity === "legendary");
    if (!hasLeg) {
      const ownedLeg = Object.keys((META && META.cards) || {}).find((cid) => CONFIG.cards[cid] && CONFIG.cards[cid].rarity === "legendary");
      const fallbackLeg = Object.values(CONFIG.cards).find((c) => c && c.rarity === "legendary");
      const legId = ownedLeg || (fallbackLeg && fallbackLeg.id);
      if (legId) starterDeck.push(legId);
    }
  }
  const cardLevels = {};
  const metaCards = (!forceTut && META && META.cards) || {};
  starterDeck.forEach((cid) => {
    const def = CONFIG.cards && CONFIG.cards[cid];
    const maxLv = Math.min(10, (def && def.levels && def.levels.length) || 1);
    cardLevels[cid] = Math.max(1, Math.min(maxLv, Number(metaCards[cid]) || 1));
  });

  const tStats = (META && META.talents && META.talents.computed_stats) || {};
  const baseHp = Math.round((heroObj.max_hp + (tStats.max_hp || 0)) * (1 + (tStats.max_hp_pct || 0)));
  const t1Energy = (heroObj.passive && heroObj.passive.turn1_energy ? heroObj.passive.turn1_energy : 0) + Math.round(tStats.turn1_energy || 0);
  const alliesState = {};
  const ruslanCdCut = (heroObj && heroObj.id === "ruslan") ? 1 : 0;
  activeAllies.forEach((aid) => {
    const aCfg = CONFIG.allies[aid] || {};
    alliesState[aid] = { cd: Math.max(0, (aCfg.initial_cd ?? 1) - ruslanCdCut - Math.round(T("ally_cd_reduce"))), uses: 0, ultReady: false };
  });

  state = {
    runId: Date.now(),
    mode,
    heroId,
    activeAllies,
    endlessWave: 1,
    stageIndex: 0,
    waveIndex: 0,
    score: 0,
    actScore: 0,
    totalTurns: 0,
    totalDamage: 0, battleLog: [], battleLogTotal: 0,
    forceTutorial: forceTut === true,
    deck: starterDeck,
    cardLevels,
    cardCooldowns: {},
    costMods: {},
    synergiesTriggered: 0,
    summonsSpawned: 0,
    enemySummons: [],
    pendingReward: null,
    hero: {
      hp: baseHp,
      maxHp: baseHp,
      block: Math.round(tStats.turn_block || 0),
      energy: heroObj.energy_per_turn + t1Energy,
      maxEnergy: heroObj.energy_per_turn,
      rage: 0,
      reflectTurns: 0,
      poison: 0,
      burn: 0,
      vulnerableTurns: 0,
      depressionTurns: 0,
      cardTax: 0,
      healCut: false,
      energyPenaltyNext: 0,
      handPenaltyNext: 0,
      combo: 0,
      critBuffTurns: 0,
      critNextBonus: 0,
      berserkReady: false,
      synergy: { toxic: 0, attack: 0, guard: 0 },
      passiveUsed: false
    },
    allies: alliesState,
    boss: null,
    drawPile: [],
    hand: [],
    discardPile: [],
    lockedCardIdx: -1,
    battleTurn: 0,
    busy: false
  };
  state.endless = null;
  // Case files are already server-backed through story_stage_clears; applying
  // their archive bonus here keeps it a readable meta layer, not a second save.
  // HP is a run-wide bonus; block/energy are re-applied at every encounter below.
  if (typeof getArchiveBonuses === "function") {
    const archive = getArchiveBonuses();
    state.archive = archive;
    if (archive.closed > 0) {
      state.hero.maxHp += archive.hp;
      state.hero.hp += archive.hp;
    }
    state.hero.archiveCrit = archive.crit;
  }
  // Snapshot the achievement condition before battle XP can level allies up.
  state.starterLv1 = typeof isStarterLv1Run === "function" ? isStarterLv1Run() : false;
  if (typeof trackEvent === "function") trackEvent("run_start", { mode, stage: Number(startStage) || 0 });

  if (mode === "endless") startEndlessRun();
  else startEncounter(Math.max(0, Math.min(11, Number(startStage) || 0)), 0);
}

function getRaidBracket(curHp, maxHp) {
  const m = Math.max(1, maxHp || 500000);
  const c = Math.max(0, Math.min(m, curHp ?? m));
  if (c <= 0) return 19;
  return Math.min(19, Math.floor((m - c) / Math.max(1, m * 0.05)));
}

function getPlayerKentOrder() {
  if (RAID_PARTICIPANT && Array.isArray(RAID_PARTICIPANT.kent_order) && RAID_PARTICIPANT.kent_order.length >= 19) {
    return RAID_PARTICIPANT.kent_order.slice();
  }
  const uid = (PLAYER && PLAYER.user_id) ? PLAYER.user_id : "guest";
  const key = `tanya_raid_kent_order_${uid}`;
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length >= 19) return parsed;
    }
  } catch (_) {}
  const out = [];
  for (let i = 0; i < 4; i++) out.push(...shuffle([0, 1, 2, 3, 4]));
  try { localStorage.setItem(key, JSON.stringify(out)); } catch (_) {}
  return out;
}

function getRaidPhase(hp, maxHp, rev) {
  const ev = rev || (CONFIG && CONFIG.raid_event);
  const phases = (ev && ev.boss && ev.boss.phases) || [];
  const pct = (hp / Math.max(1, maxHp)) * 100;
  return phases.find((p) => pct > p.min_pct && pct <= p.max_pct) || phases[phases.length - 1] || phases[0];
}

async function refreshRaidStateFromServer() {
  if (typeof fetch !== "function") return;
  try {
    const resp = await fetch("/api/game/raid/state", { headers: authHeaders() });
    const d = await resp.json();
    if (d && d.ok) {
      if (d.raid) RAID_STATE = d.raid;
      if (d.participant) RAID_PARTICIPANT = d.participant;
      if (d.leaderboard) RAID_LEADERBOARD = d.leaderboard;
      if (d.meta_rewards && state && state.raid && !runFinished) {
        state.raid.gainedXp = (state.raid.gainedXp || 0) + (d.meta_rewards.gained_xp || 0);
        state.raid.gainedTugriki = (state.raid.gainedTugriki || 0) + (d.meta_rewards.gained_tugriki || 0);
      }
      renderRaidMenuBanner();
      return d;
    }
  } catch (_) {}
  return null;
}

let raidFeedTimer = null;
let lastRaidFeedSeq = 0;
let raidFeedInFlight = false;
let raidFeedFailStreak = 0;
let raidFeedAbort = null;
let raidFeedEnabled = false;

function abortRaidFeedRequest() {
  if (!raidFeedAbort) return;
  try { raidFeedAbort.abort(); } catch (_) {}
  raidFeedAbort = null;
}

function getBossMechVal(b, id) {
  if (!b) return null;
  if (b.mechanic && b.mechanic.id === id) return b.mechanic.val ?? true;
  if (Array.isArray(b.mechanics)) {
    const found = b.mechanics.find((m) => m.id === id);
    if (found) return found.val ?? true;
  }
  return null;
}

function tryStunBoss(b, label = "СТАН!") {
  if (!b || b.hp <= 0) return false;
  if (b.antistun && b.stunImmuneTurns > 0) {
    spawnFloat("boss-float-layer", "АНТИ-СТАН!", "shield");
    playAnimeFX("parry", "boss-float-layer", { label: "АНТИ-СТАН!", color: "#7cc9ff" });
    return false;
  }
  if (b.stun_resist > 0 && Math.random() < b.stun_resist) {
    const compDmg = Math.min(45, 6 + Math.round((b.max_hp || b.maxHp || 100) * 0.025));
    b.hp = Math.max(0, b.hp - compDmg);
    spawnFloat("boss-float-layer", `РЕЗИСТ · -${compDmg} HP`, "dmg");
    playAnimeFX("parry", "boss-float-layer", { label: "СОПРОТИВЛЕНИЕ СТАНУ", color: "#ffcf5c" });
    return false;
  }
  b.stunned = true;
  sfx("stun");
  playAnimeFX("stun", "boss-float-layer", { label });
  return true;
}

// Зеркало серверной формулы (db/events.py: raid_pool_contribution). Меняешь тут — меняй и там.
const RAID_DAILY_CAP = 150000;
const RAID_BONUS_CAPS = { crit: 0.6, turn_block: 200 };
const RAID_BONUS_INT_STATS = ["max_hp", "energy", "turn_block", "lifesteal", "on_hit_poison", "ally_cd_reduce"];

function raidPoolContribution(totalDamage) {
  const d = Math.max(0, Number(totalDamage) || 0);
  return Math.round(Math.min(d, RAID_DAILY_CAP) + 0.05 * Math.max(0, d - RAID_DAILY_CAP));
}

function computeRaidBonuses(history) {
  const out = {
    max_hp: 0, dmg_pct: 0, crit: 0, energy: 0, turn_block: 0,
    lifesteal: 0, on_hit_poison: 0, ally_cd_reduce: 0, rage_mult: 0, ult_mult: 0,
  };
  const defs = {};
  ((CONFIG && CONFIG.raid_event && CONFIG.raid_event.roulette_bonuses) || []).forEach((b) => { if (b && b.id) defs[b.id] = b; });
  const repeats = {};
  (history || []).forEach((bid) => {
    const def = defs[bid];
    if (!def || !def.stat) return;
    const n = repeats[bid] || 0;
    repeats[bid] = n + 1;
    out[def.stat] = (out[def.stat] || 0) + (Number(def.val) || 0) * Math.pow(0.5, n);
  });
  RAID_BONUS_INT_STATS.forEach((s) => { out[s] = Math.floor((out[s] || 0) + 0.5); });
  Object.keys(RAID_BONUS_CAPS).forEach((s) => { out[s] = Math.min(out[s] || 0, RAID_BONUS_CAPS[s]); });
  return out;
}

// Единая точка чтения рейд-бонуса: капы действуют даже на устаревший/сохранённый стейт.
function getRaidBonus(stat) {
  const b = (state && state.mode === "raid" && state.raid && state.raid.bonuses) ? state.raid.bonuses : null;
  if (!b) return 0;
  const val = Number(b[stat]) || 0;
  const cap = RAID_BONUS_CAPS[stat];
  return cap === undefined ? val : Math.min(val, cap);
}

function getRaidDailyHintText() {
  const srvD = Math.max(0, (RAID_PARTICIPANT && RAID_PARTICIPANT.today_damage) || 0);
  const pending = Math.max(0, (state && state.raid && state.raid.pendingDailyDamage) || 0);
  const dToday = srvD + pending;
  const contribution = raidPoolContribution(dToday);
  const overCap = dToday > RAID_DAILY_CAP ? " · сверх лимита ×0.05" : "";
  return `В пул сегодня (UTC+7): +${contribution.toLocaleString("ru-RU")} из ${dToday.toLocaleString("ru-RU")}${overCap}`;
}

function countActiveRaidBonuses() {
  if (!state || !state.raid) return 0;
  const histLen = (state.raid.rouletteHistory || []).length;
  const itemsLen = (state.items || []).length;
  const upgLen = Object.values(state.cardLevels || {}).filter((lv) => lv > 1).length;
  return histLen + itemsLen + upgLen;
}

function openRaidBonusesModal() {
  const modal = $("modal-raid-bonuses");
  const box = $("raid-bonuses-content");
  if (!modal || !box || !state || state.mode !== "raid" || !state.raid) return;
  const r = state.raid;
  const rb = r.bonuses || {};
  if ($("raid-bonuses-cap-note")) {
    $("raid-bonuses-cap-note").textContent = `${getRaidDailyHintText()} · Кентов: ${r.kentsKilled || 0}/19 · Рулеток: ${(r.rouletteHistory || []).length}`;
  }

  const statItems = [
    ["Макс. HP", rb.max_hp > 0 ? `+${rb.max_hp}` : "0", rb.max_hp > 0],
    ["Урон карт", rb.dmg_pct > 0 ? `+${Math.round(rb.dmg_pct * 100)}%` : "0%", rb.dmg_pct > 0],
    ["Шанс крита", rb.crit > 0 ? `+${Math.round(rb.crit * 100)}%` : "0%", rb.crit > 0],
    ["Энергия/ход", rb.energy > 0 ? `+${rb.energy} ОД` : "0", rb.energy > 0],
    ["Щит в ход", rb.turn_block > 0 ? `+${rb.turn_block}` : "0", rb.turn_block > 0],
    ["Вампиризм", rb.lifesteal > 0 ? `+${rb.lifesteal} HP` : "0", rb.lifesteal > 0],
    ["Яд на атаке", rb.on_hit_poison > 0 ? `+${rb.on_hit_poison}` : "0", rb.on_hit_poison > 0],
    ["КД подруг", rb.ally_cd_reduce > 0 ? `-${rb.ally_cd_reduce} х.` : "0", rb.ally_cd_reduce > 0],
    ["Ярость", rb.rage_mult > 0 ? `+${Math.round(rb.rage_mult * 100)}%` : "0%", rb.rage_mult > 0],
    ["Мощь ульты", rb.ult_mult > 0 ? `+${Math.round(rb.ult_mult * 100)}%` : "0%", rb.ult_mult > 0],
    ["Без подруг", r.allyIdleDmgPct > 0 ? `+${r.allyIdleDmgPct}%` : "0%", r.allyIdleDmgPct > 0],
  ];

  const rouletteCfg = (CONFIG && CONFIG.raid_event && CONFIG.raid_event.roulette_bonuses) || [];
  const nameMap = {};
  rouletteCfg.forEach((b) => { nameMap[b.id] = b.name; });
  const spinCounts = {};
  (r.rouletteHistory || []).forEach((bid) => { spinCounts[bid] = (spinCounts[bid] || 0) + 1; });
  const spinChips = Object.entries(spinCounts).map(([bid, cnt]) => {
    const nm = escHtml(nameMap[bid] || bid);
    return `<span class="bonus-card-pill is-lvl">${nm}${cnt > 1 ? ` x${cnt}` : ""}</span>`;
  });

  const upgChips = Object.entries(state.cardLevels || {})
    .filter(([cid, lv]) => lv > 1 && CONFIG.cards && CONFIG.cards[cid])
    .map(([cid, lv]) => `<span class="bonus-card-pill is-lvl">${escHtml(CONFIG.cards[cid].name)} +${lv - 1}</span>`);

  const itemPool = (CONFIG && Array.isArray(CONFIG.items)) ? CONFIG.items : [];
  const itemCounts = {};
  (state.items || []).forEach((it) => {
    const id = typeof it === "string" ? it : (it && it.id);
    if (id) itemCounts[id] = (itemCounts[id] || 0) + 1;
  });
  const itemPills = Object.entries(itemCounts).map(([id, cnt]) => {
    const def = itemPool.find((x) => x.id === id) || { id, name: id, desc: "" };
    const art = def.art || `/game/assets/items/item_${id}.webp`;
    return `<span class="raid-bonus-item-pill" title="${escHtml(def.desc || "")}">
      <img src="${escHtml(art)}" onerror="this.style.display='none'" alt="" />
      <span><b>${escHtml(def.name)}</b>${cnt > 1 ? ` x${cnt}` : ""}</span>
    </span>`;
  });

  box.innerHTML = `
    <div>
      <div class="bonus-section-title">АКТИВНЫЕ СТАТЫ (СОХРАНЕНЫ В ПРОФИЛЕ)</div>
      <div class="bonus-stat-grid">
        ${statItems.map(([k, v, on]) => `<div class="bonus-stat-pill ${on ? "is-active" : ""}"><span>${escHtml(k)}</span><strong>${escHtml(v)}</strong></div>`).join("")}
      </div>
    </div>
    <div>
      <div class="bonus-section-title">РУЛЕТКА (${(r.rouletteHistory || []).length}/${r.kentsKilled || 0})</div>
      <div class="bonus-chips-wrap">${spinChips.length ? spinChips.join("") : '<span class="muted">Пока нет баффов рулетки.</span>'}</div>
    </div>
    <div>
      <div class="bonus-section-title">ПРОКАЧКА КАРТ (${upgChips.length})</div>
      <div class="bonus-chips-wrap">${upgChips.length ? upgChips.join("") : '<span class="muted">Карты ещё не улучшались.</span>'}</div>
    </div>
    <div>
      <div class="bonus-section-title">ПРЕДМЕТЫ ЗАХОДА (${(state.items || []).length})</div>
      <div class="bonus-chips-wrap">${itemPills.length ? itemPills.join("") : '<span class="muted">Предметы ещё не выбраны.</span>'}</div>
    </div>
  `;
  modal.classList.remove("hidden");
}

function postRaidHitToFeed(dmg, { isCrit = false, isUlt = false, cardName = "" } = {}) {
  if (!TOKEN || !dmg || dmg <= 0 || typeof fetch !== "function") return;
  try {
    fetch("/api/game/raid/hit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: TOKEN, dmg: Math.round(dmg), is_crit: !!isCrit, is_ult: !!isUlt, card_name: cardName || "" })
    }).catch(() => {});
  } catch (_) {}
}

function playLiveRaiderHitAnim(hit) {
  const layer = $("boss-live-hit-layer");
  if (!layer || !hit) return;
  const node = document.createElement("div");
  node.className = `live-raider-hit ${hit.is_crit || hit.is_ult ? "is-crit" : ""}`;
  const uid = Math.max(0, parseInt(hit.user_id, 10) || 0);
  const noAvaMap = (typeof window !== "undefined" && window.__raidNoAva) || null;
  const isKnownNoAva = !uid || !!(noAvaMap && noAvaMap[uid]);
  const fallbackLabel = `ID ${uid}`;
  const shownName = isKnownNoAva ? fallbackLabel : (hit.display_name || fallbackLabel);
  const fallbackAva = "/game/assets/icons/icon_sword.png";
  const cachedAva = (!isKnownNoAva && TOKEN && typeof getCachedAvatarBlob === "function") ? getCachedAvatarBlob(uid) : null;
  const imgSrc = isKnownNoAva ? fallbackAva : (typeof cachedAva === "string" ? cachedAva : fallbackAva);
  const imgCls = `live-raider-avatar${isKnownNoAva ? " is-fallback" : ""}`;
  node.innerHTML = `
    <img class="${imgCls}" src="${imgSrc}" ${!isKnownNoAva && TOKEN ? `data-avatar-uid="${uid}" data-avatar-fallback="${fallbackAva}" data-avatar-raid-fail="1"` : ""} alt="" />
    <div class="live-raider-slash"></div>
    <div class="live-raider-meta">
      <span class="live-raider-name">${escHtml(shownName)}</span>
      <strong>-${Number(hit.dmg || 0).toLocaleString("ru-RU")}${hit.is_crit ? " КРИТ!" : (hit.is_ult ? " УЛЬТА!" : "")}</strong>
    </div>
  `;
  layer.appendChild(node);
  if (typeof hydrateAvatarBlobs === "function") hydrateAvatarBlobs(node);
  shakeBoss();
  setTimeout(() => { if (typeof node.remove === "function") node.remove(); }, VIS(1380));
}

async function pollRaidFeed() {
  if (raidFeedInFlight) return false;
  if (!state || state.mode !== "raid" || typeof fetch !== "function") return false;
  if (state.raid && state.raid.isSolo) return false;
  if (document.hidden) return false;
  raidFeedInFlight = true;
  const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
  if (ac) raidFeedAbort = ac;
  const tid = ac ? setTimeout(() => { try { ac.abort(); } catch (_) {} }, 8000) : null;
  try {
    const q = `since=${encodeURIComponent(String(lastRaidFeedSeq || 0))}`;
    const resp = await fetch(`/api/game/raid/feed?${q}`, {
      headers: authHeaders(),
      ...(ac ? { signal: ac.signal } : {}),
    });
    if (!resp.ok) throw new Error(`feed HTTP ${resp.status}`);
    const d = await resp.json();
    if (!d || !d.ok) {
      raidFeedFailStreak += 1;
      return false;
    }
    if (typeof d.latest_seq === "number" && d.latest_seq > lastRaidFeedSeq) {
      lastRaidFeedSeq = d.latest_seq;
    }
    if (d.raid) {
      RAID_STATE = d.raid;
      renderRaidMenuBanner();
      if (state && state.mode === "raid" && state.boss && !state.boss.isKent) {
        const srvHp = Math.max(0, d.raid.current_hp ?? state.boss.hp);
        const srvMax = Math.max(1, d.raid.max_hp || state.boss.max_hp || 500000);
        state.boss.hp = Math.min(state.boss.hp, srvHp);
        state.boss.max_hp = srvMax;
        state.boss.maxHp = srvMax;
        const bPct = Math.max(0, Math.min(100, (state.boss.hp / state.boss.max_hp) * 100));
        if ($("boss-hp-fill")) $("boss-hp-fill").style.width = `${bPct}%`;
        if ($("boss-hp-text")) $("boss-hp-text").textContent = `${Math.max(0, Math.round(Number(state.boss.hp) || 0))} / ${Math.max(1, Math.round(Number(state.boss.max_hp) || 1))}`;
      }
    }
    const hits = Array.isArray(d.hits) ? d.hits.slice(-4) : [];
    if (state && state.mode === "raid" && state.boss && !state.boss.isKent && hits.length) {
      hits.forEach((h, idx) => {
        setTimeout(() => playLiveRaiderHitAnim(h), idx * VIS(360));
      });
    }
    raidFeedFailStreak = 0;
    return true;
  } catch (_) {
    if (!(ac && ac.signal.aborted)) raidFeedFailStreak += 1;
    return false;
  } finally {
    if (tid) clearTimeout(tid);
    raidFeedInFlight = false;
    if (raidFeedAbort === ac) raidFeedAbort = null;
  }
}

function scheduleRaidFeedPoll(delay) {
  if (raidFeedTimer) clearTimeout(raidFeedTimer);
  raidFeedTimer = setTimeout(async () => {
    raidFeedTimer = null;
    if (!raidFeedEnabled || !state || state.mode !== "raid" || (state.raid && state.raid.isSolo)) return;
    if (document.hidden) return;
    await pollRaidFeed();
    if (!raidFeedEnabled) return;
    // 2.6s → 5.2 → 10.4 → 20.8 → 41.6s max; успешный опрос сбрасывает backoff.
    scheduleRaidFeedPoll(2600 * Math.pow(2, Math.min(4, raidFeedFailStreak)));
  }, delay);
}

function startRaidFeedPolling() {
  stopRaidFeedPolling();
  if (state && state.raid && state.raid.isSolo) return;
  raidFeedEnabled = true;
  raidFeedFailStreak = 0;
  scheduleRaidFeedPoll(2600);
}

function stopRaidFeedPolling() {
  raidFeedEnabled = false;
  if (raidFeedTimer) {
    clearTimeout(raidFeedTimer);
    raidFeedTimer = null;
  }
  abortRaidFeedRequest();
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      if (raidFeedTimer) {
        clearTimeout(raidFeedTimer);
        raidFeedTimer = null;
      }
      abortRaidFeedRequest();
    } else if (raidFeedEnabled && !raidFeedTimer) {
      scheduleRaidFeedPoll(600);
    }
  });
}

function syncBossRaidPhaseUI(b) {
  if (!b || b.isKent) return;
  const solo = !!(state && state.raid && state.raid.isSolo);
  if (!solo && !RAID_STATE) return;
  const rev = (solo && state.raid.eventCfg) || (CONFIG && CONFIG.raid_event) || {};
  const maxHp = solo ? Math.max(1, state.raid.soloCfg.hp) : Math.max(1, RAID_STATE.max_hp || 500000);
  const curHp = solo ? Math.max(0, Math.min(maxHp, state.raid.soloHp ?? maxHp)) : Math.max(0, RAID_STATE.current_hp ?? maxHp);
  const curPh = getRaidPhase(curHp, maxHp, rev);
  if (curPh && curPh.phase !== b.phaseNum) {
    b.phaseNum = curPh.phase;
    b.stage = curPh.phase;
    b.phaseTurn = 0;
    if (solo) state.raid.phaseIndex = curPh.phase;
    if (curPh.art) {
      b.art = curPh.art;
      b.avatar = curPh.art;
    }
    b.subtitle = curPh.name;
    b.mechanic_desc = curPh.mech;
    b.mechanics = Array.isArray(curPh.mechanics) ? curPh.mechanics.slice() : [];
    b.barks = Array.isArray(curPh.barks) ? curPh.barks.slice() : [];
    b.moves = curPh.moves;
    b.moveIndex = 0;
    pickNextBossMove();
    applyBossPhaseMechanics(b);
    logMsg(`${b.name} перешёл в ${curPh.name}!`);
    if (solo) postSoloCheckpoint({ boss_hp: state.raid.soloHp, phase_index: curPh.phase });
    else enqueueRaidStoryUpTo(curPh.phase);
  }
}

function applyRaidBossDamage(actualDmg, hitOpts = {}) {
  if (!state || state.mode !== "raid" || !state.raid || !state.boss || state.boss.isKent || actualDmg <= 0) return;
  const prevRun = state.raid.runDamage || 0;
  const nextRun = prevRun + actualDmg;
  state.raid.runDamage = nextRun;
  if (state.raid.isSolo) {
    state.raid.soloHp = Math.max(0, (state.raid.soloHp || 0) - actualDmg);
    state.boss.hp = state.raid.soloHp;
    syncBossRaidPhaseUI(state.boss);
    return;
  }
  // Локальная модель вклада = серверная: пул теряет разницу f(D) на дневной сумме D.
  const srvD = Math.max(0, (RAID_PARTICIPANT && RAID_PARTICIPANT.today_damage) || 0);
  const pending = Math.max(0, state.raid.pendingDailyDamage || 0);
  const worldDmg = Math.max(0, raidPoolContribution(srvD + pending + actualDmg) - raidPoolContribution(srvD + pending));
  state.raid.pendingDailyDamage = pending + actualDmg;
  if (worldDmg > 0) {
    state.boss.hp = Math.max(0, state.boss.hp - worldDmg);
    RAID_STATE.current_hp = Math.max(0, (RAID_STATE.current_hp ?? state.boss.maxHp) - worldDmg);
    syncBossRaidPhaseUI(state.boss);
  }
  postRaidHitToFeed(actualDmg, hitOpts);
}

function applyBossDamageAndSync(b, dmg, hitOpts = {}) {
  const amount = Math.max(0, Math.round(Number(dmg) || 0));
  if (!b || amount <= 0) return;
  state.totalDamage = Math.round(Number(state.totalDamage) || 0) + amount;
  if (state.mode === "raid" && state.raid && !b.isKent) {
    applyRaidBossDamage(amount, hitOpts);
  } else {
    b.hp = Math.max(0, Math.round(Number(b.hp) || 0) - amount);
  }
}

let raidSyncInFlight = null;

async function saveRaidRouletteSpinToServer(bonusId) {
  if (!TOKEN || !bonusId || typeof fetch !== "function") return;
  if (raidSyncInFlight) {
    try { await raidSyncInFlight; } catch (_) {}
  }
  try {
    const resp = await fetch("/api/game/raid/roulette", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: TOKEN,
        bonus_id: bonusId,
        card_levels: state ? state.cardLevels : {},
        extra_cards: (state && state.raid && state.raid.extraCards) || []
      })
    });
    const d = await resp.json();
    if (d && d.ok && d.participant) {
      RAID_PARTICIPANT = d.participant;
    }
  } catch (_) {}
}

function syncRaidToServer(runFinished = false, runWon = false, battleWon = false, enemyKind = "") {
  const p = _doSyncRaidToServer(runFinished, runWon, battleWon, enemyKind).finally(() => {
    if (raidSyncInFlight === p) raidSyncInFlight = null;
  });
  raidSyncInFlight = p;
  return p;
}

async function _doSyncRaidToServer(runFinished = false, runWon = false, battleWon = false, enemyKind = "") {
  if (!state || state.mode !== "raid" || !state.raid || !TOKEN) return;
  if (state.raid.isSolo) return;
  // сервер требует run_id и по нему отличает продолжение забега от нового
  if (!state.runId) state.runId = Date.now();
  try {
    const syncInit = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: TOKEN,
        run_id: state.runId,
        battle_id: (typeof COMBAT_CAPTURE !== "undefined" && COMBAT_CAPTURE && COMBAT_CAPTURE.battleId) || state.serverBattleId || "",
        run_damage: state.raid.runDamage || 0,
        kents_killed: state.raid.kentsKilled || 0,
        unlocked_pct: Math.max(0, 100 - (state.raid.kentsKilled || 0) * 5),
        run_finished: !!runFinished,
        run_won: !!runWon,
        battle_won: !!battleWon,
        enemy_kind: enemyKind,
        card_levels: state.cardLevels || {},
        extra_cards: state.raid.extraCards || []
      })
    };
    const resp = await (typeof fetchWithTimeout === "function"
      ? fetchWithTimeout("/api/game/raid/sync", syncInit, 6000)
      : fetch("/api/game/raid/sync", syncInit));
    const d = await resp.json();
    if (d && d.ok) {
      if (state && state.raid) state.raid.pendingDailyDamage = 0;
      if (d.raid) RAID_STATE = d.raid;
      if (d.leaderboard) RAID_LEADERBOARD = d.leaderboard;
      if (d.participant) RAID_PARTICIPANT = d.participant;
      else if (typeof d.best_run_damage === "number") {
        RAID_PARTICIPANT = { ...(RAID_PARTICIPANT || {}), best_run_damage: d.best_run_damage };
      }
      if (d.meta_rewards && state && state.raid && !runFinished) {
        state.raid.gainedXp = (state.raid.gainedXp || 0) + (d.meta_rewards.gained_xp || 0);
        state.raid.gainedTugriki = (state.raid.gainedTugriki || 0) + (d.meta_rewards.gained_tugriki || 0);
      }
      if (d.ally_rewards) {
        if (META && d.ally_rewards.allies) META.allies = d.ally_rewards.allies;
        const allyXp = Number(d.ally_rewards.xp) || 0;
        if (allyXp > 0 && state && state.raid) {
          state.raid.allyXpGained = (state.raid.allyXpGained || 0) + allyXp;
          logMsg(`Напарники: +${allyXp} XP за победу.`);
        }
      }
      renderRaidMenuBanner();
      return d;
    }
  } catch (_) {}
  return null;
}

async function startRaidRun() {
  if (!CONFIG || !CONFIG.raid_event) return;
  if (CONFIG.admin_settings && CONFIG.admin_settings.maintenance && !PLAYER.is_admin && !PLAYER.is_tester) return;
  await refreshRaidStateFromServer();
  if (RAID_STATE && RAID_STATE.active === false) {
    logMsg("Ивент сейчас отключён.");
    return;
  }
  if (RAID_STATE && (RAID_STATE.current_hp ?? 1) <= 0) {
    window.GameSFX.win();
    showRaidVictoryWithEpilogue();
    return;
  }
  clearSavedRun();
  window.GameSFX.click();
  const prog = (RAID_PARTICIPANT && RAID_PARTICIPANT.raid_progress) || {};
  // Рейд всегда за Артёма, независимо от разблокировки героя
  const heroId = "artem";
  const heroObj = (CONFIG.heroes && CONFIG.heroes.artem) || CONFIG.hero;
  const raidAllies = typeof getActiveAllies === "function" ? getActiveAllies(heroId) : ["liza", "rita"];
  const savedExtraCards = Array.isArray(prog.extra_cards) ? prog.extra_cards.filter((c) => CONFIG.cards && CONFIG.cards[c]) : [];
  const starterDeck = [...getStartingDeckList(false), ...savedExtraCards];
  (heroObj.unique_cards || []).forEach((uc) => {
    if (uc && uc.id && !starterDeck.includes(uc.id)) starterDeck.push(uc.id);
  });
  const cardLevels = {};
  const metaCards = (META && META.cards) || {};
  starterDeck.forEach((cid) => {
    const def = CONFIG.cards && CONFIG.cards[cid];
    const maxLv = Math.min(10, (def && def.levels && def.levels.length) || 1);
    cardLevels[cid] = Math.max(1, Math.min(maxLv, Number(metaCards[cid]) || 1));
  });
  const baseBonuses = {
    max_hp: 0, dmg_pct: 0, crit: 0, energy: 0, turn_block: 0,
    lifesteal: 0, on_hit_poison: 0, ally_cd_reduce: 0, rage_mult: 0, ult_mult: 0,
    ...(prog.bonuses || {})
  };
  const rouletteHistory = Array.isArray(prog.roulette_history) ? prog.roulette_history.slice() : [];
  const heroMaxHp = heroObj.max_hp + (baseBonuses.max_hp || 0);
  const maxHp = Math.max(1, RAID_STATE.max_hp || 500000);
  const curHp = Math.max(0, RAID_STATE.current_hp ?? maxHp);
  const globalBracket = getRaidBracket(curHp, maxHp);
  const dbKents = (RAID_PARTICIPANT && RAID_PARTICIPANT.kents_killed) || 0;
  const alliesState = {};
  raidAllies.forEach((aid) => {
    const aCfg = CONFIG.allies[aid] || {};
    alliesState[aid] = { cd: Math.max(0, (aCfg.initial_cd ?? 1) - Math.round(T("ally_cd_reduce"))), uses: 0, ultReady: false };
  });

  state = {
    runId: Date.now(),
    mode: "raid",
    heroId,
    activeAllies: raidAllies,
    endlessWave: 1,
    stageIndex: 0,
    waveIndex: 0,
    score: 0,
    actScore: 0,
    totalTurns: 0,
    totalDamage: 0, battleLog: [], battleLogTotal: 0,
    forceTutorial: false,
    deck: starterDeck,
    cardLevels,
    cardCooldowns: {},
    costMods: {},
    synergiesTriggered: 0,
    summonsSpawned: 0,
    enemySummons: [],
    raid: {
      runDamage: 0,
      pendingDailyDamage: 0,
      kentsKilled: dbKents,
      kentOrder: getPlayerKentOrder(),
      turnsOnVlad: 0,
      caughtUpMode: dbKents >= globalBracket,
      afterRewardTarget: "resume_vlad",
      _endAction: null,
      ritaUses: 0,
      allyIdleDmgPct: 0,
      allyUsedThisTurn: {},
      rouletteHistory,
      extraCards: savedExtraCards.slice(),
      seenStory: Array.isArray(prog.seen_story) ? prog.seen_story.slice() : [],
      bonuses: baseBonuses
    },
    hero: {
      hp: heroMaxHp,
      maxHp: heroMaxHp,
      block: 0,
      energy: heroObj.energy_per_turn,
      maxEnergy: heroObj.energy_per_turn,
      rage: 0,
      reflectTurns: 0,
      poison: 0,
      burn: 0,
      vulnerableTurns: 0,
      depressionTurns: 0,
      cardTax: 0,
      healCut: false,
      energyPenaltyNext: 0,
      handPenaltyNext: 0,
      combo: 0,
      critBuffTurns: 0,
      critNextBonus: 0,
      berserkReady: false,
      synergy: { toxic: 0, attack: 0, guard: 0 },
      passiveUsed: false
    },
    allies: alliesState,
    boss: null,
    drawPile: [],
    hand: [],
    discardPile: [],
    lockedCardIdx: -1,
    battleTurn: 0,
    busy: false
  };
  startRaidEncounter(dbKents < globalBracket);
  startRaidFeedPolling();
  if (RAID_PARTICIPANT && RAID_PARTICIPANT.trimmed_roulettes > 0) {
    logMsg(`Рулетка: лишние баффы (${RAID_PARTICIPANT.trimmed_roulettes}) сняты — осталось по числу убитых кентов.`);
  }
  const targetStoryPhase = (dbKents < globalBracket) ? 0 : getRaidPhase(curHp, maxHp).phase;
  const missingSpins = Math.max(0, dbKents - rouletteHistory.length);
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
        enqueueRaidStoryUpTo(targetStoryPhase, () => openRaidTutorialIfFirst());
      }
    });
  } else {
    enqueueRaidStoryUpTo(targetStoryPhase, () => openRaidTutorialIfFirst());
  }
}

function startSoloRaidRun(eventId, runData) {
  if (!CONFIG) return;
  const eventsList = Array.isArray(CONFIG.raid_events) ? CONFIG.raid_events : (CONFIG.raid_event ? [CONFIG.raid_event] : []);
  const eventCfg = eventsList.find((e) => e && e.id === eventId) || CONFIG.raid_event;
  const soloCfg = (eventCfg && eventCfg.solo_config) || {};
  if (!eventCfg || !soloCfg.hp) return;
  clearSavedRun();
  window.GameSFX.click();
  runData = runData || {};
  const heroObj = (CONFIG.heroes && CONFIG.heroes.artem) || CONFIG.hero;
  const soloAllies = typeof getActiveAllies === "function" ? getActiveAllies("artem") : ["liza", "rita"];
  const starterDeck = getStartingDeckList(false);
  (heroObj.unique_cards || []).forEach((uc) => { if (uc && uc.id && !starterDeck.includes(uc.id)) starterDeck.push(uc.id); });
  const cardLevels = {};
  const metaCards = (META && META.cards) || {};
  starterDeck.forEach((cid) => {
    const def = CONFIG.cards && CONFIG.cards[cid];
    const maxLv = Math.min(10, (def && def.levels && def.levels.length) || 1);
    cardLevels[cid] = Math.max(1, Math.min(maxLv, Number(metaCards[cid]) || 1));
  });
  const kents = eventCfg.kents || [];
  const kentCount = Math.min(kents.length, Number(soloCfg.kent_count) || kents.length);
  const kentsKilled = Math.max(0, Math.min(kentCount, Number(runData.kents_killed) || 0));
  let soloHp = Number(runData.boss_hp);
  if (!Number.isFinite(soloHp) || soloHp <= 0) {
    const savedPhase = Number(runData.phase_index) || 0;
    const ph = savedPhase > 0 ? (eventCfg.boss.phases || []).find((p) => p.phase === savedPhase) : null;
    soloHp = ph ? Math.ceil((ph.max_pct / 100) * Number(soloCfg.hp)) : Number(soloCfg.hp);
  }
  const alliesState = {};
  soloAllies.forEach((aid) => {
    const aCfg = CONFIG.allies[aid] || {};
    alliesState[aid] = { cd: Math.max(0, (aCfg.initial_cd ?? 1) - Math.round(T("ally_cd_reduce"))), uses: 0, ultReady: false };
  });
  const heroMaxHp = heroObj.max_hp;
  // null/0 от сервера = свежий забег, а не «1 HP»: Number(null) === 0.
  const savedHeroHp = Number(runData.hero_hp);
  state = {
    runId: Date.now(),
    mode: "raid",
    heroId: "artem",
    activeAllies: soloAllies,
    endlessWave: 1,
    stageIndex: 0,
    waveIndex: 0,
    score: 0,
    actScore: 0,
    totalTurns: 0,
    totalDamage: 0, battleLog: [], battleLogTotal: 0,
    forceTutorial: false,
    deck: starterDeck,
    cardLevels,
    cardCooldowns: {},
    costMods: {},
    synergiesTriggered: 0,
    summonsSpawned: 0,
    enemySummons: [],
    items: Array.isArray(runData.items) ? runData.items.filter((it) => CONFIG.items && CONFIG.items.some((d) => d && d.id === it)) : [],
    raid: {
      isSolo: true,
      eventId: eventCfg.id,
      eventCfg,
      soloCfg,
      soloHp,
      runDamage: 0,
      kentsKilled,
      phaseIndex: Number(runData.phase_index) || 0,
      kentOrder: [],
      turnsOnVlad: 0,
      caughtUpMode: false,
      afterRewardTarget: "kent",
      _endAction: null,
      ritaUses: 0,
      allyIdleDmgPct: 0,
      allyUsedThisTurn: {},
      rouletteHistory: [],
      extraCards: [],
      seenStory: [],
      bonuses: { max_hp: 0, dmg_pct: 0, crit: 0, energy: 0, turn_block: 0, lifesteal: 0, on_hit_poison: 0, ally_cd_reduce: 0, rage_mult: 0, ult_mult: 0 }
    },
    hero: {
      hp: Number.isFinite(savedHeroHp) && savedHeroHp > 0 ? Math.max(1, Math.min(heroMaxHp, savedHeroHp)) : heroMaxHp,
      maxHp: heroMaxHp,
      block: 0,
      energy: heroObj.energy_per_turn,
      maxEnergy: heroObj.energy_per_turn,
      rage: 0,
      reflectTurns: 0,
      poison: 0,
      burn: 0,
      vulnerableTurns: 0,
      depressionTurns: 0,
      cardTax: 0,
      healCut: false,
      energyPenaltyNext: 0,
      handPenaltyNext: 0,
      combo: 0,
      critBuffTurns: 0,
      critNextBonus: 0,
      berserkReady: false,
      synergy: { toxic: 0, attack: 0, guard: 0 },
      passiveUsed: false,
      pohuism: 0
    },
    allies: alliesState,
    boss: null,
    drawPile: [],
    hand: [],
    discardPile: [],
    lockedCardIdx: -1,
    battleTurn: 0,
    busy: false
  };
  startRaidEncounter(kentsKilled < kentCount);
}

async function postSoloCheckpoint({ boss_hp = null, phase_index = null, battleWon = false, enemyKind = "" } = {}) {
  if (!state || !state.raid || !state.raid.isSolo || !TOKEN || typeof fetch !== "function") return;
  const r = state.raid;
  const pi = phase_index != null
    ? phase_index
    : ((state.boss && !state.boss.isKent) ? (state.boss.phaseNum || 1) : (r.phaseIndex || 0));
  try {
    const resp = await fetch("/api/game/raid/solo/progress", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: TOKEN,
        run_id: state.runId,
        battle_id: (typeof COMBAT_CAPTURE !== "undefined" && COMBAT_CAPTURE && COMBAT_CAPTURE.battleId) || state.serverBattleId || "",
        event_id: r.eventId,
        kents_killed: r.kentsKilled || 0,
        phase_index: pi,
        boss_hp,
        battle_won: !!battleWon,
        enemy_kind: enemyKind,
        hero_hp: state.hero ? state.hero.hp : null,
        items: state.items || []
      })
    });
    const d = await resp.json();
    if (d && d.ok && d.ally_rewards) {
      if (META && d.ally_rewards.allies) META.allies = d.ally_rewards.allies;
      const allyXp = Number(d.ally_rewards.xp) || 0;
      if (allyXp > 0) logMsg(`Напарники: +${allyXp} XP за победу.`);
    }
  } catch (_) {}
}

function getRaidTutKey() {
  const uid = (PLAYER && PLAYER.user_id) ? PLAYER.user_id : "guest";
  return `tanya_raid_tut_seen_${uid}`;
}

function getRaidStorySeenKey() {
  const uid = (PLAYER && PLAYER.user_id) ? PLAYER.user_id : "guest";
  return `tanya_raid_story_seen_${uid}`;
}

function getRaidStorySeenSet() {
  const out = new Set();
  try {
    const raw = localStorage.getItem(getRaidStorySeenKey());
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) arr.forEach((x) => { if (x) out.add(String(x)); });
    }
  } catch (_) {}
  const srv = RAID_PARTICIPANT && RAID_PARTICIPANT.raid_progress && RAID_PARTICIPANT.raid_progress.seen_story;
  if (Array.isArray(srv)) srv.forEach((x) => { if (x) out.add(String(x)); });
  if (state && state.raid && Array.isArray(state.raid.seenStory)) {
    state.raid.seenStory.forEach((x) => { if (x) out.add(String(x)); });
  }
  return out;
}

function markRaidStorySeen(key) {
  if (!key) return;
  const seen = getRaidStorySeenSet();
  seen.add(key);
  const list = Array.from(seen);
  if (state && state.raid) state.raid.seenStory = list;
  if (RAID_PARTICIPANT) {
    if (!RAID_PARTICIPANT.raid_progress) RAID_PARTICIPANT.raid_progress = {};
    RAID_PARTICIPANT.raid_progress.seen_story = list;
  }
  try {
    localStorage.setItem(getRaidStorySeenKey(), JSON.stringify(list));
  } catch (_) {}
  if (TOKEN && typeof fetch === "function") {
    fetch("/api/game/raid/roulette", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: TOKEN, bonus_id: "", seen_story: list })
    }).catch(() => {});
  }
}

function enqueueRaidStoryUpTo(targetPhaseNum = 0, onDone = null) {
  const rev = CONFIG && CONFIG.raid_event;
  if (!rev || !rev.story) {
    if (onDone) onDone();
    return;
  }
  const order = Array.isArray(rev.story_order) && rev.story_order.length
    ? rev.story_order
    : ["intro", "phase_1", "phase_2", "phase_3", "phase_4", "phase_5"];
  const maxIdx = Math.min(order.length - 1, Math.max(0, Number(targetPhaseNum) || 0));
  const seen = getRaidStorySeenSet();
  const pending = [];
  for (let i = 0; i <= maxIdx; i++) {
    const k = order[i];
    if (k && rev.story[k] && !seen.has(k)) pending.push(k);
  }
  if (!pending.length) {
    if (onDone) onDone();
    return;
  }
  let pos = 0;
  const playNext = () => {
    if (pos >= pending.length) {
      if (onDone) onDone();
      return;
    }
    const key = pending[pos++];
    const isLast = pos >= pending.length;
    openStoryScene(rev.story[key], isLast ? "В БОЙ!" : "ДАЛЬШЕ →", () => {
      markRaidStorySeen(key);
      playNext();
    });
  };
  playNext();
}

function maybeSpawnEnemyBark(b, chance = 0.45) {
  if (!b || !Array.isArray(b.barks) || !b.barks.length) return;
  if (b._lastBarkTurn === state.battleTurn) return;
  if (Math.random() > chance) return;
  const layer = $("boss-float-layer");
  if (!layer) return;
  b._lastBarkTurn = state.battleTurn;
  const line = b.barks[Math.floor(Math.random() * b.barks.length)];
  const span = document.createElement("span");
  span.className = "float-num float-bark";
  span.textContent = `"${line}"`;
  span.style.left = "50%";
  span.style.transform = "translateX(-50%)";
  layer.appendChild(span);
  setTimeout(() => { if (typeof span.remove === "function") span.remove(); }, VIS(4250));
}

function openRaidTutorialIfFirst() {
  try {
    if (localStorage.getItem(getRaidTutKey()) === "1") return;
  } catch (_) {}
  const modal = $("modal-raid-tut");
  if (modal) modal.classList.remove("hidden");
}

function closeRaidTutorial() {
  try {
    localStorage.setItem(getRaidTutKey(), "1");
  } catch (_) {}
  const modal = $("modal-raid-tut");
  if (modal) modal.classList.add("hidden");
}

function startRaidEncounter(summonKent = false) {
  const solo = !!(state.raid && state.raid.isSolo);
  const rev = (solo && state.raid.eventCfg) || CONFIG.raid_event;
  if (!solo && !summonKent && RAID_STATE && (RAID_STATE.current_hp ?? 1) <= 0) {
    finishRun(true);
    return;
  }
  const hadPrevKent = !!(state.boss && state.boss.isKent);
  state.enemySummons = [];
  if (summonKent) {
    const kents = rev.kents || [];
    let k;
    if (solo) {
      k = kents[Math.min(kents.length - 1, state.raid.kentsKilled || 0)];
    } else {
      const order = (state.raid.kentOrder && state.raid.kentOrder.length) ? state.raid.kentOrder : getPlayerKentOrder();
      const idx = order[(state.raid.kentsKilled || 0) % order.length] % kents.length;
      k = kents[idx];
    }
    state.boss = {
      id: k.id,
      name: k.name,
      rating: k.rating,
      rating_label: k.rating_label,
      stage: 1,
      waveIndex: 0,
      isCreep: true,
      isKent: true,
      isRaidBoss: false,
      art: k.art,
      avatar: k.art,
      subtitle: `${k.rating_label} · Кент ивента`,
      mechanic_desc: k.mech,
      mechanics: Array.isArray(k.mechanics) ? k.mechanics.slice() : [],
      trait: k.desc,
      bio: k.desc,
      barks: Array.isArray(k.barks) ? k.barks.slice() : [],
      hp: k.max_hp,
      max_hp: k.max_hp,
      maxHp: k.max_hp,
      block: 0,
      poison: 0,
      burn: 0,
      weakTurns: 0,
      vulnTurns: 0,
      evadeTurns: 0,
      stunned: false,
      atkBonus: 0,
      phaseTurn: 0,
      nextDmgMult: 0,
      moves: k.moves,
      moveIndex: 0,
      nextMove: null,
      score_reward: 120
    };
  } else {
    const b = rev.boss;
    const maxHp = solo ? Math.max(1, state.raid.soloCfg.hp) : Math.max(1, RAID_STATE.max_hp || 500000);
    const curHp = solo
      ? Math.max(0, Math.min(maxHp, state.raid.soloHp ?? maxHp))
      : Math.max(0, RAID_STATE.current_hp ?? maxHp);
    const ph = getRaidPhase(curHp, maxHp, rev);
    state.raid.turnsOnVlad = 0;
    state.raid.caughtUpMode = solo ? false : (state.raid.kentsKilled || 0) >= getRaidBracket(curHp, maxHp);
    state.boss = {
      id: b.id,
      name: b.name,
      rating: b.rating ?? 20,
      rating_label: b.rating_label,
      stage: ph.phase,
      waveIndex: 0,
      isCreep: false,
      isKent: false,
      isRaidBoss: true,
      antistun: !!b.antistun,
      stunImmuneTurns: 0,
      phaseNum: ph.phase,
      phaseTurn: 0,
      nextDmgMult: 0,
      art: ph.art || b.art,
      avatar: ph.art || b.art,
      subtitle: ph.name,
      mechanic_desc: ph.mech,
      mechanics: Array.isArray(ph.mechanics) ? ph.mechanics.slice() : [],
      trait: b.bio,
      bio: b.bio,
      barks: Array.isArray(ph.barks) ? ph.barks.slice() : [],
      hp: curHp,
      max_hp: maxHp,
      maxHp: maxHp,
      block: (ph.mechanics || []).some((m) => m.id === "p1_start_shield")
        ? ((ph.mechanics.find((m) => m.id === "p1_start_shield") || {}).val || 24)
        : 0,
      poison: 0,
      burn: 0,
      weakTurns: 0,
      vulnTurns: 0,
      evadeTurns: 0,
      stunned: false,
      atkBonus: 0,
      moves: ph.moves,
      moveIndex: 0,
      nextMove: null,
      score_reward: 500
    };
  }

  if ((hadPrevKent || summonKent) && state.hero) {
    state.hero.poison = 0;
    state.hero.burn = 0;
    state.hero.vulnerableTurns = 0;
    state.hero.depressionTurns = 0;
    state.hero.cardTax = 0;
    state.hero.healCut = false;
    state.hero.energyPenaltyNext = 0;
    state.hero.handPenaltyNext = 0;
    state.hero.combo = 0;
    state.hero.critBuffTurns = 0;
    state.hero.critNextBonus = 0;
    state.hero.berserkReady = false;
    state.hero.reflectTurns = 0;
    resetHeroReviveForNewBattle();
  }
  if (state.raid) {
    state.raid.allyUsedThisTurn = {};
    state.raid._endAction = null;
  }
  state.battleTurn = 1; state.battleLog = []; state.battleLogTotal = Number(state.totalDamage) || 0;
  state.totalTurns += 1;
  state.busy = false;
  selectedHandIdx = null;
  previewingUlt = false;
  state.lockedCardIdx = -1;
  state.hero.block = state.raid.bonuses.turn_block || 0;
  state.hero.energy = state.hero.maxEnergy + (state.raid.bonuses.energy || 0);
  state.drawPile = shuffle([...state.deck]);
  state.hand = [];
  state.discardPile = [];
  drawCards(4);
  pickNextBossMove();
  $("boss-poop-stamp").classList.add("hidden");
  showScreen("battle");
  renderBattle();
  if (state.boss.isKent) applyEnemyInitialMechanics(state.boss);
  else applyBossPhaseMechanics(state.boss);
  if (summonKent) {
    logMsg(`${rev.boss.name} призвал шестёрку: ${state.boss.name}! Победи его, чтобы получить награду!`);
  } else if (solo) {
    logMsg(`СОЛО-АРХИВ: ${state.boss.name} (${state.boss.subtitle})!`);
  } else if (!state.raid.caughtUpMode) {
    const rem = Math.max(1, getRaidBracket(RAID_STATE.current_hp, RAID_STATE.max_hp) - (state.raid.kentsKilled || 0));
    logMsg(`РЕЙД: ${rev.boss.name} (${state.boss.subtitle})! Осталось непобитых кентов: ${rem} (5 ходов до следующего).`);
  } else {
    logMsg(`РЕЙД: ${rev.boss.name} (${state.boss.subtitle})!`);
  }
}

function openRaidRoulette({ catchupLeft = 0, catchupTotal = 0, onDone = null } = {}) {
  const bonuses = (CONFIG && CONFIG.raid_event && CONFIG.raid_event.roulette_bonuses) || [];
  const modal = $("roulette-modal");
  const track = $("roulette-track");
  const resBox = $("roulette-result");
  const defaultAfter = () => {
    if (RAID_STATE && (RAID_STATE.current_hp ?? 1) <= 0) {
      finishRun(true);
      return;
    }
    state.raid.afterRewardTarget = "vlad";
    openRewardScreen({ isCreep: true, name: "Кент повержен!", rating: 0 }, 0);
  };
  const finishCb = onDone || defaultAfter;
  if (!modal || !track || !bonuses.length) {
    finishCb();
    return;
  }
  if ($("roulette-tag")) {
    $("roulette-tag").textContent = catchupLeft > 0
      ? "ДОКРУТКА РУЛЕТКИ · ЗА КЕНТОВ"
      : "КЕНТ ПОВЕРЖЕН · РУЛЕТКА БОНУСОВ";
  }
  if ($("roulette-title")) {
    $("roulette-title").textContent = catchupLeft > 0
      ? `ДОКРУТКА РУЛЕТКИ (${catchupTotal - catchupLeft + 1}/${catchupTotal})`
      : "КРУТИМ БАРАБАН";
  }
  resBox.classList.add("hidden");
  track.innerHTML = "";
  track.style.transition = "none";
  track.style.transform = "translateX(0px)";

  const winIdx = 22;
  const winner = bonuses[Math.floor(Math.random() * bonuses.length)];
  for (let i = 0; i < 28; i++) {
    const b = (i === winIdx) ? winner : bonuses[Math.floor(Math.random() * bonuses.length)];
    const item = document.createElement("div");
    item.className = `roulette-item ${i === winIdx ? "is-win" : ""}`;
    item.innerHTML = `<strong>${escHtml(b.name)}</strong>`;
    track.appendChild(item);
  }

  modal.classList.remove("hidden");
  const itemW = 118;
  const targetX = -(winIdx * itemW - 110);
  setTimeout(() => {
    sfx("cardSelect");
    track.style.transition = `transform ${VIS(2400)}ms cubic-bezier(0.12, 0.85, 0.18, 1)`;
    track.style.transform = `translateX(${targetX}px)`;
  }, 40);

  setTimeout(() => {
    sfx("win");
    if (!Array.isArray(state.raid.rouletteHistory)) state.raid.rouletteHistory = [];
    state.raid.rouletteHistory.push(winner.id);
    const prevBonus = state.raid.bonuses || {};
    state.raid.bonuses = computeRaidBonuses(state.raid.rouletteHistory);
    const hpGain = (state.raid.bonuses.max_hp || 0) - (prevBonus.max_hp || 0);
    if (hpGain > 0) {
      state.hero.maxHp += hpGain;
      state.hero.hp = Math.min(state.hero.maxHp, state.hero.hp + hpGain);
    }
    saveRaidRouletteSpinToServer(winner.id);
    if ($("roulette-win-name")) $("roulette-win-name").textContent = winner.name;
    if ($("roulette-win-desc")) $("roulette-win-desc").textContent = winner.desc;
    resBox.classList.remove("hidden");
    $("btn-roulette-claim").onclick = () => {
      sfx("click");
      modal.classList.add("hidden");
      if (catchupLeft > 1) {
        openRaidRoulette({ catchupLeft: catchupLeft - 1, catchupTotal, onDone: finishCb });
      } else {
        finishCb();
      }
    };
  }, VIS(2500));
}

function storyCreepIndex(stageIdx, waveIndex, creeps) {
  const count = Array.isArray(creeps) ? creeps.length : 0;
  if (count <= 2) return waveIndex === 0 ? 0 : (waveIndex === 2 ? 1 : -1);
  const seed = `${state && state.runId ? state.runId : "run"}:${stageIdx}`;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const first = Math.abs(hash) % count;
  if (waveIndex === 0) return first;
  if (waveIndex !== 2) return -1;
  let second = Math.abs(hash + 17) % count;
  if (second === first) second = (second + 1) % count;
  return second;
}

function startEncounter(stageIdx, waveIndex = 0, eliteCfg = null) {
  if (typeof resetCombatCapture === "function") resetCombatCapture();
  const prevStageIdx = Number(state.stageIndex) || 0;
  const isEndless = state.mode === "endless";
  let stageTpl = CONFIG.bosses[stageIdx];
  let isCreep = false;
  let isElite = false;
  let creepIdx = -1;
  let tpl = stageTpl;
  const serverNode = isEndless ? state._serverEndlessNode : null;

  if (isEndless && serverNode && serverNode.boss) {
    const kind = serverNode.kind || "wave";
    isCreep = kind === "wave" || kind === "elite";
    isElite = kind === "elite";
    tpl = {
      ...serverNode.boss,
      max_hp: Math.max(10, Math.round(Number(serverNode.boss.max_hp) || 10)),
      moves: Array.isArray(serverNode.boss.moves) ? serverNode.boss.moves.map((m) => ({ ...m })) : [],
      phase2: serverNode.boss.phase2 || null,
      startSummons: Array.isArray(serverNode.start_summons) ? serverNode.start_summons.map((s) => ({ ...s })) : []
    };
    stageTpl = tpl;
    state.endlessWave = Math.max(1, Number(serverNode.wave) || state.endlessWave || 1);
  } else if (isEndless) {
    // Круг из 5 узлов (спека §8.2): kind = wave | elite | boss, сложность растёт циклами.
    const ecfg = (CONFIG && CONFIG.endless) || {};
    const e = state.endless || {};
    const cycle = Math.max(1, e.cycle || 1);
    const kind = e.kind || "wave";
    const allWaves = [];
    const allBosses = [CONFIG.bosses[0], ...(CONFIG.extra_bosses || []), ...CONFIG.bosses.slice(1)];
    CONFIG.bosses.forEach((b) => {
      (b.creeps || []).forEach((cr) => allWaves.push({ stageTpl: b, isCreep: true, tpl: cr }));
      allWaves.push({ stageTpl: b, isCreep: false, tpl: b });
    });
    const wave = state.endlessWave || 1;
    const pick = allWaves[(wave - 1) % allWaves.length];
    stageTpl = pick.stageTpl;
    isCreep = pick.isCreep;
    let base = pick.tpl;
    if (kind === "boss") {
      stageTpl = allBosses[(cycle - 1) % allBosses.length];
      isCreep = false;
      base = stageTpl;
    } else if (kind === "elite") {
      isCreep = true;
      isElite = true;
      base = pick.tpl;
    }
    const hpScale = kind === "boss" ? 1.6 + (cycle - 1) * 0.5
      : kind === "elite" ? 1.4 + (cycle - 1) * 0.45
        : 1 + (cycle - 1) * 0.35;
    const hpMul = kind === "elite" ? 0.6 : 1;
    const dmgScale = 1 + (cycle - 1) * 0.18 + (kind === "wave" ? 0 : 0.06);
    const scoreScale = 1 + (cycle - 1) * 0.25;
    tpl = {
      ...base,
      max_hp: Math.max(10, Math.round(base.max_hp * hpMul * hpScale)),
      score_reward: Math.round((base.score_reward || 60) * scoreScale),
      startSummons: Array.isArray(base.start_summons) ? base.start_summons.map((s) => ({ ...s })) : undefined,
      moves: (base.moves || []).map((m) => ({
        ...m,
        dmg: m.dmg > 0 ? Math.max(1, Math.round(m.dmg * dmgScale)) : 0,
        block: m.block > 0 ? Math.round(m.block * dmgScale) : 0
      })),
      phase2: base.phase2 ? {
        ...base.phase2,
        shield: Math.round((base.phase2.shield || 0) * dmgScale),
        extra_move: base.phase2.extra_move ? {
          ...base.phase2.extra_move,
          dmg: base.phase2.extra_move.dmg > 0 ? Math.round(base.phase2.extra_move.dmg * dmgScale) : 0,
          block: base.phase2.extra_move.block > 0 ? Math.round(base.phase2.extra_move.block * dmgScale) : 0
        } : null
      } : null
    };
    const mut = kind === "boss" ? ((ecfg.mutators || []).find((m) => m.id === e.mutator) || null) : null;
    if (mut && Array.isArray(mut.summons)) {
      tpl.startSummons = mut.summons.map((s) => ({
        ...s, id: `${s.id}_c${cycle}`, atk: (s.atk || 0) + cycle, hp: Math.round((s.hp || 1) * hpScale)
      }));
    } else if (kind === "elite") {
      tpl.startSummons = [
        { id: `endless_elite_a_${cycle}`, name: "Заводной стажёр", atk: 3 + cycle, hp: 12 + cycle * 4, tags: { taunt: 1 } },
        { id: `endless_elite_b_${cycle}`, name: "Подмастерье смены", atk: 4 + cycle, hp: 10 + cycle * 3 }
      ];
    } else if (kind === "wave" && Math.random() < 0.4) {
      tpl.startSummons = [{ id: `endless_add_${cycle}`, name: "Подмастерье смены", atk: 2 + cycle, hp: 8 + cycle * 3 }];
    }
  } else {
    // Шаги этапа: 0 — крип #1, 1 — развилка (элита А / событие Б / лагерь В), 2 — крип #2, 3 — босс.
    if (state.fork && state.fork.st !== stageIdx) state.fork = null;
    const creeps = stageTpl.creeps || [];
    creepIdx = storyCreepIndex(stageIdx, waveIndex, creeps);
    isCreep = creepIdx >= 0 || !!eliteCfg;
    if (eliteCfg) {
      isElite = true;
      tpl = {
        id: `elite_${stageTpl.id}`,
        name: eliteCfg.name || `Бригада ${stageTpl.name}`,
        subtitle: eliteCfg.subtitle || "Элита этапа",
        max_hp: Math.max(20, Math.round(stageTpl.max_hp * (eliteCfg.hp_pct || 0.5))),
        score_reward: Math.round(((creeps[1] && creeps[1].score_reward) || 80) * 1.4),
        avatar: stageTpl.avatar,
        intro: "Бригада перекрыла дорогу — просто так не пройти.",
        trait: "Элита этапа: свита из 1–2 суммонов, награда — Редкий+ предмет.",
        mechanics: Array.isArray(stageTpl.mechanics) ? stageTpl.mechanics.map((m) => ({ ...m })) : undefined,
        moves: creeps.flatMap((c) => (c.moves || []).map((m) => ({ ...m, dmg: m.dmg > 0 ? Math.max(1, Math.round(m.dmg * 0.8)) : 0 })))
      };
    } else {
      tpl = isCreep ? creeps[creepIdx] : stageTpl;
    }
  }

  // Act II starts at stage 9; reset the per-act score at the boundary so a full
  // 12-stage run does not double-count Act I points in Act II.
  if (state.mode === "story" && stageIdx >= 8 && (Number(state.stageIndex) || 0) < 8) state.actScore = 0;
  state.stageIndex = stageIdx;
  state.waveIndex = waveIndex;
  state.pendingReward = null;
  if (!state.cardCooldowns) state.cardCooldowns = {};
  if (state.raid) {
    state.raid.allyUsedThisTurn = {};
  }
  state.battleTurn = 1; state.battleLog = []; state.battleLogTotal = Number(state.totalDamage) || 0;
  state.totalTurns += 1;
  state.busy = false;
  state._firstHitUsed = false;
  state.costMods = {};
  state.cost2DiscountUsed = false;
  state._stripEnergyUsed = false;
  state._synergyRefundUsed = false;
  state.enemySummons = [];
  state.summons = [];
  selectedHandIdx = null;
  previewingUlt = false;
  state.lockedCardIdx = -1;

  // Сброс временных дебаффов между боями
  state.hero.block = Math.round(T("turn_block"));
  state.hero.atkTransfer = 0;
  state.hero.skipEnemyTurn = 0;
  state.hero.evadeTurns = 0;
  state.hero.frostTurns = 0;
  state.hero.blockRetainNext = 0;
  state.hero.poison = 0;
  state.hero.burn = 0;
  state.hero.vulnerableTurns = 0;
  state.hero.depressionTurns = 0;
  state.hero.cardTax = 0;
  state.hero.healCut = false;
  state.hero.healCutPct = 0;
  state.hero.energyPenaltyNext = 0;
  state.hero.handPenaltyNext = 0;
  state.hero.reflectTurns = 0;
  state.hero.combo = 0;
  state.hero.critBuffTurns = 0;
  state.hero.critNextBonus = 0;
  state.hero.berserkReady = false;
  state.hero.synergy = { toxic: 0, attack: 0, guard: 0 };
  // Кросс-боевые утечки: синергия с последней картой и баффы прошлого боя не должны переезжать.
  state.lastPlayedCardId = null;
  state.hero.heroDmgBuffPct = 0;
  state.hero.heroDmgBuffTurns = 0;
  if (state._riskDmgBuff) {
    state.hero.heroDmgBuffPct = Math.max(0, Number(state._riskDmgBuff.pct) || 0);
    state.hero.heroDmgBuffTurns = Math.max(0, Math.round(Number(state._riskDmgBuff.turns) || 0));
    state._riskDmgBuff = null;
  }
  state.hero.debuffImmuneTurns = 0;
  state.hero.pohuism = 0;
  resetHeroReviveForNewBattle();
  state.hero.energy = state.hero.maxEnergy;
  const heroObj = (CONFIG.heroes && CONFIG.heroes[state.heroId]) || CONFIG.hero || {};
  const t1 = (heroObj.passive && heroObj.passive.turn1_energy ? heroObj.passive.turn1_energy : 0) + Math.round(T("turn1_energy"));
  state.hero.energy += t1;
  if (Math.random() < Math.min(1, T("turn1_energy_chance"))) state.hero.energy += 1;
  const archive = state.archive || (typeof getArchiveBonuses === "function" ? getArchiveBonuses() : null);
  if (archive) {
    state.archive = archive;
    state.hero.archiveCrit = Number(archive.crit) || 0;
    state.hero.block += Number(archive.block) || 0;
    state.hero.energy += Number(archive.energy) || 0;
    if (stageIdx === 0 && waveIndex === 0 && (archive.block || archive.energy || archive.crit)) {
      const bits = [
        archive.block ? `+${archive.block} щита` : "",
        archive.energy ? `+${archive.energy} ОД` : "",
        archive.crit ? `+${Math.round(archive.crit * 100)}% крита` : "",
      ].filter(Boolean);
      logMsg(`Архив дел: ${bits.join(" · ")} на этот бой.`);
    }
  }

  Object.keys(state.allies || {}).forEach((aid) => {
    state.allies[aid].uses = 0;
    state.allies[aid].ultReady = false;
  });
  if (stageIdx > 0 && waveIndex === 0) {
    Object.keys(state.allies || {}).forEach((aid) => {
      state.allies[aid].cd = Math.max(0, (state.allies[aid].cd || 0) - 1);
    });
  } else if (stageIdx === 0 && waveIndex === 0) {
    Object.keys(state.allies || {}).forEach((aid) => {
      const aCfg = (CONFIG.allies && CONFIG.allies[aid]) || {};
      state.allies[aid].cd = Math.max(0, (aCfg.initial_cd ?? 1) - Math.round(T("ally_cd_reduce")));
    });
  }

  const creepMech = tpl.mechanic || null;
  const bossMaxHp = serverNode
    ? Math.max(10, Math.round(Number(tpl.max_hp) || 10))
    : Math.max(10, Math.round(tpl.max_hp * (1 + T("enemy_hp_mult"))));
  state.boss = {
    ...tpl,
    moves: (tpl.moves || []).map((m) => ({ ...m })),
    phase2Cfg: !isCreep && tpl.phase2 ? tpl.phase2 : null,
    mechanic: creepMech,
    isCreep,
    isElite,
    creepIdx,
    creepTotal: Array.isArray(stageTpl.creeps) ? stageTpl.creeps.length : 2,
    waveIndex,
    stage: stageTpl.stage,
    rating: stageTpl.rating,
    max_hp: bossMaxHp,
    hp: bossMaxHp,
    block: (creepMech && creepMech.id === "start_shield") ? (creepMech.val || 6) : 0,
    atkBonus: 0,
    tempAtkBonus: (creepMech && creepMech.id === "haste_turn1") ? (creepMech.val || 3) : 0,
    poison: 0,
    weakTurns: 0,
    vulnTurns: 0,
    evadeTurns: (creepMech && creepMech.id === "evade_start") ? (creepMech.val || 2) : 0,
    reflectTurns: 0,
    poisonOnHitUsed: false,
    stunned: false,
    phase2: false,
    moveIndex: 0,
    nextMove: null
  };
  // Свита элиты выходит сразу; _summonBossRef — чтобы renderBattle не сбросил суммонов.
  state._summonBossRef = state.boss;
  if (isEndless && state.endless && state.endless.kind === "boss") {
    applyEndlessMutatorToBattle(state.endless.mutator);
  }
  if (Array.isArray(tpl.startSummons)) {
    tpl.startSummons.forEach((s) => spawnEnemySummon(s));
  }
  if (eliteCfg && Array.isArray(eliteCfg.summons)) {
    eliteCfg.summons.forEach((s) => spawnEnemySummon(s));
  }

  state.drawPile = shuffle(state.deck);
  state.hand = [];
  state.discardPile = [];
  drawCards(4 + Math.max(0, Math.round(T("turn1_draw"))));
  dealAnimationNeeded = true;
  pickNextBossMove();
  if (typeof ensureCombatCapture === "function") ensureCombatCapture();

  const headerLabel = isCreep ? `${tpl.name} (${tpl.subtitle})` : `${tpl.name} (${tpl.rating}/10)`;
  logMsg(`${headerLabel}: ${tpl.intro}`);
  if (stageIdx === 8 && waveIndex === 0) {
    logMsg("АКТ I ЗАКРЫТ! Открыт АКТ II — бывшие по лору Дым'Ока.");
  }
  showScreen("battle");
  renderBattle();
  saveRunProgress();

  if (isEndless) return;

  // На кнопке "ОБУЧЕНИЕ" сразу стартует живой интерактивный разбор первого боя
  if (stageIdx === 0 && waveIndex === 0 && state.forceTutorial) {
    state.forceTutorial = false;
    openTutorial(0);
    return;
  }

  // В начале каждой волны: пролог/шестёрка -> вторая шестёрка -> выход босса этапа
  const story = CONFIG.story || {};
  let scene = null;
  if (state.mode === "story" && stageIdx === 0 && waveIndex === 0) {
    const prol = story.prologue;
    const creep1 = story.creeps && story.creeps[tpl.id];
    const intercomLines = (tpl.id === "creep_vanya_1" && story.intercom && Array.isArray(story.intercom.lines))
      ? story.intercom.lines
      : [];
    const mergedLines = [
      ...intercomLines,
      ...((prol && prol.lines) || []),
      ...((creep1 && creep1.lines) || [])
    ];
    if (mergedLines.length) {
      scene = {
        tag: (prol && prol.tag) || "ПРОЛОГ · VHS·94",
        title: (prol && prol.title) || "Сходка у Немировича 147",
        lines: mergedLines,
        intercom: intercomLines.length > 0
      };
    }
  } else if (stageIdx === 8 && waveIndex === 0) {
    const inter = story.interludes && story.interludes.act2;
    const creep1 = story.creeps && story.creeps[tpl.id];
    const merged = [
      ...((inter && inter.lines) || []),
      ...((creep1 && creep1.lines) || [])
    ];
    if (merged.length) {
      scene = {
        tag: (inter && inter.tag) || "АКТ II · МЕЖДУ КАССЕТАМИ",
        title: (inter && inter.title) || "Перемотка",
        lines: merged
      };
    }
  } else if (isCreep) {
    scene = (story.creeps && story.creeps[tpl.id]) || null;
  } else {
    scene = (story.chapters && story.chapters[stageTpl.id]) || null;
  }

  // P2: короткая реакция напарницы на победу над боссом прошлого этапа — первая строка
  // заставки следующего этапа, чтобы не открывать отдельный экран.
  if (state.mode === "story" && waveIndex === 0 && stageIdx === prevStageIdx + 1 && state.totalTurns > 0) {
    const prevBoss = CONFIG.bosses[prevStageIdx];
    const after = prevBoss && story.boss_aftermath && story.boss_aftermath[prevBoss.id];
    if (after && Array.isArray(after.lines) && after.lines.length) {
      const base = scene || {};
      scene = {
        tag: base.tag || after.tag || "ПОСЛЕ БОЯ",
        title: base.title || after.title || "Разбор полёта",
        lines: [...after.lines, ...(base.lines || [])]
      };
    }
  }

  if (scene && scene.lines && scene.lines.length) {
    openStoryScene(scene, "В БОЙ!", () => {
      if (stageIdx === 0 && waveIndex === 0 && !hasSeenTutorial()) {
        openTutorial(0);
      }
    });
  } else if (stageIdx === 0 && waveIndex === 0 && !hasSeenTutorial()) {
    openTutorial(0);
  }
}

function sortHandCards() {
  if (!state || !Array.isArray(state.hand) || uiPrefs.handSort === "none") return;
  const typeOrder = {
    attack: 0,
    toxic: 1,
    debuff: 1,
    control: 2,
    tactic: 3,
    skill: 3,
    summon: 4,
    defense: 5,
    support: 6,
    heal: 6,
    buff: 6,
  };
  const entries = state.hand.map((id, idx) => ({ id, wasLocked: idx === state.lockedCardIdx }));
  entries.sort((a, b) => {
    const ca = getCardView(a.id) || { type: "attack", cost: 0 };
    const cb = getCardView(b.id) || { type: "attack", cost: 0 };
    const costA = Number(getCardCost(ca)) || 0;
    const costB = Number(getCardCost(cb)) || 0;
    if (uiPrefs.handSort === "cost_desc") {
      if (costB !== costA) return costB - costA;
    } else if (uiPrefs.handSort === "cost_asc") {
      if (costA !== costB) return costA - costB;
    } else if (uiPrefs.handSort === "type") {
      const ta = typeOrder[ca.type] ?? 9;
      const tb = typeOrder[cb.type] ?? 9;
      if (ta !== tb) return ta - tb;
      if (costB !== costA) return costB - costA;
    }
    return String(a.id).localeCompare(String(b.id));
  });
  state.hand = entries.map((e) => e.id);
  state.lockedCardIdx = entries.findIndex((e) => e.wasLocked);
}

