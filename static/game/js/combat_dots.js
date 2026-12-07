// Module: combat_dots.js — DoT mechanics (Poison, Burn, Frost, Lightning, Cleanse)

const DOT_FROST_HEAL_MULT = 0.5; // мороз: лечение цели -50%
const DOT_FROST_WEAK = 0.25;     // мороз: Слабость, цель наносит -25% урона

// Ожог не стакается: держим большее значение, длительность — от него.
function burnTurnsFor(val) {
  const amount = Math.max(0, Number(val) || 0);
  return amount > 0 ? 2 + Math.floor(amount / 5) : 0;
}
function poisonTickDamage(poison, mult = 1) {
  return poison > 0 ? Math.max(1, Math.round(poison * mult)) : 0;
}
function poisonDecay(poison) {
  const next = Math.ceil(Math.max(0, Number(poison) || 0) / 2);
  return next > 1 ? next : 0;
}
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
  const before = b.poison || 0;
  b.poison += Math.max(0, stacks) + (hid === "liza" ? 2 : 0) + getItemEffect("poison_bonus") + T("bonus_poison");
  if (hid === "liza" && before < 10 && b.poison >= 10) {
    b.weakTurns = Math.max(b.weakTurns || 0, 1);
    spawnFloat("boss-float-layer", "КРИТИЧЕСКАЯ ДОЗА: СЛАБОСТЬ!", "poison");
    logMsg("Лиза: критическая доза Яда — враг ослаблен на 1 ход.");
  }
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
  let dmg = poisonTickDamage(target.poison, mult);
  // хардмод: ДоТы по врагу +35% (hm_dot_fast) или -25% (legacy hm_dot_shrug)
  if (target === state.boss && getBossMechVal(target, "hm_dot_fast")) dmg = Math.max(1, Math.round(dmg * 1.35));
  else if (target === state.boss && getBossMechVal(target, "hm_dot_shrug")) dmg = Math.max(1, Math.ceil(dmg * 0.75));
  if (target === state.boss) applyBossDamageAndSync(target, dmg, { cardName: "Яд" });
  else target.hp = Math.max(0, target.hp - dmg);
  if (decay) target.poison = poisonDecay(target.poison);
  return dmg;
}

// Тик Ожога: сначала выжигает щит, остаток — в HP; длительность тикает.
function dotBurnTick(target = state.boss, { tickDown = true } = {}) {
  if (!target || !(target.burn > 0) || !(target.burnTurns > 0)) return 0;
  let dmg = Math.round(target.burn);
  // хардмод: ДоТы по врагу +35% (hm_dot_fast) или -25% (legacy hm_dot_shrug)
  if (target === state.boss && getBossMechVal(target, "hm_dot_fast")) dmg = Math.max(1, Math.round(dmg * 1.35));
  else if (target === state.boss && getBossMechVal(target, "hm_dot_shrug")) dmg = Math.max(1, Math.ceil(dmg * 0.75));
  const absorbed = Math.min(target.block || 0, dmg);
  target.block = Math.max(0, (target.block || 0) - absorbed);
  const toHp = dmg - absorbed;
  if (toHp > 0) {
    if (target === state.boss) applyBossDamageAndSync(target, toHp, { cardName: "Ожог" });
    else target.hp = Math.max(0, target.hp - toHp);
  }
  if (tickDown && !(state && target === state.boss && getItemEffect("burn_persist"))) target.burnTurns = Math.max(0, target.burnTurns - 1);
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

if (typeof window !== "undefined") {
  window.CombatDotFormulas = { burnTurnsFor, poisonTickDamage, poisonDecay };
}
