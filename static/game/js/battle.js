// Module: battle.js (battle-ui)
// Этап «FINAL VISUAL POLISH» Фаза 2: множитель визуальных таймингов (×2).
// Pure helpers extracted to static/game/js/combat/combat-core.js — loaded first in index.html.

function campaignActForStage(stage) {
  const n = Math.trunc(Number(stage));
  const acts = (CONFIG && CONFIG.campaign && CONFIG.campaign.acts) || [];
  const act = acts.find((candidate) => Array.isArray(candidate.stages) && candidate.stages.includes(n));
  return act ? Number(act.id) : 1;
}

function cycleHandSort() {
  const order = ["none", "cost_desc", "cost_asc", "type"];
  const nextIdx = (order.indexOf(uiPrefs.handSort) + 1) % order.length;
  uiPrefs.handSort = order[nextIdx];
  saveUiPrefs();
  selectedHandIdx = null;
  sortHandCards();
  sfx("click");
  if (state) renderBattle();
}

function drawCards(count) {
  const drawn = [];
  for (let i = 0; i < count; i++) {
    if (state.hand.length >= 6) break;
    if (state.drawPile.length === 0) {
      if (state.discardPile.length === 0) break;
      state.drawPile = shuffle(state.discardPile, combatRandom);
      state.discardPile = [];
    }
    const cid = state.drawPile.pop();
    state.hand.push(cid);
    drawn.push(cid);
  }
  sortHandCards();
  return drawn;
}

// Read the same forced/adaptive moves as the encounter. A server snapshot
// already owns its cursor, so only local play consumes a regular move here.
function bossIntentAt(b, turn, consume = false) {
  const moves = b.moves;
  if (!moves?.length) return null;
  if (b.mechanic?.id === "adaptive") {
    const hero = state.hero;
    const id = hero.hp <= Math.max(1, hero.maxHp * 0.35) ? "taxi_home"
      : b.hp <= Math.max(1, (b.max_hp || b.maxHp) * 0.5) ? "taxi_ram"
      : hero.hp >= Math.max(1, hero.maxHp * 0.7) ? "taxi_cut" : "taxi_fare";
    const adaptive = moves.find(move => move.id === id);
    if (adaptive) return adaptive;
  }
  if (!b.isCreep && b.id === "vova" && turn <= 2) return moves[0];
  if (!b.isCreep && b.id === "nikita" && turn % 4 === 3 && moves[2]) return moves[2];
  const index = b.moveIndex || 0;
  if (consume) b.moveIndex = index + 1;
  return moves[index % moves.length];
}

function pickNextBossMove() {
  const boss = state.boss;
  if (!boss) return;
  applyEnemyInitialMechanics(boss, true);
  boss.nextMove = bossIntentAt(boss, state.battleTurn, true);
}

function movesWithCaptions(moves, local) {
  const known = [...(local?.moves || []), (local?.phase2Cfg || local?.phase2)?.extra_move];
  const names = new Map(known.filter(m => m?.id && m.name).map(m => [m.id, m.name]));
  return moves.map((m, i) => {
    const caption = m.id ? names.get(m.id) : (known[i]?.type === m.type && known[i]?.name);
    const generic = m.type === "multi" || m.type === "multi_attack" ? "Серия ударов"
      : m.heal ? "Передышка" : m.dmg ? "Удар" : m.block ? "Защита" : "Приём";
    return { ...m, name: caption || m.name || generic };
  });
}

function getHeroCritChance(extraCrit = 0, isPreview = false) {
  const h = state && state.hero;
  const b = state && state.boss;
  if (!h) return 0.08;
  const comboStacks = isPreview ? (h.combo || 0) : Math.max(0, (h.combo || 0) - 1);
  let chance = 0.08 + comboStacks * 0.04 + (h.critNextBonus || 0);
  if (h.critBuffTurns > 0) chance += (h.critBuffPct || 0.20);
  if (h.berserkReady) chance += 0.20;
  if (b && b.vulnTurns > 0) chance += 0.20;
  if (b && b.phase2 && b.phase2Cfg && b.phase2Cfg.anti_crit && b.block > 0) {
    chance -= b.phase2Cfg.anti_crit;
  }
  if (b && b.mechanic && b.mechanic.id === "anti_crit") {
    chance -= b.mechanic.val;
  }
  const p3Anti = getBossMechVal(b, "p3_anti_crit");
  if (p3Anti) chance -= Number(p3Anti);
  if (state && state.mode === "raid" && state.raid && state.raid.bonuses && state.raid.bonuses.crit) {
    chance += getRaidBonus("crit");
  }
  const hmCritDown = getBossMechVal(b, "hm_crit_resist");
  if (hmCritDown) chance -= Number(hmCritDown); // хардмод: −10% крита (мод ступени 5)
  chance += getItemEffect("crit_bonus");
  chance += T("crit");
  chance += Number(h.archiveCrit) || 0;
  if (state && (state.heroId || "tanya") === "jenya") chance += 0.15;
  chance += extraCrit;
  // Мировой рейд: кап 60% (кап рулетки A2), соло-архив не ограничиваем.
  const critCap = (state && state.mode === "raid" && state.raid && !state.raid.isSolo) ? 0.60 : 1.0;
  if ((h.critNextBonus || 0) >= 1) return critCap;
  return Math.max(0.02, Math.min(critCap, chance));
}

function getHeroDmgMultiplier(isPreview = true) {
  const h = state && state.hero;
  const b = state && state.boss;
  if (!h) return 1.0;
  const comboStacks = isPreview ? (h.combo || 0) : Math.max(0, (h.combo || 0) - 1);
  let mult = 1.0;
  if (state && state.mode === "raid" && state.raid) {
    const bonusPct = ((state.raid.bonuses && state.raid.bonuses.dmg_pct) || 0) + ((state.raid.allyIdleDmgPct || 0) / 100);
    if (bonusPct > 0) mult *= (1 + bonusPct);
  }
  mult *= (1 + Math.min(0.20, comboStacks * 0.05));
  if (h.berserkReady) mult *= 1.30;
  if (h.heroDmgBuffTurns > 0) mult *= (1 + (h.heroDmgBuffPct || 0));
  if (h.depressionTurns > 0) mult *= 0.75;
  if (b && b.vulnTurns > 0) mult *= 1.35;
  return mult;
}



function triggerSynergyCategory(cat) {
  if (!cat || !state || !state.hero || !state.boss) return;
  const key = SYNERGY_CAT_MAP[cat] || cat;
  if (key !== "toxic" && key !== "attack" && key !== "guard" && key !== "combo") return;
  const h = state.hero;
  const b = state.boss;
  if (!h.synergy) h.synergy = { toxic: 0, attack: 0, guard: 0, combo: 0 };
  h.synergy[key] = (h.synergy[key] || 0) + 1;
  if (h.synergy[key] < 3) return;
  h.synergy[key] = 0;

  if (key === "toxic") {
    if (b.hp > 0) {
      const extraP = 5;
      applyBossPoison(extraP);
      b.weakTurns = Math.max(b.weakTurns, 1);
      const sd = dealDamageToBoss(6, { pierce: true, direct: false, applyDepression: false });
      spawnFloat("boss-float-layer", `СУПЕР-ЯД +${extraP}!`, "crit");
      playAnimeFX("poison", "boss-float-layer", { label: "СУПЕР-ЯД!", color: "#a4ff54" });
      flashScreenOverlay("anime-speedlines", 500);
      sfx("poison");
      logMsg(`СИНЕРГИЯ «ЯДОВИТЫЙ КОКТЕЙЛЬ»! +${extraP} Яда, -${sd} HP сквозь броню и -35% АТК врага!`);
    }
  } else if (key === "attack") {
    h.berserkReady = true;
    h.rage = Math.min(100, h.rage + 10);
    spawnFloat("hero-float-layer", "НАТИСК +30%!", "crit");
    playAnimeFX("energy", "hero-float-layer", { label: "НАТИСК +30%!", color: "#ffcf5c" });
    flashScreenOverlay("anime-speedlines", 460);
    sfx("energy");
    logMsg("СИНЕРГИЯ «БИЙСКИЙ НАТИСК»! Следующая атака: +30% урона, +20% Крита и +10% Ярости!");
  } else if (key === "guard") {
    addHeroBlock(8);
    h.energy += 1;
    spawnFloat("hero-float-layer", "+1 ОД ОБОРОНА!", "shield");
    playAnimeFX("barrier", "hero-float-layer", { label: "ОБОРОНА +1 ОД!" });
    sfx("energy");
    logMsg("СИНЕРГИЯ «ГЛУХАЯ ОБОРОНА»! +8 Брони и +1 ОД!");
  } else if (key === "combo") {
    drawCards(1);
    dealAnimationNeeded = true;
    reduceAllyCooldowns(1);
    const liveSummons = ensureSummons().filter((s) => s.hp > 0);
    liveSummons.forEach((s) => { s.atk += 2; s.hp += 4; s.max_hp += 4; });
    if (!liveSummons.length) addHeroBlock(4);
    spawnFloat("hero-float-layer", "РЕЗЕРВ +1К!", "crit");
    playAnimeFX("energy", "hero-float-layer", { label: "РЕЗЕРВ!", color: "#7cc9ff" });
    sfx("energy");
    logMsg(`СИНЕРГИЯ «РЕЗЕРВ И КОМБО»! +1 карта, -1 КД напарницам${liveSummons.length ? " и +2/+4 суммонам" : " и +4 Щита"}!`);
  }
}







// --- Summons (spec 5.5) ---

function ensureSummons() {
  if (!state) return [];
  if (!Array.isArray(state.summons)) state.summons = [];
  return state.summons;
}

function summonTagVal(s, tag) {
  const t = s && s.tags;
  if (!t) return 0;
  if (Array.isArray(t)) return t.includes(tag) ? 1 : 0;
  if (typeof t === "string") return t === tag ? 1 : 0;
  const v = t[tag];
  return (typeof v === "number") ? v : (v ? 1 : 0);
}

// Для массивов тегов сила эффекта лежит в поле value (напр. Укурок: ["poison"], value 2).
function summonTagAmount(s, tag) {
  return summonTagVal(s, tag) ? (Number(s && s.value) || 1) : 0;
}

function spawnSummon(def) {
  if (!state || !def) return null;
  const src = (typeof def === "string")
    ? ((CONFIG && CONFIG.summons && CONFIG.summons[def]) || { id: def, name: def, atk: 0, hp: 1 })
    : def;
  const list = ensureSummons();
  state.summonsSpawned = (state.summonsSpawned || 0) + 1;
  const statsItem = getItemEffect("summon_stats");
  const bAtk = (statsItem && typeof statsItem === "object") ? (Number(statsItem.atk) || 0) : (Number(statsItem) || 0);
  const bHp = (statsItem && typeof statsItem === "object") ? (Number(statsItem.hp) || 0) : (Number(statsItem) || 0);
  const atk = Math.round((Number(src.atk) || 0) * (1 + T("summon_atk_pct") + ((state.endless && state.endless.buffs && state.endless.buffs.summon > 0) ? 0.30 : 0)));
  const hp = Math.round((Number(src.hp) || 0) * (1 + T("summon_hp_pct")));
  const armor = Math.round(T("summon_armor"));
  const copy = list.find((s) => s.id === src.id);
  if (copy) {
    copy.atk += atk;
    copy.hp += hp;
    copy.max_hp += hp;
    copy.armor = (copy.armor || 0) + armor;
    logMsg(`${copy.name} усилен копией: ${copy.atk}/${copy.hp}.`);
  } else {
    if (list.length >= 2) list.shift()._dead = true;
    list.push({
      id: src.id,
      name: src.name || src.id,
      atk: atk + bAtk,
      hp: hp + bHp,
      max_hp: hp + bHp,
      armor,
      tags: src.tags || null,
      art: src.art || null,
      deathrattle_dmg: Number(src.deathrattle_dmg) || 0,
      value: src.value || 0
    });
  }
  renderSummons();
  return list.find((s) => s.id === src.id) || null;
}

function summonDeath(s) {
  if (!s || s._dead) return;
  s._dead = true;
  if (s.deathrattle_dmg > 0 && state.boss && state.boss.hp > 0) {
    const dealt = dealDamageToBoss(s.deathrattle_dmg, { pierce: true, direct: false, canCrit: false });
    logMsg(`${s.name} погиб — предсмертный залп -${dealt} HP!`);
  }
  const energy = getItemEffect("summon_death_energy");
  if (energy > 0 && state.hero) {
    state.hero.energy += energy;
    logMsg(`«Мегафон начальника»: +${energy} ОД за смерть суммона.`);
  }
  const list = ensureSummons();
  const idx = list.indexOf(s);
  if (idx >= 0) list.splice(idx, 1);
  renderSummons();
}

function attackWithSummons(immediate = false) {  if (!state || !state.boss) return;
  if (immediate && T("summon_double_first") > 0 && ensureSummons().length) {
    attackWithSummons(false);
  }
  ensureSummons().slice().forEach((s) => {
    if (s.hp <= 0) return;
    let dealt = 0;
    if (s.atk > 0) dealt = dealDamageToBoss(s.atk, { pierce: !!summonTagVal(s, "pierce"), direct: false, canCrit: false });
    const poison = summonTagAmount(s, "poison") + (Number(T("summon_poison")) || 0);
    if (poison) applyBossPoison(poison);
    const burn = summonTagAmount(s, "burn");
    if (burn) applyBurn(state.boss, burn);
    const heal = summonTagAmount(s, "heal");
    if (heal) healHero(heal);
    const blk = summonTagAmount(s, "block") || summonTagAmount(s, "heal_block");
    if (blk) addHeroBlock(blk);
    let stolen = 0;
    if (summonTagVal(s, "steal_shield")) {
      stolen = Math.min(state.boss.block || 0, Number(s.value) || 1);
      if (stolen > 0) { state.boss.block -= stolen; addHeroBlock(stolen); }
    }
    logMsg(`${s.name} атакует${dealt ? ` (-${dealt} HP)` : ""}${poison ? `, +${poison} Яд` : ""}${burn ? `, +${burn} Ожог` : ""}${stolen ? `, крадёт ${stolen} щита` : ""}${immediate ? " (внеочередной удар!)" : ""}.`);
  });
  hopSummons(false);
}

// --- Enemy summons (spec 5.5: максимум 2 у босса) ---

function ensureEnemySummons() {
  if (!state) return [];
  if (!Array.isArray(state.enemySummons)) state.enemySummons = [];
  return state.enemySummons;
}

function spawnEnemySummon(def) {
  if (!state || !def) return null;
  const src = (typeof def === "string")
    ? ((CONFIG && CONFIG.summons && CONFIG.summons[def]) || { id: def, name: def, atk: 0, hp: 1 })
    : def;
  const list = ensureEnemySummons();
  const atk = Number(src.atk) || 0;
  const hp = Number(src.hp) || 0;
  const copy = list.find((s) => s.id === src.id);
  if (copy) {
    copy.atk += atk;
    copy.hp += hp;
    copy.max_hp += hp;
    logMsg(`${copy.name} усилен подкреплением: ${copy.atk}/${copy.hp}.`);
  } else {
    if (list.length >= 2) list.shift();
    list.push({
      id: src.id,
      name: src.name || src.id,
      atk,
      hp,
      max_hp: hp,
      tags: src.tags || null,
      art: src.art || null,
      value: src.value || 0,
      deathrattle_dmg: Number(src.deathrattle_dmg) || 0
    });
    logMsg(`${src.name || src.id} вступает в бой!`);
  }
  renderSummons();
  return list.find((s) => s.id === src.id) || null;
}

function attackWithEnemySummons() {
  if (!state || !state.boss) return;
  const h = state.hero;
  ensureEnemySummons().slice().forEach((s) => {
    if (s.hp <= 0 || h.hp <= 0) return;
    if ((s.stunTurns || 0) > 0) {
      s.stunTurns = Math.max(0, s.stunTurns - 1);
      spawnFloat("boss-float-layer", `СТАН: ${s.name}`, "shield");
      logMsg(`${s.name} оглушён и пропускает ход.`);
      return;
    }
    const dealt = dealDamageToHero(s.atk);
    const poison = summonTagAmount(s, "poison");
    if (poison) tryArtemCounter(() => { h.poison += poison; });
    const burn = summonTagAmount(s, "burn");
    if (burn) tryArtemCounter(() => applyBurn(h, burn));
    logMsg(`${s.name} бьёт по герою${dealt ? ` (-${dealt} HP)` : ""}${poison ? `, +${poison} Яд` : ""}${burn ? `, +${burn} Жар` : ""}.`);
  });
  hopSummons(true);
}

function enemySummonDeath(s) {
  if (!s) return;
  const poison = Number(summonTagVal(s, "deathrattle_hero_poison")) || 0;
  if (poison > 0 && state.hero) {
    tryArtemCounter(() => { state.hero.poison += poison; });
    spawnFloat("hero-float-layer", `+${poison} ЯД`, "dmg");
    logMsg(`${s.name} взорвался: +${poison} Яда!`);
  }
}

// Фазовые призывы босса (Соня): срабатывают на старте фазы и на смене фаз.
function applyBossPhaseMechanics(b) {
  if (!b || b.isKent) return;
  if (getBossMechVal(b, "s1_soniks_summon") !== null) {
    spawnEnemySummon({ id: "soniks_jar", name: "Банка Соников 5%", atk: 5, hp: 12, tags: { taunt: 1, deathrattle_hero_poison: 4 } });
  }
  if (getBossMechVal(b, "s2_red_line_summon") !== null) {
    const v = Number(getBossMechVal(b, "s2_red_line_summon")) || 0.4;
    spawnEnemySummon({ id: "red_line_report", name: "Красная строчка отчёта", atk: 0, hp: 18, tags: { taunt: 1, dmg_shield: v } });
  }
  if (getBossMechVal(b, "s4_gossip_summons") !== null) {
    spawnEnemySummon({ id: "gossip_1", name: "Сплетня #1", atk: 3, hp: 10, tags: { taunt: 1, gossip: 1 } });
    spawnEnemySummon({ id: "gossip_2", name: "Сплетня #2", atk: 3, hp: 10, tags: { taunt: 1, gossip: 1 } });
  }
}

// Стартовые механики кентов Сони (щит/суммоны) из их массива mechanics.
// hardmodeOnly — применить только хардмод-моды (зовётся на старте каждого боя).
function applyEnemyInitialMechanics(b, hardmodeOnly = false) {
  if (!b || !Array.isArray(b.mechanics)) return;
  const hasHm = b.mechanics.some((m) => m && (m.id === "hm_start_shield" || m.id === "hm_summon"));
  if (hardmodeOnly) {
    if (!hasHm || b._hmApplied) return;
  } else {
    if (b._initMechApplied) return;
    b._initMechApplied = true;
  }
  b.mechanics.forEach((mc) => {
    if (!mc || !mc.id) return;
    const isHm = mc.id === "hm_start_shield" || mc.id === "hm_summon";
    if (hardmodeOnly && !isHm) return;
    // hm-старт применяется один раз на босса: boolean переживает JSON-сейв, ссылка — нет.
    if (isHm && b._hmApplied) return;
    if (mc.id === "p1_start_shield") {
      if (!bossBuffsBanned(b)) b.block += Number(mc.val) || 0;
    } else if (mc.id === "s2_red_line_summon") {
      spawnEnemySummon({ id: "red_line_report", name: "Красная строчка отчёта", atk: 0, hp: 18, tags: { taunt: 1, dmg_shield: Number(mc.val) || 0.4 } });
    } else if (mc.id === "summon_taunt") {
      spawnEnemySummon({ id: "kvd_note", name: "Справка из отдела кадров", atk: 0, hp: Number(mc.val) || 16, tags: { taunt: 1 } });
    } else if (mc.id === "summon_dmg_shield") {
      spawnEnemySummon({ id: "postavka_boxes", name: "Коробки на приёмке", atk: 0, hp: 12, tags: { taunt: 1, dmg_shield: Number(mc.val) || 0.4 } });
    } else if (mc.id === "hm_start_shield") {
      // хардмод: враг начинает со щитом val% от макс. HP (мод ступени 2)
      if (!bossBuffsBanned(b)) b.block += Math.round((b.max_hp || 0) * (Number(mc.val) || 0));
    } else if (mc.id === "hm_summon") {
      // хардмод: шестёрка с района на старте боя (мод ступени 6)
      spawnEnemySummon({ id: "hm_shestyorka", name: "Шестёрка с района", atk: 3, hp: 10, tags: { taunt: 1 } });
    }
  });
  if (hasHm) b._hmApplied = true;
}

function healBossHp(b, amount) {
  if (!b || !amount || amount <= 0) return;
  if (b.frostTurns > 0) amount = Math.floor(amount * DOT_FROST_HEAL_MULT); // мороз: -50% хил
  if (amount <= 0) return;
  b.hp = Math.min(b.max_hp, (b.hp || 0) + amount);
  if (state && state.raid && state.raid.isSolo) {
    const cap = Math.max(1, state.raid.soloCfg.hp);
    state.raid.soloHp = Math.min(cap, (state.raid.soloHp || 0) + amount);
    b.hp = state.raid.soloHp;
  }
}

// Хардмод, конец хода врага: щит, дренаж ОД, ярость загнанного (моды 4, 9, 10).
function applyHardmodeEnemyTurnEnd(b) {
  if (!b || !(b.hp > 0)) return;
  const regen = getBossMechVal(b, "hm_regen");
  if (regen) grantBossShield(b, Math.max(1, Math.round(Number(regen))));
  const drain = getBossMechVal(b, "hm_energy_drain");
  if (drain && state.hero && (state.hero.energy || 0) >= 3) {
    const drainVal = Math.max(1, Math.round(Number(drain)));
    state.hero.energyPenaltyNext = Math.min(2, (state.hero.energyPenaltyNext || 0) + drainVal);
    spawnFloat("hero-float-layer", `-${drainVal} ОД`, "dmg");
  }
  const enrage = getBossMechVal(b, "hm_enrage");
  if (enrage && (b.max_hp || 0) > 0 && b.hp < (b.max_hp || 0) * 0.2) {
    addBossAtk(b, 1);
    spawnFloat("boss-float-layer", "+1 АТК (ЯРОСТЬ)", "crit");
  }
}

// Хардмод, конец хода игрока: штраф за полную руку (мод 7).
function applyHardmodeHeroTurnEnd(b) {
  const punish = getBossMechVal(b, "hm_punish_hand");
  if (!punish || !state.hero) return;
  if ((state.hand || []).length >= 6) {
    const dmg = Math.max(1, Math.round(Number(punish)));
    state.hero.hp = Math.max(0, state.hero.hp - dmg);
    spawnFloat("hero-float-layer", `-${dmg} РУКА`, "dmg");
    logMsg(`Хардмод: полная рука — ${dmg} урона.`);
  }
}

function renderSummons() {
  const bar = $("summon-bar");
  if (!bar) return;
  const player = (state && Array.isArray(state.summons)) ? state.summons : [];
  const enemies = (state && Array.isArray(state.enemySummons)) ? state.enemySummons : [];
  bar.classList.toggle("hidden", player.length === 0 && enemies.length === 0);
  const chip = (s, enemy) => {
    const tags = [];
    const taunt = summonTagVal(s, "taunt");
    if (taunt) tags.push("Таунт");
    if (summonTagVal(s, "poison")) tags.push(`Яд+${summonTagAmount(s, "poison")}`);
    if (summonTagVal(s, "burn")) tags.push(`Ожог+${summonTagAmount(s, "burn")}`);
    if (!enemy) {
      if (summonTagVal(s, "heal")) tags.push(`Хил+${summonTagAmount(s, "heal")}`);
      if (summonTagVal(s, "pierce")) tags.push("Пробой");
      if (summonTagVal(s, "steal_shield")) tags.push("Кража щита");
    }
    const glyph = ((s.name || "?").trim().slice(0, 1) || "?").toUpperCase();
    const resolveSummonArt = (s) => {
      if (s.art) return s.art;
      // циклы endless добавляют суффикс _c<number> к id
      const id = String(s.id || "").replace(/_c\d+$/, "");
      if (!id) return "/game/assets/summons/sum_endless_add_1.png";
      if (/^endless_(elite_[ab]|add)/.test(id)) return "/game/assets/summons/sum_endless_add_1.png";
      // элитные пары используют собственные спрайты sum_elite_<boss>_<a|b>.png
      return `/game/assets/summons/sum_${id}.png`;
    };
    const sumArt = resolveSummonArt(s);
    const portHtml = `<img class="summon-portrait-img" src="${escHtml(sumArt)}" onerror="this.outerHTML='<span class=\\'summon-portrait\\'>${escHtml(glyph)}</span>'" alt="" />`;
    const isTargeted = enemy && state.targetSummonId === s.id && !taunt;
    const tipText = s.name + (tags.length ? " · " + tags.join(", ") : "");
    return `<div class="summon-chip${enemy ? " is-enemy" : ""}${taunt ? " is-taunt" : ""}${isTargeted ? " is-targeted" : ""}" title="${escHtml(tipText)}" data-summon-id="${escHtml(s.id)}" data-summon-enemy="${enemy ? "1" : "0"}">${portHtml}${taunt ? `<span class="summon-shield" title="Таунт">${ico("shield", "px-ico-sm")}</span>` : ""}<div class="summon-meta"><span class="summon-name">${escHtml(s.name)}</span><span class="summon-stats">${Math.round(Number(s.atk) || 0)}/${Math.max(0, Math.round(Number(s.hp) || 0))}</span></div><span class="summon-tags">${tags.join(" · ")}</span></div>`;
  };
  bar.innerHTML = `<div class="summon-half summon-half-hero">${player.map((s) => chip(s, false)).join("")}</div><div class="summon-half summon-half-boss">${enemies.map((s) => chip(s, true)).join("")}</div>`;
  bar.querySelectorAll("[data-summon-id]").forEach((el) => {
    el.addEventListener("click", () => {
      const sid = el.getAttribute("data-summon-id") || "";
      const isEnemy = el.getAttribute("data-summon-enemy") === "1";
      const list = isEnemy ? enemies : player;
      const found = list.find((item) => item && String(item.id) === sid);
      if (found) openSummonModal(found, isEnemy);
    });
  });
}

function openSummonModal(s, isEnemy) {
  const modal = $("modal-battle-effects");
  const titleEl = $("effects-modal-title");
  const bodyEl = $("effects-modal-body");
  if (!modal || !bodyEl) return;
  const taunt = summonTagVal(s, "taunt");
  const tags = [];
  if (taunt) tags.push("Таунт — принимает атаки на себя, пока жив.");
  if (summonTagVal(s, "poison")) tags.push(`Яд +${summonTagAmount(s, "poison")} при атаке.`);
  if (summonTagVal(s, "burn")) tags.push(`Ожог +${summonTagAmount(s, "burn")} при атаке.`);
  if (!isEnemy) {
    if (summonTagVal(s, "heal")) tags.push(`Лечит героя на +${summonTagAmount(s, "heal")} HP каждый ход.`);
    if (summonTagVal(s, "pierce")) tags.push("Пробивает Щит врага.");
    if (summonTagVal(s, "steal_shield")) tags.push("Крадёт Щит врага.");
  } else if (Number(s.deathrattle_dmg || 0) > 0) {
    tags.push(`Предсмертный хрип: наносит ${Number(s.deathrattle_dmg)} урона при гибели.`);
  }
  if (titleEl) titleEl.textContent = `${isEnemy ? "СУММОН ВРАГА" : "СОЮЗНЫЙ СУММОН"}: ${s.name}`;
  const targeted = isEnemy && state && state.targetSummonId === s.id;
  bodyEl.innerHTML = `
    <div style="padding:6px 8px;border:1px solid rgba(255,255,255,0.14);border-radius:6px;margin-bottom:8px;">
      <strong>${escHtml(s.name)}</strong> · АТК: <b>${Math.round(Number(s.atk) || 0)}</b> · HP: <b>${Math.max(0, Math.round(Number(s.hp) || 0))}/${Math.max(1, Math.round(Number(s.max_hp || s.hp) || 1))}</b>
      <div class="muted" style="font-size:12px;margin-top:4px;">${tags.length ? escHtml(tags.join(" ")) : (isEnemy ? "Атакует героя каждый ход." : "Атакует врага в конце твоего хода.")}</div>
    </div>
    ${isEnemy && !taunt ? `<button id="btn-summon-target-pick" class="btn-primary" type="button">${targeted ? "Снять фокус цели" : "🎯 Выбрать целью для атак"}</button>` : ""}
  `;
  const pickBtn = $("btn-summon-target-pick");
  if (pickBtn) {
    pickBtn.onclick = () => {
      if (state) state.targetSummonId = state.targetSummonId === s.id ? "" : s.id;
      modal.classList.add("hidden");
      renderSummons();
    };
  }
  modal.classList.remove("hidden");
}

// Подпрыгивание суммонов в их слотах при ударе/лечении (~700 мс, только визуал).
function hopSummons(enemy) {
  const bar = $("summon-bar");
  if (!bar || typeof bar.querySelectorAll !== "function") return;
  const chips = bar.querySelectorAll(enemy ? ".summon-chip.is-enemy" : ".summon-chip:not(.is-enemy)");
  chips.forEach((c) => triggerAnim(c, "summon-hop"));
  setTimeout(() => chips.forEach((c) => c.classList.remove("summon-hop")), VIS(360));
}

// Generic pair-synergy bonus applier (keys from CONFIG.synergies[].bonus).
function applySynergyBonus(bonus) {
  if (!bonus || typeof bonus !== "object" || !state || !state.hero || !state.boss) return "";
  state.synergiesTriggered = (state.synergiesTriggered || 0) + 1;
  if (!haptic("light")) sfx("energy");
  const h = state.hero;
  const b = state.boss;
  const parts = [];
  const refund = T("synergy_refund_energy");
  if (refund > 0 && !state._synergyRefundUsed) {
    state._synergyRefundUsed = true;
    h.energy += refund;
    parts.push(`+${refund} ОД`);
  }
  const synMul = 1 + T("synergy_dmg_pct");
  const num = (v) => Math.round((typeof v === "number" ? v : (v ? 1 : 0)) * synMul);
  if (bonus.dmg_mult) {
    const totalDmg = (state._dmgTally && state._dmgTally.total) || 0;
    const extra = Math.round(totalDmg * (Number(bonus.dmg_mult) - 1) * synMul);
    if (extra > 0) {
      // direct:false — иначе бонус повторно умножает АТК-таланты/крит/Ярость на себя
      // («+50% урона» разрасталось в тысячи HP за удар).
      const dealt = dealDamageToBoss(extra, { pierce: !!bonus.pierce, direct: false });
      parts.push(`+${dealt} ур.`);
    }
  }
  if (typeof bonus.pierce === "number" && bonus.pierce > 0) {
    const dealt = dealDamageToBoss(num(bonus.pierce), { pierce: true, direct: true });
    parts.push(`пробой -${dealt}`);
  } else if (bonus.pierce === true) {
    // «Бьёт сквозь всю броню»: добиваем ровно то, что съел щит.
    const absorbed = (state._dmgTally && state._dmgTally.blocked) || 0;
    if (absorbed > 0) {
      const dealt = dealDamageToBoss(absorbed, { pierce: true, direct: true });
      parts.push(`пробой щита -${dealt}`);
    }
  }
  if (bonus.vuln) { b.vulnTurns = Math.max(b.vulnTurns || 0, debuffDur(num(bonus.vuln) || 2)); parts.push("Уязвимость"); }
  if (bonus.poison) { applyBossPoison(num(bonus.poison)); parts.push(`+${num(bonus.poison)} Яд`); }
  if (bonus.burn) { applyBurn(b, num(bonus.burn)); parts.push(`+${num(bonus.burn)} Ожог`); }
  if (bonus.energy) { h.energy += num(bonus.energy); parts.push(`+${num(bonus.energy)} ОД`); }
  if (bonus.draw) { drawCards(num(bonus.draw)); parts.push(`+${num(bonus.draw)} карт`); }
  if (bonus.cd_reduce) { reduceHandCooldowns(num(bonus.cd_reduce)); parts.push(`КД в руке -${num(bonus.cd_reduce)}`); }
  if (bonus.cd_reduce_all) { reduceAllCardCooldowns(num(bonus.cd_reduce_all)); parts.push(`КД карт -${num(bonus.cd_reduce_all)}`); }
  if (bonus.ally_cd_reduce) { reduceAllyCooldowns(num(bonus.ally_cd_reduce)); parts.push(`КД подруг -${num(bonus.ally_cd_reduce)}`); }
  if (bonus.detonate_dots) {
    b.block = 0;
    const v = Number(bonus.detonate_dots) || 0;
    const dmg = v > 0 && v <= 4 ? v * ((b.poison || 0) + (b.burn || 0)) : v;
    if (dmg > 0) {
      const dealt = dealDamageToBoss(dmg, { pierce: true, direct: true });
      parts.push(`взрыв ДоТ -${dealt}`);
    }
  }
  if (bonus.summon_attack) { attackWithSummons(true); parts.push("суммоны бьют"); }
  if (bonus.summon_buff) {
    const buff = bonus.summon_buff;
    const bAtk = (buff && typeof buff === "object") ? (Number(buff.atk) || 0) : num(buff);
    const bHp = (buff && typeof buff === "object") ? (Number(buff.hp) || 0) : num(buff);
    ensureSummons().forEach((s) => { s.atk += bAtk; s.hp += bHp; s.max_hp += bHp; });
    parts.push(`суммоны +${bAtk}/+${bHp}`);
  }
  if (bonus.stun) {
    const chance = Math.min(0.95, (Number(bonus.stun) >= 1 ? 1 : Number(bonus.stun) || 0) + T("stun_bonus"));
    if (combatRandom() < chance) {
      const sr = stunBossOrPure6(b, "СТАН!");
      if (sr.applied) parts.push("СТАН");
      else if (sr.dmg) parts.push(`Стан→+${sr.dmg} ур.`);
    }
  }
  if (bonus.penalty) {
    const fine = applyFine(num(bonus.penalty));
    b.penalty = (b.penalty || 0) + fine;
    parts.push(`+${fine} Штраф`);
  }
  if (bonus.atk_strip) { b.atkBonus = Math.max(-8, (b.atkBonus || 0) - num(bonus.atk_strip)); parts.push(`-${num(bonus.atk_strip)} АТК`); }
  if (bonus.shield_steal) {
    const steal = Math.min(b.block || 0, num(bonus.shield_steal));
    if (steal > 0) { b.block -= steal; addHeroBlock(steal); parts.push(`украдено ${steal} щита`); }
  }
  if (bonus.heal) { parts.push(`+${healHero(num(bonus.heal))} HP`); }
  if (bonus.block) { addHeroBlock(num(bonus.block)); parts.push(`+${num(bonus.block)} Щит`); }
  if (bonus.rage) { h.rage = Math.min(100, (h.rage || 0) + num(bonus.rage)); parts.push(`+${num(bonus.rage)}% Яр.`); }
  if (bonus.tick_dots) {
    const n = Math.max(1, Math.round(num(bonus.tick_dots)));
    for (let i = 0; i < n; i++) {
      dotPoisonTick(b, { decay: false });
      dotBurnTick(b, { tickDown: false });
    }
    parts.push(`тик ДоТ x${n}`);
  }
  return parts.join(" · ");
}

// «Заморозка счетов» Руслана-напарника: 2 хода враг не получает новых баффов.
function bossBuffsBanned(b) {
  return !!(b && (b.buffBanTurns || 0) > 0);
}

function grantBossShield(b, amount) {
  if (!b || !amount || amount <= 0) return;
  if (bossBuffsBanned(b)) {
    spawnFloat("boss-float-layer", "СЧЕТА ЗАМОРОЖЕНЫ", "shield");
    return;
  }
  b.block += amount;
  spawnFloat("boss-float-layer", `+${amount} ЩИТ`, "shield");
  playAnimeFX("barrier", "boss-float-layer");
  sfx("shield");
}

// Приросты АТК врага (ярость, фазы, бафф-ходы) — все через гейт заморозки.
function addBossAtk(b, amount) {
  if (!b || !amount) return 0;
  if (amount > 0 && bossBuffsBanned(b)) return 0;
  b.atkBonus = (b.atkBonus || 0) + amount;
  return amount;
}

function maybeTriggerPhase2(b) {
  if (!b || b.isCreep || b.hp <= 0) return;
  if (b.id === "super_ex") {
    const curStage = Math.max(1, Number(b.superStage) || 1);
    const pct = b.hp / Math.max(1, b.max_hp || b.maxHp || 1);
    const nextStage = pct <= 0.25 ? 4 : pct <= 0.5 ? 3 : pct <= 0.75 ? 2 : 1;
    if (nextStage > curStage) {
      b.superStage = nextStage;
      const shields = [0, 0, 12, 20, 28];
      const atks = [0, 0, 2, 3, 4];
      grantBossShield(b, shields[nextStage] || 16);
      addBossAtk(b, atks[nextStage] || 2);
      if (Array.isArray(state.teamRoster) && state.teamRoster.length > 1) {
        const idx = state.teamRoster.indexOf(state.heroId);
        const injured = Array.isArray(state.injuredHeroes) ? state.injuredHeroes : [];
        const nextHero = state.teamRoster.find((hid, i) => i > idx && !injured.includes(hid))
          || state.teamRoster.find((hid) => hid !== state.heroId && !injured.includes(hid));
        if (nextHero && typeof swapLocalHero === "function") swapLocalHero(nextHero, 0.85);
      }
      const form = CONFIG.act5_super_ex?.stages?.[nextStage - 1];
      if (form) {
        showPhase2Cutin(b, { art: form.art, title: form.name, kicker: `ФОРМА ${nextStage}/4` });
        sfx("formShift", nextStage);
      }
      const sLetters = ["Б (Гуманоид)", "А (Из плоти)", "Г (Гибрид)", "В (Нечто невообразимое)"];
      if (typeof playHeroPose === "function") playHeroPose("phase2", 650);
      logMsg(`СУПЕР-БЫВШАЯ — СТАДИЯ ${nextStage}/4: Форма ${sLetters[nextStage - 1] || nextStage}!`);
    }
  }
  if (b.phase2) return;
  const p2 = b.phase2Cfg;
  if (!p2 || b.hp > b.max_hp * (p2.threshold || 0.5)) return;

  b.phase2 = true;
  if (b.id === "act4_common_entity" && Array.isArray(state.teamRoster) && state.teamRoster.length > 1) {
    const nextHero = state.teamRoster.find((hid) => hid !== state.heroId);
    if (nextHero && typeof swapLocalHero === "function") swapLocalHero(nextHero, 0.85);
  }
  if (p2.art) b.avatar = p2.art;
  if (p2.shield > 0) grantBossShield(b, p2.shield);
  if (p2.atk_up > 0) addBossAtk(b, p2.atk_up);
  if (p2.reflect > 0) b.reflectTurns = 99;
  if (p2.rage_gift > 0) state.hero.rage = Math.min(100, state.hero.rage + p2.rage_gift);
  if (p2.extra_move && !(b.moves || []).some((m) => m.id === p2.extra_move.id)) {
    b.moves.push({ ...p2.extra_move });
  }
  if (p2.summon) spawnEnemySummon(p2.summon);
  if (Array.isArray(p2.summons)) p2.summons.forEach((s) => spawnEnemySummon(s));

  sfx("phase2");
  sfx("setMusicMood", "phase2");
  if (b.id !== "super_ex" && typeof showPhase2Cutin === "function") showPhase2Cutin(b, p2);
  playAnimeFX("boss_charge", "boss-float-layer", { label: `ФАЗА 2: ${p2.title || "ЯРОСТЬ"}!`, color: "#ff4733" });
  flashScreenOverlay("anime-speedlines", 620);
  flashScreenOverlay("anime-impact-flash", 240);
  shakeBoss();
  logMsg(`ФАЗА 2 — ${b.name} «${p2.title}»: ${p2.desc || ""}`);
}

window.playHeroPose = function playHeroPose(pose = "idle", durationMs = 450) {
  if (!state) return;
  state._heroPose = pose;
  const el = $("hero-avatar");
  const hid = state.heroId || "tanya";
  if (el) {
    el.src = `/game/assets/sprites/${hid}_${pose}.webp`;
    el.onerror = () => {
      const cfgH = (CONFIG && CONFIG.heroes && CONFIG.heroes[hid]) || CONFIG.hero;
      if (cfgH && cfgH.avatar) el.src = cfgH.avatar;
    };
  }
  const box = $("hero-portrait-box");
  if (box) {
    box.classList.remove("hero-lunge-melee", "hero-lunge-ranged", "hero-hit-shake", "hero-ult-aura");
    void box.offsetWidth;
    if (pose === "atk_melee") box.classList.add("hero-lunge-melee");
    else if (pose === "atk_ranged") box.classList.add("hero-lunge-ranged");
    else if (pose === "hit") box.classList.add("hero-hit-shake");
    else if (pose === "ult") box.classList.add("hero-ult-aura");
  }
  if (state._heroPoseTimer) clearTimeout(state._heroPoseTimer);
  if (pose !== "idle" && pose !== "victory" && pose !== "defeat" && durationMs > 0) {
    state._heroPoseTimer = setTimeout(() => {
      if (!state) return;
      state._heroPose = "idle";
      const curEl = $("hero-avatar");
      const curHid = state.heroId || "tanya";
      if (curEl) curEl.src = `/game/assets/sprites/${curHid}_idle.webp`;
      const curBox = $("hero-portrait-box");
      if (curBox) curBox.classList.remove("hero-lunge-melee", "hero-lunge-ranged", "hero-hit-shake", "hero-ult-aura");
    }, VIS(durationMs));
  }
};

function swapLocalHero(nextHero, hpRatio = 0.75) {
  const prevHero = state.heroId;
  const nextCfg = (CONFIG && CONFIG.heroes && CONFIG.heroes[nextHero]) || {};
  state.heroId = nextHero;
  state.hero.maxHp = Math.max(60, Number(nextCfg.max_hp || nextCfg.base_hp) || state.hero.maxHp);
  state.hero.hp = Math.max(1, Math.round(state.hero.maxHp * hpRatio));
  state.hero.energyPerTurn = Math.max(3, Number(nextCfg.energy_per_turn || nextCfg.energy) || 3);
  state.hero.maxEnergy = state.hero.energyPerTurn;
  state.hero.energy = Math.max(state.hero.energy || 0, state.hero.energyPerTurn);
  state.hero.rage = 0;
  const oldUniq = ((CONFIG.heroes && CONFIG.heroes[prevHero] && CONFIG.heroes[prevHero].unique_cards) || []).map((u) => u && u.id).filter(Boolean);
  const newUniq = ((nextCfg.unique_cards) || []).map((u) => u && u.id).filter(Boolean);
  if (oldUniq.length && newUniq.length) {
    const mapId = (cid) => {
      const idx = oldUniq.indexOf(cid);
      if (idx < 0) return cid;
      const rep = newUniq[idx] || newUniq[0] || cid;
      if (rep !== cid && state.cardLevels) {
        state.cardLevels[rep] = Math.max(Number(state.cardLevels[rep]) || 1, Number(state.cardLevels[cid]) || 1);
      }
      return rep;
    };
    state.hand = (state.hand || []).map(mapId);
    state.drawPile = (state.drawPile || []).map(mapId);
    state.discardPile = (state.discardPile || []).map(mapId);
  }
  logMsg(`Смена бойца! В бой вступает ${nextCfg.name || nextHero} (${state.hero.hp}/${state.hero.maxHp} HP).`);
  spawnFloat("hero-float-layer", `СМЕНА: ${nextCfg.name || nextHero}`, "heal");
}

let activeAttackLabel = "";

// «Строгий учёт»: любое наложение Штрафа добавляет bonus_fine стаков.
function applyFine(n) {
  return (Number(n) || 0) + Math.round(T("bonus_fine"));
}

// «Спокойствие Артёма»: снятие или блок дебаффа даёт броню.
function grantCleanseBlock() {
  const amount = T("cleanse_block");
  if (amount > 0) addHeroBlock(amount);
}

function tryArtemCounter(applyDebuffFn) {
  if (state && state.hero && state.hero.debuffImmuneTurns > 0) {
    spawnFloat("hero-float-layer", "ИММУНИТЕТ", "shield");
    return;
  }
  if (combatRandom() < Math.min(1, T("debuff_resist"))) {
    spawnFloat("hero-float-layer", "СОПРОТИВЛЕНИЕ", "shield");
    grantCleanseBlock();
    return;
  }
  const hid = (state && state.heroId) || "tanya";
  if (hid === "ruslan") {
    // «Вайб Дона»: любой дебафф всё равно вешается, но босс получает Штраф.
    applyDebuffFn();
    state.boss.penalty = (state.boss.penalty || 0) + applyFine(3);
    spawnSticker("boss-float-layer", "ШТРАФ!", "fine");
    logMsg("Руслан: «ШТРАФ +3».");
    return;
  }
  const pohuiChance = T("pohui_guarantee") > 0 ? 1 : 0.5;
  if (hid === "artem" && combatRandom() < pohuiChance) {
    state.hero.pohuism = Math.min(100, (state.hero.pohuism || 0) + 20);
    addHeroBlock(6);
    dealDamageToBoss(4, { pierce: true, direct: false, applyDepression: false, canCrit: false });
    const pBurn = T("pohui_burn");
    if (pBurn > 0) applyBurn(state.boss, pBurn);
    spawnFloat("hero-float-layer", "ПОХУИЗМ: +6 БРОНИ!", "crit");
    spawnSticker("hero-float-layer", "ПОХУЙ!", "pohui");
    logMsg("Артём: «Феноменальный похуизм!» — дебафф отражён, +6 Брони и 4 урона.");
    return;
  }
  applyDebuffFn();
}

// Стан по уже оглушённой цели не накладывается: повтор уходит в масштабируемый чистый урон + 1 х. Уязвимости.
function stunBossOrPure6(b, label = "СТАН!") {
  if (!b || b.hp <= 0) return { applied: false, dmg: 0 };
  if (b.stunned) {
    const pureAmt = Math.min(45, 6 + Math.round((b.max_hp || 0) * 0.025));
    b.vulnTurns = Math.max(b.vulnTurns || 0, 1);
    return { applied: false, dmg: dealDamageToBoss(pureAmt, { pierce: true, direct: false, applyDepression: false }) };
  }
  return { applied: tryStunBoss(b, label), dmg: 0 };
}

function dealDamageToBoss(rawDmg, { pierce = false, direct = true, applyDepression = true, canCrit = direct, extraCrit = 0 } = {}) {
  const b = state.boss;
  const h = state.hero;
  const hid = (state && state.heroId) || "tanya";
  if (rawDmg > 0) {
    const tauntIdx = ensureEnemySummons().findIndex((s) => s.hp > 0 && summonTagVal(s, "taunt"));
    if (tauntIdx >= 0) {
      const t = ensureEnemySummons()[tauntIdx];
      const dealt = Math.min(t.hp, Math.max(1, Math.round(rawDmg)));
      t.hp -= dealt;
      spawnFloat("boss-float-layer", `-${dealt} → ${t.name}`, "dmg");
      logMsg(`Удар принял ${t.name} (таунт): -${dealt} HP${t.hp <= 0 ? " — повержен!" : "."}`);
      if (t.hp <= 0) {
        enemySummonDeath(t);
        ensureEnemySummons().splice(tauntIdx, 1);
        renderSummons();
      }
      return 0;
    }
    if (direct && state.targetSummonId) {
      const targetIdx = ensureEnemySummons().findIndex((s) => s.hp > 0 && s.id === state.targetSummonId);
      if (targetIdx >= 0) {
        const t = ensureEnemySummons()[targetIdx];
        const dealt = Math.min(t.hp, Math.max(1, Math.round(rawDmg)));
        t.hp -= dealt;
        spawnFloat("boss-float-layer", `-${dealt} → ${t.name}`, "dmg");
        logMsg(`Удар в цель ${t.name}: -${dealt} HP${t.hp <= 0 ? " — повержен!" : "."}`);
        if (t.hp <= 0) {
          enemySummonDeath(t);
          ensureEnemySummons().splice(targetIdx, 1);
          state.targetSummonId = "";
          renderSummons();
        }
        return 0;
      }
    }
  }
  const critMult = (hid === "jenya" ? 1.75 : 1.55) + getItemEffect("crit_dmg_bonus") + T("crit_dmg");
  let dmg = rawDmg + (direct ? (h.atkTransfer || 0) : 0);
  if (state.mode === "raid" && state.raid) {
    const bonusPct = ((state.raid.bonuses && state.raid.bonuses.dmg_pct) || 0) + ((state.raid.allyIdleDmgPct || 0) / 100);
    if (bonusPct > 0) {
      dmg = Math.round(dmg * (1 + bonusPct));
    }
  }
  if (direct) {
    const talentAtk = T("atk_pct") + T("combo_atk_pct") * Math.max(0, (h.combo || 0) - 1) + ((state.fork && state.fork.atk) || 0)
      + (state.endless && state.endless.atkPct ? state.endless.atkPct : 0)
      + ((state.endless && state.endless.buffs && state.endless.buffs.atk > 0) ? 0.15 : 0)
      + (h.heroDmgBuffTurns > 0 ? (h.heroDmgBuffPct || 0) : 0);
    if (talentAtk) dmg = Math.round(dmg * (1 + talentAtk));
  }
  if (direct && b.stunned && T("stunned_bonus_dmg")) {
    dmg = Math.round(dmg * (1 + T("stunned_bonus_dmg")));
  }
  if (direct && !(b.block > 0) && T("strip_bonus_dmg")) {
    dmg = Math.round(dmg * (1 + T("strip_bonus_dmg")));
  }
  if (direct && h.hp <= h.maxHp * 0.6 && T("low_hp_atk_pct")) {
    dmg = Math.round(dmg * (1 + T("low_hp_atk_pct")));
  }
  if (direct && h.combo > 1) {
    dmg = Math.round(dmg * (1 + Math.min(0.20, (h.combo - 1) * 0.05)));
  }
  if (direct && h.berserkReady) {
    dmg = Math.round(dmg * 1.30);
  }
  if (direct && h.frostTurns > 0) dmg = Math.round(dmg * (1 - DOT_FROST_WEAK)); // мороз: Слабость ГГ
  if (applyDepression && h.depressionTurns > 0) dmg = Math.round(dmg * 0.75);
  if (b.vulnTurns > 0) dmg = Math.round(dmg * (1.35 + T("vuln_bonus_dmg")));
  const bossDebuffed = (b.poison || 0) > 0 || (b.burn || 0) > 0 || (b.frostTurns || 0) > 0 || (b.weakTurns || 0) > 0 || (b.vulnTurns || 0) > 0 || (b.depressionTurns || 0) > 0 || (b.penalty || 0) > 0;
  if (bossDebuffed && T("debuff_dmg_pct")) dmg = Math.round(dmg * (1 + T("debuff_dmg_pct")));
  if (direct && b.evadeTurns > 0) dmg = Math.round(dmg * 0.6);

  let isCrit = false;
  if (canCrit && (!tutActive || (h.critNextBonus || 0) >= 1)) {
    isCrit = combatRandom() < getHeroCritChance(extraCrit, false);
    h.critNextBonus = 0;
    if (isCrit) {
      dmg = Math.round(dmg * critMult);
      if (hid === "jenya") h.rage = Math.min(100, (h.rage || 0) + 4);
      const critHeal = getItemEffect("crit_heal") + T("crit_heal");
      if (critHeal > 0) healHero(critHeal);
    }
  }
  if (direct && h.berserkReady) {
    h.berserkReady = false;
  }
  const heavyArmVal = (b.mechanic && b.mechanic.id === "heavy_armor" && b.mechanic.val) || getBossMechVal(b, "p2_heavy_armor");
  if (direct && heavyArmVal) {
    dmg = Math.max(1, dmg - (Number(heavyArmVal) || 4));
  }
  if (direct) {
    const shieldSummon = ensureEnemySummons().find((s) => s.hp > 0 && summonTagVal(s, "dmg_shield"));
    const shieldPct = shieldSummon ? Number(summonTagVal(shieldSummon, "dmg_shield")) || 0 : 0;
    if (shieldPct > 0) dmg = Math.max(1, Math.round(dmg * (1 - shieldPct)));
  }
  if (direct && b.nextDmgMult) {
    dmg = Math.round(dmg * b.nextDmgMult);
    b.nextDmgMult = 0;
  }
  dmg = Math.max(1, Math.round(Number(dmg) || 0));

  if (direct && T("shield_bash_pct")) {
    dmg += Math.round(h.block * T("shield_bash_pct"));
  }

  const wasBlock = b.block;
  let absorbedDmg = 0;
  let actualDmg = Math.max(0, Math.round(Number(dmg) || 0));
  if (!pierce && b.block > 0) {
    const armorPen = Math.max(0, Math.min(1, T("armor_pen")));
    absorbedDmg = Math.min(Math.floor(b.block * (1 - armorPen)), dmg);
    b.block -= absorbedDmg;
    actualDmg -= absorbedDmg;
    actualDmg = Math.max(0, Math.round(actualDmg));
    if (state._dmgTally) state._dmgTally.blocked = (state._dmgTally.blocked || 0) + absorbedDmg;
  }
  const hpBeforeHit = Math.max(0, Math.round(Number(b.hp) || 0));
  applyBossDamageAndSync(b, actualDmg, { isCrit, isUlt: activeAttackLabel === "УЛЬТА", cardName: activeAttackLabel });
  const shownDmg = Math.min(actualDmg, hpBeforeHit);
  // хардмод: прямая атака по врагу ранит ГГ (мод ступени 3)
  const hmThorns = direct ? getBossMechVal(b, "hm_thorns") : null;
  if (hmThorns && state.hero.hp > 0) {
    const th = Math.max(1, Math.round(Number(hmThorns)));
    state.hero.hp = Math.max(0, state.hero.hp - th);
    spawnFloat("hero-float-layer", `-${th} ОТДАЧА`, "dmg");
  }
  state._lastHitCrit = isCrit;
  if (state._dmgTally) state._dmgTally.total += actualDmg;
  const tLifesteal = T("lifesteal");
  if (direct && actualDmg > 0 && tLifesteal > 0) healHero(tLifesteal);
  if (direct && state.mode === "raid" && state.raid && state.raid.bonuses) {
    if (getRaidBonus("lifesteal") > 0) {
      h.hp = Math.min(h.maxHp, h.hp + getRaidBonus("lifesteal"));
    }
    if (getRaidBonus("on_hit_poison") > 0) {
      applyBossPoison(getRaidBonus("on_hit_poison"));
    }
  }
  if (direct && hid === "rita" && (b.poison > 0 || b.burn > 0 || b.weakTurns > 0 || b.vulnTurns > 0 || b.depressionTurns > 0)) {
    healHero(2);
  }

  const floatLabel = shownDmg > 0
    ? (isCrit ? `-${shownDmg} КРИТ!` : `-${shownDmg}`)
    : (absorbedDmg > 0 ? `БЛОК -${absorbedDmg}` : "БЛОК!");
  spawnFloat("boss-float-layer", floatLabel, isCrit || shownDmg >= 20 ? "crit" : "dmg");
  if (isCrit && shownDmg > 0) maybeSpawnEnemyBark(b, 0.28);
  triggerAnim($("hero-portrait-box"), "anime-hero-dash");
  shakeBoss();
  if (isCrit || shownDmg >= 18) {
    const critLabel = Number(critMult.toFixed(2));
    playAnimeFX(isCrit ? "crit" : "heavy", "boss-float-layer", { label: isCrit ? `КРИТ x${critLabel}!` : "МОЩНО!", color: isCrit ? "#ffcf5c" : "#ff4733" });
    if (isCrit) {
      sfx("crit");
      haptic("light");
      spawnSticker("boss-float-layer", `КРИТ! x${Math.round(critMult * 10) / 10}`, "crit");
    }
  } else if (actualDmg > 0) {
    playAnimeFX("slash", "boss-float-layer");
  }

  if (wasBlock > 0 && b.block === 0 && b.hp > 0) {
    const shatterBonus = (b.phase2 && b.id === "nikita") ? 14 : 4;
    applyBossDamageAndSync(b, shatterBonus, { cardName: "Пробитие щита" });
    h.rage = Math.min(100, h.rage + 10);
    const stripE = T("strip_energy");
    if (stripE > 0 && !state._stripEnergyUsed) {
      state._stripEnergyUsed = true;
      h.energy += stripE;
      spawnFloat("hero-float-layer", `+${stripE} ОД`, "shield");
    }
    spawnFloat("boss-float-layer", `ПРОБИТ ЩИТ -${shatterBonus}!`, "crit");
    const door = state.mode === "story" && b.id === "creep_vanya_1";
    playAnimeFX("heavy", "boss-float-layer", { label: door ? "ЗАМОК СБИТ!" : "ЩИТ СЛОМАН!", color: "#ffcf5c" });
    if (door) sfx("doorRelease");
    flashScreenOverlay("anime-impact-flash", 220);
    sfx("shieldBreak");
    logMsg(`Щит ${b.name} пробит! +${shatterBonus} ур. от осколков и +10% Ярости!`);
  }
  if (hid === "tanya" && (isCrit || (wasBlock > 0 && b.block === 0))) {
    h.rage = Math.min(100, (h.rage || 0) + 6);
  }

  const p1Thorn = (b.block > 0) ? getBossMechVal(b, "p1_thorn_stamp") : 0;
  if (direct && (b.reflectTurns > 0 || (b.mechanic && b.mechanic.id === "thorns") || p1Thorn) && b.hp > 0 && actualDmg > 0) {
    const refl = p1Thorn
      ? Number(p1Thorn)
      : ((b.mechanic && b.mechanic.id === "thorns") ? (b.mechanic.val || 2) : ((b.phase2Cfg && b.phase2Cfg.reflect) || 3));
    const blocked = Math.min(h.block, refl);
    h.block = Math.max(0, h.block - blocked);
    const hpLost = Math.max(0, refl - blocked);
    h.hp = Math.max(0, h.hp - hpLost);
    if (hpLost > 0) spawnFloat("hero-float-layer", `-${hpLost} ОТРАЖ.`, "dmg");
    else spawnFloat("hero-float-layer", "БЛОК ОТРАЖ.", "shield");
    playAnimeFX("parry", "boss-float-layer", { label: "ШИПЫ!", color: "#ffcf5c" });
  }

  const p5Counter = getBossMechVal(b, "p5_noncrit_counter");
  if (direct && !isCrit && p5Counter && actualDmg > 0 && b.hp > 0) {
    const cVal = Number(p5Counter) || 4;
    const cEffBlk = Math.floor(h.block / 2);
    const cAbs = Math.min(cEffBlk, cVal);
    h.block = Math.max(0, h.block - cAbs);
    const cLost = Math.max(0, cVal - cAbs);
    h.hp = Math.max(0, h.hp - cLost);
    if (cLost > 0) spawnFloat("hero-float-layer", `-${cLost} ОТДАЧА`, "dmg");
  }

  if (direct && b.hp > 0 && actualDmg > 0 && b.mechanic) {
    if (b.mechanic.id === "enrage_on_hit") {
      addBossAtk(b, (b.mechanic.val || 1));
      spawnFloat("boss-float-layer", "+1 АТК!", "crit");
    } else if (b.mechanic.id === "poison_on_hit" && h.block === 0 && !b.poisonOnHitUsed) {
      b.poisonOnHitUsed = true;
      tryArtemCounter(() => {
        h.poison += (b.mechanic.val || 1);
        spawnFloat("hero-float-layer", `+${b.mechanic.val || 1} ЯД`, "dmg");
      });
    }
  }

  maybeTriggerPhase2(b);
  return actualDmg;
}

function dealDamageToHero(rawDmg, { pierceHalf = false, pierce = false } = {}) {
  const h = state.hero;
  const b = state.boss;
  const phasePierce = !!(b.phase2 && b.phase2Cfg && b.phase2Cfg.pierce_all && b.weakTurns === 0);
  pierceHalf = pierceHalf || phasePierce;
  let dmg = rawDmg + (b.atkBonus || 0) + (b.tempAtkBonus || 0);
  if ((b.penalty || 0) > 0 && T("fine_atk_reduce") > 0) dmg = Math.round(dmg * 0.85);
  if (b.weakTurns > 0) dmg = Math.round(dmg * 0.65);
  if (b.frostTurns > 0) dmg = Math.round(dmg * (1 - DOT_FROST_WEAK)); // мороз: Слабость врага
  const hmEnrage = getBossMechVal(b, "hm_enrage");
  if (hmEnrage && (b.max_hp || 0) > 0 && b.hp < (b.max_hp || 0) * 0.2) {
    dmg = Math.round(dmg * (1 + Number(hmEnrage))); // хардмод: враг <20% HP бьёт +30% (мод ступени 10)
  }
  if (h.vulnerableTurns > 0) dmg = Math.round(dmg * 1.35);
  dmg = Math.max(0, dmg);

  // «АБСОЛЮТНЫЙ ПОХУИЗМ»: следующий ход врага бьёт команду на −50%.
  if ((state.teamDamageReductionNext || 0) > 0 && dmg > 0) {
    dmg = Math.round(dmg * (1 - state.teamDamageReductionNext));
  }

  // Уклонение (карта «Уволиться по-тихому»)
  if (h.evadeTurns > 0 && dmg > 0 && combatRandom() < 0.70) {
    sfx("evade");
    spawnFloat("hero-float-layer", "УКЛОН!", "shield");
    playAnimeFX("parry", "hero-float-layer", { label: "70% УКЛОН!", color: "#7cc9ff" });
    logMsg(`${b.name} промахнулся — уклонение!`);
    return 0;
  }

  // Пассивное уклонение Жени («Плюшевый капюшон»)
  if (dmg > 0 && T("evade_chance") > 0 && combatRandom() < T("evade_chance")) {
    sfx("evade");
    spawnFloat("hero-float-layer", "УКЛОН!", "shield");
    logMsg(`${b.name} промахнулся — уклонение!`);
    return 0;
  }

  // Таунт-суммон принимает прямой удар на себя (излишек сгорает)
  const taunt = ensureSummons().find((s) => s.hp > 0 && summonTagVal(s, "taunt"));
  if (taunt && dmg > 0) {
    const armorAbs = Math.min(taunt.armor || 0, dmg);
    taunt.armor = (taunt.armor || 0) - armorAbs;
    taunt.hp -= (dmg - armorAbs);
    spawnFloat("hero-float-layer", `-${dmg} → ${taunt.name}`, "dmg");
    logMsg(`${b.name} бьёт по таунту: ${taunt.name} получает ${dmg} ур. (${Math.max(0, taunt.hp)} HP).`);
    const ret = Number(taunt.value) || 0;
    if (ret > 0 && state.boss.hp > 0) {
      dealDamageToBoss(ret, { pierce: false, direct: false, canCrit: false });
      spawnFloat("boss-float-layer", `-${ret} ОТДАЧА`, "dmg");
    }
    if (taunt.hp <= 0) summonDeath(taunt);
    renderSummons();
    return 0;
  }

  let shieldKeep = (b.mechanic && b.mechanic.id === "pierce_30") ? 0.70 : (b.mechanic && b.mechanic.id === "pierce_25") ? 0.75 : 1.0;
  if (pierce) shieldKeep = 0; // молния бьёт сквозь щит целиком
  const p5Pierce = getBossMechVal(b, "p5_pierce_35");
  if (p5Pierce) shieldKeep = Math.min(shieldKeep, 1 - Number(p5Pierce));
  const sonPierce = getBossMechVal(b, "sonya_pierce_60");
  if (sonPierce) shieldKeep = Math.min(shieldKeep, 1 - Number(sonPierce));
  const firstHitReduce = T("first_hit_reduce");
  if (firstHitReduce > 0 && !state._firstHitUsed && dmg > 0) {
    state._firstHitUsed = true;
    dmg = Math.round(dmg * Math.max(0, 1 - firstHitReduce));
    spawnFloat("hero-float-layer", "ПЕРВЫЙ УДАР -" + Math.round(firstHitReduce * 100) + "%", "shield");
  }
  const effectiveBlock = pierceHalf ? Math.floor(Math.floor(h.block / 2) * shieldKeep) : Math.floor(h.block * shieldKeep);
  const blocked = Math.min(effectiveBlock, dmg);
  h.block = Math.max(0, h.block - blocked);
  const hpLost = Math.max(0, dmg - blocked);
  h.hp = Math.max(0, h.hp - hpLost);

  const lifestealPct = getBossMechVal(b, "s4_lifesteal");
  if (lifestealPct && hpLost > 0 && b.hp > 0) {
    const heal = Math.max(1, Math.round(hpLost * Number(lifestealPct)));
    healBossHp(b, heal);
    spawnFloat("boss-float-layer", `+${heal} HP`, "heal");
  }

  triggerAnim($("boss-portrait-box"), "anime-boss-pounce");

  if (hpLost > 0) {
    h.rage = Math.min(100, h.rage + Math.round(Math.min(25, Math.ceil(hpLost * 1.2)) * (1 + T("rage_mult"))));
    if (b.mechanic && b.mechanic.id === "rage_drain_hit" && h.rage > 0) {
      const dr = Math.min(h.rage, b.mechanic.val || 8);
      h.rage -= dr;
      spawnFloat("hero-float-layer", `-${dr}% ЯР.`, "dmg");
    }
    const siphonPct = getBossMechVal(b, "p2_shield_siphon");
    if (siphonPct && b.hp > 0) {
      grantBossShield(b, Math.max(2, Math.round(hpLost * Number(siphonPct))));
    }
    spawnFloat("hero-float-layer", `-${hpLost}`, hpLost >= 20 ? "crit" : "dmg");
    if (typeof playHeroPose === "function") playHeroPose("hit", 420);
    shakeApp();
    playAnimeFX("enemy_slash", "hero-float-layer", { heavy: hpLost >= 16 });
    window.GameSFX.bossHit();
  } else {
    spawnFloat("hero-float-layer", "БЛОК!", "shield");
    triggerAnim($("hero-portrait-box"), "flash-shield");
    playAnimeFX("parry", "hero-float-layer", { label: "ПАРИР!", color: "#7cc9ff" });
    window.GameSFX.shield();
  }

  // Отражение щита Лизы
  if (h.reflectTurns > 0 && dmg > 0 && state.boss.hp > 0) {
    const refl = Math.max(3, Math.round(dmg * 0.5));
    dealDamageToBoss(refl, { pierce: true, direct: false });
  }

  // Предмет «Кассовый щит»: шипы, пока есть броня
  const itemThorns = getItemEffect("thorns_while_block");
  if (itemThorns > 0 && dmg > 0 && h.block > 0 && state.boss.hp > 0) {
    dealDamageToBoss(itemThorns, { pierce: true, direct: false, canCrit: false });
  }

  // Талант «Ответный шип»: урон атакующему при получении удара
  const talentThorns = T("thorns");
  if (talentThorns > 0 && dmg > 0 && state.boss.hp > 0) {
    dealDamageToBoss(Math.round(talentThorns), { pierce: true, direct: false, canCrit: false });
  }

  // Пассивка Лизы «Лиза, не плакать» (<26 HP один раз за бой)
  if (state.heroId === "liza" && h.hp > 0 && h.hp <= 26 && !h.passiveUsed) {
    h.passiveUsed = true;
    h.hp = Math.min(h.maxHp, h.hp + 12);
    h.energy += 1;
    spawnFloat("hero-float-layer", "+12 HP", "heal");
    playAnimeFX("heal", "hero-float-layer", { label: "НЕ ПЛАКАТЬ!", color: "#6ae08c" });
    logMsg("Лиза запаниковала! Таня: «Лиза, не плакать!» (+12 HP и +1 ОД)");
  }

  return hpLost;
}

function addHeroBlock(amount) {
  const mul = 1 + T("block_pct") + T("block_mult");
  amount = Math.max(0, Math.round(amount * mul));
  state.hero.block += amount;
  spawnFloat("hero-float-layer", `+${amount} ЩИТ`, "shield");
  triggerAnim($("hero-portrait-box"), "flash-shield");
  playAnimeFX("barrier", "hero-float-layer");
  window.GameSFX.shield();
}

function healHero(amount) {
  const h = state.hero;
  let actual = h.healCut ? Math.floor(amount * 0.5) : amount;
  if (h.healCutPct) actual = Math.max(1, Math.floor(actual * (1 - h.healCutPct)));
  if (h.frostTurns > 0) actual = Math.floor(actual * DOT_FROST_HEAL_MULT); // мороз: -50% хил
  if (state.boss && state.boss.mechanic && state.boss.mechanic.id === "anti_heal") {
    actual = Math.max(1, Math.floor(actual * (1 - (state.boss.mechanic.val || 0.3))));
  }
  h.healCut = false;
  actual = Math.round(actual * (1 + T("heal_pct") + getItemEffect("heal_bonus")));
  const hpBefore = h.hp;
  h.hp = Math.min(h.maxHp, h.hp + actual);
  const overheal = actual - (h.hp - hpBefore);
  const overhealPct = T("overheal_to_block");
  if (overhealPct > 0 && overheal > 0) addHeroBlock(Math.round(overheal * overhealPct));
  spawnFloat("hero-float-layer", `+${actual} HP`, "heal");
  triggerAnim($("hero-portrait-box"), "flash-heal");
  playAnimeFX("heal", "hero-float-layer");
  window.GameSFX.heal();
  return actual;
}

function getCardCost(card) {
  const base = card.cost + (state.hero.cardTax || 0) - (((state.costMods || {})[card.id]) || 0);
  const discount = (T("cost2_discount") && !state.cost2DiscountUsed && base >= 2) ? 1 : 0;
  return Math.max(0, base - discount);
}

async function playHandCard(idx) {
  if (state.busy) return;
  if (COMBAT_CAPTURE && COMBAT_CAPTURE.pending) return;
  if (!Number.isInteger(idx) || idx < 0 || idx >= state.hand.length) {
    selectedHandIdx = null;
    return;
  }
  if (idx === state.lockedCardIdx) {
    logMsg("Карта заблокирована на этот ход!");
    return;
  }

  const cardId = state.hand[idx];
  const card = getCardView(cardId);
  const st = card.stats;
  const cost = getCardCost(card);
  if (state.cardCooldowns && state.cardCooldowns[cardId] > 0) {
    logMsg(`Карта «${card.name}» на перезарядке ещё ${state.cardCooldowns[cardId]} х.!`);
    return;
  }

  if (state.hero.energy < cost) {
    logMsg("Не хватает ОД!");
    return;
  }

  ensureCombatCapture();
  const playAction = { type: "play", card: cardId, ...(state.targetSummonId ? { target_summon_id: state.targetSummonId } : {}) };
  if (!(await beginServerAction(playAction))) return;
  if (card && card.type === "attack" && typeof triggerSceneLunge === "function") {
    triggerSceneLunge("#screen-battle .hero-zone .portrait-box", "vfx-melee-lunge");
  }
  recordCombatAction(playAction);
  state.hero.energy -= cost;
  const costBase = card.cost + (state.hero.cardTax || 0) - (((state.costMods || {})[card.id]) || 0);
  if (T("cost2_discount") && !state.cost2DiscountUsed && costBase >= 2) state.cost2DiscountUsed = true;
  state.hero.cardTax = 0;
  const baseCd = (st && st.cooldown != null) ? st.cooldown : (card.cooldown || 0);
  if (baseCd > 0) {
    if (!state.cardCooldowns) state.cardCooldowns = {};
    const cdCut = (baseCd >= 3 ? getItemEffect("cd_reduce_high") + Math.round(T("card_max_cd_reduce")) : 0)
      + (card.rarity === "legendary" ? Math.round(T("leg_cd_reduce")) : 0);
    state.cardCooldowns[cardId] = Math.max(1, baseCd - cdCut);
  }
  const startCdReduce = Math.round(T("start_cd_reduce"));
  if (startCdReduce > 0 && state.cardCooldowns) {
    const cdIds = Object.keys(state.cardCooldowns);
    if (cdIds.length) reduceCooldownMap([cdIds[Math.floor(combatRandom() * cdIds.length)]], startCdReduce);
  }
  state.hand.splice(idx, 1);
  if (state.lockedCardIdx > idx) state.lockedCardIdx--;
  else if (state.lockedCardIdx === idx) state.lockedCardIdx = -1;
  selectedHandIdx = null;
  previewingUlt = false;
  if (typeof playCardTrailVfx === "function") playCardTrailVfx(card.type || "attack");
  if (st && st.lightning && typeof playLightningVfx === "function") playLightningVfx();

  const b = state.boss;
  const h = state.hero;
  if (typeof playHeroPose === "function") {
    const pose = st.dmg ? (card.type === "toxic" || card.type === "control" ? "atk_ranged" : "atk_melee") : "prepare";
    playHeroPose(pose, 480);
  }
  const prevRage = h.rage || 0;
  h.rage = Math.min(100, prevRage + 3);
  h.combo = (h.combo || 0) + 1;
  if ((state.heroId || "tanya") === "artem") {
    h.pohuism = Math.min(100, (h.pohuism || 0) + 12);
    if (h.pohuism >= 100) {
      h.pohuism = 0;
      const pDmg = dealDamageToBoss(22, { pierce: true, direct: false, applyDepression: false, canCrit: false });
      addHeroBlock(12);
      spawnFloat("hero-float-layer", `ПОХУЙ 100%: ${pDmg} УР. +12 ЩИТ!`, "crit");
      logMsg(`Артём (Похуизм 100%): ${pDmg} чистого урона и +12 Щита!`);
    }
  }
  let msg = "";
  activeAttackLabel = card.name;
  const activePair = getSynergyPair(state.lastPlayedCardId, cardId);
  state._dmgTally = { total: 0 };

  switch (cardId) {
    case "chair_pgvgv": {
      const dealt = dealDamageToBoss(st.dmg ?? 15, { extraCrit: st.crit ?? 0.15 });
      h.rage = Math.min(100, h.rage + (st.rage ?? 15));
      sfx("heavyHit");
      playAnimeFX("heavy", "boss-float-layer", { label: "ХРЯСЬ!" });
      const sr = combatRandom() < cardStunChance(st.stun ?? 0.25) ? stunBossOrPure6(b, "СТАН!") : null;
      if (sr && sr.applied) {
        spawnFloat("boss-float-layer", "СТАН!", "crit");
        msg = `${card.displayName}! -${dealt} HP + ${b.name} ОГЛУШЁН!`;
      } else {
        msg = `${card.displayName}: ${b.name} получил ${dealt + (sr ? sr.dmg : 0)} урона.${sr && sr.dmg ? " Повтор стана — +6 чистого." : ""}`;
      }
      break;
    }
    case "idi_v_pen": {
      const dealt = dealDamageToBoss(st.dmg ?? 6);
      const blk = st.block ?? 7;
      addHeroBlock(blk);
      if (b.atkBonus > 0) b.atkBonus = Math.max(0, b.atkBonus - (st.atk_strip ?? 3));
      h.rage = Math.min(100, h.rage + (st.rage ?? 8));
      sfx("hit");
      msg = `«${card.displayName}!» -${dealt} HP врагу, +${blk} Брони.`;
      break;
    }
    case "fact": {
      const dealt = dealDamageToBoss(st.dmg ?? 5, { pierce: true, direct: true });
      sfx("hit");
      const hpPct = st.hp_pct ?? 0.5;
      if (b.hp <= b.max_hp * hpPct) {
        const cNext = st.crit_next ?? 0.6;
        h.critNextBonus = Math.max(h.critNextBonus || 0, cNext);
        sfx("energy");
        const cPct = Math.round(cNext * 100);
        playAnimeFX("energy", "hero-float-layer", { label: `+${cPct}% КРИТ!` });
        msg = `«${card.displayName}!» ${dealt} чистого урона и +${cPct}% к Криту на след. удар!`;
      } else {
        msg = `«${card.displayName}!» ${dealt} урона сквозь броню.`;
      }
      break;
    }
    case "tarelochnitsa": {
      const w = debuffDur(st.weak ?? 2);
      b.weakTurns = Math.max(b.weakTurns, w);
      const dealt = dealDamageToBoss(st.dmg ?? 4, { pierce: true, direct: true });
      sfx("debuff");
      playAnimeFX("debuff", "boss-float-layer", { label: "-35% АТК!", color: "#ff2a6d" });
      msg = `«${card.displayName}!» ${b.name} ослаблен (-35% на ${w} х., -${dealt} HP).`;
      break;
    }
    case "steal_plates": {
      const stolen = b.block;
      b.block = 0;
      const extraBlk = st.block ?? 5;
      addHeroBlock(stolen + extraBlk);
      const dealt = dealDamageToBoss(st.dmg ?? 9);
      sfx("heavyHit");
      sfx("debuff");
      playAnimeFX("debuff", "boss-float-layer", { label: "СКРУЧЕНО!", color: "#7cc9ff" });
      msg = `${card.displayName}! Украдено ${stolen} брони, ещё +${extraBlk} себе и -${dealt} HP!`;
      break;
    }
    case "balms_6": {
      const p = st.poison ?? 5;
      applyBossPoison(p);
      spawnFloat("boss-float-layer", `ЯД +${p}`, "dmg");
      sfx("poison");
      playAnimeFX("poison", "boss-float-layer", { label: `+${p} ЯД!`, color: "#a4ff54" });
      msg = `${card.displayName}! Наложено ${p} стаков Яда.`;
      break;
    }
    case "true_crime": {
      const healed = healHero(st.heal ?? 4);
      const blk = st.block ?? 5;
      const rg = st.rage ?? 12;
      const critT = st.crit_turns ?? st.crit_buff ?? 2;
      const critPct = st.crit_pct ?? 0.2;
      const critLbl = Math.round(critPct * 100);
      applyCritBuff(h, critT, critPct);
      addHeroBlock(blk);
      h.rage = Math.min(100, h.rage + rg);
      playAnimeFX("energy", "hero-float-layer", { label: `+${critLbl}% КРИТ!`, color: "#ffcf5c" });
      msg = `${card.displayName}: +${healed} HP, +${blk} Брони, +${rg}% Ярости и +${critLbl}% Крита (${critT} х.).`;
      break;
    }
    case "upsell_inflave": {
      const blk = st.block ?? 10;
      addHeroBlock(blk);
      const healed = healHero(st.heal ?? 8);
      const dr = st.draw ?? 2;
      drawCards(dr);
      dealAnimationNeeded = true;
      msg = `${card.displayName}: +${blk} Брони, +${healed} HP и +${dr} карты.`;
      break;
    }
    case "threat_contract": {
      const ratingScale = b.isCreep ? Math.max(1, b.stage) : b.rating;
      const dmg = Math.round((st.base ?? 12) + ratingScale * (st.mult ?? 1.5));
      const dealt = dealDamageToBoss(dmg, { direct: true });
      h.rage = Math.min(100, h.rage + (st.rage ?? 15));
      sfx("heavyHit");
      playAnimeFX("heavy", "boss-float-layer", { label: "УГРОЗА!" });
      msg = `${card.displayName}: -${dealt} HP!`;
      break;
    }
    case "biysk_bar": {
      const dealt = dealDamageToBoss(st.dmg ?? 13);
      const selfD = st.self_dmg ?? 5;
      const eGain = st.energy ?? 2;
      const rg = st.rage ?? 25;
      h.hp = Math.max(1, h.hp - selfD);
      h.energy += eGain;
      h.rage = Math.min(100, h.rage + rg);
      spawnFloat("hero-float-layer", `-${selfD} HP`, "dmg");
      sfx("heavyHit");
      sfx("energy");
      playAnimeFX("energy", "hero-float-layer", { label: `+${eGain} ОД!` });
      msg = `${card.displayName}! -${dealt} HP врагу, +${eGain} ОД и +${rg}% Ярости!`;
      break;
    }
    case "poop_stamp": {
      if ((st.dmg ?? 0) > 0) dealDamageToBoss(st.dmg, { pierce: true, direct: true });
      const vl = debuffDur(st.vuln ?? 2);
      const dr = st.draw ?? 1;
      b.vulnTurns = Math.max(b.vulnTurns, vl);
      drawCards(dr);
      dealAnimationNeeded = true;
      spawnFloat("boss-float-layer", "+35% УР.", "crit");
      sfx("debuff");
      playAnimeFX("debuff", "boss-float-layer", { label: "МЕТКА!", color: "#ffcf5c" });
      msg = `${card.displayName} на ${vl} х.! ${b.name} получает +35% урона (+${dr} к.).`;
      break;
    }
    case "pohui": {
      const blk = st.block ?? 15;
      const dr = st.draw ?? 1;
      addHeroBlock(blk);
      // Карта чистит дебаффы инлайном, не через cleanseOneDebuff — броня за снятие выдаётся тут же.
      if (h.poison || h.burn || h.burnTurns || h.frostTurns || h.vulnerableTurns || h.depressionTurns || h.healCut || h.cardTax) grantCleanseBlock();
      h.poison = 0;
      h.burn = 0;
      h.burnTurns = 0;
      h.frostTurns = 0;
      h.vulnerableTurns = 0;
      h.depressionTurns = 0;
      h.healCut = false;
      h.cardTax = 0;
      if ((st.rage ?? 0) > 0) h.rage = Math.min(100, h.rage + st.rage);
      drawCards(dr);
      dealAnimationNeeded = true;
      msg = `${card.displayName}: +${blk} Брони, все дебаффы сняты, +${dr} к.!`;
      break;
    }
    case "support_tea": {
      const healed = healHero(st.heal ?? 7);
      const blk = st.block ?? 4;
      addHeroBlock(blk);
      msg = `${card.displayName}: +${healed} HP и +${blk} Брони!`;
      break;
    }
    case "support_makeup": {
      const blk = st.block ?? 6;
      const critT = st.crit_turns ?? st.crit_buff ?? 2;
      const rg = st.rage ?? 10;
      addHeroBlock(blk);
      applyCritBuff(h, critT, st.crit_pct ?? 0.2);
      h.rage = Math.min(100, h.rage + rg);
      playAnimeFX("energy", "hero-float-layer", { label: "+20% КРИТ!", color: "#ffcf5c" });
      msg = `${card.displayName}: +${blk} Брони, +20% Крита (${critT} х.) и +${rg}% Ярости!`;
      break;
    }
    case "support_pep_talk": {
      const blk = st.block ?? 5;
      const healed = healHero(st.heal ?? 4);
      const critT = st.crit_turns ?? st.crit_buff ?? 2;
      const dr = st.draw ?? 1;
      addHeroBlock(blk);
      applyCritBuff(h, critT, st.crit_pct ?? 0.2);
      drawCards(dr);
      dealAnimationNeeded = true;
      playAnimeFX("energy", "hero-float-layer", { label: "+20% КРИТ!", color: "#ffcf5c" });
      msg = `${card.displayName}: +${blk} Брони, +${healed} HP, +20% Крита и +${dr} к.!`;
      break;
    }
    case "pepper_spray": {
      const dealt = dealDamageToBoss(st.dmg ?? 5, { pierce: true });
      const p = st.poison ?? 4;
      const w = debuffDur(st.weak ?? 1);
      applyBossPoison(p);
      b.weakTurns = Math.max(b.weakTurns, w);
      sfx("poison");
      playAnimeFX("poison", "boss-float-layer", { label: `+${p} ЯД!`, color: "#a4ff54" });
      msg = `${card.displayName}: -${dealt} HP, +${p} Яда и -35% АТК!`;
      break;
    }
    case "nokia_3310": {
      const dealt = dealDamageToBoss(st.dmg ?? 16);
      h.rage = Math.min(100, h.rage + (st.rage ?? 14));
      sfx("heavyHit");
      playAnimeFX("heavy", "boss-float-layer", { label: "КИРПИЧ!" });
      const sr = combatRandom() < cardStunChance(st.stun ?? 0.3) ? stunBossOrPure6(b, "СТАН!") : null;
      if (sr && sr.applied) {
        msg = `${card.displayName}: -${dealt} HP и СТАН!`;
      } else {
        msg = `${card.displayName}: -${dealt + (sr ? sr.dmg : 0)} HP!${sr && sr.dmg ? " Повтор стана — +6 чистого." : ""}`;
      }
      break;
    }
    case "kitchen_knife": {
      const dealt = dealDamageToBoss(st.dmg ?? 9, { pierce: true, extraCrit: st.crit ?? 0.15 });
      sfx("hit");
      msg = `${card.displayName}: -${dealt} чистого урона!`;
      break;
    }
    case "pelmeni_night": {
      const healed = healHero(st.heal ?? 8);
      const eGain = st.energy ?? 1;
      h.energy += eGain;
      sfx("energy");
      playAnimeFX("energy", "hero-float-layer", { label: `+${eGain} ОД!` });
      msg = `${card.displayName}: +${healed} HP и +${eGain} ОД!`;
      break;
    }
    case "iron_nerves": {
      const blk = st.block ?? 11;
      addHeroBlock(blk);
      h.reflectTurns = Math.max(h.reflectTurns, st.reflect ?? 1);
      msg = `${card.displayName}: +${blk} Брони и Отражение 50%!`;
      break;
    }
    case "blacklist_ban": {
      const stripped = Math.round(b.block * (st.strip_pct ?? 0.6));
      b.block = Math.max(0, b.block - stripped);
      const blk = st.block ?? 3;
      addHeroBlock(blk);
      playAnimeFX("debuff", "boss-float-layer", { label: "В ЧС!", color: "#ff2a6d" });
      msg = `${card.displayName}: снято ${stripped} щита врага и +${blk} Брони!`;
      break;
    }
    case "energy_coffee": {
      const eGain = st.energy ?? 1;
      const dr = st.draw ?? 2;
      const rg = st.rage ?? 10;
      h.energy += eGain;
      h.rage = Math.min(100, h.rage + rg);
      drawCards(dr);
      dealAnimationNeeded = true;
      sfx("energy");
      playAnimeFX("energy", "hero-float-layer", { label: `+${eGain} ОД!` });
      msg = `${card.displayName}: +${eGain} ОД, +${dr} карты и +${rg}% Ярости!`;
      break;
    }
    case "cassette_rewind": {
      const blk = st.block ?? 7;
      const dr = st.draw ?? 1;
      const critT = st.crit_turns ?? st.crit_buff ?? 2;
      addHeroBlock(blk);
      applyCritBuff(h, critT, st.crit_pct ?? 0.2);
      drawCards(dr);
      dealAnimationNeeded = true;
      msg = `${card.displayName}: +${blk} Брони, +${dr} карта и +20% Крита!`;
      break;
    }
    case "biysk_fist": {
      const dealt = dealDamageToBoss(st.dmg ?? 18, { extraCrit: st.crit ?? 0.2 });
      if (b.atkBonus > 0) b.atkBonus = Math.max(0, b.atkBonus - (st.atk_strip ?? 3));
      sfx("heavyHit");
      playAnimeFX("heavy", "boss-float-layer", { label: "ХУК!" });
      msg = `${card.displayName}: -${dealt} HP и сбит бонус АТК!`;
      break;
    }
    case "toxic_gossip": {
      const dealt = dealDamageToBoss(st.dmg ?? 4, { pierce: true });
      const vl = debuffDur(st.vuln ?? 2);
      const p = st.poison ?? 4;
      b.vulnTurns = Math.max(b.vulnTurns, vl);
      applyBossPoison(p);
      sfx("poison");
      playAnimeFX("poison", "boss-float-layer", { label: "СЛИВ!", color: "#a4ff54" });
      msg = `${card.displayName}: -${dealt} HP, Уязвимость и +${p} Яда!`;
      break;
    }
    case "leg_biysk_queen": {
      h.critNextBonus = Math.max(h.critNextBonus || 0, 1.0);
      const dealt = dealDamageToBoss(st.dmg ?? 30, { pierce: true });
      addHeroBlock(st.block ?? 14);
      h.rage = Math.min(100, h.rage + (st.rage ?? 25));
      sfx("ult");
      playAnimeFX("heavy", "boss-float-layer", { label: "ЛЕГЕНДА!", color: "#ffd24d" });
      flashScreenOverlay("anime-speedlines", 520);
      msg = `ЛЕГЕНДА «${card.name}»! -${dealt} чистого урона, +${st.block ?? 14} Брони и +${st.rage ?? 25}% Ярости!`;
      break;
    }
    case "leg_venereal_storm": {
      const dealt = dealDamageToBoss(st.dmg ?? 16, { pierce: true });
      applyBossPoison(st.poison ?? 10);
      b.weakTurns = Math.max(b.weakTurns, debuffDur(st.weak ?? 2));
      b.vulnTurns = Math.max(b.vulnTurns, debuffDur(st.vuln ?? 2));
      sfx("poison");
      playAnimeFX("poison", "boss-float-layer", { label: "БУКЕТ ×10!", color: "#a4ff54" });
      flashScreenOverlay("anime-speedlines", 520);
      msg = `ЛЕГЕНДА «${card.name}»! -${dealt} HP, +10 Яда, -35% АТК и Уязвимость!`;
      break;
    }
    case "leg_grandma_bat": {
      const dealt = dealDamageToBoss(st.dmg ?? 26, { pierce: true });
      const sr = stunBossOrPure6(b, "СТАН 100%!");
      b.atkBonus = 0;
      sfx("ult");
      flashScreenOverlay("anime-speedlines", 520);
      msg = sr.applied
        ? `ЛЕГЕНДА «${card.name}»! -${dealt} HP, 100% СТАН и обнуление АТК врага!`
        : `ЛЕГЕНДА «${card.name}»! -${dealt + sr.dmg} HP и обнуление АТК${sr.dmg ? " (повтор стана — +6 чистого)" : " (АНТИ-СТАН)"}!`;
      break;
    }
    case "leg_iron_sisterhood": {
      const healed = healHero(st.heal ?? 20);
      const blk = st.block ?? 18;
      addHeroBlock(blk);
      h.poison = 0;
      h.burn = 0;
      h.vulnerableTurns = 0;
      h.depressionTurns = 0;
      h.healCut = false;
      h.energy += (st.energy ?? 1);
      sfx("allyUlt");
      playAnimeFX("energy", "hero-float-layer", { label: "СЕСТРЫ!", color: "#ffd24d" });
      msg = `ЛЕГЕНДА «${card.name}»! +${healed} HP, +${blk} Брони, чистка дебаффов и +1 ОД!`;
      break;
    }
    case "leg_vhs_glitch": {
      const eGain = st.energy ?? 2;
      const dr = st.draw ?? 3;
      h.energy += eGain;
      applyCritBuff(h, st.crit_turns ?? 2, st.crit_pct ?? 0.4);
      h.rage = Math.min(100, h.rage + (st.rage ?? 20));
      drawCards(dr);
      dealAnimationNeeded = true;
      sfx("ult");
      playAnimeFX("energy", "hero-float-layer", { label: "VHS ГЛИТЧ!", color: "#ffd24d" });
      msg = `ЛЕГЕНДА «${card.name}»! +${eGain} ОД, +${dr} карты, +${Math.round((st.crit_pct ?? 0.4) * 100)}% Крита и +20% Ярости!`;
      break;
    }
    case "u_ruslan_exam": {
      const drawnIds = drawCards(st.draw ?? 2);
      if (!state.costMods) state.costMods = {};
      drawnIds.forEach((cid) => { state.costMods[cid] = 1; });
      if (st.ally_cd_reduce) reduceAllyCooldowns(st.ally_cd_reduce);
      dealAnimationNeeded = true;
      msg = `${card.displayName}: +${drawnIds.length} карты (дешевле на 1 ОД) и КД напарников -${st.ally_cd_reduce ?? 1}!`;
      break;
    }
    default: {
      // Data-driven effect resolver for hero uniques and the new card pool.
      const parts = [];
      const hadShield = (b.block || 0) > 0; // до урона карты: «если у врага щит»
      if (st.strip_all_shield) { b.block = 0; parts.push("щит снят"); }
      let dmg = st.dmg || 0;
      if (st.shield_to_dmg_pct) dmg += Math.round((h.block || 0) * st.shield_to_dmg_pct);
      if (st.dmg_per_played) dmg += Math.round(st.dmg_per_played * Math.max(0, (h.combo || 0) - 1));
      if (st.dmg_from_dots) dmg += (b.poison || 0) + (b.burn || 0);
      const extraCrit = (st.crit || 0) + ((st.crit_if_no_shield && b.block <= 0) ? 1 : 0);
      let mainDealt = 0;
      if (st.hits) {
        const hits = Math.max(1, Math.round(st.hits));
        for (let i = 0; i < hits; i++) {
          mainDealt += dealDamageToBoss(Math.max(1, Math.round(dmg)), { pierce: !!st.pierce, extraCrit });
        }
        parts.push(`${hits}×${Math.max(1, Math.round(dmg))} = -${mainDealt} HP`);
      } else if (dmg) {
        mainDealt = st.lightning
          ? applyLightning(dmg)
          : dealDamageToBoss(dmg, { pierce: !!st.pierce, extraCrit });
        parts.push(`-${mainDealt} HP`);
      }
      if (activePair && st.repeat_if_synergy && mainDealt > 0) {
        const frac = Number(st.repeat_if_synergy) > 0 ? Math.min(1, Number(st.repeat_if_synergy)) : 0.5;
        const rep = dealDamageToBoss(Math.max(1, Math.round(mainDealt * frac)), { pierce: !!st.pierce, direct: true });
        parts.push(`повтор синергии -${rep}`);
      }
      if (st.block) { addHeroBlock(st.block); parts.push(`+${st.block} Щит`); }
      if (st.heal) { const hl = healHero(st.heal); parts.push(`+${hl} HP`); }
      if (st.energy) { h.energy += st.energy; parts.push(`+${st.energy} ОД`); }
      if (st.draw) { drawCards(st.draw); parts.push(`+${st.draw} карт`); }
      if (st.draw_if_poisoned && b.poison > 0) { drawCards(st.draw_if_poisoned); parts.push(`+${st.draw_if_poisoned} карт (яд)`); }
      if (st.rage) { h.rage = Math.min(100, (h.rage || 0) + st.rage); parts.push(`+${st.rage}% Ярость`); }
      if (st.cleanse) { h.poison = 0; h.burn = 0; h.vulnerableTurns = 0; h.depressionTurns = 0; h.healCut = false; parts.push("чистка"); }
      if (st.cleanse_one) { if (cleanseOneDebuff(h)) parts.push("снят 1 дебафф"); }
      if (st.crit_turns) { applyCritBuff(h, st.crit_turns, st.crit_pct ?? 0.2); parts.push(`+Крит ${st.crit_turns} х.`); }
      if (st.guaranteed_crit) { h.critNextBonus = Math.max(h.critNextBonus || 0, 1.0); parts.push("100% КРИТ"); }
      if (st.poison) { applyBossPoison(st.poison); parts.push(`+${st.poison} Яд`); }
      if (st.burn) {
        const bv = st.burn + (hadShield ? (Number(st.burn_bonus_if_shield) || 0) : 0);
        applyBurn(b, bv);
        parts.push(`+${bv} Ожог`);
      }
      if (st.frost) { applyFrost(b, st.frost); parts.push(`Мороз ${st.frost} х.`); }
      if (st.burn_double) { if (b.burn > 0) applyBurn(b, b.burn * 2); parts.push("Ожог ×2"); }
      if (st.tick_dots) {
        const n = Math.max(1, Math.round(st.tick_dots));
        for (let i = 0; i < n; i++) {
          dotPoisonTick(b, { decay: false });
          dotBurnTick(b, { tickDown: false });
        }
        parts.push(`тик ДоТ x${n}`);
      }
      if (st.weak) { b.weakTurns = Math.max(b.weakTurns || 0, debuffDur(st.weak)); parts.push("Слабость"); }
      if (st.vuln) { b.vulnTurns = Math.max(b.vulnTurns || 0, debuffDur(st.vuln)); parts.push("Уязвимость"); }
      if (st.atk_strip) { b.atkBonus = Math.max(-8, (b.atkBonus || 0) - st.atk_strip); parts.push(`-${st.atk_strip} АТК`); }
      if (st.atk_strip_total) { b.atkBonus = 0; parts.push("АТК врага обнулена"); }
      if (st.energy_if_debuff && ((b.poison || 0) > 0 || (b.burn || 0) > 0 || (b.vulnTurns || 0) > 0 || (b.weakTurns || 0) > 0 || (b.depressionTurns || 0) > 0 || (b.penalty || 0) > 0)) {
        h.energy += st.energy_if_debuff; parts.push(`+${st.energy_if_debuff} ОД (дебафф)`);
      }
      if (st.penalty) { const fine = applyFine(st.penalty); b.penalty = (b.penalty || 0) + fine; parts.push(`+${fine} Штраф`); }
      if (st.stun) {
        const chance = Number(st.stun) >= 1 ? 1 : cardStunChance(st.stun);
        if (combatRandom() < chance) {
          const sr = stunBossOrPure6(b, "СТАН!");
          if (sr.applied) parts.push("СТАН");
          else if (sr.dmg) parts.push(`Стан→+${sr.dmg} ур.`);
        }
      }
      if (st.shield_steal) {
        const steal = Math.min(b.block || 0, Math.round(st.shield_steal));
        if (steal > 0) { b.block -= steal; addHeroBlock(steal); parts.push(`украдено ${steal} щита`); }
      }
      if (st.cd_reduce) { reduceHandCooldowns(st.cd_reduce); parts.push(`КД в руке -${st.cd_reduce}`); }
      if (st.cd_reduce_all) { reduceAllCardCooldowns(st.cd_reduce_all); parts.push(`КД карт -${st.cd_reduce_all}`); }
      if (st.ally_cd_reduce) { reduceAllyCooldowns(st.ally_cd_reduce); parts.push(`КД подруг -${st.ally_cd_reduce}`); }
      if (st.energy_next) { h.bonusEnergyNext = (h.bonusEnergyNext || 0) + st.energy_next; parts.push(`+${st.energy_next} ОД след. ход`); }
      if (st.block_retain) { h.blockRetainNext = 1; parts.push("броня не сгорает"); }
      if (st.debuff_immune) { h.debuffImmuneTurns = Math.max(h.debuffImmuneTurns || 0, st.debuff_immune); parts.push(`иммунитет ${st.debuff_immune} х.`); }
      if (st.evade) { h.evadeTurns = Math.max(h.evadeTurns || 0, st.evade); parts.push(`уклонение ${st.evade} х.`); }
      if (st.summon) {
        spawnSummon(st.summon);
        // Repaint immediately: a summon card used to leave the old hand visible
        // until the next click if a later animation hook threw.
        renderBattle();
        parts.push("призыв");
      }
      if (st.summon_buff) {
        const buff = st.summon_buff;
        const bAtk = (buff && typeof buff === "object") ? (Number(buff.atk) || 0) : Math.round(buff);
        const bHp = (buff && typeof buff === "object") ? (Number(buff.hp) || 0) : Math.round(buff);
        ensureSummons().forEach((s) => { s.atk += bAtk; s.hp += bHp; s.max_hp += bHp; });
        parts.push(`суммоны +${bAtk}/+${bHp}`);
      }
      if (st.summon_attack) { attackWithSummons(true); parts.push("суммоны бьют"); }
      if (st.heal_summons) {
        const v = Math.round(st.heal_summons);
        ensureSummons().forEach((s) => { s.hp = Math.min(s.max_hp, s.hp + v); });
        parts.push(`суммоны +${v} HP`);
      }
      if (st.self_dmg) { h.hp = Math.max(0, h.hp - st.self_dmg); parts.push(`-${st.self_dmg} HP себе`); }
      sfx("hit");
      msg = `${card.displayName}: ${parts.join(", ")}`;
      break;
    }
  }

  // Put the played card into discard only after its effect. If it entered
  // discard first, a draw on an empty pile could immediately re-draw itself
  // ("Соники 5%" looked like it was never played).
  if (!card.exhaust) state.discardPile.push(cardId);
  logMsg(msg);
  if (activePair) {
    const bonusLog = applySynergyBonus(activePair.bonus);
    playAnimeFX("energy", "hero-float-layer", { label: "СИНЕРГИЯ!", color: "#ffd24d" });
    sfx("energy");
    logMsg(`СИНЕРГИЯ «${activePair.name}»!${bonusLog ? ` ${bonusLog}` : ""}`);
  }
  if (b.hp > 0 && b.mechanic && b.mechanic.id === "gossip_vuln" && h.combo === (b.mechanic.val || 3)) {
    h.vulnerableTurns = Math.max(h.vulnerableTurns, 1);
    spawnFloat("hero-float-layer", "СПЛЕТНИ!", "dmg");
    logMsg("Бабка у подъезда распустила сплетни за 3+ карты (+25% урона по Тане на 1 х.)!");
  }
  const p1ComboTax = getBossMechVal(b, "p1_combo_tax");
  if (b.hp > 0 && p1ComboTax && h.combo === Number(p1ComboTax)) {
    h.vulnerableTurns = Math.max(h.vulnerableTurns, 1);
    h.cardTax = (h.cardTax || 0) + 1;
    spawnFloat("hero-float-layer", "НАЛОГ + УЯЗВ.!", "dmg");
    logMsg(`${b.name} заметил серию карт: Уязвимость и Налог +1 ОД!`);
  }
  triggerSynergyCategory(getCardSynergyCategory(cardId));
  state.lastPlayedCardId = cardId;
  state._dmgTally = null;
  activeAttackLabel = "";
  const rageMult = ((state.mode === "raid" && state.raid && state.raid.bonuses && state.raid.bonuses.rage_mult) || 0) + T("rage_mult");
  if (rageMult !== 0 && h.rage > prevRage) {
    h.rage = Math.max(0, Math.min(100, h.rage + Math.round((h.rage - prevRage) * rageMult)));
  }
  finishCombatAction();
  if (!checkBattleOutcome()) {
    renderBattle();
    saveRunProgress();
    advanceTutorial("play_card");
  }
}

function getUltInfo() {
  const hid = (state && state.heroId) || "tanya";
  if (CONFIG && CONFIG.heroes && CONFIG.heroes[hid] && CONFIG.heroes[hid].ult) {
    return CONFIG.heroes[hid].ult;
  }
  return (CONFIG && CONFIG.hero && CONFIG.hero.ult) || {
    name: "БИЙСКИЙ РАЗНОС: 4 УДАРА СТУЛОМ",
    hits: 4,
    dmg: 9,
    dmg_high: 9,
    block: 0,
    effect_chance: 0.33,
    desc: "4 нарастающих удара стулом по 9/12/15/18 урона сквозь Щит.",
    flavor: "При 100% Ярости Бийска в ход идёт проверенный стул из ПГВГВ."
  };
}

function showUltPreview() {
  if (!state || state.busy) return;
  selectedHandIdx = null;
  previewingUlt = true;
  renderBattle();
}

function isSecretRitaReady() {
  return Boolean(state && state.mode === "raid" && state.raid && state.boss && !state.boss.isKent && (state.raid.ritaUses || 0) >= 5);
}

function ultHasStun(ult) {
  return !!(ult && Number(ult.stun) > 0);
}

function getActiveHeroName() {
  const hid = (state && state.heroId) || "tanya";
  return (CONFIG && CONFIG.heroes && CONFIG.heroes[hid] && CONFIG.heroes[hid].name) || "Герой";
}

function getHeroAvatar() {
  const hid = (state && state.heroId) || "tanya";
  return (CONFIG && CONFIG.heroes && CONFIG.heroes[hid] && CONFIG.heroes[hid].avatar) || "/game/assets/chars/tanya.webp";
}

// «Я ОБОЖАЮ ПОБЕДАТЬ!»: слот-машина Жени, один барабан из шести.
function jenyaRollDrum(ult) {
  const slot = (ult && ult.slot) || [];
  return slot.length ? slot[Math.floor(combatRandom() * slot.length)] : null;
}

// Применяет один выпавший барабан; накопление по правилам типа эффекта.
// log — строка для лога, sym/plate — ФАКТИЧЕСКИ выпавший исход для сцены автомата.
function jenyaApplyDrum(pick) {
  if (!pick) return null;
  const b = state.boss;
  switch (pick.id) {
    case "dmg": {
      const d = dealDamageToBoss(pick.val || 6, { pierce: true, direct: false, applyDepression: false });
      return { log: `Урон ${d}`, sym: "damage", plate: `УРОН ${d}`, pop: `${d}` };
    }
    case "shield": {
      const v = pick.val || 6;
      addHeroBlock(v);
      return { log: `Щит +${v}`, sym: "shield", plate: `ЩИТ +${v}`, pop: `+${v}` };
    }
    case "poison": {
      const v = pick.val || 4;
      applyBossPoison(v);
      return { log: `Яд +${v}`, sym: "poison", plate: `+${v} ЯД`, pop: `+${v}` };
    }
    case "burn": {
      const v = pick.val || 4;
      applyBurn(b, v);
      return { log: `Ожог ${v}`, sym: "burn", plate: `ОЖОГ ${v}`, pop: `${v}` };
    }
    case "frost": {
      const t = pick.turns || 2;
      applyFrost(b, t);
      return { log: `Мороз ${t} х.`, sym: "frost", plate: `МОРОЗ ${t} Х.`, pop: `${t} Х.` };
    }
    case "stun": {
      if (!b.stunned && tryStunBoss(b, "СТАН!")) return { log: "Стан", sym: "stun", plate: "СТАН", pop: "СТАН" };
      // повтор по оглушённой цели или анти-стан: исход Стан = 6 чистого урона
      const d = dealDamageToBoss(6, { pierce: true, direct: false, applyDepression: false });
      return { log: `Стан→Урон ${d}`, sym: "damage", plate: `УРОН ${d}`, pop: `${d}` };
    }
    default: return null;
  }
}

// Постановочная сцена «Я ОБОЖАЮ ПОБЕЖДАТЬ!»: результаты уже применены,
// сцена только показывает их. busy держится до конца, прерывание — display-only.
let jenyaSceneSeq = 0;
function showJenyaSlotScene(stage, applied, ult) {
  if (!state) return;
  state.busy = true;
  const seq = ++jenyaSceneSeq;
  state.slotScene = { seq };
  const finish = (cancelled) => {
    if (!state || state.slotScene?.seq !== seq) return;
    state.slotScene = null;
    state.busy = false;
    if (cancelled) {
      // Отмена сцены не должна оставлять бой без победы/награды: механика уже применена.
      if (!checkBattleOutcome()) {
        renderBattle();
        saveRunProgress();
      }
      return;
    }
    const text = stage.dealt > 0 ? `-${stage.dealt}` : (stage.outcomes[0]?.plate || "ПОБЕДА!");
    const first = stage.outcomes[0];
    const kind = stage.jackpot ? "crit" : (stage.dealt > 0 ? "dmg" : (first && first.sym !== "stun" ? first.sym : "crit"));
    spawnFloat("boss-float-layer", stage.jackpot ? "ДЖЕКПОТ!" : text, kind);
    logMsg(`УЛЬТА «${ult.name}»! Барабаны: ${applied.join(", ")}!`);
    if (!checkBattleOutcome(VIS(900))) {
      renderBattle();
      saveRunProgress();
    }
  };
  const host = window.GameStateVFX;
  if (!host || typeof host.playJenyaSlot !== "function" || (typeof prefersReducedMotion === "function" && prefersReducedMotion())) {
    finish(false);
    return;
  }
  host.playJenyaSlot(stage, {
    onDone: () => finish(false),
    onCancel: () => finish(true),
  });
}

// Постановочные сцены остальных ульт (этап C): механика уже применена,
// сцена только показывает факт. busy держится до конца, прерывание — display-only.
let heroUltSceneSeq = 0;
function showHeroUltScene(stage, ult, onDone) {
  if (!state) return;
  state.busy = true;
  const seq = ++heroUltSceneSeq;
  state.ultScene = { seq, kind: stage.kind };
  const finish = (cancelled) => {
    if (!state || state.ultScene?.seq !== seq) return;
    state.ultScene = null;
    state.busy = false;
    if (!cancelled) {
      onDone();
      return;
    }
    // Отмена — только косметика пропускается; исход боя и награда остаются.
    if (!checkBattleOutcome()) {
      renderBattle();
      saveRunProgress();
    }
  };
  const host = window.GameStateVFX;
  if (!host || typeof host.playUltScene !== "function"
    || (typeof prefersReducedMotion === "function" && prefersReducedMotion())
    || (typeof canPlayFullScreenFx === "function" && !canPlayFullScreenFx())) {
    finish(false);
    return;
  }
  host.playUltScene(stage, { ultName: ult && ult.name, onDone: () => finish(false), onCancel: () => finish(true) });
}

function renderUltPreview() {
  const ult = getUltInfo();
  const rage = state.hero.rage;
  const isReady = rage >= 100;
  const ritaMode = isSecretRitaReady();
  $("card-preview").classList.remove("hidden");
  if (ritaMode) {
    const su = CONFIG.raid_event.secret_ult;
    $("preview-title").innerHTML = `${ico("crown", "px-ico-sm")} ${escHtml(su.name)} (${rage}% / 100%)`;
    $("preview-desc").textContent = `Ульта героя (${getActiveHeroName()}) заменена! ${su.desc}`;
    $("preview-flavor").textContent = su.subtitle;
  } else {
    const hits = ult.hits || 1;
    let expectedDmg = 0;
    const perHit = (state.boss && state.boss.rating >= 8 && ult.dmg_high) ? ult.dmg_high : (ult.dmg || 0);
    for (let i = 0; i < hits; i++) expectedDmg += perHit + (hits > 1 ? i * 3 : 0);
    const raidNote = (state.mode === "raid" && state.raid && !state.boss.isKent)
      ? ` [Рита: ${state.raid.ritaUses || 0}/5 до Страпоннессы]`
      : "";
    const stunTxt = ultHasStun(ult) ? ", СТАН (1 ход)" : "";
    const blkTxt = ult.block ? `, +${ult.block} Щита` : "";
    const lead = expectedDmg > 0 ? `Сейчас по боссу: ${expectedDmg} урона сквозь Щит${blkTxt}${stunTxt}. ` : "";
    $("preview-title").innerHTML = `${ico("rage", "px-ico-sm")} ${escHtml(ult.name)} (${rage}% / 100%)`;
    $("preview-desc").textContent = `${lead}${ult.desc}${raidNote}`;
    $("preview-flavor").textContent = ult.flavor;
  }
  const playBtn = $("btn-play-selected");
  playBtn.disabled = !isReady || state.busy;
  playBtn.innerHTML = isReady
    ? (ritaMode ? `${ico("crown", "px-ico-sm")} РИТА-СТРАПОННЕССА!` : `${ico("rage", "px-ico-sm")} УЛЬТА!`)
    : `${ico("lock", "px-ico-sm")} НАКОПИ 100%`;
}

function showUltFx(dealt, silent = false) {
  const overlay = $("ult-overlay");
  if (!overlay) return;
  const ult = getUltInfo();
  const hid = (state && state.heroId) || "tanya";
  const heroObj = (CONFIG && CONFIG.heroes && CONFIG.heroes[hid]) || (CONFIG && CONFIG.hero) || {};
  const avaEl = $("ult-avatar");
  if (avaEl && heroObj.avatar) avaEl.src = heroObj.avatar;
  const titleEl = $("ult-fx-title");
  if (titleEl) titleEl.textContent = ult.name || "УЛЬТА!";
  const fxDesc = $("ult-fx-desc");
  if (fxDesc) {
    const stunTxt = ultHasStun(ult) ? " · СТАН (1 ход)" : "";
    const blkTxt = ult.block ? ` · +${ult.block} Щит` : "";
    fxDesc.textContent = dealt > 0
      ? `-${dealt} урона сквозь броню${blkTxt}${stunTxt}`
      : `${ult.desc || "Ульта активирована!"}${blkTxt}${stunTxt}`;
  }
  if (silent) {
    // Тихий путь: та же длительность ульт-оверлея, но без показа (держит таймлайн с не-тихим путём).
    setTimeout(() => {}, VIS(1150));
    return;
  }
  // ОС reduce / выключенные вспышки / тряска: не показываем полноэкранный флеш.
  if (typeof canPlayFullScreenFx === "function" && !canPlayFullScreenFx()) return;
  overlay.classList.remove("hidden");
  triggerAnim(overlay, "ult-overlay");
  triggerAnim($("app"), "ult-quake");
  triggerAnim($("boss-portrait-box"), "ult-boss-hit");
  triggerAnim($("hero-portrait-box"), "flash-shield");
  triggerAnim($("hero-stats-box"), "flash-shield");
  clearTimeout(overlay._hideTimer);
  overlay._hideTimer = setTimeout(() => overlay.classList.add("hidden"), VIS(1150));
}

// triggerUlt() extracted to static/game/js/combat_ults.js

function getAllyEffectiveKit(allyId) {
  const ally = (CONFIG && CONFIG.allies && CONFIG.allies[allyId]) || {};
  const metaAlly = (META && META.allies && META.allies[allyId]) || { level: 1 };
  const lv = Math.max(1, Math.min(10, metaAlly.level || 1));
  const skills = Array.isArray(ally.skills) ? ally.skills : [];
  const unlockedCount = skills.filter((s, idx) => lv >= (Number(s?.unlock_lv) || (idx === 0 ? 1 : idx === 1 ? 3 : 5))).length || 1;
  const skillLv = (idx) => {
    // Lv 1: S1=1; Lv 2: S1=2,S2=1; Lv 3: S2=2,S3=1; Lv 4: S3=2,S4=1; Lv 5: S4=2
    if (idx === 0) return lv >= 9 ? 4 : lv >= 6 ? 3 : lv >= 2 ? 2 : 1;
    if (idx === 1) return lv >= 9 ? 4 : lv >= 6 ? 3 : lv >= 3 ? 2 : 1;
    if (idx === 2) return lv >= 10 ? 4 : lv >= 7 ? 3 : lv >= 4 ? 2 : 1;
    return lv >= 10 ? 4 : lv >= 7 ? 3 : lv >= 5 ? 2 : 1;
  };
  const ultUnlocked = lv >= 5;
  const ultLv = lv >= 10 ? 3 : lv >= 8 ? 2 : ultUnlocked ? 1 : 0;
  const cdRed = lv >= 8 ? 1 : 0;
  return { lv, unlockedCount, skillLv, ultUnlocked, ultLv, cdRed };
}

function openAllyModal(allyId, previewOnly = false) {
  if (!previewOnly && state && state.busy) return;
  const al = (!previewOnly && state && state.allies) ? state.allies[allyId] : { cd: 0, uses: 0, ultReady: false };
  if (!al) return;
  const ally = CONFIG.allies[allyId];
  if (!ally) return;
  const kit = getAllyEffectiveKit(allyId);
  const ultReq = (ally.ult && ally.ult.required_uses) || 3;
  const chargeNow = Math.max(0, Math.min(3, Number(al.charge) || 0));
  const usesTxt = previewOnly
    ? `Ур.${kit.lv} · Скиллы и условия`
    : (al.unavailableTurns > 0 ? `Заморозка: ${al.unavailableTurns} х.` : al.ultReady ? "УЛЬТА ГОТОВА!" : `Ур.${kit.lv} · Заряд: ${chargeNow}/3 · Ульта: ${al.uses || 0}/${ultReq}`);
  $("modal-ally-title").textContent = `${ally.name} · ${usesTxt}`;
  $("modal-ally-quote").textContent = ally.quote;

  const container = $("modal-ally-skills");
  container.innerHTML = "";
  let lockedBox = $("modal-ally-locked");
  if (!lockedBox && container.parentNode && typeof document.createElement === "function") {
    lockedBox = document.createElement("div");
    lockedBox.id = "modal-ally-locked";
    lockedBox.className = "ally-skills-list";
    lockedBox.style.marginTop = "6px";
    container.parentNode.insertBefore(lockedBox, container.nextSibling);
  }
  if (lockedBox) lockedBox.innerHTML = "";

  const appendUlt = (targetEl) => {
    if (!ally.ult || !targetEl) return;
    const u = ally.ult;
    const uLocked = !kit.ultUnlocked;
    const uCanUse = !previewOnly && al.ultReady && kit.ultUnlocked;
    const ubtn = document.createElement("button");
    ubtn.className = `ally-skill-choice ally-ult-choice ${uLocked ? "is-locked" : ""}`;
    ubtn.disabled = !uCanUse;
    const uTag = uLocked
      ? `УЛЬТА (ЗАКРЫТО · Откроется на 5-м уровне напарника)`
      : uCanUse
        ? `УЛЬТА НАПАРНИКА (Ур.${kit.ultLv}) · 1 РАЗ`
        : `УЛЬТА (Ур.${kit.ultLv} · Заряд ${al.uses || 0}/${ultReq} применений в бою)`;
    ubtn.innerHTML = `
      <img class="ally-skill-art" src="${u.art}" onerror="this.src='/game/assets/card_back.jpg'" alt="${escHtml(u.name)}" />
      <div class="ally-skill-text">
        <div class="ally-ult-tag">${escHtml(uTag)}</div>
        <strong>${escHtml(u.name)}</strong>
        <span>${escHtml(u.desc)}</span>
      </div>
    `;
    if (uCanUse) ubtn.onclick = () => executeAllySkill(allyId, u.id);
    targetEl.appendChild(ubtn);
  };

  const ultReadyNow = !previewOnly && al.ultReady && kit.ultUnlocked;
  if (ultReadyNow) appendUlt(container);

  (ally.skills || []).forEach((sk, idx) => {
    const isUnlocked = idx < kit.unlockedCount;
    const reqLv = idx + 1;
    const slv = kit.skillLv(idx);
    const btn = document.createElement("button");
    btn.className = `ally-skill-choice ${!isUnlocked ? "is-locked" : ""}`;
    const canActNow = !al.incapacitated && !(al.unavailableTurns > 0) && (al.cd <= 0 || chargeNow >= 3);
    btn.disabled = previewOnly || !isUnlocked || !canActNow;
    const suffix = !isUnlocked
      ? ` [ЗАКРЫТО · Ур. ${reqLv} напарника]`
      : ` [Ур.${slv}]${!previewOnly && !canActNow ? ` (Заряд: ${chargeNow}/3 · КД: ${al.cd} х.)` : ""}`;
    btn.innerHTML = `
      <img class="ally-skill-art" src="${sk.art}" onerror="this.src='/game/assets/card_back.jpg'" alt="${escHtml(sk.name)}" />
      <div class="ally-skill-text">
        <strong>${escHtml(sk.name)}${suffix}</strong>
        <span>${escHtml(sk.desc)}</span>
      </div>
    `;
    const canClick = !previewOnly && isUnlocked && canActNow;
    if (canClick) {
      btn.onclick = () => executeAllySkill(allyId, sk.id);
    }
    if (canClick || (previewOnly && isUnlocked)) container.appendChild(btn);
    else if (lockedBox) lockedBox.appendChild(btn);
  });

  if (!ultReadyNow && lockedBox) appendUlt(lockedBox);

  $("modal-ally").classList.remove("hidden");
  if (!previewOnly) positionTutorialUI();
}

async function executeAllySkill(allyId, skillId) {
  if (COMBAT_CAPTURE && COMBAT_CAPTURE.pending) return;
  $("modal-ally").classList.add("hidden");
  previewingUlt = false;
  ensureCombatCapture();
  if (!(await beginServerAction({ type: "ally", ally: allyId, skill: skillId }))) return;
  recordCombatAction({ type: "ally", ally: allyId, skill: skillId });
  if (state.mode === "raid" && state.raid) {
    if (!state.raid.allyUsedThisTurn) state.raid.allyUsedThisTurn = {};
    state.raid.allyUsedThisTurn[allyId] = true;
    if ((state.raid.allyIdleDmgPct || 0) > 0) {
      state.raid.allyIdleDmgPct = 0;
      spawnFloat("hero-float-layer", "БОНУС ПОДРУГ СБРОШЕН!", "dmg");
    }
  }

  const al = state.allies[allyId];
  const ally = CONFIG.allies[allyId];
  // Ульта тоже уводит напарницу в КД, иначе за ход доступна и ульта, и скилл.
  const setAllyUltCooldown = () => {
    const cdRed = (state.mode === "raid" && state.raid && state.raid.bonuses) ? (state.raid.bonuses.ally_cd_reduce || 0) : 0;
    al.cd = Math.max(1, (ally.cooldown || 6) - cdRed - getAllyEffectiveKit(allyId).cdRed);
    al.charge = 0;
    if (!state.allyCharge) state.allyCharge = {};
    state.allyCharge[allyId] = 0;
  };
  const b = state.boss;
  const h = state.hero;
  let msg = "";
  let cutinTitle = "";
  let cutinEffect = "";
  let allyUltStage = null;
  activeAttackLabel = ally.name || "Подруга";
  const allyJamVal = getBossMechVal(b, "p3_ally_jam");
  if (allyJamVal && b.hp > 0) {
    addBossAtk(b, Number(allyJamVal));
    grantBossShield(b, 10);
    spawnFloat("boss-float-layer", `РЕВНОСТЬ +${allyJamVal} АТК!`, "crit");
  }

  if (skillId === "liza_ult") {
    // Воскрешение: отменяет смерть ГГ 1 раз за бой.
    const u = ally.ult;
    al.ultReady = false;
    setAllyUltCooldown();
    const pct = u.revive_pct || 0.5;
    const applied = [];
    allyUltStage = { kind: "liza_ally", phase: "prepare", armed: !h.reviveUsed, pct: Math.round(pct * 100), avatar: getHeroAvatar() };
    if (h.reviveUsed) {
      applied.push("Кирилл уже получал");
      cutinEffect = "Кирилл уже воскресал — воскрешение потрачено";
      msg = `Лиза: «Снова дать Кириллу» — но Кирилл уже получал (1 раз за бой).`;
    } else {
      h.reviveCharge = 1;
      applied.push(`Кирилл ждёт (${Math.round(pct * 100)}% HP)`);
      cutinEffect = `Смерть ГГ отменяется 1 раз за бой, подъём на ${Math.round(pct * 100)}% HP`;
      msg = `УЛЬТА ЛИЗЫ «${u.name}»! Кирилл в запасе: смерть отменяется 1 раз за бой (${Math.round(pct * 100)}% HP).`;
    }
    sfx("allyUlt");
    playAnimeFX("heal", "hero-float-layer", { label: "КИРИЛЛ!", color: "#6ae08c" });
    flashScreenOverlay("anime-speedlines", 380);
    cutinTitle = `УЛЬТА · ${u.name}`;
    window.GameStateVFX?.onUltApplied?.(applied);
  } else if (skillId === "rita_ult") {
    // АоЕ по всем врагам и суммонам + Стан суммонам.
    if (state.mode === "raid" && state.raid) {
      state.raid.ritaUses = (state.raid.ritaUses || 0) + 1;
    }
    const u = ally.ult;
    al.ultReady = false;
    setAllyUltCooldown();
    const aoe = Math.max(1, Math.round(u.aoe || 12));
    const dealt = dealDamageToBoss(aoe, { pierce: true, direct: false, applyDepression: false });
    const stunnedSummons = [];
    ensureEnemySummons().slice().forEach((s) => {
      if (s.hp <= 0) return;
      s.hp -= aoe;
      if (s.hp <= 0) {
        enemySummonDeath(s);
        const i = ensureEnemySummons().indexOf(s);
        if (i >= 0) ensureEnemySummons().splice(i, 1);
      } else {
        s.stunTurns = Math.max(s.stunTurns || 0, u.summon_stun || 1);
        stunnedSummons.push(s.name);
      }
    });
    renderSummons();
    spawnFloat("boss-float-layer", `-${dealt} БИТА!`, "crit");
    sfx("allyUlt");
    spawnSticker("boss-float-layer", "БАНКЕТ!", "rita");
    playAnimeFX("heavy", "boss-float-layer", { label: "БАНКЕТ!" });
    cutinTitle = `УЛЬТА · ${u.name}`;
    cutinEffect = `АоЕ ${aoe}: -${dealt} боссу${stunnedSummons.length ? `, Стан: ${stunnedSummons.join(", ")}` : ", суммоны вынесены/нет"}`;
    allyUltStage = { kind: "rita_ally", aoe, dealt, summons: stunnedSummons, bossHp: b.hp };
    msg = `УЛЬТА РИТЫ «${u.name}»! Банкет: -${dealt} HP боссу и по ${aoe} всем суммонам${stunnedSummons.length ? ` (Стан: ${stunnedSummons.join(", ")})` : ""}!`;
    window.GameStateVFX?.onUltApplied?.([`-${dealt} урона`, ...(stunnedSummons.length ? ["Стан суммонам"] : [])]);
  } else if (skillId === "tanya_ally_ult") {
    // 22 чистого сквозь Щит + Раскол Щита.
    const u = ally.ult;
    al.ultReady = false;
    setAllyUltCooldown();
    const dealt = dealDamageToBoss(u.dmg || 22, { pierce: true, direct: false, applyDepression: false });
    const shieldBefore = Math.max(0, b.block || 0);
    b.block = Math.floor(shieldBefore * 0.5);
    b.atkBonus = Math.max(-4, (b.atkBonus || 0) - 3);
    sfx("allyUlt");
    playAnimeFX("heavy", "boss-float-layer", { label: "ВЛЕТ!" });
    cutinTitle = `УЛЬТА · ${u.name}`;
    cutinEffect = `-${dealt} чистого, Раскол Щита (${shieldBefore} → ${b.block}), АТК −3`;
    allyUltStage = { kind: "tanya_ally", dealt, blockBefore: shieldBefore, blockAfter: b.block };
    msg = `УЛЬТА ТАНИ «${u.name}»! -${dealt} чистого сквозь Щит, Раскол Щита (${shieldBefore} → ${b.block}) и АТК −3!`;
    window.GameStateVFX?.onUltApplied?.([`-${dealt} урона`, "Раскол Щита"]);
  } else if (skillId === "artem_ally_ult") {
    // Следующий ход врага бьёт команду на −50%; дебаффы проходят как обычно.
    const u = ally.ult;
    al.ultReady = false;
    setAllyUltCooldown();
    const cut = u.team_dmg_reduction || 0.5;
    state.teamDamageReductionNext = cut;
    sfx("allyUlt");
    playAnimeFX("barrier", "hero-float-layer", { label: "ПОХУИЗМ −50%", color: "#7cc9ff" });
    cutinTitle = `УЛЬТА · ${u.name}`;
    cutinEffect = `Следующий ход врага: −${Math.round(cut * 100)}% урона команде (дебаффы проходят)`;
    allyUltStage = { kind: "artem_ally", cut: Math.round(cut * 100) };
    msg = `УЛЬТА АРТЁМА «${u.name}»! Следующий ход врага бьёт команду на −${Math.round(cut * 100)}% урона. Дебаффы проходят как обычно.`;
    window.GameStateVFX?.onUltApplied?.([`−${Math.round(cut * 100)}% урона команде`]);
  } else if (skillId === "jenya_ally_ult") {
    // Один общий ролл на команду: случайный сильный бафф из пяти.
    const u = ally.ult;
    al.ultReady = false;
    setAllyUltCooldown();
    const pool = u.team_buffs || [];
    const pick = pool.length ? pool[Math.floor(combatRandom() * pool.length)] : null;
    let effect = "Эмоции сдулись";
    if (pick) {
      if (pick.crit_turns) applyCritBuff(h, pick.crit_turns, pick.crit_pct ?? 0.2);
      if (pick.rage) h.rage = Math.min(100, (h.rage || 0) + pick.rage);
      if (pick.block) addHeroBlock(pick.block);
      if (pick.energy) h.energy += pick.energy;
      if (pick.draw) drawCards(pick.draw);
      if (pick.dmg_buff_pct) grantHeroDmgBuff(pick.dmg_buff_pct, pick.dmg_buff_turns || 2);
      effect = `${pick.name}: ${pick.desc}`;
    }
    sfx("allyUlt");
    playAnimeFX("energy", "hero-float-layer", { label: "ДЖЕКПОТ!", color: "#ffd24d" });
    flashScreenOverlay("anime-speedlines", 380);
    cutinTitle = `УЛЬТА · ${u.name}`;
    cutinEffect = effect;
    allyUltStage = { kind: "jenya_ally", pick: pick ? { name: pick.name, desc: pick.desc, id: pick.id } : null };
    msg = `УЛЬТА ЖЕНИ «${u.name}»! Командная рулетка: ${effect}!`;
    window.GameStateVFX?.onUltApplied?.(pick ? [pick.name, pick.desc] : ["Пусто"]);
  } else if (skillId === "ruslan_ally_ult") {
    // Массовая ревизия: снять все баффы врагов + запрет новых баффов.
    const u = ally.ult;
    al.ultReady = false;
    setAllyUltCooldown();
    b.block = 0;
    b.atkBonus = Math.min(0, b.atkBonus || 0); // положительный АТК — бафф, снимаем; Раскол (минус) остаётся
    b.tempAtkBonus = Math.min(0, b.tempAtkBonus || 0);
    b.buffBanTurns = u.buff_ban_turns || 2;
    sfx("allyUlt");
    sfx("debuff");
    playAnimeFX("debuff", "boss-float-layer", { label: "ПОЛНЫЙ УВОЛ!", color: "#ff2a6d" });
    flashScreenOverlay("anime-impact-flash", 240);
    cutinTitle = `УЛЬТА · ${u.name}`;
    cutinEffect = `Сняты Щиты, АТК-баффы и ярость. Заморозка счетов: ${b.buffBanTurns} х. без новых баффов`;
    allyUltStage = { kind: "ruslan_ally", ban: b.buffBanTurns };
    msg = `УЛЬТА РУСЛАНА «${u.name}»! Все баффы врагов сняты (Щиты, АТК, ярость). «Заморозка счетов»: ${b.buffBanTurns} х. без новых баффов. ДоТы продолжают висеть.`;
    window.GameStateVFX?.onUltApplied?.(["Щиты сняты", "АТК-баффы сняты", `Заморозка счетов ${b.buffBanTurns} х.`]);
  } else {
    const cdRed = (state.mode === "raid" && state.raid && state.raid.bonuses) ? (state.raid.bonuses.ally_cd_reduce || 0) : 0;
    const kitLv = getAllyEffectiveKit(allyId);
    al.cd = Math.max(1, ally.cooldown - cdRed - kitLv.cdRed);
  al.charge = 0;
  if (!state.allyCharge) state.allyCharge = {};
  state.allyCharge[allyId] = 0;
    if (state.mode === "raid" && state.raid && allyId === "rita") {
      state.raid.ritaUses = (state.raid.ritaUses || 0) + 1;
    }
    al.uses = (al.uses || 0) + 1;
    const req = (ally.ult && ally.ult.required_uses) || 3;
    let ultNote = ` (${al.uses}/${req} к ульте)`;
    if (al.uses >= req) {
      al.uses = 0;
      al.ultReady = true;
      ultNote = " -> УЛЬТА ПОДРУГИ ГОТОВА!";
    }

    const sk = (ally.skills || []).find((s) => s.id === skillId) || {};
    const skIdx = (ally.skills || []).findIndex((s) => s.id === skillId);
    const skScale = 1 + ((skIdx >= 0 ? kitLv.skillLv(skIdx) : 1) - 1) * 0.20;
    if (skillId === "liza_shield") {
      const blk = Math.round((sk.block ?? 11) * skScale);
      const dmgVal = Math.round((sk.dmg ?? 5) * skScale);
      addHeroBlock(blk);
      h.reflectTurns = 1;
      const dealt = dealDamageToBoss(dmgVal, { pierce: true, direct: false, applyDepression: false });
      sfx("ally", "liza");
      cutinTitle = "Черствая тварь";
      cutinEffect = `+${blk} Щита, Отражение 50% и -${dealt} HP!${ultNote}`;
      msg = `Лиза: «Я бессердечная черствая тварь!» (+${blk} Брони, Отражение, -${dealt} HP)${ultNote}`;
    } else if (skillId === "liza_table") {
      b.block = 0;
      b.atkBonus = 0;
      b.weakTurns = Math.max(b.weakTurns, 2);
      const dmgVal = Math.round((sk.dmg ?? 7) * skScale);
      const dealt = dealDamageToBoss(dmgVal, { pierce: true, direct: false, applyDepression: false });
      sfx("ally", "liza");
      sfx("debuff");
      playAnimeFX("debuff", "boss-float-layer", { label: "ТАБЛИЧКА!", color: "#ffd24d" });
      cutinTitle = "Где табличка?!";
      cutinEffect = `Сняла броню/ярость, -${dealt} HP и -35% АТК!${ultNote}`;
      msg = `Лиза: «Где табличка?! А минусы будут?!» (снята броня/ярость, -${dealt} HP, враг ослаблен)${ultNote}`;
    } else if (skillId === "rita_bat") {
      const base = Math.round(((!b.isCreep && b.rating >= 8) ? (sk.dmg_high ?? 21) : (sk.dmg ?? 15)) * skScale);
      const dealt = dealDamageToBoss(base, { pierce: true, direct: false, applyDepression: false });
      b.weakTurns = Math.max(b.weakTurns, 2);
      sfx("ally", "rita");
      sfx("heavyHit");
      playAnimeFX("heavy", "boss-float-layer", { label: "БИТОЙ!" });
      cutinTitle = "Бита от бабушки";
      cutinEffect = `-${dealt} HP сквозь броню и -35% АТК врага!${ultNote}`;
      msg = `Рита с битой от бабушки! -${dealt} HP сквозь броню + враг ослаблен!${ultNote}`;
    } else if (skillId === "rita_carbonara") {
      const healed = healHero(Math.round((sk.heal ?? 14) * skScale));
      sfx("ally", "rita");
      h.poison = 0;
      h.burn = 0;
      h.vulnerableTurns = 0;
      h.depressionTurns = 0;
      h.healCut = false;
      cutinTitle = "Домашняя карбонара";
      cutinEffect = `+${healed} HP и сняла все дебаффы!${ultNote}`;
      msg = `Рита отобрала кириешки и принесла карбонару! +${healed} HP и чистка дебаффов!${ultNote}`;
    } else {
      // Generic data-driven resolver for all 6 allies' new skills & team ults
      const kit = getAllyEffectiveKit(allyId);
      const isUlt = ally.ult && skillId === ally.ult.id;
      const baseObj = isUlt ? ally.ult : sk;
      let obj = baseObj;
      if (Array.isArray(baseObj.random_outcomes) && baseObj.random_outcomes.length) {
        const totalW = baseObj.random_outcomes.reduce((s, o) => s + (o.weight || 1), 0);
        let roll = combatRandom() * totalW;
        obj = baseObj.random_outcomes[baseObj.random_outcomes.length - 1];
        for (const cand of baseObj.random_outcomes) {
          roll -= (cand.weight || 1);
          if (roll <= 0) { obj = cand; break; }
        }
      }
      const idx = (ally.skills || []).findIndex((x) => x.id === skillId);
      const scale = isUlt ? (1 + (kit.ultLv - 1) * 0.25) : (1 + ((idx >= 0 ? kit.skillLv(idx) : 1) - 1) * 0.20);
      if (isUlt) { al.ultReady = false; setAllyUltCooldown(); }
      const parts = [];
      if (obj.note) parts.push(obj.note);
      if (obj.self_dmg) { h.hp = Math.max(1, h.hp - obj.self_dmg); spawnFloat("hero-float-layer", `-${obj.self_dmg} HP`, "dmg"); parts.push(`-${obj.self_dmg} себе`); }
      if (obj.strip) { b.block = 0; b.atkBonus = 0; parts.push("снят щит"); }
      if (obj.atk_strip) { b.atkBonus = Math.max(-5, (b.atkBonus || 0) - obj.atk_strip); parts.push(`-${obj.atk_strip} АТК`); }
      if (obj.cleanse) { h.poison = 0; h.burn = 0; h.vulnerableTurns = 0; h.depressionTurns = 0; h.healCut = false; parts.push("чистка"); }
      if (obj.cleanse_one) { if (cleanseOneDebuff(h)) parts.push("снят 1 дебафф"); }
      if (obj.block) { const bl = Math.round(obj.block * scale); addHeroBlock(bl); parts.push(`+${bl} Щит`); }
      if (obj.heal) { const hl = healHero(Math.round(obj.heal * scale)); parts.push(`+${hl} HP`); }
      if (obj.energy) { h.energy += obj.energy; parts.push(`+${obj.energy} ОД`); }
      if (obj.draw) { drawCards(obj.draw); parts.push(`+${obj.draw} карт`); }
      if (obj.rage) { const rg = Math.round(obj.rage * scale); h.rage = Math.min(100, h.rage + rg); parts.push(`+${rg}% Ярость`); }
      if (obj.crit_turns) { applyCritBuff(h, obj.crit_turns, obj.crit_pct ?? 0.2); parts.push("+Крит"); }
      if (obj.reflect) { h.reflectTurns = Math.max(h.reflectTurns || 0, 1); parts.push("Отражение"); }
      if (obj.poison) { const ps = Math.round(obj.poison * scale); applyBossPoison(ps); parts.push(`+${ps} Яд`); }
      if (obj.burn) { const br = Math.round(obj.burn * scale); applyBurn(b, br); parts.push(`+${br} Ожог`); }
      if (obj.weak) { b.weakTurns = Math.max(b.weakTurns || 0, obj.weak); parts.push("Слабость"); }
      if (obj.vuln) { b.vulnTurns = Math.max(b.vulnTurns || 0, obj.vuln); parts.push("Уязвимость"); }
      if (obj.dmg) {
        const d = dealDamageToBoss(Math.round(obj.dmg * scale), { pierce: true, direct: false, applyDepression: false });
        parts.push(`-${d} ур.`);
      }
      if (obj.stun && combatRandom() < obj.stun) {
        const sr = stunBossOrPure6(b, "СТАН!");
        if (sr.applied) parts.push("СТАН");
        else if (sr.dmg) parts.push(`Стан→+${sr.dmg} ур.`);
      }
      sfx("ally", allyId);
      cutinTitle = obj.name || ally.name;
      cutinEffect = `${parts.join(", ")}${isUlt ? "" : ultNote}`;
      msg = `${ally.name}: «${cutinTitle}» (${cutinEffect})`;
    }
  }

  activeAttackLabel = "";
  const finish = () => {
    finishCombatAction();
    showAllyCutin(allyId, cutinTitle, cutinEffect);
    logMsg(msg);
    if (!checkBattleOutcome()) {
      renderBattle();
      saveRunProgress();
      advanceTutorial("call_ally");
    }
  };
  if (allyUltStage) {
    // Постановочная сцена ульты напарника: механика уже применена, busy до конца.
    showHeroUltScene(allyUltStage, { name: cutinTitle.replace("УЛЬТА · ", "") }, finish);
    return;
  }
  finish();
}

async function endTurn() {
  if (!state || state.busy) return;
  if (COMBAT_CAPTURE && COMBAT_CAPTURE.pending) return;
  ensureCombatCapture();
  if (!(await beginServerAction({ type: "end" }))) return;
  recordCombatAction({ type: "end" });
  recordBattleTurn();
  // Snapshot the stable player-turn state before the enemy phase starts.
  // If the app is closed mid-animation, resume returns to this turn instead of
  // a half-resolved state with an empty hand and a second enemy hit.
  saveRunProgress();
  sfx("endTurn");
  triggerAnim($("app"), "anime-turn-sweep");
  state.busy = true;
  selectedHandIdx = null;
  renderBattle();

  let finished = false;
  try {
    const h = state.hero;
    const b = state.boss;

    applyHardmodeHeroTurnEnd(b); // мод ступени 7: полная рука — урон по ГГ

    state.discardPile.push(...state.hand);
    if (state.hand.length) {
      sfx("cardDiscard");
      playHandDiscard();
    }
    state.hand = [];
    state.costMods = {};
    state.cost2DiscountUsed = false;
    state._stripEnergyUsed = false;
    state._synergyRefundUsed = false;
    h.cardTax = 0;
    state.lockedCardIdx = -1;
    selectedHandIdx = null;
    previewingUlt = false;

    // Миграция сейвов до 2.1: у старого Ожога не было длины.
    if (h.burn > 0 && !h.burnTurns) h.burnTurns = burnTurnsFor(h.burn);
    if (b.burn > 0 && !b.burnTurns) b.burnTurns = burnTurnsFor(b.burn);

    if (h.burn > 0 && h.burnTurns > 0) {
      if (b.block <= 0 && b.id === "denis") {
        h.burn = 0;
        h.burnTurns = 0;
        logMsg("Броня Дениса пробита — вентилятор отбит обратно!");
      } else {
        const bdmg = dotBurnTick(h);
        spawnFloat("hero-float-layer", `-${bdmg} ОЖОГ`, "dmg");
        window.GameStateVFX?.onDotFlash?.("burn", bdmg);
      }
    }
    if (h.poison > 0) {
      const pdmg = dotPoisonTick(h);
      spawnFloat("hero-float-layer", `-${pdmg} ЯД`, "dmg");
      window.GameStateVFX?.onDotFlash?.("poison", pdmg);
    }
    if (h.frostTurns > 0) h.frostTurns = Math.max(0, h.frostTurns - 1);

    if (checkBattleOutcome()) {
      finished = true;
      return;
    }

    if (b.poison > 0) {
      const pdmg = dotPoisonTick(b);
      spawnFloat("boss-float-layer", `-${pdmg} ЯД`, "dmg");
      playAnimeFX("poison", "boss-float-layer");
      sfx("poison");
      window.GameStateVFX?.onDotFlash?.("poison", pdmg);
      if (checkBattleOutcome()) {
        finished = true;
        return;
      }
    }

    if (getBossMechVal(b, "s3_burn_cleanse") !== null && b.burn > 0) {
      b.burn = 0;
      b.burnTurns = 0;
      spawnFloat("boss-float-layer", "ОЖОГ СНЯТ", "shield");
      logMsg(`${b.name} снимает с себя весь Ожог.`);
    }

    if (b.burn > 0) {
      const bdmg = dotBurnTick(b);
      if (bdmg > 0) {
        spawnFloat("boss-float-layer", `-${bdmg} ОЖОГ`, "dmg");
        playAnimeFX("burn", "boss-float-layer", { label: "ОЖОГ!", color: "#ff7a2b" });
        window.GameStateVFX?.onDotFlash?.("burn", bdmg);
      }
      if (checkBattleOutcome()) {
        finished = true;
        return;
      }
    }

    // «Штраф по статье» Руслана: 5% макс. HP врага сквозь Щит в конце хода + хил ГГ.
    if ((b.fineTurns || 0) > 0 && b.hp > 0) {
      b.fineTurns--;
      const fineDmg = Math.max(1, Math.round((b.max_hp || 0) * (b.finePct || 0.05)));
      const dealt = dealDamageToBoss(fineDmg, { pierce: true, direct: false, applyDepression: false, canCrit: false });
      const healed = healHero(b.fineHeal || 3);
      spawnFloat("boss-float-layer", `-${dealt} ШТРАФ`, "crit");
      spawnSticker("boss-float-layer", "ШТРАФ!", "fine");
      logMsg(`Штраф по статье: -${dealt} HP ${b.name} сквозь Щит, +${healed} HP ГГ (осталось ${b.fineTurns} х.).`);
      if (checkBattleOutcome()) {
        finished = true;
        return;
      }
    }

    // Суммоны бьют в конце хода игрока (до хода босса)
    if (ensureSummons().length) {
      attackWithSummons(false);
      renderSummons();
      if (checkBattleOutcome()) {
        finished = true;
        return;
      }
    }

    // Ядовитый Дым'Ок: дополнительный тик Яда в начале хода врага
    const poisonStartTick = T("poison_start_tick");
    if (poisonStartTick > 0 && b.poison > 0) {
      const pstDmg = Math.max(1, Math.round(b.poison * poisonStartTick));
      applyBossDamageAndSync(b, pstDmg, { cardName: "Яд" });
      spawnFloat("boss-float-layer", `-${pstDmg} ЯД (тик)`, "dmg");
      if (checkBattleOutcome()) {
        finished = true;
        return;
      }
    }

    await new Promise((r) => setTimeout(r, VIS(520)));

    let didLockAttack = false;
    let sonyaWeakProc = false;
    const skipEnemyTurn = (h.skipEnemyTurn || 0) > 0;
    if (skipEnemyTurn) {
      h.skipEnemyTurn = 0;
      if (b.stunned) b.stunned = false;
      spawnFloat("hero-float-layer", "ПОЛНЫЙ ПОХУИЗМ", "shield");
      playAnimeFX("parry", "hero-float-layer", { label: "ХОД ПРОПУЩЕН", color: "#7cc9ff" });
      logMsg(`Артём: «Мне супер похуй» — ${b.name} пропускает ход целиком (0 урона, 0 дебаффов).`);
    }
    const p2EnergyPunish = (h.energy === 0) ? getBossMechVal(b, "p2_empty_energy_punish") : 0;
    b.phaseTurn = (b.phaseTurn || 0) + 1;
    if (getBossMechVal(b, "s4_infection") && b.hp > 0 && !skipEnemyTurn) {
      const infVal = Number(getBossMechVal(b, "s4_infection")) || 3;
      tryArtemCounter(() => { h.poison += infVal; });
      tryArtemCounter(() => applyBurn(h, infVal));
      spawnFloat("hero-float-layer", `+${infVal} ЯД +${infVal} ЖАР`, "dmg");
      spawnSticker("hero-float-layer", "ИНФЕКЦИЯ!", "infection");
    }
    if (skipEnemyTurn) {
      // ход врага полностью игнорируется
    } else if (b.stunned) {
      b.stunned = false;
      if (b.antistun) b.stunImmuneTurns = 1;
      logMsg(`${b.name} оглушён и пропускает ход!`);
    } else {
      if (b.stunImmuneTurns > 0) b.stunImmuneTurns--;
      maybeSpawnEnemyBark(b, 0.50);
      if (b.nextMove) {
      const m = b.nextMove;
      let bossMsg = m.msg || m.intent || m.name;
      const moveKind = m.type || m.kind;
      switch (moveKind) {
        case "attack":
          dealDamageToHero(m.dmg);
          break;
        case "attack_self":
          dealDamageToHero(m.dmg);
          b.hp = Math.max(1, b.hp - m.self_dmg);
          break;
        case "defend":
          grantBossShield(b, m.block || 0);
          playAnimeFX("boss_charge", "boss-float-layer", { label: `+${m.block || 0} ЩИТ`, color: "#7cc9ff" });
          if (m.dmg) dealDamageToHero(m.dmg);
          break;
        case "attack_debuff":
          if (m.block) grantBossShield(b, m.block);
          playAnimeFX("debuff", "hero-float-layer", { label: "ДЕБАФФ!" });
          dealDamageToHero(m.dmg);
          if (m.vuln) tryArtemCounter(() => { h.vulnerableTurns = Math.max(h.vulnerableTurns, maxDebuffTurns(m.vuln)); });
          if (m.weak) tryArtemCounter(() => { h.weakTurns = Math.max(h.weakTurns || 0, maxDebuffTurns(m.weak)); });
          if (m.poison) tryArtemCounter(() => { h.poison += m.poison; });
          if (m.burn) tryArtemCounter(() => applyBurn(h, m.burn));
          if (m.frost) tryArtemCounter(() => applyFrost(h, m.frost));
          break;
        case "buff":
        case "attack_block":
          grantBossShield(b, m.block || 0);
          playAnimeFX("boss_charge", "boss-float-layer");
          dealDamageToHero(m.dmg);
          break;
        case "multi":
        case "multi_attack":
          for (let k = 0; k < (m.hits || 2); k++) {
            dealDamageToHero(m.dmg);
          }
          break;
        case "buff_atk":
          sfx("bossBuff");
          playAnimeFX("boss_charge", "boss-float-layer", { label: `+${m.atk_up} АТК!`, color: "#ff4733" });
          dealDamageToHero(m.dmg);
          addBossAtk(b, m.atk_up);
          break;
        case "attack_discard":
          dealDamageToHero(m.dmg);
          h.rage = Math.min(100, h.rage + 6);
          break;
        case "tax":
        case "attack_tax":
          sfx("debuff");
          dealDamageToHero(m.dmg);
          tryArtemCounter(() => { h.cardTax = m.tax || 1; });
          break;
        case "drain":
          sfx("bossBuff");
          playAnimeFX("boss_charge", "boss-float-layer", { label: "ВАМПИРИЗМ!", color: "#6ae08c" });
          dealDamageToHero(m.dmg);
          b.hp = Math.min(b.max_hp, b.hp + m.heal);
          spawnFloat("boss-float-layer", `+${m.heal}`, "heal");
          break;
        case "poison":
          sfx("poison");
          playAnimeFX("poison", "hero-float-layer", { label: "ЯД!", color: "#a4ff54" });
          dealDamageToHero(m.dmg);
          tryArtemCounter(() => { h.poison += m.poison; });
          if (m.id === "chips" || m.id === "crunch_mic") tryArtemCounter(() => { h.healCut = true; });
          break;
        case "burn":
          grantBossShield(b, m.block || 0);
          playAnimeFX("boss_charge", "boss-float-layer", { label: "ЖАР!", color: "#ff7a2b" });
          dealDamageToHero(m.dmg);
          tryArtemCounter(() => applyBurn(h, m.burn));
          break;
        case "poison_burn":
          sfx("poison");
          playAnimeFX("poison", "hero-float-layer", { label: "ЯД + ЖАР!", color: "#a4ff54" });
          dealDamageToHero(m.dmg);
          tryArtemCounter(() => { h.poison += (m.poison || 0); });
          tryArtemCounter(() => applyBurn(h, m.burn || 0));
          break;
        case "frost":
          sfx("debuff");
          playAnimeFX("frost", "hero-float-layer", { label: "МОРОЗ!", color: "#7cc9ff" });
          dealDamageToHero(m.dmg);
          tryArtemCounter(() => applyFrost(h, m.frost || 2));
          break;
        case "lightning":
          playAnimeFX("lightning", "hero-float-layer", { label: "МОЛНИЯ!", color: "#ffe66a" });
          applyLightningToHero(m.dmg);
          break;
        case "lock":
          sfx("debuff");
          playAnimeFX("debuff", "hero-float-layer", { label: "БЛОК КАРТЫ!" });
          dealDamageToHero(m.dmg);
          didLockAttack = true;
          break;
        case "lock_ally_cd":
          sfx("debuff");
          playAnimeFX("debuff", "hero-float-layer", { label: "ЗАМОК + КД!" });
          dealDamageToHero(m.dmg);
          didLockAttack = true;
          if (state.allies) {
            Object.values(state.allies).forEach((al) => { al.cd += 1; });
          }
          break;
        case "steal_block_hit": {
          const stolen = Math.floor((h.block || 0) * 0.5);
          if (stolen > 0) {
            h.block -= stolen;
            grantBossShield(b, stolen);
            spawnFloat("boss-float-layer", `+${stolen} КРАЖА!`, "dmg");
          }
          dealDamageToHero(m.dmg);
          break;
        }
        case "evade":
          grantBossShield(b, m.block || 0);
          b.evadeTurns = 1;
          playAnimeFX("boss_charge", "boss-float-layer", { label: "УКЛОН!", color: "#7cc9ff" });
          dealDamageToHero(m.dmg);
          break;
        case "pierce":
        case "pierce_attack":
          playAnimeFX("enemy_slash", "hero-float-layer", { heavy: true, label: "ПРОБИВ!", color: "#ff4733" });
          dealDamageToHero(m.dmg, { pierceHalf: true });
          break;
        case "steal_card":
          dealDamageToHero(m.dmg);
          b.hp = Math.min(b.max_hp, b.hp + 10);
          tryArtemCounter(() => { h.handPenaltyNext = 1; });
          playAnimeFX("debuff", "hero-float-layer", { label: "-1 КАРТА!" });
          spawnFloat("boss-float-layer", "+10 HP", "heal");
          break;
        case "vulnerable":
        case "debuff_vuln":
          playAnimeFX("debuff", "hero-float-layer", { label: "УЯЗВИМОСТЬ!" });
          dealDamageToHero(m.dmg);
          tryArtemCounter(() => { h.vulnerableTurns = Math.max(h.vulnerableTurns, maxDebuffTurns(m.vuln || 2)); });
          break;
        case "debuff_depress":
          sfx("debuff");
          playAnimeFX("debuff", "hero-float-layer", { label: "ДЕПРЕССИЯ!" });
          dealDamageToHero(m.dmg);
          tryArtemCounter(() => { h.depressionTurns = Math.max(h.depressionTurns, maxDebuffTurns(2)); });
          break;
        case "summon": {
          playAnimeFX("boss_charge", "boss-float-layer", { label: "ПОДКРЕПЛЕНИЕ!", color: "#ffd24d" });
          dealDamageToHero(m.dmg);
          const summon = m.summon;
          const list = ensureEnemySummons();
          if (summon && !(m.no_stack && list.some((s) => s.id === summon.id))) spawnEnemySummon(summon);
          break;
        }
        case "heavy":
          playAnimeFX("boss_charge", "boss-float-layer", { label: "МОЩНЫЙ!" });
          dealDamageToHero(m.dmg);
          break;
        case "choke":
        case "attack_energy_drain":
          playAnimeFX("debuff", "hero-float-layer", { label: "-1 ОД!" });
          dealDamageToHero(m.dmg);
          tryArtemCounter(() => { h.energyPenaltyNext = m.drain || 1; });
          break;
        case "buff_cheat":
          grantBossShield(b, m.block || 0);
          playAnimeFX("boss_charge", "boss-float-layer", { label: "ЧИТЫ!", color: "#ff2a6d" });
          dealDamageToHero(m.dmg, { pierceHalf: true });
          break;
      }

      if (getBossMechVal(b, "s1_no_shield_weak") !== null && (m.dmg || 0) > 0 && (h.block || 0) <= 0 && (h.pohuism || 0) === 0) {
        sonyaWeakProc = true;
        spawnFloat("boss-float-layer", "СЛАБОСТЬ -35%", "crit");
        logMsg(`${b.name} бьёт по голому Артёму — Слабость -35% АТК на 1 ход!`);
      }

      // «Штраф»: босс теряет HP за каждое действие с уроном/баффом/бронёй (раз за ход, стаки не спадают)
      if ((m.dmg || 0) > 0 || (m.block || 0) > 0 || (m.atk_up || 0) > 0) {
        const pen = Number(b.penalty) || 0;
        if (pen > 0 && b.hp > 0) {
          dealDamageToBoss(pen, { pierce: true, direct: false, applyDepression: false, canCrit: false });
          spawnFloat("boss-float-layer", `-${pen} ШТРАФ`, "dmg");
          spawnSticker("boss-float-layer", "ШТРАФ!", "fine");
          logMsg(`ШТРАФ: -${pen} HP ${b.name}!`);
        }
      }

      if (b.phase2 && b.phase2Cfg && b.hp > 0) {
        const p2 = b.phase2Cfg;
        if (p2.extra_hit && m.dmg > 0 && h.hp > 0) {
          dealDamageToHero(Math.max(4, Math.round(m.dmg * 0.6)));
          b.hp = Math.max(1, b.hp - 3);
          bossMsg += " (+добив -3 HP!)";
        }
        if (p2.rage_drain > 0 && m.dmg > 0 && h.rage > 0) {
          const drained = Math.min(h.rage, p2.rage_drain);
          h.rage -= drained;
          spawnFloat("hero-float-layer", `-${drained}% ЯР.`, "dmg");
        }
        if (p2.shield_steal > 0 && h.hp > 0) {
          if (h.block >= 15) {
            const stolen = Math.min(h.block, p2.shield_steal);
            h.block -= stolen;
            grantBossShield(b, stolen);
            bossMsg += ` (+${stolen} щита украдено!)`;
          } else {
            tryArtemCounter(() => { h.vulnerableTurns = Math.max(h.vulnerableTurns, maxDebuffTurns(2)); });
          }
        }
        if (p2.passive_burn > 0 && b.block > 0) {
          applyBurn(h, p2.passive_burn);
        }
        if (p2.regen_shield > 0 && (b.id !== "egor" || b.block > 0)) {
          grantBossShield(b, p2.regen_shield);
        }
        if (p2.cleanse_poison > 0 && b.poison > 0) {
          b.poison = Math.max(0, b.poison - p2.cleanse_poison);
        }
        if (p2.auto_evade && state.battleTurn % 2 === 0) {
          b.evadeTurns = Math.max(b.evadeTurns, 1);
        }
        if (p2.summon && p2.summon_every > 0 && state.battleTurn % p2.summon_every === 0) {
          spawnEnemySummon(p2.summon);
        }
      }

      if (b.id === "vova" && state.battleTurn === 2) {
        b.atkBonus = Math.max(-4, b.atkBonus - 4);
        bossMsg += " (Вова выдохся! -4 к урону)";
      }

      if (b.hp > 0 && b.mechanic) {
        if (b.mechanic.id === "no_shield_ping" && h.block === 0) {
          const ping = b.mechanic.val || 2;
          h.hp = Math.max(0, h.hp - ping);
          spawnFloat("hero-float-layer", `-${ping} ЗВОНОК`, "dmg");
        } else if (b.mechanic.id === "regen_hp") {
          const rh = b.mechanic.val || 5;
          b.hp = Math.min(b.max_hp, b.hp + rh);
          spawnFloat("boss-float-layer", `+${rh} HP`, "heal");
        } else if (b.mechanic.id === "shield_every_turn") {
          grantBossShield(b, b.mechanic.val || 6);
        } else if (b.mechanic.id === "cleanse_debuff") {
          if (b.poison > 0) b.poison = Math.max(0, b.poison - 1);
          if (b.vulnTurns > 0) b.vulnTurns = Math.max(0, b.vulnTurns - 1);
        } else if (b.mechanic.id === "shield_regen_hp" && b.block > 0) {
          const rh = b.mechanic.val || 6;
          b.hp = Math.min(b.max_hp, b.hp + rh);
          spawnFloat("boss-float-layer", `+${rh} HP`, "heal");
        } else if (b.mechanic.id === "enrage_turn" && !b.stunned && b.weakTurns === 0) {
          addBossAtk(b, (b.mechanic.val || 2));
          spawnFloat("boss-float-layer", `+${b.mechanic.val || 2} АТК`, "crit");
        } else if (b.mechanic.id === "debt_tax") {
          // Долговой налог: карты дороже на N ОД до конца следующего хода героя.
          h.cardTax = Math.max(h.cardTax || 0, b.mechanic.val || 1);
        } else if (b.mechanic.id === "heal_while_taunt") {
          const tauntAlive = ensureEnemySummons().some((s) => s.hp > 0 && summonTagVal(s, "taunt"));
          if (tauntAlive) {
            const rh = b.mechanic.val || 8;
            b.hp = Math.min(b.max_hp, b.hp + rh);
            h.depressionTurns = Math.max(h.depressionTurns || 0, maxDebuffTurns(1));
            spawnFloat("boss-float-layer", `+${rh} HP`, "heal");
          } else if (b.mechanic.no_respawn !== true && Array.isArray(b.startSummons) && b.startSummons[0]) {
            spawnEnemySummon(b.startSummons[0]);
          }
        } else if (b.mechanic.id === "card_thief" && !b.stunned && state.battleTurn >= 2 && state.battleTurn % 2 === 0) {
          h.depressionTurns = Math.max(h.depressionTurns || 0, maxDebuffTurns(1));
          spawnFloat("hero-float-layer", "ДЕПРЕССИЯ", "dmg");
          logMsg("Ночные лайки Алёны (ЧС): Депрессия на 1 х. (-25% урона).");
        }
      }
      if (b.hp > 0) {
        if (p2EnergyPunish) {
          const dr = Math.min(h.rage || 0, Number(p2EnergyPunish) || 8);
          h.rage = Math.max(0, (h.rage || 0) - dr);
          grantBossShield(b, 8);
          if (dr > 0) spawnFloat("hero-float-layer", `-${dr}% ЯР.`, "dmg");
        }
        if (getBossMechVal(b, "p3_card_shackle") && state.battleTurn % 2 === 1) {
          didLockAttack = true;
        }
        if (ensureEnemySummons().some((s) => s.hp > 0 && summonTagVal(s, "gossip"))) {
          didLockAttack = true;
        }
        if (getBossMechVal(b, "p4_cleanse_debuff")) {
          if (b.poison > 0) b.poison = Math.max(0, b.poison - 2);
          if (b.weakTurns > 0) b.weakTurns = Math.max(0, b.weakTurns - 1);
          if (b.vulnTurns > 0) b.vulnTurns = Math.max(0, b.vulnTurns - 1);
        }
        if (getBossMechVal(b, "p4_auto_evade") && state.battleTurn % 2 === 0) {
          b.evadeTurns = Math.max(b.evadeTurns, 1);
        }
        if (getBossMechVal(b, "p4_burn_fury") && (h.poison > 0 || h.burn > 0)) {
          const dr = Math.min(h.rage || 0, 6);
          h.rage = Math.max(0, (h.rage || 0) - dr);
          h.burn = (h.burn || 0) + 1;
          h.burnTurns = Math.max(h.burnTurns || 0, burnTurnsFor(h.burn));
          if (dr > 0) spawnFloat("hero-float-layer", `-${dr}% ЯР. +ЖАР`, "dmg");
        }
        if (getBossMechVal(b, "p5_berserk_turn")) {
          addBossAtk(b, 3);
          grantBossShield(b, 14);
          spawnFloat("boss-float-layer", "+3 АТК +14 ЩИТ!", "crit");
        }
        const hmGrow = getBossMechVal(b, "hm_atk_growth") || getBossMechVal(b, "atk_growth");
        if (hmGrow) { addBossAtk(b, Number(hmGrow)); b.atkBonus = Math.min(10, b.atkBonus || 0); } // хардмод: рост АТК (мод ступени 1)
        applyHardmodeEnemyTurnEnd(b); // хардмод: щит/дренаж ОД/ярость (моды ступеней 4, 9, 10)
      }
      b.tempAtkBonus = 0;
      b.poisonOnHitUsed = false;

      logMsg(bossMsg);
      await new Promise((r) => setTimeout(r, VIS(340)));
    }
    }

    // Призывы босса автоатакуют в конце его хода
    if (!skipEnemyTurn && ensureEnemySummons().length) attackWithEnemySummons();

    // «−50% урона команде» действует ровно один ход врага.
    if ((state.teamDamageReductionNext || 0) > 0) state.teamDamageReductionNext = 0;
    if ((b.buffBanTurns || 0) > 0) b.buffBanTurns--;

    // Мороз на враге: ход его действия прошёл — длительность тикает.
    if (b.frostTurns > 0) b.frostTurns = Math.max(0, b.frostTurns - 1);

    if (checkBattleOutcome()) {
      finished = true;
      return;
    }

    // Новый ход Тани
    state.battleTurn++;
    state.totalTurns++;
    if (h.blockRetainNext) {
      h.blockRetainNext = 0;
    } else {
      h.block = Math.round(T("turn_block")) + (state.mode === "raid" ? getRaidBonus("turn_block") : 0) + getItemEffect("block_per_turn");
    }
    const rageBlockPct = T("rage_to_block");
    if (rageBlockPct > 0 && h.rage > 0) h.block += Math.round(h.rage * rageBlockPct);
    h.combo = 0;
    state.lastPlayedCardId = null;
    const bonusEnergy = state.mode === "raid" ? getRaidBonus("energy") : 0;
    h.energy = Math.max(1, h.maxEnergy + bonusEnergy - h.energyPenaltyNext + (h.bonusEnergyNext || 0));
    h.bonusEnergyNext = 0;
    if (state.battleTurn % 3 === 0) h.energy += getItemEffect("energy_every_3") + T("every3_energy");
    if (state.mode === "raid" && state.raid) {
      const used = state.raid.allyUsedThisTurn || {};
      const activeIds = state.activeAllies || Object.keys(state.allies || {});
      state.raid.allyIdleDmgPct = (state.raid.allyIdleDmgPct || 0) + activeIds.filter((aid) => !used[aid]).length;
      state.raid.allyUsedThisTurn = {};
      state.raid._endAction = null;
      if (getBossMechVal(b, "s2_energy_null_t2") !== null && (b.phaseTurn || 0) === 2) {
        h.energy = 0;
        spawnFloat("hero-float-layer", "0 ОД!", "dmg");
        logMsg("Соня обнулила твои ОД!");
      }
      if (!state.raid.isSolo) {
        // Мировой рейд синкается с сервером; соло живёт на чекпойнтах.
      if (!b.isKent) {
        state.raid.turnsOnVlad = (state.raid.turnsOnVlad || 0) + 1;
      }
      await syncRaidToServer(false);
      if ((RAID_STATE.current_hp ?? 1) <= 0) {
        finished = true;
        await finishRun(true);
        return;
      }
      if (!b.isKent) {
        const srvHp = Math.max(0, RAID_STATE.current_hp ?? b.hp);
        const srvMax = Math.max(1, RAID_STATE.max_hp || b.maxHp || 500000);
        if (srvHp !== b.hp) {
          b.hp = srvHp;
          b.max_hp = srvMax;
          b.maxHp = srvMax;
          syncBossRaidPhaseUI(b);
        }
        const gBracket = getRaidBracket(RAID_STATE.current_hp, RAID_STATE.max_hp);
        const myKents = state.raid.kentsKilled || 0;
        if ((state.raid.turnsOnVlad || 0) >= 5) {
          state.raid.turnsOnVlad = 0;
          state.raid._endAction = myKents < gBracket ? "reward_then_kent" : "reward_resume_vlad";
        } else if (state.raid.caughtUpMode && myKents < gBracket) {
          state.raid._endAction = "spawn_kent";
        }
      }
      }
    }
    h.energyPenaltyNext = 0;
    const drawCount = Math.max(2, 4 - h.handPenaltyNext);
    h.handPenaltyNext = 0;

    if (h.reflectTurns > 0) h.reflectTurns--;
    if (h.vulnerableTurns > 0) h.vulnerableTurns--;
    if (h.depressionTurns > 0) h.depressionTurns--;
    if (h.critBuffTurns > 0) h.critBuffTurns--;
    if (h.critBuffTurns <= 0) h.critBuffPct = 0;
    if (h.heroDmgBuffTurns > 0) h.heroDmgBuffTurns--;
    if (h.heroDmgBuffTurns <= 0) h.heroDmgBuffPct = 0;
    if (h.debuffImmuneTurns > 0) h.debuffImmuneTurns--;
    if (h.evadeTurns > 0) h.evadeTurns--;
    if (h.pohuism > 0) h.pohuism--;

    if (b.weakTurns > 0) b.weakTurns--;
    if (sonyaWeakProc) b.weakTurns = Math.max(b.weakTurns || 0, 1);
    if (b.vulnTurns > 0) b.vulnTurns--;
    if (b.evadeTurns > 0) b.evadeTurns--;
    if (b.reflectTurns > 0 && b.reflectTurns < 99) b.reflectTurns--;

    if (state.allies) {
      Object.entries(state.allies).forEach(([id, al]) => {
        if (al.cd > 0) al.cd--;
        if (!al.incapacitated && !(al.unavailableTurns > 0)) {
          al.charge = Math.min(3, (al.charge || 0) + 1);
          if (!state.allyCharge) state.allyCharge = {};
          state.allyCharge[id] = al.charge;
        } else if (al.unavailableTurns > 0) {
          al.unavailableTurns -= 1;
        }
      });
    }
    if (state.cardCooldowns) {
      Object.keys(state.cardCooldowns).forEach((cid) => {
        if (state.cardCooldowns[cid] > 0) state.cardCooldowns[cid]--;
        if (state.cardCooldowns[cid] <= 0) delete state.cardCooldowns[cid];
      });
    }

    drawCards(drawCount);
    dealAnimationNeeded = true;
    if (didLockAttack && state.hand.length > 0) {
      state.lockedCardIdx = Math.floor(combatRandom() * state.hand.length);
    }
    pickNextBossMove();
  } catch (err) {
    console.error("endTurn error:", err);
    logMsg("Ошибка хода, попробуй ещё раз.");
  } finally {
    finishCombatAction();
    if (!finished) {
      const endAct = (state.mode === "raid" && state.raid) ? state.raid._endAction : null;
      if (state.raid) state.raid._endAction = null;
      if (endAct === "spawn_kent") {
        state.busy = true;
        renderBattle();
        logMsg(`${(state.boss && state.boss.name) || "Босс"} потерял 5% HP — выходит глобальный кент!`);
        setTimeout(() => startRaidEncounter(true), VIS(450));
      } else {
        state.busy = false;
        renderBattle();
        if (state.mode === "raid") saveRunProgress(true);
        else saveRunProgress();
        advanceTutorial("end_turn");
        if (endAct === "reward_then_kent" || endAct === "reward_resume_vlad") {
          state.raid.afterRewardTarget = (endAct === "reward_then_kent") ? "kent" : "resume_vlad";
          openRewardScreen({ isCreep: true, name: "Прокачка (5 ходов)", rating: 0 }, 0);
        }
      }
    }
  }
}

async function advanceAfterReward() {
  if (state && state._rewardAdvancing) return;
  if (state) state._rewardAdvancing = true;
  try {
  // Do not retire an active server battle just because the local victory
  // animation finished a few frames earlier. Wait for the canonical status.
  const settled = await waitForServerCaptureFinish();
  if (!settled) {
    if (typeof showToast === "function") showToast("Ждём подтверждение сервера. Нажми ещё раз через секунду.");
    return;
  }
  state.pendingReward = null;
  if (state.mode === "raid" && state.raid && state.raid.isSolo) {
    const target = state.raid.afterRewardTarget || "kent";
    state.raid.afterRewardTarget = "kent";
    startRaidEncounter(target !== "vlad");
    return;
  }
  if (state.mode === "raid") {
    const target = (state.raid && state.raid.afterRewardTarget) || "resume_vlad";
    if (state.raid) state.raid.afterRewardTarget = "resume_vlad";
    if (RAID_STATE && (RAID_STATE.current_hp ?? 1) <= 0) {
      finishRun(true);
      return;
    }
    if (target === "kent") {
      startRaidEncounter(true);
      return;
    }
    if (target === "vlad") {
      startRaidEncounter(false);
      if (state.boss && state.boss.phaseNum) enqueueRaidStoryUpTo(state.boss.phaseNum);
      return;
    }
    state.busy = false;
    showScreen("battle");
    renderBattle();
    syncRaidToServer(false);
    return;
  }
  if (state.mode === "endless") {
    const e = ensureEndlessState();
    if (state.endlessServer) {
      let data = null;
      try {
        data = state._pendingScore ? await state._pendingScore : null;
      } catch (err) {
        console.warn("endless score route refresh failed", err);
      }
      if (!data || data.accepted !== true) {
        try {
          const b = state.boss || {};
          const progressStage = (Number(state.stageIndex) || 0) + 1;
          data = await submitScoreToServer(false, Math.max(1, progressStage), true, b.isElite ? "elite" : (b.isCreep ? "creep" : "boss"));
        } catch (err) {
          console.warn("endless score retry failed", err);
        }
      }
      if (!data || data.accepted !== true) {
        state._pendingScore = null;
        if (typeof showToast === "function") showToast("Сервер не подтвердил узел. Повтори награду через секунду.");
        return;
      }
      if (data.endless) applyEndlessRoute(data.endless);
      state._pendingScore = null;
      // completeEndlessBattle already counted this fight. e.buffs points at
      // the route snapshot, which must stay intact if the refresh is offline.
      finishEndlessNode();
      return;
    }
    const tcfg = ((CONFIG && CONFIG.endless) || {}).tokens || {};
    const kind = e.kind || "wave";
    e.tokens += (tcfg[kind] || 0);
    ["atk", "summon"].forEach((k) => { if (e.buffs[k] > 0) e.buffs[k] -= 1; });
    logMsg(`Узел пройден: +${tcfg[kind] || 0} талонов смены (всего ${e.tokens}).`);
    finishEndlessNode();
    return;
  }
  if (state.boss && state.boss.isCreep) {
    const nextWave = state.boss.isElite ? 2 : state.waveIndex + 1;
    // Шаг 2 — развилка: пока путь не выбран, боёв нет (элита стартует сразу из выбора А).
    if (nextWave === 1 && !(state.fork && state.fork.st === state.stageIndex && state.fork.done)) {
      openForkScreen();
      return;
    }
    startEncounter(state.stageIndex, nextWave);
  } else {
    startEncounter(state.stageIndex + 1, 0);
  }
  } finally {
    if (state) state._rewardAdvancing = false;
  }
}

// «1 раз за бой»: заряд воскрешения Лизы не переносится на следующий бой.
function resetHeroReviveForNewBattle() {
  if (!state || !state.hero) return;
  state.hero.reviveCharge = 0;
  state.hero.reviveUsed = false;
  state.hero.passiveUsed = false;
}

function checkBattleOutcome(victoryDelayMs = VIS(700)) {
  if (typeof COMBAT_CAPTURE !== "undefined" && COMBAT_CAPTURE && COMBAT_CAPTURE.serverBattle && COMBAT_CAPTURE.pendingSnapshot) {
    if ((state.boss && state.boss.hp <= 0) || (state.hero && state.hero.hp <= 0)) {
      finishCombatAction();
    }
  }
  if (state.hero.hp <= 0 && (state.hero.reviveCharge || 0) > 0 && !state.hero.reviveUsed) {
    // «Снова дать Кириллу»: единственное воскрешение за бой.
    state.hero.reviveUsed = true;
    state.hero.reviveCharge = 0;
    state.hero.hp = Math.max(1, Math.round((state.hero.maxHp || 1) * 0.5));
    spawnFloat("hero-float-layer", "КИРИЛЛ ВЕРНУЛСЯ!", "heal");
    playAnimeFX("heal", "hero-float-layer", { label: "СНОВА ДАТЬ КИРИЛЛУ!", color: "#6ae08c" });
    playReviveReaction();
    logMsg(`«Снова дать Кириллу»: смерть отменена, ГГ встаёт с ${state.hero.hp} HP!`);
  }
  if (state.hero.hp <= 0 && Array.isArray(state.teamRoster) && state.teamRoster.length) {
    if (!Array.isArray(state.injuredHeroes)) state.injuredHeroes = [];
    if (!state.injuredHeroes.includes(state.heroId)) state.injuredHeroes.push(state.heroId);
    const curIdx = state.teamRoster.indexOf(state.heroId);
    const nextHero = state.teamRoster.find((hid, i) => i > curIdx && !state.injuredHeroes.includes(hid))
      || state.teamRoster.find((hid) => hid !== state.heroId && !state.injuredHeroes.includes(hid));
    if (nextHero) {
      state.hero.block = 0;
      swapLocalHero(nextHero, 0.75);
    }
  }
  if (state.hero.hp <= 0 && state.boss.hp > 0) {
    state.busy = true;
    closeTutorial(false);
    finishRun(false);
    return true;
  }

  // Simultaneous death counts as a win: revive the hero on 1 HP so the run stays resumable.
  if (state.boss.hp <= 0 && state.hero.hp <= 0) state.hero.hp = 1;

  if (state.boss.hp <= 0) {
    if (state.mode === "raid") {
      state.busy = true;
      $("boss-poop-stamp").classList.remove("hidden");
      if (state.boss.isKent) {
        state.raid.kentsKilled = (state.raid.kentsKilled || 0) + 1;
        playAnimeFX("ko", "boss-float-layer", { label: "КЕНТ ПОВЕРЖЕН!" });
        if (state.raid.isSolo) {
          const kentCount = Number(state.raid.soloCfg.kent_count) || (state.raid.eventCfg.kents || []).length;
          state.raid.afterRewardTarget = (state.raid.kentsKilled >= kentCount) ? "vlad" : "kent";
          logMsg(`Кент повержен! (${state.raid.kentsKilled}/${kentCount}). Забирай награду.`);
          setTimeout(async () => {
            await postSoloCheckpoint({ boss_hp: null, phase_index: 0, battleWon: true, enemyKind: "creep" });
            openRewardScreen({ isCreep: true, name: "Кент повержен!", rating: 0 }, 0);
          }, victoryDelayMs);
        } else {
          logMsg(`Кент повержен! (${state.raid.kentsKilled}/19). Крутим рулетку!`);
          syncRaidToServer(false, false, true, "creep");
          setTimeout(() => openRaidRoulette(), victoryDelayMs);
        }
      } else if (state.raid.isSolo) {
        setTimeout(async () => {
          await postSoloCheckpoint({ boss_hp: 0, phase_index: state.boss.phaseNum || 5 });
          await finishRun(true);
        }, victoryDelayMs);
      } else {
        setTimeout(async () => {
          await syncRaidToServer(false, false, true, "boss");
          if ((RAID_STATE.current_hp ?? 0) <= 0) {
            await finishRun(true);
          } else {
            state.boss.hp = Math.max(1, RAID_STATE.current_hp);
            state.busy = false;
            logMsg(`Достигнут лимит урона за сегодня (UTC+7). У ${state.boss.name} ещё ${state.boss.hp.toLocaleString("ru-RU")} HP.`);
            renderBattle();
          }
        }, victoryDelayMs);
      }
      return true;
    }
    state.busy = true;
    if (tutActive) {
    const tutSteps = getActiveTutorialSteps();
    // Do not mark the tutorial as seen just because the enemy died mid-step.
    closeTutorial(tutStepIdx >= tutSteps.length - 1);
  }
    $("boss-poop-stamp").classList.remove("hidden");
    playAnimeFX("ko", "boss-float-layer", { label: state.boss.isCreep ? "ВЫНЕСЕН!" : "ОПУЩЕН!" });
    const b = state.boss;
    if (state.mode === "story" && !state.secretBossId && !state.actId && !b.isCreep && typeof announceCaseClosure === "function" && announceCaseClosure(b.stage)) {
      state.caseClosedNow = Number(b.stage) || 0;
    }
    const speedBonus = Math.max(15, 160 - state.battleTurn * 15);
    const earned = (Number(b.score_reward) || 200) + speedBonus + (b.isCreep ? Math.floor(state.hero.hp / 2) : state.hero.hp);
    state.score = (Number(state.score) || 0) + earned;
    state.actScore = (Number(state.actScore) || 0) + earned;

    const progressStage = state.stageIndex + 1;
    const isSpecialMode = Boolean(state.actId || state.secretBossId);
    const isFinalBoss = isSpecialMode || (state.mode !== "endless" && !b.isCreep && (Number(b.stage) >= 8 || state.stageIndex >= 7));
    if (isFinalBoss) {
      // Финальный клир отправляем одним запросом: и победа над боссом, и награда за забег.
      setTimeout(() => finishRun(true), victoryDelayMs);
    } else {
      state._pendingScore = submitScoreToServer(false, Math.max(1, progressStage), true, b.isElite ? "elite" : (b.isCreep ? "creep" : "boss"));
      setTimeout(() => openRewardScreen(b, earned, b.isElite ? { minRarity: "rare" } : {}), victoryDelayMs);
    }
    return true;
  }
  return false;
}

// Local runs only. Reading the candidate never touches a pile.
function weakestLocalCardIndex() {
  const deck = state.deck || [];
  if (!deck.length) return -1;
  // уники героя не удаляем — иначе пропадут его ульт-карты
  const heroObj = (CONFIG && CONFIG.heroes && CONFIG.heroes[state.heroId]) || {};
  const uniqueIds = new Set(((heroObj.unique_cards) || []).map((u) => u && u.id));
  const candidates = deck.map((_, i) => i).filter((i) => !uniqueIds.has(deck[i]));
  if (!candidates.length) return -1;
  const costOf = (cid) => ((CONFIG.cards && CONFIG.cards[cid]) ? CONFIG.cards[cid].cost : 99);
  const levels = state.cardLevels || {};
  let idx = candidates[0];
  for (const i of candidates) {
    const ci = costOf(deck[i]);
    const cb = costOf(deck[idx]);
    if (ci < cb || (ci === cb && (levels[deck[i]] || 1) < (levels[deck[idx]] || 1))) idx = i;
  }
  return idx;
}

function removeWeakestCardFromDeck() {
  const idx = weakestLocalCardIndex();
  if (idx < 0) return null;
  const [cid] = state.deck.splice(idx, 1);
  [state.drawPile, state.hand, state.discardPile].forEach((pile) => {
    if (!Array.isArray(pile)) return;
    const j = pile.indexOf(cid);
    if (j >= 0) pile.splice(j, 1);
  });
  logMsg(`Из колоды убрана карта «${(CONFIG.cards[cid] && CONFIG.cards[cid].name) || cid}».`);
  return cid;
}

function rewardCardMetaHtml(cardId) {
  const deck = Array.isArray(state.deck) ? state.deck : [];
  const copies = deck.filter((id) => id === cardId).length;
  const selected = new Set(deck);
  const syn = ((CONFIG && Array.isArray(CONFIG.synergies)) ? CONFIG.synergies : []).find((s) => s && (
    (s.a === cardId && selected.has(s.b)) || (s.b === cardId && selected.has(s.a))
  ));
  if (!copies && !syn) return "";
  const partnerId = syn && (syn.a === cardId ? syn.b : syn.a);
  const partner = partnerId && CONFIG.cards ? CONFIG.cards[partnerId] : null;
  const parts = [];
  if (copies) parts.push(`Уже в колоде: ${copies}`);
  if (syn) parts.push(`Синергия с «${escHtml((partner && partner.name) || partnerId || "")}»: ${escHtml(syn.desc || "")}`);
  return `<div class="reward-card-meta">${parts.join(" · ")}</div>`;
}

function openRewardScreen(defeatedEnemy, earned, opts = {}) {
  const prevOptions = (defeatedEnemy && defeatedEnemy.options) || null;
  state.pendingReward = {
    isCreep: !!defeatedEnemy.isCreep,
    isElite: !!defeatedEnemy.isElite,
    name: defeatedEnemy.name,
    rating: defeatedEnemy.rating,
    minRarity: opts.minRarity || null,
    earned,
    // Выбор награды переживает сворачивание/перезагрузку: id опций не перегенерируются.
    options: {
      items: Array.isArray(prevOptions && prevOptions.items) ? prevOptions.items.slice() : null,
      cards: Array.isArray(prevOptions && prevOptions.cards) ? prevOptions.cards.slice() : null
    }
  };
  const stampEl = $("reward-stamp");
  if (stampEl) {
    stampEl.innerHTML = defeatedEnemy.isElite
      ? `ЭЛИТА ВЫНЕСЕНА!`
      : (defeatedEnemy.isCreep
        ? `ШЕСТЁРКА ВЫНЕСЕНА!`
        : `ОПУЩЕН В ${ico("poop", "px-ico-lg", "говно")}!`);
  }
  $("reward-title").textContent = defeatedEnemy.isCreep
    ? `${defeatedEnemy.name} повержен!`
    : `${defeatedEnemy.name} (${defeatedEnemy.rating}/10) повержен!`;
  $("reward-summary").textContent = state.mode === "raid" && state.raid
    ? `Урон за рейд: ${(state.raid.runDamage || 0).toLocaleString("ru-RU")} · Кентов: ${state.raid.kentsKilled || 0}`
    : `+${earned} очков · Текущий счёт: ${state.score}`;
  if (state.mode === "story" && state.boss?.id === "creep_vanya_1" && defeatedEnemy.isCreep) {
    if (stampEl) stampEl.textContent = "147 · ДВЕРЬ ОТКРЫТА";
    $("reward-title").textContent = "Таня: «Теперь свободен».";
  }
  const rewardCase = $("reward-case");
  if (rewardCase) {
    const closedStage = Number(state.caseClosedNow) || 0;
    const file = closedStage && typeof caseFile === "function" ? caseFile(closedStage) : null;
    if (file) {
      rewardCase.innerHTML = `
        <div class="reward-case-head"><span class="case-status is-closed">ДЕЛО ЗАКРЫТО</span><strong>${escHtml(file.title)}</strong></div>
        <div class="reward-case-clue">${escHtml(file.clue_clear)}</div>
        <div class="muted">Улика 2/2 добавлена в досье. +2 HP к архиву.</div>`;
      rewardCase.classList.remove("hidden");
      state.caseClosedNow = 0;
    } else {
      rewardCase.innerHTML = "";
      rewardCase.classList.add("hidden");
    }
  }

  // Награда: 1 из 3 предметов на заход (spec 6.1). Стакаются, пока хватает пула.
  if (!Array.isArray(state.items)) state.items = [];
  const container = $("reward-options");

  const solo = !!(state.mode === "raid" && state.raid && state.raid.isSolo);
  const restHeal = solo ? Math.max(1, Math.round(state.hero.maxHp * 0.2)) : (defeatedEnemy.isCreep ? 16 : 30);
  const effectiveHeal = Math.max(0, Math.min(restHeal, state.hero.maxHp - state.hero.hp));
  const restBtn = document.createElement("button");
  restBtn.className = "reward-choice";
  restBtn.innerHTML = solo
    ? `<div class="item-tag">ОТДЫХ 20%</div><div><strong>Костёр</strong><div class="muted">Восстанавливает +${restHeal} HP (20% макс. HP).</div></div>`
    : `
    <img src="/game/assets/cards/card_carbonara.webp" onerror="this.src='/game/assets/card_back.jpg'" />
    <div>
      <strong>Кухня с Ритой (Отдых)</strong>
      <div class="muted">${effectiveHeal ? `+${effectiveHeal} HP · ${state.hero.hp} → ${state.hero.hp + effectiveHeal}` : "Здоровье полное. Отдых не добавит HP."}</div>
    </div>
  `;
  restBtn.onclick = () => {
    state.hero.hp = Math.min(state.hero.maxHp, state.hero.hp + restHeal);
    window.GameSFX.heal();
    advanceAfterReward();
  };

  const removeWeakestBtn = solo ? document.createElement("button") : null;
  if (removeWeakestBtn) {
    removeWeakestBtn.className = "reward-choice";
    removeWeakestBtn.innerHTML = `<div class="item-tag">ЧИСТКА КОЛОДЫ</div><div><strong>Убрать слабую карту</strong><div class="muted">Удаляет самую дешёвую (затем низкоуровневую) карту из колоды на этот забег.</div></div>`;
    removeWeakestBtn.onclick = () => {
      removeWeakestCardFromDeck();
      window.GameSFX.click();
      advanceAfterReward();
    };
  }

  const riskBtn = state.mode !== "raid" && Number(state.hero.hp) > 10
    && !(Number(state.hero.heroDmgBuffTurns) > 0) ? document.createElement("button") : null;
  if (riskBtn) {
    riskBtn.className = "reward-choice";
    riskBtn.innerHTML = `<div class="item-tag">РИСК</div><div><strong>Второе дыхание</strong><div class="muted">−10 HP сейчас. +15% урона на 2 хода следующего боя.</div></div>`;
    riskBtn.onclick = async () => {
      if (state._riskBusy) return;
      const applyRisk = (hp, buff, token) => {
        state.hero.hp = Math.max(1, Math.min(state.hero.maxHp, Number(hp) || state.hero.hp - 10));
        state._riskDmgBuff = { pct: Number(buff?.pct) || 0.15, turns: Math.max(1, Number(buff?.turns) || 2) };
        state._riskToken = String(token || "") || null;
        state.hero.heroDmgBuffPct = state._riskDmgBuff.pct;
        state.hero.heroDmgBuffTurns = state._riskDmgBuff.turns;
      };
      if (!TOKEN) {
        // Guest demo: no server verification, and /score is unavailable anyway.
        applyRisk(state.hero.hp - 10, { pct: 0.15, turns: 2 }, null);
        sfx("energy");
        saveRunProgress();
        advanceAfterReward();
        return;
      }
      state._riskBusy = true;
      try {
        if (TOKEN && typeof buildRunSavePayload === "function" && typeof apiFetch === "function") {
          await apiFetch("/api/game/save", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: TOKEN, save: buildRunSavePayload() }),
          }, 5000).catch(() => {});
        }
        const purchaseId = (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function")
          ? crypto.randomUUID()
          : `risk-${Date.now()}-${Math.random().toString(16).slice(2)}`;
        const res = await apiFetch("/api/game/run/risk", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: TOKEN, run_id: state.runId, purchase_id: purchaseId }),
        }, 8000);
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || data.ok !== true) {
          if (typeof showToast === "function") showToast(data?.error === "risk_hp_too_low" ? "Для риска нужно больше 10 HP." : "Сервер не подтвердил риск. Попробуй ещё раз.");
          return;
        }
        applyRisk(data.hp, data.buff, data.token || purchaseId);
        logMsg("Риск: −10 HP. Следующий бой начнётся с +15% урона на 2 хода.");
        sfx("energy");
        saveRunProgress();
        advanceAfterReward();
      } catch (_) {
        if (typeof showToast === "function") showToast("Сервер не подтвердил риск. Попробуй ещё раз.");
      } finally {
        state._riskBusy = false;
      }
    };
  }

  // «Карта в колоду»: common 60 / rare 30 / epic 10, без легендарок и уников героя.
  const CARD_REWARD_WEIGHTS = { common: 60, rare: 30, epic: 10 };
  const cardRewardPool = () => {
    const cards = (CONFIG && CONFIG.cards) ? CONFIG.cards : null;
    if (!cards || !Array.isArray(state.deck)) return [];
    const heroObj = (CONFIG.heroes && CONFIG.heroes[state.heroId]) || {};
    const uniqueIds = new Set(((heroObj.unique_cards) || []).map((u) => u && u.id));
    const ownedMap = (typeof META !== "undefined" && META && META.cards) || null;
    return Object.values(cards).filter((c) => c && c.id && CARD_REWARD_WEIGHTS[c.rarity] && !uniqueIds.has(c.id) && (!ownedMap || c.starter || Number(ownedMap[c.id]) > 0));
  };
  const cardSynergyPool = () => {
    const deck = new Set(state.deck || []);
    return cardRewardPool().filter((c) => ((CONFIG && Array.isArray(CONFIG.synergies)) ? CONFIG.synergies : [])
      .some((s) => s && ((s.a === c.id && deck.has(s.b)) || (s.b === c.id && deck.has(s.a)))));
  };
  const pickRewardCards = (count) => {
    const deckCounts = {};
    for (const cid of (state.deck || [])) deckCounts[cid] = (deckCounts[cid] || 0) + 1;
    const avail = cardRewardPool().filter((c) => {
      if (Number(c.cooldown) > 0) return (deckCounts[c.id] || 0) < 1;
      const copies = deckCounts[c.id] || 0;
      if (copies < 2) return true;
      const chance = copies === 2 ? 0.10 : copies === 3 ? 0.05 : Math.max(0.01, 0.05 / Math.pow(2, copies - 3));
      return combatRandom() < chance;
    });
    const out = [];
    const takeWeighted = (pool) => {
      const total = pool.reduce((s, c) => s + CARD_REWARD_WEIGHTS[c.rarity], 0);
      let r = combatRandom() * total;
      let idx = pool.length - 1;
      for (let i = 0; i < pool.length; i++) {
        r -= CARD_REWARD_WEIGHTS[pool[i].rarity];
        if (r <= 0) { idx = i; break; }
      }
      return pool[idx];
    };
    // Один слот всегда под карту, которая уже собирает синергию с колодой.
    const synergyPool = cardSynergyPool().filter((c) => avail.includes(c));
    if (synergyPool.length && out.length < count) {
      const pick = takeWeighted(synergyPool);
      out.push(pick);
      avail.splice(avail.indexOf(pick), 1);
    }
    while (out.length < count && avail.length) {
      const pick = takeWeighted(avail);
      out.push(pick);
      avail.splice(avail.indexOf(pick), 1);
    }
    return out;
  };

  const renderRewardChoices = () => {
    container.innerHTML = "";
    // Кап предметов за забег: снежный ком реликвий срезаем (баланс-патч: см. симуляции).
    const runItemCap = 14;
    const atItemCap = state.items.length >= runItemCap;
    const floorRank = (typeof ITEM_RARITY_RANK !== "undefined" && state.pendingReward && state.pendingReward.minRarity)
      ? (ITEM_RARITY_RANK[state.pendingReward.minRarity] || 0) : 0;
    const fullPool = (((CONFIG && Array.isArray(CONFIG.items)) ? CONFIG.items : []).slice());
function itemDropWeight(it) {
  if (!it) return 1;
  const fx = it.effects || {};
  const tags = Array.isArray(it.tags) ? it.tags : [];
  let w = 1;
  if (tags.includes("crit") || fx.crit_pct || fx.crit_dmg || fx.crit_heal || it.id === "nozhka_stula_pgvgv" || it.id === "adrenalin_biyska") {
    w += Math.max(0, Number(T("item_weight_crit")) || 0);
  }
  if (tags.includes("def") || fx.turn_block || fx.thorns_when_block || it.id === "tolstyy_pled" || it.id === "kassovyy_shchit") {
    w += Math.max(0, Number(T("item_weight_def")) || 0);
  }
  if (tags.includes("summon") || fx.summon_atk || fx.summon_hp || fx.summon_death_energy || it.id === "licenziya_stazhera" || it.id === "megafon_nachalnika") {
    w += Math.max(0, Number(T("item_weight_summon")) || 0);
  }
  if (tags.includes("toxic") || fx.poison_bonus || fx.burn_no_decay || it.id === "prokisshiy_balzam" || it.id === "probityy_ballonchik") {
    w += Math.max(0, Number(T("item_weight_toxic")) || 0);
  }
  return Math.max(0.1, w);
}

function pickWeightedItem(pool) {
  if (!Array.isArray(pool) || !pool.length) return null;
  const weights = pool.map(itemDropWeight);
  const total = weights.reduce((a, b) => a + b, 0);
  let r = combatRandom() * total;
  for (let i = 0; i < pool.length; i++) {
    r -= weights[i];
    if (r <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

function pickWeightedItems(pool, count) {
  const avail = pool.slice();
  const out = [];
  while (out.length < count && avail.length) {
    const pick = pickWeightedItem(avail);
    if (!pick) break;
    out.push(pick);
    const idx = avail.indexOf(pick);
    if (idx >= 0) avail.splice(idx, 1);
  }
  return out;
}

    const floorPool = floorRank > 0
      ? fullPool.filter((it) => (ITEM_RARITY_RANK[it.rarity] || 0) >= floorRank)
      : fullPool;
    const itemPool = floorPool.length ? floorPool : fullPool;
    const unownedItems = itemPool.filter((it) => it && !state.items.includes(it.id));
    const choiceCount = Math.max(3, Math.round(T("item_choices") || 0));
    const savedItemIds = state.pendingReward && state.pendingReward.options && Array.isArray(state.pendingReward.options.items)
      ? state.pendingReward.options.items : null;
    const poolById = new Map(fullPool.map((it) => [it && it.id, it]));
    const savedItems = savedItemIds ? savedItemIds.map((id) => poolById.get(id)).filter(Boolean) : [];
    const reuseSaved = !atItemCap && savedItems.length === choiceCount;
    const itemOptions = atItemCap
      ? []
      : (reuseSaved ? savedItems : pickWeightedItems(unownedItems.length >= choiceCount ? unownedItems : itemPool, choiceCount));
    if (!atItemCap && !reuseSaved) state.pendingReward.options.items = itemOptions.map((it) => it.id);
    if (atItemCap) {
      // Тег внутрь контейнера опций не добавляем: лишний «выбор» без onclick ломает и ботов, и UI-пикеры.
      restBtn.innerHTML = solo
        ? `<div class="item-tag">ОТДЫХ 20%</div><div><strong>Костёр</strong><div class="muted">Рюкзак полон (${runItemCap} предметов за забег) — только отдых: +${restHeal} HP.</div></div>`
        : `
        <img src="/game/assets/cards/card_carbonara.webp" onerror="this.src='/game/assets/card_back.jpg'" />
        <div>
          <strong>Кухня с Ритой (Отдых)</strong>
          <div class="muted">Рюкзак полон (${runItemCap} предметов за забег). Восстанавливает +${restHeal} HP перед следующим боем!</div>
        </div>`;
    }
    itemOptions.forEach((item) => {
      const btn = document.createElement("button");
      btn.className = "reward-choice item-choice";
      btn.innerHTML = `
        <img class="item-reward-ico" src="${escHtml(item.art || `/game/assets/items/item_${item.id}.webp`)}" onerror="this.style.display='none'" alt="" />
        <div>
          <strong>${escHtml(item.name || item.id)}</strong>
          <div class="muted">${escHtml(item.desc || "")}</div>
        </div>
      `;
      btn.onclick = () => {
        state.items.push(item.id);
        window.GameSFX.shield();
        if (state.mode === "raid") syncRaidToServer(false);
        advanceAfterReward();
      };
      container.appendChild(btn);
    });
    if (T("item_reroll") && !state._itemRerollUsed && !atItemCap) {
      const rerollBtn = document.createElement("button");
      rerollBtn.className = "reward-choice";
      rerollBtn.innerHTML = `
        <div class="item-tag">РЕРОЛЛ</div>
        <div>
          <strong>Блат на складе</strong>
          <div class="muted">Бесплатный реролл предметов (1 раз за забег).</div>
        </div>
      `;
      rerollBtn.onclick = () => {
        state._itemRerollUsed = true;
        if (state.pendingReward && state.pendingReward.options) state.pendingReward.options.items = null;
        renderRewardChoices();
        saveRunProgress();
      };
      container.appendChild(rerollBtn);
    }
    if (cardRewardPool().length) {
      const synergyReady = cardSynergyPool().length > 0;
      const cardBtn = document.createElement("button");
      cardBtn.className = "reward-choice";
      cardBtn.innerHTML = `<div class="item-tag">КАРТА В КОЛОДУ</div><div><strong>Карта в колоду</strong><div class="muted">Выбери 1 из 3 карт — колода растёт до конца забега.${synergyReady ? " Одна из них гарантированно соберёт синергию с текущей колодой." : ""}</div></div>`;
      cardBtn.onclick = () => {
        const savedCardIds = state.pendingReward && state.pendingReward.options && Array.isArray(state.pendingReward.options.cards)
          ? state.pendingReward.options.cards : null;
        const allCards = (CONFIG && CONFIG.cards) || {};
        const savedCards = savedCardIds ? savedCardIds.map((id) => allCards[id]).filter(Boolean) : [];
        const options = savedCards.length ? savedCards : pickRewardCards(3);
        if (options.length && !savedCards.length) {
          state.pendingReward.options.cards = options.map((c) => c.id);
          saveRunProgress();
        }
        if (!options.length) {
          logMsg("Карта в колоду недоступна: пул карт пуст — выбор предметов.");
          renderRewardChoices();
          return;
        }
        container.innerHTML = "";
        options.forEach((card) => {
          const view = (typeof getCardView === "function" && getCardView(card.id)) || card;
          const name = view.displayName || view.name || card.id;
          const btn = document.createElement("button");
          btn.className = "reward-choice";
          btn.innerHTML = `
            <img decoding="async" src="${escHtml(view.art || "/game/assets/card_back.jpg")}" onerror="this.src='/game/assets/card_back.jpg'" alt="" />
            <div>
              <strong>${escHtml(name)}</strong>
              <div class="muted">${escHtml(String(view.cost ?? 0))} ОД · ${escHtml(view.short_desc || "")}</div>
              ${rewardCardMetaHtml(card.id)}
            </div>
          `;
          btn.onclick = async () => {
            if (state && state._rewardAdvancing) return;
            container.querySelectorAll("button").forEach((b) => { b.disabled = true; });
            state.deck.push(card.id);
            if (!Array.isArray(state.runRewardCards)) state.runRewardCards = [];
            state.runRewardCards.push(card.id);
            // Raid upgrades happen mid-battle and do not rebuild the draw pile.
            if (state.mode === "raid" && Array.isArray(state.drawPile)) {
              state.drawPile.push(card.id);
            }
            if (!state.cardLevels) state.cardLevels = {};
            state.cardLevels[card.id] = Math.max(1, Number(META && META.cards && META.cards[card.id]) || 1);
            logMsg(`В колоду добавлена карта «${name}».`);
            sfx("cardSelect");
            await advanceAfterReward();
            if (state && state.pendingReward && $("screen-reward") && !$("screen-reward").classList.contains("hidden")) {
              container.querySelectorAll("button").forEach((b) => { b.disabled = false; });
            }
          };
          container.appendChild(btn);
        });
      };
      container.appendChild(cardBtn);
    } else {
      logMsg("Карта в колоду недоступна: пул карт пуст — выбор предметов.");
    }
    container.appendChild(restBtn);
    if (riskBtn) container.appendChild(riskBtn);
    if (removeWeakestBtn && (state.deck || []).length > 8) container.appendChild(removeWeakestBtn);
  };
  renderRewardChoices();
  saveRunProgress();

  sfx("rewardEnter");
  showScreen("reward");
  // A previous choice near the bottom must not hide the next case clue.
  $("screen-reward").scrollTop = 0;
  triggerAnim($("reward-stamp"), "stamp-entry");
}

// Достижение «Стартовый забег»: стоковая колода и все напарницы 1-го уровня.
function isStarterLv1Run() {
  if (!state || state.mode !== "story") return false;
  const heroObj = (CONFIG && CONFIG.heroes && CONFIG.heroes[state.heroId]) || {};
  const uniqueIds = new Set(((heroObj.unique_cards) || []).map((u) => u.id));
  const deck = (state.deck || []).filter((id) => !uniqueIds.has(id)).sort().join(",");
  const base = getStartingDeckList(false).slice().sort().join(",");
  if (base !== deck) return false;
  const ids = state.activeAllies || Object.keys(state.allies || {});
  return ids.every((id) => (((META && META.allies && META.allies[id]) || {}).level || 1) === 1);
}

// Per-turn combat counters (s/u/k) are deltas of real in-game events, not UI state.
function battleLogCountersDelta() {
  const prev = state.battleLogCounters || { s: 0, u: 0, k: 0 };
  const cur = {
    s: Math.max(0, Math.round(Number(state.synergiesTriggered) || 0)),
    u: Math.max(0, Math.round(Number(state.summonsSpawned) || 0)),
    k: Math.max(0, Math.round(Number(state.raid && state.raid.kentsKilled) || 0)),
  };
  state.battleLogCounters = cur;
  return {
    s: Math.max(0, Math.min(20, cur.s - prev.s)),
    u: Math.max(0, Math.min(20, cur.u - prev.u)),
    k: Math.max(0, Math.min(5, cur.k - prev.k)),
  };
}

function recordBattleTurn() {
  if (!state) return;
  state.battleLog = Array.isArray(state.battleLog) ? state.battleLog : [];
  const total = Math.max(0, Math.round(Number(state.totalDamage) || 0));
  const prev = Math.max(0, Math.round(Number(state.battleLogTotal) || 0));
  state.battleLog.push({
    t: Math.max(1, Math.round(Number(state.battleTurn) || 1)),
    d: Math.max(0, total - prev),
    hp: Math.max(0, Math.round(Number(state.hero && state.hero.hp) || 0)),
    e: Math.max(0, Math.round(Number(state.hero && state.hero.energy) || 0)),
    ...battleLogCountersDelta(),
  });
  state.battleLogTotal = total;
}

// Server-replay recorder. It never changes combat: only snapshots the initial
// state and the actions, and the server re-simulates on /api/game/score.
// Hardmode is included: its final clear is replay-gated on the server.
let COMBAT_CAPTURE = null;
let serverCaptureFallbackWarned = false;
let lastHandSwipeAt = 0;

// Legacy/continued saves and transient start failures must remain playable.
// Their result is not eligible for the verified leaderboard, but blocking the
// whole run is worse: the player can still finish the story locally.
// Known server error codes get human text instead of raw identifiers.
const API_ERROR_TEXT = {
  deck_too_small: "В колоде должно быть минимум 8 карт",
  act_locked: "Этот акт ещё закрыт",
  encounter_mismatch: "Босс не принадлежит этому акту",
  hero_not_owned: "Герой не разблокирован",
  run_busy: "Забег уже идёт в другом окне",
  rate_limited: "Слишком часто — подожди пару секунд",
  score_busy: "Результат уже отправляется, подожди",
  stale_state: "Состояние боя устарело",
  action_conflict: "Конфликт действия — бой пересинхронизирован",
};

function useLocalCombatFallback(reason = "") {
  if (serverCaptureFallbackWarned) return;
  serverCaptureFallbackWarned = true;
  if (typeof trackEvent === "function") {
    trackEvent("combat_sync_error", { where: "run_start", reason: String(reason || "unknown"), stage: state ? (Number(state.stageIndex) + 1) : 0 });
  }
  if (typeof showToast === "function") {
    if (!TOKEN) {
      showToast("Гостевой забег · без рейтинга");
    } else if (API_ERROR_TEXT[reason]) {
      showToast(`${API_ERROR_TEXT[reason]}. Забег продолжится без рейтинга.`);
    } else {
      showToast(reason
        ? `Серверная проверка недоступна (${reason}). Результат не попадёт в рейтинг.`
        : "Серверная проверка недоступна. Результат не попадёт в рейтинг.");
    }
  }
}

function combatCaptureScope() {
  return Boolean(state
    && (state.mode === "story" || state.mode === "endless" || state.mode === "raid")
    && !state.legacyRun
    && Number(state.battleTurn) <= 1);
}

function ensureCombatCapture() {
  if (!combatCaptureScope()) return;
  const runId = String(state.runId || "");
  if (!runId) return;
  const captureKey = `${runId}:${Number(state.stageIndex) || 0}:${Number(state.waveIndex) || 0}`;
  if (COMBAT_CAPTURE && COMBAT_CAPTURE.key === captureKey) return;
  const h = state.hero || {};
  const b = state.boss || {};
  const setup = {
    seed: 0,
    hero: {
      id: String(state.heroId || "tanya"),
      hp: Number(h.hp) || 0,
      max_hp: Number(h.maxHp || h.max_hp) || 1,
      energy: Number(h.energy) || 0,
      energy_per_turn: Number(h.maxEnergy) || 3,
      block: Number(h.block) || 0,
      rage: Number(h.rage) || 0,
      combo: Number(h.combo) || 0,
      crit_next: Number(h.critNextBonus) || 0,
      crit_buff_turns: Number(h.critBuffTurns) || 0,
      crit_buff_pct: 0.2,
      crit_chance_bonus: (typeof T === "function" ? Number(T("crit")) || 0 : 0) + (Number(h.archiveCrit) || 0),
      crit_dmg_bonus: typeof T === "function" ? Number(T("crit_dmg")) || 0 : 0,
      atk_transfer: Number(h.atkTransfer) || 0,
      skip_enemy_turn: Number(h.skipEnemyTurn) || 0,
      hero_dmg_buff_pct: Number(h.heroDmgBuffPct) || 0,
      hero_dmg_buff_turns: Number(h.heroDmgBuffTurns) || 0,
      pohuism: Number(h.pohuism) || 0
    },
    boss: {
      id: String(b.id || ""),
      name: String(b.name || ""),
      hp: Number(b.hp) || 0,
      max_hp: Number(b.maxHp || b.max_hp) || 1,
      block: Number(b.block) || 0,
      atk: 0,
      atk_bonus: Number(b.atkBonus) || 0,
      temp_atk_bonus: Number(b.tempAtkBonus) || 0,
      rating: Number(b.rating) || 0,
      stage: Number(b.stage) || 0,
      is_creep: Boolean(b.isCreep),
      stun_resist: Number(b.stun_resist) || 0,
      moves: Array.isArray(b.moves) ? b.moves.map((m) => ({
        id: String(m.id || ""),
        type: m.type || "attack",
        dmg: Number(m.dmg) || 0,
        block: Number(m.block) || 0,
        self_dmg: Number(m.self_dmg) || 0,
        poison: Number(m.poison) || 0,
        burn: Number(m.burn) || 0,
        weak: Number(m.weak) || 0,
        vuln: Number(m.vuln) || 0,
        hits: Number(m.hits) || 0,
        atk_up: Number(m.atk_up) || 0,
        heal: Number(m.heal) || 0,
        tax: Number(m.tax) || 0,
        drain: Number(m.drain) || 0,
        frost: Number(m.frost) || 0,
        ...(m.summon ? { summon: m.summon } : {}),
        no_stack: Boolean(m.no_stack)
      })) : [],
      phase2: b.phase2Cfg || null,
      mechanic: b.mechanic || null
    },
    deck: Array.isArray(state.deck) ? state.deck.slice() : [],
    hand: Array.isArray(state.hand) ? state.hand.slice() : [],
    draw_pile: Array.isArray(state.drawPile) ? state.drawPile.slice() : [],
    discard_pile: Array.isArray(state.discardPile) ? state.discardPile.slice() : [],
    card_levels: { ...(state.cardLevels || {}) },
    items: Array.isArray(state.items) ? state.items.slice() : [],
    cooldowns: { ...(state.cardCooldowns || {}) },
    ally_cd: Object.fromEntries(Object.entries(state.allies || {}).map(([id, ally]) => [id, Math.max(0, Number(ally && ally.cd) || 0)])),
    enemy_summons: Array.isArray(state.enemySummons) ? state.enemySummons.map((s) => ({
      id: String(s.id || ""),
      name: String(s.name || s.id || ""),
      atk: Number(s.atk) || 0,
      hp: Number(s.hp) || 0,
      max_hp: Number(s.max_hp) || 0,
      tags: s.tags || null,
      value: Number(s.value) || 0,
      deathrattle_dmg: Number(s.deathrattle_dmg) || 0,
    })) : [],
    start_summons: Array.isArray(b.startSummons) ? b.startSummons.map((s) => ({
      id: String(s.id || ""),
      name: String(s.name || s.id || ""),
      atk: Number(s.atk) || 0,
      hp: Number(s.hp) || 0,
      max_hp: Number(s.max_hp) || 0,
      tags: s.tags || null,
      value: Number(s.value) || 0,
      deathrattle_dmg: Number(s.deathrattle_dmg) || 0,
    })) : [],
    last_played: state.lastPlayedCardId || null,
    ally_levels: (() => {
      const out = {};
      const source = (typeof META !== "undefined" && META && META.allies) || {};
      for (const id of Object.keys(source)) {
        out[id] = Math.max(1, Math.min(10, Number(source[id] && source[id].level) || 1));
      }
      return out;
    })(),
    ally_charge: (() => {
      const out = {};
      const source = (state && state.allyCharge) || {};
      for (const id of Object.keys(source)) out[id] = Math.max(0, Math.min(3, Number(source[id]) || 0));
      return out;
    })(),
    ally_sympathy_mult: (() => {
      const out = {};
      const tierMap = { 1: 0.75, 2: 0.85, 3: 1.0, 4: 1.15, 5: 1.25 };
      const idToTier = { hate: 1, dislike: 2, norm: 3, friends: 4, bratany: 5 };
      const rels = (typeof META !== "undefined" && META && Array.isArray(META.relations)) ? META.relations : [];
      const hId = String((state && state.heroId) || "tanya");
      for (const r of rels) {
        const fromId = r && (r.from_id || r.from_hero);
        const toId = r && (r.to_id || r.to_hero);
        const tierNum = (r && r.tier && typeof r.tier === "object")
          ? (idToTier[r.tier.id] || Number(r.tier.tier) || 3)
          : (Number(r && r.tier) || 3);
        if (fromId === hId && toId) {
          out[toId] = (r && r.tier && Number(r.tier.mult)) || tierMap[tierNum] || 1.0;
        }
      }
      return out;
    })(),
    ally_sympathy_tier: (() => {
      const out = {};
      const idToTier = { hate: 1, dislike: 2, norm: 3, friends: 4, bratany: 5 };
      const rels = (typeof META !== "undefined" && META && Array.isArray(META.relations)) ? META.relations : [];
      const hId = String((state && state.heroId) || "tanya");
      for (const r of rels) {
        const fromId = r && (r.from_id || r.from_hero);
        const toId = r && (r.to_id || r.to_hero);
        const tierNum = (r && r.tier && typeof r.tier === "object")
          ? (idToTier[r.tier.id] || Number(r.tier.tier) || 3)
          : (Number(r && r.tier) || 3);
        if (fromId === hId && toId) out[toId] = Math.max(1, Math.min(5, tierNum));
      }
      return out;
    })(),
    solo_mode: Boolean(state && state.soloMode),
    team_roster: Array.isArray(state && state.teamRoster) ? state.teamRoster.slice(0, 6) : undefined,
    act_id: (state && state.actId) ? String(state.actId) : undefined,
    run_reward_cards: Array.isArray(state && state.runRewardCards) ? state.runRewardCards.slice(0, 20) : [],
    hardmode_tier: (state && state.difficulty > 0) ? Math.min(5, Number(state.difficulty) || 0) : 0,
    secret_boss_id: (state && state.secretBossId) ? String(state.secretBossId) : undefined,
    tutorial: Boolean(typeof tutActive !== "undefined" && tutActive)
  };
  const battleId = state.mode === "endless"
    ? `e${Math.max(1, Number(state.endlessWave) || 1)}-${runId}-${Date.now()}`.slice(0, 64)
    : `s${Number(state.stageIndex) + 1}w${Number(state.waveIndex) || 0}-${runId}-${Date.now()}`.slice(0, 64);
  COMBAT_CAPTURE = {
    key: captureKey, runId, battleId, setup, actions: [], currentRolls: null, ticket: "",
    ready: false, serverBattle: false, version: 0, actionSeq: 0, pending: false, ticketPromise: null,
    pendingSnapshot: null, pendingStatus: "", battleMeta: null
  };
  const capture = COMBAT_CAPTURE;
  if (!TOKEN || typeof fetch !== "function") {
    useLocalCombatFallback();
    return;
  }
  if (state) state.busy = true;
  let startUnlockTimer = null;
  const unlockStartLock = () => {
    if (startUnlockTimer) {
      clearTimeout(startUnlockTimer);
      startUnlockTimer = null;
    }
    if (COMBAT_CAPTURE !== capture) return;
    if (state) state.busy = false;
    if (typeof renderBattle === "function") renderBattle();
  };
  startUnlockTimer = setTimeout(unlockStartLock, 3000);
  capture.ticketPromise = fetch("/api/game/run/start", {
    method: "POST",
    headers: { ...(typeof authHeaders === "function" ? authHeaders() : {}), "Content-Type": "application/json" },
    body: JSON.stringify({
      token: TOKEN,
      run_id: runId,
      battle_id: battleId,
      mode: state.mode === "endless" ? "endless" : (state.mode === "raid" ? "raid" : "story"),
      stage: (state.mode === "endless" || state.mode === "raid") ? 1 : Number(state.stageIndex) + 1,
      difficulty: Number(state.difficulty ?? window.HARDMODE_TIER ?? 0),
      wave_index: Math.max(0, Number(state.waveIndex) || 0),
      endless_wave: Math.max(1, Number(state.endlessWave) || 1),
      hero_id: String(state.heroId || "tanya"),
      ...(state._riskToken ? { risk_token: state._riskToken } : {}),
      setup
    })
  }).then((resp) => resp.json()).then((data) => {
    if (COMBAT_CAPTURE !== capture) {
      if (startUnlockTimer) { clearTimeout(startUnlockTimer); startUnlockTimer = null; }
      return;
    }
    if (data && !data.ok) {
      console.warn("run/start rejected:", data.error, data);
      useLocalCombatFallback(data.error || "run_start_rejected");
      unlockStartLock();
      return;
    }
    if (data && data.ok && state) state._riskToken = null;
    if (data && data.ok && data.ticket) {
      capture.ticket = data.ticket;
      capture.serverBattle = Boolean(data.battle && data.battle.battle_id);
      capture.version = Number(data.battle && data.battle.state_version) || 0;
      capture.battleMeta = data.battle || null;
      capture.ready = true;
      // Apply the canonical start snapshot immediately. This makes server-owned
      // trader effects (rage/cd reset) visible before the first card is played.
      if (data.battle && data.battle.snapshot && state && String(state.runId || "") === runId) {
        applyTrustedBattleSnapshot({
          battle_id: battleId,
          run_id: runId,
          mode: state.mode === "endless" ? "endless" : "story",
          stage: state.mode === "endless" ? 1 : Number(state.stageIndex) + 1,
          wave: Number(state.waveIndex) || 0,
          state_version: Number(data.battle.state_version) || 0,
          status: data.battle.status || "active",
          snapshot: data.battle.snapshot
        });
      }
    }
    unlockStartLock();
  }).catch(() => {
    unlockStartLock();
  });
}

function resetCombatCapture() {
  COMBAT_CAPTURE = null;
}

function resumeCombatCapture(battle) {
  if (!battle || battle.status !== "active" || !battle.setup) return false;
  const stageIndex = battle.mode === "endless" ? 0 : Math.max(0, Number(battle.stage) - 1);
  const waveIndex = Math.max(0, Number(battle.wave) || 0);
  COMBAT_CAPTURE = {
    key: `${battle.run_id}:${stageIndex}:${waveIndex}`,
    runId: battle.run_id,
    battleId: battle.battle_id,
    setup: battle.setup,
    actions: [],
    currentRolls: null,
    ticket: "",
    ready: true,
    serverBattle: true,
    version: Number(battle.state_version) || 0,
    actionSeq: Number(battle.state_version) || 0,
    pending: false,
    ticketPromise: null,
    pendingSnapshot: null,
    pendingStatus: "",
    battleMeta: battle
  };
  return true;
}

// Reconcile a locally saved run with the last server-confirmed snapshot.
// Only the server may set the authoritative combat counters; visual/local-only
// fields (allies, fork, quests) stay in the local resume payload.
function applyTrustedBattleSnapshot(battle) {
  const snap = battle && battle.snapshot;
  if (!state || !snap || !battle.run_id || String(battle.run_id) !== String(state.runId || "")) return false;
  if (battle.mode === "story" && Number(battle.stage) !== Number(state.stageIndex) + 1) return false;
  const hero = snap.hero || {};
  const boss = snap.boss || {};
  const n = (value, fallback = 0) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  const prevHeroId = String(state.heroId || "tanya");
  if (hero.id && String(hero.id) !== prevHeroId) {
    state.heroId = String(hero.id);
    const nextCfg = (CONFIG && CONFIG.heroes && CONFIG.heroes[state.heroId]) || {};
    logMsg(`Смена героя! Активен: ${nextCfg.name || state.heroId}.`);
    if (typeof spawnFloat === "function") spawnFloat("hero-float-layer", `СМЕНА: ${nextCfg.name || state.heroId}`, "heal");
  }
  state.hero.hp = Math.max(0, n(hero.hp));
  state.hero.maxHp = Math.max(1, n(hero.max_hp, state.hero.maxHp || 1));
  state.hero.energy = Math.max(0, n(hero.energy));
  state.hero.energyPerTurn = Math.max(1, n(hero.energy_per_turn, state.hero.energyPerTurn || 3));
  state.hero.maxEnergy = Math.max(1, n(hero.energy_per_turn, state.hero.maxEnergy || 3));
  state.hero.block = Math.max(0, n(hero.block));
  state.hero.rage = Math.max(0, Math.min(100, n(hero.rage)));
  state.hero.combo = Math.max(0, n(hero.combo));
  state.hero.cardTax = Math.max(0, n(hero.card_tax));
  state.hero.bonusEnergyNext = Math.max(0, n(hero.bonus_energy_next));
  state.hero.critNextBonus = Math.max(0, n(hero.crit_next));
  state.hero.critBuffTurns = Math.max(0, n(hero.crit_buff_turns));
  state.hero.critBuffPct = Math.max(0, n(hero.crit_buff_pct));
  state.hero.atkTransfer = Math.max(0, n(hero.atk_transfer));
  state.hero.skipEnemyTurn = Math.max(0, n(hero.skip_enemy_turn));
  state.teamDamageReductionNext = Math.max(0, n(hero.team_damage_reduction_next));
  state.hero.heroDmgBuffPct = Math.max(0, n(hero.hero_dmg_buff_pct));
  state.hero.heroDmgBuffTurns = Math.max(0, n(hero.hero_dmg_buff_turns));
  state.hero.pohuism = Math.max(0, n(hero.pohuism));
  state.hero.poison = Math.max(0, n(hero.poison));
  state.hero.burn = Math.max(0, n(hero.burn));
  state.hero.burnTurns = Math.max(0, n(hero.burn_turns));
  state.hero.vulnerableTurns = Math.max(0, n(hero.vuln_turns));
  state.hero.depressionTurns = Math.max(0, n(hero.depression_turns));
  state.hero.healCut = Boolean(hero.heal_cut);
  state.hero.energyPenaltyNext = Math.max(0, n(hero.energy_penalty_next));
  state.hero.handPenaltyNext = Math.max(0, n(hero.hand_penalty_next));
  state.hero.frostTurns = Math.max(0, n(hero.frost_turns));
  state.hero.evadeTurns = Math.max(0, n(hero.evade_turns));
  state.hero.blockRetainNext = Math.max(0, n(hero.block_retain_next));
  state.hero.debuffImmuneTurns = Math.max(0, n(hero.debuff_immune_turns));
  state.hero.reflectTurns = Math.max(0, n(hero.reflect_turns));
  state.hero.reflectPct = Math.max(0, n(hero.reflect_pct));
  state.hero.berserkReady = false;
  state.boss.hp = Math.max(0, n(boss.hp));
  state.boss.max_hp = Math.max(1, n(boss.max_hp, state.boss.maxHp || 1));
  state.boss.maxHp = Math.max(1, n(boss.max_hp, state.boss.maxHp || 1));
  state.boss.block = Math.max(0, n(boss.block));
  state.boss.atkBonus = n(boss.atk_bonus);
  state.boss.tempAtkBonus = n(boss.temp_atk_bonus);
  state.boss.phase2Cfg = boss.phase2 || state.boss.phase2Cfg || null;
  state.boss.phase2 = Boolean(boss.phase2_done);
  if (state.boss.phase2 && state.boss.phase2Cfg && state.boss.phase2Cfg.art) {
    state.boss.avatar = state.boss.phase2Cfg.art;
  }
  if (snap.super_stage != null || boss.super_stage != null) {
    state.boss.superStage = Math.max(1, n(snap.super_stage ?? boss.super_stage, state.boss.superStage || 1));
  }
  state.boss.poison = Math.max(0, n(boss.poison));
  state.boss.burn = Math.max(0, n(boss.burn));
  state.boss.burnTurns = Math.max(0, n(boss.burn_turns));
  state.boss.weakTurns = Math.max(0, n(boss.weak_turns));
  state.boss.frostTurns = Math.max(0, n(boss.frost_turns));
  state.boss.vulnTurns = Math.max(0, n(boss.vuln_turns));
  state.boss.evadeTurns = Math.max(0, n(boss.evade_turns));
  state.boss.stunTurns = Math.max(0, n(boss.stun_turns));
  state.boss.stunned = state.boss.stunTurns > 0;
  if (n(boss.reflect) > 0 && state.boss.phase2) {
    state.boss.reflectTurns = Math.max(n(state.boss.reflectTurns), 99);
  } else {
    state.boss.reflectTurns = Math.max(0, n(boss.reflect));
  }
  state.boss.mechanic = boss.mechanic || state.boss.mechanic || null;
  if (boss.moves?.length) state.boss.moves = movesWithCaptions(boss.moves, state.boss);
  state.boss.moveIndex = Math.max(0, n(boss.move_index));
  state.boss.nextMove = bossIntentAt(state.boss, n(snap.turns) + 1);
  state.hand = Array.isArray(snap.hand) ? snap.hand.slice() : [];
  if (typeof sortHandCards === "function") sortHandCards();
  state.drawPile = Array.isArray(snap.draw_pile) ? snap.draw_pile.slice() : [];
  state.discardPile = Array.isArray(snap.discard_pile) ? snap.discard_pile.slice() : [];
  state.cardLevels = { ...(snap.card_levels || {}) };
  state.items = Array.isArray(snap.items) ? snap.items.slice() : [];
  state.cardCooldowns = { ...(snap.cooldowns || {}) };
  if (snap.allies && typeof snap.allies === "object") {
    Object.entries(snap.allies).forEach(([id, ally]) => {
      if (!state.allies || !state.allies[id]) return;
      state.allies[id].cd = Math.max(0, n(ally && ally.cd));
      state.allies[id].uses = Math.max(0, n(ally && ally.uses));
      state.allies[id].ultReady = Boolean(ally && ally.ultReady);
      state.allies[id].charge = Math.max(0, Math.min(3, n(ally && ally.charge)));
      state.allies[id].unavailable_turns = Math.max(0, n(ally && ally.unavailable_turns));
      state.allies[id].incapacitated = Boolean(ally && ally.incapacitated);
    });
  }
  state.summons = Array.isArray(snap.summons) ? snap.summons.slice() : [];
  state.enemySummons = Array.isArray(snap.enemy_summons) ? snap.enemy_summons.slice() : [];
  state.lastPlayedCardId = snap.last_played || null;
  state.battleTurn = Math.max(1, (Number(snap.turns) || 0) + 1);
  state._serverBattleStatus = battle.status || "active";
  state._serverBattleVersion = Number(battle.state_version) || 0;
  state.legacyRun = false;
  state.busy = false;
  return true;
}

// The server commits one random vector per action. The client consumes only
// that confirmed vector; it never receives the secret seed or a future stream.
function combatRandom() {
  const capture = COMBAT_CAPTURE;
  if (capture && capture.currentRolls && capture.currentRolls.length) return capture.currentRolls.shift();
  return Math.random();
}

function applyPendingServerSnapshot(capture) {
  if (!capture || !capture.pendingSnapshot || !state) return false;
  const battle = {
    battle_id: capture.battleId,
    run_id: capture.runId,
    mode: state.mode,
    stage: state.mode === "endless" ? 1 : Number(state.stageIndex) + 1,
    wave: Number(state.waveIndex) || 0,
    state_version: capture.version,
    status: capture.pendingStatus || "active",
    snapshot: capture.pendingSnapshot
  };
  const applied = applyTrustedBattleSnapshot(battle);
  const finished = capture.pendingStatus === "finished";
  capture.pendingSnapshot = null;
  if (applied && finished && !state._serverFinishHandled) {
    state._serverFinishHandled = true;
    setTimeout(() => {
      if (state && !state.busy && typeof checkBattleOutcome === "function") checkBattleOutcome(0);
    }, 120);
  }
  return applied;
}

async function pullActiveBattleSnapshot(capture) {
  if (!TOKEN || !capture || typeof apiFetch !== "function") return null;
  try {
    let battle = null;
    if (capture.battleId) {
      const concrete = await apiFetch(`/api/game/battle/${encodeURIComponent(capture.battleId)}`, { headers: authHeaders(), cache: "no-store" }, 6000);
      if (concrete.ok) {
        const data = await concrete.json();
        battle = data && data.ok ? data.battle : null;
      }
    }
    if (!battle) {
      const res = await apiFetch("/api/game/battle/active", { headers: authHeaders(), cache: "no-store" }, 6000);
      if (res.ok) {
        const data = await res.json();
        battle = data && data.ok ? data.battle : null;
      }
    }
    if (!battle || String(battle.battle_id) !== String(capture.battleId)) return null;
    capture.version = Number(battle.state_version) || capture.version;
    capture.actionSeq = Math.max(capture.actionSeq, Number(battle.state_version) || 0);
    capture.pendingStatus = battle.status || capture.pendingStatus || "active";
    if (battle.snapshot) applyTrustedBattleSnapshot(battle);
    if (battle.status === "finished") {
      capture.ready = false;
      capture.serverBattle = true;
    }
    return battle;
  } catch (_) {
    return null;
  }
}

async function waitForServerCaptureFinish(timeoutMs = 2500) {
  const capture = COMBAT_CAPTURE;
  if (!capture || !capture.serverBattle) return true;
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    if (capture.pendingStatus === "finished") return true;
    if (capture.pending) {
      await new Promise((resolve) => setTimeout(resolve, 60));
      continue;
    }
    const battle = await pullActiveBattleSnapshot(capture);
    if (battle && battle.status === "finished") {
      capture.pendingStatus = "finished";
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 180));
  }
  return capture.pendingStatus === "finished";
}

async function beginServerAction(action) {
  const capture = COMBAT_CAPTURE;
  // Legacy/continued saves have no server action session. They stay playable
  // locally; /score rejects them, so no unverified result is persisted.
  if (!capture) {
    if (TOKEN) useLocalCombatFallback();
    return true;
  }
  // Guests keep the local demo path; authenticated story/endless battles are
  // committed by the server before a card is removed from the local hand.
  if (!TOKEN) return true;
  if (capture.pending) return false;
  capture.pending = true;
  const beforeVersion = capture.version;
  try {
    if (!capture.ready && capture.ticketPromise) {
      await Promise.race([capture.ticketPromise, new Promise((resolve) => setTimeout(resolve, 6000))]);
    }
    if (!capture.serverBattle || !capture.ready) {
      // A transient /run/start failure must not freeze an otherwise valid run.
      useLocalCombatFallback();
      return true;
    }
    // The previous action's canonical state is applied before the next action.
    if (capture.pendingSnapshot) applyPendingServerSnapshot(capture);
    const actionId = `${capture.battleId}:${capture.actionSeq++}`.slice(0, 96);
    const resp = await apiFetch("/api/game/battle/action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: TOKEN,
        run_id: capture.runId,
        battle_id: capture.battleId,
        action_id: actionId,
        expected_state_version: capture.version,
        action
      })
    }, 10000);
    if (!resp.ok) {
      if (resp.status === 409) {
        await pullActiveBattleSnapshot(capture);
        if (typeof showToast === "function") showToast("Бой обновился на другом устройстве — состояние синхронизировано.");
        return false;
      }
      throw new Error(`battle HTTP ${resp.status}`);
    }
    const data = await resp.json();
    if (!data || data.ok !== true) throw new Error((data && data.error) || "battle rejected");
    capture.version = Number(data.state_version) || capture.version + 1;
    capture.currentRolls = Array.isArray(data.rolls) ? data.rolls.slice() : [];
    capture.pendingSnapshot = data.snapshot || null;
    capture.pendingStatus = data.status || "active";
    return true;
  } catch (e) {
    console.error("Battle action error:", e);
    const recovered = await pullActiveBattleSnapshot(capture);
    const code = String(e && e.message || "");
    if (recovered && Number(recovered.state_version) > beforeVersion) {
      if (typeof showToast === "function") showToast("Ход уже применён сервером — состояние восстановлено.");
    } else if (typeof showToast === "function") {
      const friendly = API_ERROR_TEXT[code] || (/HTTP 429$/.test(code) ? API_ERROR_TEXT.rate_limited : "");
      showToast(friendly || "Бой не синхронизирован — проверь связь и повтори.");
    }
    return false;
  } finally {
    capture.pending = false;
  }
}

function finishCombatAction() {
  const capture = COMBAT_CAPTURE;
  if (!capture) return;
  applyPendingServerSnapshot(capture);
  capture.currentRolls = null;
}

function recordCombatAction(action) {
  if (!COMBAT_CAPTURE || COMBAT_CAPTURE.actions.length >= 1000) return;
  const entry = { ...action, rolls: [], tutorial: Boolean(typeof tutActive !== "undefined" && tutActive) };
  COMBAT_CAPTURE.actions.push(entry);
}

async function combatPayloadForScore(battleLog, battleWon) {
  const capture = COMBAT_CAPTURE;
  if (!capture) return null;
  finishCombatAction();
  if (!capture.ready && capture.ticketPromise) {
    await Promise.race([
      capture.ticketPromise,
      new Promise((resolve) => setTimeout(resolve, 1200)),
    ]);
  }
  if (!capture.ready || !capture.ticket || !capture.actions.length) return null;
  if (String(state.runId || "") !== capture.runId) return null;
  if (capture.key !== `${capture.runId}:${Number(state.stageIndex) || 0}:${Number(state.waveIndex) || 0}`) return null;
  return {
    ticket: capture.ticket,
    run_id: capture.runId,
    battle_id: capture.battleId,
    setup: capture.setup,
    actions: capture.actions.slice(),
    claimed: {
      battle_damage: Number(battleLog.damage) || 0,
      battle_turns: Math.max(1, Math.round(Number(state.battleTurn) || 1)),
      won: Boolean(battleWon)
    }
  };
}

function battleLogSnapshot() {
  if (!state) return { log: [], damage: 0 };
  const log = Array.isArray(state.battleLog) ? state.battleLog.slice(-320) : [];
  const total = Math.max(0, Math.round(Number(state.totalDamage) || 0));
  const prev = Math.max(0, Math.round(Number(state.battleLogTotal) || 0));
  const counters = battleLogCountersDelta();
  if (total > prev || counters.s || counters.u || counters.k) {
    log.push({
      t: Math.max(1, Math.round(Number(state.battleTurn) || 1)),
      d: Math.max(0, total - prev),
      hp: Math.max(0, Math.round(Number(state.hero && state.hero.hp) || 0)),
      e: Math.max(0, Math.round(Number(state.hero && state.hero.energy) || 0)),
      ...counters,
    });
  }
  return { log, damage: log.reduce((sum, row) => sum + Math.max(0, Math.round(Number(row.d) || 0)), 0) };
}

async function submitScoreToServer(won, stageReached, battleWon = false, enemyKind = "") {
  if (!TOKEN) return null;
  try {
    if (typeof COMBAT_CAPTURE !== "undefined" && COMBAT_CAPTURE && COMBAT_CAPTURE.pending) {
      const deadline = Date.now() + 2000;
      while (COMBAT_CAPTURE.pending && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50));
      }
      if (COMBAT_CAPTURE.pendingSnapshot && typeof finishCombatAction === "function") finishCombatAction();
    }
    const battleLog = battleLogSnapshot();
    const battleId = (COMBAT_CAPTURE && COMBAT_CAPTURE.battleId) || "";
    const resp = await apiFetch("/api/game/score", {
      method: "POST",
      headers: { ...(typeof authHeaders === "function" ? authHeaders() : {}), "Content-Type": "application/json" },
      body: JSON.stringify({
        token: TOKEN,
        score: state.score,
        act_score: Math.max(0, Number(state.actScore) || 0),
        act: campaignActForStage(Number(state.stageIndex) + 1),
        stage: stageReached,
        won,
        turns: Math.max(1, state.totalTurns),
        battle_turns: Math.max(1, Math.round(Number(state.battleTurn) || 1)),
        damage: state.totalDamage,
        battle_damage: battleLog.damage,
        battle_log: battleLog.log,
        run_id: state.runId || null,
        battle_id: battleId,
        mode: state.mode || "story",
        endless_wave: state.endlessWave || 0,
        difficulty: (state.difficulty ?? window.HARDMODE_TIER ?? 0),
        act_id: state.actId || undefined,
        secret_boss_id: state.secretBossId || undefined,
        battle_won: battleWon,
        enemy_kind: enemyKind,
        synergies_triggered: state.synergiesTriggered || 0,
        summons_spawned: state.summonsSpawned || 0,
        starter_lv1: state.starterLv1 != null ? !!state.starterLv1 : isStarterLv1Run(),
        fork_tug_pct: Math.max(0, Math.min(0.2, (state.fork && state.fork.tug) || 0))
      })
    });
    if (!resp.ok) throw new Error(`score HTTP ${resp.status}`);
    const data = await resp.json();
    if (!data || data.ok !== true) throw new Error(`score rejected: ${(data && data.error) || "unknown"}`);
    if (data.ok) {
      if (data.accepted === false) {
        console.warn("Score not accepted:", data.reason, data);
        const legacy = data.legacy === true || data.verification === "legacy" || Boolean(state && state.legacyRun);
        if (legacy && state) state.legacyRun = true;
        if (legacy) {
          if (typeof showToast === "function") showToast("Legacy-забег: результат не попал в verified-рейтинг, награды не начислены.");
        } else if (data.verification === "provisional") {
          if (typeof showToast === "function") showToast("Результат provisional: виден в статистике, но награды и verified-рейтинг заблокированы.");
        } else if (typeof showToast === "function") {
          if (typeof trackEvent === "function") {
            trackEvent("combat_sync_error", { where: "score", reason: String(data.reason || "unknown"), stage: stageReached });
          }
          showToast(`Результат не подтверждён сервером (${data.reason || "ошибка"}) — проверь соединение.`);
        }
      }
      if (data.meta_rewards && data.meta_rewards.allies && META) {
        const prevAllies = META.allies || {};
        META.allies = data.meta_rewards.allies;
        for (const [aid, row] of Object.entries(META.allies)) {
          const oldLv = Number((prevAllies[aid] && prevAllies[aid].level) || 1);
          const newLv = Number((row && row.level) || 1);
          if (newLv > oldLv) {
            const nm = (CONFIG && CONFIG.allies && CONFIG.allies[aid] && CONFIG.allies[aid].name) || aid;
            logMsg(`${nm} повысила уровень до ${newLv}!`);
            if (typeof showToast === "function") showToast(`${nm}: новый уровень ${newLv}!`);
          }
        }
        if (state && typeof renderBattle === "function") renderBattle();
      }
      const allyXp = Number((data.meta_rewards && data.meta_rewards.ally_xp) || 0);
      if (allyXp > 0) logMsg(`Напарники: +${allyXp} XP.`);
      if (data.stats) PLAYER.stats = data.stats;
      if (data.leaderboard) LEADERBOARD = data.leaderboard;
      if (data.endless_leaderboard) ENDLESS_LEADERBOARD = data.endless_leaderboard;
      if (data.total_players) TOTAL_PLAYERS = data.total_players;
      if (data.player_rank) PLAYER_RANK = data.player_rank;
      if ((data.meta_rewards || (won && data.accepted === true)) && TOKEN && typeof fetchWithTimeout === "function") {
        try {
          const mr = await apiFetch("/api/game/meta/state", { headers: authHeaders() }, 5000);
          const md = await mr.json();
          if (md && md.ok) META = { ...META, ...md };
        } catch (_) {}
      }
      renderMenuProfile();
      renderLeaderboard();
    }
    return data;
  } catch (e) {
    console.error("Score submit error:", e);
    if (typeof showToast === "function") showToast("Результат не сохранился — проверь связь и попробуй ещё раз.");
    return null;
  }
}

async function finishSoloRaid(won) {
  resetEndActions();
  const r = state.raid;
  const runDmg = r.runDamage || 0;
  let result = null;
  if (TOKEN && typeof fetch === "function") {
    try {
      const resp = await fetch("/api/game/raid/solo/finish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: TOKEN, run_id: state.runId, battle_id: state.serverBattleId || "", event_id: r.eventId, won: !!won, damage: runDmg })
      });
      result = await resp.json();
    } catch (_) {}
  }
  const rewards = (result && result.rewards) || null;
  const completions = (result && result.completions_count) || 0;
  const provisional = Boolean(result && result.verification === "provisional");
  const bossName = (r.eventCfg && r.eventCfg.boss && r.eventCfg.boss.name) || (state.boss && state.boss.name) || "Босс";
  window.GameSFX[won ? "win" : "lose"]();
  state.runWon = !!won;
  $("end-badge").textContent = won ? "АРХИВ ПРОЙДЕН!" : "СОЛО-ЗАБЕГ ЗАВЕРШЁН";
  $("end-title").textContent = won ? `${bossName} повержен в соло!` : `${bossName} дожал Артёма`;
  $("end-desc").textContent = (won
    ? `Соло-архив закрыт за ${state.totalTurns} ходов. Награды: +${rewards ? rewards.xp : 0} XP, +${rewards ? rewards.tugriki : 0} Тугр.${rewards && rewards.clear_bonus ? ` (включая бонус за закрытие ${rewards.clear_bonus})` : ""}. Закрытий: ${completions}.`
    : `Урон за заход: ${runDmg.toLocaleString("ru-RU")}. Забег не закрыт — прогресс сохранён.`)
    + (provisional ? " Provisional-результат: награды и verified-рейтинг заблокированы." : "");
  $("end-stats-grid").innerHTML = `
    <div class="stat-cell"><strong>${runDmg.toLocaleString("ru-RU")}</strong><div class="muted">Урон за заход</div></div>
    <div class="stat-cell"><strong>${r.kentsKilled || 0}</strong><div class="muted">Кентов убито</div></div>
    <div class="stat-cell"><strong>${rewards ? rewards.xp : 0}</strong><div class="muted">XP</div></div>
    <div class="stat-cell"><strong>${rewards ? rewards.tugriki : 0}</strong><div class="muted">Тугрики</div></div>
  `;
  markEndResult(won);
  showScreen("end");
}

function specialBossPool(act) {
  if (act === "act2") return CONFIG.act2_liza_bosses || [];
  if (act === "act3") return CONFIG.act3_rita_bosses || [];
  if (act === "act4") return CONFIG.act4_bosses || [];
  if (act === "act5" && CONFIG.act5_super_ex) return [CONFIG.act5_super_ex];
  return [];
}

function resetEndActions() {
  const next = $("btn-end-continue");
  next.classList.add("hidden");
  next.onclick = null;
  $("end-receipt").classList.add("hidden");
  $("end-receipt").textContent = "";
}

function storyHandoff(run, won, result) {
  const next = $("btn-end-continue");
  const replay = $("btn-play-again");
  const replayText = replay.querySelector("span:last-child");
  const offer = (title, fn) => {
    next.textContent = title;
    next.classList.remove("hidden");
    next.onclick = () => {
      if (state !== run || !screens.end.classList.contains("active")) return;
      sfx("click");
      fn();
    };
  };
  const verified = result?.accepted === true && result.verification === "verified";
  const receipt = $("end-receipt");
  const r = verified && result.meta_rewards;
  const earned = [];
  if (r) {
    if (r.gained_xp > 0) earned.push(`+${r.gained_xp} XP`);
    if (r.gained_tugriki > 0) earned.push(`За бой +${r.gained_tugriki} туг.`);
    if (r.gained_clear_bonus > 0) earned.push(`Бонус +${r.gained_clear_bonus} туг.`);
    if (r.ap_gained > 0) earned.push(`+${r.ap_gained} AP`);
    if (r.leveled_up && r.level) earned.push(`Уровень ${r.level}`);
  }
  receipt.textContent = verified ? (earned.join(" · ") || "Результат подтверждён")
    : !TOKEN || run.legacyRun || result?.legacy ? "Локальная игра · без рейтинга и наград"
    : "Результат пока не подтверждён. Проверь подключение.";
  receipt.classList.remove("hidden");
  if (run.mode !== "story") {
    if (run.mode === "endless") replayText.textContent = "НОВАЯ СМЕНА · ВОЛНА 1";
    return;
  }
  const pool = run.secretBossId ? CONFIG.secret_bosses || [] : specialBossPool(run.actId);
  const index = pool.findIndex(b => b.id === run.boss.id);
  const options = b => ({
    actId: run.actId, secretBossId: run.secretBossId, soloMode: !!b.solo,
    teamRoster: b.team_roster || b.team || null, difficulty: Number(run.difficulty) || 0
  });
  if (index >= 0) {
    specialReplay = { run, target: pool[index], options: options(pool[index]) };
    replayText.textContent = won ? "ПОВТОРИТЬ ЭТОТ БОЙ" : "РЕВАНШ";
  } else {
    replayText.textContent = "ЗАНОВО · АКТ I";
  }
  if (!won) {
    replay.classList.add("next-encounter");
    return;
  }
  if (run.secretBossId) {
    if (META?.profile?.stats?.act5_cleared) offer("К секретным боям", () => openCampaignAt(5, "secrets"));
    return;
  }
  const act = Number(String(run.actId || "act1").replace("act", ""));
  const follow = index >= 0 && pool[index + 1];
  if (follow) {
    if (verified || !TOKEN) offer(`Дальше · ${follow.name}`, () => window.startSpecialBossBattle(follow, options(follow)));
    else offer("К списку боёв", () => openCampaignAt(act));
    return;
  }
  if (act === 5) {
    const st = CONFIG.story;
    const tier = Number(run.difficulty) || 0;
    const ending = (tier >= 5 && st?.epilogue_hardcore) || (tier >= 1 && st?.epilogue_hard) || st?.epilogue;
    const secrets = META?.profile?.stats?.act5_cleared && CONFIG.secret_bosses?.length;
    const after = () => {
      if (state !== run) return;
      if (secrets) offer("После титров · секретные бои", () => openCampaignAt(5, "secrets"));
      else offer("К хронике", () => openCampaignAt(5));
    };
    if (ending?.lines?.length) {
      offer(`Послесловие · ${ending.title}`, () => {
        sfx("doorAnswer");
        const lines = ending.lines.slice();
        if (st.tg_chats?.afterword?.length) lines.push({ type: "tg_chat", messages: st.tg_chats.afterword });
        openStoryScene({ ...ending, lines }, "К ИТОГАМ", after);
      });
    } else after();
    return;
  }
  const following = storyActById(act + 1);
  if (following && storyActUnlocked(following.id)) {
    const [number, hero] = ACT_NOTES[following.id];
    offer(`Акт ${number} · ${hero} →`, () => openCampaignAt(following.id));
    if (act === 1 && tapeAvailable("dawn")) receipt.textContent += " · В гардеробе есть «Рассвет»";
  } else {
    offer("К доступным главам", () => openCampaignAt());
  }
}

async function finishRun(won) {
  resetEndActions();
  specialReplay = null;
  const replayLabel = $("btn-play-again")?.querySelector("span:last-child");
  if (replayLabel) replayLabel.textContent = "СЫГРАТЬ ЕЩЁ РАЗ";
  $("btn-play-again")?.classList.remove("next-encounter");
  // The server battle is complete even if the score POST later needs a retry.
  if (state.mode !== "raid" && typeof SERVER_ACTIVE_BATTLE !== "undefined") SERVER_ACTIVE_BATTLE = null;
  // Raid/solo saves are cleared immediately; story/endless keeps its save
  // until the score post is confirmed, so a 401/429/offline failure does not
  // silently throw away the run.
  if (state.mode === "raid") clearSavedRun();
  stopRaidFeedPolling();
  if (state.mode === "raid" && state.raid && state.raid.isSolo) {
    await finishSoloRaid(won);
    return;
  }
  if (state.mode === "raid") {
    const prevTodayContrib = (RAID_PARTICIPANT && RAID_PARTICIPANT.today_contribution) || 0;
    const syncRes = await syncRaidToServer(true, won);
    const rw = (syncRes && syncRes.meta_rewards) || null;
    if (rw) {
      state.raid.gainedXp = (state.raid.gainedXp || 0) + (rw.gained_xp || 0);
      state.raid.gainedTugriki = (state.raid.gainedTugriki || 0) + (rw.gained_tugriki || 0);
    }
    if ((state.raid.gainedXp || rw) && TOKEN && typeof fetchWithTimeout === "function") {
      try {
        const mr = await apiFetch("/api/game/meta/state", { headers: authHeaders() }, 5000);
        const md = await mr.json();
        if (md && md.ok) META = { ...META, ...md };
      } catch (_) {}
      renderMenuProfile();
    }
    const gainedXp = state.raid.gainedXp || 0;
    const gainedTug = state.raid.gainedTugriki || 0;
    const runDmg = state.raid.runDamage || 0;
    const addedToday = Math.max(0, ((syncRes && syncRes.today_contribution) || 0) - prevTodayContrib);
    const bossName = (state.boss && state.boss.name) || (CONFIG.raid_event && CONFIG.raid_event.boss && CONFIG.raid_event.boss.name) || "Босс";
    window.GameSFX[won ? "win" : "lose"]();
    state.runWon = !!won;
    $("end-badge").textContent = won ? `${bossName.toUpperCase()} ПОВЕРЖЕН!` : "РЕЙД ЗАВЕРШЁН";
    $("end-title").textContent = won ? `${bossName} опущен всем чатом!` : `${state.boss.name} дожал героя`;
    $("end-desc").textContent = `Урон за заход: ${runDmg.toLocaleString("ru-RU")} · В пул сегодня: +${addedToday.toLocaleString("ru-RU")} · Награда: +${gainedXp} XP, +${gainedTug} Тугр.`;
    $("end-stats-grid").innerHTML = `
      <div class="stat-cell"><strong>${runDmg.toLocaleString("ru-RU")}</strong><div class="muted">Урон за заход</div></div>
      <div class="stat-cell"><strong>+${addedToday.toLocaleString("ru-RU")}</strong><div class="muted">В пул сегодня</div></div>
      <div class="stat-cell"><strong>+${gainedXp}</strong><div class="muted">XP</div></div>
      <div class="stat-cell"><strong>+${gainedTug}</strong><div class="muted">Тугрики</div></div>
    `;
    markEndResult(won);
    showScreen("end");
    if (won || (RAID_STATE && (RAID_STATE.current_hp ?? 1) <= 0)) {
      showRaidVictoryWithEpilogue();
    }
    return;
  }
  const stageReached = won
    ? Math.max(1, (state.boss && Number(state.boss.stage)) || (state.stageIndex + 1) || CONFIG.bosses.length)
    : (state.mode === "endless"
      ? Math.max(1, state.endlessWave || 1)
      : state.stageIndex + 1);
  state.runWon = !!won;
  const archive = typeof getCaseProgress === "function" ? getCaseProgress() : null;
  const archiveTotal = (archive && archive.total) || (CONFIG.bosses ? CONFIG.bosses.length : 12);
  const archiveClosedCount = Math.max(archive ? archive.closed : 0, Number(state.caseClosedNow) || 0);
  const archiveClosed = archiveTotal > 0 && archiveClosedCount >= archiveTotal;
  const isSpecialRun = Boolean(state.actId || state.secretBossId);
  if (typeof playHeroPose === "function") playHeroPose(won ? "victory" : "defeat", 0);
  if (won) {
    if (isSpecialRun && !TOKEN && !META?.profile) {
      try {
        const key = "dymok_special_cleared";
        const prev = JSON.parse(localStorage.getItem(key) || "[]");
        const set = new Set(Array.isArray(prev) ? prev : []);
        if (state.boss && state.boss.id) set.add(String(state.boss.id));
        localStorage.setItem(key, JSON.stringify([...set]));
      } catch (_) {}
    }
    const scoreMult = (CONFIG.multipliers && CONFIG.multipliers.score != null) ? CONFIG.multipliers.score : 1;
    state.score += Math.round(500 * scoreMult);
    state.actScore = (Number(state.actScore) || 0) + Math.round(500 * scoreMult);
    window.GameSFX.win();
    $("end-badge").innerHTML = `${ico("trophy", "px-ico-sm")} ПОБЕДА!`;
    if (state.secretBossId) {
      $("end-title").innerHTML = `${escHtml(state.boss.name)} ПОВЕРЖЕН!`;
      $("end-desc").textContent = "Вот зачем после титров оставаться в зале.";
    } else if (state.actId === "act5") {
      $("end-title").innerHTML = `СУПЕР-БЫВШАЯ РАЗВЕЯНА В ${ico("poop", "px-ico-md")}!`;
      $("end-desc").textContent = "За дверью мама с кастрюлей. Артём уже раздвигает стол.";
    } else if (state.actId) {
      const femBoss = /arina|alena|sonya|pyatilet|super_ex|mama|svekrov|bivsh/i.test(String(state.boss.id || ""));
      $("end-title").innerHTML = `${escHtml(state.boss.name)} ${femBoss ? "ОПУЩЕНА" : "ОПУЩЕН"}!`;
      const bridge = {
        liza_ex_6: "Рита спрятала в кассе бумагу из ЗАГСа. Лиза остаётся после смены.",
        rita_boss_4: "На мангале три бейджа. Женя уже нашёл свой.",
        act4_common_entity: "Шесть пропущенных. Все с нашего номера. Кто тогда за дверью?"
      };
      $("end-desc").textContent = bridge[state.boss.id] || state.boss.aftermath?.title || "Ещё один голос на плёнке.";
    } else {
      $("end-title").textContent = state.boss?.id === "nikita" ? "АКТ I · ДЕЛО ТАНИ ЗАКРЫТО" : "КАССЕТА ПРОЙДЕНА!";
      $("end-desc").textContent = state.boss?.id === "nikita"
        ? "Из Лизиной папки выпал билет в Ленск. Она просит ещё пять минут."
        : "Смена окончена. Кассету можно переслушать в Хронике.";
      if (archiveClosed) $("end-desc").textContent += ` Архив: ${archiveClosedCount}/${archiveTotal} дел закрыто.`;
    }
  } else {
    window.GameSFX.lose();
    $("end-badge").textContent = "ЗАБЕГ ОКОНЧЕН";
    const enemyTag = state.boss.isCreep ? `Шестёрка этапа ${state.stageIndex + 1}` : (isSpecialRun ? (state.secretBossId ? "После титров" : storyActName(Number(state.actId.replace("act", "")))) : `${state.boss.rating}/10`);
    const hid = String(state.heroId || "tanya");
    const accMap = { tanya: "Таню", liza: "Лизу", rita: "Риту", jenya: "Женю", artem: "Артёма", ruslan: "Руслана" };
    const recoveryMap = {
      tanya: "Таня переведёт дух после смены и вернётся с бабушкиной битой.",
      liza: "Лиза закроет отчёт, выпьет кофе и вернётся с новым протоколом.",
      rita: "Рита накрутит карбонару, соберёт нервы в кулак и вернётся за реваншем.",
      jenya: "Женя поставит новый трек, перезагрузит кассу и вернётся сильнее.",
      artem: "Артём забьёт свежую чашу в «Дым'ОК» и вернётся раздавать отпор.",
      ruslan: "Руслан накидает новый план смены и вернётся закрыть вопрос.",
    };
    const femBoss = /arina|alena|sonya|pyatilet|super_ex|mama|svekrov|bivsh/i.test(String(state.boss.id || ""));
    $("end-title").textContent = `${state.boss.name} (${enemyTag}) ${femBoss ? "дожала" : "дожал"} ${accMap[hid] || getActiveHeroName()}`;
    $("end-desc").textContent = recoveryMap[hid] || `${getActiveHeroName()} переведёт дух после смены и вернётся за реваншем.`;
  }

  if (typeof trackEvent === "function") trackEvent("run_end", { mode: state.mode, won: Boolean(won), stage: Math.max(1, stageReached) });
  const finishingRun = state;
  const scoreResult = await submitScoreToServer(won, Math.max(1, stageReached), Boolean(won && isSpecialRun), isSpecialRun ? "boss" : "");
  if (state !== finishingRun) return;
  if (!TOKEN || (scoreResult && scoreResult.ok)) clearSavedRun();

  const sp = getActStageProgress();
  $("end-stats-grid").innerHTML = `
    <div class="stat-cell"><strong>${state.score}</strong><div class="muted">Очков за забег</div></div>
    <div class="stat-cell"><strong>${state.mode === "endless" ? `Волна ${stageReached}` : (isSpecialRun ? escHtml(state.boss.name) : `${sp.stage} / ${sp.total}`)}</strong><div class="muted">${state.mode === "endless" ? "Волна" : (isSpecialRun ? "Цель" : "Этап бывших")}</div></div>
    <div class="stat-cell"><strong>${state.totalTurns}</strong><div class="muted">Всего ходов</div></div>
    <div class="stat-cell"><strong>${Math.round(Number(state.totalDamage) || 0).toLocaleString("ru-RU")}</strong><div class="muted">Нанесено урона</div></div>
  `;

  showScreen("end");
  storyHandoff(state, won, scoreResult);
  markEndResult(won);
  if (won && state.mode === "story") {
    if (isSpecialRun) {
      // These outros travel with their encounters, even if story.json is offline.
      const aftermath = state.boss?.aftermath;
      if (aftermath?.lines?.length) openStoryScene(aftermath, "К ИТОГАМ!");
      return;
    }
    if (!CONFIG.story) return;
    if (state.boss?.id === "nikita" && CONFIG.story.boss_aftermath?.nikita) {
      openStoryScene(CONFIG.story.boss_aftermath.nikita, "К ИТОГАМ!");
      return;
    }
    const tier = Number(window.HARDMODE_TIER) || 0;
    const ending = (tier >= 5 && CONFIG.story.epilogue_hardcore)
      || (tier >= 1 && CONFIG.story.epilogue_hard)
      || CONFIG.story.epilogue;
    const showArchive = archiveClosed
      && (typeof shouldShowArchiveEpilogue !== "function" || shouldShowArchiveEpilogue());
    const archiveScene = showArchive ? CONFIG.story.epilogue_archive : null;
    const markArchive = () => {
      if (typeof markArchiveEpilogueSeen === "function") markArchiveEpilogueSeen();
    };
    const afterEnding = archiveScene
      ? () => openStoryScene(archiveScene, "К ИТОГАМ!", markArchive)
      : null;
    if (ending) openStoryScene(ending, "К ИТОГАМ!", afterEnding);
    else if (archiveScene) openStoryScene(archiveScene, "К ИТОГАМ!", markArchive);
  }
}

// --- RENDER BATTLE ---
// D2A: display-only индикатор ауры Артёма. Источник правды — state.teamDamageReductionNext,
// который обнуляется в конце хода врага (endTurn), поэтому отдельного таймера нет.
function syncTeamGuardIndicator() {
  const cut = Number(state && state.teamDamageReductionNext) || 0;
  const badge = $("team-guard-badge");
  if (badge) {
    badge.classList.toggle("hidden", cut <= 0);
    const txt = typeof badge.querySelector === "function" ? badge.querySelector(".team-guard-txt") : null;
    if (txt && cut > 0) txt.textContent = `АРТЁМ −${Math.round(cut * 100)}% · 1 ХОД`;
  }
  return cut > 0;
}

// D2B: отдельная короткая реакция на фактический ревайв (поверх обычного heal-FX).
function playReviveReaction() {
  spawnSticker("hero-float-layer", "КИРИЛЛ ВЕРНУЛСЯ!", "liza");
  flashScreenOverlay("anime-impact-flash", 160);
  triggerAnim($("hero-portrait-box"), "revive-return");
}

function playLightningVfx() {
  const ov = $("vfx-overlay");
  if (!ov) return;
  ov.classList.remove("hidden");
  ov.innerHTML = `<svg class="vfx-lightning-svg" viewBox="0 0 200 300" preserveAspectRatio="none"><polyline points="105,270 80,200 120,175 75,110 115,85 95,15" fill="none" stroke="#fff7a8" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><polyline points="105,270 80,200 120,175 75,110 115,85 95,15" fill="none" stroke="#48d1ff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  setTimeout(() => { ov.classList.add("hidden"); ov.innerHTML = ""; }, VIS(190));
}

function playCardTrailVfx(cardType) {
  const ov = $("vfx-overlay");
  if (!ov) return;
  const cls = (cardType === "defense" || cardType === "guard" || cardType === "support" || cardType === "heal")
    ? "trail-def"
    : ((cardType === "toxic" || cardType === "debuff" || cardType === "control") ? "trail-toxic" : "trail-atk");
  const el = document.createElement("div");
  el.className = `vfx-card-trail ${cls}`;
  ov.classList.remove("hidden");
  ov.appendChild(el);
  setTimeout(() => {
    el.remove();
    if (!ov.children.length) ov.classList.add("hidden");
  }, VIS(240));
}

function getActStageProgress(st = state) {
  const s = st || {};
  const b = s.boss || {};
  const actId = String(s.actId || "");
  if (actId === "act2") {
    const pool = (CONFIG && CONFIG.act2_liza_bosses) || [];
    const idx = pool.findIndex((x) => x && x.id === b.id);
    return { stage: idx >= 0 ? idx + 1 : 1, total: pool.length || 6 };
  }
  if (actId === "act3") {
    const pool = (CONFIG && CONFIG.act3_rita_bosses) || [];
    const idx = pool.findIndex((x) => x && x.id === b.id);
    return { stage: idx >= 0 ? idx + 1 : 1, total: pool.length || 4 };
  }
  if (actId === "act4") {
    const pool = (CONFIG && CONFIG.act4_bosses) || [];
    const idx = pool.findIndex((x) => x && x.id === b.id);
    return { stage: idx >= 0 ? idx + 1 : 1, total: pool.length || 7 };
  }
  if (actId === "act5" || s.secretBossId) {
    return { stage: 1, total: 1 };
  }
  const rawStage = Math.max(1, Number(b.stage) || (Number(s.stageIndex) || 0) + 1);
  const acts = (CONFIG && CONFIG.campaign && Array.isArray(CONFIG.campaign.acts)) ? CONFIG.campaign.acts : [];
  const act1Stages = (acts[0] && Array.isArray(acts[0].stages)) ? acts[0].stages : [1, 2, 3, 4, 5, 6, 7, 8];
  const act1Max = act1Stages.length ? Math.max(...act1Stages) : 8;
  if (rawStage <= act1Max) {
    return { stage: rawStage, total: act1Stages.length || 8 };
  }
  const act2Stages = (acts[1] && Array.isArray(acts[1].stages)) ? acts[1].stages : [9, 10, 11, 12];
  return { stage: rawStage - act1Max, total: act2Stages.length || 4 };
}

// Risk estimate for a player who ends the turn now. Random dodges, revives
// and damage from cards still in hand can change the result. No RNG or
// combat state is consumed while rendering a preview.
function estimateIncoming(b, h, m) {
  const skip = h.skipEnemyTurn > 0;
  const kind = m?.type || m?.kind;
  const poison = poisonTickDamage(h.poison, 1 + (Number(CONFIG.balance?.poison_pct) || 0));
  const burn = h.burnTurns > 0 ? h.burn || 0 : 0;
  let shield = Math.max(0, (h.block || 0) - burn);
  let loss = poison + Math.max(0, burn - (h.block || 0));
  const guards = (state.summons || []).filter(s => s.hp > 0 && summonTagVal(s, "taunt")).map(s => s.hp);
  const half = ["pierce", "pierce_attack", "buff_cheat"].includes(kind);
  const lightning = kind === "lightning";
  const keep = b.phase2 && b.phase2Cfg?.pierce_all && !b.weakTurns ? 0.5
    : b.mechanic?.id === "pierce_30" ? 0.7 : b.mechanic?.id === "pierce_25" ? 0.75 : 1;
  const direct = (raw, fromBoss = true) => {
    let n = Math.max(0, raw + (fromBoss ? (b.atkBonus || 0) + (b.tempAtkBonus || 0) : 0));
    if ((!TOKEN || state.legacyRun) && b.penalty > 0 && T("fine_atk_reduce") > 0) n = Math.round(n * 0.85);
    if (b.weakTurns > 0) n = Math.round(n * 0.65);
    if (b.frostTurns > 0) n = Math.round(n * (1 - DOT_FROST_WEAK));
    if (h.vulnerableTurns > 0) n = Math.round(n * 1.35);
    if (state.teamDamageReductionNext > 0) n = Math.round(n * (1 - state.teamDamageReductionNext));
    return Math.max(0, n);
  };
  const receive = (value, use = 1) => {
    if (guards.length) {
      guards[0] -= value;
      if (guards[0] <= 0) guards.shift();
      return;
    }
    const absorbed = Math.min(value, Math.floor(Math.floor(shield * use) * keep));
    loss += value - absorbed;
    shield -= absorbed;
  };
  const enrage = Number(getBossMechVal(b, "hm_enrage")) || (state.difficulty >= 5 ? 0.3 : 0);
  const base = Math.round((Number(m?.dmg) || 0) * (b.hp < (b.max_hp || b.maxHp) * 0.2 ? 1 + enrage : 1));
  const hits = kind === "multi" || kind === "multi_attack" ? Math.max(1, m.hits || 2) : 1;
  if (kind === "steal_block_hit") shield -= Math.floor(shield / 2);
  const hit = base || lightning ? direct(base + (lightning ? shield : 0)) : 0;
  const extra = b.phase2 && b.phase2Cfg?.extra_hit && base > 0 ? direct(Math.max(4, Math.round(base * 0.6))) : 0;
  const intercepted = !!guards.length && (hit > 0 || extra > 0);
  for (let i = 0; i < hits; i++) receive(hit, lightning ? 0 : half ? 0.5 : 1);
  if (extra) receive(extra);
  let adds = 0;
  if (!skip) for (const s of state.enemySummons || []) {
    if (s.hp <= 0 || !(s.atk > 0) || s.stunTurns > 0 || s.stun_turns > 0) continue;
    const damage = direct(s.atk, false);
    receive(damage);
    adds += damage;
  }
  const pierce = 100 - Math.round(keep * (half ? 50 : 100));
  return { loss, hit, hits, extra, adds, lightning, pierce, burn, poison, intercepted };
}

function renderIntent(b, h) {
  const el = $("boss-intent");
  const skip = h.skipEnemyTurn > 0;
  const m = skip || b.stunned ? null : b.nextMove;
  const kind = m?.type || m?.kind;
  const f = estimateIncoming(b, h, m);
  const amount = f.hit * f.hits + f.extra;
  const lethal = h.hp > 0 && f.loss >= h.hp;
  const danger = !lethal && f.loss >= Math.max(20, h.hp * 0.4);
  const warning = lethal ? "РИСК НОКАУТА" : danger ? "ОПАСНО" : "";
  const name = skip ? "Враги пропускают ход" : b.stunned ? "Враг оглушён" : m?.name || "Готовится…";
  const effects = [];
  if (f.intercepted) effects.push("союзник прикроет");
  if (f.adds) effects.push(`свита +${f.adds}`);
  if (f.poison) effects.push(`яд −${f.poison} HP`);
  if (f.burn) effects.push(`ожог ${f.burn}`);
  if (m) {
    if (m.block > 0) effects.push(`щит +${m.block}`);
    if (m.heal > 0) effects.push(`лечение +${m.heal}`);
    if (m.poison > 0) effects.push(`яд +${m.poison}`);
    if (m.burn > 0) effects.push(`ожог ${m.burn} на ${burnTurnsFor(m.burn)} х.`);
    if (m.frost > 0) effects.push(`мороз на ${m.frost} х.`);
    if (kind === "tax" || kind === "attack_tax" || m.tax > 0) effects.push(`налог +${m.tax || 1} ОД`);
    if (kind === "steal_block_hit") effects.unshift("украдёт полщита");
    if (kind === "lock_ally_cd") effects.push("блок кентов");
    if (kind === "debuff_depress") effects.push("депрессия");
    if (kind === "evade") effects.push("уклонение");
    if (kind === "lock" || kind === "steal_card") effects.push("−1 карта");
    if (kind === "choke" || kind === "attack_energy_drain") effects.push(`−${m.drain || 1} ОД`);
    if (m.summon) effects.push("призыв");
    if (m.atk_up > 0) effects.push(`+${m.atk_up} АТК`);
    if (m.weak > 0) effects.push("слабость");
    if (m.vuln > 0 || kind === "vulnerable" || kind === "debuff_vuln") effects.push("уязвимость");
  }
  const bypass = f.lightning ? "ЩИТ УСИЛИТ УДАР" : amount && f.pierce ? `ПРОБОЙ ${f.pierce}%` : "";
  const parts = (f.hits > 1 ? `${f.hit}×${f.hits}` : String(f.hit)) + (f.extra ? `+${f.extra}` : "");
  const main = amount ? `${amount} урона` + (f.hits > 1 || f.extra ? ` (${parts})` : "") : name;
  const icon = skip || b.stunned ? "stun" : amount ? "sword" : m?.block || m?.heal ? "shield" : "poison";
  const details = [...effects, amount && name].filter(Boolean).join(" · ");
  el.title = [warning, main, bypass, details].filter(Boolean).join(" · ");
  el.setAttribute("aria-label", `${el.title}. Открыть все приёмы врага`);
  el.classList.toggle("is-lethal", lethal);
  el.classList.toggle("is-danger", danger);
  el.innerHTML = `${warning ? `<b class="${lethal ? "intent-lethal-badge" : "intent-danger-badge"}">${warning}</b> ` : ""}
    <strong>${ico(icon, "px-ico-sm")} ${escHtml(main)}</strong>
    ${bypass ? `<b class="intent-pierce">${bypass}</b> ` : ""}
    <span class="intent-caption">${escHtml(details)}</span>`;
}

function renderBattle() {
  const b = state.boss;
  const h = state.hero;

  // Новый босс = новый бой: сбрасываем суммонов и парную синергию хода.
  if (state._summonBossRef !== state.boss) {
    state._summonBossRef = state.boss;
    state.summons = [];
    state.enemySummons = [];
    state.lastPlayedCardId = null;
  }

  if (typeof document !== "undefined" && document.body) {
    const biome = (state.mode === "raid" || state.mode === "archive")
      ? "raid"
      : (state.mode === "endless"
        ? "endless"
        : (state.secretBossId ? "secret" : (state.actId || (campaignActForStage(Number(state.stageIndex) + 1) === 2 ? "act2" : "act1"))));
    document.body.dataset.biome = biome;
  }

  const spBar = $("stage-progress-bar");
  if (spBar) {
    if (state.mode === "story" && !state.actId && !state.secretBossId) {
      const wi = b.isCreep ? (b.isElite ? 1 : ((b.creepIdx ?? 0) > 0 ? 2 : 0)) : 3;
      const labels = ["Старт", "Развилка", "Засада", "Босс"];
      spBar.innerHTML = labels.map((lbl, idx) => {
        const cls = idx < wi ? "is-done" : (idx === wi ? "is-active" : "");
        return `<span class="stage-step ${cls}">${lbl}</span>`;
      }).join('<span class="stage-sep">→</span>');
      spBar.classList.remove("hidden");
    } else {
      spBar.classList.add("hidden");
    }
  }

  const bossBox = $("boss-portrait-box");
  if (bossBox) {
    bossBox.classList.remove("fx-poison", "fx-burn", "fx-frost");
  }
  const heroPortraitBox = $("hero-portrait-box");
  if (heroPortraitBox) {
    heroPortraitBox.classList.remove("fx-poison", "fx-burn", "fx-frost");
  }

  const sp = getActStageProgress();
  $("stage-badge").textContent = state.mode === "raid"
    ? (b.isKent ? `КЕНТ БОССА` : `РЕЙД · ФАЗА ${b.phaseNum || 1}/5`)
    : (state.mode === "endless"
      ? `КРУГ ${(state.endless && state.endless.cycle) || 1} · УЗЕЛ ${((state.endless && state.endless.node) || 0) + 1}/5${b.isElite ? " · ЭЛИТА" : (state.endless && state.endless.kind === "boss" ? " · БОСС" : "")}`
      : `АКТ I · ${sp.stage}/${sp.total} · ${b.isElite ? "ЭЛИТА" : !b.isCreep ? "БОСС" : b.creepIdx > 0 ? "ЗАСАДА" : "СТАРТ"}`);
  if (state.mode === "story" && (state.actId || state.secretBossId)) {
    const pool = specialBossPool(state.actId);
    const pos = pool.findIndex(row => row.id === b.id);
    const act = { act2: "II", act3: "III", act4: "IV", act5: "V" }[state.actId];
    $("stage-badge").textContent = state.secretBossId ? "СЕКРЕТ" :
      `АКТ ${act || "?"}` + (pos >= 0 ? ` · ${pos + 1}/${pool.length}` : "");
  }
  $("score-badge").textContent = state.mode === "raid" && state.raid
    ? `Урон: ${(state.raid.runDamage || 0).toLocaleString("ru-RU")}`
    : (state.mode === "endless" && state.endless
      ? `Очки: ${state.score} · Талоны: ${state.endless.tokens || 0}`
      : `Очки: ${state.score}`);
  $("rating-badge").textContent = b.isKent ? (b.rating_label || "КЕНТ") : (b.isElite ? "ЭЛИТА" : (b.isCreep ? "ШЕСТЁРКА" : `${b.rating}/10`));
  $("rating-badge").classList.toggle("creep-badge", !!b.isCreep);
  const raidBar = $("raid-battle-bar");
  const bossTopMeta = document.querySelector(".boss-top-meta");
  if (raidBar && bossTopMeta && raidBar.parentElement !== bossTopMeta) {
    bossTopMeta.appendChild(raidBar);
  }
  if (raidBar) {
    const isRaid = state.mode === "raid";
    raidBar.classList.toggle("hidden", !isRaid);
    if (isRaid) {
      if ($("raid-bonuses-btn-txt")) $("raid-bonuses-btn-txt").textContent = `Мои бонусы (${countActiveRaidBonuses()})`;
      if ($("raid-daily-hint")) $("raid-daily-hint").textContent = getRaidDailyHintText();
    }
  }

  $("boss-name").textContent = b.name;
  $("boss-subtitle").textContent = b.subtitle;
  const bossAvatarEl = $("boss-avatar");
  if (b.id === "super_ex" && CONFIG && CONFIG.act5_super_ex && Array.isArray(CONFIG.act5_super_ex.stages)) {
    const sStage = Math.max(1, Math.min(4, Number(b.superStage) || 1));
    const stObj = CONFIG.act5_super_ex.stages[sStage - 1];
    bossAvatarEl.src = (stObj && stObj.art) || (b.phase2 && b.phase2Cfg && b.phase2Cfg.art) || b.avatar;
  } else {
    bossAvatarEl.src = (b.phase2 && b.phase2Cfg && b.phase2Cfg.art) ? b.phase2Cfg.art : b.avatar;
  }
  bossAvatarEl.classList.toggle("boss-phase2-rage", !!b.phase2);
  bossAvatarEl.onerror = () => { bossAvatarEl.src = "/game/assets/card_back.jpg"; };
  if (b.hp > 0) $("boss-poop-stamp").classList.add("hidden");

  const bHpCur = Math.max(0, Math.round(Number(b.hp) || 0));
  const bHpMax = Math.max(1, Math.round(Number(b.max_hp) || 1));
  const bBlock = Math.max(0, Math.round(Number(b.block) || 0));
  const bPct = Math.max(0, Math.min(100, (bHpCur / bHpMax) * 100));
  const bTrail = $("boss-hp-trail");
  if (bTrail) {
    const prevPct = parseFloat(bTrail.dataset.pct || "100");
    if (bPct > prevPct || bTrail.dataset.bossId !== String(b.id || "")) {
      bTrail.style.transition = "none";
      bTrail.style.width = `${bPct}%`;
      bTrail.dataset.bossId = String(b.id || "");
      void bTrail.offsetWidth;
      bTrail.style.transition = "";
    } else {
      bTrail.style.width = `${bPct}%`;
    }
    bTrail.dataset.pct = String(bPct);
  }
  $("boss-hp-fill").style.width = `${bPct}%`;
  if ($("boss-shield-fill")) {
    $("boss-shield-fill").style.width = bBlock > 0 ? `${Math.min(100, (bBlock / bHpMax) * 100)}%` : "0%";
  }
  $("boss-hp-text").textContent = bBlock > 0 ? `${bHpCur}+${bBlock}` : `${bHpCur} / ${bHpMax}`;

  const marks = $("boss-phase-marks");
  if (marks) {
    const stops = b.id === "super_ex" ? [0.75, 0.5, 0.25].slice((b.superStage || 1) - 1)
      : (!b.phase2 && b.phase2Cfg && !b.isCreep && !b.isElite ? [Number(b.phase2Cfg.threshold || 0.5)] : []);
    const key = stops.join(",");
    if (marks.dataset.stops !== key) {
      marks.dataset.stops = key;
      marks.innerHTML = stops.filter(x => x > 0 && x < 1).map(x => `<i style="left:${100 * x}%"></i>`).join("");
    }
  }

  const bSt = [];
  const bossChip = (html, tip, cls = "") => `<span class="status-chip ${cls}" title="${escHtml(tip)}" data-battle-tip-title="${escHtml(tip.split(":")[0])}" data-battle-tip="${escHtml(tip)}">${html}</span>`;
  if (b.id === "super_ex") {
    const sStage = Math.max(1, Math.min(4, Number(b.superStage) || 1));
    const sLetters = ["Б", "А", "Г", "В"];
    bSt.push(bossChip(`${ico("rage", "px-ico-sm")} СТАДИЯ ${sStage}/4 (${sLetters[sStage - 1]})`, "Супер-Бывшая меняет форму и сменяет активного героя шестёрки на 75%, 50% и 25% HP.", "boss-phase-chip"));
  }
  if (b.phase2 && b.phase2Cfg) {
    bSt.push(bossChip(`${ico("rage", "px-ico-sm")} ФАЗА 2: ${escHtml(b.phase2Cfg.title || "")}`, "Фаза 2: у босса новые механики и усиление. Следи за его намерением.", "boss-phase-chip"));
  }
  if (b.id !== "super_ex" && !b.phase2 && b.phase2Cfg && b.phase2Cfg.threshold && !b.isCreep && !b.isElite) {
    const phaseHp = Math.max(1, Math.ceil(b.hp - b.max_hp * b.phase2Cfg.threshold));
    bSt.push(bossChip(`${ico("rage", "px-ico-sm")} ФАЗА 2 ЧЕРЕЗ ${phaseHp} HP`, "Фаза 2 начнётся, когда у босса останется указанное количество HP.", "phase2-soon"));
  }
  if (b.poison > 0) bSt.push(bossChip(`${ico("poison", "px-ico-sm")} Яд: ${b.poison}`, "Яд: босс теряет HP каждый ход. Складывается."));
  if (b.burn > 0) bSt.push(bossChip(`${ico("rage", "px-ico-sm")} Ожог: ${b.burn} (${b.burnTurns || 0} х.)`, "Ожог: босс теряет HP каждый ход, пока действует эффект."));
  if (b.frostTurns > 0) bSt.push(bossChip(`${ico("shield", "px-ico-sm")} Мороз (${b.frostTurns} х.)`, "Мороз: лечение босса снижено, пока действует эффект."));
  if (Array.isArray(b.mechanics) && b.mechanics.length) {
    b.mechanics.forEach((mc) => {
      bSt.push(bossChip(`${ico("rage", "px-ico-sm")} ${escHtml(mc.label)}`, mc.desc || `Механика: ${mc.label}.`));
    });
  } else if (b.mechanic && b.mechanic.label) {
    bSt.unshift(bossChip(`${ico("rage", "px-ico-sm")} ${escHtml(b.mechanic.label)}`, b.mechanic.desc || `Механика: ${b.mechanic.label}.`));
  }
  if (b.antistun && b.stunImmuneTurns > 0) bSt.push(bossChip(`${ico("shield", "px-ico-sm")} Анти-стан`, "Анти-стан: босс не поддаётся оглушению, пока действует эффект."));
  if (b.weakTurns > 0) bSt.push(bossChip(`${ico("shield", "px-ico-sm")} -35% АТК (${b.weakTurns})`, "Слабость: атаки босса ослаблены на 35%. Число в скобках — ходы."));
  if (b.vulnTurns > 0) bSt.push(bossChip(`${ico("poop", "px-ico-sm")} Уязвимость (${b.vulnTurns})`, "Уязвимость: босс получает +35% урона. Число в скобках — ходы."));
  if (b.evadeTurns > 0) bSt.push(bossChip(`${ico("energy", "px-ico-sm")} Уклонение (${b.evadeTurns})`, "Уклонение: босс частично избегает прямых атак."));
  if (b.reflectTurns > 0) bSt.push(bossChip(`${ico("shield", "px-ico-sm")} Шипы ${b.phase2Cfg && b.phase2Cfg.reflect ? b.phase2Cfg.reflect : 3}`, "Шипы: атака по боссу возвращает часть урона тебе."));
  if (b.atkBonus !== 0) bSt.push(bossChip(`${ico("sword", "px-ico-sm")} АТК ${b.atkBonus > 0 ? "+" : ""}${b.atkBonus}`, "Бонус к атаке босса: увеличивает урон его ударов."));
  if (b.stunned) bSt.push(bossChip(`${ico("rage", "px-ico-sm")} ОГЛУШЁН`, "Оглушён: босс пропустит следующий ход."));
  if ($("boss-statuses")) $("boss-statuses").innerHTML = "";
  if (state) {
    const bossEntries = [];
    if (b.phase2 && b.phase2Cfg) bossEntries.push({ title: `ФАЗА 2: ${b.phase2Cfg.title || ""}`, desc: b.phase2Cfg.desc || "Босс вошёл во вторую фазу.", isHm: false });
    if (b.poison > 0) bossEntries.push({ title: `Яд: ${b.poison}`, desc: "Теряет HP каждый ход.", isHm: false });
    if (b.burn > 0) bossEntries.push({ title: `Ожог: ${b.burn} (${b.burnTurns || 0} х.)`, desc: "Выжигает Щит и HP.", isHm: false });
    if (b.frostTurns > 0) bossEntries.push({ title: `Мороз (${b.frostTurns} х.)`, desc: "Лечение босса снижено.", isHm: false });
    if (b.weakTurns > 0) bossEntries.push({ title: `Слабость (${b.weakTurns})`, desc: "Урон босса снижен на 35%.", isHm: false });
    if (b.vulnTurns > 0) bossEntries.push({ title: `Уязвимость (${b.vulnTurns})`, desc: "Босс получает +35% урона.", isHm: false });
    if (b.evadeTurns > 0) bossEntries.push({ title: `Уклонение (${b.evadeTurns})`, desc: "Частично избегает атак.", isHm: false });
    if (b.reflectTurns > 0) bossEntries.push({ title: "Шипы", desc: "Возвращает часть урона при прямой атаке.", isHm: false });
    if (b.atkBonus !== 0) bossEntries.push({ title: `АТК ${b.atkBonus > 0 ? "+" : ""}${b.atkBonus}`, desc: "Модификатор атаки босса.", isHm: false });
    if (b.stunned) bossEntries.push({ title: "Оглушён", desc: "Пропускает следующий ход.", isHm: false });
    if (Array.isArray(b.mechanics) && b.mechanics.length) {
      b.mechanics.forEach((mc) => {
        const mid = String(mc.id || "");
        const isHm = mid.startsWith("hm_") || mid === "hardmode_tier" || mid === "atk_growth";
        bossEntries.push({ title: mc.label || mid, desc: mc.desc || `Механика: ${mc.label || mid}`, isHm });
      });
    } else if (b.mechanic && b.mechanic.label) {
      bossEntries.push({ title: b.mechanic.label, desc: b.mechanic.desc || b.mechanic.label, isHm: false });
    }
    state._bossEffectsList = bossEntries;
  }
  const bOvEl = $("boss-overhead-effects");
  if (bOvEl) {
    const bOv = [];
    if (b.poison > 0) bOv.push(`<span class="ov-eff-pill is-debuff" title="Яд: ${b.poison}">${ico("poison", "px-ico-sm")}${b.poison}</span>`);
    if (b.burn > 0) bOv.push(`<span class="ov-eff-pill is-debuff" title="Ожог: ${b.burn}">${ico("burn", "px-ico-sm")}${b.burn}</span>`);
    if (b.frostTurns > 0) bOv.push(`<span class="ov-eff-pill is-debuff" title="Мороз (${b.frostTurns} х.)">${ico("frost", "px-ico-sm")}${b.frostTurns}</span>`);
    if (b.weakTurns > 0) bOv.push(`<span class="ov-eff-pill is-debuff" title="Слабость (${b.weakTurns} х.)">${ico("weak", "px-ico-sm")}${b.weakTurns}</span>`);
    if (b.vulnTurns > 0) bOv.push(`<span class="ov-eff-pill is-debuff" title="Уязвимость (${b.vulnTurns} х.)">${ico("vuln", "px-ico-sm")}${b.vulnTurns}</span>`);
    if (b.evadeTurns > 0) bOv.push(`<span class="ov-eff-pill is-buff" title="Уклонение (${b.evadeTurns} х.)">${ico("energy", "px-ico-sm")}${b.evadeTurns}</span>`);
    if (b.reflectTurns > 0) bOv.push(`<span class="ov-eff-pill is-buff" title="Шипы (${b.reflectTurns} х.)">${ico("shield", "px-ico-sm")}${b.reflectTurns}</span>`);
    if (b.atkBonus !== 0) bOv.push(`<span class="ov-eff-pill ${b.atkBonus > 0 ? "is-buff" : "is-debuff"}" title="АТК ${b.atkBonus > 0 ? "+" : ""}${b.atkBonus}">${ico("sword", "px-ico-sm")}${b.atkBonus > 0 ? "+" : ""}${b.atkBonus}</span>`);
    if (b.stunned) bOv.push(`<span class="ov-eff-pill is-debuff" title="Оглушён">${ico("stun", "px-ico-sm")}</span>`);
    if (b.mechanic && b.mechanic.label) bOv.push(`<span class="ov-eff-pill is-buff" title="${escHtml(b.mechanic.desc || b.mechanic.label)}">${ico("rage", "px-ico-sm")}</span>`);
    bOvEl.innerHTML = bOv.join("");
    bOvEl.onclick = () => { window.GameSFX.click(); openBattleEffectsModal("boss"); };
  }

  renderIntent(b, h);

  const hHpCur = Math.max(0, Math.round(Number(h.hp) || 0));
  const hHpMax = Math.max(1, Math.round(Number(h.maxHp) || 1));
  const hBlock = Math.max(0, Math.round(Number(h.block) || 0));
  const hPct = Math.max(0, Math.min(100, (hHpCur / hHpMax) * 100));
  const hTrail = $("hero-hp-trail");
  if (hTrail) {
    const prevPct = parseFloat(hTrail.dataset.pct || "100");
    if (hPct > prevPct) {
      hTrail.style.transition = "none";
      hTrail.style.width = `${hPct}%`;
      void hTrail.offsetWidth;
      hTrail.style.transition = "";
    } else {
      hTrail.style.width = `${hPct}%`;
    }
    hTrail.dataset.pct = String(hPct);
  }
  $("hero-hp-fill").style.width = `${hPct}%`;
  const heroStatsBox = $("hero-stats-box");
  if (heroStatsBox) heroStatsBox.classList.toggle("is-low-hp", hHpCur > 0 && hPct <= 25);
  if ($("hero-shield-fill")) {
    $("hero-shield-fill").style.width = hBlock > 0 ? `${Math.min(100, (hBlock / hHpMax) * 100)}%` : "0%";
  }
  $("hero-hp-text").textContent = hBlock > 0 ? `${hHpCur}+${hBlock}` : `${hHpCur} / ${hHpMax}`;
  const effMaxEnergy = h.maxEnergy + ((state.mode === "raid" && state.raid && state.raid.bonuses && state.raid.bonuses.energy) || 0);
  if ($("energy-badge")) $("energy-badge").innerHTML = `${ico("energy", "px-ico-sm")} ${h.energy}/${effMaxEnergy}`;
  const orbsEl = $("hero-energy-orbs");
  if (orbsEl) {
    const curE = Math.max(0, Math.round(Number(h.energy) || 0));
    const totalOrbs = Math.max(effMaxEnergy, curE);
    const orbs = [];
    for (let i = 0; i < totalOrbs; i += 1) {
      const active = i < curE;
      orbs.push(`<span class="ap-orb ${active ? "is-on" : "is-off"}" title="ОД: ${curE}/${effMaxEnergy}"></span>`);
    }
    orbsEl.innerHTML = orbs.join("");
    orbsEl.title = `Очки действий: ${curE}/${effMaxEnergy}`;
  }

  const rageNames = {
    tanya: "Ярость Бийска",
    rita: "Страсть",
    liza: "Токсичность",
    artem: "Похуизм",
    jenya: "Азарт",
    ruslan: "Тильт Дона",
  };
  const rageLbl = rageNames[state.heroId || "tanya"] || "Ярость";
  $("hero-rage-fill").style.width = `${h.rage}%`;
  $("hero-rage-text").innerHTML = h.rage >= 100
    ? `${ico("rage", "px-ico-sm")} УЛЬТА ГОТОВА (100%)!`
    : `${ico("rage", "px-ico-sm")} ${rageLbl}: ${h.rage}%`;

  const dmgPct = Math.round(getHeroDmgMultiplier(true) * 100);
  const critPct = Math.round(getHeroCritChance(0, true) * 100);
  const statDmgEl = $("stat-dmg-mult");
  const statCritEl = $("stat-crit-chance");
  if (statDmgEl) {
    statDmgEl.textContent = `УРОН: ${dmgPct}%`;
    statDmgEl.classList.toggle("is-buff", dmgPct > 100);
    statDmgEl.classList.toggle("is-debuff", dmgPct < 100);
  }
  if (statCritEl) {
    statCritEl.textContent = `КРИТ: ${critPct}%`;
    statCritEl.classList.toggle("is-buff", critPct > 8);
    statCritEl.classList.toggle("is-debuff", critPct < 8);
  }

  const synEl = $("hero-synergies");
  if (synEl) {
    const syn = h.synergy || { toxic: 0, attack: 0, guard: 0, combo: 0 };
    const mkSyn = (lbl, val, title, tipTitle, cls = "") => `<span class="synergy-chip ${cls} ${val >= 2 ? "is-primed" : ""}" title="${title}" data-battle-tip-title="${tipTitle || lbl}" data-battle-tip="${title}">${lbl} ${val}/3</span>`;
    const comboPill = h.combo > 0
      ? `<span class="synergy-chip syn-combo is-primed" title="Комбо: +5% урона за карту (кап +20%)" data-battle-tip-title="Комбо" data-battle-tip="Комбо: каждая следующая карта подряд даёт +5% урона, максимум +20%.">КОМБО ×${h.combo}</span>`
      : "";
    synEl.innerHTML = [
      mkSyn("ЯД", syn.toxic || 0, "3 яда/контроля = Супер-Яд", "Супер-Яд", "syn-toxic"),
      mkSyn("АТК", syn.attack || 0, "3 атаки = Натиск +30% ур., +20% крит, +10% Яр.", "Натиск", "syn-attack"),
      mkSyn("ЩИТ", syn.guard || 0, "3 защиты/поддержки = +8 Щит, +1 ОД", "Щит", "syn-guard"),
      mkSyn("РЕЗ", syn.combo || 0, "3 тактики/суммона = +1 карта, -1 КД напарницам, +2/+4 суммонам", "Резонанс", "syn-res"),
      comboPill,
    ].filter(Boolean).join("");
  }

  const btnUlt = $("btn-ult");
  const ritaReady = isSecretRitaReady();
  const ultInfo = getUltInfo();
  const ultName = (ultInfo && ultInfo.name) ? ultInfo.name : "УЛЬТА";
  btnUlt.disabled = state.busy;
  btnUlt.classList.toggle("ult-ready", h.rage >= 100);
  btnUlt.classList.toggle("ult-locked", h.rage < 100);
  if (ritaReady) {
    btnUlt.innerHTML = h.rage >= 100
      ? `${ico("crown", "px-ico-sm")} <span>СТРАПОН!</span>`
      : `${ico("crown", "px-ico-sm")} <span>РИТА 5/5</span>`;
  } else {
    btnUlt.innerHTML = h.rage >= 100
      ? `${ico("rage", "px-ico-sm")} <span>УЛЬТА!</span>`
      : `${ico("rage", "px-ico-sm")} <span>${escHtml(ultName)} · ${h.rage}%</span>`;
  }

  const hSt = [];
  if (h.combo >= 1) hSt.push({ html: `Комбо ×${h.combo}`, tip: "Комбо: играй карты подряд. Со второй карты комбо даёт +5% урона за карту, максимум +20%." });
  if (state.mode === "raid" && state.raid && state.raid.allyIdleDmgPct > 0) {
    hSt.push({ html: `Без подруг +${state.raid.allyIdleDmgPct}%`, tip: "Бонус рейда за игру без напарниц: временно повышает урон." });
  }
  if (h.berserkReady) hSt.push({ html: `Натиск +30%`, tip: "Натиск: следующая атака нанесёт +30% урона. Срабатывает один раз, затем исчезает." });
  if (h.reflectTurns > 0) hSt.push({ html: `Отражение (${h.reflectTurns} х.)`, tip: "Отражение: часть полученного урона возвращается врагу." });
  if (h.poison > 0) hSt.push({ html: `Яд ${h.poison}`, tip: "Яд: каждый ход теряешь HP. Складывается, лечится очищением." });
  if (h.burn > 0) hSt.push({ html: `Ожог -${h.burn} (${h.burnTurns || 0} х.)`, tip: "Ожог: каждый ход теряешь HP, пока действует эффект." });
  if (h.frostTurns > 0) hSt.push({ html: `Мороз -50% хил (${h.frostTurns} х.)`, tip: "Мороз: лечение снижено на 50%, пока действует эффект." });
  if (h.depressionTurns > 0) hSt.push({ html: `Депрессия -25% (${h.depressionTurns} х.)`, tip: "Депрессия: твой урон снижен на 25%, пока действует эффект." });
  if (h.vulnerableTurns > 0) hSt.push({ html: `Уязвимость (${h.vulnerableTurns} х.)`, tip: "Уязвимость: по тебе наносят +35% урона, пока действует эффект." });
  if (h.healCut) hSt.push({ html: `Чипсы (-50% хил)`, tip: "Чипсы: всё лечение снижено на 50%." });
  if (h.cardTax > 0) hSt.push({ html: `Налог +${h.cardTax} ОД`, tip: "Налог: следующая карта стоит дороже на указанное число ОД." });
  if ($("hero-statuses")) $("hero-statuses").innerHTML = "";
  if (state) {
    state._heroEffectsList = hSt.map((s) => ({ title: s.html, desc: s.tip, isHm: false }));
  }
  const hOvEl = $("hero-overhead-effects");
  if (hOvEl) {
    const hOv = [];
    if (h.poison > 0) hOv.push(`<span class="ov-eff-pill is-debuff" title="Яд: ${h.poison}">${ico("poison", "px-ico-sm")}${h.poison}</span>`);
    if (h.burn > 0) hOv.push(`<span class="ov-eff-pill is-debuff" title="Ожог: ${h.burn}">${ico("burn", "px-ico-sm")}${h.burn}</span>`);
    if (h.frostTurns > 0) hOv.push(`<span class="ov-eff-pill is-debuff" title="Мороз (${h.frostTurns} х.)">${ico("frost", "px-ico-sm")}${h.frostTurns}</span>`);
    if (h.depressionTurns > 0) hOv.push(`<span class="ov-eff-pill is-debuff" title="Депрессия (${h.depressionTurns} х.)">${ico("poop", "px-ico-sm")}${h.depressionTurns}</span>`);
    if (h.vulnerableTurns > 0) hOv.push(`<span class="ov-eff-pill is-debuff" title="Уязвимость (${h.vulnerableTurns} х.)">${ico("vuln", "px-ico-sm")}${h.vulnerableTurns}</span>`);
    if (h.healCut) hOv.push(`<span class="ov-eff-pill is-debuff" title="Снижение хила">${ico("weak", "px-ico-sm")}</span>`);
    if (h.cardTax > 0) hOv.push(`<span class="ov-eff-pill is-debuff" title="Налог +${h.cardTax} ОД">${ico("energy", "px-ico-sm")}+${h.cardTax}</span>`);
    if (h.berserkReady) hOv.push(`<span class="ov-eff-pill is-buff" title="Натиск +30%">${ico("sword", "px-ico-sm")}</span>`);
    if (h.reflectTurns > 0) hOv.push(`<span class="ov-eff-pill is-buff" title="Отражение (${h.reflectTurns} х.)">${ico("shield", "px-ico-sm")}${h.reflectTurns}</span>`);
    if (h.combo >= 2) hOv.push(`<span class="ov-eff-pill is-buff" title="Комбо ×${h.combo}">${ico("combo", "px-ico-sm")}×${h.combo}</span>`);
    hOvEl.innerHTML = hOv.join("");
    hOvEl.onclick = () => { window.GameSFX.click(); openBattleEffectsModal("hero"); };
  }
  syncTeamGuardIndicator();

  const activeHid = state.heroId || "tanya";
  const heroObj = (CONFIG && CONFIG.heroes && CONFIG.heroes[activeHid]) || CONFIG.hero;
  if ($("hero-arena-name")) $("hero-arena-name").textContent = heroObj.name || "Таня";
  const heroAvEl = $("hero-avatar");
  if (heroAvEl) {
    const pose = state._heroPose || "idle";
    const spriteSrc = `/game/assets/sprites/${activeHid}_${pose}.webp`;
    heroAvEl.src = spriteSrc;
    heroAvEl.onerror = () => { if (heroObj && heroObj.avatar) heroAvEl.src = heroObj.avatar; };
  }
  const heroNameEl = $("battle-hero-name");
  if (heroNameEl) {
    heroNameEl.textContent = heroObj.name || "Таня";
    const passive = heroObj.passive;
    if (passive && passive.name) {
      const passiveTip = `${passive.name}: ${passive.desc || ""}`;
      heroNameEl.title = passiveTip;
      heroNameEl.dataset.battleTipTitle = `Пассивка: ${passive.name}`;
      heroNameEl.dataset.battleTip = passiveTip;
      heroNameEl.setAttribute("role", "button");
      heroNameEl.setAttribute("tabindex", "0");
      heroNameEl.setAttribute("data-kbd", "1");
      heroNameEl.setAttribute("aria-label", `${heroObj.name || "Герой"}. Пассивка: ${passiveTip}`);
      heroNameEl.classList.add("hero-passive-link");
    } else {
      heroNameEl.removeAttribute("title");
      heroNameEl.removeAttribute("data-battle-tip-title");
      heroNameEl.removeAttribute("data-battle-tip");
      heroNameEl.removeAttribute("role");
      heroNameEl.removeAttribute("tabindex");
      heroNameEl.removeAttribute("data-kbd");
      heroNameEl.removeAttribute("aria-label");
      heroNameEl.classList.remove("hero-passive-link");
    }
  }

  const slotBtnIds = ["btn-ally-liza", "btn-ally-rita"];
  const slotTxtIds = ["liza-cd-txt", "rita-cd-txt"];
  const alliesCol = $("allies-col");
  let soloPanel = $("solo-class-panel");
  if (state.soloMode) {
    slotBtnIds.forEach((sid) => { if ($(sid)) $(sid).classList.add("hidden"); });
    if (!soloPanel && alliesCol && typeof document.createElement === "function") {
      soloPanel = document.createElement("div");
      soloPanel.id = "solo-class-panel";
      soloPanel.className = "ally-btn";
      soloPanel.style.flexDirection = "column";
      soloPanel.style.alignItems = "stretch";
      alliesCol.insertBefore(soloPanel, $("btn-ult") || null);
    }
    if (soloPanel) {
      soloPanel.classList.remove("hidden");
      const hId = state.heroId || "zhenya";
      if (hId === "jenya" || hId === "zhenya") {
        soloPanel.innerHTML = `<button id="btn-zhenya-bet" class="btn-small" type="button" ${state.betUsedTurn ? "disabled" : ""}>🎲 СТАВКА (${state.betUsedTurn ? "использована" : "риск"})</button>`;
        const bBtn = $("btn-zhenya-bet");
        if (bBtn) bBtn.onclick = async () => {
          if (state.busy || state.betUsedTurn) return;
          ensureCombatCapture();
          if (!(await beginServerAction({ type: "ally", ally: "jenya", skill: "bet" }))) return;
          recordCombatAction({ type: "ally", ally: "jenya", skill: "bet" });
          state.betUsedTurn = true;
          if (state.hero.block >= 6) state.hero.block -= 6;
          else if (state.hero.hp > 5) state.hero.hp -= 4;
          if (combatRandom() < 0.55) {
            state.hero.energy += 1;
            drawCards(1);
            state.hero.heroDmgBuffPct = Math.max(state.hero.heroDmgBuffPct || 0, 0.5);
            state.hero.heroDmgBuffTurns = Math.max(state.hero.heroDmgBuffTurns || 0, 1);
            state.hero.critNextBonus = 1;
            logMsg("🎲 Ставка сыграла! +1 ОД, +1 карта, +50% урона и 100% Крит!");
          } else {
            state.hero.hp = Math.max(1, state.hero.hp - 3);
            state.hero.rage = Math.min(100, (state.hero.rage || 0) + 12);
            logMsg("🎲 Ставка не зашла: -3 HP, +12% Ярости.");
          }
          renderBattle();
        };
      } else if (hId === "artem") {
        soloPanel.innerHTML = `<div style="font-size:10px;text-align:center;">🚬 ПОХУИЗМ: <strong>${Math.min(100, Number(state.hero.pohuism) || 0)}%</strong></div>`;
      } else {
        soloPanel.innerHTML = `<div style="font-size:10px;text-align:center;">📋 ШТРАФЫ: <strong>${Number(state.boss && state.boss.penalty) || 0}</strong></div>`;
      }
    }
  } else {
    slotBtnIds.forEach((sid) => { if ($(sid)) $(sid).classList.remove("hidden"); });
    if (soloPanel) soloPanel.classList.add("hidden");
  }
  const allyIds = state.activeAllies || Object.keys(state.allies || { liza: 1, rita: 1 });
  if (!state.soloMode) allyIds.slice(0, 2).forEach((id, slotIdx) => {
    const al = state.allies[id];
    const allyCfg = CONFIG.allies[id];
    if (!al || !allyCfg) return;
    const cd = al.cd;
    const uses = al.uses || 0;
    const kit = getAllyEffectiveKit(id);
    const req = (allyCfg.ult && allyCfg.ult.required_uses) || 3;
    const btn = $(slotBtnIds[slotIdx]);
    const txt = $(slotTxtIds[slotIdx]);
    if (!btn || !txt) return;
    if (typeof btn.querySelector === "function") {
      const img = btn.querySelector("img");
      const nameSpan = btn.querySelector(".ally-meta span");
      if (img) {
        img.src = `/game/assets/sprites/${id}_idle.webp`;
        img.alt = allyCfg.name || id;
        img.onerror = () => { if (allyCfg.avatar) img.src = allyCfg.avatar; };
      }
      if (nameSpan) nameSpan.textContent = `${allyCfg.name} (${kit.lv})`;
    }
    if (btn.dataset) btn.dataset.ally = id;
    btn.onclick = () => openAllyModal(id);
    const ultUsable = !!(al.ultReady && kit.ultUnlocked && !al.incapacitated && !(al.unavailableTurns > 0));
    const charge = Math.max(0, Math.min(3, Number(al.charge) || 0));
    const readyNow = !al.incapacitated && !(al.unavailableTurns > 0) && (cd <= 0 || charge >= 3);
    btn.disabled = state.busy || (!readyNow && !ultUsable);
    btn.classList.toggle("ally-ult-ready", ultUsable);
    if (al.incapacitated) {
      txt.textContent = "Выбыла";
    } else if (al.unavailableTurns > 0) {
      txt.textContent = `Заморозка ${al.unavailableTurns}х`;
    } else if (ultUsable) {
      txt.textContent = "УЛЬТА!";
    } else {
      txt.textContent = readyNow ? `Готова ${charge}/3` : `Заряд ${charge}/3`;
    }
  });

  renderSummons();

  const handEl = $("hand-cards");
  handEl.innerHTML = "";
  const shouldDeal = dealAnimationNeeded;
  dealAnimationNeeded = false;
  if (shouldDeal) sfx("deal");

  state.hand.forEach((cid, idx) => {
    const card = getCardView(cid);
    const cost = getCardCost(card);
    const isLocked = idx === state.lockedCardIdx;
    const cardCd = (state.cardCooldowns && state.cardCooldowns[cid]) || 0;
    const canAfford = h.energy >= cost && cardCd === 0;
    const pairSyn = getSynergyPair(state.lastPlayedCardId, cid);
    let handSyn = null;
    if (!pairSyn && Array.isArray(state.hand) && state.hand.length > 1) {
      for (let j = 0; j < state.hand.length; j += 1) {
        if (j === idx) continue;
        const found = getSynergyPair(cid, state.hand[j]);
        if (found) {
          const partnerDef = findCardDef(state.hand[j]);
          handSyn = { ...found, partnerName: (partnerDef && partnerDef.name) || state.hand[j] };
          break;
        }
      }
    }
    const typeIcoMap = { attack: "sword", defense: "shield", guard: "shield", support: "hp", heal: "hp", toxic: "poison", debuff: "poison", control: "lock", tactic: "energy", skill: "energy", summon: "crown" };
    const typeIco = typeIcoMap[card.type] || "sword";
    const div = document.createElement("div");
    const lvlCls = card.lvl >= 3 ? "lvl-3" : card.lvl === 2 ? "lvl-2" : "";
    const maxLvlCls = card.lvl >= 10 ? "lvl-max" : "";
    const rarityCls = `rarity-${card.rarity || "common"}`;
    const holoCls = (card.rarity === "legendary" || card.lvl >= 10) ? "holo-shimmer" : "";
    const costCls = `cost-${Math.min(2, card.cost)}`;
    const typeCls = `type-${card.type || "attack"}`;
    const legCls = card.rarity === "legendary" ? "is-legendary" : "";
    const cdCls = cardCd > 0 ? "on-cd" : "";
    const synCls = pairSyn ? "synergy-active" : (handSyn ? "synergy-pair-ready" : "");
    div.className = `play-card ${lvlCls} ${maxLvlCls} ${rarityCls} ${holoCls} ${costCls} ${typeCls} ${legCls} ${cdCls} ${synCls} ${shouldDeal ? "deal-in" : ""} ${selectedHandIdx === idx ? "selected" : ""} ${isLocked ? "locked" : ""} ${!canAfford ? "unaffordable" : ""}`;
    if (shouldDeal) div.style.animationDelay = `${idx * 55}ms`;
    const lvlBadge = card.lvl > 1 ? `<span class="card-lvl-pill">+${card.lvl - 1}</span>` : "";
    const comboDot = !pairSyn && handSyn
      ? `<span class="synergy-pair-dot" title="${escHtml(`Комбо с «${handSyn.partnerName}» (${handSyn.name}): ${handSyn.desc}`)}">✦</span>`
      : "";
    div.innerHTML = `
      <div class="card-top">
        <span>${ico(typeIco, "px-ico")}${lvlBadge ? " " + lvlBadge : ""}${comboDot}</span>
        <span class="card-cost">${isLocked ? ico("lock", "px-ico-sm") : (cardCd > 0 ? `КД:${cardCd}` : cost)}</span>
      </div>
      <img class="card-art" src="${card.art}" draggable="false" onerror="this.src='/game/assets/card_back.jpg'" alt="${card.name}" />
      <div class="card-name">${card.displayName}</div>
      <div class="card-short">${card.short_desc}</div>
      ${pairSyn ? `<span class="synergy-badge" title="${escHtml(`${pairSyn.name}: ${pairSyn.desc}`)}">СИНЕРГИЯ!</span>` : ""}
    `;
    // Swipe up to play, tap to preview. Tracked per card so a rerender cannot
    // leak an in-flight gesture onto a different card.
    let swipe = null;
    let suppressClickUntil = 0;
    const endSwipe = (e, cancelled) => {
      if (!swipe || (e && e.pointerId !== swipe.id)) return;
      const s = swipe;
      swipe = null;
      div.classList.remove("swiping");
      // iOS sometimes keeps the old card as the pointer target after a swipe;
      // release explicitly so the next card receives pointer events.
      if (e && div.releasePointerCapture) {
        try { div.releasePointerCapture(e.pointerId); } catch { /* already released */ }
      }
      // A real pointercancel means the browser took over the gesture (for
      // example vertical scrolling). That is not a successful card play.
      if (cancelled) return;
      const dy = e.clientY - s.y;
      const dx = e.clientX - s.x;
      const dur = performance.now() - s.t;
      if (dy > -42 || Math.abs(dx) >= Math.abs(dy) * 0.7 || dur >= 700) return;
      suppressClickUntil = performance.now() + 500;
      lastHandSwipeAt = performance.now();
      // Same guards as playHandCard, checked before calling it: a blocked swipe
      // must not touch energy/cooldowns and must keep the current selection.
      if (idx === state.lockedCardIdx) { logMsg("Карта заблокирована на этот ход!"); return; }
      if (cardCd > 0) { logMsg(`Карта «${card.name}» на перезарядке ещё ${cardCd} х.!`); return; }
      if (h.energy < cost) { logMsg("Не хватает ОД!"); return; }
      playHandCard(idx);
    };
    div.addEventListener("pointerdown", (e) => {
      if (state.busy || e.button !== 0) return;
      swipe = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId };
      if (div.setPointerCapture) {
        try { div.setPointerCapture(e.pointerId); } catch { /* capture is best-effort */ }
      }
    });
    div.addEventListener("pointermove", (e) => {
      if (!swipe || e.pointerId !== swipe.id) return;
      const dy = e.clientY - swipe.y;
      const dx = e.clientX - swipe.x;
      div.classList.toggle("swiping", dy < -14 && Math.abs(dx) < Math.abs(dy) * 0.9);
    });
    div.addEventListener("pointerup", (e) => endSwipe(e, false));
    div.addEventListener("pointercancel", (e) => endSwipe(e, true));

    div.onclick = () => {
      // iOS emits a delayed ghost click after a swipe; the swipe already
      // rendered a new hand, so the old per-card timestamp is gone.
      if (state.busy || performance.now() < suppressClickUntil
        || performance.now() - lastHandSwipeAt < 700) return;
      previewingUlt = false;
      // A single tap only selects. Playing is always an explicit «СЫГРАТЬ» tap,
      // so a layout shift after selection can never fire the previously selected card.
      if (selectedHandIdx === idx && typeof showToast === "function") {
        showToast("Карта выбрана. Нажми «СЫГРАТЬ» на панели.");
      }
      sfx("cardSelect");
      selectedHandIdx = idx;
      renderCardPreview(card, cost, isLocked, cardCd);
      renderBattle();
      advanceTutorial("pick_card");
    };
    handEl.appendChild(div);
  });

  if (previewingUlt) {
    renderUltPreview();
  } else if (selectedHandIdx === null || !state.hand[selectedHandIdx]) {
    $("card-preview").classList.add("hidden");
  } else {
    const card = getCardView(state.hand[selectedHandIdx]);
    const cardCd = (state.cardCooldowns && state.cardCooldowns[card.id]) || 0;
    renderCardPreview(card, getCardCost(card), selectedHandIdx === state.lockedCardIdx, cardCd);
  }

  $("deck-counts").textContent = `Колода: ${state.drawPile.length} | Сброс: ${state.discardPile.length}`;
  const deckMini = typeof document.querySelector === "function" ? document.querySelector(".deck-back-mini") : null;
  if (deckMini) {
    const backId = (META && META.profile && META.profile.selected_cosmetics && META.profile.selected_cosmetics.card_backs) || "back_default";
    deckMini.classList.remove("back_default", "back_foil", "back_pajama", "back_velvet", "back_top_gold");
    deckMini.classList.add(backId);
  }
  const heroBox = $("hero-portrait-box");
  if (heroBox && META && META.profile && META.profile.selected_cosmetics) {
    const cosFrames = (CONFIG && CONFIG.meta_config && CONFIG.meta_config.cosmetics && CONFIG.meta_config.cosmetics.frames) || [];
    const fr = cosFrames.find((f) => f.id === META.profile.selected_cosmetics.frames);
    heroBox.classList.remove("frame-default", "frame-biysk", "frame-neon", "frame-toxic", "frame-straponessa", "frame-gold", "frame-top-crown", "frame-top-vhs");
    if (fr && fr.css_class) heroBox.classList.add(fr.css_class);
  }
  if ($("btn-hand-sort")) {
    const sortLabels = {
      none: "Сорт: Порядок",
      cost_desc: "Сорт: Цена ↓",
      cost_asc: "Сорт: Цена ↑",
      type: "Сорт: Тип"
    };
    $("btn-hand-sort").textContent = sortLabels[uiPrefs.handSort] || "Сорт: Порядок";
  }
  const endBtn = $("btn-end-turn");
  endBtn.disabled = state.busy;
  const anyPlayable = Array.isArray(state.hand) && state.hand.some((cid, idx) => {
    if (idx === state.lockedCardIdx) return false;
    if (state.cardCooldowns && state.cardCooldowns[cid] > 0) return false;
    return getCardCost(getCardView(cid)) <= h.energy;
  });
  const ultReady = $("btn-ult") && !$("btn-ult").disabled;
  endBtn.classList.toggle("is-ready-end", !state.busy && !anyPlayable && !ultReady);
  if (tutActive) {
    if (state.mode === "story" && b.id === "creep_vanya_1") renderTutorialStep();
    else positionTutorialUI();
  }
}

function renderCardPreview(card, cost, isLocked, cardCd = 0) {
  $("card-preview").classList.remove("hidden");
  const pairSyn = getSynergyPair(state.lastPlayedCardId, card.id);
  let handComboNote = "";
  if (!pairSyn && Array.isArray(state.hand)) {
    const partnerCid = state.hand.find((other, j) => j !== selectedHandIdx && getSynergyPair(card.id, other));
    if (partnerCid) {
      const syn = getSynergyPair(card.id, partnerCid);
      const pName = (findCardDef(partnerCid)?.name) || partnerCid;
      handComboNote = ` · ✦ КОМБО с «${pName}» (${syn.name}): ${syn.desc}`;
    }
  }
  $("preview-title").innerHTML = `${escHtml(card.displayName || card.name)} (${cost} ${ico("energy", "px-ico-sm")})`;
  $("preview-desc").textContent = pairSyn
    ? `${card.desc} · СИНЕРГИЯ «${pairSyn.name}»: ${pairSyn.desc}`
    : `${card.desc}${handComboNote}`;
  $("preview-flavor").textContent = card.flavor;
  const playBtn = $("btn-play-selected");
  playBtn.disabled = isLocked || cardCd > 0 || state.hero.energy < cost;
  playBtn.innerHTML = isLocked
    ? `${ico("lock", "px-ico-sm")} ЗАБЛОК.`
    : (cardCd > 0 ? `КД: ${cardCd} Х.` : `СЫГРАТЬ (${cost} ${ico("energy", "px-ico-sm")})`);
}

$("btn-sound").onclick = () => {
  sfx("unlockAudio");
  const on = window.GameSFX.toggle();
  syncSoundButtonIcon();
  if (on) sfx("click");
};
if ($("btn-menu-settings")) $("btn-menu-settings").onclick = openSettingsModal;
if ($("btn-close-settings")) $("btn-close-settings").onclick = closeSettingsModal;
if ($("btn-close-settings-done")) $("btn-close-settings-done").onclick = closeSettingsModal;

if ($("set-sfx-vol")) {
  $("set-sfx-vol").oninput = (e) => {
    sfx("setSfxVolume", Number(e.target.value) / 100);
    syncSettingsUI();
  };
  $("set-sfx-vol").onchange = () => { sfx("unlockAudio"); sfx("click"); };
}
if ($("btn-sfx-down")) $("btn-sfx-down").onclick = () => { sfx("setSfxVolume", (sfx("getSfxVolume") ?? 0.75) - 0.1); syncSettingsUI(); sfx("click"); };
if ($("btn-sfx-up")) $("btn-sfx-up").onclick = () => { sfx("unlockAudio"); sfx("setSfxVolume", (sfx("getSfxVolume") ?? 0.75) + 0.1); syncSettingsUI(); sfx("click"); };

if ($("set-music-vol")) {
  $("set-music-vol").oninput = (e) => {
    sfx("unlockAudio");
    sfx("setMusicVolume", Number(e.target.value) / 100);
    syncSettingsUI();
  };
}
if ($("btn-music-down")) $("btn-music-down").onclick = () => { sfx("setMusicVolume", (sfx("getMusicVolume") ?? 0.45) - 0.1); syncSettingsUI(); };
if ($("btn-music-up")) $("btn-music-up").onclick = () => { sfx("unlockAudio"); sfx("setMusicVolume", (sfx("getMusicVolume") ?? 0.45) + 0.1); syncSettingsUI(); };

if ($("btn-font-pixel")) $("btn-font-pixel").onclick = () => setFontMode("pixel");
if ($("btn-font-normal")) $("btn-font-normal").onclick = () => setFontMode("normal");

if ($("set-font-scale")) {
  $("set-font-scale").oninput = (e) => setFontScalePct(e.target.value);
  $("set-font-scale").onchange = () => sfx("click");
}
if ($("btn-font-smaller")) $("btn-font-smaller").onclick = () => { setFontScalePct(uiPrefs.fontScalePct - 5); sfx("click"); };
if ($("btn-font-larger")) $("btn-font-larger").onclick = () => { setFontScalePct(uiPrefs.fontScalePct + 5); sfx("click"); };
if ($("font-presets") && $("font-presets").children) {
  Array.from($("font-presets").children).forEach((btn) => {
    btn.onclick = () => {
      if (btn.dataset && btn.dataset.scale) {
        setFontScalePct(btn.dataset.scale);
        sfx("click");
      }
    };
  });
}
if ($("btn-intro-on")) $("btn-intro-on").onclick = () => setIntroEnabled(true);
if ($("btn-intro-off")) $("btn-intro-off").onclick = () => setIntroEnabled(false);

if ($("set-anim-speed") && $("set-anim-speed").children) {
  Array.from($("set-anim-speed").children).forEach((btn) => {
    btn.onclick = () => {
      if (btn.dataset && btn.dataset.speed) setAnimSpeed(btn.dataset.speed);
    };
  });
}
if ($("btn-flash-on")) $("btn-flash-on").onclick = () => setUiToggle("flashesDisabled", false);
if ($("btn-flash-off")) $("btn-flash-off").onclick = () => setUiToggle("flashesDisabled", true);
if ($("btn-anim-on")) $("btn-anim-on").onclick = () => setUiToggle("animationsDisabled", false);
if ($("btn-anim-off")) $("btn-anim-off").onclick = () => setUiToggle("animationsDisabled", true);
if ($("btn-shake-on")) $("btn-shake-on").onclick = () => setUiToggle("screenShake", true);
if ($("btn-shake-off")) $("btn-shake-off").onclick = () => setUiToggle("screenShake", false);

if ($("btn-reset-settings")) {
  $("btn-reset-settings").onclick = () => {
    sfx("setSfxVolume", 0.75);
    sfx("setMusicVolume", 0.45);
    uiPrefs = { ...DEFAULT_UI_PREFS };
    saveUiPrefs();
    applyUiSettings();
    sfx("click");
  };
}

if ($("btn-boosty")) {
  $("btn-boosty").onclick = (e) => {
    const href = $("btn-boosty").getAttribute("href") || "https://boosty.to/ga4ignida";
    const tg = window.Telegram && window.Telegram.WebApp;
    if (tg && typeof tg.openLink === "function") {
      if (e && e.preventDefault) e.preventDefault();
      try { tg.openLink(href); return; } catch (_) {}
    }
    const opened = window.open(href, "_blank", "noopener");
    if (!opened) {
      if (e && e.preventDefault) e.preventDefault();
      window.location.href = href;
    }
  };
}

if ($("btn-close-legal")) {
  $("btn-close-legal").onclick = () => {
    if ($("modal-legal")) $("modal-legal").classList.add("hidden");
  };
}

[["btn-open-privacy", "ПОЛИТИКА КОНФИДЕНЦИАЛЬНОСТИ"], ["btn-open-terms", "УСЛОВИЯ ИСПОЛЬЗОВАНИЯ"]].forEach(([id, title]) => {
  const link = $(id);
  if (!link) return;
  link.onclick = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    const href = link.getAttribute("href");
    if (!href) return;
    const modal = $("modal-legal");
    const titleEl = $("legal-modal-title");
    const bodyEl = $("legal-modal-body");
    if (!modal || !bodyEl) {
      window.location.href = href;
      return;
    }
    if (titleEl) titleEl.textContent = title;
    bodyEl.textContent = "Загрузка…";
    modal.classList.remove("hidden");
    try {
      const resp = await fetch(href, { cache: "no-store" });
      const html = await resp.text();
      const doc = new DOMParser().parseFromString(html, "text/html");
      const main = doc.querySelector("main") || doc.body;
      bodyEl.textContent = (main && main.innerText ? main.innerText : html).trim();
    } catch (_) {
      bodyEl.textContent = "Не удалось загрузить документ. Проверь соединение.";
    }
  };
});

if ($("btn-export-data")) {
  $("btn-export-data").onclick = async () => {
    const status = $("privacy-action-status");
    if (status) status.textContent = "Готовлю экспорт...";
    try {
      const resp = await apiFetch("/api/game/privacy/export", { headers: authHeaders(), cache: "no-store" }, 20000);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const text = await resp.text();
      let copied = false;
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        try { await navigator.clipboard.writeText(text); copied = true; } catch (_) {}
      }
      try {
        const blob = new Blob([text], { type: "application/json" });
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = `tanya-export-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      } catch (_) {}
      if (status) status.textContent = copied ? `Экспорт готов (${text.length} Б, скопировано в буфер).` : `Экспорт скачан (${text.length} Б).`;
    } catch (_) {
      if (status) status.textContent = "Не удалось скачать экспорт. Попробуй ещё раз.";
    }
  };
}

if ($("btn-delete-data")) {
  let deleteArmTimer = null;
  $("btn-delete-data").onclick = async () => {
    const btn = $("btn-delete-data");
    const status = $("privacy-action-status");
    if (btn.dataset.armed !== "1") {
      btn.dataset.armed = "1";
      btn.textContent = "ПОДТВЕРДИТЬ УДАЛЕНИЕ?";
      if (status) status.textContent = "Нажми ещё раз в течение 6 сек., чтобы удалить профиль безвозвратно.";
      if (deleteArmTimer) clearTimeout(deleteArmTimer);
      deleteArmTimer = setTimeout(() => {
        btn.dataset.armed = "0";
        btn.textContent = "УДАЛИТЬ ПРОФИЛЬ";
      }, 6000);
      return;
    }
    if (deleteArmTimer) clearTimeout(deleteArmTimer);
    btn.dataset.armed = "0";
    btn.textContent = "УДАЛИТЬ ПРОФИЛЬ";
    if (status) status.textContent = "Удаляю профиль...";
    const res = await metaApiPost("/api/game/privacy/delete", { confirm: "DELETE" });
    if (!res.ok) {
      if (status) status.textContent = res.error || "Не удалось удалить профиль.";
      return;
    }
    if (status) status.textContent = "Профиль удалён. Перезапускаю...";
    setTimeout(() => window.location.reload(), 900);
  };
}
$("btn-home").onclick = () => {
  window.GameSFX.click();
  saveRunProgress();
  updateContinueButton();
  showScreen("menu");
};
if ($("btn-minimize-battle")) $("btn-minimize-battle").onclick = () => {
  window.GameSFX.click();
  saveRunProgress();
  updateContinueButton();
  showScreen("menu");
};
function openBattleEffectsModal(who) {
  const modal = $("modal-battle-effects");
  const titleEl = $("effects-modal-title");
  const bodyEl = $("effects-modal-body");
  if (!modal || !bodyEl) return;
  const list = (who === "hero" ? (state && state._heroEffectsList) : (state && state._bossEffectsList)) || [];
  if (titleEl) titleEl.textContent = who === "hero" ? "БАФФЫ И ДЕБАФФЫ ГЕРОЯ" : "ЭФФЕКТЫ И МОДИФИКАТОРЫ БОССА";
  const regular = list.filter((e) => !e.isHm);
  const hmMods = list.filter((e) => e.isHm);
  const rowHtml = (e) => `<div style="padding:5px 8px;border:1px solid rgba(255,255,255,0.12);border-radius:6px;margin-bottom:5px;"><strong>${escHtml(e.title)}</strong><div class="muted" style="font-size:12px;">${escHtml(e.desc)}</div></div>`;
  let html = regular.length ? regular.map(rowHtml).join("") : `<div class="muted" style="margin-bottom:8px;">Активных баффов и дебаффов нет.</div>`;
  if (hmMods.length) {
    html += `<details class="hm-mods-group" open style="margin-top:8px;border-top:1px solid rgba(255,255,255,0.12);padding-top:6px;"><summary>Модификаторы сложности (${hmMods.length})</summary><div style="margin-top:6px;">${hmMods.map(rowHtml).join("")}</div></details>`;
  }
  bodyEl.innerHTML = html;
  modal.classList.remove("hidden");
}
if ($("btn-hero-effects")) $("btn-hero-effects").onclick = () => { window.GameSFX.click(); openBattleEffectsModal("hero"); };
if ($("btn-boss-effects")) $("btn-boss-effects").onclick = () => { window.GameSFX.click(); openBattleEffectsModal("boss"); };
if ($("btn-effects-close")) $("btn-effects-close").onclick = () => { if ($("modal-battle-effects")) $("modal-battle-effects").classList.add("hidden"); };
const syncBmSoundLabel = () => {
  const b = $("btn-bm-sound");
  if (!b) return;
  const muted = $("btn-sound")?.getAttribute("aria-pressed") === "false";
  b.textContent = muted ? "🔇 Звук: Выкл" : "🔊 Звук: Вкл";
};
try { if (sessionStorage.getItem("allow_portrait_battle") === "1") document.body.classList.add("allow-portrait-battle"); } catch {}
if ($("btn-portrait-override")) $("btn-portrait-override").onclick = () => {
  document.body.classList.add("allow-portrait-battle");
  try { sessionStorage.setItem("allow_portrait_battle", "1"); } catch {}
};
if ($("btn-battle-menu")) $("btn-battle-menu").onclick = () => { window.GameSFX.click(); syncBmSoundLabel(); if ($("modal-battle-menu")) $("modal-battle-menu").classList.remove("hidden"); };
if ($("btn-bm-sound")) $("btn-bm-sound").onclick = () => { $("btn-sound")?.click(); syncBmSoundLabel(); };
if ($("btn-bm-close")) $("btn-bm-close").onclick = () => { if ($("modal-battle-menu")) $("modal-battle-menu").classList.add("hidden"); };
if ($("btn-bm-settings")) $("btn-bm-settings").onclick = () => {
  if ($("modal-battle-menu")) $("modal-battle-menu").classList.add("hidden");
  if (typeof openSettingsModal === "function") openSettingsModal();
};
if ($("btn-bm-minimize")) $("btn-bm-minimize").onclick = () => {
  if ($("modal-battle-menu")) $("modal-battle-menu").classList.add("hidden");
  saveRunProgress();
  updateContinueButton();
  showScreen("menu");
};
if ($("btn-bm-exit")) $("btn-bm-exit").onclick = () => {
  if ($("modal-battle-menu")) $("modal-battle-menu").classList.add("hidden");
  if (state && typeof finishRun === "function") finishRun(false);
  else showScreen("menu");
};
if ($("btn-continue-run")) $("btn-continue-run").onclick = () => {
  window.GameSFX.click();
  resumeSavedRun();
};
// «НАЧАТЬ ЗАБЕГ» биндится в boot.js (ведёт в сюжет с хардмод-пикером)
if ($("btn-raid-event")) $("btn-raid-event").onclick = startRaidRun;
if ($("btn-endless")) $("btn-endless").onclick = () => startNewRun(false, "endless");
if ($("btn-deckbuilder")) $("btn-deckbuilder").onclick = () => {
  window.GameSFX.click();
  const loaded = loadCustomDeck();
  workingDeck = { cards: loaded.cards.slice(), legendary: loaded.legendary || null, extraLegendary: loaded.extraLegendary || null };
  dbFilter = "all";
  renderDeckBuilder();
  showScreen("deckbuilder");
};
if ($("btn-db-reset")) {
  let dbResetTimer = null;
  $("btn-db-reset").onclick = () => {
    const btn = $("btn-db-reset");
    if (btn.dataset.armed !== "1") {
      btn.dataset.armed = "1";
      btn.textContent = "Точно сброс?";
      if (dbResetTimer) clearTimeout(dbResetTimer);
      dbResetTimer = setTimeout(() => {
        btn.dataset.armed = "0";
        btn.textContent = "Сброс";
      }, 4000);
      return;
    }
    if (dbResetTimer) clearTimeout(dbResetTimer);
    btn.dataset.armed = "0";
    btn.textContent = "Сброс";
    window.GameSFX.click();
    workingDeck = getDefaultStarterDeckObj();
    saveCustomDeck(workingDeck);
    renderDeckBuilder();
    if (typeof showToast === "function") showToast("Колода сброшена до базовой");
  };
}
if ($("btn-db-save-preset")) $("btn-db-save-preset").onclick = saveCurrentDeckAsPreset;
if ($("db-preset-name")) $("db-preset-name").onkeydown = (e) => {
  if (e && e.key === "Enter") {
    e.preventDefault();
    saveCurrentDeckAsPreset();
  }
};
if ($("btn-hand-sort")) $("btn-hand-sort").onclick = cycleHandSort;

if ($("btn-crt-on")) $("btn-crt-on").onclick = () => setUiToggle("crtEnabled", true);
if ($("btn-crt-off")) $("btn-crt-off").onclick = () => setUiToggle("crtEnabled", false);

function renderPileGroup(title, ids) {
  const counts = {};
  (ids || []).forEach((cid) => { counts[cid] = (counts[cid] || 0) + 1; });
  const entries = Object.entries(counts);
  if (!entries.length) return `<div class="dossier-item"><strong>${title} (0)</strong><div class="muted">Пусто</div></div>`;
  const rows = entries.map(([cid, n]) => {
    const c = (typeof getCardView === "function" && getCardView(cid)) || { name: cid, cost: 0, short_desc: "" };
    return `<div class="muted">${escHtml(c.displayName || c.name)} ×${n} (${c.cost} ОД) — ${escHtml(c.short_desc || "")}</div>`;
  }).join("");
  return `<div class="dossier-item"><strong>${title} (${ids.length})</strong>${rows}</div>`;
}

function openBattlePilesModal() {
  if (!state) return;
  const modal = $("modal-battle-piles");
  const body = $("battle-piles-body");
  if (!modal || !body) return;
  body.innerHTML = renderPileGroup("В КОЛОДЕ", state.drawPile) + renderPileGroup("В СБРОСЕ", state.discardPile);
  modal.classList.remove("hidden");
  sfx("click");
}

if ($("deck-counts")) $("deck-counts").onclick = openBattlePilesModal;
if ($("btn-close-battle-piles")) $("btn-close-battle-piles").onclick = () => {
  if ($("modal-battle-piles")) $("modal-battle-piles").classList.add("hidden");
  sfx("click");
};

if (typeof document !== "undefined") {
  document.addEventListener("keydown", (e) => {
    const target = e.target;
    // Enter/Space на сфокусированной карте/кнопке уже активируют её — не дублируем ход.
    if (target && target.closest && target.closest('button, a, input, textarea, select, [role="button"], [contenteditable]')) return;
    if (document.body && document.body.classList.contains("modal-open")) return;
    const battleEl = $("screen-battle");
    if (!battleEl || !battleEl.classList.contains("active") || !state || state.busy) return;
    const focusInBattle = !target || target === document || target === document.body
      || target === document.documentElement || battleEl.contains(target);
    if (!focusInBattle) return;
    if (e.key >= "1" && e.key <= "9") {
      const idx = Number(e.key) - 1;
      if (state.hand && idx < state.hand.length) {
        e.preventDefault();
        if (selectedHandIdx === idx) {
          $("btn-play-selected")?.click();
          return;
        }
        selectedHandIdx = idx;
        const cid = state.hand[idx];
        const card = getCardView(cid);
        sfx("cardSelect");
        renderCardPreview(card, getCardCost(card), idx === state.lockedCardIdx, (state.cardCooldowns && state.cardCooldowns[cid]) || 0);
        renderBattle();
      }
    } else if (e.code === "Space" || e.key === "Enter") {
      if (selectedHandIdx !== null && $("btn-play-selected") && !$("btn-play-selected").disabled) {
        e.preventDefault();
        $("btn-play-selected").click();
      } else {
        const endBtn = $("btn-end-turn");
        if (endBtn && !endBtn.disabled) { e.preventDefault(); endBtn.click(); }
      }
    } else if (e.key === "e" || e.key === "E" || e.key === "у" || e.key === "У") {
      const endBtn = $("btn-end-turn");
      if (endBtn && !endBtn.disabled) { e.preventDefault(); endBtn.click(); }
    } else if (e.key === "u" || e.key === "U" || e.key === "г" || e.key === "Г" || e.key === "q" || e.key === "Q" || e.key === "й" || e.key === "Й") {
      const ultBtn = $("btn-ult");
      if (ultBtn && !ultBtn.disabled) { e.preventDefault(); ultBtn.click(); }
    }
  });
}

function triggerSceneLunge(selector, cls = "vfx-melee-lunge") {
  try {
    const el = document.querySelector(selector);
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    const cleanup = () => el.classList.remove(cls);
    el.addEventListener("animationend", cleanup, { once: true });
    setTimeout(cleanup, 320);
  } catch (_) {}
}

window.swapTeamHero = async function swapTeamHero(targetHero) {
  if (!state || !Array.isArray(state.teamRoster) || state.teamRoster.length < 2) return;
  if (!targetHero || targetHero === state.heroId) return;
  if (Array.isArray(state.injuredHeroes) && state.injuredHeroes.includes(targetHero)) return;
  ensureCombatCapture();
  if (COMBAT_CAPTURE && COMBAT_CAPTURE.serverBattle) {
    if (!(await beginServerAction({ type: "swap", hero: targetHero }))) return;
    if (typeof renderBattle === "function") renderBattle();
    return;
  }
  state.heroId = targetHero;
  if (typeof renderBattle === "function") renderBattle();
};

window.startSpecialBossBattle = function startSpecialBossBattle(bossDef, opts = {}) {
  if (!bossDef || !CONFIG) return;
  let heroId = opts.heroId || bossDef.hero_id || getActiveHeroId("story");
  if (heroId === "zhenya") heroId = "jenya";
  const rawRoster = opts.teamRoster || bossDef.team_roster || bossDef.team;
  let teamRoster = Array.isArray(rawRoster) ? rawRoster.map((h) => h === "zhenya" ? "jenya" : h) : null;
  if (heroId === "trio") {
    heroId = "jenya";
    if (!teamRoster) teamRoster = ["jenya", "artem", "ruslan"];
  }
  const heroObj = (CONFIG.heroes && CONFIG.heroes[heroId]) || CONFIG.hero;
  const baseCards = (typeof getHeroStarterDeck === "function"
    ? getHeroStarterDeck(heroId)
    : (typeof getDefaultStarterDeck === "function" ? getDefaultStarterDeck() : Object.keys(CONFIG.cards || {}).filter((k) => CONFIG.cards[k] && CONFIG.cards[k].starter))).slice(0, 10);
  const uniqCards = ((heroObj && heroObj.unique_cards) || []).map((u) => u && u.id).filter(Boolean).slice(0, 2);
  const ownedMap = (typeof META !== "undefined" && META && META.cards) || {};
  const legCard = Object.keys(CONFIG.cards || {}).find((k) => CONFIG.cards[k] && CONFIG.cards[k].rarity === "legendary" && ownedMap[k] > 0)
    || Object.keys(CONFIG.cards || {}).find((k) => CONFIG.cards[k] && CONFIG.cards[k].rarity === "legendary");
  const deckCards = [...baseCards, ...uniqCards, ...(legCard ? [legCard] : [])];
  const actId = opts.actId || (bossDef.act ? `act${bossDef.act}` : undefined);
  const diff = Math.max(0, Math.min(5, Number(opts.difficulty || 0)));
  window.HARDMODE_TIER = diff;
  const hmRow = typeof hardmodeTierRow === "function" ? hardmodeTierRow(diff) : null;
  const hmHp = (hmRow && hmRow.hp_mult) || 1;
  const hmDmg = (hmRow && hmRow.dmg_mult) || 1;
  const talentEnemyHp = 1 + Math.max(0, Math.min(0.4, Number(typeof T === "function" ? T("enemy_hp_mult") : 0) || 0));
  const maxHp = Math.max(10, Math.round(Math.max(1, Math.round((Number(bossDef.hp) || 200) * hmHp)) * talentEnemyHp));
  const closedCases = typeof getCaseProgress === "function" ? (getCaseProgress().closed || 0) : 0;
  const baseHp = (Number(heroObj.max_hp) || 84) + Math.round(Number(typeof T === "function" ? T("max_hp") : 0) || 0);
  const scaledHp = Math.round(baseHp * (1 + (Number(typeof T === "function" ? T("max_hp_pct") : 0) || 0)));
  const hMaxHp = scaledHp + Math.min(24, Math.max(0, closedCases) * 2) + Math.round(Number(typeof T === "function" ? T("archive_hp") : 0) || 0);
  const ePerTurn = Math.max(3, Number(heroObj.energy_per_turn) || 3);
  const startEnergy = ePerTurn + Math.round(Number(typeof T === "function" ? T("turn1_energy") : 0) || 0);
  const startBlock = Math.round(Number(typeof T === "function" ? T("turn_block") : 0) || 0);
  const activeAllies = Array.isArray(teamRoster) && teamRoster.length > 1
    ? teamRoster.filter((a) => a !== heroId).slice(0, 2)
    : (typeof getActiveAllies === "function" ? getActiveAllies(heroId) : ["liza", "rita"].filter((a) => a !== heroId));
  const allyStateObj = {};
  activeAllies.forEach((aid) => { allyStateObj[aid] = { cd: 0, uses: 0, charge: 0 }; });
  const scaledMoves = Array.isArray(bossDef.moves) ? bossDef.moves.map((m) => ({
    ...m,
    dmg: Number(m.dmg) > 0 ? Math.max(1, Math.round(Number(m.dmg) * hmDmg)) : 0,
  })) : [];
  const p2Cfg = bossDef.phase2 ? {
    ...bossDef.phase2,
    shield: Number(bossDef.phase2.shield) > 0 ? Math.round(Number(bossDef.phase2.shield) * hmHp) : 0,
  } : null;
  const startSummons = Array.isArray(bossDef.start_summons) ? bossDef.start_summons.map((s) => ({
    ...s,
    hp: Math.max(1, Math.round((Number(s.hp) || 10) * hmHp)),
    max_hp: Math.max(1, Math.round((Number(s.hp) || 10) * hmHp)),
    maxHp: Math.max(1, Math.round((Number(s.hp) || 10) * hmHp)),
    atk: Number(s.atk) > 0 ? Math.max(1, Math.round(Number(s.atk) * hmDmg)) : 0,
  })) : [];
  const hmMods = diff > 0
    ? (((CONFIG.hardmode && CONFIG.hardmode.modifiers) || []).filter((m) => Number(m.tier) <= diff).map((m) => ({ id: m.id, val: m.hook && m.hook.val, label: m.label || m.name, desc: m.desc })))
    : [];
  const defaultStageIdx = actId === "act2" ? 8 : actId === "act3" ? 9 : actId === "act4" ? 10 : 11;
  const stageIdx = Number.isFinite(Number(opts.stageIndex)) ? Math.max(0, Number(opts.stageIndex)) : defaultStageIdx;
  const bossMechs = [...(bossDef.mechanic ? [bossDef.mechanic] : []), ...hmMods];
  state = {
    mode: "story",
    actId,
    secretBossId: opts.secretBossId || undefined,
    soloMode: Boolean(opts.soloMode || bossDef.solo),
    teamRoster,
    injuredHeroes: [],
    difficulty: diff,
    heroId,
    activeAllies,
    stageIndex: stageIdx,
    waveIndex: 0,
    score: 0,
    actScore: 0,
    totalTurns: 0,
    totalDamage: 0,
    battleTurn: 1,
    runId: `sp-${Date.now().toString(36)}`,
    deck: deckCards.slice(),
    runRewardCards: [],
    cardLevels: Object.fromEntries(deckCards.map((cid) => [cid, typeof getCardLevel === "function" ? getCardLevel(cid) : 1])),
    items: [],
    hero: {
      hp: hMaxHp, maxHp: hMaxHp, energy: startEnergy, energyPerTurn: ePerTurn, maxEnergy: ePerTurn,
      block: startBlock, rage: 0, combo: 0, pohuism: 0,
      poison: 0, burn: 0, burnTurns: 0, weakTurns: 0, vulnerableTurns: 0, depressionTurns: 0,
      reflectTurns: 0, reflectPct: 0, healCut: false, cardTax: 0,
      energyPenaltyNext: 0, handPenaltyNext: 0, critBuffTurns: 0, critNextBonus: 0,
      berserkReady: false, passiveUsed: false,
      synergy: { toxic: 0, attack: 0, guard: 0, combo: 0 },
    },
    boss: {
      id: bossDef.id,
      name: bossDef.name,
      subtitle: bossDef.subtitle || "",
      avatar: bossDef.avatar || "/game/assets/chars/vlad1.webp",
      hp: maxHp, maxHp, max_hp: maxHp, block: 0, atk: 0, atkBonus: 0, tempAtkBonus: 0,
      stage: Math.max(1, Number(opts.stage) || (stageIdx + 1)),
      rating: Number(bossDef.rating) || 10,
      score_reward: Number(bossDef.score_reward) || (250 + (Number(bossDef.rating) || 10) * 25),
      isCreep: false,
      superStage: bossDef.id === "super_ex" ? 1 : 0,
      moves: scaledMoves,
      phase2Cfg: p2Cfg,
      mechanic: bossDef.mechanic || null,
      mechanics: bossMechs,
      startSummons: startSummons.map((s) => ({ ...s })),
      aftermath: bossDef.aftermath || null,
      moveIndex: 0,
    },
    enemySummons: startSummons.map((s) => ({ ...s })),
    summons: [],
    allies: allyStateObj,
    allyCharge: {},
    hand: [], drawPile: shuffle(deckCards.slice()), discardPile: [],
    cardCooldowns: {},
    turn: 1,
    busy: false,
  };
  // The encounter already owns its opening summons. Preserve them on first render.
  state._summonBossRef = state.boss;
  selectedHandIdx = null;
  previewingUlt = false;
  dealAnimationNeeded = true;
  applyEnemyInitialMechanics(state.boss, false);
  pickNextBossMove();
  drawCards(4);
  if (typeof ensureCombatCapture === "function") ensureCombatCapture();
  if (typeof showScreen === "function") showScreen("battle");
  renderBattle();
  if (bossDef.intro && Array.isArray(bossDef.intro.lines) && bossDef.intro.lines.length && typeof openStoryScene === "function") {
    openStoryScene(bossDef.intro, "В БОЙ!");
  }
};

function showPhase2Cutin(boss, p2) {
  if (typeof document === "undefined" || !document.body) return;
  if (prefersReducedMotion()) return;
  const old = document.getElementById("phase2-cutin-overlay");
  if (old) old.remove();
  const el = document.createElement("div");
  el.id = "phase2-cutin-overlay";
  el.className = "phase2-cutin-overlay";
  const art = (p2 && p2.art) || (boss && boss.avatar) || "/game/assets/card_back.jpg";
  const title = (p2 && p2.title) || "ЯРОСТЬ";
  const name = (boss && boss.name) || "БОСС";
  el.innerHTML = `
    <div class="phase2-cutin-card">
      <img class="phase2-cutin-art" src="${escHtml(art)}" onerror="this.src='/game/assets/card_back.jpg'" alt="" />
      <div class="phase2-cutin-text">
        <span class="phase2-cutin-kicker">${escHtml(p2?.kicker || "ФАЗА 2")}</span>
        <strong>${escHtml(name)}</strong>
        <span>${escHtml(title)}</span>
      </div>
    </div>
  `;
  document.body.appendChild(el);
  setTimeout(() => { if (el.parentNode) el.remove(); }, 1150);
}
