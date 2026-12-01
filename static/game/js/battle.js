// Module: battle.js
// Этап «FINAL VISUAL POLISH» Фаза 2: множитель визуальных таймингов (×2).
// Объявлен и здесь (идентичная функция в state_vfx.js), чтобы файл работал в одиночку в Node-VM тестах.
function T(key) {
  return Number(((META && META.talents && META.talents.computed_stats) || {})[key] || 0);
}

function maxDebuffTurns(n) {
  const cap = T("max_debuff_turns");
  return cap > 0 ? Math.min(n, cap) : n;
}

function debuffDur(n) {
  return n > 0 ? n + Math.round(T("debuff_duration")) : n;
}

// --- ДоТы (патч 2.1): Яд / Ожог / Мороз / Молния ---
const DOT_FROST_HEAL_MULT = 0.5; // мороз: лечение цели -50%
const DOT_FROST_WEAK = 0.25;     // мороз: Слабость, цель наносит -25% урона

// Ожог не стакается: держим большее значение, длительность — от него.
function burnTurnsFor(val) { return 2 + Math.floor(Math.max(0, Number(val) || 0) / 5); }
function applyBurn(target, val) {
  if (!target || !(Number(val) > 0)) return;
  const bonus = (state && target === state.boss) ? getItemEffect("burn_bonus") : 0;
  const best = Math.max(target.burn || 0, Math.round(Number(val)) + bonus);
  target.burn = best;
  target.burnTurns = burnTurnsFor(best);
}
function applyFrost(target, turns) {
  if (!target || !(Number(turns) > 0)) return;
  let t = Math.round(Number(turns));
  // хардмод: ДоТы на враге держатся на 1 ход меньше (мод ступени 8)
  if (state && target === state.boss && getBossMechVal(target, "hm_dot_shrug")) t = Math.max(0, t - 1);
  if (t > 0) {
    target.frostTurns = Math.max(target.frostTurns || 0, t);
    sfx("frost");
  }
}

function cardStunChance(base) {
  return Math.min(0.95, (Number(base) || 0) + T("stun_bonus"));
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
      state.drawPile = shuffle(state.discardPile);
      state.discardPile = [];
    }
    const cid = state.drawPile.pop();
    state.hand.push(cid);
    drawn.push(cid);
  }
  sortHandCards();
  return drawn;
}

function pickNextBossMove() {
  const b = state.boss;
  // хардмод: стартовые моды (щит/суммон) — сюжетка иначе их не применяет
  if (b) applyEnemyInitialMechanics(b, true);
  const moves = b.moves;
  if (!b.isCreep && b.id === "vova" && state.battleTurn <= 2) {
    b.nextMove = moves[0];
  } else if (!b.isCreep && b.id === "nikita" && state.battleTurn % 4 === 3) {
    b.nextMove = moves[2];
  } else {
    const m = moves[b.moveIndex % moves.length];
    b.moveIndex++;
    b.nextMove = m;
  }
}

function applyCritBuff(h, turns, pct = 0.2) {
  h.critBuffTurns = Math.max(h.critBuffTurns || 0, turns || 0);
  h.critBuffPct = Math.max(h.critBuffPct || 0, pct || 0.2);
}

// Временный бафф урона ГГ (+% на N ходов). +1 ход: текущий ход сгорает в endTurn.
function grantHeroDmgBuff(pct, turns) {
  const h = state && state.hero;
  if (!h || !(pct > 0)) return;
  h.heroDmgBuffPct = Math.max(h.heroDmgBuffPct || 0, pct);
  h.heroDmgBuffTurns = Math.max(h.heroDmgBuffTurns || 0, (Number(turns) || 0) + 1);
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
  if (state && (state.heroId || "tanya") === "jenya") chance += 0.15;
  chance += extraCrit;
  // Мировой рейд: кап 60% (кап рулетки A2), соло-архив не ограничиваем.
  const critCap = (state && state.mode === "raid" && state.raid && !state.raid.isSolo) ? 0.60 : 1.0;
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

// Card category ("type") -> category synergy bucket.
const SYNERGY_CAT_MAP = {
  toxic: "toxic",
  control: "toxic",
  debuff: "toxic",
  attack: "attack",
  defense: "guard",
  guard: "guard",
  support: "guard",
  heal: "guard",
  tactic: "combo",
  skill: "combo",
  summon: "combo"
};

function getCardSynergyCategory(cardId) {
  const def = (typeof findCardDef === "function") ? findCardDef(cardId) : ((CONFIG && CONFIG.cards && CONFIG.cards[cardId]) || null);
  const type = def && def.type;
  if (!type) return null;
  return SYNERGY_CAT_MAP[type] || type;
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
    reduceAllAllyCooldowns(1);
    const liveSummons = ensureSummons().filter((s) => s.hp > 0);
    liveSummons.forEach((s) => { s.atk += 2; s.hp += 4; s.max_hp += 4; });
    if (!liveSummons.length) addHeroBlock(4);
    spawnFloat("hero-float-layer", "РЕЗЕРВ +1К!", "crit");
    playAnimeFX("energy", "hero-float-layer", { label: "РЕЗЕРВ!", color: "#7cc9ff" });
    sfx("energy");
    logMsg(`СИНЕРГИЯ «РЕЗЕРВ И КОМБО»! +1 карта, -1 КД напарницам${liveSummons.length ? " и +2/+4 суммонам" : " и +4 Щита"}!`);
  }
}

// --- Pair synergies (spec 5.4) ---

function getSynergyPair(cardA, cardB) {
  if (!cardA || !cardB || cardA === cardB) return null;
  const list = (CONFIG && Array.isArray(CONFIG.synergies)) ? CONFIG.synergies : [];
  return list.find((s) => (s.a === cardA && s.b === cardB) || (s.a === cardB && s.b === cardA)) || null;
}

// --- Items / relics (run-scoped passives, spec 6.1) ---

function getItemEffect(key) {
  const items = (CONFIG && Array.isArray(CONFIG.items)) ? CONFIG.items : [];
  const owned = (state && Array.isArray(state.items)) ? state.items : [];
  let total = 0;
  let obj = null;
  owned.forEach((entry) => {
    if (!entry) return;
    const def = (typeof entry === "string") ? items.find((it) => it && it.id === entry) : entry;
    if (!def) return;
    const eff = def.effects || def.bonus || def.stats || def;
    const val = eff ? eff[key] : undefined;
    if (typeof val === "number") total += val;
    else if (val && typeof val === "object") obj = obj || val;
  });
  if (obj) return obj;
  const itemPower = T("item_power_pct");
  if (!itemPower || !total) return total;
  const scaled = total * (1 + itemPower);
  return Math.abs(total) >= 1 ? Math.round(scaled) : scaled;
}

function reduceCooldownMap(ids, n) {
  if (!n || !state || !state.cardCooldowns) return;
  (ids || []).forEach((cid) => {
    const cur = state.cardCooldowns[cid];
    if (!cur || cur <= 0) return;
    const next = cur - n;
    if (next <= 0) delete state.cardCooldowns[cid];
    else state.cardCooldowns[cid] = next;
  });
}

function reduceHandCooldowns(n) { reduceCooldownMap(state && state.hand, n); }

function reduceAllCardCooldowns(n) {
  reduceCooldownMap(state && state.cardCooldowns ? Object.keys(state.cardCooldowns) : [], n);
}

function reduceAllyCooldowns(n) {
  if (!n || !state || !state.allies) return;
  Object.values(state.allies).forEach((al) => {
    if (al.cd > 0) al.cd = Math.max(0, al.cd - n);
  });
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
    if (!hasHm || b._hmStartRef === b.mechanics) return;
    b._hmStartRef = b.mechanics;
  } else {
    if (b._initMechApplied) return;
    b._initMechApplied = true;
  }
  const hmDone = b._hmStartRef === b.mechanics; // hm-моды этой фазы уже применены
  b.mechanics.forEach((mc) => {
    if (!mc || !mc.id) return;
    const isHm = mc.id === "hm_start_shield" || mc.id === "hm_summon";
    if (hardmodeOnly && !isHm) return;
    if (!hardmodeOnly && isHm && hmDone) return;
    if (mc.id === "p1_start_shield") {
      if (!bossBuffsBanned(b)) b.block += Number(mc.val) || 0;
    } else if (mc.id === "s2_red_line_summon") {
      spawnEnemySummon({ id: "red_line_report", name: "Красная строчка отчёта", atk: 0, hp: 18, tags: { taunt: 1, dmg_shield: Number(mc.val) || 0.4 } });
    } else if (mc.id === "summon_taunt") {
      spawnEnemySummon({ id: "kvd_note", name: "Справка из КВД", atk: 0, hp: Number(mc.val) || 16, tags: { taunt: 1 } });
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
    state.hero.energy = Math.max(0, state.hero.energy - Math.max(1, Math.round(Number(drain))));
    spawnFloat("hero-float-layer", `-${Math.max(1, Math.round(Number(drain)))} ОД`, "dmg");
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
    const sumArt = `/game/assets/summons/sum_${s.id}.png`;
    const portHtml = `<img class="summon-portrait-img" src="${escHtml(sumArt)}" onerror="this.outerHTML='<span class=\\'summon-portrait\\'>${escHtml(glyph)}</span>'" alt="" />`;
    return `<div class="summon-chip${enemy ? " is-enemy" : ""}${taunt ? " is-taunt" : ""}">${portHtml}${taunt ? `<span class="summon-shield" title="Таунт">${ico("shield", "px-ico-sm")}</span>` : ""}<span class="summon-name">${escHtml(s.name)}</span><span class="summon-stats">${s.atk}/${Math.max(0, s.hp)}</span><span class="summon-tags">${tags.join(" · ")}</span></div>`;
  };
  bar.innerHTML = player.map((s) => chip(s, false)).join("") + enemies.map((s) => chip(s, true)).join("");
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
    if (Math.random() < chance) {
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
  if (bonus.atk_strip) { b.atkBonus = Math.max(0, (b.atkBonus || 0) - num(bonus.atk_strip)); parts.push(`-${num(bonus.atk_strip)} АТК`); }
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
  if (!b || b.isCreep || b.phase2 || b.hp <= 0) return;
  const p2 = b.phase2Cfg;
  if (!p2 || b.hp > b.max_hp * (p2.threshold || 0.5)) return;

  b.phase2 = true;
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

  sfx("bossBuff");
  sfx("setMusicMood", "phase2");
  playAnimeFX("boss_charge", "boss-float-layer", { label: `ФАЗА 2: ${p2.title || "ЯРОСТЬ"}!`, color: "#ff4733" });
  flashScreenOverlay("anime-speedlines", 620);
  flashScreenOverlay("anime-impact-flash", 240);
  shakeBoss();
  logMsg(`ФАЗА 2 — ${b.name} «${p2.title}»: ${p2.desc}`);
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

// Снимает ровно один дебафф ГГ: Яд → Ожог → Уязвимость → Депрессия → Лечение → Налог.
function cleanseOneDebuff(h) {
  const keys = ["poison", "burn", "frostTurns", "vulnerableTurns", "depressionTurns", "healCut", "cardTax"];
  for (const k of keys) {
    if (!h[k]) continue;
    h[k] = (k === "healCut") ? false : 0;
    grantCleanseBlock();
    return true;
  }
  return false;
}

function applyBossPoison(stacks) {
  const hid = (state && state.heroId) || "tanya";
  const b = state.boss;
  b.poison += Math.max(0, stacks) + (hid === "liza" ? 2 : 0) + getItemEffect("poison_bonus") + T("bonus_poison");
  const instant = T("poison_instant_tick");
  if (instant > 0 && b.poison > 0) {
    // direct:false — тик не должен повторно триггерить on-hit эффекты (и сам себя).
    dealDamageToBoss(Math.max(1, Math.round(b.poison * instant)), { pierce: true, direct: false, canCrit: false });
  }
}

// Тик Яда: сквозь щит/броню; стаки сгорают половиной (1 → 0).
function dotPoisonTick(target = state.boss, { decay = true } = {}) {
  if (!target || !(target.poison > 0)) return 0;
  const mult = target === state.boss ? (1 + T("poison_pct")) : 1;
  let dmg = Math.max(1, Math.round(target.poison * mult));
  // хардмод: ДоТы по врагу −25%, округление вверх (мод ступени 8)
  if (target === state.boss && getBossMechVal(target, "hm_dot_shrug")) dmg = Math.max(1, Math.ceil(dmg * 0.75));
  if (target === state.boss) applyBossDamageAndSync(target, dmg, { cardName: "Яд" });
  else target.hp = Math.max(0, target.hp - dmg);
  if (decay) {
    const next = Math.ceil(target.poison / 2);
    target.poison = next > 1 ? next : 0;
  }
  return dmg;
}

// Тик Ожога: сначала выжигает щит, остаток — в HP; длительность тикает.
function dotBurnTick(target = state.boss, { tickDown = true } = {}) {
  if (!target || !(target.burn > 0) || !(target.burnTurns > 0)) return 0;
  let dmg = Math.round(target.burn);
  // хардмод: ДоТы по врагу −25%, округление вверх (мод ступени 8)
  if (target === state.boss && getBossMechVal(target, "hm_dot_shrug")) dmg = Math.max(1, Math.ceil(dmg * 0.75));
  const absorbed = Math.min(target.block || 0, dmg);
  target.block = Math.max(0, (target.block || 0) - absorbed);
  const toHp = dmg - absorbed;
  if (toHp > 0) {
    if (target === state.boss) applyBossDamageAndSync(target, toHp, { cardName: "Ожог" });
    else target.hp = Math.max(0, target.hp - toHp);
  }
  if (tickDown && !getItemEffect("burn_persist")) target.burnTurns = Math.max(0, target.burnTurns - 1);
  if (target.burnTurns <= 0) { target.burn = 0; target.burnTurns = 0; }
  return dmg;
}

// Молния: мгновенный разряд по врагу и всем его суммонам; +1 урона сквозь щит
// за каждую ед. щита врага (щит при этом не расходуется).
function applyLightning(dmg) {
  if (!state || !state.boss) return 0;
  const b = state.boss;
  const hit = Math.max(1, Math.round(dmg));
  const bonus = Math.max(0, Math.round(b.block || 0));
  const dealt = dealDamageToBoss(hit + bonus, { pierce: true, direct: false, canCrit: false });
  ensureEnemySummons().slice().forEach((s) => {
    if (s.hp <= 0) return;
    s.hp -= hit;
    if (s.hp <= 0) {
      enemySummonDeath(s);
      const i = ensureEnemySummons().indexOf(s);
      if (i >= 0) ensureEnemySummons().splice(i, 1);
    }
  });
  renderSummons();
  window.GameStateVFX?.onDotFlash?.("lightning", dealt);
  return dealt;
}

function applyLightningToHero(dmg) {
  if (!state || !state.hero) return 0;
  const h = state.hero;
  const hit = Math.max(0, Math.round(dmg));
  const bonus = Math.max(0, Math.round(h.block || 0));
  const dealt = dealDamageToHero(hit + bonus, { pierce: true });
  ensureSummons().slice().forEach((s) => {
    if (s.hp <= 0) return;
    s.hp -= Math.max(1, hit);
    if (s.hp <= 0) summonDeath(s);
  });
  renderSummons();
  window.GameStateVFX?.onDotFlash?.("lightning", dealt);
  return dealt;
}

function tryArtemCounter(applyDebuffFn) {
  if (state && state.hero && state.hero.debuffImmuneTurns > 0) {
    spawnFloat("hero-float-layer", "ИММУНИТЕТ", "shield");
    return;
  }
  if (Math.random() < Math.min(1, T("debuff_resist"))) {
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
  if (hid === "artem" && Math.random() < pohuiChance) {
    state.hero.pohuism = (state.hero.pohuism || 0) + 1;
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
  if (direct && rawDmg > 0) {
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
    isCrit = Math.random() < getHeroCritChance(extraCrit, false);
    h.critNextBonus = 0;
    if (isCrit) {
      dmg = Math.round(dmg * critMult);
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
  dmg = Math.max(1, dmg);

  if (direct && T("shield_bash_pct")) {
    dmg += Math.round(h.block * T("shield_bash_pct"));
  }

  const wasBlock = b.block;
  let actualDmg = dmg;
  if (!pierce && b.block > 0) {
    const armorPen = Math.max(0, Math.min(1, T("armor_pen")));
    const absorbed = Math.min(Math.floor(b.block * (1 - armorPen)), dmg);
    b.block -= absorbed;
    actualDmg -= absorbed;
    if (state._dmgTally) state._dmgTally.blocked = (state._dmgTally.blocked || 0) + absorbed;
  }
  applyBossDamageAndSync(b, actualDmg, { isCrit, isUlt: activeAttackLabel === "УЛЬТА", cardName: activeAttackLabel });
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

  const floatLabel = actualDmg > 0 ? (isCrit ? `-${actualDmg} КРИТ!` : `-${actualDmg}`) : "БЛОК!";
  spawnFloat("boss-float-layer", floatLabel, isCrit || actualDmg >= 20 ? "crit" : "dmg");
  if (isCrit && actualDmg > 0) maybeSpawnEnemyBark(b, 0.28);
  triggerAnim($("hero-portrait-box"), "anime-hero-dash");
  shakeBoss();
  if (isCrit || actualDmg >= 18) {
    playAnimeFX(isCrit ? "crit" : "heavy", "boss-float-layer", { label: isCrit ? `КРИТ x${critMult}!` : "МОЩНО!", color: isCrit ? "#ffcf5c" : "#ff4733" });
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
    playAnimeFX("heavy", "boss-float-layer", { label: "ЩИТ СЛОМАН!", color: "#ffcf5c" });
    flashScreenOverlay("anime-impact-flash", 220);
    sfx("heavyHit");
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
  if (h.vulnerableTurns > 0) dmg = Math.round(dmg * 1.25);
  dmg = Math.max(0, dmg);

  // «АБСОЛЮТНЫЙ ПОХУИЗМ»: следующий ход врага бьёт команду на −50%.
  if ((state.teamDamageReductionNext || 0) > 0 && dmg > 0) {
    dmg = Math.round(dmg * (1 - state.teamDamageReductionNext));
  }

  // Уклонение (карта «Уволиться по-тихому»)
  if (h.evadeTurns > 0 && dmg > 0 && Math.random() < 0.70) {
    sfx("evade");
    spawnFloat("hero-float-layer", "УКЛОН!", "shield");
    playAnimeFX("parry", "hero-float-layer", { label: "70% УКЛОН!", color: "#7cc9ff" });
    logMsg(`${b.name} промахнулся — уклонение!`);
    return 0;
  }

  // Пассивное уклонение Жени («Плюшевый капюшон»)
  if (dmg > 0 && T("evade_chance") > 0 && Math.random() < T("evade_chance")) {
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
  if (h.hp > 0 && h.hp <= 26 && !h.passiveUsed) {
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

function playHandCard(idx) {
  if (state.busy) return;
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

  state.hero.energy -= cost;
  state.hero.cardTax = 0;
  if (T("cost2_discount") && card.cost >= 2) state.cost2DiscountUsed = true;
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
    if (cdIds.length) reduceCooldownMap([cdIds[Math.floor(Math.random() * cdIds.length)]], startCdReduce);
  }
  state.hand.splice(idx, 1);
  if (state.lockedCardIdx > idx) state.lockedCardIdx--;
  else if (state.lockedCardIdx === idx) state.lockedCardIdx = -1;
  if (!card.exhaust) state.discardPile.push(cardId);
  selectedHandIdx = null;
  previewingUlt = false;

  const b = state.boss;
  const h = state.hero;
  const prevRage = h.rage || 0;
  h.rage = Math.min(100, prevRage + 3);
  h.combo = (h.combo || 0) + 1;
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
      const sr = Math.random() < cardStunChance(st.stun ?? 0.25) ? stunBossOrPure6(b, "СТАН!") : null;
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
      if (h.poison || h.burn || h.vulnerableTurns || h.depressionTurns || h.healCut) grantCleanseBlock();
      h.poison = 0;
      h.burn = 0;
      h.vulnerableTurns = 0;
      h.depressionTurns = 0;
      h.healCut = false;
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
      const sr = Math.random() < cardStunChance(st.stun ?? 0.3) ? stunBossOrPure6(b, "СТАН!") : null;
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
      if (st.atk_strip) { b.atkBonus = Math.max(0, (b.atkBonus || 0) - st.atk_strip); parts.push(`-${st.atk_strip} АТК`); }
      if (st.atk_strip_total) { b.atkBonus = 0; parts.push("АТК врага обнулена"); }
      if (st.energy_if_debuff && ((b.poison || 0) > 0 || (b.burn || 0) > 0 || (b.vulnTurns || 0) > 0 || (b.weakTurns || 0) > 0 || (b.depressionTurns || 0) > 0 || (b.penalty || 0) > 0)) {
        h.energy += st.energy_if_debuff; parts.push(`+${st.energy_if_debuff} ОД (дебафф)`);
      }
      if (st.penalty) { const fine = applyFine(st.penalty); b.penalty = (b.penalty || 0) + fine; parts.push(`+${fine} Штраф`); }
      if (st.stun) {
        const chance = Number(st.stun) >= 1 ? 1 : cardStunChance(st.stun);
        if (Math.random() < chance) {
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
      if (st.summon) { spawnSummon(st.summon); parts.push("призыв"); }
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
  return slot.length ? slot[Math.floor(Math.random() * slot.length)] : null;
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
    if (cancelled) return;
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
    if (!cancelled) onDone();
  };
  const host = window.GameStateVFX;
  if (!host || typeof host.playUltScene !== "function" || (typeof prefersReducedMotion === "function" && prefersReducedMotion())) {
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
  overlay.classList.remove("hidden");
  triggerAnim(overlay, "ult-overlay");
  triggerAnim($("app"), "ult-quake");
  triggerAnim($("boss-portrait-box"), "ult-boss-hit");
  triggerAnim($("hero-portrait-box"), "flash-shield");
  triggerAnim($("hero-stats-box"), "flash-shield");
  clearTimeout(overlay._hideTimer);
  overlay._hideTimer = setTimeout(() => overlay.classList.add("hidden"), VIS(1150));
}

function triggerUlt() {
  if (!state || state.busy) return;
  if (state.hero.rage < 100) {
    const ultInfo = getUltInfo();
    window.GameSFX.click();
    showUltPreview();
    logMsg(`Ярость: ${state.hero.rage}%/100%. Нужно 100% для «${ultInfo.name}»!`);
    return;
  }
  const ult = getUltInfo();
  selectedHandIdx = null;
  previewingUlt = false;
  state.hero.rage = 0;
  if (state.mode === "raid" && state.raid && !state.boss.isKent && (state.raid.ritaUses || 0) >= 5) {
    const su = CONFIG.raid_event.secret_ult;
    state.raid.ritaUses = 0;
    const mult = (1 + ((state.raid.bonuses && state.raid.bonuses.ult_mult) || 0)) * (state.boss.phaseNum === 5 ? 1.25 : 1) * (1 + T("atk_pct") + T("combo_atk_pct") * Math.max(0, (state.hero.combo || 0) - 1));
    activeAttackLabel = "УЛЬТА";
    const dealt = dealDamageToBoss(Math.round(su.dmg * mult), { pierce: true, direct: false, applyDepression: false });
    activeAttackLabel = "";
    addHeroBlock(su.block);
    const sr = stunBossOrPure6(state.boss, "СТАН!");
    sfx("allyUlt");
    spawnSticker("boss-float-layer", "СТРАПОНЕССА!", "rita");
    const sov = $("secret-ult-overlay");
    if (sov) {
      sov.classList.remove("hidden");
      setTimeout(() => sov.classList.add("hidden"), VIS(su.duration_ms || 5000));
    }
    logMsg(`СЕКРЕТНЫЙ ПРИЁМ «${su.name}»! -${dealt + sr.dmg} чистого урона, +${su.block} Щита!`);
    if (!checkBattleOutcome(VIS(1200))) {
      renderBattle();
      syncRaidToServer(false);
    }
    return;
  }
  const hid = state.heroId || "tanya";
  const isHighScum = !state.boss.isCreep && state.boss.rating >= 8;
  const dmgBase = (isHighScum && ult.dmg_high) ? ult.dmg_high : (ult.dmg != null ? ult.dmg : 28);
  const tStats = (META && META.talents && META.talents.computed_stats) || {};
  const raidMult = (state.mode === "raid" && state.raid && state.raid.bonuses)
    ? ((1 + (state.raid.bonuses.ult_mult || 0)) * (state.boss.phaseNum === 5 ? 1.25 : 1))
    : 1;
  const ultMult = raidMult * (1 + (tStats.ult_mult || 0)) * (1 + T("atk_pct") + T("combo_atk_pct") * Math.max(0, (state.hero.combo || 0) - 1)
    + (state.hero.heroDmgBuffTurns > 0 ? (state.hero.heroDmgBuffPct || 0) : 0));
  let dealtTotal = 0;
  let extraLog = "";
  const applied = [];
  let jenyaStage = null;
  let ultStage = null;
  activeAttackLabel = "УЛЬТА";
  const b = state.boss;
  const h = state.hero;

  if (hid === "tanya" && ult.hits > 1) {
    // 4 нарастающих удара 9/12/15/18, каждый независимо роллит 33% эффекта.
    const chance = T("ult_debuff_chance") || ult.effect_chance || 0.33;
    const fxPool = ["stun", "burn", "vuln", "shred"];
    const hitList = [];
    let anyCrit = false;
    for (let i = 0; i < ult.hits; i++) {
      const perHit = Math.max(1, Math.round(((Number(ult.dmg) || 9) + i * 3) * ultMult));
      let hitDmg = dealDamageToBoss(perHit, { pierce: true, direct: false, applyDepression: false });
      if (state._lastHitCrit) anyCrit = true;
      const hitFx = [];
      if (Math.random() < chance) {
        const pick = fxPool[Math.floor(Math.random() * fxPool.length)];
        if (pick === "stun") {
          const sr = stunBossOrPure6(b, "СТАН!");
          if (sr.applied) { applied.push("Стан"); hitFx.push("СТАН"); }
          else if (sr.dmg) { hitDmg += sr.dmg; applied.push(`Стан→+${sr.dmg}`); hitFx.push(`СТАН→+${sr.dmg}`); }
        }
        else if (pick === "burn") { applyBurn(b, 4); applied.push("Ожог+4"); hitFx.push("ОЖОГ+4"); }
        else if (pick === "vuln") { b.vulnTurns = Math.max(b.vulnTurns || 0, debuffDur(2)); applied.push("Уязвимость"); hitFx.push("УЯЗВ."); }
        else {
          b.block = Math.floor((b.block || 0) * 0.5);
          b.atkBonus = Math.max(-4, (b.atkBonus || 0) - 3);
          applied.push("Раскол Щита");
          hitFx.push("РАСКОЛ");
        }
      }
      dealtTotal += hitDmg;
      hitList.push({ dmg: hitDmg, fx: hitFx.join(" ") });
    }
    if (anyCrit && T("ult_bonus_hit_on_crit") > 0 && b.hp > 0) {
      const perHit5 = Math.max(1, Math.round(((Number(ult.dmg) || 9) + ult.hits * 3) * ultMult));
      const hit5 = dealDamageToBoss(perHit5, { pierce: true, direct: false, applyDepression: false });
      dealtTotal += hit5;
      applied.push("5-й удар стулом");
      hitList.push({ dmg: hit5, fx: "5-Й УДАР!" });
    }
    ultStage = { kind: "tanya", hits: hitList, total: dealtTotal };
    extraLog = applied.length ? ` · Эффекты: ${applied.join(", ")}` : "";
  } else if (hid === "rita") {
    // Доминирование: Стан + кража Щита и всего усиления АТК на ГГ до конца боя.
    const stolenShield = Math.max(0, b.block || 0);
    const atkPool = (b.atkBonus || 0) + (b.tempAtkBonus || 0);
    const stolenAtk = Math.max(0, atkPool);
    b.block = 0;
    if (atkPool > 0) { b.atkBonus = 0; b.tempAtkBonus = 0; } // отрицательный АТК (Раскол) — дебафф, не крадём
    if (stolenShield > 0) { addHeroBlock(stolenShield); applied.push(`Щит +${stolenShield}`); }
    if (stolenAtk > 0) { h.atkTransfer = (h.atkTransfer || 0) + stolenAtk; applied.push(`АТК +${stolenAtk}`); }
    if (T("ult_pierce_all") > 0) {
      const pierceRaw = Math.max(1, Math.round((stolenShield > 0 ? Math.max(10, Math.round(stolenShield * 0.5)) : 18) * ultMult));
      const pDmg = dealDamageToBoss(pierceRaw, { pierce: true, direct: false, applyDepression: false });
      dealtTotal += pDmg;
      applied.push(`Пробой ${pDmg}`);
    }
    const sr = stunBossOrPure6(b, "СТАН!");
    if (sr.applied) applied.push("Стан");
    else if (sr.dmg) { dealtTotal += sr.dmg; applied.push(`Стан→+${sr.dmg}`); }
    const comp = !stolenShield && !stolenAtk;
    if (comp) {
      grantHeroDmgBuff(ult.comp_pct || 0.15, ult.comp_turns || 2);
      applied.push(`+${Math.round((ult.comp_pct || 0.15) * 100)}% урона (${ult.comp_turns || 2} х.)`);
    }
    ultStage = {
      kind: "rita", shield: stolenShield, atk: stolenAtk,
      stun: sr.applied, pure: sr.dmg,
      comp: comp ? Math.round((ult.comp_pct || 0.15) * 100) : 0, compTurns: ult.comp_turns || 2,
    };
    const sov = $("secret-ult-overlay");
    if (sov) { sov.classList.remove("hidden"); setTimeout(() => sov.classList.add("hidden"), VIS(2200)); }
    extraLog = ` · ${applied.join(", ")}`;
  } else if (hid === "liza") {
    // Счёт на оплату: 50% текущего Щита врага (Щит обнуляется), хил 50% нанесённого.
    const shield = Math.max(0, b.block || 0);
    b.block = 0;
    const raw = shield > 0 ? Math.round(shield * (ult.dmg_shield_pct || 0.5)) : (ult.no_shield_dmg || 18);
    dealtTotal = dealDamageToBoss(Math.max(1, raw), { pierce: true, direct: false, applyDepression: false });
    const healed = healHero(Math.round(dealtTotal * (ult.heal_pct || 0.5)));
    ultStage = { kind: "liza", shield, dealt: dealtTotal, healed, noShield: !(shield > 0) };
    applied.push(`Счёт: ${dealtTotal}`, `+${healed} HP`);
    extraLog = ` · Счёт на оплату: ${dealtTotal} урона, +${healed} HP${shield > 0 ? ` (Щит ${shield} обнулён)` : " (без Щита — базовая ставка)"}`;
  } else if (hid === "artem") {
    // Полный игнор следующего хода врага + +50% урона в свой следующий ход.
    h.skipEnemyTurn = ult.skip_enemy_turn || 1;
    grantHeroDmgBuff(ult.dmg_buff_pct || 0.5, ult.dmg_buff_turns || 1);
    ultStage = { kind: "artem", cut: Math.round((ult.dmg_buff_pct || 0.5) * 100), skip: h.skipEnemyTurn };
    applied.push("Ход врага пропущен", `+${Math.round((ult.dmg_buff_pct || 0.5) * 100)}% урона (${ult.dmg_buff_turns || 1} х.)`);
    extraLog = ` · ${applied.join(", ")}`;
  } else if (hid === "jenya") {
    // 3 независимых барабана, каждый применяется сразу; джекпот — все три совпали.
    const totalBefore = state.totalDamage || 0;
    const rolls = [];
    const outcomes = [];
    for (let i = 0; i < 3; i++) {
      const pick = jenyaRollDrum(ult);
      rolls.push(pick);
      const res = jenyaApplyDrum(pick);
      if (res) {
        applied.push(res.log);
        outcomes.push({ sym: res.sym, plate: res.plate, pop: res.pop });
      }
    }
    const jackpot = !!(rolls[0] && rolls[1] && rolls[2] && rolls[0].id === rolls[1].id && rolls[0].id === rolls[2].id);
    if (jackpot) applied.push("ДЖЕКПОТ ×3");
    extraLog = ` · Барабаны: ${applied.join(", ")}`;
    jenyaStage = { outcomes, jackpot, dealt: Math.max(0, (state.totalDamage || 0) - totalBefore) };
  } else if (hid === "ruslan") {
    // Штраф по статье: 3 хода по 5% макс. HP врага сквозь Щит, ГГ +3 HP за тик.
    b.fineTurns = ult.fine_turns || 3;
    b.finePct = ult.fine_pct || 0.05;
    b.fineHeal = ult.fine_heal || 3;
    ultStage = { kind: "ruslan", pct: Math.round(b.finePct * 100), turns: b.fineTurns, heal: b.fineHeal };
    applied.push(`Штраф по статье (${b.fineTurns} х.)`);
    extraLog = ` · Штраф по статье: ${Math.round(b.finePct * 100)}% макс. HP врага за ход, +${b.fineHeal} HP ГГ`;
  } else {
    let dmg = Math.round(dmgBase * ultMult);
    if (ult.crit && ult.crit >= 1.0) dmg = Math.round(dmg * 1.75);
    dealtTotal = dmg > 0 ? dealDamageToBoss(dmg, { pierce: true, direct: false, applyDepression: false }) : 0;
    if (ult.poison) { applyBossPoison(ult.poison); applied.push(`Яд+${ult.poison}`); }
    if (ult.weak) { b.weakTurns = Math.max(b.weakTurns || 0, debuffDur(ult.weak)); applied.push("Слабость"); }
    if (ult.vuln) { b.vulnTurns = Math.max(b.vulnTurns || 0, debuffDur(ult.vuln)); applied.push("Уязвимость"); }
  }
  if (applied.length && !jenyaStage) window.GameStateVFX?.onUltApplied?.(applied);
  activeAttackLabel = "";
  if (T("cleanse_on_ult") > 0) {
    state.hero.poison = 0;
    state.hero.burn = 0;
    state.hero.burnTurns = 0;
    state.hero.vulnerableTurns = 0;
    state.hero.depressionTurns = 0;
    state.hero.healCut = false;
  }
  if (T("rage_mult") !== 0 && state.hero.rage > 0) {
    state.hero.rage = Math.max(0, Math.min(100, Math.round(state.hero.rage * (1 + T("rage_mult")))));
  }
  if (ult.block) addHeroBlock(ult.block);
  if (jenyaStage) {
    // Сцена автомата сама показывает результат и возвращает бой (лог/float/render — по её завершении).
    showJenyaSlotScene(jenyaStage, applied, ult);
    if (T("ult_refund_energy") > 0) state.hero.energy += T("ult_refund_energy");
    return;
  }
  if (hid === "artem" && state.boss && state.boss.id === "sonya_boss" && state.boss.phaseNum === 5 && getBossMechVal(state.boss, "s5_sonya_vuln") !== null) {
    state.boss.nextDmgMult = Number(getBossMechVal(state.boss, "s5_sonya_vuln")) || 1.5;
    spawnFloat("boss-float-layer", "×1.5 УЯЗВ.", "crit");
    playAnimeFX("stun", "boss-float-layer", { label: "ИСТЕРИКА!", color: "#ffcf5c" });
    const sr = stunBossOrPure6(state.boss, "СТАН!");
    logMsg(`Соня в истерике: следующая Ульта ×1.5${sr.applied ? " и стан на 1 ход" : sr.dmg ? " (повтор стана: +6 чистого)" : ""}!`);
  }
  const ultRefund = T("ult_refund_energy");
  if (ultRefund > 0) state.hero.energy += ultRefund;
  const finish = () => {
    showUltFx(dealtTotal, true); // старый баннер не перекрывает сцену; текст/таймер сохранены
    playAnimeFX("heavy", "boss-float-layer", { label: "УЛЬТА!" });
    if (dealtTotal > 0) spawnFloat("boss-float-layer", `-${dealtTotal} УЛЬТА!`, "crit");
    sfx("ult");
    logMsg(`УЛЬТА «${ult.name}»! ${dealtTotal > 0 ? `-${dealtTotal} ур.` : "эффект"}${ult.block ? `, +${ult.block} Щит` : ""}${extraLog}!`);
    if (!checkBattleOutcome(VIS(1150))) {
      renderBattle();
      saveRunProgress();
    }
  };
  if (ultStage) {
    // Постановочная сцена: механика уже применена, она только показывает факт и держит busy.
    showHeroUltScene(ultStage, ult, finish);
    return;
  }
  finish();
}

function getAllyEffectiveKit(allyId) {
  const ally = (CONFIG && CONFIG.allies && CONFIG.allies[allyId]) || {};
  const metaAlly = (META && META.allies && META.allies[allyId]) || { level: 1 };
  const lv = Math.max(1, Math.min(10, metaAlly.level || 1));
  const unlockedCount = Math.min((ally.skills || []).length, Math.min(4, lv));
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
  const usesTxt = previewOnly
    ? `Ур.${kit.lv} · Скиллы и условия`
    : (al.ultReady ? "УЛЬТА ГОТОВА!" : `Ур.${kit.lv} · Заряд: ${al.uses || 0}/3`);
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
        : `УЛЬТА (Ур.${kit.ultLv} · Заряд ${al.uses || 0}/3 применений в бою)`;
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
    btn.disabled = previewOnly || !isUnlocked || al.cd > 0;
    const suffix = !isUnlocked
      ? ` [ЗАКРЫТО · Ур. ${reqLv} напарника]`
      : ` [Ур.${slv}]${!previewOnly && al.cd > 0 ? ` (КД: ${al.cd} х.)` : ""}`;
    btn.innerHTML = `
      <img class="ally-skill-art" src="${sk.art}" onerror="this.src='/game/assets/card_back.jpg'" alt="${escHtml(sk.name)}" />
      <div class="ally-skill-text">
        <strong>${escHtml(sk.name)}${suffix}</strong>
        <span>${escHtml(sk.desc)}</span>
      </div>
    `;
    const canClick = !previewOnly && isUnlocked && al.cd <= 0;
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

function executeAllySkill(allyId, skillId) {
  $("modal-ally").classList.add("hidden");
  previewingUlt = false;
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
    const pool = u.team_buffs || [];
    const pick = pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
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
    if (skillId === "liza_shield") {
      const blk = sk.block ?? 11;
      const dmgVal = sk.dmg ?? 5;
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
      const dmgVal = sk.dmg ?? 7;
      const dealt = dealDamageToBoss(dmgVal, { pierce: true, direct: false, applyDepression: false });
      sfx("ally", "liza");
      sfx("debuff");
      playAnimeFX("debuff", "boss-float-layer", { label: "ТАБЛИЧКА!", color: "#ffd24d" });
      cutinTitle = "Где табличка?!";
      cutinEffect = `Сняла броню/ярость, -${dealt} HP и -35% АТК!${ultNote}`;
      msg = `Лиза: «Где табличка?! А минусы будут?!» (снята броня/ярость, -${dealt} HP, враг ослаблен)${ultNote}`;
    } else if (skillId === "rita_bat") {
      const base = (!b.isCreep && b.rating >= 8) ? (sk.dmg_high ?? 21) : (sk.dmg ?? 15);
      const dealt = dealDamageToBoss(base, { pierce: true, direct: false, applyDepression: false });
      b.weakTurns = Math.max(b.weakTurns, 2);
      sfx("ally", "rita");
      sfx("heavyHit");
      playAnimeFX("heavy", "boss-float-layer", { label: "БИТОЙ!" });
      cutinTitle = "Бита от бабушки";
      cutinEffect = `-${dealt} HP сквозь броню и -35% АТК врага!${ultNote}`;
      msg = `Рита с битой от бабушки! -${dealt} HP сквозь броню + враг ослаблен!${ultNote}`;
    } else if (skillId === "rita_carbonara") {
      const healed = healHero(sk.heal ?? 14);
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
        let roll = Math.random() * totalW;
        obj = baseObj.random_outcomes[baseObj.random_outcomes.length - 1];
        for (const cand of baseObj.random_outcomes) {
          roll -= (cand.weight || 1);
          if (roll <= 0) { obj = cand; break; }
        }
      }
      const idx = (ally.skills || []).findIndex((x) => x.id === skillId);
      const scale = isUlt ? (1 + (kit.ultLv - 1) * 0.25) : (1 + ((idx >= 0 ? kit.skillLv(idx) : 1) - 1) * 0.20);
      if (isUlt) al.ultReady = false;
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
      if (obj.stun && Math.random() < obj.stun) {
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
  sfx("setMusicMood", "phase2");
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
  sfx("setMusicMood", "phase2");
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
          } else if (Array.isArray(b.startSummons) && b.startSummons[0]) {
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
        const hmGrow = getBossMechVal(b, "atk_growth");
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
      h.block = (state.mode === "raid" ? getRaidBonus("turn_block") : 0) + getItemEffect("block_per_turn");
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

    if (state.allies) {
      Object.values(state.allies).forEach((al) => {
        if (al.cd > 0) al.cd--;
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
      state.lockedCardIdx = Math.floor(Math.random() * state.hand.length);
    }
    pickNextBossMove();
  } catch (err) {
    console.error("endTurn error:", err);
    logMsg("Ошибка хода, попробуй ещё раз.");
  } finally {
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

function advanceAfterReward() {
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
}

// «1 раз за бой»: заряд воскрешения Лизы не переносится на следующий бой.
function resetHeroReviveForNewBattle() {
  if (!state || !state.hero) return;
  state.hero.reviveCharge = 0;
  state.hero.reviveUsed = false;
}

function checkBattleOutcome(victoryDelayMs = VIS(700)) {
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
  if (state.hero.hp <= 0) {
    state.busy = true;
    closeTutorial(false);
    finishRun(false);
    return true;
  }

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
    closeTutorial(true);
    $("boss-poop-stamp").classList.remove("hidden");
    playAnimeFX("ko", "boss-float-layer", { label: state.boss.isCreep ? "ВЫНЕСЕН!" : "ОПУЩЕН!" });
    const b = state.boss;
    const speedBonus = Math.max(15, 160 - state.battleTurn * 15);
    const earned = b.score_reward + speedBonus + (b.isCreep ? Math.floor(state.hero.hp / 2) : state.hero.hp);
    state.score += earned;

    const progressStage = b.isCreep ? state.stageIndex : state.stageIndex + 1;
    const isFinalBoss = state.mode !== "endless" && !b.isCreep && state.stageIndex >= CONFIG.bosses.length - 1;
    if (isFinalBoss) {
      // Финальный клир отправляем одним запросом: и победа над боссом, и награда за забег.
      setTimeout(() => finishRun(true), victoryDelayMs);
    } else {
      submitScoreToServer(false, Math.max(1, progressStage), true, b.isElite ? "elite" : (b.isCreep ? "creep" : "boss"));
      setTimeout(() => openRewardScreen(b, earned, b.isElite ? { minRarity: "rare" } : {}), victoryDelayMs);
    }
    return true;
  }
  return false;
}

function removeWeakestCardFromDeck() {
  const deck = state.deck || [];
  if (!deck.length) return null;
  const costOf = (cid) => ((CONFIG.cards && CONFIG.cards[cid]) ? CONFIG.cards[cid].cost : 99);
  let idx = 0;
  for (let i = 1; i < deck.length; i++) {
    const ci = costOf(deck[i]);
    const cb = costOf(deck[idx]);
    if (ci < cb || (ci === cb && (state.cardLevels[deck[i]] || 1) < (state.cardLevels[deck[idx]] || 1))) idx = i;
  }
  const [cid] = deck.splice(idx, 1);
  [state.drawPile, state.hand, state.discardPile].forEach((pile) => {
    if (!Array.isArray(pile)) return;
    const j = pile.indexOf(cid);
    if (j >= 0) pile.splice(j, 1);
  });
  logMsg(`Из колоды убрана карта «${(CONFIG.cards[cid] && CONFIG.cards[cid].name) || cid}».`);
  return cid;
}

function openRewardScreen(defeatedEnemy, earned, opts = {}) {
  state.pendingReward = {
    isCreep: !!defeatedEnemy.isCreep,
    isElite: !!defeatedEnemy.isElite,
    name: defeatedEnemy.name,
    rating: defeatedEnemy.rating,
    minRarity: opts.minRarity || null,
    earned
  };
  saveRunProgress();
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

  // Награда: 1 из 3 предметов на заход (spec 6.1). Стакаются, пока хватает пула.
  if (!Array.isArray(state.items)) state.items = [];
  const container = $("reward-options");

  const solo = !!(state.mode === "raid" && state.raid && state.raid.isSolo);
  const restHeal = solo ? Math.max(1, Math.round(state.hero.maxHp * 0.2)) : (defeatedEnemy.isCreep ? 16 : 30);
  const restBtn = document.createElement("button");
  restBtn.className = "reward-choice";
  restBtn.innerHTML = solo
    ? `<div class="item-tag">ОТДЫХ 20%</div><div><strong>Костёр</strong><div class="muted">Восстанавливает +${restHeal} HP (20% макс. HP).</div></div>`
    : `
    <img src="/game/assets/cards/card_carbonara.webp" onerror="this.src='/game/assets/card_back.jpg'" />
    <div>
      <strong>Кухня с Ритой (Отдых)</strong>
      <div class="muted">Восстанавливает +${restHeal} HP Выдержки перед следующим боем!</div>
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
  let r = Math.random() * total;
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
    const itemOptions = atItemCap
      ? []
      : pickWeightedItems(unownedItems.length >= choiceCount ? unownedItems : itemPool, choiceCount);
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
        <img class="item-reward-ico" src="${escHtml(item.art || `/game/assets/items/item_${item.id}.png`)}" onerror="this.style.display='none'" alt="" />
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
    if (T("item_reroll") && !state._itemRerollUsed) {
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
        saveRunProgress();
        renderRewardChoices();
      };
      container.appendChild(rerollBtn);
    }
    container.appendChild(restBtn);
    if (removeWeakestBtn && (state.deck || []).length > 8) container.appendChild(removeWeakestBtn);
  };
  renderRewardChoices();

  sfx("rewardEnter");
  showScreen("reward");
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

async function submitScoreToServer(won, stageReached, battleWon = false, enemyKind = "") {
  if (!TOKEN) return null;
  try {
    const resp = await fetch("/api/game/score", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: TOKEN,
        score: state.score,
        stage: stageReached,
        won,
        turns: Math.max(1, state.totalTurns),
        damage: state.totalDamage,
        run_id: state.runId || null,
        mode: state.mode || "story",
        endless_wave: state.endlessWave || 0,
        difficulty: (window.HARDMODE_TIER || 0),
        battle_won: battleWon,
        enemy_kind: enemyKind,
        synergies_triggered: state.synergiesTriggered || 0,
        summons_spawned: state.summonsSpawned || 0,
        starter_lv1: state.starterLv1 != null ? !!state.starterLv1 : isStarterLv1Run(),
        fork_tug_pct: Math.max(0, Math.min(0.2, (state.fork && state.fork.tug) || 0))
      })
    });
    const data = await resp.json();
    if (data.ok) {
      if (data.meta_rewards && data.meta_rewards.allies && META) {
        META.allies = data.meta_rewards.allies;
        if (state && typeof renderBattle === "function") renderBattle();
      }
      const allyXp = Number((data.meta_rewards && data.meta_rewards.ally_xp) || 0);
      if (allyXp > 0) logMsg(`Напарники: +${allyXp} XP.`);
      if (data.stats) PLAYER.stats = data.stats;
      if (data.leaderboard) LEADERBOARD = data.leaderboard;
      if (data.endless_leaderboard) ENDLESS_LEADERBOARD = data.endless_leaderboard;
      if (data.total_players) TOTAL_PLAYERS = data.total_players;
      if (data.player_rank) PLAYER_RANK = data.player_rank;
      if (data.meta_rewards && TOKEN && typeof fetchWithTimeout === "function") {
        try {
          const mr = await fetchWithTimeout("/api/game/meta/state", { headers: authHeaders() }, 5000);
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
    return null;
  }
}

async function finishSoloRaid(won) {
  const r = state.raid;
  const runDmg = r.runDamage || 0;
  let result = null;
  if (TOKEN && typeof fetch === "function") {
    try {
      const resp = await fetch("/api/game/raid/solo/finish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: TOKEN, event_id: r.eventId, won: !!won, damage: runDmg })
      });
      result = await resp.json();
    } catch (_) {}
  }
  const rewards = (result && result.rewards) || null;
  const completions = (result && result.completions_count) || 0;
  const bossName = (r.eventCfg && r.eventCfg.boss && r.eventCfg.boss.name) || (state.boss && state.boss.name) || "Босс";
  window.GameSFX[won ? "win" : "lose"]();
  state.runWon = !!won;
  $("end-badge").textContent = won ? "АРХИВ ПРОЙДЕН!" : "СОЛО-ЗАБЕГ ЗАВЕРШЁН";
  $("end-title").textContent = won ? `${bossName} повержен в соло!` : `${bossName} дожал Артёма`;
  $("end-desc").textContent = won
    ? `Соло-архив закрыт за ${state.totalTurns} ходов. Награды: +${rewards ? rewards.xp : 0} XP, +${rewards ? rewards.tugriki : 0} Тугр.${rewards && rewards.clear_bonus ? ` (включая бонус за закрытие ${rewards.clear_bonus})` : ""}. Закрытий: ${completions}.`
    : `Урон за заход: ${runDmg.toLocaleString("ru-RU")}. Забег не закрыт — прогресс сохранён.`;
  $("end-stats-grid").innerHTML = `
    <div class="stat-cell"><strong>${runDmg.toLocaleString("ru-RU")}</strong><div class="muted">Урон за заход</div></div>
    <div class="stat-cell"><strong>${r.kentsKilled || 0}</strong><div class="muted">Кентов убито</div></div>
    <div class="stat-cell"><strong>${rewards ? rewards.xp : 0}</strong><div class="muted">XP</div></div>
    <div class="stat-cell"><strong>${rewards ? rewards.tugriki : 0}</strong><div class="muted">Тугрики</div></div>
  `;
  markEndResult(won);
  showScreen("end");
}

async function finishRun(won) {
  clearSavedRun();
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
        const mr = await fetchWithTimeout("/api/game/meta/state", { headers: authHeaders() }, 5000);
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
    ? CONFIG.bosses.length
    : (state.mode === "endless"
      ? Math.max(1, state.endlessWave || 1)
      : (state.boss && state.boss.isCreep ? state.stageIndex : state.stageIndex + 1));
  state.runWon = !!won;
  if (won) {
    const scoreMult = (CONFIG.multipliers && CONFIG.multipliers.score != null) ? CONFIG.multipliers.score : 1;
    state.score += Math.round(500 * scoreMult);
    window.GameSFX.win();
    $("end-badge").innerHTML = `${ico("trophy", "px-ico-sm")} ПОЛНАЯ ПОБЕДА!`;
    $("end-title").innerHTML = `ВСЕ БЫВШИЕ ОПУЩЕНЫ В ${ico("poop", "px-ico-md")}!`;
    $("end-desc").textContent = state.boss && state.boss.stage >= 9
      ? "Пятилетняя Бывшая разъехалась, Хор Бывших умолк, а Акт II закрыт. +2 Очка Восхождения!"
      : "Никита 10/10 повержен, Лиза и Рита празднуют у Немировича, 147, а в Бийске снова спокойно.";
  } else {
    window.GameSFX.lose();
    $("end-badge").textContent = "ЗАБЕГ ОКОНЧЕН";
    const enemyTag = state.boss.isCreep ? `Шестёрка этапа ${state.stageIndex + 1}` : `${state.boss.rating}/10`;
    $("end-title").textContent = `${state.boss.name} (${enemyTag}) дожал ${getActiveHeroName()}`;
    $("end-desc").textContent = `${getActiveHeroName()} отдохнёт после смены и вернётся с новой битой от бабушки.`;
  }

  // The winning battle already posted battle_won + enemy_kind for ally XP.
  // Repeating it here would award the final boss's ally XP twice.
  await submitScoreToServer(won, Math.max(1, stageReached), false, "");

  $("end-stats-grid").innerHTML = `
    <div class="stat-cell"><strong>${state.score}</strong><div class="muted">Очков за забег</div></div>
    <div class="stat-cell"><strong>${state.mode === "endless" ? `Волна ${stageReached}` : `${stageReached} / ${CONFIG.bosses.length}`}</strong><div class="muted">${state.mode === "endless" ? "Волна" : "Этап бывших"}</div></div>
    <div class="stat-cell"><strong>${state.totalTurns}</strong><div class="muted">Всего ходов</div></div>
    <div class="stat-cell"><strong>${state.totalDamage}</strong><div class="muted">Нанесено урона</div></div>
  `;

  showScreen("end");
  markEndResult(won);
  if (won && CONFIG.story && CONFIG.story.epilogue) {
    openStoryScene(CONFIG.story.epilogue, "К ИТОГАМ!");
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

  $("stage-badge").textContent = state.mode === "raid"
    ? (b.isKent ? `КЕНТ ВЛАДОСОСА` : `РЕЙД · ФАЗА ${b.phaseNum || 1}/5`)
    : (state.mode === "endless"
      ? `КРУГ ${(state.endless && state.endless.cycle) || 1} · УЗЕЛ ${((state.endless && state.endless.node) || 0) + 1}/5${b.isElite ? " · ЭЛИТА" : (state.endless && state.endless.kind === "boss" ? " · БОСС" : "")}`
      : (b.isCreep ? `ЭТ.${b.stage}/${CONFIG.bosses.length} · ${b.isElite ? "ЭЛИТА" : `КРИП ${(b.creepIdx ?? 0) + 1}/2`}` : `ЭТ.${b.stage}/${CONFIG.bosses.length} · БОСС`));
  $("score-badge").textContent = state.mode === "raid" && state.raid
    ? `Урон: ${(state.raid.runDamage || 0).toLocaleString("ru-RU")}`
    : (state.mode === "endless" && state.endless
      ? `Очки: ${state.score} · Талоны: ${state.endless.tokens || 0}`
      : `Очки: ${state.score}`);
  $("rating-badge").textContent = b.isKent ? (b.rating_label || "КЕНТ") : (b.isElite ? "ЭЛИТА" : (b.isCreep ? "ШЕСТЁРКА" : `${b.rating}/10`));
  $("rating-badge").classList.toggle("creep-badge", !!b.isCreep);
  const raidBar = $("raid-battle-bar");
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
  $("boss-avatar").src = b.avatar;
  $("boss-avatar").onerror = () => { $("boss-avatar").src = "/game/assets/card_back.jpg"; };
  if (b.hp > 0) $("boss-poop-stamp").classList.add("hidden");

  const bPct = Math.max(0, Math.min(100, (b.hp / b.max_hp) * 100));
  $("boss-hp-fill").style.width = `${bPct}%`;
  $("boss-hp-text").textContent = `${b.hp} / ${b.max_hp}`;

  if (b.block > 0) {
    $("boss-block-badge").innerHTML = `${ico("shield", "px-ico-sm")} ${b.block}`;
    $("boss-block-badge").classList.remove("hidden");
  } else {
    $("boss-block-badge").classList.add("hidden");
  }

  const bSt = [];
  if (b.phase2 && b.phase2Cfg) {
    bSt.push(`<span class="status-chip boss-phase-chip">${ico("rage", "px-ico-sm")} ФАЗА 2: ${escHtml(b.phase2Cfg.title || "")}</span>`);
  }
  if (b.poison > 0) bSt.push(`<span class="status-chip">${ico("poison", "px-ico-sm")} Яд: ${b.poison}</span>`);
  if (b.burn > 0) bSt.push(`<span class="status-chip">${ico("rage", "px-ico-sm")} Ожог: ${b.burn} (${b.burnTurns || 0} х.)</span>`);
  if (b.frostTurns > 0) bSt.push(`<span class="status-chip">${ico("shield", "px-ico-sm")} Мороз (${b.frostTurns} х.)</span>`);
  if (Array.isArray(b.mechanics) && b.mechanics.length) {
    b.mechanics.forEach((mc) => {
      bSt.push(`<span class="status-chip">${ico("rage", "px-ico-sm")} ${escHtml(mc.label)}</span>`);
    });
  } else if (b.mechanic && b.mechanic.label) {
    bSt.unshift(`<span class="status-chip">${ico("rage", "px-ico-sm")} ${escHtml(b.mechanic.label)}</span>`);
  }
  if (b.antistun && b.stunImmuneTurns > 0) bSt.push(`<span class="status-chip">${ico("shield", "px-ico-sm")} Анти-стан</span>`);
  if (b.weakTurns > 0) bSt.push(`<span class="status-chip">${ico("shield", "px-ico-sm")} -35% АТК (${b.weakTurns})</span>`);
  if (b.vulnTurns > 0) bSt.push(`<span class="status-chip">${ico("poop", "px-ico-sm")} Уязвимость (${b.vulnTurns})</span>`);
  if (b.evadeTurns > 0) bSt.push(`<span class="status-chip">${ico("energy", "px-ico-sm")} Уклонение (${b.evadeTurns})</span>`);
  if (b.reflectTurns > 0) bSt.push(`<span class="status-chip">${ico("shield", "px-ico-sm")} Шипы ${b.phase2Cfg && b.phase2Cfg.reflect ? b.phase2Cfg.reflect : 3}</span>`);
  if (b.atkBonus !== 0) bSt.push(`<span class="status-chip">${ico("sword", "px-ico-sm")} АТК ${b.atkBonus > 0 ? "+" : ""}${b.atkBonus}</span>`);
  if (b.stunned) bSt.push(`<span class="status-chip">${ico("rage", "px-ico-sm")} ОГЛУШЁН</span>`);
  $("boss-statuses").innerHTML = bSt.join("");

  if (b.stunned) {
    $("boss-intent").innerHTML = `${ico("rage", "px-ico-sm")} Оглушён: пропускает ход!`;
  } else if (b.nextMove) {
    const m = b.nextMove;
    const mKind = m.type || m.kind;
    const calcDmg = Math.max(0, Math.round((m.dmg + (b.atkBonus || 0) + (b.tempAtkBonus || 0)) * (b.weakTurns > 0 ? 0.65 : 1)));
    const hitsLabel = (mKind === "multi" || mKind === "multi_attack") ? ` ×${m.hits || 2}` : "";
    const extras = [];
    if (m.block > 0) extras.push(`+${m.block} Щита`);
    if (m.heal > 0) extras.push(`+${m.heal} HP`);
    if (m.poison > 0) extras.push(`+${m.poison} Яда`);
    if (m.burn > 0) extras.push(`Ожог ${m.burn} (${burnTurnsFor(m.burn)} х.)`);
    if (m.frost > 0) extras.push(`Мороз ${m.frost} х.`);
    if (mKind === "lightning") extras.push(`Молния сквозь Щит +${Math.round(h.block || 0)}`);
    if (mKind === "pierce" || mKind === "pierce_attack" || mKind === "buff_cheat" || (b.phase2 && b.phase2Cfg && b.phase2Cfg.pierce_all && b.weakTurns === 0) || (b.mechanic && b.mechanic.id === "pierce_30") || getBossMechVal(b, "p5_pierce_35") || getBossMechVal(b, "sonya_pierce_60")) {
      extras.push("пробивает Щит");
    }
    if (mKind === "attack_tax") extras.push(`налог +${m.tax || 1} ОД`);
    if (mKind === "steal_block_hit") extras.push("крадёт Щит");
    if (mKind === "lock_ally_cd") extras.push("замок напарницы + КД");
    if (mKind === "debuff_depress") extras.push("депрессия");
    if (b.phase2 && b.phase2Cfg && b.phase2Cfg.extra_hit && m.dmg > 0) extras.push("добивающий удар");
    const extraTxt = extras.length ? ` · ${extras.join(", ")}` : "";
    $("boss-intent").innerHTML = `${ico("sword", "px-ico-sm")} ${escHtml(m.name)} (${calcDmg} урона${hitsLabel}${extraTxt})`;
  }

  const hPct = Math.max(0, Math.min(100, (h.hp / h.maxHp) * 100));
  $("hero-hp-fill").style.width = `${hPct}%`;
  $("hero-hp-text").textContent = `${h.hp} / ${h.maxHp}`;
  const effMaxEnergy = h.maxEnergy + ((state.mode === "raid" && state.raid && state.raid.bonuses && state.raid.bonuses.energy) || 0);
  $("energy-badge").innerHTML = `${ico("energy", "px-ico-sm")} ${h.energy}/${effMaxEnergy}`;

  if (h.block > 0) {
    $("hero-block-badge").innerHTML = `${ico("shield", "px-ico-sm")} ${h.block}`;
    $("hero-block-badge").classList.remove("hidden");
  } else {
    $("hero-block-badge").classList.add("hidden");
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
    const mkSyn = (lbl, val, title) => `<span class="synergy-chip ${val >= 2 ? "is-primed" : ""}" title="${title}">${lbl} ${val}/3</span>`;
    synEl.innerHTML = [
      mkSyn("ЯД", syn.toxic || 0, "3 яда/контроля = Супер-Яд"),
      mkSyn("АТК", syn.attack || 0, "3 атаки = Натиск +30% ур., +20% крит, +10% Яр."),
      mkSyn("ЩИТ", syn.guard || 0, "3 защиты/поддержки = +8 Щит, +1 ОД"),
      mkSyn("РЕЗ", syn.combo || 0, "3 тактики/суммона = +1 карта, -1 КД напарницам, +2/+4 суммонам")
    ].join("");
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
  if (h.combo > 0) hSt.push(`Комбо x${h.combo}`);
  if (state.mode === "raid" && state.raid && state.raid.allyIdleDmgPct > 0) {
    hSt.push(`Без подруг +${state.raid.allyIdleDmgPct}%`);
  }
  if (h.berserkReady) hSt.push(`${ico("sword", "px-ico-sm")} Натиск +30%`);
  if (h.reflectTurns > 0) hSt.push(`${ico("shield", "px-ico-sm")} Отражение (${h.reflectTurns})`);
  if (h.poison > 0) hSt.push(`${ico("poison", "px-ico-sm")} Яд ${h.poison}`);
  if (h.burn > 0) hSt.push(`${ico("rage", "px-ico-sm")} Ожог -${h.burn} (${h.burnTurns || 0} х.)`);
  if (h.frostTurns > 0) hSt.push(`${ico("shield", "px-ico-sm")} Мороз -50% хил (${h.frostTurns} х.)`);
  if (h.depressionTurns > 0) hSt.push(`${ico("poop", "px-ico-sm")} Депрессия -25% (${h.depressionTurns})`);
  if (h.vulnerableTurns > 0) hSt.push(`${ico("poop", "px-ico-sm")} Слухи (${h.vulnerableTurns})`);
  if (h.healCut) hSt.push(`${ico("poison", "px-ico-sm")} Чипсы (-50% хил)`);
  if (h.cardTax > 0) hSt.push(`${ico("energy", "px-ico-sm")} Налог +1 ОД`);
  $("hero-statuses").innerHTML = hSt.map((s) => `<span class="status-chip">${s}</span>`).join("");
  syncTeamGuardIndicator();

  const activeHid = state.heroId || "tanya";
  const heroObj = (CONFIG && CONFIG.heroes && CONFIG.heroes[activeHid]) || CONFIG.hero;
  if ($("hero-avatar") && heroObj.avatar) $("hero-avatar").src = heroObj.avatar;
  if ($("battle-hero-name")) $("battle-hero-name").textContent = heroObj.name || "Таня";

  const slotBtnIds = ["btn-ally-liza", "btn-ally-rita"];
  const slotTxtIds = ["liza-cd-txt", "rita-cd-txt"];
  const allyIds = state.activeAllies || Object.keys(state.allies || { liza: 1, rita: 1 });
  allyIds.slice(0, 2).forEach((id, slotIdx) => {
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
      if (img && allyCfg.avatar) img.src = allyCfg.avatar;
      if (nameSpan) nameSpan.textContent = `${allyCfg.name} (${kit.lv})`;
    }
    if (btn.dataset) btn.dataset.ally = id;
    btn.onclick = () => openAllyModal(id);
    const ultUsable = !!(al.ultReady && kit.ultUnlocked);
    btn.disabled = state.busy || (cd > 0 && !ultUsable);
    btn.classList.toggle("ally-ult-ready", ultUsable);
    if (ultUsable) {
      txt.textContent = cd > 0 ? "УЛЬТА!" : "УЛЬТА + КД!";
    } else {
      txt.textContent = cd > 0 ? `КД:${cd} (${uses}/${req})` : `Готова ${uses}/${req}`;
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
    const typeIcoMap = { attack: "sword", defense: "shield", guard: "shield", support: "hp", heal: "hp", toxic: "poison", debuff: "poison", control: "lock", tactic: "energy", skill: "energy", summon: "crown" };
    const typeIco = typeIcoMap[card.type] || "sword";
    const div = document.createElement("div");
    const lvlCls = card.lvl >= 3 ? "lvl-3" : card.lvl === 2 ? "lvl-2" : "";
    const costCls = `cost-${Math.min(2, card.cost)}`;
    const typeCls = `type-${card.type || "attack"}`;
    const legCls = card.rarity === "legendary" ? "is-legendary" : "";
    const cdCls = cardCd > 0 ? "on-cd" : "";
    const synCls = pairSyn ? "synergy-active" : "";
    div.className = `play-card ${lvlCls} ${costCls} ${typeCls} ${legCls} ${cdCls} ${synCls} ${shouldDeal ? "deal-in" : ""} ${selectedHandIdx === idx ? "selected" : ""} ${isLocked ? "locked" : ""} ${!canAfford ? "unaffordable" : ""}`;
    if (shouldDeal) div.style.animationDelay = `${idx * 55}ms`;
    const lvlBadge = card.lvl > 1 ? `<span class="card-lvl-pill">+${card.lvl - 1}</span>` : "";
    div.innerHTML = `
      <div class="card-top">
        <span>${ico(typeIco, "px-ico")}${lvlBadge ? " " + lvlBadge : ""}</span>
        <span class="card-cost">${isLocked ? ico("lock", "px-ico-sm") : (cardCd > 0 ? `КД:${cardCd}` : cost)}</span>
      </div>
      <img class="card-art" src="${card.art}" onerror="this.src='/game/assets/card_back.jpg'" alt="${card.name}" />
      <div class="card-name">${card.displayName}</div>
      <div class="card-short">${card.short_desc}</div>
      ${pairSyn ? `<span class="synergy-badge" title="${escHtml(`${pairSyn.name}: ${pairSyn.desc}`)}">СИНЕРГИЯ!</span>` : ""}
    `;
    div.onclick = () => {
      if (state.busy) return;
      previewingUlt = false;
      if (selectedHandIdx === idx) {
        playHandCard(idx);
      } else {
        sfx("cardSelect");
        selectedHandIdx = idx;
        renderCardPreview(card, cost, isLocked, cardCd);
        renderBattle();
        advanceTutorial("pick_card");
      }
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
  $("btn-end-turn").disabled = state.busy;
  if (tutActive) positionTutorialUI();
}

function renderCardPreview(card, cost, isLocked, cardCd = 0) {
  $("card-preview").classList.remove("hidden");
  const pairSyn = getSynergyPair(state.lastPlayedCardId, card.id);
  $("preview-title").innerHTML = `${escHtml(card.displayName || card.name)} (${cost} ${ico("energy", "px-ico-sm")})`;
  $("preview-desc").textContent = pairSyn
    ? `${card.desc} · СИНЕРГИЯ «${pairSyn.name}»: ${pairSyn.desc}`
    : card.desc;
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
if ($("btn-db-reset")) $("btn-db-reset").onclick = () => {
  window.GameSFX.click();
  workingDeck = getDefaultStarterDeckObj();
  saveCustomDeck(workingDeck);
  renderDeckBuilder();
};
if ($("btn-db-save-preset")) $("btn-db-save-preset").onclick = saveCurrentDeckAsPreset;
if ($("db-preset-name")) $("db-preset-name").onkeydown = (e) => {
  if (e && e.key === "Enter") {
    e.preventDefault();
    saveCurrentDeckAsPreset();
  }
};
if ($("btn-hand-sort")) $("btn-hand-sort").onclick = cycleHandSort;

if ($("btn-crt-on")) $("btn-crt-on").onclick = () => { setUiPref("crtEnabled", true); sfx("click"); };
if ($("btn-crt-off")) $("btn-crt-off").onclick = () => { setUiPref("crtEnabled", false); sfx("click"); };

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
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : "";
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (e.key === "Escape") {
      document.querySelectorAll(".modal:not(.hidden)").forEach((m) => m.classList.add("hidden"));
      return;
    }
    const battleEl = $("screen-battle");
    if (!battleEl || !battleEl.classList.contains("active") || !state || state.busy) return;
    if (e.key >= "1" && e.key <= "6") {
      const idx = Number(e.key) - 1;
      if (state.hand && idx < state.hand.length) {
        e.preventDefault();
        if (selectedHandIdx === idx) playHandCard(idx);
        else {
          selectedHandIdx = idx;
          const cid = state.hand[idx];
          const card = getCardView(cid);
          renderCardPreview(card, getCardCost(card), idx === state.lockedCardIdx, (state.cardCooldowns && state.cardCooldowns[cid]) || 0);
          renderBattle();
        }
      }
    } else if (e.code === "Space" || e.key === "Enter") {
      const endBtn = $("btn-end-turn");
      if (endBtn && !endBtn.disabled) { e.preventDefault(); endBtn.click(); }
    } else if (e.key === "u" || e.key === "U" || e.key === "г" || e.key === "Г") {
      const ultBtn = $("btn-ult");
      if (ultBtn && !ultBtn.disabled) { e.preventDefault(); ultBtn.click(); }
    }
  });
}
