import { describe, expect, it } from "vitest";
import { baseGameConfig } from "../src/game/config";
import { compareBattleClaim, simulateBattle, type CombatSetup } from "../src/combat/sim";

function setup(overrides: Partial<CombatSetup> = {}): CombatSetup {
  return {
    seed: 7,
    hero: {
      id: "tanya",
      hp: 84,
      max_hp: 84,
      energy: 3,
      energy_per_turn: 3,
      block: 0,
      rage: 0,
    },
    boss: {
      id: "vanya",
      hp: 10,
      max_hp: 78,
      block: 0,
      atk: 10,
      moves: [{ type: "attack", dmg: 10 }],
      mechanic: null,
      phase2: null,
    },
    deck: [],
    hand: ["chair_pgvgv"],
    draw_pile: [],
    discard_pile: [],
    card_levels: { chair_pgvgv: 1 },
    items: [],
    ...overrides,
  };
}

describe("server combat simulator", () => {
  it("initializes card and ally cooldowns from the server setup", () => {
    const result = simulateBattle(setup({
      cooldowns: { chair_pgvgv: 2 },
      ally_levels: { liza: 1 },
      ally_cd: { liza: 3 },
    }), [{ action: { type: "end" }, rolls: [] }]);
    expect(result.snapshot?.cooldowns.chair_pgvgv).toBe(1);
    expect(result.snapshot?.allies?.liza?.cd).toBe(2);
  });

  it("spawns the configured summon move and replays it as enemy state", () => {
    const creep = (baseGameConfig() as any).bosses
      .flatMap((b: any) => b.creeps || [])
      .find((c: any) => c.id === "creep_nikita_torgovka");
    const move = creep.moves.find((m: any) => m.type === "summon");
    const result = simulateBattle(setup({
      hero: { ...setup().hero, hp: 1 },
      boss: {
        id: creep.id, hp: 400, max_hp: 400, block: 0, atk: 0, is_creep: true,
        moves: [move], mechanic: creep.mechanic,
      },
    }), [{ action: { type: "end" }, rolls: [] }]);
    expect(result.supported).toBe(true);
    expect(result.winner).toBe("boss");
    expect(result.snapshot?.enemy_summons?.some((s) => s.id === "torgovka_bag")).toBe(true);
  });

  it("uses the adaptive taxi tactician deterministically from HP only", () => {
    const creep = (baseGameConfig() as any).bosses
      .flatMap((b: any) => b.creeps || [])
      .find((c: any) => c.id === "creep_alena_taxi");
    const run = (heroHp: number, bossHp: number) => simulateBattle(setup({
      hero: { ...setup().hero, hp: heroHp, max_hp: 84 },
      boss: {
        id: creep.id, hp: bossHp, max_hp: 245, block: 0, atk: 0, is_creep: true,
        moves: creep.moves, mechanic: creep.mechanic,
      },
    }), [{ action: { type: "end" }, rolls: [] }]);
    expect(run(84, 245).hero_hp).toBe(74);  // «Подрезать»: 10 damage.
    expect(run(20, 245).hero_hp).toBe(14);  // «Домой»: 6 damage + heal.
    expect(run(84, 100).hero_hp).toBe(72);  // «В лоб»: 12 pierce damage.
    expect(run(50, 245).hero_hp).toBe(42);  // «Двойной тариф»: 8 damage.
  });

  it("applies the capped risk-reward damage buff at battle start", () => {
    const boss = { id: "vanya", hp: 200, max_hp: 200, block: 0, atk: 0, moves: [{ type: "attack", dmg: 0 }] };
    const base = simulateBattle(setup({ boss }), [{ action: { type: "play", card: "chair_pgvgv" }, rolls: [] }]);
    const buffed = simulateBattle(setup({
      boss,
      hero: { ...setup().hero, hero_dmg_buff_pct: 0.15, hero_dmg_buff_turns: 2 },
    }), [{ action: { type: "play", card: "chair_pgvgv" }, rolls: [] }]);
    expect(buffed.damage).toBeGreaterThan(base.damage);
  });

  it("rounds blacklist shield stripping exactly like the client", () => {
    const result = simulateBattle(setup({
      boss: { id: "vanya", hp: 100, max_hp: 100, block: 7, atk: 0, moves: [{ type: "attack", dmg: 0 }] },
      deck: ["blacklist_ban"],
      hand: ["blacklist_ban"],
      card_levels: { blacklist_ban: 1 },
    }), [{ action: { type: "play", card: "blacklist_ban" }, rolls: [] }]);
    // 60% of 7 is 4.2; the client rounds to 4, leaving 3 shield.
    expect(result.snapshot?.boss.block).toBe(3);
  });

  it("replays the legendary bat stun and attack reset on the server", () => {
    const result = simulateBattle(setup({
      boss: { id: "vanya", hp: 100, max_hp: 100, block: 12, atk: 10, atk_bonus: 5, moves: [{ type: "attack", dmg: 10 }] },
      deck: ["leg_grandma_bat"],
      hand: ["leg_grandma_bat"],
      card_levels: { leg_grandma_bat: 1 },
    }), [{ action: { type: "play", card: "leg_grandma_bat" }, rolls: [] }]);
    expect(result.snapshot?.boss.stun_turns).toBe(1);
    expect(result.snapshot?.boss.atk_bonus).toBe(0);
    expect(result.snapshot?.boss.block).toBe(12);
  });

  it("applies iron_nerves as 50% reflect for the configured number of turns", () => {
    const result = simulateBattle(setup({
      boss: { id: "vanya", hp: 100, max_hp: 100, block: 0, atk: 10, moves: [{ type: "attack", dmg: 10 }] },
      deck: ["iron_nerves"],
      hand: ["iron_nerves"],
      card_levels: { iron_nerves: 3 },
    }), [
      { action: { type: "play", card: "iron_nerves" }, rolls: [] },
      { action: { type: "end" }, rolls: [] },
      { action: { type: "end" }, rolls: [] },
      { action: { type: "end" }, rolls: [] },
    ]);
    // Two turns of 50% reflect at 10 incoming damage, then the buff expires.
    // The battle is intentionally left unfinished; the snapshot still exposes HP.
    expect(result.boss_hp).toBe(90);
  });

  it("does not reflect a hit intercepted by a taunt summon", () => {
    const result = simulateBattle(setup({
      boss: { id: "vanya", hp: 100, max_hp: 100, block: 0, atk: 10, moves: [{ type: "attack", dmg: 10 }] },
      deck: ["iron_nerves", "korobki_na_priyomke"],
      hand: ["iron_nerves", "korobki_na_priyomke"],
      card_levels: { iron_nerves: 1, korobki_na_priyomke: 1 },
    }), [
      { action: { type: "play", card: "iron_nerves" }, rolls: [] },
      { action: { type: "play", card: "korobki_na_priyomke" }, rolls: [] },
      { action: { type: "end" }, rolls: [] },
    ]);
    // Only the taunt summon's 1 ATK reaches the boss; the 10-damage hit is not reflected.
    expect(result.boss_hp).toBe(99);
  });

  it("kills a low-HP boss with a supported card and is deterministic", () => {
    const first = simulateBattle(setup(), [{ action: { type: "play", card: "chair_pgvgv" }, rolls: [] }]);
    const second = simulateBattle(setup(), [{ action: { type: "play", card: "chair_pgvgv" }, rolls: [] }]);
    expect(first).toEqual(second);
    expect(first.supported).toBe(true);
    expect(first.winner).toBe("hero");
    expect(first.boss_hp).toBe(0);
    expect(first.damage).toBe(22);
  });

  it("resolves a loss when the hero ends the turn at 1 HP", () => {
    const result = simulateBattle(setup({
      hero: { id: "tanya", hp: 1, max_hp: 84, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      boss: { id: "vanya", hp: 100, max_hp: 100, block: 0, atk: 10, moves: [{ type: "attack", dmg: 10 }] },
    }), [{ action: { type: "end" }, rolls: [] }]);
    expect(result.supported).toBe(true);
    expect(result.winner).toBe("boss");
    expect(result.hero_hp).toBe(0);
    expect(result.turns).toBe(1);
  });

  it("fails closed on an unsupported card", () => {
    const result = simulateBattle(setup({
      hand: ["sum_guard"],
      card_levels: { sum_guard: 1 },
    }), [{ action: { type: "play", card: "sum_guard" }, rolls: [] }]);
    expect(result.supported).toBe(false);
    expect(result.reason).toBe("card_not_supported");
  });

  it("rejects a card that is not in hand", () => {
    const result = simulateBattle(setup(), [{ action: { type: "play", card: "fact" }, rolls: [] }]);
    expect(result.supported).toBe(false);
    expect(result.reason).toBe("card_not_in_hand");
  });

  it("routes hits into elite taunts before the boss", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "elite_vanya",
        hp: 39,
        max_hp: 39,
        block: 0,
        atk: 5,
        moves: [{ type: "attack", dmg: 5 }],
      },
      hero: { id: "ruslan", hp: 108, max_hp: 108, energy: 4, energy_per_turn: 3, block: 6, rage: 36 },
      hand: ["biysk_fist", "biysk_bar", "ochered_v_pyaterochke"],
      card_levels: { biysk_fist: 10, biysk_bar: 10, ochered_v_pyaterochke: 10 },
      enemy_summons: [{
        id: "elite_vanya_a",
        name: "Кент с домофоном",
        atk: 3,
        hp: 10,
        tags: { taunt: 1 },
      }],
    }), [
      { action: { type: "play", card: "biysk_fist" }, rolls: [], has_rolls: true },
      { action: { type: "play", card: "biysk_bar" }, rolls: [0.9835836173272702], has_rolls: true },
      { action: { type: "play", card: "ochered_v_pyaterochke" }, rolls: [0.1670510299779574], has_rolls: true },
    ]);
    expect(result.supported).toBe(true);
    expect(result.winner).toBe("hero");
    expect(result.damage).toBe(48);
  });

  it("uses per-action tutorial state before the first crit roll", () => {
    const result = simulateBattle(setup({
      boss: { id: "creep_vanya_1", hp: 30, max_hp: 30, block: 6, atk: 6, is_creep: true, stage: 1, moves: [{ type: "attack", dmg: 6 }] },
      hand: ["u_tanya_chair"],
      card_levels: { u_tanya_chair: 1 },
    }), [{ action: { type: "play", card: "u_tanya_chair" }, rolls: [], has_rolls: true, tutorial: true }]);
    expect(result.reason).toBe("battle_not_finished");
    expect(result.damage).toBe(13);
  });

  it("does not prime fact crit above half HP", () => {
    const result = simulateBattle(setup({
      boss: { id: "creep_vanya_1", hp: 30, max_hp: 30, block: 0, atk: 5, moves: [{ type: "attack", dmg: 5 }] },
      hand: ["fact", "idi_v_pen"],
      card_levels: { fact: 1, idi_v_pen: 1 },
    }), [
      { action: { type: "play", card: "fact" }, rolls: [0.9], has_rolls: true, tutorial: true },
      { action: { type: "play", card: "idi_v_pen" }, rolls: [0.2], has_rolls: true },
    ]);
    expect(result.reason).toBe("battle_not_finished");
    expect(result.damage).toBe(11);
  });

  it("applies shield shatter even when the hit is fully absorbed", () => {
    const result = simulateBattle(setup({
      boss: { id: "creep_vanya_1", hp: 30, max_hp: 30, block: 6, atk: 5, moves: [{ type: "attack", dmg: 5 }] },
      hand: ["idi_v_pen"],
      card_levels: { idi_v_pen: 1 },
    }), [{ action: { type: "play", card: "idi_v_pen" }, rolls: [0.9], has_rolls: true }]);
    expect(result.reason).toBe("battle_not_finished");
    expect(result.damage).toBe(4);
    expect(result.boss_hp).toBe(26);
  });

  it("replays an ally skill and an ally ultimate", () => {
    const skill = simulateBattle(setup({
      boss: { id: "vanya", hp: 10, max_hp: 78, block: 0, atk: 10, moves: [{ type: "attack", dmg: 10 }] },
      ally_levels: { tanya: 1 },
    }), [{ action: { type: "ally", ally: "tanya", skill: "tanya_chair_hit" }, rolls: [] }]);
    expect(skill.supported).toBe(true);
    expect(skill.winner).toBe("hero");
    expect(skill.damage).toBe(14);

    const actions: any[] = [];
    for (let i = 0; i < 3; i += 1) {
      actions.push({ action: { type: "ally", ally: "rita", skill: "rita_bat" }, rolls: [] });
      if (i < 2) {
        actions.push({ action: { type: "end" }, rolls: [] });
        actions.push({ action: { type: "end" }, rolls: [] });
        actions.push({ action: { type: "end" }, rolls: [] });
      }
    }
    actions.push({ action: { type: "ally", ally: "rita", skill: "rita_ult" }, rolls: [] });
    const ult = simulateBattle(setup({
      boss: { id: "vanya", hp: 1000, max_hp: 1000, block: 0, atk: 0, moves: [{ type: "attack", dmg: 0 }] },
      ally_levels: { rita: 5 },
    }), actions);
    expect(ult.supported).toBe(false);
    expect(ult.reason).toBe("battle_not_finished");
    expect(ult.damage).toBeGreaterThan(12);

    const locked = simulateBattle(setup({
      boss: { id: "vanya", hp: 100, max_hp: 100, block: 0, atk: 0, moves: [{ type: "attack", dmg: 0 }] },
      ally_levels: { rita: 5 },
    }), [{ action: { type: "ally", ally: "rita", skill: "rita_ult" }, rolls: [] }]);
    expect(locked.reason).toBe("ally_ult_not_ready");
  });

  it("stuns enemy summons that survive Rita's ult", () => {
    const actions: any[] = [];
    for (let i = 0; i < 3; i += 1) {
      actions.push({ action: { type: "ally", ally: "rita", skill: "rita_bat" }, rolls: [] });
      if (i < 2) actions.push(
        { action: { type: "end" }, rolls: [] },
        { action: { type: "end" }, rolls: [] },
        { action: { type: "end" }, rolls: [] },
      );
    }
    actions.push({ action: { type: "ally", ally: "rita", skill: "rita_ult" }, rolls: [] });
    const result = simulateBattle(setup({
      boss: { id: "vanya", hp: 1000, max_hp: 1000, block: 0, atk: 0, moves: [{ type: "attack", dmg: 0 }] },
      hero: { id: "tanya", hp: 84, max_hp: 84, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      ally_levels: { rita: 5 },
      enemy_summons: [{ id: "add", name: "Суммон", atk: 0, hp: 100, tags: {} }],
    }), actions);
    expect(result.reason).toBe("battle_not_finished");
    expect(result.hero_hp).toBe(84);
  });

  it("applies hardmode thorns, hand pressure and enrage damage", () => {
    const thorns = simulateBattle(setup({
      boss: { id: "vanya", hp: 100, max_hp: 100, block: 0, atk: 0, moves: [{ type: "attack", dmg: 0 }] },
    }), [{ action: { type: "play", card: "chair_pgvgv" }, rolls: [] }], { difficulty: 3 });
    expect(thorns.hero_hp).toBe(81);

    const hand = simulateBattle(setup({
      boss: { id: "vanya", hp: 100, max_hp: 100, block: 0, atk: 0, moves: [{ type: "attack", dmg: 0 }] },
      hand: ["chair_pgvgv", "chair_pgvgv", "chair_pgvgv", "chair_pgvgv", "chair_pgvgv", "chair_pgvgv"],
    }), [{ action: { type: "end" }, rolls: [] }], { difficulty: 7 });
    expect(hand.hero_hp).toBeLessThan(84);

    const enrage = simulateBattle(setup({
      boss: { id: "vanya", hp: 10, max_hp: 100, block: 0, atk: 0, moves: [{ type: "attack", dmg: 10 }] },
    }), [{ action: { type: "end" }, rolls: [] }], { difficulty: 10 });
    expect(enrage.hero_hp).toBe(68);
  });

  it("enforces the ally cooldown and ult charge", () => {
    const base = setup({
      boss: { id: "vanya", hp: 1000, max_hp: 1000, block: 0, atk: 0, moves: [{ type: "attack", dmg: 0 }] },
      ally_levels: { liza: 1 },
    });
    const twice = simulateBattle(base, [
      { action: { type: "ally", ally: "liza", skill: "liza_shield" }, rolls: [] },
      { action: { type: "ally", ally: "liza", skill: "liza_shield" }, rolls: [] },
    ]);
    expect(twice.reason).toBe("ally_on_cooldown");
  });

  it("applies Liza's shield and Rita's cleanse semantics", () => {
    const shield = simulateBattle(setup({
      boss: { id: "vanya", hp: 100, max_hp: 100, block: 0, atk: 10, moves: [{ type: "attack", dmg: 10 }] },
      ally_levels: { liza: 1 },
    }), [
      { action: { type: "ally", ally: "liza", skill: "liza_shield" }, rolls: [] },
      { action: { type: "end" }, rolls: [] },
    ]);
    expect(shield.supported).toBe(false);
    expect(shield.reason).toBe("battle_not_finished");
    expect(shield.damage).toBe(10);
    expect(shield.hero_hp).toBe(84); // the 11 shield absorbs the hit; reflect adds 5.

    const cleanse = simulateBattle(setup({
      boss: { id: "vanya", hp: 100, max_hp: 100, block: 0, atk: 0, moves: [{ type: "attack", dmg: 0 }] },
      hero: { id: "tanya", hp: 50, max_hp: 84, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      ally_levels: { rita: 3 },
    }), [{ action: { type: "ally", ally: "rita", skill: "rita_carbonara" }, rolls: [] }]);
    expect(cleanse.supported).toBe(false);
    expect(cleanse.reason).toBe("battle_not_finished");
    expect(cleanse.hero_hp).toBe(64);
  });

  it("accepts every configured ally skill and ultimate", () => {
    const allies = (baseGameConfig().allies || {}) as Record<string, any>;
    for (const [allyId, ally] of Object.entries(allies)) {
      const skills = [...(ally.skills || []).map((skill: Record<string, any>) => skill.id), ally.ult?.id].filter(Boolean);
      for (const skill of skills) {
        const actions: any[] = [];
        if (skill === ally.ult?.id) {
          const firstSkill = ally.skills?.[0]?.id;
          if (!firstSkill) continue;
          for (let i = 0; i < 3; i += 1) {
            actions.push({ action: { type: "ally", ally: allyId, skill: firstSkill }, rolls: [] });
            if (i < 2) actions.push(
              { action: { type: "end" }, rolls: [] },
              { action: { type: "end" }, rolls: [] },
              { action: { type: "end" }, rolls: [] },
            );
          }
        }
        actions.push({ action: { type: "ally", ally: allyId, skill }, rolls: [] });
        const result = simulateBattle(setup({
          boss: { id: "vanya", hp: 1000, max_hp: 1000, block: 0, atk: 0, moves: [{ type: "attack", dmg: 0 }] },
          hero: { id: "tanya", hp: 999, max_hp: 999, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
          hand: [],
          ally_levels: { [allyId]: 10 },
        }), actions);
        expect(result.reason, `${allyId}/${skill}`).not.toMatch(/^ally_|action_not_supported|rng_rolls_missing/);
      }
    }
  });

  it("applies the gold fist crit damage item", () => {
    const result = simulateBattle(setup({
      boss: { id: "vanya", hp: 50, max_hp: 100, block: 0, atk: 5, moves: [{ type: "attack", dmg: 5 }] },
      hand: ["biysk_fist"],
      card_levels: { biysk_fist: 10 },
      items: ["zolotoy_kastet_94"],
    }), [{ action: { type: "play", card: "biysk_fist" }, rolls: [0], has_rolls: true }]);
    expect(result.supported).toBe(true);
    expect(result.damage).toBe(65);
  });

  it("applies stage-2 anti-heal before the heal lands", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "creep_vova_1",
        hp: 100,
        max_hp: 100,
        block: 0,
        atk: 0,
        is_creep: true,
        stage: 2,
        mechanic: { id: "anti_heal", val: 0.3 },
        moves: [{ type: "attack", dmg: 1 }],
      },
      hero: { id: "tanya", hp: 50, max_hp: 100, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      hand: ["support_tea"],
      card_levels: { support_tea: 1 },
    }), [{ action: { type: "play", card: "support_tea" }, rolls: [] }]);
    expect(result.supported).toBe(false);
    expect(result.hero_hp).toBe(54);
  });

  it("matches Vova's forced sprint, extra hits, and turn-2 exhaustion", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "vova",
        hp: 1000,
        max_hp: 1000,
        block: 0,
        atk: 0,
        temp_atk_bonus: 3,
        moves: [{ type: "multi", hits: 2, dmg: 9 }],
      },
      hero: { id: "tanya", hp: 200, max_hp: 200, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      hand: [],
      deck: [],
      draw_pile: [],
      discard_pile: [],
      card_levels: {},
    }), [
      { action: { type: "end" }, rolls: [] },
      { action: { type: "end" }, rolls: [] },
      { action: { type: "end" }, rolls: [] },
    ]);
    expect(result.supported).toBe(false);
    expect(result.turns).toBe(3);
    expect(result.hero_hp).toBe(148);
  });

  it("does not count a self-hitting boss as hero damage", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "creep_vova_2",
        hp: 10,
        max_hp: 10,
        block: 0,
        atk: 0,
        is_creep: true,
        stage: 2,
        moves: [{ type: "attack_self", dmg: 11, self_dmg: 3 }],
      },
      hero: { id: "tanya", hp: 100, max_hp: 100, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      hand: [],
    }), [{ action: { type: "end" }, rolls: [] }]);
    expect(result.supported).toBe(false);
    expect(result.boss_hp).toBe(7);
    expect(result.damage).toBe(0);
  });

  it("applies Vova phase-2 shield and the extra hit", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "vova",
        hp: 80,
        max_hp: 100,
        block: 0,
        atk: 0,
        moves: [{ type: "attack", dmg: 10 }],
        phase2: { threshold: 0.5, shield: 12, extra_hit: true },
      },
      hero: { id: "tanya", hp: 100, max_hp: 100, energy: 4, energy_per_turn: 3, block: 0, rage: 0 },
      hand: ["chair_pgvgv", "biysk_fist"],
      card_levels: { chair_pgvgv: 1, biysk_fist: 1 },
      deck: [],
      draw_pile: [],
      discard_pile: [],
    }), [
      { action: { type: "play", card: "chair_pgvgv" }, rolls: [0.9, 0.9], has_rolls: true },
      { action: { type: "play", card: "biysk_fist" }, rolls: [0.9, 0.9], has_rolls: true },
      { action: { type: "end" }, rolls: [] },
    ]);
    expect(result.supported).toBe(false);
    expect(result.damage).toBe(33);
    expect(result.boss_hp).toBe(44);
    expect(result.hero_hp).toBe(84);
  });

  it("heals Egor behind a remaining shield", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "egor",
        hp: 80,
        max_hp: 100,
        block: 10,
        atk: 0,
        mechanic: { id: "shield_regen_hp", val: 6 },
        moves: [{ type: "attack", dmg: 5 }],
      },
      hero: { id: "tanya", hp: 100, max_hp: 100, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      hand: [],
    }), [{ action: { type: "end" }, rolls: [] }]);
    expect(result.supported).toBe(false);
    expect(result.boss_hp).toBe(86);
    expect(result.hero_hp).toBe(95);
  });

  it("reflects thorns only from direct card damage", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "creep_egor_1",
        hp: 100,
        max_hp: 100,
        block: 0,
        atk: 0,
        is_creep: true,
        stage: 3,
        mechanic: { id: "thorns", val: 2 },
        moves: [{ type: "attack", dmg: 1 }],
      },
      hero: { id: "tanya", hp: 100, max_hp: 100, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      hand: ["chair_pgvgv"],
      card_levels: { chair_pgvgv: 1 },
      deck: [],
      draw_pile: [],
      discard_pile: [],
    }), [{ action: { type: "play", card: "chair_pgvgv" }, rolls: [0.9, 0.9], has_rolls: true }]);
    expect(result.supported).toBe(false);
    expect(result.damage).toBe(14);
    expect(result.boss_hp).toBe(86);
    expect(result.hero_hp).toBe(98);
  });

  it("makes Egor's tax apply to the next card only", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "creep_egor_2",
        hp: 100,
        max_hp: 100,
        block: 0,
        atk: 0,
        is_creep: true,
        stage: 3,
        moves: [{ type: "tax", dmg: 0, tax: 1 }],
      },
      hero: { id: "tanya", hp: 100, max_hp: 100, energy: 2, energy_per_turn: 2, block: 0, rage: 0 },
      hand: ["chair_pgvgv"],
      card_levels: { chair_pgvgv: 1 },
      deck: [],
      draw_pile: [],
      discard_pile: [],
    }), [
      { action: { type: "end" }, rolls: [] },
      { action: { type: "play", card: "chair_pgvgv" }, rolls: [] },
    ]);
    expect(result.supported).toBe(false);
    expect(result.reason).toBe("not_enough_energy");
  });

  it("applies Denis lightning through shield without consuming it", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "denis",
        hp: 1000,
        max_hp: 1000,
        block: 0,
        atk: 0,
        moves: [{ type: "lightning", dmg: 8 }],
      },
      hero: { id: "tanya", hp: 100, max_hp: 100, energy: 3, energy_per_turn: 3, block: 20, rage: 0 },
      hand: [],
    }), [{ action: { type: "end" }, rolls: [] }]);
    expect(result.supported).toBe(false);
    expect(result.hero_hp).toBe(72);
  });

  it("halves the next heal after chips or crumbs", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "denis",
        hp: 1000,
        max_hp: 1000,
        block: 0,
        atk: 0,
        moves: [{ id: "chips", type: "poison", dmg: 22, poison: 4 }],
      },
      hero: { id: "tanya", hp: 50, max_hp: 100, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      hand: [],
      draw_pile: ["support_tea"],
      card_levels: { support_tea: 1 },
    }), [
      { action: { type: "end" }, rolls: [] },
      { action: { type: "play", card: "support_tea" }, rolls: [] },
    ]);
    expect(result.supported).toBe(false);
    expect(result.hero_hp).toBe(31);
  });

  it("applies Denis crumb poison once per turn on an unshielded hit", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "creep_denis_2",
        hp: 1000,
        max_hp: 1000,
        block: 0,
        atk: 0,
        is_creep: true,
        stage: 4,
        mechanic: { id: "poison_on_hit", val: 1 },
        moves: [{ type: "attack", dmg: 1 }],
      },
      hero: { id: "tanya", hp: 100, max_hp: 100, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      hand: ["chair_pgvgv"],
      card_levels: { chair_pgvgv: 1 },
      deck: [],
      draw_pile: [],
      discard_pile: [],
    }), [
      { action: { type: "play", card: "chair_pgvgv" }, rolls: [0.9, 0.9], has_rolls: true },
      { action: { type: "end" }, rolls: [] },
    ]);
    expect(result.supported).toBe(false);
    expect(result.hero_hp).toBe(98);
  });

  it("reduces direct damage while Vlad's opening evade is active", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "creep_vlad1_1",
        hp: 100,
        max_hp: 100,
        block: 0,
        atk: 0,
        is_creep: true,
        stage: 5,
        evade_turns: 1,
        moves: [{ type: "attack", dmg: 1 }],
      },
      hero: { id: "tanya", hp: 100, max_hp: 100, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      hand: ["chair_pgvgv"],
      card_levels: { chair_pgvgv: 1 },
      deck: [],
      draw_pile: [],
      discard_pile: [],
    }), [{ action: { type: "play", card: "chair_pgvgv" }, rolls: [0.9, 0.9], has_rolls: true }]);
    expect(result.supported).toBe(false);
    expect(result.damage).toBe(8);
    expect(result.boss_hp).toBe(92);
  });

  it("lets Vlad pierce half of the hero's shield", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "vlad1",
        hp: 1000,
        max_hp: 1000,
        block: 0,
        atk: 0,
        moves: [{ type: "pierce", dmg: 37 }],
      },
      hero: { id: "tanya", hp: 100, max_hp: 100, energy: 3, energy_per_turn: 3, block: 20, rage: 0 },
      hand: [],
    }), [{ action: { type: "end" }, rolls: [] }]);
    expect(result.supported).toBe(false);
    expect(result.hero_hp).toBe(73);
  });

  it("halves healing while frost is active", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "creep_vlad1_2",
        hp: 1000,
        max_hp: 1000,
        block: 0,
        atk: 0,
        is_creep: true,
        stage: 5,
        moves: [{ type: "frost", dmg: 15, frost: 2 }],
      },
      hero: { id: "tanya", hp: 50, max_hp: 100, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      hand: [],
      draw_pile: ["support_tea"],
      card_levels: { support_tea: 1 },
    }), [
      { action: { type: "end" }, rolls: [] },
      { action: { type: "play", card: "support_tea" }, rolls: [] },
    ]);
    expect(result.supported).toBe(false);
    expect(result.hero_hp).toBe(38);
  });

  it("makes Tolyas gossip vulnerable after three cards", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "tolya",
        hp: 1000,
        max_hp: 1000,
        block: 0,
        atk: 0,
        mechanic: { id: "gossip_vuln", val: 3 },
        moves: [{ type: "attack", dmg: 10 }],
      },
      hero: { id: "tanya", hp: 100, max_hp: 100, energy: 6, energy_per_turn: 3, block: 0, rage: 0 },
      hand: ["chair_pgvgv", "chair_pgvgv", "chair_pgvgv"],
      card_levels: { chair_pgvgv: 1 },
      deck: [],
      draw_pile: [],
      discard_pile: [],
    }), [
      { action: { type: "play", card: "chair_pgvgv" }, rolls: [0.9, 0.9], has_rolls: true },
      { action: { type: "play", card: "chair_pgvgv" }, rolls: [0.9, 0.9], has_rolls: true },
      { action: { type: "play", card: "chair_pgvgv" }, rolls: [0.9, 0.9], has_rolls: true },
      { action: { type: "end" }, rolls: [] },
    ]);
    expect(result.supported).toBe(false);
    expect(result.hero_hp).toBe(86);
  });

  it("regenerates the spy creep at the end of its turn", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "creep_tolya_2",
        hp: 50,
        max_hp: 100,
        block: 0,
        atk: 0,
        is_creep: true,
        stage: 6,
        mechanic: { id: "regen_hp", val: 5 },
        moves: [{ type: "attack", dmg: 1 }],
      },
      hero: { id: "tanya", hp: 100, max_hp: 100, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      hand: [],
    }), [{ action: { type: "end" }, rolls: [] }]);
    expect(result.supported).toBe(false);
    expect(result.boss_hp).toBe(55);
    expect(result.hero_hp).toBe(99);
  });

  it("grows Vlad-2 attack at the end of a non-stunned turn", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "vlad2",
        hp: 1000,
        max_hp: 1000,
        block: 0,
        atk: 0,
        mechanic: { id: "enrage_turn", val: 2 },
        moves: [{ type: "attack", dmg: 0 }, { type: "attack", dmg: 10 }],
      },
      hero: { id: "tanya", hp: 100, max_hp: 100, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      hand: [],
    }), [
      { action: { type: "end" }, rolls: [] },
      { action: { type: "end" }, rolls: [] },
    ]);
    expect(result.supported).toBe(false);
    expect(result.hero_hp).toBe(88);
  });

  it("reduces direct card damage with the bouncer's heavy armor", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "creep_vlad2_1",
        hp: 100,
        max_hp: 100,
        block: 0,
        atk: 0,
        is_creep: true,
        stage: 7,
        mechanic: { id: "heavy_armor", val: 4 },
        moves: [{ type: "attack", dmg: 1 }],
      },
      hero: { id: "tanya", hp: 100, max_hp: 100, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      hand: ["chair_pgvgv"],
      card_levels: { chair_pgvgv: 1 },
      deck: [],
      draw_pile: [],
      discard_pile: [],
    }), [{ action: { type: "play", card: "chair_pgvgv" }, rolls: [0.9, 0.9], has_rolls: true }]);
    expect(result.supported).toBe(false);
    expect(result.damage).toBe(10);
    expect(result.boss_hp).toBe(90);
  });

  it("lets the broken door pierce a third of the shield", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "creep_vlad2_2",
        hp: 1000,
        max_hp: 1000,
        block: 0,
        atk: 0,
        is_creep: true,
        stage: 7,
        mechanic: { id: "pierce_30", val: 0.3 },
        moves: [{ type: "attack", dmg: 19 }],
      },
      hero: { id: "tanya", hp: 100, max_hp: 100, energy: 3, energy_per_turn: 3, block: 20, rage: 0 },
      hand: [],
    }), [{ action: { type: "end" }, rolls: [] }]);
    expect(result.supported).toBe(false);
    expect(result.hero_hp).toBe(95);
  });

  it("lets Nikita pierce a quarter of the shield", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "nikita",
        hp: 1000,
        max_hp: 1000,
        block: 0,
        atk: 0,
        mechanic: { id: "pierce_25", val: 0.25 },
        moves: [{ type: "attack", dmg: 19 }],
      },
      hero: { id: "tanya", hp: 100, max_hp: 100, energy: 3, energy_per_turn: 3, block: 20, rage: 0 },
      hand: [],
    }), [{ action: { type: "end" }, rolls: [] }]);
    expect(result.supported).toBe(false);
    expect(result.hero_hp).toBe(96);
  });

  it("adds the debt tax to the next card", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "kidala_bilety",
        hp: 100,
        max_hp: 100,
        block: 0,
        atk: 0,
        mechanic: { id: "debt_tax", val: 1 },
        moves: [{ type: "attack", dmg: 0 }],
      },
      hero: { id: "tanya", hp: 100, max_hp: 100, energy: 2, energy_per_turn: 2, block: 0, rage: 0 },
      hand: ["chair_pgvgv"],
      card_levels: { chair_pgvgv: 1 },
      deck: [],
      draw_pile: [],
      discard_pile: [],
    }), [
      { action: { type: "end" }, rolls: [] },
      { action: { type: "play", card: "chair_pgvgv" }, rolls: [] },
    ]);
    expect(result.supported).toBe(false);
    expect(result.reason).toBe("not_enough_energy");
  });

  it("applies depression as a 25% damage cut on the next turn", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "alena_ploskogubcy",
        hp: 1000,
        max_hp: 1000,
        block: 0,
        atk: 0,
        moves: [{ type: "debuff_depress", dmg: 0 }],
      },
      hero: { id: "tanya", hp: 100, max_hp: 100, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      hand: [],
      draw_pile: ["chair_pgvgv"],
      card_levels: { chair_pgvgv: 1 },
    }), [
      { action: { type: "end" }, rolls: [] },
      { action: { type: "play", card: "chair_pgvgv" }, rolls: [0.9, 0.9], has_rolls: true },
    ]);
    expect(result.supported).toBe(false);
    expect(result.damage).toBe(11);
  });

  it("applies healing-bonus items", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "vanya",
        hp: 1000,
        max_hp: 1000,
        block: 0,
        atk: 0,
        moves: [{ type: "attack", dmg: 0 }],
      },
      hero: { id: "tanya", hp: 50, max_hp: 100, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      hand: ["support_tea"],
      card_levels: { support_tea: 1 },
      items: ["sharf_podrugi"],
    }), [{ action: { type: "play", card: "support_tea" }, rolls: [] }]);
    expect(result.supported).toBe(false);
    expect(result.hero_hp).toBe(58);
  });

  it("applies server talent attack bonuses to card damage", () => {
    const plain = simulateBattle(setup({
      boss: { id: "vanya", hp: 500, max_hp: 500, block: 0, atk: 0, moves: [{ type: "attack", dmg: 0 }] },
      hand: ["chair_pgvgv"],
    }), [{ action: { type: "play", card: "chair_pgvgv" }, rolls: [0.99, 0.99], has_rolls: true }]);
    const talented = simulateBattle(setup({
      boss: { id: "vanya", hp: 500, max_hp: 500, block: 0, atk: 0, moves: [{ type: "attack", dmg: 0 }] },
      hand: ["chair_pgvgv"],
      talents: { atk_pct: 0.5 },
    }), [{ action: { type: "play", card: "chair_pgvgv" }, rolls: [0.99, 0.99], has_rolls: true }]);
    expect(plain.damage).toBe(14);
    expect(talented.damage).toBe(21);
  });

  it("applies the cost2 talent discount once per turn", () => {
    const first = simulateBattle(setup({
      boss: { id: "vanya", hp: 500, max_hp: 500, block: 0, atk: 0, moves: [{ type: "attack", dmg: 0 }] },
      hero: { id: "tanya", hp: 84, max_hp: 84, energy: 2, energy_per_turn: 3, block: 0, rage: 0 },
      hand: ["chair_pgvgv"],
      talents: { cost2_discount: 1 },
    }), [{ action: { type: "play", card: "chair_pgvgv" }, rolls: [0.99, 0.99], has_rolls: true }]);
    expect(first.snapshot?.hero.energy).toBe(1);
  });

  it("triggers category synergies after three cards of a category", () => {
    const result = simulateBattle(setup({
      boss: { id: "vanya", hp: 500, max_hp: 500, block: 0, atk: 0, moves: [{ type: "attack", dmg: 0 }] },
      hero: { id: "tanya", hp: 84, max_hp: 84, energy: 10, energy_per_turn: 3, block: 0, rage: 0 },
      hand: ["chair_pgvgv", "chair_pgvgv", "chair_pgvgv"],
    }), [
      { action: { type: "play", card: "chair_pgvgv" }, rolls: [0.99, 0.99], has_rolls: true },
      { action: { type: "play", card: "chair_pgvgv" }, rolls: [0.99, 0.99], has_rolls: true },
      { action: { type: "play", card: "chair_pgvgv" }, rolls: [0.99, 0.99], has_rolls: true },
    ]);
    expect(result.snapshot?.hero.berserk_ready).toBe(true);
  });

  it("gives Liza a Weak window when poison crosses ten stacks", () => {
    const result = simulateBattle(setup({
      boss: { id: "vanya", hp: 1000, max_hp: 1000, block: 0, atk: 0, moves: [{ type: "attack", dmg: 0 }] },
      hero: { id: "liza", hp: 76, max_hp: 76, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      hand: ["balms_6", "balms_6"],
      card_levels: { balms_6: 1 },
      deck: [],
      draw_pile: [],
      discard_pile: [],
    }), [
      { action: { type: "play", card: "balms_6" }, rolls: [] },
      { action: { type: "play", card: "balms_6" }, rolls: [] },
    ]);
    expect(result.snapshot?.boss.poison).toBeGreaterThanOrEqual(10);
    expect(result.snapshot?.boss.weak_turns).toBe(1);
  });

  it("gives Jenya rage on a critical hit", () => {
    const result = simulateBattle(setup({
      boss: { id: "vanya", hp: 1000, max_hp: 1000, block: 0, atk: 0, moves: [{ type: "attack", dmg: 0 }] },
      hero: { id: "jenya", hp: 78, max_hp: 78, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      hand: ["ochered_v_pyaterochke"],
      card_levels: { ochered_v_pyaterochke: 1 },
      deck: [],
      draw_pile: [],
      discard_pile: [],
    }), [{ action: { type: "play", card: "ochered_v_pyaterochke" }, rolls: [0, 0], has_rolls: true }]);
    expect(result.snapshot?.hero.rage).toBe(7);
  });

  it("compares battle damage, turns and winner", () => {
    const result = simulateBattle(setup(), [{ action: { type: "play", card: "chair_pgvgv" }, rolls: [] }]);
    expect(compareBattleClaim(result, { battle_damage: 22, battle_turns: 1, won: true })).toEqual({ ok: true });
    expect(compareBattleClaim(result, { battle_damage: 23, battle_turns: 1, won: true })).toEqual({ ok: false, reason: "damage_mismatch" });
    expect(compareBattleClaim(result, { battle_damage: 22, battle_turns: 2, won: true })).toEqual({ ok: false, reason: "turns_mismatch" });
  });
});

describe("GDD v1.0 Phase 1 combat mechanics", () => {
  it("targets a non-taunt enemy summon via target_summon_id without hitting boss", () => {
    const s = setup({
      hand: ["chair_pgvgv"],
      boss: {
        id: "vanya",
        name: "Ваня",
        hp: 80,
        max_hp: 80,
        block: 0,
        atk: 6,
        atk_bonus: 0,
        temp_atk_bonus: 0,
        rating: 1,
        stun_resist: 0,
        moves: [{ id: "hit", type: "attack", dmg: 6 }],
        phase2: null,
        mechanic: null,
      } as any,
      enemy_summons: [
        { id: "sum_a", name: "Подмастерье", atk: 4, hp: 5, max_hp: 5, tags: [] },
      ],
    });
    const res = simulateBattle(s, [
      { action: { type: "play", card: "chair_pgvgv", target_summon_id: "sum_a" }, rolls: [0.5] },
    ]);
    expect(res.snapshot?.boss.hp).toBe(80);
    expect(res.snapshot?.enemy_summons.length).toBe(0);
  });

  it("ticks Kenty charge +1 on end turn and freezes during unavailable_turns", () => {
    const s = setup({
      hand: ["chair_pgvgv"],
      ally_levels: { liza: 1 },
      ally_unavailable: { liza: 1 },
    } as any);
    const res1 = simulateBattle(s, [{ action: { type: "end" }, rolls: [0.5, 0.5, 0.5, 0.5, 0.5] }]);
    expect((res1.snapshot?.allies?.liza as any)?.charge).toBe(0);
    expect((res1.snapshot?.allies?.liza as any)?.unavailable_turns).toBe(0);

    const res2 = simulateBattle(s, [
      { action: { type: "end" }, rolls: [0.5, 0.5, 0.5, 0.5, 0.5] },
      { action: { type: "end" }, rolls: [0.5, 0.5, 0.5, 0.5, 0.5] },
    ]);
    expect((res2.snapshot?.allies?.liza as any)?.charge).toBe(1);
  });

  it("does not infinite-recurse when boss reflect hits hero with reflect_pct", () => {
    const s = setup({
      hand: ["iron_nerves", "chair_pgvgv"],
      boss: {
        id: "vanya",
        name: "Ваня",
        hp: 100,
        max_hp: 100,
        block: 0,
        atk: 6,
        atk_bonus: 0,
        temp_atk_bonus: 0,
        rating: 1,
        stun_resist: 0,
        reflect: 3,
        moves: [{ id: "hit", type: "attack", dmg: 6 }],
        phase2: null,
        mechanic: null,
      } as any,
    });
    const res = simulateBattle(s, [
      { action: { type: "play", card: "iron_nerves" }, rolls: [] },
      { action: { type: "play", card: "chair_pgvgv" }, rolls: [0.5] },
    ]);
    expect(res.snapshot?.hero.hp).toBeGreaterThan(0);
    expect(res.snapshot?.boss.hp).toBeGreaterThan(0);
  });

  it("supports voluntary team_roster swap action once per turn and swaps unique cards", () => {
    const res = simulateBattle({
      seed: 1,
      team_roster: ["tanya", "liza", "rita"],
      hero: { id: "tanya", hp: 84, max_hp: 84, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      boss: { id: "super_ex", hp: 200, max_hp: 200, block: 0, atk: 10, moves: [{ type: "attack", dmg: 10 }], mechanic: null, phase2: null },
      deck: ["u_tanya_chair", "chair_pgvgv"],
      hand: ["u_tanya_chair", "chair_pgvgv"],
      draw_pile: [],
      discard_pile: [],
      card_levels: { u_tanya_chair: 1, chair_pgvgv: 1 },
      items: [],
    } as any, [
      { action: { type: "swap", hero: "rita" }, rolls: [], has_rolls: true },
    ]);
    expect(res.reason).toBe("battle_not_finished");
    expect(res.snapshot?.hero.id).toBe("rita");
    expect(res.snapshot?.hand).toContain("u_rita_novel");
    expect(res.snapshot?.hand).not.toContain("u_tanya_chair");
    expect((res.snapshot?.allies as any)?.tanya).toBeTruthy();

    const doubleSwap = simulateBattle({
      seed: 1,
      team_roster: ["tanya", "liza", "rita"],
      hero: { id: "tanya", hp: 84, max_hp: 84, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      boss: { id: "super_ex", hp: 200, max_hp: 200, block: 0, atk: 10, moves: [{ type: "attack", dmg: 10 }], mechanic: null, phase2: null },
      deck: ["u_tanya_chair"],
      hand: ["u_tanya_chair"],
      draw_pile: [],
      discard_pile: [],
      card_levels: { u_tanya_chair: 1 },
      items: [],
    } as any, [
      { action: { type: "swap", hero: "rita" }, rolls: [], has_rolls: true },
      { action: { type: "swap", hero: "liza" }, rolls: [], has_rolls: true },
    ]);
    expect(doubleSwap.supported).toBe(false);
    expect(doubleSwap.reason).toBe("swap_already_used");
  });
});
