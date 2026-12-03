// Module: combat/combat-core.js — Pure combat helpers extracted from battle.js
// Attach to window for cross-module access (same pattern as combat_ults.js / combat_dots.js)

// --- Core stat lookup (spec 2.1) ---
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

function cardStunChance(base) {
  return Math.min(0.95, (Number(base) || 0) + T("stun_bonus"));
}

// --- Buff application helpers ---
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

// --- Synergy category map (spec 5.4) ---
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
    // старые сейвы хранят id с кириллической «с»
    const rawId = (typeof entry === "string") ? entry : entry.id;
    const entryId = (rawId === "proсроченный_limonad") ? "prosrochennyy_limonad" : rawId;
    const def = (typeof entry === "string") ? items.find((it) => it && it.id === entryId) : entry;
    if (!def) return;
    const eff = def.effects || def.bonus || def.stats || def;
    const val = eff ? eff[key] : undefined;
    if (typeof val === "number") total += val;
    else if (val === true) total += 1;
    else if (val && typeof val === "object") obj = obj || val;
  });
  if (obj) return obj;
  const itemPower = T("item_power_pct");
  if (!itemPower || !total) return total;
  const scaled = total * (1 + itemPower);
  return Math.abs(total) >= 1 ? Math.round(scaled) : scaled;
}

// --- Cooldown reduction (spec 5.3) ---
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

if (typeof window !== "undefined") {
  window.CombatCore = {
    T,
    maxDebuffTurns,
    debuffDur,
    cardStunChance,
    applyCritBuff,
    grantHeroDmgBuff,
    SYNERGY_CAT_MAP,
    getCardSynergyCategory,
    getSynergyPair,
    getItemEffect,
    reduceCooldownMap,
    reduceHandCooldowns,
    reduceAllCardCooldowns,
    reduceAllyCooldowns,
  };
}
