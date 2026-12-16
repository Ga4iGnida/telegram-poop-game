// Module: combat_ults.js — Hero Ultimates & pure combat formulas

const CombatFormulas = {
  calcUltMultiplier({ raidUltMult = 0, isRaidPhase5 = false, talentUltMult = 0, atkPct = 0, comboAtkPct = 0, combo = 0, heroDmgBuffPct = 0, heroDmgBuffTurns = 0 }) {
    const raidMult = (1 + raidUltMult) * (isRaidPhase5 ? 1.25 : 1);
    const comboBonus = comboAtkPct * Math.max(0, combo - 1);
    const buffBonus = heroDmgBuffTurns > 0 ? heroDmgBuffPct : 0;
    return raidMult * (1 + talentUltMult) * (1 + atkPct + comboBonus + buffBonus);
  },

  calcBossIncomingDamage({ baseDmg = 0, atkBonus = 0, tempAtkBonus = 0, weakTurns = 0, hits = 1, hasExtraHit = false, isLightning = false, heroBlock = 0 }) {
    const single = Math.max(0, Math.round((baseDmg + atkBonus + tempAtkBonus) * (weakTurns > 0 ? 0.65 : 1)));
    const total = single * Math.max(1, hits)
      + (hasExtraHit && baseDmg > 0 ? Math.round(single * 0.5) : 0)
      + (isLightning ? Math.round(heroBlock) : 0);
    return { single, total };
  },

  calcSynergyNext(currentCount, threshold = 3) {
    const next = (currentCount || 0) + 1;
    if (next >= threshold) return { triggered: true, nextCount: 0 };
    return { triggered: false, nextCount: next };
  },
};

if (typeof window !== "undefined") {
  window.CombatFormulas = CombatFormulas;
}

async function triggerUlt() {
  if (!state || state.busy) return;
  if (COMBAT_CAPTURE && COMBAT_CAPTURE.pending) return;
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
  ensureCombatCapture();
  if (!(await beginServerAction({ type: "ult" }))) return;
  recordCombatAction({ type: "ult" });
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
    const isSonyaRaid = state.boss && state.boss.id === "sonya_boss";
    const stampTxt = isSonyaRaid ? "В ЧС И СПАТЬ!" : "СТРАПОНЕССА!";
    spawnSticker("boss-float-layer", stampTxt, "rita");
    const sov = $("secret-ult-overlay");
    if (sov && (typeof canPlayFullScreenFx !== "function" || canPlayFullScreenFx())) {
      if ($("secret-ult-title") && su.name) $("secret-ult-title").textContent = String(su.name).toUpperCase();
      if ($("secret-ult-sub")) {
        $("secret-ult-sub").textContent = su.subtitle || `${state.boss.name || "Босс"} получает сокрушительный секретный приём!`;
      }
      if ($("secret-ult-desc")) {
        $("secret-ult-desc").textContent = `${dealt + sr.dmg} чистого урона сквозь броню · +${su.block} Щита · СТАН`;
      }
      const stampEl = sov.querySelector(".secret-impact-stamp");
      if (stampEl) stampEl.textContent = stampTxt;
      sov.classList.remove("hidden");
      setTimeout(() => sov.classList.add("hidden"), VIS(su.duration_ms || 5000));
    }
    logMsg(`СЕКРЕТНЫЙ ПРИЁМ «${su.name}»! -${dealt + sr.dmg} чистого урона, +${su.block} Щита!`);
    finishCombatAction();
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
  const ultMult = CombatFormulas.calcUltMultiplier({
    raidUltMult: (state.mode === "raid" && state.raid && state.raid.bonuses) ? (state.raid.bonuses.ult_mult || 0) : 0,
    isRaidPhase5: !!(state.mode === "raid" && state.boss && state.boss.phaseNum === 5),
    talentUltMult: tStats.ult_mult || 0,
    atkPct: T("atk_pct"),
    comboAtkPct: T("combo_atk_pct"),
    combo: state.hero.combo || 0,
    heroDmgBuffPct: state.hero.heroDmgBuffPct || 0,
    heroDmgBuffTurns: state.hero.heroDmgBuffTurns || 0,
  });
  let dealtTotal = 0;
  let extraLog = "";
  const applied = [];
  let jenyaStage = null;
  let ultStage = null;
  activeAttackLabel = "УЛЬТА";
  const b = state.boss;
  const h = state.hero;
  if (typeof playHeroPose === "function") playHeroPose("ult", 700);

  if (hid === "tanya" && ult.hits > 1) {
    const chance = T("ult_debuff_chance") || ult.effect_chance || 0.33;
    const fxPool = ["stun", "burn", "vuln", "shred"];
    const hitList = [];
    let anyCrit = false;
    for (let i = 0; i < ult.hits; i++) {
      const perHit = Math.max(1, Math.round(((Number(ult.dmg) || 9) + i * 3) * ultMult));
      let hitDmg = dealDamageToBoss(perHit, { pierce: true, direct: false, applyDepression: false, canCrit: true });
      if (state._lastHitCrit) anyCrit = true;
      const hitFx = [];
      if (combatRandom() < chance) {
        const pick = fxPool[Math.floor(combatRandom() * fxPool.length)];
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
      const hit5 = dealDamageToBoss(perHit5, { pierce: true, direct: false, applyDepression: false, canCrit: true });
      dealtTotal += hit5;
      applied.push("5-й удар стулом");
      hitList.push({ dmg: hit5, fx: "5-Й УДАР!" });
    }
    ultStage = { kind: "tanya", hits: hitList, total: dealtTotal };
    extraLog = applied.length ? ` · Эффекты: ${applied.join(", ")}` : "";
  } else if (hid === "rita") {
    const stolenShield = Math.max(0, b.block || 0);
    const atkPool = (b.atkBonus || 0) + (b.tempAtkBonus || 0);
    const stolenAtk = Math.max(0, atkPool);
    b.block = 0;
    if (atkPool > 0) { b.atkBonus = 0; b.tempAtkBonus = 0; }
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
    if (sov && (typeof canPlayFullScreenFx !== "function" || canPlayFullScreenFx())) {
      sov.classList.remove("hidden");
      setTimeout(() => sov.classList.add("hidden"), VIS(2200));
    }
    extraLog = ` · ${applied.join(", ")}`;
  } else if (hid === "liza") {
    const rawDmg = Math.max(1, Number(ult.dmg || 14));
    const poisonVal = Math.max(1, Number(ult.poison || 10));
    const weakTurns = Math.max(1, Number(ult.weak || 2));
    const vulnTurns = Math.max(1, Number(ult.vuln || 2));
    dealtTotal = dealDamageToBoss(rawDmg, { pierce: true, direct: false, applyDepression: false });
    applyBossPoison(poisonVal);
    b.weakTurns = Math.max(b.weakTurns || 0, debuffDur(weakTurns));
    b.vulnTurns = Math.max(b.vulnTurns || 0, debuffDur(vulnTurns));
    ultStage = { kind: "liza", dealt: dealtTotal, poison: poisonVal, weak: weakTurns, vuln: vulnTurns };
    applied.push(`-${dealtTotal} ур.`, `Яд+${poisonVal}`, `Слабость ${weakTurns}х`, `Уязв. ${vulnTurns}х`);
    extraLog = ` · Сильный яд: -${dealtTotal} ур., +${poisonVal} Яда, Слабость ${weakTurns} х., Уязвимость ${vulnTurns} х.`;
  } else if (hid === "artem") {
    h.skipEnemyTurn = ult.skip_enemy_turn || 1;
    grantHeroDmgBuff(ult.dmg_buff_pct || 0.5, ult.dmg_buff_turns || 1);
    ultStage = { kind: "artem", cut: Math.round((ult.dmg_buff_pct || 0.5) * 100), skip: h.skipEnemyTurn };
    applied.push("Ход врага пропущен", `+${Math.round((ult.dmg_buff_pct || 0.5) * 100)}% урона (${ult.dmg_buff_turns || 1} х.)`);
    extraLog = ` · ${applied.join(", ")}`;
  } else if (hid === "jenya") {
    sfx("betSpin");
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
    if (jackpot) {
      jenyaApplyDrum(rolls[0]);
      jenyaApplyDrum(rolls[0]);
      applied.push("ДЖЕКПОТ ×3");
    }
    extraLog = ` · Барабаны: ${applied.join(", ")}`;
    jenyaStage = { outcomes, jackpot, dealt: Math.max(0, (state.totalDamage || 0) - totalBefore) };
  } else if (hid === "ruslan") {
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
    finishCombatAction();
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
    finishCombatAction();
    showUltFx(dealtTotal, true);
    playAnimeFX("heavy", "boss-float-layer", { label: "УЛЬТА!" });
    if (dealtTotal > 0) spawnFloat("boss-float-layer", `-${dealtTotal} УЛЬТА!`, "crit");
    if (!ultStage) sfx("ult");
    logMsg(`УЛЬТА «${ult.name}»! ${dealtTotal > 0 ? `-${dealtTotal} ур.` : "эффект"}${ult.block ? `, +${ult.block} Щит` : ""}${extraLog}!`);
    if (!checkBattleOutcome(VIS(1150))) {
      renderBattle();
      saveRunProgress();
    }
  };
  if (ultStage) {
    showHeroUltScene(ultStage, ult, finish);
    return;
  }
  finish();
}
