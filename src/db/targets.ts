import type { Env } from "../env";
import { all, first, jparse, run } from "./client";
import { getJsonSetting, getSetting, setJsonSetting } from "./settings";

export const PRESET_LIZA = [
  "я бессердечная черствая тварь",
  "бессердечная черствая тварь",
  "черствая тварь",
  "добро пожаловать в нашу фэмили",
  "в нашу фэмили",
  "в фэмили",
  "а минусы будут",
  "начальник",
  "хорошо начальник",
  "любимый начальник",
  "вообще",
  "пасиба",
  "сиб",
  "нада",
  "на красном",
  "на работе",
  "окак",
  "пиздец",
  "заебись",
  "не хочу",
  "слава богу",
  "ц",
  "хаха",
  "😹", "🥲", "🥺", "🥹", "🙏", "😐",
];

export const PRESET_TANYA = [
  "иди в пень",
  "идите в пень",
  "да знаю я",
  "факт",
  "ваще",
  "ток",
  "кст",
  "кнш",
  "збс",
  "хз",
  "руся",
  "илья",
  "ребят",
  "в бийске",
  "в бийск",
  "в нск",
  "на точке",
  "колбы",
  "окак",
  "пиздец",
  "заебись",
  "не хочу",
  "слава богу",
  "ХАХА",
  "😭",
];

export interface TargetProfile {
  username: string;
  auto_poop: boolean;
  stickers: string[];
  triggers: string[];
}

export function normalizeUsername(username: string | null | undefined): string {
  return String(username || "").trim().replace(/^@/, "").toLowerCase();
}

function rowToProfile(row: Record<string, unknown>): TargetProfile {
  return {
    username: String(row.username || "").toLowerCase(),
    auto_poop: Boolean(row.auto_poop),
    stickers: jparse<string[]>(row.stickers, []),
    triggers: jparse<string[]>(row.triggers, []),
  };
}

export async function getTargetProfile(env: Env, username: string): Promise<TargetProfile | null> {
  const u = normalizeUsername(username);
  if (!u) return null;
  const row = await first<Record<string, unknown>>(
    env,
    "SELECT username, auto_poop, stickers, triggers FROM target_profiles WHERE username = ?",
    u,
  );
  return row ? rowToProfile(row) : null;
}

export async function getAllTargetProfiles(env: Env): Promise<Record<string, TargetProfile>> {
  const rows = await all<Record<string, unknown>>(env, "SELECT username, auto_poop, stickers, triggers FROM target_profiles");
  const out: Record<string, TargetProfile> = {};
  for (const row of rows) {
    const p = rowToProfile(row);
    if (p.username) out[p.username] = p;
  }
  return out;
}

export async function createTargetProfile(
  env: Env,
  username: string,
  autoPoop = false,
  stickers: string[] = [],
  triggers: string[] = [],
): Promise<TargetProfile | null> {
  const u = normalizeUsername(username);
  if (!u) return null;
  await run(
    env,
    "INSERT OR IGNORE INTO target_profiles (username, auto_poop, stickers, triggers) VALUES (?, ?, ?, ?)",
    u,
    autoPoop ? 1 : 0,
    JSON.stringify(stickers || []),
    JSON.stringify(triggers || []),
  );
  return getTargetProfile(env, u);
}

export async function deleteTargetProfile(env: Env, username: string): Promise<void> {
  await run(env, "DELETE FROM target_profiles WHERE username = ?", normalizeUsername(username));
}

export async function toggleProfileAutoPoop(env: Env, username: string): Promise<boolean> {
  const u = normalizeUsername(username);
  const prof = await getTargetProfile(env, u);
  const next = !prof?.auto_poop;
  if (prof) {
    await run(env, "UPDATE target_profiles SET auto_poop = ? WHERE username = ?", next ? 1 : 0, u);
  } else {
    await createTargetProfile(env, u, next);
  }
  return next;
}

export async function addProfileSticker(env: Env, username: string, fileId: string): Promise<void> {
  const u = normalizeUsername(username);
  const prof = (await getTargetProfile(env, u)) || (await createTargetProfile(env, u));
  if (!prof) return;
  const stickers = prof.stickers.includes(fileId) ? prof.stickers : [...prof.stickers, fileId];
  await run(env, "UPDATE target_profiles SET stickers = ? WHERE username = ?", JSON.stringify(stickers), u);
}

export async function clearProfileStickers(env: Env, username: string): Promise<void> {
  await run(env, "UPDATE target_profiles SET stickers = '[]' WHERE username = ?", normalizeUsername(username));
}

export async function setProfileTriggers(env: Env, username: string, triggers: string[]): Promise<void> {
  const u = normalizeUsername(username);
  const exists = await getTargetProfile(env, u);
  if (!exists) await createTargetProfile(env, u);
  await run(env, "UPDATE target_profiles SET triggers = ? WHERE username = ?", JSON.stringify(triggers), u);
}

export async function saveMessage(
  env: Env,
  chatId: number,
  messageId: number,
  userId: number,
  username: string | null,
): Promise<void> {
  await run(
    env,
    "INSERT OR IGNORE INTO messages (chat_id, message_id, user_id, username) VALUES (?, ?, ?, ?)",
    chatId,
    messageId,
    userId,
    (username || "").toLowerCase(),
  );
}

export async function getUserMessages(
  env: Env,
  chatId: number,
  username: string | null,
  userId: number | null,
  limit = 100,
): Promise<number[]> {
  const clean = normalizeUsername(username);
  const lim = Math.max(1, Math.min(100, Math.trunc(limit)));
  let rows: Array<{ message_id: number }>;
  if (clean && userId) {
    rows = await all(env, "SELECT message_id FROM messages WHERE chat_id = ? AND (username = ? OR user_id = ?) ORDER BY message_id DESC LIMIT ?", chatId, clean, userId, lim);
  } else if (clean) {
    rows = await all(env, "SELECT message_id FROM messages WHERE chat_id = ? AND username = ? ORDER BY message_id DESC LIMIT ?", chatId, clean, lim);
  } else if (userId) {
    rows = await all(env, "SELECT message_id FROM messages WHERE chat_id = ? AND user_id = ? ORDER BY message_id DESC LIMIT ?", chatId, userId, lim);
  } else {
    return [];
  }
  return rows.map((r) => Number(r.message_id));
}

export async function getLastChatForUser(
  env: Env,
  username: string | null,
  userId: number | null,
): Promise<number | null> {
  const clean = normalizeUsername(username);
  let row: { chat_id: number } | null;
  if (clean) {
    row = await first(env, "SELECT chat_id FROM messages WHERE username = ? AND chat_id < 0 ORDER BY created_at DESC, message_id DESC LIMIT 1", clean);
  } else if (userId) {
    row = await first(env, "SELECT chat_id FROM messages WHERE user_id = ? AND chat_id < 0 ORDER BY created_at DESC, message_id DESC LIMIT 1", userId);
  } else {
    return null;
  }
  return row ? Number(row.chat_id) : null;
}

export async function getRecentChatUsers(env: Env, chatId: number, limit = 8): Promise<string[]> {
  const rows = await all<{ username: string }>(
    env,
    "SELECT username FROM messages WHERE chat_id = ? AND username IS NOT NULL AND username != '' GROUP BY username ORDER BY MAX(message_id) DESC LIMIT ?",
    chatId,
    Math.max(1, Math.min(50, limit)),
  );
  return rows.map((r) => r.username);
}

export async function upsertChatMember(
  env: Env,
  chatId: number,
  userId: number,
  username = "",
  fullName = "",
  isBot = false,
): Promise<void> {
  const cleanUser = String(username || "").trim().replace(/^@/, "").slice(0, 255);
  const cleanName = String(fullName || "").trim().slice(0, 255);
  await run(
    env,
    `INSERT INTO chat_members (chat_id, user_id, username, full_name, is_bot, updated_at)
     VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(chat_id, user_id) DO UPDATE SET
       username = excluded.username,
       full_name = COALESCE(NULLIF(excluded.full_name, ''), chat_members.full_name),
       is_bot = excluded.is_bot,
       updated_at = CURRENT_TIMESTAMP`,
    chatId,
    userId,
    cleanUser,
    cleanName,
    isBot ? 1 : 0,
  );
}

export async function removeChatMember(env: Env, chatId: number, userId: number): Promise<void> {
  await run(env, "DELETE FROM chat_members WHERE chat_id = ? AND user_id = ?", chatId, userId);
}

export interface ChatMemberCandidate {
  user_id: number;
  username: string;
  full_name: string;
  is_bot: boolean;
}

export async function getChatMemberCandidates(env: Env, chatId: number): Promise<Record<number, ChatMemberCandidate>> {
  const members: Record<number, ChatMemberCandidate> = {};
  const rows = await all<Record<string, unknown>>(
    env,
    "SELECT user_id, username, full_name, is_bot FROM chat_members WHERE chat_id = ?",
    chatId,
  );
  for (const r of rows) {
    const uid = Number(r.user_id);
    members[uid] = {
      user_id: uid,
      username: String(r.username || ""),
      full_name: String(r.full_name || ""),
      is_bot: Boolean(r.is_bot),
    };
  }
  const msgRows = await all<{ user_id: number; username: string | null }>(
    env,
    "SELECT user_id, username FROM messages WHERE chat_id = ? AND user_id IS NOT NULL ORDER BY message_id DESC LIMIT 1000",
    chatId,
  );
  for (const r of msgRows) {
    const uid = Number(r.user_id);
    if (!uid) continue;
    const name = String(r.username || "").replace(/^@/, "");
    if (!members[uid]) {
      members[uid] = { user_id: uid, username: name, full_name: "", is_bot: false };
    } else if (name && !members[uid].username) {
      members[uid].username = name;
    }
  }
  return members;
}

export async function getKnownGamePlayerIds(env: Env, limit = 100): Promise<Array<Record<string, unknown>>> {
  return all(
    env,
    "SELECT user_id, username, display_name FROM game_scores ORDER BY updated_at DESC LIMIT ?",
    Math.max(1, Math.min(100, limit)),
  );
}

export async function getAllGamePlayerIds(env: Env): Promise<number[]> {
  const rows = await all<{ user_id: number }>(
    env,
    `SELECT user_id FROM game_scores
     UNION SELECT user_id FROM raid_participants
     UNION SELECT user_id FROM player_decks
     UNION SELECT ABS(user_id) FROM game_saves`,
  );
  return [...new Set(rows.map((r) => Number(r.user_id)).filter((id) => id > 0))].sort((a, b) => a - b);
}

export async function getAllGroupChatIds(env: Env): Promise<number[]> {
  const rows = await all<{ chat_id: number }>(
    env,
    "SELECT chat_id FROM messages WHERE chat_id < 0 UNION SELECT chat_id FROM chat_members WHERE chat_id < 0",
  );
  return [...new Set(rows.map((r) => Number(r.chat_id)).filter((id) => id < 0))].sort((a, b) => a - b);
}

export async function getDmBlockedUids(env: Env): Promise<Set<number>> {
  const arr = await getJsonSetting<unknown[]>(env, "game_dm_blocked_uids", []);
  return new Set(Array.isArray(arr) ? arr.map(Number).filter(Boolean) : []);
}

export async function setDmBlockedUids(env: Env, uids: Set<number>): Promise<void> {
  await setJsonSetting(env, "game_dm_blocked_uids", [...uids].map(Number).filter(Boolean).sort((a, b) => a - b));
}

export async function markDmReachable(env: Env, userId: number): Promise<void> {
  if (!userId) return;
  const blocked = await getDmBlockedUids(env);
  if (blocked.delete(userId)) await setDmBlockedUids(env, blocked);
}

export async function ensureSeedProfiles(env: Env): Promise<void> {
  // D1 migration seeds these; this keeps local/dev databases usable if the seed was skipped.
  if (!(await getTargetProfile(env, "gromovae1v"))) await createTargetProfile(env, "gromovae1v", false, [], PRESET_LIZA);
  if (!(await getTargetProfile(env, "durman_zxz"))) await createTargetProfile(env, "durman_zxz", false, [], PRESET_TANYA);
}

export { getSetting };
