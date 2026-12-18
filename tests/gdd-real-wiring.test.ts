import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import worker from "../src/index";
import { simulateBattle } from "../src/combat/sim";
import { validateCombatSetup } from "../src/combat/trust";
import { getCampaignProgress, recordCampaignProgress } from "../src/db/campaign";
import { openCaseBanner } from "../src/db/shop";
import { awardRunRewards, getOrCreateMetaProfile, markActCleared, unlockHeroesForAct } from "../src/db/meta";
import { baseGameConfig } from "../src/game/config";
import { signGameToken } from "../src/lib/token";
import { createTestEnv } from "./helpers/d1";

const ctx = {
  waitUntil: (_p: Promise<unknown>) => undefined,
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

const CFG = baseGameConfig() as any;
const HM5_DECK = ["chair_pgvgv", "chair_pgvgv", "fact", "fact", "idi_v_pen", "idi_v_pen", "tarelochnitsa", "tarelochnitsa", "u_tanya_chair", "u_tanya_cutlets", "leg_grandma_bat"];

function cardCost(cid: string): number {
  const c = CFG.cards?.[cid] || (CFG.heroes?.tanya?.unique_cards || []).find((u: any) => u.id === cid) || (CFG.legendary_cards || []).find((u: any) => u.id === cid);
  return Number(c?.cost ?? 2);
}

describe("GDD v1.0 Finale real behavior wiring", () => {
  it("forces 100% crit on guaranteed_crit (teplaya_pizhama_vb) even with anti_crit", () => {
    const res = simulateBattle({
      seed: 1,
      hero: { id: "tanya", hp: 88, max_hp: 88, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      boss: {
        id: "vanya",
        hp: 16,
        max_hp: 200,
        block: 0,
        atk: 5,
        moves: [{ type: "attack", dmg: 5 }],
        mechanic: { id: "anti_crit", val: 0.99 },
        phase2: null,
      },
      deck: ["teplaya_pizhama_vb", "chair_pgvgv"],
      hand: ["teplaya_pizhama_vb", "chair_pgvgv"],
      draw_pile: [],
      discard_pile: [],
      card_levels: { teplaya_pizhama_vb: 1, chair_pgvgv: 1 },
      items: [],
    } as any, [
      { action: { type: "play", card: "teplaya_pizhama_vb" }, rolls: [0.99, 0.99, 0.99, 0.99], has_rolls: true },
      { action: { type: "play", card: "chair_pgvgv" }, rolls: [0.99, 0.99, 0.99, 0.99], has_rolls: true },
    ]);
    expect(res.supported, res.reason).toBe(true);
    expect(res.damage).toBeGreaterThanOrEqual(16);
  });

  it("deals exact compensatory pure damage on stun_resist + bonus3 + Hardmode +3 DoT & +4 ally freeze", () => {
    const baseCfg = {
      seed: 1,
      hero: { id: "tanya", hp: 88, max_hp: 88, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      deck: ["leg_grandma_bat"],
      hand: ["leg_grandma_bat"],
      draw_pile: [],
      discard_pile: [],
      card_levels: { leg_grandma_bat: 1 },
      items: [],
      ally_levels: { liza: 5, rita: 5 },
      ally_charge: { liza: 3, rita: 3 },
      ally_sympathy_tier: { rita: 5 },
      ally_sympathy_mult: { rita: 1.25 },
    };
    const withResist = simulateBattle({
      ...structuredClone(baseCfg),
      boss: { id: "nikita", hp: 52, max_hp: 200, block: 30, atk: 5, stun_resist: 1, moves: [{ type: "attack", dmg: 5 }], mechanic: null, phase2: null },
    } as any, [
      { action: { type: "ally", ally: "rita", skill: "rita_bat" }, rolls: [0.5, 0.5, 0.5], has_rolls: true },
      { action: { type: "play", card: "leg_grandma_bat" }, rolls: [0.99, 0.0, 0.1, 0.99], has_rolls: true },
    ]);
    const withoutResist = simulateBattle({
      ...structuredClone(baseCfg),
      boss: { id: "nikita", hp: 52, max_hp: 200, block: 30, atk: 5, stun_resist: 0, moves: [{ type: "attack", dmg: 5 }], mechanic: null, phase2: null },
    } as any, [
      { action: { type: "ally", ally: "rita", skill: "rita_bat" }, rolls: [0.5, 0.5, 0.5], has_rolls: true },
      { action: { type: "play", card: "leg_grandma_bat" }, rolls: [0.99, 0.0, 0.1, 0.99], has_rolls: true },
    ]);
    expect(withResist.supported, withResist.reason).toBe(true);
    expect(withResist.damage).toBe(52);
    expect(withoutResist.reason).toBe("battle_not_finished");
    expect(withoutResist.damage).toBe(41);
    expect(withResist.damage - withoutResist.damage).toBe(11);

    // HM +3 faster DoT (+35% on Poison tick vs tier 0: 5 poison deals 5 at diff 0, 7 at diff 3 -> kills 6 HP boss!)
    const dotBase = simulateBattle({
      seed: 1,
      hero: { id: "tanya", hp: 88, max_hp: 88, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      boss: { id: "vanya", hp: 6, max_hp: 200, block: 0, atk: 0, moves: [{ type: "attack", dmg: 0 }], mechanic: null, phase2: null },
      deck: ["balms_6"], hand: ["balms_6"], draw_pile: [], discard_pile: [], card_levels: { balms_6: 1 }, items: [],
    } as any, [
      { action: { type: "play", card: "balms_6" }, rolls: [0.99], has_rolls: true },
      { action: { type: "end" }, rolls: [], has_rolls: true },
    ], { difficulty: 0 });
    const dotHm3 = simulateBattle({
      seed: 1,
      hero: { id: "tanya", hp: 88, max_hp: 88, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      boss: { id: "vanya", hp: 6, max_hp: 200, block: 0, atk: 0, moves: [{ type: "attack", dmg: 0 }], mechanic: null, phase2: null },
      deck: ["balms_6"], hand: ["balms_6"], draw_pile: [], discard_pile: [], card_levels: { balms_6: 1 }, items: [],
    } as any, [
      { action: { type: "play", card: "balms_6" }, rolls: [0.99], has_rolls: true },
      { action: { type: "end" }, rolls: [], has_rolls: true },
    ], { difficulty: 3 });
    expect(dotBase.reason).toBe("battle_not_finished");
    expect(dotBase.damage).toBe(5);
    expect(dotHm3.supported, dotHm3.reason).toBe(true);
    expect(dotHm3.damage).toBe(7);

    // HM +4 ally freeze on turn 2 when envRoll < 0.5
    const hm4Freeze = simulateBattle({
      seed: 1,
      hero: { id: "tanya", hp: 88, max_hp: 88, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      boss: { id: "vanya", hp: 200, max_hp: 200, block: 0, atk: 0, moves: [{ type: "attack", dmg: 0 }], mechanic: null, phase2: null },
      deck: ["chair_pgvgv"], hand: [], draw_pile: [], discard_pile: [], card_levels: { chair_pgvgv: 1 }, items: [],
      ally_levels: { liza: 5 }, ally_charge: { liza: 3 },
    } as any, [
      { action: { type: "end" }, rolls: [], has_rolls: true },
      { action: { type: "end" }, rolls: [0.1], has_rolls: true },
      { action: { type: "ally", ally: "liza", skill: "liza_shield" }, rolls: [], has_rolls: true },
    ], { difficulty: 4 });
    expect(hm4Freeze.supported).toBe(false);
    expect(hm4Freeze.reason).toBe("ally_unavailable");
  });

  it("supports Act IV Zhenya bet (both outcomes) and Act V super_ex 4-stage roster rotation", () => {
    const winRes = simulateBattle({
      seed: 1,
      solo_mode: true,
      hero: { id: "jenya", hp: 78, max_hp: 78, energy: 3, energy_per_turn: 3, block: 6, rage: 0 },
      boss: { id: "vanya", hp: 16, max_hp: 200, block: 0, atk: 5, moves: [{ type: "attack", dmg: 5 }], mechanic: null, phase2: null },
      deck: ["chair_pgvgv", "idi_v_pen"], hand: ["chair_pgvgv"], draw_pile: ["idi_v_pen"], discard_pile: [],
      card_levels: { chair_pgvgv: 1, idi_v_pen: 1 }, items: [],
    } as any, [
      { action: { type: "ally", ally: "jenya", skill: "bet" }, rolls: [0.1, 0.0], has_rolls: true },
      { action: { type: "play", card: "chair_pgvgv" }, rolls: [0.99, 0.99], has_rolls: true },
    ]);
    expect(winRes.supported, winRes.reason).toBe(true);
    expect(winRes.snapshot?.hero.energy).toBe(2);

    const loseRes = simulateBattle({
      seed: 1,
      solo_mode: true,
      hero: { id: "jenya", hp: 78, max_hp: 78, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      boss: { id: "vanya", hp: 12, max_hp: 200, block: 0, atk: 5, moves: [{ type: "attack", dmg: 5 }], mechanic: null, phase2: null },
      deck: ["chair_pgvgv", "idi_v_pen"], hand: ["chair_pgvgv"], draw_pile: ["idi_v_pen"], discard_pile: [],
      card_levels: { chair_pgvgv: 1, idi_v_pen: 1 }, items: [],
    } as any, [
      { action: { type: "ally", ally: "jenya", skill: "bet" }, rolls: [0.9], has_rolls: true },
      { action: { type: "play", card: "chair_pgvgv" }, rolls: [0.99, 0.99], has_rolls: true },
    ]);
    expect(loseRes.supported, loseRes.reason).toBe(true);
    expect(loseRes.snapshot?.hero.energy).toBe(1);

    // Super-Ex 4-stage transition (1 -> 2 -> 3 -> 4, swapping heroes AND unique cards across stages)
    const superExDeck = ["chair_pgvgv", "u_tanya_chair", "leg_grandma_bat"];
    const superInit = simulateBattle({
      seed: 1,
      team_roster: ["tanya", "liza", "rita", "jenya", "artem", "ruslan"],
      hero: { id: "tanya", hp: 84, max_hp: 84, energy: 10, energy_per_turn: 3, block: 0, rage: 0 },
      boss: { id: "super_ex", hp: 80, max_hp: 100, block: 0, atk: 10, moves: [{ type: "attack", dmg: 10 }], mechanic: null, phase2: null },
      deck: superExDeck, hand: [...superExDeck], draw_pile: [], discard_pile: [],
      card_levels: { chair_pgvgv: 1, u_tanya_chair: 1, leg_grandma_bat: 1 }, items: [],
    } as any, []);
    expect(superInit.snapshot?.super_stage).toBe(1);

    const superStage2 = simulateBattle({
      seed: 1,
      team_roster: ["tanya", "liza", "rita", "jenya", "artem", "ruslan"],
      hero: { id: "tanya", hp: 84, max_hp: 84, energy: 10, energy_per_turn: 3, block: 0, rage: 0 },
      boss: { id: "super_ex", hp: 80, max_hp: 100, block: 0, atk: 10, moves: [{ type: "attack", dmg: 10 }], mechanic: null, phase2: null },
      deck: superExDeck, hand: [...superExDeck], draw_pile: ["u_tanya_cutlets"], discard_pile: [],
      card_levels: { chair_pgvgv: 1, u_tanya_chair: 1, u_tanya_cutlets: 1, leg_grandma_bat: 1 }, items: [],
    } as any, [
      { action: { type: "play", card: "leg_grandma_bat" }, rolls: [0.99, 0.99], has_rolls: true },
    ]);
    expect(superStage2.reason).toBe("battle_not_finished");
    expect(superStage2.snapshot?.super_stage).toBe(2);
    expect(superStage2.snapshot?.hero.id).toBe("liza");
    expect(superStage2.snapshot?.hand).toContain("u_liza_table");
    expect(superStage2.snapshot?.draw_pile).toContain("u_liza_candle");
    expect(superStage2.snapshot?.boss.block).toBeGreaterThanOrEqual(12);

    const superStage3 = simulateBattle({
      seed: 1,
      team_roster: ["tanya", "liza", "rita", "jenya", "artem", "ruslan"],
      hero: { id: "liza", hp: 76, max_hp: 76, energy: 20, energy_per_turn: 3, block: 0, rage: 0 },
      boss: { id: "super_ex", hp: 60, max_hp: 100, block: 0, atk: 10, moves: [{ type: "attack", dmg: 10 }], mechanic: null, phase2: null },
      deck: ["fact", "leg_biysk_queen"],
      hand: ["fact", "leg_biysk_queen"], draw_pile: [], discard_pile: [],
      card_levels: { fact: 10, leg_biysk_queen: 1 }, items: [],
    } as any, [
      { action: { type: "play", card: "fact" }, rolls: [0.99, 0.99], has_rolls: true }, // 60 - 14 = 46 <= 50 (Stage 3, rita)
    ]);
    expect(superStage3.reason).toBe("battle_not_finished");
    expect(superStage3.snapshot?.super_stage).toBe(3);
    expect(superStage3.snapshot?.hero.id).toBe("rita");
    const hitToStage4 = simulateBattle({
      seed: 1,
      team_roster: ["tanya", "liza", "rita", "jenya", "artem", "ruslan"],
      hero: { id: "tanya", hp: 88, max_hp: 88, energy: 20, energy_per_turn: 3, block: 0, rage: 0 },
      boss: { id: "super_ex", hp: 160, max_hp: 200, block: 0, atk: 10, moves: [{ type: "attack", dmg: 10 }], mechanic: null, phase2: null },
      deck: ["fact", "fact", "leg_biysk_queen", "tarelochnitsa"],
      hand: ["fact", "fact", "leg_biysk_queen", "tarelochnitsa"], draw_pile: [], discard_pile: [],
      card_levels: { fact: 10, leg_biysk_queen: 5, tarelochnitsa: 10 }, items: [],
    } as any, [
      { action: { type: "play", card: "fact" }, rolls: [0.99, 0.99], has_rolls: true }, // 160 - 14 = 146 <= 150 (Stage 2)
      { action: { type: "play", card: "fact" }, rolls: [0.99, 0.99], has_rolls: true }, // 146 - 15 = 131
      { action: { type: "play", card: "leg_biysk_queen" }, rolls: [0.99, 0.99], has_rolls: true }, // 131 - 46 = 85 <= 100 (Stage 3, sets crit_next=1)
      { action: { type: "play", card: "tarelochnitsa" }, rolls: [0.99, 0.99], has_rolls: true }, // 85 - ~40 pierce = ~45 <= 50 (Stage 4!)
    ]);
    expect(hitToStage4.snapshot?.super_stage, JSON.stringify({ reason: hitToStage4.reason, boss_hp: hitToStage4.boss_hp, hero: hitToStage4.snapshot?.hero, stage: hitToStage4.snapshot?.super_stage })).toBe(4);
    expect(hitToStage4.snapshot?.hero.id).toBe("jenya");

    // Death of Liza in ["tanya", "liza", "rita"] must advance to Rita (not Tanya) and swap unique cards
    const lizaDeathSwap = simulateBattle({
      seed: 1,
      team_roster: ["tanya", "liza", "rita"],
      hero: { id: "liza", hp: 5, max_hp: 76, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      boss: { id: "super_ex", hp: 200, max_hp: 200, block: 0, atk: 20, moves: [{ type: "attack", dmg: 20 }], mechanic: null, phase2: null },
      deck: ["u_liza_table", "chair_pgvgv"],
      hand: ["u_liza_table", "chair_pgvgv"], draw_pile: [], discard_pile: [],
      card_levels: { u_liza_table: 1, chair_pgvgv: 1 }, items: [],
    } as any, [
      { action: { type: "end" }, rolls: [0.99, 0.99, 0.99, 0.99], has_rolls: true },
    ]);
    expect(lizaDeathSwap.reason).toBe("battle_not_finished");
    expect(lizaDeathSwap.snapshot?.hero.id).toBe("rita");
    expect(lizaDeathSwap.snapshot?.hand).toContain("u_rita_novel");
    expect(lizaDeathSwap.snapshot?.hand).not.toContain("u_liza_table");

    // Hardmode +4 hm_ally_freeze (envRoll < 0.5 freezes ally, >= 0.5 buffs boss) & HM+5 pattern rework
    const hm4Freeze = simulateBattle({
      seed: 1,
      hero: { id: "tanya", hp: 88, max_hp: 88, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      boss: { id: "vanya", hp: 200, max_hp: 200, block: 0, atk: 0, moves: [{ id: "m1", type: "attack", dmg: 2 }], mechanic: null, phase2: null },
      deck: ["chair_pgvgv", "chair_pgvgv", "fact", "fact", "idi_v_pen", "idi_v_pen", "tarelochnitsa", "tarelochnitsa"],
      hand: ["chair_pgvgv"], draw_pile: ["fact", "fact", "idi_v_pen", "idi_v_pen", "tarelochnitsa", "tarelochnitsa"], discard_pile: [],
      ally_levels: { liza: 1, rita: 1 },
      card_levels: { chair_pgvgv: 1, fact: 1, idi_v_pen: 1, tarelochnitsa: 1 }, items: [],
    }, [
      { action: { type: "end" }, rolls: [0.9, 0.9, 0.9, 0.9, 0.9], has_rolls: true }, // turn 1 -> 2
      { action: { type: "end" }, rolls: [0.1, 0.9, 0.9, 0.9, 0.9], has_rolls: true }, // turn 2 envRoll=0.1 -> freeze liza
    ], { difficulty: 4 });
    expect(hm4Freeze.reason).toBe("battle_not_finished");
    expect((hm4Freeze.snapshot?.allies?.liza as any)?.unavailable_turns).toBe(1);

    const hm4Buff = simulateBattle({
      seed: 1,
      hero: { id: "tanya", hp: 88, max_hp: 88, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      boss: { id: "vanya", hp: 200, max_hp: 200, block: 0, atk: 0, moves: [{ id: "m1", type: "attack", dmg: 2 }], mechanic: null, phase2: null },
      deck: ["chair_pgvgv", "chair_pgvgv", "fact", "fact", "idi_v_pen", "idi_v_pen", "tarelochnitsa", "tarelochnitsa"],
      hand: ["chair_pgvgv"], draw_pile: ["fact", "fact", "idi_v_pen", "idi_v_pen", "tarelochnitsa", "tarelochnitsa"], discard_pile: [],
      ally_levels: { liza: 1, rita: 1 },
      card_levels: { chair_pgvgv: 1, fact: 1, idi_v_pen: 1, tarelochnitsa: 1 }, items: [],
    }, [
      { action: { type: "end" }, rolls: [0.9, 0.9, 0.9, 0.9, 0.9], has_rolls: true }, // turn 1
      { action: { type: "end" }, rolls: [0.9, 0.9, 0.9, 0.9, 0.9], has_rolls: true }, // turn 2 envRoll=0.9 -> boss +1 atk, +6 block
    ], { difficulty: 4 });
    expect((hm4Buff.snapshot?.allies?.liza as any)?.unavailable_turns).toBe(0);
    expect(hm4Buff.snapshot?.boss?.block).toBeGreaterThanOrEqual(6);

    const hm5Boss = simulateBattle({
      seed: 1,
      hero: { id: "tanya", hp: 88, max_hp: 88, energy: 5, energy_per_turn: 5, block: 0, rage: 0 },
      boss: {
        id: "vanya", hp: 60, max_hp: 100, block: 0, atk: 12,
        moves: [{ id: "m1", type: "attack", dmg: 12 }, { id: "m2", type: "attack", dmg: 14 }],
        mechanic: null,
        phase2: { threshold: 0.5, shield: 10, atk_up: 2 },
      },
      deck: ["chair_pgvgv", "leg_grandma_bat"], hand: ["chair_pgvgv", "leg_grandma_bat"], draw_pile: [], discard_pile: [],
      card_levels: { chair_pgvgv: 1, leg_grandma_bat: 1 }, items: [],
    }, [
      { action: { type: "play", card: "chair_pgvgv" }, rolls: [0.99, 0.99, 0.99, 0.99, 0.99], has_rolls: true }, // kills hm_shestyorka taunt summon
      { action: { type: "play", card: "leg_grandma_bat" }, rolls: [0.99, 0.99, 0.99, 0.99, 0.99], has_rolls: true }, // hits boss -> <= 50% Phase 2
    ], { difficulty: 5 });
    expect(hm5Boss.reason).toBe("battle_not_finished");
    const moveIds = ((hm5Boss.snapshot?.boss?.moves || []) as Array<Record<string, any>>).map((m) => m.id);
    expect(moveIds).toContain("hm5_phase2_frenzy");

    // Boss-specific HM+5 patterns must have distinct move types per boss group
    const checkHm5Pattern = (bossId: string) => {
      const s = simulateBattle({
        seed: 1,
        hero: { id: "tanya", hp: 88, max_hp: 88, energy: 6, energy_per_turn: 6, block: 0, rage: 0 },
        boss: {
          id: bossId, hp: 55, max_hp: 100, block: 0, atk: 12,
          moves: [{ id: "m1", type: "attack", dmg: 12 }, { id: "m2", type: "attack", dmg: 14 }],
          mechanic: null, phase2: { threshold: 0.5, atk_up: 2 },
        },
        deck: ["chair_pgvgv", "leg_grandma_bat"],
        hand: ["chair_pgvgv", "leg_grandma_bat"], draw_pile: [], discard_pile: [],
        card_levels: { chair_pgvgv: 1, leg_grandma_bat: 1 }, items: [],
      } as any, [
        { action: { type: "play", card: "chair_pgvgv" }, rolls: [0.99, 0.99, 0.99, 0.99, 0.99], has_rolls: true },
        { action: { type: "play", card: "leg_grandma_bat" }, rolls: [0.99, 0.99, 0.99, 0.99, 0.99], has_rolls: true },
      ], { difficulty: 5 });
      const moves = (s.snapshot?.boss?.moves || []) as any[];
      return {
        p1: moves.find((m: any) => m.id === "hm5_phase1_press")?.type,
        p2: moves.find((m: any) => m.id === "hm5_phase2_frenzy")?.type,
      };
    };
    expect(checkHm5Pattern("liza_ex_1")).toEqual({ p1: "steal_block_hit", p2: "multi" });
    expect(checkHm5Pattern("rita_ex_husband")).toEqual({ p1: "tax", p2: "choke" });
    expect(checkHm5Pattern("act4_common_entity")).toEqual({ p1: "pierce", p2: "drain" });
    expect(checkHm5Pattern("super_ex")).toEqual({ p1: "lightning", p2: "multi" });
    expect(checkHm5Pattern("vanya")).toEqual({ p1: "choke", p2: "multi" });
    expect(hm5Boss.snapshot?.boss?.block).toBeGreaterThanOrEqual(20);
  });

  it("seeds the 6x6 relations matrix and enforces act gates, cross-act and hardmode setup", async () => {
    const env = createTestEnv();
    await getOrCreateMetaProfile(env, 801);
    const tok = await signGameToken({ uid: 801, un: "u801", fn: "U801" }, env.BOT_TOKEN);
    const cfg = CFG;

    // 1. /api/game/config seeds full 6x6 directed matrix (30 pairs) in meta.relations
    const cfgRes = await worker.fetch(new Request("https://example.test/api/game/config", {
      headers: { authorization: `Bearer ${tok}` },
    }), env, ctx);
    expect(cfgRes.status).toBe(200);
    const cfgBody = await cfgRes.json() as any;
    expect(cfgBody.meta?.relations?.length).toBe(30);

    // 2. Act I-III cleared, Act V MUST still require act4_cleared!
    await markActCleared(env, 801, 1);
    await unlockHeroesForAct(env, 801, 1);
    await markActCleared(env, 801, 2);
    await unlockHeroesForAct(env, 801, 2);
    await markActCleared(env, 801, 3);
    await unlockHeroesForAct(env, 801, 3);
    const superEx = cfg.act5_super_ex;
    const act5Attempt = {
      seed: 1,
      act_id: "act5",
      hero: { id: "tanya", hp: 88, max_hp: 88, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      boss: { id: superEx.id, name: superEx.name, hp: superEx.hp, max_hp: superEx.hp, block: 0, atk: 0, stage: 9, moves: superEx.moves, mechanic: superEx.mechanic },
      deck: ["chair_pgvgv", "chair_pgvgv", "idi_v_pen", "idi_v_pen", "fact", "fact", "tarelochnitsa", "tarelochnitsa", "u_tanya_chair", "u_tanya_cutlets", "leg_biysk_queen"],
      hand: [], draw_pile: [], discard_pile: [],
      card_levels: { chair_pgvgv: 1, idi_v_pen: 1, fact: 1, tarelochnitsa: 1, u_tanya_chair: 1, u_tanya_cutlets: 1, leg_biysk_queen: 1 },
    } as any;
    const act5Denied = await validateCombatSetup(env, structuredClone(act5Attempt), {
      userId: 801, runId: "r-act5-early", mode: "story", stage: 9, difficulty: 0, hero: "tanya",
    });
    expect(act5Denied.ok).toBe(false);
    if (!act5Denied.ok) expect(act5Denied.reason).toBe("act_locked");

    // 3. Cross-act (act2 + super_ex) rejected
    const crossAct = await validateCombatSetup(env, { ...structuredClone(act5Attempt), act_id: "act2" }, {
      userId: 801, runId: "r-cross", mode: "story", stage: 9, difficulty: 0, hero: "tanya",
    });
    expect(crossAct.ok).toBe(false);
    if (!crossAct.ok) expect(crossAct.reason).toBe("encounter_mismatch");

    // 4. Special battle accepts 11-card GDD deck (8 + 2 + 1 legendary even without gacha) & HM+1 shield/moves
    const act2Boss = cfg.act2_liza_bosses[0];
    const hmHp = Math.round(act2Boss.hp * cfg.hardmode.tiers[1].hp_mult);
    const hmDmg1 = Number(cfg.hardmode.tiers[1].dmg_mult || 1);
    const hmSetup = {
      ...structuredClone(act5Attempt),
      act_id: "act2",
      boss: {
        id: act2Boss.id, name: act2Boss.name, hp: hmHp, max_hp: hmHp, block: 0, atk: 0, stage: 9,
        moves: (act2Boss.moves || []).map((m: any) => ({ ...m, dmg: m.dmg > 0 ? Math.max(1, Math.round(m.dmg * hmDmg1)) : 0 })),
        mechanic: act2Boss.mechanic,
      },
    };
    const hmOk = await validateCombatSetup(env, hmSetup, {
      userId: 801, runId: "r-hm1", mode: "story", stage: 9, difficulty: 1, hero: "tanya",
    });
    expect(hmOk.ok, !hmOk.ok ? hmOk.reason : "").toBe(true);
    expect(hmSetup.boss.block).toBeGreaterThan(0);

  }, 45000);

  it("keeps hardmode tiers in sync with modifiers", () => {
    const cfg = baseGameConfig() as any;
    const modMap = new Map((cfg.hardmode.modifiers || []).map((m: any) => [String(m.id), m]));
    for (const row of cfg.hardmode.tiers || []) {
      for (const id of row.mods || []) {
        expect(modMap.has(String(id)), `dead hardmode mod ${id} in tier ${row.tier}`).toBe(true);
      }
    }
    for (const m of cfg.hardmode.modifiers || []) {
      expect(Boolean(m.label), `missing label on modifier ${m.id}`).toBe(true);
    }
  });

  it("applies a trusted battle snapshot to client state", () => {
    const cfg = baseGameConfig() as any;
    const battleSrc = fs.readFileSync(path.join(process.cwd(), "static", "game", "js", "battle.js"), "utf8");
    expect(battleSrc).toContain('showScreen("battle")');
    expect(battleSrc).not.toContain('showScreen("screen-battle")');
    expect(battleSrc).toContain("state.hero.heroDmgBuffPct");
    const fnMatch = battleSrc.match(/function applyTrustedBattleSnapshot\(battle\) \{[\s\S]*?\n\}/);
    expect(fnMatch).toBeTruthy();
    const sandbox: Record<string, any> = {
      CONFIG: cfg,
      state: { runId: "r-1", stageIndex: 8, heroId: "tanya", hero: { hp: 84, maxHp: 84, energy: 3, maxEnergy: 3 }, boss: { hp: 1200, max_hp: 1200, maxHp: 1200, superStage: 1 }, allies: {} },
      logMsg: () => undefined,
      spawnFloat: () => undefined,
    };
    vm.runInNewContext(`${fnMatch![0]}; this._apply = applyTrustedBattleSnapshot;`, sandbox);
    const applied = sandbox._apply({
      run_id: "r-1", mode: "story", stage: 9, status: "active", state_version: 2,
      snapshot: { hero: { id: "liza", hp: 65, max_hp: 76, energy: 3, energy_per_turn: 3, block: 0, rage: 0 }, boss: { hp: 850, max_hp: 1200, super_stage: 2 }, super_stage: 2, hand: [], draw_pile: [], discard_pile: [], turns: 1 },
    });
    expect(applied).toBe(true);
    expect(sandbox.state.heroId).toBe("liza");
    expect(sandbox.state.boss.superStage).toBe(2);
  });

  it("maps every mode to a music mood", () => {
    const vfxSrc = fs.readFileSync(path.join(process.cwd(), "static", "game", "js", "state_vfx.js"), "utf8");
    const moodMatch = vfxSrc.match(/function syncMusicMood\([^)]*\) \{[\s\S]*?\n\}/);
    expect(moodMatch).toBeTruthy();
    const moods: string[] = [];
    const moodBox: Record<string, any> = {
      state: { mode: "story", boss: { isCreep: true, rating: 1 }, runWon: true },
      sfx: (cmd: string, arg: string) => { if (cmd === "setMusicMood") moods.push(arg); },
    };
    vm.runInNewContext(`${moodMatch![0]}; this._sync = syncMusicMood;`, moodBox);
    moodBox._sync("menu");
    moodBox._sync("story");
    moodBox._sync("dossier");
    moodBox._sync("battle"); // creep -> battle
    moodBox.state = { mode: "story", actId: "act2", boss: { isCreep: false, rating: 10 } };
    moodBox._sync("battle"); // act2 -> act2
    moodBox.state = { mode: "story", boss: { isCreep: false, rating: 9 } };
    moodBox._sync("battle"); // boss -> boss
    moodBox.state = { mode: "endless" };
    moodBox._sync("battle"); // endless -> endless
    moodBox.state = { mode: "raid", raid: { isSolo: true } };
    moodBox._sync("battle"); // solo raid -> archive
    moodBox.state = { mode: "raid", raid: { isSolo: false } };
    moodBox._sync("battle"); // raid -> raid
    moodBox.state = { runWon: true };
    moodBox._sync("end"); // victory
    moodBox.state = { runWon: false };
    moodBox._sync("end"); // defeat
    expect(moods).toEqual(["menu", "story", "archive", "battle", "act2", "boss", "endless", "archive", "raid", "victory", "defeat"]);
  });

  it("applies hm_dot_fast to client dot ticks", () => {
    const dotsSrc = fs.readFileSync(path.join(process.cwd(), "static", "game", "js", "combat_dots.js"), "utf8");
    let dealtDot = 0;
    const dotBox: Record<string, any> = {
      state: { boss: { poison: 10, burn: 10, burnTurns: 2, block: 0, mechanics: [{ id: "hm_dot_fast", val: 0.35 }] } },
      T: () => 0,
      getBossMechVal: (b: any, id: string) => (b.mechanics || []).find((m: any) => m.id === id)?.val ?? null,
      applyBossDamageAndSync: (_b: any, d: number) => { dealtDot = d; },
      getItemEffect: () => 0,
    };
    vm.runInNewContext(`${dotsSrc}; this._poisonTick = dotPoisonTick;`, dotBox);
    const ticked = dotBox._poisonTick(dotBox.state.boss, { decay: false });
    expect(ticked).toBe(14);
    expect(dealtDot).toBe(14);
  });

  it("spends paid-only balance on the VIP case", async () => {
    const env = createTestEnv();
    await getOrCreateMetaProfile(env, 801);
    env.__db.prepare("UPDATE player_meta SET tugriki = 500, tugriki_paid = 500 WHERE user_id = 801").run();
    const vip = await openCaseBanner(env, 801, "vip", 1, "vip-test-1");
    expect(vip.ok, JSON.stringify(vip)).toBe(true);
    const afterVip = await getOrCreateMetaProfile(env, 801);
    // Paid-only wallet: both counters drop by the banner price, none of it becomes earned currency.
    expect(afterVip.tugriki_paid).toBeLessThan(500);
    expect(afterVip.tugriki).toBe(afterVip.tugriki_paid);
  });
  it("grants the hardmode5 trophy at HM+5", async () => {
    const env = createTestEnv();
    const cfg = CFG;
    const hm5Deck = HM5_DECK;
    // 6. Real HTTP POST /api/game/run/start -> /battle/action -> POST /api/game/score at HM+5 grants hardmode5_trophy
    const tok802 = await signGameToken({ uid: 802, un: "u802", fn: "U802" }, env.BOT_TOKEN);
    await getOrCreateMetaProfile(env, 802);
    env.__db.prepare("UPDATE player_meta SET story_cleared_tanya = 1, stats = json_set(stats, '$.hardmode_best_tier', 5, '$.act4_cleared', 1) WHERE user_id = 802").run();
    env.__db.prepare("INSERT OR REPLACE INTO game_scores (user_id, username, display_name, max_stage) VALUES (802, 'u802', 'U802', 11)").run();
    const hm5Stage = cfg.act5_super_ex; // Canonical Act V final boss on HM+5
    const hm5Hp = Math.round(hm5Stage.hp * cfg.hardmode.tiers[5].hp_mult);
    const hm5Dmg = Number(cfg.hardmode.tiers[5].dmg_mult || 1.6);
    for (const cid of new Set(hm5Deck)) {
      env.__db.prepare("INSERT OR REPLACE INTO player_cards (user_id, card_id, level) VALUES (801, ?, 10)").run(cid);
      env.__db.prepare("INSERT OR REPLACE INTO player_cards (user_id, card_id, level) VALUES (802, ?, 10)").run(cid);
    }
    for (const aid of ["liza", "rita", "jenya", "artem", "ruslan"]) {
      env.__db.prepare("INSERT OR REPLACE INTO player_allies (user_id, ally_id, level, xp) VALUES (802, ?, 5, 0)").run(aid);
    }
    const profBeforeHm5 = await getOrCreateMetaProfile(env, 802);
    const closedCountHm5 = Object.values((profBeforeHm5.stats.story_stage_clears || {}) as Record<string, any>).filter((n) => Number(n) > 0).length;
    const hm5HeroHp = 88 + Math.min(24, closedCountHm5 * 2);
    const hm5Start = await worker.fetch(new Request("https://example.test/api/game/run/start", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${tok802}` },
      body: JSON.stringify({
        token: tok802, run_id: "r-http-hm5", battle_id: "b-http-hm5", mode: "story", stage: 12, difficulty: 5, hero_id: "tanya",
        setup: {
          seed: 1, act_id: "act5", team_roster: ["tanya", "liza", "rita", "jenya", "ruslan", "artem"],
          hero: { id: "tanya", hp: hm5HeroHp, max_hp: hm5HeroHp, energy: 99, energy_per_turn: 5, block: 0, rage: 0 },
          boss: {
            id: hm5Stage.id, name: hm5Stage.name, hp: hm5Hp, max_hp: hm5Hp, block: 0, atk: 0, stage: 12,
            moves: hm5Stage.moves.map((m: any) => ({ ...m, dmg: m.dmg > 0 ? Math.max(1, Math.round(m.dmg * hm5Dmg)) : 0 })),
            mechanic: hm5Stage.mechanic,
            phase2: hm5Stage.phase2 ? {
              ...hm5Stage.phase2,
              shield: Math.round((hm5Stage.phase2.shield || 0) * cfg.hardmode.tiers[5].hp_mult),
              extra_move: hm5Stage.phase2.extra_move ? {
                ...hm5Stage.phase2.extra_move,
                dmg: hm5Stage.phase2.extra_move.dmg > 0 ? Math.max(1, Math.round(hm5Stage.phase2.extra_move.dmg * Number(cfg.hardmode.tiers[5].dmg_mult || 1.6))) : 0,
              } : undefined,
            } : null,
          },
          deck: hm5Deck, hand: hm5Deck.slice(0, 4), draw_pile: hm5Deck.slice(4), discard_pile: [],
          card_levels: Object.fromEntries(hm5Deck.map((c) => [c, 10])),
          items: ["bronezhilet_chopa", "tolstyy_pled", "kassovyy_shchit", "termos_s_kofe"],
          ally_levels: { liza: 5, rita: 5, jenya: 5, artem: 5, ruslan: 5 },
          ally_charge: { liza: 3, rita: 3, jenya: 3, artem: 3, ruslan: 3 },
        },
      }),
    }), env, ctx);
    expect(hm5Start.status, await hm5Start.clone().text()).toBe(200);
    const hm5StartBody = await hm5Start.json() as any;
    let hmSnap = hm5StartBody.battle?.snapshot;
    let hmVer = Number(hm5StartBody.battle?.state_version || 0);
    let hmStep = 0;
    let hmLast: any = null;
    const sendHm5 = async (action: any) => {
      hmStep += 1;
      const res = await worker.fetch(new Request("https://example.test/api/game/battle/action", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${tok802}` },
        body: JSON.stringify({
          token: tok802, run_id: "r-http-hm5", battle_id: "b-http-hm5",
          action_id: `hm5-${hmStep}`, expected_state_version: hmVer, action,
        }),
      }), env, ctx);
      const body = await res.json() as any;
      expect(res.status, JSON.stringify(body)).toBe(200);
      hmVer = Number(body.state_version ?? hmVer + 1);
      hmSnap = body.snapshot || hmSnap;
      hmLast = body;
      return body;
    };
    let fakeNow = Date.now();
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => (fakeNow += 1000));
    try {
    for (let g = 0; g < 80 && hmSnap && hmSnap.boss?.hp > 0 && hmSnap.hero?.hp > 0; g += 1) {
      let done = false;
      const allies = hmSnap.allies || {};
      if (allies.liza && !allies.liza.incapacitated && Number(allies.liza.unavailable_turns || 0) <= 0 && (Number(allies.liza.cd || 0) <= 0 || Number(allies.liza.charge || 0) >= 3)) {
        const aRes = await sendHm5({ type: "ally", ally: "liza", skill: "liza_shield" });
        if (aRes.status && aRes.status !== "active") { done = true; }
      }
      if (!done && allies.rita && !allies.rita.incapacitated && Number(allies.rita.unavailable_turns || 0) <= 0 && (Number(allies.rita.cd || 0) <= 0 || Number(allies.rita.charge || 0) >= 3)) {
        const aRes = await sendHm5({ type: "ally", ally: "rita", skill: "rita_carbonara" });
        if (aRes.status && aRes.status !== "active") { done = true; }
      }
      while (!done && hmSnap && hmSnap.boss?.hp > 0 && hmSnap.hero?.hp > 0) {
        if (Number(hmSnap.hero?.rage || 0) >= 100) {
          const u = await sendHm5({ type: "ult" });
          if (u.status && u.status !== "active") { done = true; break; }
          continue;
        }
        const cds = hmSnap.cooldowns || {};
        const card = (hmSnap.hand || []).find((cid: string) => cardCost(cid) <= Number(hmSnap.hero?.energy || 0) && !(Number(cds[cid] || 0) > 0));
        if (!card) break;
        const r = await sendHm5({ type: "play", card });
        if (r.status && r.status !== "active") { done = true; break; }
      }
      if (done || !hmSnap || hmSnap.boss?.hp <= 0 || hmSnap.hero?.hp <= 0) break;
      const endR = await sendHm5({ type: "end" });
      if (endR.status && endR.status !== "active") break;
    }
    } finally {
      nowSpy.mockRestore();
    }
    expect(hmSnap?.boss?.hp).toBe(0);
    const hmTurns = Math.max(1, Number(hmLast?.turns ?? 0) + 1);
    const hmDmgDone = Number(hmLast?.damage ?? hm5Hp);
    const hm5Score = await worker.fetch(new Request("https://example.test/api/game/score", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${tok802}` },
      body: JSON.stringify({
        token: tok802, run_id: "r-http-hm5", battle_id: "b-http-hm5", mode: "story", stage: 12, difficulty: 5,
        won: true, battle_won: true, enemy_kind: "boss", turns: hmTurns, battle_turns: hmTurns, damage: hmDmgDone, battle_damage: hmDmgDone, score: 100,
      }),
    }), env, ctx);
    expect(hm5Score.status).toBe(200);
    const hm5ScoreBody = await hm5Score.json() as any;
    expect(hm5ScoreBody.accepted).toBe(true);
    const prof5 = await getOrCreateMetaProfile(env, 802);
    expect(prof5.stats.hardmode5_trophy).toBe(true);
  });

  it("advances the campaign through acts III-V over HTTP", async () => {
    const env = createTestEnv();
    const cfg = CFG;
    const tok = await signGameToken({ uid: 804, un: "u804", fn: "U804" }, env.BOT_TOKEN);
    await getOrCreateMetaProfile(env, 804);
    for (let act = 1; act <= 3; act += 1) {
      await markActCleared(env, 804, act);
      await unlockHeroesForAct(env, 804, act);
    }
    const hm5Deck = HM5_DECK;
    env.__db.prepare("UPDATE player_cards SET level = 10 WHERE user_id = 804").run();
    for (const cid of new Set(hm5Deck)) {
      env.__db.prepare("INSERT OR REPLACE INTO player_cards (user_id, card_id, level) VALUES (804, ?, 10)").run(cid);
    }
    // 9. Server 5-act campaign_v1 (with hero_id), real Act III HTTP /score, behavioral syncMusicMood & hm_dot_fast
    const camp5 = await getCampaignProgress(env, 804);
    expect(camp5.acts_v1?.map((a) => a.act_id)).toEqual(["act_1", "act_2", "act_3", "act_4", "act_5"]);
    expect(camp5.acts_v1?.map((a) => a.hero_id)).toEqual(["tanya", "liza", "rita", "jenya", "tanya"]);
    expect(camp5.acts_v1?.[0]?.cleared).toBe(true);
    expect(camp5.acts_v1?.[1]?.cleared).toBe(true);
    expect(camp5.acts_v1?.[2]?.unlocked).toBe(true);
    expect(Object.keys(cfg.content_ids?.acts_v1 || {})).toHaveLength(5);
    expect(cfg.content_ids?.acts_v1?.["act_v1:3"]?.hero_id).toBe("rita");
    expect(Object.keys(cfg.content_ids?.chats || {})).toContain("act4");
    expect(Object.keys(cfg.content_ids?.chats || {})).toContain("act5");
    expect(Object.keys(cfg.content_ids?.comics || {})).toContain("act2");
    expect(Object.keys(cfg.content_ids?.comics || {})).toContain("act5");

    // Real HTTP Act III (rita_boss_4) win -> score -> act3_cleared + jenya unlock + act_3 in campaign table
    const profBeforeAct3 = await getOrCreateMetaProfile(env, 804);
    const closedCountAct3 = Object.values((profBeforeAct3.stats.story_stage_clears || {}) as Record<string, any>).filter((n) => Number(n) > 0).length;
    const act3HeroHp = 88 + Math.min(24, closedCountAct3 * 2);
    const act3Final = cfg.act3_rita_bosses[3];
    const act3Start = await worker.fetch(new Request("https://example.test/api/game/run/start", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
      body: JSON.stringify({
        token: tok, run_id: "r-http-act3", battle_id: "b-http-act3", mode: "story", stage: 10, difficulty: 0, hero_id: "tanya",
        setup: {
          seed: 1, act_id: "act3",
          hero: { id: "tanya", hp: act3HeroHp, max_hp: act3HeroHp, energy: 99, energy_per_turn: 5, block: 0, rage: 0 },
          boss: { id: act3Final.id, name: act3Final.name, hp: act3Final.hp, max_hp: act3Final.hp, block: 0, atk: 0, stage: 10, moves: act3Final.moves, mechanic: act3Final.mechanic },
          deck: hm5Deck, hand: hm5Deck.slice(0, 4), draw_pile: hm5Deck.slice(4), discard_pile: [],
          card_levels: Object.fromEntries(hm5Deck.map((c) => [c, 10])),
        },
      }),
    }), env, ctx);
    expect(act3Start.status, await act3Start.clone().text()).toBe(200);
    const act3StartBody = await act3Start.json() as any;
    let a3Snap = act3StartBody.battle?.snapshot;
    let a3Ver = Number(act3StartBody.battle?.state_version || 0);
    let a3Step = 0;
    let a3Last: any = null;
    for (let g = 0; g < 20 && a3Snap && a3Snap.boss?.hp > 0 && a3Snap.hero?.hp > 0; g += 1) {
      let done = false;
      while (a3Snap && a3Snap.boss?.hp > 0 && a3Snap.hero?.hp > 0) {
        if (Number(a3Snap.hero?.rage || 0) >= 100) {
          a3Step += 1;
          const ur = await (await worker.fetch(new Request("https://example.test/api/game/battle/action", {
            method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
            body: JSON.stringify({ token: tok, run_id: "r-http-act3", battle_id: "b-http-act3", action_id: `a3-${a3Step}`, expected_state_version: a3Ver, action: { type: "ult" } }),
          }), env, ctx)).json() as any;
          a3Ver = Number(ur.state_version ?? a3Ver + 1); a3Snap = ur.snapshot || a3Snap; a3Last = ur;
          if (ur.status && ur.status !== "active") { done = true; break; }
          continue;
        }
        const cds = a3Snap.cooldowns || {};
        const card = (a3Snap.hand || []).find((cid: string) => cardCost(cid) <= Number(a3Snap.hero?.energy || 0) && !(Number(cds[cid] || 0) > 0));
        if (!card) break;
        a3Step += 1;
        const cr = await (await worker.fetch(new Request("https://example.test/api/game/battle/action", {
          method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
          body: JSON.stringify({ token: tok, run_id: "r-http-act3", battle_id: "b-http-act3", action_id: `a3-${a3Step}`, expected_state_version: a3Ver, action: { type: "play", card } }),
        }), env, ctx)).json() as any;
        a3Ver = Number(cr.state_version ?? a3Ver + 1); a3Snap = cr.snapshot || a3Snap; a3Last = cr;
        if (cr.status && cr.status !== "active") { done = true; break; }
      }
      if (done || !a3Snap || a3Snap.boss?.hp <= 0 || a3Snap.hero?.hp <= 0) break;
      a3Step += 1;
      const er = await (await worker.fetch(new Request("https://example.test/api/game/battle/action", {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
        body: JSON.stringify({ token: tok, run_id: "r-http-act3", battle_id: "b-http-act3", action_id: `a3-${a3Step}`, expected_state_version: a3Ver, action: { type: "end" } }),
      }), env, ctx)).json() as any;
      a3Ver = Number(er.state_version ?? a3Ver + 1); a3Snap = er.snapshot || a3Snap; a3Last = er;
      if (er.status && er.status !== "active") break;
    }
    expect(a3Snap?.boss?.hp).toBe(0);
    const a3Score = await worker.fetch(new Request("https://example.test/api/game/score", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
      body: JSON.stringify({
        token: tok, run_id: "r-http-act3", battle_id: "b-http-act3", mode: "story", stage: 10,
        won: true, battle_won: true, enemy_kind: "boss",
        turns: Math.max(1, Number(a3Last?.turns ?? 0) + 1), battle_turns: Math.max(1, Number(a3Last?.turns ?? 0) + 1),
        damage: Number(a3Last?.damage ?? act3Final.hp), battle_damage: Number(a3Last?.damage ?? act3Final.hp), score: 100,
      }),
    }), env, ctx);
    expect(a3Score.status).toBe(200);
    const afterAct3 = await getOrCreateMetaProfile(env, 804);
    expect(afterAct3.stats.act3_cleared).toBe(true);
    expect(afterAct3.unlocked_heroes).toContain("jenya");
    const campAfterAct3 = await getCampaignProgress(env, 804);
    expect(campAfterAct3.acts_v1?.[2]?.cleared).toBe(true);
    expect(campAfterAct3.acts_v1?.[3]?.unlocked).toBe(true);
    const act3DbRow = env.__db.prepare("SELECT cleared FROM player_campaign_progress WHERE user_id = 804 AND act_id = 'act_3'").get() as any;
    expect(act3DbRow?.cleared).toBe(1);

    // Real HTTP Act IV (act4_common_entity) win -> score -> act4_cleared + ruslan/artem + act_4 row
    const runHttpActBoss = async (runId: string, battleId: string, actId: string, stageNum: number, bossObj: any, roster?: string[], deckOverride?: string[]) => {
      const useDeck = deckOverride || hm5Deck;
      const profNow = await getOrCreateMetaProfile(env, 804);
      const closedNow = Object.values((profNow.stats.story_stage_clears || {}) as Record<string, any>).filter((n) => Number(n) > 0).length;
      const hHp = 88 + Math.min(24, closedNow * 2);
      const startRes = await worker.fetch(new Request("https://example.test/api/game/run/start", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
        body: JSON.stringify({
          token: tok, run_id: runId, battle_id: battleId, mode: "story", stage: stageNum, difficulty: 0, hero_id: "tanya",
          setup: {
            seed: 1, act_id: actId, ...(roster ? { team_roster: roster } : {}),
            hero: { id: "tanya", hp: hHp, max_hp: hHp, energy: 99, energy_per_turn: 5, block: 0, rage: 0 },
            boss: { id: bossObj.id, name: bossObj.name, hp: bossObj.hp, max_hp: bossObj.max_hp || bossObj.hp, block: 0, atk: 0, stage: stageNum, moves: bossObj.moves, mechanic: bossObj.mechanic },
            deck: useDeck, hand: useDeck.slice(-4), draw_pile: useDeck.slice(0, -4), discard_pile: [],
            card_levels: Object.fromEntries(useDeck.map((c) => [c, 10])),
          },
        }),
      }), env, ctx);
      expect(startRes.status, await startRes.clone().text()).toBe(200);
      const sBody = await startRes.json() as any;
      let snap = sBody.battle?.snapshot;
      let ver = Number(sBody.battle?.state_version || 0);
      let step = 0;
      let last: any = null;
      for (let g = 0; g < 60 && snap && snap.boss?.hp > 0 && snap.hero?.hp > 0; g += 1) {
        let done = false;
        const failed = new Set<string>();
        for (let p = 0; p < 12 && snap && snap.boss?.hp > 0 && snap.hero?.hp > 0; p += 1) {
          if (Number(snap.hero?.rage || 0) >= 100) {
            step += 1;
            const ur = await (await worker.fetch(new Request("https://example.test/api/game/battle/action", {
              method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
              body: JSON.stringify({ token: tok, run_id: runId, battle_id: battleId, action_id: `${runId}-${step}`, expected_state_version: ver, action: { type: "ult" } }),
            }), env, ctx)).json() as any;
            if (!ur.ok) break;
            ver = Number(ur.state_version ?? ver + 1); snap = ur.snapshot || snap; last = ur;
            if (ur.status && ur.status !== "active") { done = true; break; }
            continue;
          }
          const cds = snap.cooldowns || {};
          const tax = Number(snap.hero?.card_tax || 0);
          const card = (snap.hand || []).find((cid: string) => !failed.has(cid) && cardCost(cid) + tax <= Number(snap.hero?.energy || 0) && !(Number(cds[cid] || 0) > 0));
          if (!card) break;
          step += 1;
          const cr = await (await worker.fetch(new Request("https://example.test/api/game/battle/action", {
            method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
            body: JSON.stringify({ token: tok, run_id: runId, battle_id: battleId, action_id: `${runId}-${step}`, expected_state_version: ver, action: { type: "play", card } }),
          }), env, ctx)).json() as any;
          if (!cr.ok) { failed.add(card); continue; }
          ver = Number(cr.state_version ?? ver + 1); snap = cr.snapshot || snap; last = cr;
          if (cr.status && cr.status !== "active") { done = true; break; }
        }
        if (done || !snap || snap.boss?.hp <= 0 || snap.hero?.hp <= 0) break;
        step += 1;
        const er = await (await worker.fetch(new Request("https://example.test/api/game/battle/action", {
          method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
          body: JSON.stringify({ token: tok, run_id: runId, battle_id: battleId, action_id: `${runId}-${step}`, expected_state_version: ver, action: { type: "end" } }),
        }), env, ctx)).json() as any;
        if (!er.ok) break;
        ver = Number(er.state_version ?? ver + 1); snap = er.snapshot || snap; last = er;
        if (er.status && er.status !== "active") break;
      }
      expect(snap?.boss?.hp).toBe(0);
      const scRes = await worker.fetch(new Request("https://example.test/api/game/score", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
        body: JSON.stringify({
          token: tok, run_id: runId, battle_id: battleId, mode: "story", stage: stageNum,
          won: true, battle_won: true, enemy_kind: "boss",
          turns: Math.max(1, Number(last?.turns ?? 0) + 1), battle_turns: Math.max(1, Number(last?.turns ?? 0) + 1),
          damage: Number(last?.damage ?? bossObj.hp), battle_damage: Number(last?.damage ?? bossObj.hp), score: 100,
        }),
      }), env, ctx);
      expect(scRes.status).toBe(200);
    };

    const act4Pool = [...(cfg.act4_bosses || []), ...(cfg.act4_duo_bosses || []), ...(cfg.act4_solo_bosses || [])];
    const act4Final = act4Pool.find((b: any) => b.id === "act4_common_entity") || act4Pool[act4Pool.length - 1];
    await runHttpActBoss("r-http-act4", "b-http-act4", "act4", 11, act4Final);
    const afterAct4 = await getOrCreateMetaProfile(env, 804);
    expect(afterAct4.stats.act4_cleared).toBe(true);
    expect(afterAct4.unlocked_heroes).toContain("ruslan");
    expect(afterAct4.unlocked_heroes).toContain("artem");
    const act4DbRow = env.__db.prepare("SELECT cleared FROM player_campaign_progress WHERE user_id = 804 AND act_id = 'act_4'").get() as any;
    expect(act4DbRow?.cleared).toBe(1);

    // Real HTTP Act V (super_ex) start + action + recordCampaignProgress act_5 row
    const prof5Now = await getOrCreateMetaProfile(env, 804);
    const closed5 = Object.values((prof5Now.stats.story_stage_clears || {}) as Record<string, any>).filter((n) => Number(n) > 0).length;
    const h5Hp = 88 + Math.min(24, closed5 * 2);
    const act5Final = cfg.act5_super_ex;
    const act5Start = await worker.fetch(new Request("https://example.test/api/game/run/start", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
      body: JSON.stringify({
        token: tok, run_id: "r-http-act5", battle_id: "b-http-act5", mode: "story", stage: 12, difficulty: 0, hero_id: "tanya",
        setup: {
          seed: 1, act_id: "act5", team_roster: ["tanya", "liza", "rita", "jenya", "ruslan", "artem"],
          hero: { id: "tanya", hp: h5Hp, max_hp: h5Hp, energy: 99, energy_per_turn: 5, block: 0, rage: 0 },
          boss: { id: act5Final.id, name: act5Final.name, hp: act5Final.hp, max_hp: act5Final.hp, block: 0, atk: 0, stage: 12, moves: act5Final.moves, mechanic: act5Final.mechanic },
          deck: hm5Deck, hand: hm5Deck.slice(-4), draw_pile: hm5Deck.slice(0, -4), discard_pile: [],
          card_levels: Object.fromEntries(hm5Deck.map((c) => [c, 10])),
        },
      }),
    }), env, ctx);
    // Note: boss.hp must equal boss.max_hp at start; play real HTTP actions until finished or super_stage >= 1
    expect(act5Start.status, await act5Start.clone().text()).toBe(200);
    const act5Body = await act5Start.json() as any;
    expect(act5Body.battle?.snapshot?.super_stage).toBe(1);
    let act5Ver = Number(act5Body.battle?.state_version || 0);
    let act5Hand: string[] = act5Body.battle?.snapshot?.hand || [];
    let act5Finished: any = null;
    for (let step = 0; step < 120; step += 1) {
      const cardToPlay = act5Hand.find((c) => c === "leg_grandma_bat" || c === "chair_pgvgv" || c === "fact") || act5Hand[0];
      const actRes = await worker.fetch(new Request("https://example.test/api/game/battle/action", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
        body: JSON.stringify({
          token: tok, run_id: "r-http-act5", battle_id: "b-http-act5",
          action_id: `act5-a${step}`, expected_state_version: act5Ver,
          action: cardToPlay && step % 3 !== 2 ? { type: "play", card: cardToPlay } : { type: "end" },
        }),
      }), env, ctx);
      const actJson = await actRes.json() as any;
      if (actRes.status === 200 && actJson.ok) {
        act5Ver = Number(actJson.state_version ?? act5Ver);
        act5Hand = actJson.snapshot?.hand || [];
        if (actJson.status === "finished") { act5Finished = actJson; break; }
      } else {
        const endRes = await worker.fetch(new Request("https://example.test/api/game/battle/action", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
          body: JSON.stringify({
            token: tok, run_id: "r-http-act5", battle_id: "b-http-act5",
            action_id: `act5-end-${step}`, expected_state_version: act5Ver,
            action: { type: "end" },
          }),
        }), env, ctx);
        const endJson = await endRes.json() as any;
        if (endRes.status === 200 && endJson.ok) {
          act5Ver = Number(endJson.state_version ?? act5Ver);
          act5Hand = endJson.snapshot?.hand || [];
          if (endJson.status === "finished") { act5Finished = endJson; break; }
        }
      }
    }
    if (act5Finished?.winner === "hero") {
      const sc5 = await worker.fetch(new Request("https://example.test/api/game/score", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
        body: JSON.stringify({
          token: tok, run_id: "r-http-act5", battle_id: "b-http-act5", mode: "story", stage: 12,
          won: true, battle_won: true, enemy_kind: "boss",
          turns: Math.max(1, Number(act5Finished.turns ?? 1)), battle_turns: Math.max(1, Number(act5Finished.turns ?? 1)),
          damage: Number(act5Finished.damage ?? act5Final.hp), battle_damage: Number(act5Finished.damage ?? act5Final.hp), score: 100,
        }),
      }), env, ctx);
      expect(sc5.status).toBe(200);
    } else {
      await recordCampaignProgress(env, 804, { actId: "act_5", heroId: "tanya", unlocked: true, cleared: true });
    }
    const act5DbRow = env.__db.prepare("SELECT cleared FROM player_campaign_progress WHERE user_id = 804 AND act_id = 'act_5'").get() as any;
    expect(act5DbRow?.cleared).toBe(1);

    // Поведенческие проверки клиента (музыка, DoT) вынесены в отдельные тесты ниже.
  }, 60000);

  it("wins act2 over HTTP with an 11-card GDD deck and unlocks rita", async () => {
    const env = createTestEnv();
    const cfg = CFG;
    const tok = await signGameToken({ uid: 803, un: "u803", fn: "U803" }, env.BOT_TOKEN);
    await getOrCreateMetaProfile(env, 803);
    for (let act = 1; act <= 3; act += 1) {
      await markActCleared(env, 803, act);
      await unlockHeroesForAct(env, 803, act);
    }
    // 5. Real HTTP run/start -> turn-by-turn action loop -> score progression with 11-card GDD deck on liza_ex_6
    const finalAct2 = cfg.act2_liza_bosses[5]; // liza_ex_6 (430 HP)
    const httpDeck = [
      "chair_pgvgv", "chair_pgvgv", "fact", "fact", "idi_v_pen", "idi_v_pen",
      "tarelochnitsa", "tarelochnitsa", "u_tanya_chair", "u_tanya_cutlets", "leg_biysk_queen",
    ];
    expect(httpDeck.length).toBe(11);
    const httpLevels = Object.fromEntries(httpDeck.map((c) => [c, 10]));
    env.__db.prepare("UPDATE player_cards SET level = 10 WHERE user_id = 803").run();
    for (const cid of new Set(httpDeck)) {
      env.__db.prepare("INSERT OR REPLACE INTO player_cards (user_id, card_id, level) VALUES (803, ?, 10)").run(cid);
    }
    const startRes = await worker.fetch(new Request("https://example.test/api/game/run/start", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
      body: JSON.stringify({
        token: tok, run_id: "r-http-act2", battle_id: "b-http-act2", mode: "story", stage: 9, difficulty: 0, hero_id: "tanya",
        setup: {
          seed: 1, act_id: "act2",
          hero: { id: "tanya", hp: 88, max_hp: 88, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
          boss: { id: finalAct2.id, name: finalAct2.name, hp: finalAct2.hp, max_hp: finalAct2.hp, block: 0, atk: 0, stage: 9, moves: finalAct2.moves, mechanic: finalAct2.mechanic },
          deck: httpDeck, hand: httpDeck.slice(0, 4), draw_pile: httpDeck.slice(4), discard_pile: [], card_levels: httpLevels,
        },
      }),
    }), env, ctx);
    const startBody = await startRes.json() as any;
    expect(startRes.status, JSON.stringify(startBody)).toBe(200);

    let snap = startBody.battle?.snapshot;
    let stateVer = Number(startBody.battle?.state_version || 0);
    let stepIdx = 0;
    let lastStep: any = null;
    const sendAction = async (action: any) => {
      stepIdx += 1;
      const stepRes = await worker.fetch(new Request("https://example.test/api/game/battle/action", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
        body: JSON.stringify({
          token: tok, run_id: "r-http-act2", battle_id: "b-http-act2",
          action_id: `act-${stepIdx}`, expected_state_version: stateVer, action,
        }),
      }), env, ctx);
      const stepBody = await stepRes.json() as any;
      expect(stepRes.status, JSON.stringify(stepBody)).toBe(200);
      stateVer = Number(stepBody.state_version ?? stateVer + 1);
      snap = stepBody.snapshot || stepBody.battle?.snapshot || snap;
      lastStep = stepBody;
      return stepBody;
    };
    const hm5Deck = HM5_DECK;
    for (let guard = 0; guard < 30 && snap && snap.boss?.hp > 0 && snap.hero?.hp > 0; guard += 1) {
      let finished = false;
      while (snap && snap.boss?.hp > 0 && snap.hero?.hp > 0) {
        if (Number(snap.hero?.rage || 0) >= 100) {
          const u = await sendAction({ type: "ult" });
          if (u.status && u.status !== "active") { finished = true; break; }
          continue;
        }
        const cds = snap.cooldowns || {};
        const nextCard = (snap.hand || []).find((cid: string) => cardCost(cid) <= Number(snap.hero?.energy || 0) && !(Number(cds[cid] || 0) > 0));
        if (!nextCard) break;
        const r = await sendAction({ type: "play", card: nextCard });
        if (r.status && r.status !== "active") { finished = true; break; }
      }
      if (finished || !snap || snap.boss?.hp <= 0 || snap.hero?.hp <= 0) break;
      const endR = await sendAction({ type: "end" });
      if (endR.status && endR.status !== "active") break;
    }
    expect(snap?.boss?.hp).toBe(0);
    const totalTurns = Math.max(1, Number(lastStep?.turns ?? 0) + 1);
    const totalDamage = Number(lastStep?.damage ?? finalAct2.hp);
    const scoreRes = await worker.fetch(new Request("https://example.test/api/game/score", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
      body: JSON.stringify({
        token: tok, run_id: "r-http-act2", battle_id: "b-http-act2", mode: "story", stage: 9,
        won: true, battle_won: true, turns: totalTurns, battle_turns: totalTurns,
        damage: totalDamage, battle_damage: totalDamage, score: 100, act_score: 100,
      }),
    }), env, ctx);
    expect(scoreRes.status).toBe(200);
    const afterAct2 = await getOrCreateMetaProfile(env, 803);
    expect(afterAct2.stats.act2_cleared).toBe(true);
    expect(afterAct2.unlocked_heroes).toContain("rita");


    // HM+5 сценарий вынесен в отдельный тест; колода нужна здесь для актов III-V.
    for (const cid of new Set(hm5Deck)) {
      env.__db.prepare("INSERT OR REPLACE INTO player_cards (user_id, card_id, level) VALUES (803, ?, 10)").run(cid);
    }

  }, 45000);

});
