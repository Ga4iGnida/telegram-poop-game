import baseConfig from "./data/config.json";
import { LEGACY_POLICY, normalizeFeatures } from "./features";

export type AnyObj = Record<string, any>;
export type GameConfig = AnyObj;

const BASE = baseConfig as GameConfig;

function scalePositive(value: number, mult: number): number {
  if (value <= 0) return Math.trunc(value);
  return Math.max(1, Math.round(value * mult));
}

function describeCardLevel(lv: AnyObj, lvlNum = 1, baseCd = 0): [string, string] {
  const parts: string[] = [];
  const shortParts: string[] = [];
  const cd = Number(lv.cooldown ?? baseCd ?? 0);

  if (lv.dmg != null && Number(lv.dmg) > 0) {
    const hits = Number(lv.hits || 1);
    const pierce = lv.pierce ? " сквозь Щит" : "";
    const dTxt = hits > 1 ? `${lv.dmg}×${hits} урона${pierce}` : `${lv.dmg} урона${pierce}`;
    parts.push(dTxt);
    shortParts.push(hits > 1 ? `${lv.dmg}×${hits} ур.` : `${lv.dmg} ур.`);
  }
  if (lv.dmg_per_played) { parts.push(`+${lv.dmg_per_played} за карту в ходе`); shortParts.push(`+${lv.dmg_per_played}/карта`); }
  if (lv.dmg_from_dots) { parts.push(`+${lv.dmg_from_dots}×DoT урона`); shortParts.push(`+${lv.dmg_from_dots}×DoT`); }
  if (lv.guaranteed_crit) { parts.push("100% Крит"); shortParts.push("Крит"); }
  else if (lv.crit) { const c = Math.round(Number(lv.crit) * 100); parts.push(`+${c}% Крит`); shortParts.push(`+${c}% крит`); }
  if (lv.block) { parts.push(`+${lv.block} Щита`); shortParts.push(`+${lv.block} щит`); }
  if (lv.block_retain) { parts.push("Щит сохраняется"); shortParts.push("сохр. щит"); }
  if (lv.shield_steal) { parts.push(`кража ${lv.shield_steal} Щита`); shortParts.push(`кража ${lv.shield_steal}`); }
  if (lv.heal) { parts.push(`+${lv.heal} HP`); shortParts.push(`+${lv.heal} HP`); }
  if (lv.heal_summons) { parts.push(`+${lv.heal_summons} HP суммонам`); }
  if (lv.poison) { parts.push(`Яд +${lv.poison}`); shortParts.push(`Яд +${lv.poison}`); }
  if (lv.burn) { parts.push(`Ожог ${lv.burn}/ход`); shortParts.push(`Ожог ${lv.burn}`); }
  if (lv.burn_double) { parts.push("×2 Ожога"); shortParts.push("×2 Ожог"); }
  if (lv.frost) { parts.push(`Мороз ${lv.frost} х.`); shortParts.push(`Мороз ${lv.frost}`); }
  if (lv.lightning) { parts.push(`Молния ${lv.lightning}`); shortParts.push(`Молния ${lv.lightning}`); }
  if (lv.penalty) { parts.push(`Штраф +${lv.penalty}`); shortParts.push(`Штраф +${lv.penalty}`); }
  if (lv.tick_dots) { parts.push("мгновенный тик DoT"); shortParts.push("тик DoT"); }
  if (lv.stun) { const s = Math.round(Number(lv.stun) * 100); parts.push(`${s}% Стан`); shortParts.push(`${s}% стан`); }
  if (lv.vuln) { parts.push(`Уязвимость ${lv.vuln} х.`); shortParts.push("Уязв."); }
  if (lv.weak) { parts.push(`Слабость ${lv.weak} х.`); shortParts.push("Слаб."); }
  if (lv.atk_strip) { parts.push(`-${lv.atk_strip} АТК`); }
  if (lv.atk_strip_total) { parts.push(`-${lv.atk_strip_total} АТК`); }
  if (lv.evade) { parts.push(`Уклон ${lv.evade} х.`); shortParts.push("Уклон"); }
  if (lv.cleanse) { parts.push("чистка дебаффов"); shortParts.push("чист."); }
  if (lv.debuff_immune) { parts.push(`иммунитет ${lv.debuff_immune} х.`); }
  if (lv.energy) { parts.push(`+${lv.energy} ОД`); shortParts.push(`+${lv.energy} ОД`); }
  if (lv.energy_next) { parts.push(`+${lv.energy_next} ОД след. ход`); }
  if (lv.draw) { parts.push(`+${lv.draw} карт`); shortParts.push(`+${lv.draw}к`); }
  if (lv.rage) { parts.push(`+${lv.rage}% Ярости`); }
  if (lv.cd_reduce) { parts.push(`-${lv.cd_reduce} КД карты`); shortParts.push(`-${lv.cd_reduce} КД`); }
  if (lv.cd_reduce_all) { parts.push(`-${lv.cd_reduce_all} КД всем`); shortParts.push(`-${lv.cd_reduce_all} КД`); }
  if (lv.ally_cd_reduce) { parts.push(`-${lv.ally_cd_reduce} КД напарникам`); }
  if (lv.repeat_if_synergy) { parts.push("повтор при синергии"); }
  if (lv.summon && typeof lv.summon === "object") {
    const sm = lv.summon;
    const taunt = Array.isArray(sm.tags) && sm.tags.includes("taunt") ? " (таунт)" : "";
    parts.push(`суммон ${sm.name || sm.id} ${sm.atk}/${sm.hp}${taunt}`);
    shortParts.push(`${sm.name || "Суммон"} ${sm.atk}/${sm.hp}`);
  }
  if (lv.self_dmg) { parts.push(`себе -${lv.self_dmg} HP`); }

  const cdTag = cd > 0 ? ` · КД ${cd}` : "";
  const shortDesc = `${lvlNum > 1 ? `${lvlNum} ур. · ` : ""}${shortParts.slice(0, 3).join(" · ")}${cdTag}`.trim();
  const longDesc = `${lvlNum > 1 ? `Ур. ${lvlNum}${cd > 0 ? `, КД ${cd}` : ""}: ` : (cd > 0 ? `КД ${cd}: ` : "")}${parts.join(", ")}.`;
  return [shortDesc, longDesc];
}

function rebuildCardLevelTexts(cardId: string, lv: AnyObj, baseShort: string, baseDesc: string, lvlNum = 1, baseCd = 0): [string, string] {
  const n = (key: string, fallback = 0) => Number(lv[key] ?? fallback);
  const pct = (key: string, fallback = 0) => Math.round(Number(lv[key] ?? fallback) * 100);
  switch (cardId) {
    case "chair_pgvgv": {
      const d = n("dmg", 15), st = Math.round(Number(lv.stun ?? 0.25) * 100), cr = pct("crit", 0.15);
      return [`${d} ур. · ${st}% стан · крит+`, `${d} урона (+${cr}% к шансу Крита). Шанс ${st}% оглушить врага на 1 ход.`];
    }
    case "idi_v_pen": {
      const d = n("dmg", 6), b = n("block", 7), a = n("atk_strip", 3);
      return [`${d} ур. · +${b} щит`, `${d} урона, +${b} Щита и снимает до ${a} усиления атаки врага.`];
    }
    case "fact": {
      const d = n("dmg", 5), p = Math.round(Number(lv.hp_pct ?? 0.5) * 100), cn = pct("crit_next", 0.6);
      return [`${d} пробив · +${cn}% крит`, `${d} урона сквозь Щит. Если у врага <= ${p}% HP: +${cn}% к Криту на след. удар!`];
    }
    case "tarelochnitsa": {
      const d = n("dmg", 4), w = n("weak", 2);
      return [`${d} ур. · ${w}х -35% АТК`, `${d} урона и ослабляет атаки врага на 35% на ${w} хода.`];
    }
    case "steal_plates": {
      const d = n("dmg", 9), b = n("block", 5);
      return [`Кража+${b} · ${d} ур.`, `Крадёт весь щит врага себе, ещё +${b} Щита и ${d} урона.`];
    }
    case "balms_6": {
      const p = n("poison", 5);
      return [`${p} стаков Яда`, `Вешает ${p} стаков Яда (враг теряет HP каждый ход).`];
    }
    case "true_crime": {
      const hl = n("heal", 4), b = n("block", 5), rg = n("rage", 12), cb = n("crit_turns", n("crit_buff", 2));
      return [`+${hl} HP · +${b} щит · +20% крит`, `+${hl} HP, +${b} Щита, +${rg}% Ярости и +20% к шансу Крита на ${cb} хода.`];
    }
    case "upsell_inflave": {
      const b = n("block", 10), hl = n("heal", 8), dr = n("draw", 2);
      return [`+${b} щит · +${hl} HP · +${dr}к`, `+${b} Щита, +${hl} HP и добор ${dr} карт.`];
    }
    case "threat_contract": {
      const bs = n("base", 12), mu = Number(lv.mult ?? 1.5), rg = n("rage", 15);
      return [`${bs}+${mu}× наглости`, `${bs} + (${mu} × рейтинг врага) урона. +${rg}% Ярости.`];
    }
    case "biysk_bar": {
      const d = n("dmg", 13), sd = n("self_dmg", 5), e = n("energy", 2), rg = n("rage", 25);
      return [`${d} ур. · +${e} ОД · 1/бой`, `${d} урона, себе -${sd} HP, +${e} ОД и +${rg}% Ярости! (1 раз за бой)`];
    }
    case "poop_stamp": {
      const d = n("dmg", 0), vl = n("vuln", 2), dr = n("draw", 1);
      return [
        `${d > 0 ? `${d} ур. · ` : ""}${vl}х +35% · +20% крит`,
        `${d > 0 ? `${d} ур. и ` : ""}Метка: враг получает +35% урона и +20% к Криту на ${vl} х. + ${dr} карта.`,
      ];
    }
    case "pohui": {
      const b = n("block", 15), dr = n("draw", 1), rg = n("rage", 0);
      return [`+${b} щит · +${dr}к · чист.`, `+${b} Щита, снимает все дебаффы, +${dr} карты${rg > 0 ? ` и +${rg}% Ярости` : ""}.`];
    }
    case "support_tea": {
      const hl = n("heal", 7), b = n("block", 4);
      return [`+${hl} HP · +${b} щит`, `Поддержка: +${hl} HP и +${b} Щита.`];
    }
    case "support_makeup": {
      const b = n("block", 6), ct = n("crit_turns", 2), rg = n("rage", 10);
      return [`+${b} щит · +20% крит`, `Поддержка: +${b} Щита, +20% к Криту на ${ct} хода и +${rg}% Ярости.`];
    }
    case "support_pep_talk": {
      const b = n("block", 5), hl = n("heal", 4), ct = n("crit_turns", 2), dr = n("draw", 1);
      return [`+${b} щит · +${hl} HP · 1/бой`, `Поддержка: +${b} Щита, +${hl} HP, +20% к Криту на ${ct} хода и +${dr} карта (1 раз за бой).`];
    }
    case "pepper_spray": {
      const d = n("dmg", 6), p = n("poison", 3), w = n("weak", 1);
      return [`${d} ур. · +${p} Яд · Слаб.`, `${d} урона, +${p} Яда и -35% АТК врага на ${w} х.`];
    }
    case "nokia_3310": {
      const d = n("dmg", 10), st = Math.round(Number(lv.stun ?? 0.35) * 100), rg = n("rage", 8);
      return [`${d} ур. · ${st}% стан`, `${d} урона, шанс ${st}% оглушить врага и +${rg}% Ярости.`];
    }
    case "kitchen_knife": {
      const d = n("dmg", 12), cr = pct("crit", 0.35);
      return [`${d} пробив · +${cr}% крит`, `${d} урона сквозь Щит (+${cr}% к Криту).`];
    }
    case "pelmeni_night": {
      const hl = n("heal", 10), e = n("energy", 1);
      return [`+${hl} HP · +${e} ОД · 1/бой`, `+${hl} HP и +${e} ОД (1 раз за бой).`];
    }
    case "iron_nerves": {
      const b = n("block", 9), rf = pct("reflect", 0.5);
      return [`+${b} щит · ${rf}% отр.`, `+${b} Щита и отражение ${rf}% урона на 1 ход.`];
    }
    case "blacklist_ban": {
      const sp = pct("strip_pct", 0.6), b = n("block", 5);
      return [`-${sp}% щита · +${b} щит`, `Срезает ${sp}% Щита врага и даёт +${b} Щита.`];
    }
    case "energy_coffee": {
      const e = n("energy", 2), dr = n("draw", 2), rg = n("rage", 10);
      return [`+${e} ОД · +${dr}к · 1/бой`, `+${e} ОД, добор ${dr} карт и +${rg}% Ярости (1 раз за бой).`];
    }
    case "cassette_rewind": {
      const b = n("block", 7), dr = n("draw", 1), ct = n("crit_turns", 2);
      return [`+${b} щит · +${dr}к · +20% крит`, `Поддержка: +${b} Щита, +${dr} карта и +20% к Криту на ${ct} хода.`];
    }
    case "biysk_fist": {
      const d = n("dmg", 18), cr = pct("crit", 0.2), a = n("atk_strip", 3);
      return [`${d} ур. · +${cr}% крит`, `${d} урона (+${cr}% к Криту) и сбивает до ${a} АТК врага.`];
    }
    case "toxic_gossip": {
      const d = n("dmg", 4), vl = n("vuln", 2), p = n("poison", 4);
      return [`${d} ур. · Уязв. · +${p} Яд`, `${d} урона, Уязвимость (+35% урона) на ${vl} хода и +${p} Яда.`];
    }
    case "leg_biysk_queen": {
      const d = n("dmg", 30), b = n("block", 14), rg = n("rage", 25);
      return [`ЛЕГЕНДА · ${d} пробив · КД 5`, `ЛЕГЕНДАРНАЯ (КД 5 х.): ${d} урона сквозь Щит (100% КРИТ!), +${b} Щита и +${rg}% Ярости.`];
    }
    case "leg_venereal_storm": {
      const d = n("dmg", 16), p = n("poison", 10);
      return [`ЛЕГЕНДА · +${p} Яд · КД 5`, `ЛЕГЕНДАРНАЯ (КД 5 х.): ${d} чистого ур., +${p} Яда, -35% АТК и Уязвимость на 2 хода.`];
    }
    case "leg_grandma_bat": {
      const d = n("dmg", 26);
      return [`ЛЕГЕНДА · ${d} ур.+СТАН · КД 5`, `ЛЕГЕНДАРНАЯ (КД 5 х.): ${d} урона сквозь Щит, 100% СТАН на 1 ход и обнуляет бонус АТК врага.`];
    }
    case "leg_iron_sisterhood": {
      const hl = n("heal", 20), b = n("block", 18), e = n("energy", 1);
      return [`ЛЕГЕНДА · +${hl} HP · +${b} щит`, `ЛЕГЕНДАРНАЯ (КД 5 х.): +${hl} HP, +${b} Щита, снимает ВСЕ дебаффы и +${e} ОД.`];
    }
    case "leg_vhs_glitch": {
      const e = n("energy", 2), dr = n("draw", 3), ct = n("crit_turns", 2), rg = n("rage", 20);
      return [`ЛЕГЕНДА · +${e} ОД · +${dr}к · КД 5`, `ЛЕГЕНДАРНАЯ (КД 5 х.): +${e} ОД, добор ${dr} карт, +40% к Криту на ${ct} хода и +${rg}% Ярости.`];
    }
    default:
      return describeCardLevel(lv, lvlNum, baseCd);
  }
}

function applyEnemyOverride(enemy: AnyObj, ov: AnyObj | undefined, hpMult: number, dmgMult: number, scoreMult: number): void {
  const o = ov || {};
  if ("max_hp" in o) enemy.max_hp = Math.max(1, Math.trunc(Number(o.max_hp)));
  if (hpMult !== 1) enemy.max_hp = scalePositive(Number(enemy.max_hp || 0), hpMult);
  if ("score_reward" in o) enemy.score_reward = Math.max(0, Math.trunc(Number(o.score_reward)));
  if (scoreMult !== 1) enemy.score_reward = Math.max(0, Math.round(Number(enemy.score_reward || 0) * scoreMult));

  const moveOvs: AnyObj = o.moves && typeof o.moves === "object" ? o.moves : {};
  for (const [idx, mv] of (enemy.moves || []).entries()) {
    const m: AnyObj = moveOvs[String(idx)] || moveOvs[mv.id] || {};
    if ("dmg" in m) mv.dmg = Math.max(0, Math.trunc(Number(m.dmg)));
    if ("block" in m) mv.block = Math.max(0, Math.trunc(Number(m.block)));
    if ("heal" in m) mv.heal = Math.max(0, Math.trunc(Number(m.heal)));
    if (dmgMult !== 1 && Number(mv.dmg || 0) > 0) mv.dmg = scalePositive(Number(mv.dmg), dmgMult);
  }

  const p2 = enemy.phase2;
  if (p2 && typeof p2 === "object") {
    if (hpMult !== 1 && Number(p2.shield || 0) > 0) p2.shield = scalePositive(Number(p2.shield), hpMult);
    const em = p2.extra_move;
    if (em && typeof em === "object") {
      if (hpMult !== 1 && Number(em.block || 0) > 0) em.block = scalePositive(Number(em.block), hpMult);
      if (dmgMult !== 1 && Number(em.dmg || 0) > 0) em.dmg = scalePositive(Number(em.dmg), dmgMult);
    }
  }
}

function normalizeTesters(raw: unknown): Array<{ uid: number | null; username: string; label: string }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ uid: number | null; username: string; label: string }> = [];
  const seenUids = new Set<number>();
  const seenNames = new Set<string>();
  for (const item of raw) {
    let uid: number | null = null;
    let username = "";
    let label = "";
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const obj = item as AnyObj;
      const rawUid = obj.uid;
      if (rawUid !== null && rawUid !== undefined && /^-?\d+$/.test(String(rawUid).trim())) uid = Number(rawUid);
      username = String(obj.username || "").trim().replace(/^@/, "").toLowerCase();
      label = String(obj.label || "").trim();
    } else if (typeof item === "number" && Number.isInteger(item)) {
      uid = item;
    } else if (typeof item === "string") {
      const s = item.trim();
      if (/^-?\d+$/.test(s)) uid = Number(s);
      else username = s.replace(/^@/, "").toLowerCase();
    }
    if (uid === null && !username) continue;
    if (uid !== null && seenUids.has(uid)) continue;
    if (username && seenNames.has(username)) continue;
    if (uid !== null) seenUids.add(uid);
    if (username) seenNames.add(username);
    if (!label) label = username ? `@${username}` : `id:${uid}`;
    out.push({ uid, username, label });
  }
  return out;
}

function settingsFromOverrides(ov: AnyObj, includeTesters = false): AnyObj {
  const s: AnyObj = ov.settings || {};
  return {
    maintenance: Boolean(s.maintenance ?? false),
    maintenance_msg: String(s.maintenance_msg || "Игра на техобслуживании — скоро вернёмся!"),
    maintenance_testers: includeTesters ? normalizeTesters(s.maintenance_testers) : [],
    freeze_leaderboard: Boolean(s.freeze_leaderboard ?? false),
    announcement: String(s.announcement || "").trim(),
    patch_note_id: String(s.patch_note_id || "").trim(),
    patch_note_text: String(s.patch_note_text || "").trim(),
    features: normalizeFeatures(s.features),
    legacy_policy: { ...LEGACY_POLICY },
  };
}

/** Server-side admin settings (includes the tester list, which must never leak to the public config). */
export function adminSettingsFromOverrides(ov: AnyObj): AnyObj {
  return settingsFromOverrides(ov, true);
}

const cache = new Map<string, GameConfig>();

export function buildGameConfig(overrides: AnyObj, activeEventId: string): GameConfig {
  const raidEvents: AnyObj[] = (BASE.raid_events || []) as AnyObj[];
  const activeRaid = raidEvents.find((e) => e.id === activeEventId || e.event_id === activeEventId) || raidEvents[0] || null;
  if (!overrides || Object.keys(overrides).length === 0) {
    return {
      ...BASE,
      admin_settings: settingsFromOverrides(overrides || {}),
      raid_event: activeRaid ? structuredClone(activeRaid) : null,
    };
  }
  const key = `${activeEventId}|${JSON.stringify(overrides)}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const cfg: GameConfig = structuredClone(BASE);
  const mult = overrides.multipliers || {};
  const enemyHpMult = Math.max(0.1, Math.min(10, Number(mult.enemy_hp ?? 1)));
  const enemyDmgMult = Math.max(0.1, Math.min(10, Number(mult.enemy_dmg ?? 1)));
  const playerDmgMult = Math.max(0.1, Math.min(10, Number(mult.player_dmg ?? 1)));
  const scoreMult = Math.max(0, Math.min(20, Number(mult.score ?? 1)));

  const heroOv = overrides.hero || {};
  const hero = cfg.hero;
  if ("max_hp" in heroOv) hero.max_hp = Math.max(10, Math.trunc(Number(heroOv.max_hp)));
  if ("energy_per_turn" in heroOv) hero.energy_per_turn = Math.max(1, Math.min(10, Math.trunc(Number(heroOv.energy_per_turn))));
  if ("ult_dmg" in heroOv) hero.ult.dmg = Math.max(1, Math.trunc(Number(heroOv.ult_dmg)));
  if ("ult_dmg_high" in heroOv) hero.ult.dmg_high = Math.max(1, Math.trunc(Number(heroOv.ult_dmg_high)));
  if ("ult_block" in heroOv) hero.ult.block = Math.max(0, Math.trunc(Number(heroOv.ult_block)));
  if (playerDmgMult !== 1) {
    hero.ult.dmg = scalePositive(Number(hero.ult.dmg), playerDmgMult);
    hero.ult.dmg_high = scalePositive(Number(hero.ult.dmg_high), playerDmgMult);
  }
  if (Object.keys(heroOv).length || playerDmgMult !== 1) {
    const d0 = Number(hero.ult.dmg || 9);
    const hits = Number(hero.ult.hits || 4);
    const hitStr = hits > 1
      ? `${Array.from({ length: hits }, (_, i) => d0 + i * 3).join("/")} урона сквозь Щит (${hits} нарастающих удара, шанс ${Math.round(Number(hero.ult.effect_chance ?? 0.33) * 100)}% на эффект)`
      : `${d0} чистого урона сквозь Щит`;
    hero.ult.desc = `${hitStr}${Number(hero.ult.block || 0) > 0 ? `, +${hero.ult.block} Щита` : ""}.`;
    // The client reads CONFIG.heroes[hid] (CONFIG.hero is only a fallback), so mirror the edits there.
    const mirror = cfg.heroes?.[hero.id];
    if (mirror) {
      mirror.max_hp = hero.max_hp;
      mirror.energy_per_turn = hero.energy_per_turn;
      mirror.ult = { ...mirror.ult, ...hero.ult };
    }
  }

  const cardsOv: AnyObj = overrides.cards || {};
  const scalable = ["dmg", "base", "block", "poison", "heal", "self_dmg"];
  for (const [cid, card] of Object.entries(cfg.cards) as Array<[string, AnyObj]>) {
    const cOv: AnyObj = cardsOv[cid] || {};
    if ("cost" in cOv) card.cost = Math.max(0, Math.min(6, Math.trunc(Number(cOv.cost))));
    const levels: AnyObj[] = card.levels || [];
    const baseLv = levels[0] || {};
    let changed = false;
    for (const sk of scalable) {
      if (sk in cOv && levels.length) {
        changed = true;
        const orig = Number(baseLv[sk] ?? 0);
        const next = Math.max(0, Math.trunc(Number(cOv[sk])));
        levels.forEach((lv, idx) => {
          if (idx === 0 || orig <= 0) {
            lv[sk] = next + (idx > 0 && orig === 0 && sk in lv ? Math.trunc(Number(lv[sk])) - Math.trunc(orig) : 0);
          } else {
            lv[sk] = Math.max(0, Math.round(Number(lv[sk] ?? 0) * (next / orig)));
          }
        });
      }
    }
    if (playerDmgMult !== 1) {
      for (const lv of levels) {
        if ("dmg" in lv && Number(lv.dmg) > 0) {
          lv.dmg = scalePositive(Number(lv.dmg), playerDmgMult);
          changed = true;
        }
        if ("base" in lv && Number(lv.base) > 0) {
          lv.base = scalePositive(Number(lv.base), playerDmgMult);
          changed = true;
        }
      }
    }
    if (changed && levels.length) {
      levels.forEach((lv, idx) => {
        const [sd, ld] = rebuildCardLevelTexts(cid, lv, lv.short_desc || "", lv.desc || "", idx + 1, Number(card.cooldown || 0));
        lv.short_desc = sd;
        lv.desc = ld;
      });
      card.short_desc = levels[0].short_desc;
      card.desc = levels[0].desc;
    }
  }

  const enemiesOv: AnyObj = overrides.enemies || {};
  for (const boss of cfg.bosses || []) {
    applyEnemyOverride(boss, enemiesOv[boss.id], enemyHpMult, enemyDmgMult, scoreMult);
    for (const creep of boss.creeps || []) applyEnemyOverride(creep, enemiesOv[creep.id], enemyHpMult, enemyDmgMult, scoreMult);
  }

  const alliesOv: AnyObj = overrides.allies || {};
  if (alliesOv.liza) {
    const lov = alliesOv.liza;
    const liza = cfg.allies.liza;
    if ("cooldown" in lov) liza.cooldown = Math.max(1, Math.min(10, Math.trunc(Number(lov.cooldown))));
    if ("required_uses" in lov) liza.ult.required_uses = Math.max(1, Math.min(10, Math.trunc(Number(lov.required_uses))));
    if ("ult_dmg" in lov) liza.ult.poison_instant = Math.max(1, Math.trunc(Number(lov.ult_dmg)));
    if ("ult_poison" in lov) liza.ult.poison_stacks = Math.max(0, Math.trunc(Number(lov.ult_poison)));
    if ("skill1_block" in lov) liza.skills[0].block = Math.max(0, Math.trunc(Number(lov.skill1_block)));
    if ("skill1_dmg" in lov) liza.skills[0].dmg = Math.max(0, Math.trunc(Number(lov.skill1_dmg)));
    if ("skill2_dmg" in lov) liza.skills[1].dmg = Math.max(0, Math.trunc(Number(lov.skill2_dmg)));
    const [s0, s1, lu] = [liza.skills[0], liza.skills[1], liza.ult];
    s0.desc = `+${s0.block ?? 11} Щита, Отражение 50% урона на 1 ход и ${s0.dmg ?? 5} урона язвой`;
    s1.desc = `Снимает Щит и ярость босса, ${s1.dmg ?? 7} урона и -35% атаки врага (2 х.)`;
    lu.desc = "Раз в бою возвращает ГГ к жизни с 50% HP. Авторская отсылка — не трогать.";
  }
  if (alliesOv.rita) {
    const rov = alliesOv.rita;
    const rita = cfg.allies.rita;
    if ("cooldown" in rov) rita.cooldown = Math.max(1, Math.min(10, Math.trunc(Number(rov.cooldown))));
    if ("required_uses" in rov) rita.ult.required_uses = Math.max(1, Math.min(10, Math.trunc(Number(rov.required_uses))));
    if ("ult_heal" in rov) rita.ult.heal = Math.max(0, Math.trunc(Number(rov.ult_heal)));
    if ("ult_block" in rov) rita.ult.block = Math.max(0, Math.trunc(Number(rov.ult_block)));
    if ("ult_dmg" in rov) rita.ult.dmg = Math.max(1, Math.trunc(Number(rov.ult_dmg)));
    if ("ult_dmg_high" in rov) rita.ult.dmg_high = Math.max(1, Math.trunc(Number(rov.ult_dmg_high)));
    if ("skill1_dmg" in rov) rita.skills[0].dmg = Math.max(1, Math.trunc(Number(rov.skill1_dmg)));
    if ("skill1_dmg_high" in rov) rita.skills[0].dmg_high = Math.max(1, Math.trunc(Number(rov.skill1_dmg_high)));
    if ("skill2_heal" in rov) rita.skills[1].heal = Math.max(0, Math.trunc(Number(rov.skill2_heal)));
    const [s0, s1, ru] = [rita.skills[0], rita.skills[1], rita.ult];
    s0.desc = `${s0.dmg ?? 15} урона (${s0.dmg_high ?? 21} по 8-10/10!) сквозь Щит и -35% атаки врага (2 х.)`;
    s1.desc = `Лечит +${s1.heal ?? 14} HP (спасает от гастрита) и снимает все дебаффы`;
    ru.desc = "12 урона всем врагам и суммонам, Стан суммонам на 1 ход. Бабушкина бита не знает пощады.";
  }

  cfg.multipliers = { enemy_hp: enemyHpMult, enemy_dmg: enemyDmgMult, player_dmg: playerDmgMult, score: scoreMult };
  cfg.admin_settings = settingsFromOverrides(overrides);
  cfg.raid_event = activeRaid ? structuredClone(activeRaid) : null;

  if (cache.size > 8) cache.clear();
  cache.set(key, cfg);
  return cfg;
}

export function baseGameConfig(): GameConfig {
  return BASE;
}
