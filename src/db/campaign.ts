import type { Env } from "../env";
import type { AnyObj, PlayerMeta } from "../types";
import { baseGameConfig } from "../game/config";
import { campaignActs, campaignActsV1, lastStageOfAct, type CampaignAct } from "../game/campaign";
import { all, first, jparse, run } from "./client";

export type CampaignChapterProgress = {
  chapter_id: string;
  boss_id: string;
  stage: number;
  unlocked: boolean;
  cleared: boolean;
  cleared_by_hero: string;
};

export type CampaignActProgress = {
  act_id: string;
  act: number;
  order: number;
  name: string;
  unlocked: boolean;
  cleared: boolean;
  cleared_by_hero: string;
  chapters: CampaignChapterProgress[];
};

export type CampaignActV1Progress = {
  act_id: string;
  act: number;
  order: number;
  name: string;
  hero_id: string;
  unlocked: boolean;
  cleared: boolean;
};

export type CampaignProgress = {
  acts: CampaignActProgress[];
  acts_v1?: CampaignActV1Progress[];
  legacy: boolean;
};

export type CampaignProgressWrite = {
  actId: string;
  /** Empty for the act row; `chapter_<boss_id>` for a chapter. */
  chapterId?: string;
  heroId?: string;
  unlocked?: boolean;
  cleared?: boolean;
};

type ProgressRow = {
  act_id: string;
  chapter_id: string;
  unlocked: number;
  cleared: number;
  cleared_by_hero: string;
};

type MetaRow = {
  story_cleared_tanya: number | null;
  active_hero: string | null;
  stats: unknown;
};

const META_SQL =
  "SELECT story_cleared_tanya, active_hero, stats FROM player_meta WHERE user_id = ?";
const ROWS_SQL =
  "SELECT act_id, chapter_id, unlocked, cleared, cleared_by_hero FROM player_campaign_progress WHERE user_id = ?";
const LEGACY_INSERT_SQL = `INSERT OR IGNORE INTO player_campaign_progress
  (user_id, act_id, chapter_id, unlocked, cleared, cleared_by_hero, cleared_at)
  VALUES (?, ?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE NULL END)`;
// Monotonic flags: a stale request can never un-clear progress or overwrite the first hero.
const UPSERT_SQL = `INSERT INTO player_campaign_progress
  (user_id, act_id, chapter_id, unlocked, cleared, cleared_by_hero, cleared_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE NULL END, CURRENT_TIMESTAMP)
  ON CONFLICT(user_id, act_id, chapter_id) DO UPDATE SET
    unlocked = MAX(unlocked, excluded.unlocked),
    cleared = MAX(cleared, excluded.cleared),
    cleared_by_hero = CASE
      WHEN cleared_by_hero = '' AND excluded.cleared = 1 THEN excluded.cleared_by_hero
      ELSE cleared_by_hero END,
    cleared_at = CASE
      WHEN cleared_at IS NULL AND excluded.cleared = 1 THEN CURRENT_TIMESTAMP
      ELSE cleared_at END,
    updated_at = CURRENT_TIMESTAMP`;

function contentIds(): AnyObj {
  return ((baseGameConfig() as AnyObj).content_ids as AnyObj) || {};
}

function actKey(actId: number): string {
  const runtime = contentIds().acts?.[`act:${Number(actId)}`]?.runtime_id;
  return String(runtime || `act_${Number(actId)}`);
}

function bossIdForStage(stage: number): string {
  const bosses = ((baseGameConfig() as AnyObj).bosses as AnyObj[]) || [];
  const boss = bosses[Math.max(1, Math.trunc(stage)) - 1];
  return boss ? String(boss.id || "") : "";
}

function chapterKey(stage: number): string {
  const bossId = bossIdForStage(stage);
  const runtime = contentIds().chapters?.[`chapter:${bossId}`]?.runtime_id;
  return String(runtime || `chapter_${bossId || `stage_${stage}`}`);
}

function stagesOf(act: CampaignAct): number[] {
  return (Array.isArray(act.stages) ? act.stages : []).filter(
    (stage) => Number.isInteger(stage) && stage > 0,
  );
}

/** Stage numbers whose stats entry is truthy (`story_stage_seen` / `story_stage_clears`). */
function stageSet(raw: unknown): Set<number> {
  const out = new Set<number>();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const stage = Number(key);
    if (Number.isInteger(stage) && stage > 0 && Number(value)) out.add(stage);
  }
  return out;
}

function legacyActCleared(
  actId: number,
  storyCleared: boolean,
  act2Cleared: boolean,
  clears: Set<number>,
): boolean {
  const flag = actId === 1 ? storyCleared : actId === 2 ? act2Cleared : false;
  const last = lastStageOfAct(actId);
  return flag || (last > 0 && clears.has(last));
}

function legacyRows(
  acts: CampaignAct[],
  storyCleared: boolean,
  act2Cleared: boolean,
  seen: Set<number>,
  clears: Set<number>,
  hero: string,
): ProgressRow[] {
  const rows: ProgressRow[] = [];
  for (const act of acts) {
    const actId = actKey(act.id);
    const actCleared = legacyActCleared(act.id, storyCleared, act2Cleared, clears);
    if (actCleared) {
      rows.push({ act_id: actId, chapter_id: "", unlocked: 1, cleared: 1, cleared_by_hero: hero });
    }
    for (const stage of stagesOf(act)) {
      const cleared = actCleared || clears.has(stage);
      if (!cleared && !seen.has(stage)) continue;
      rows.push({
        act_id: actId,
        chapter_id: chapterKey(stage),
        unlocked: 1,
        cleared: cleared ? 1 : 0,
        cleared_by_hero: cleared ? hero : "",
      });
    }
  }
  return rows;
}

/**
 * Campaign progress for one player. Legacy `player_meta` story flags are the source of
 * truth until a player has rows; they are seeded once, then the table wins.
 */
export async function getCampaignProgress(
  env: Env,
  userId: number,
  profile?: PlayerMeta,
): Promise<CampaignProgress> {
  const uid = Math.trunc(Number(userId));
  const acts = campaignActs();
  const meta: MetaRow | null = profile
    ? {
      story_cleared_tanya: profile.story_cleared_tanya ? 1 : 0,
      active_hero: profile.active_hero,
      stats: profile.stats,
    }
    : await first<MetaRow>(env, META_SQL, uid);
  const stats: AnyObj = meta?.stats && typeof meta.stats === "object" && !Array.isArray(meta.stats)
    ? (meta.stats as AnyObj)
    : jparse<AnyObj>(meta?.stats, {});
  const seen = stageSet(stats.story_stage_seen);
  const clears = stageSet(stats.story_stage_clears);
  const storyCleared = Boolean(meta?.story_cleared_tanya);
  const act2Cleared = Number(stats.act2_cleared) > 0;
  const hero = String(meta?.active_hero || "tanya");
  // Legacy story flags describe Tanya's original campaign, not whichever hero
  // happened to be selected when the progress was migrated.
  const legacyHero = "tanya";
  const legacy = storyCleared || act2Cleared || seen.size > 0 || clears.size > 0;

  // With a profile in hand, a player without legacy progress cannot have rows
  // yet, so skip the table read on the hot /config path. Direct callers still
  // read the table and see rows written by recordCampaignProgress.
  let stored: ProgressRow[] = [];
  if (legacy || !profile) stored = await all<ProgressRow>(env, ROWS_SQL, uid);
  if (legacy && stored.length === 0) {
    const seed = legacyRows(acts, storyCleared, act2Cleared, seen, clears, legacyHero);
    if (seed.length) {
      for (const row of seed) {
        await run(
          env,
          LEGACY_INSERT_SQL,
          uid,
          row.act_id,
          row.chapter_id,
          row.unlocked,
          row.cleared,
          row.cleared_by_hero,
          row.cleared,
        );
      }
      stored = seed;
    }
  }

  const rows = new Map<string, ProgressRow>();
  for (const row of stored) rows.set(`${row.act_id}|${row.chapter_id}`, row);

  const out: CampaignActProgress[] = [];
  let previousCleared = false;
  [...acts]
    .sort((a, b) => Number(a.order) - Number(b.order))
    .forEach((act, actIndex) => {
      const actId = actKey(act.id);
      const actRow = rows.get(`${actId}|`);
      const legacyCleared = legacyActCleared(act.id, storyCleared, act2Cleared, clears);
      const fallbackHero = legacyCleared ? legacyHero : hero;
      const actCleared = Boolean(actRow?.cleared) || legacyCleared;
      const actUnlocked =
        actIndex === 0 || actCleared || Boolean(actRow?.unlocked) || previousCleared;
      const actHero = String(actRow?.cleared_by_hero || "") || (actCleared ? fallbackHero : "");
      let previousChapterCleared = false;

      const chapters = stagesOf(act).map((stage, chapterIndex) => {
        const row = rows.get(`${actId}|${chapterKey(stage)}`);
        const cleared = Boolean(row?.cleared) || actCleared || clears.has(stage);
        const unlocked =
          actUnlocked &&
          (chapterIndex === 0 ||
            cleared ||
            previousChapterCleared ||
            Boolean(row?.unlocked) ||
            seen.has(stage));
        previousChapterCleared = cleared;
        return {
          chapter_id: chapterKey(stage),
          boss_id: bossIdForStage(stage),
          stage,
          unlocked,
          cleared,
          cleared_by_hero:
            String(row?.cleared_by_hero || "") ||
            (cleared ? actHero || fallbackHero : ""),
        };
      });

      out.push({
        act_id: actId,
        act: Number(act.id),
        order: Number(act.order),
        name: String(act.name || ""),
        unlocked: actUnlocked,
        cleared: actCleared,
        cleared_by_hero: actHero,
        chapters,
      });
      previousCleared = actCleared;
    });

  const actsV1: CampaignActV1Progress[] = [];
  let prevV1Cleared = false;
  campaignActsV1().forEach((actV1, idx) => {
    const num = idx + 1;
    const actId = `act_${num}`;
    const cleared = num === 1
      ? (storyCleared || Boolean(stats.act1_cleared) || Boolean(rows.get("act_1|")?.cleared))
      : (Boolean(stats[`act${num}_cleared`]) || Boolean(rows.get(`${actId}|`)?.cleared));
    const unlocked = num === 1 || cleared || prevV1Cleared || Boolean(rows.get(`${actId}|`)?.unlocked);
    const rawV1 = actV1 as Record<string, any>;
    const v1Hero = String(rawV1.hero_id || rawV1.hero || (Array.isArray(rawV1.heroes) ? rawV1.heroes[0] : "") || "");
    actsV1.push({
      act_id: actId,
      act: num,
      order: Number(actV1.order ?? num),
      name: String(actV1.name || `Акт ${num}`),
      hero_id: v1Hero,
      unlocked,
      cleared,
    });
    prevV1Cleared = cleared;
  });

  return { acts: out, acts_v1: actsV1, legacy };
}

export async function recordCampaignProgress(
  env: Env,
  userId: number,
  input: CampaignProgressWrite,
): Promise<void> {
  const uid = Math.trunc(Number(userId));
  if (!uid) throw new Error("recordCampaignProgress: user_id is required");
  const actId = String(input.actId || "").trim();
  if (!actId) throw new Error("recordCampaignProgress: act_id is required");
  const chapterId = String(input.chapterId || "").trim();
  const cleared = input.cleared ? 1 : 0;
  await run(
    env,
    UPSERT_SQL,
    uid,
    actId,
    chapterId,
    input.unlocked || input.cleared ? 1 : 0,
    cleared,
    cleared ? String(input.heroId || "").trim() : "",
    cleared,
  );
}
