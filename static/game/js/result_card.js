// Module: result_card.js — 1080x1350 VHS result card for the end-of-run screen.
const RESULT_CARD_URL = "telegram-poop-game.klaksivex.workers.dev";
const RESULT_CARD_FILE = "tanya-result.png";

function resultCardName(id) {
  if (CONFIG && CONFIG.cards && CONFIG.cards[id] && CONFIG.cards[id].name) return CONFIG.cards[id].name;
  const heroes = (CONFIG && CONFIG.heroes) || {};
  for (const hid of Object.keys(heroes)) {
    const found = (heroes[hid].unique_cards || []).find((c) => c && c.id === id);
    if (found) return found.name;
  }
  return String(id || "");
}

function getResultCardData() {
  const st = state || {};
  const heroId = st.heroId || "tanya";
  const hero = (CONFIG && CONFIG.heroes && CONFIG.heroes[heroId]) || (CONFIG && CONFIG.hero) || { name: "Таня" };
  const player = (typeof PLAYER !== "undefined" && PLAYER) || {};
  const mode = st.mode || "story";

  let modeLine;
  if (mode === "raid") {
    const bossName = (st.raid && st.raid.eventCfg && st.raid.eventCfg.boss && st.raid.eventCfg.boss.name)
      || (st.boss && st.boss.name)
      || (typeof RAID_STATE !== "undefined" && RAID_STATE && RAID_STATE.boss_name)
      || "ИВЕНТ";
    modeLine = `РЕЙД · ${bossName}`;
  } else if (mode === "endless") {
    modeLine = `БЕСКОНЕЧНОСТЬ · ВОЛНА ${Math.max(1, Number(st.endlessWave) || 1)}`;
  } else if (st.secretBossId) {
    modeLine = `СЕКРЕТ · ${String((st.boss && st.boss.name) || "ТАЙНЫЙ БОСС").toUpperCase()}`;
  } else if (st.actId) {
    const sp = typeof getActStageProgress === "function" ? getActStageProgress(st) : { stage: 1, total: 1 };
    const actRoman = { act2: "АКТ II", act3: "АКТ III", act4: "АКТ IV", act5: "АКТ V" }[st.actId] || String(st.actId).toUpperCase();
    const bossTag = st.boss && st.boss.name ? ` · ${String(st.boss.name).toUpperCase()}` : "";
    modeLine = sp.total > 1 ? `${actRoman} (${sp.stage}/${sp.total})${bossTag}` : `${actRoman}${bossTag}`;
    const hm = Number(window.HARDMODE_TIER) || 0;
    if (hm > 0) modeLine += ` · HM+${hm}`;
  } else {
    const sp = typeof getActStageProgress === "function"
      ? getActStageProgress(st)
      : { stage: Math.max(1, (Number(st.stageIndex) || 0) + 1), total: 8 };
    modeLine = `АКТ I · ЭТАП ${sp.stage}/${sp.total}`;
    const hm = Number(window.HARDMODE_TIER) || 0;
    if (hm > 0) modeLine += ` · ХАРДМОД +${hm}`;
  }

  const deck = Array.isArray(st.deck) ? [...new Set(st.deck)] : [];
  const uniqueIds = new Set(((hero && hero.unique_cards) || []).map((c) => c.id));
  const cards = deck
    .sort((a, b) => (uniqueIds.has(b) ? 1 : 0) - (uniqueIds.has(a) ? 1 : 0))
    .slice(0, 3)
    .map(resultCardName)
    .filter(Boolean);

  const now = new Date();
  const date = `${String(now.getDate()).padStart(2, "0")}.${String(now.getMonth() + 1).padStart(2, "0")}.${now.getFullYear()}`;
  const score = Math.max(0, Math.round(Number(st.score) || 0));
  const damage = Math.max(0, Math.round(Number(mode === "raid" && st.raid ? st.raid.runDamage : st.totalDamage) || 0));
  const killed = Math.max(0, Math.round(Number(st.raid && st.raid.kentsKilled) || 0));
  const playerName = String(player.display_name || "ГОСТЬ").toUpperCase();
  return {
    player: playerName.slice(0, 24),
    hero: String(hero.name || "ТАНЯ").toUpperCase(),
    modeLine,
    statA: mode === "raid" ? { label: "УРОН ЗА ЗАХОД", value: damage } : { label: "ОЧКОВ ЗА ЗАБЕГ", value: score },
    statB: mode === "raid" ? { label: "КЕНТОВ УБИТО", value: killed } : { label: "НАНЕСЁННЫЙ УРОН", value: damage },
    turns: Math.max(1, Math.round(Number(st.totalTurns) || 1)),
    cards,
    synergies: Math.max(0, Math.round(Number(st.synergiesTriggered) || 0)),
    won: !!st.runWon,
    date,
  };
}

function buildResultCard() {
  const d = getResultCardData();
  const W = 1080;
  const H = 1350;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas 2d unavailable");

  const F = '"Press Start 2P", monospace';
  const FC = '"Tiny5", "Press Start 2P", monospace';
  const C = { bg: "#0a0d0b", panel: "#131814", line: "#333b34", paper: "#f2ead8", muted: "#8f958a", nicotine: "#d8b870", rust: "#e05d38", teal: "#31524e" };

  const text = (str, x, y, size, color, opts = {}) => {
    let px = size;
    const font = opts.font || F;
    ctx.font = `${px}px ${font}`;
    if (opts.maxWidth) {
      while (px > 8 && ctx.measureText(str).width > opts.maxWidth) {
        px -= 1;
        ctx.font = `${px}px ${font}`;
      }
    }
    ctx.textAlign = opts.align || "left";
    ctx.textBaseline = "middle";
    if (opts.shadow) {
      ctx.fillStyle = opts.shadow;
      ctx.fillText(str, x + (opts.shadowX ?? 4), y + (opts.shadowY ?? 4));
    }
    ctx.fillStyle = color;
    ctx.fillText(str, x, y);
  };

  // Base, glow, frame.
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createLinearGradient(0, 0, 0, 560);
  glow.addColorStop(0, d.won ? "rgba(216,184,112,0.28)" : "rgba(224,93,56,0.26)");
  glow.addColorStop(0.55, "rgba(49,82,78,0.28)");
  glow.addColorStop(1, "rgba(49,82,78,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, 520);
  ctx.strokeStyle = "#242a24";
  ctx.lineWidth = 3;
  ctx.strokeRect(24, 24, W - 48, H - 48);
  ctx.strokeStyle = C.nicotine;
  ctx.lineWidth = 2;
  ctx.strokeRect(40, 40, W - 80, H - 80);

  // Top VHS OSD.
  ctx.fillStyle = C.rust;
  ctx.fillRect(64, 64, 180, 6);
  ctx.beginPath();
  ctx.arc(78, 104, 9, 0, Math.PI * 2);
  ctx.fillStyle = C.rust;
  ctx.fill();
  text("REC", 96, 106, 20, C.rust);
  text("VHS·94 / TAPE 147", W / 2, 106, 20, C.nicotine, { align: "center" });
  text(d.date, W - 64, 106, 26, C.muted, { align: "right", font: FC });

  // Title.
  text("РЕЗУЛЬТАТ ЗАБЕГА", W / 2, 186, 22, C.muted, { align: "center" });
  text("ТАНЯ", W / 2, 300, 132, C.paper, { align: "center", shadow: "#7a1f12", shadowX: 6, shadowY: 6 });
  text("VS БЫВШИЕ", W / 2, 418, 76, C.nicotine, { align: "center", shadow: "#1f4f4a", shadowX: 4, shadowY: 4 });
  text(d.won ? "[ ПОБЕДА ]" : "[ ЗАБЕГ ОКОНЧЕН ]", W / 2, 492, 22, d.won ? C.nicotine : C.rust, { align: "center" });

  // Player / hero plate.
  ctx.fillStyle = C.panel;
  ctx.fillRect(64, 530, W - 128, 110);
  ctx.fillStyle = C.rust;
  ctx.fillRect(64, 530, 8, 110);
  text("ИГРОК", 100, 558, 22, C.muted, { font: FC });
  text(d.player, 100, 602, 34, C.paper, { maxWidth: 440 });
  ctx.fillStyle = C.line;
  ctx.fillRect(560, 548, 2, 74);
  text("ГЕРОЙ", 600, 558, 22, C.muted, { font: FC });
  text(d.hero, 600, 602, 34, C.nicotine, { maxWidth: 384 });

  // Stats.
  const stat = (x, label, value, color) => {
    ctx.fillStyle = C.panel;
    ctx.fillRect(x, 680, 464, 195);
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 2;
    ctx.strokeRect(x, 680, 464, 195);
    text(label, x + 28, 718, 22, C.muted, { font: FC });
    text(value, x + 28, 808, 72, color, { maxWidth: 408 });
  };
  stat(64, d.statA.label, d.statA.value.toLocaleString("ru-RU"), C.nicotine);
  stat(552, d.statB.label, d.statB.value.toLocaleString("ru-RU"), C.rust);

  // Mode chip.
  let modeSize = 24;
  ctx.font = `${modeSize}px ${F}`;
  while (modeSize > 12 && ctx.measureText(d.modeLine).width > 800) {
    modeSize -= 1;
    ctx.font = `${modeSize}px ${F}`;
  }
  const chipW = ctx.measureText(d.modeLine).width + 64;
  ctx.fillStyle = "#0f1310";
  ctx.fillRect((W - chipW) / 2, 895, chipW, 56);
  ctx.strokeStyle = C.teal;
  ctx.lineWidth = 2;
  ctx.strokeRect((W - chipW) / 2, 895, chipW, 56);
  text(d.modeLine, W / 2, 923, modeSize, C.nicotine, { align: "center" });

  // Deck highlights + synergy count.
  text("ЛУЧШИЕ КАРТЫ", 64, 1005, 24, C.muted, { font: FC });
  text(`СИНЕРГИИ: ${d.synergies}`, W - 64, 1005, 24, C.nicotine, { font: FC, align: "right" });
  if (d.cards.length) {
    d.cards.forEach((name, i) => {
      const y = 1055 + i * 47;
      text(">", 64, y, 22, C.rust);
      text(name, 100, y, 24, C.paper, { maxWidth: 880 });
    });
  } else {
    text("КОЛОДА НЕ СОХРАНЕНА", 100, 1055, 24, C.muted, { font: FC });
  }

  // Footer link.
  ctx.fillStyle = C.line;
  ctx.fillRect(64, 1188, W - 128, 2);
  text(RESULT_CARD_URL, W / 2, 1228, 38, C.nicotine, { align: "center", font: FC, maxWidth: 900 });
  text("ИГРАТЬ В TELEGRAM · БИЙСК · НЕМИРОВИЧА 147", W / 2, 1266, 21, C.muted, { align: "center", font: FC });

  // VHS dressing: chroma strips, scanlines, noise, vignette.
  ctx.fillStyle = "rgba(224,93,56,0.07)";
  ctx.fillRect(0, 640, W, 6);
  ctx.fillStyle = "rgba(72,209,255,0.05)";
  ctx.fillRect(0, 646, W, 3);
  ctx.fillStyle = "rgba(0,0,0,0.16)";
  for (let y = 0; y < H; y += 6) ctx.fillRect(0, y, W, 2);
  for (let i = 0; i < 1400; i++) {
    ctx.fillStyle = `rgba(255,255,255,${0.015 + Math.random() * 0.025})`;
    ctx.fillRect(Math.random() * W, Math.random() * H, 2, 1);
  }
  const vignette = ctx.createRadialGradient(W / 2, H / 2, 300, W / 2, H / 2, 820);
  vignette.addColorStop(0, "rgba(0,0,0,0)");
  vignette.addColorStop(1, "rgba(0,0,0,0.35)");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, W, H);
  text(`ХОДОВ: ${d.turns || 1}`, 64, 1302, 22, "rgba(216,184,112,0.8)", { font: FC });
  text("VHS·94 · 2026", W - 64, 1302, 22, "rgba(216,184,112,0.8)", { font: FC, align: "right" });

  return canvas;
}

function canvasToPngBlob(canvas) {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob === "function") canvas.toBlob((blob) => resolve(blob), "image/png");
    else resolve(null);
  });
}

function downloadResultCard(blob) {
  let url = "";
  try {
    url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = RESULT_CARD_FILE;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
  } catch (_) {
    if (url) URL.revokeObjectURL(url);
    return false;
  }
}

async function shareResultCard() {
  if (!state) return;
  const btn = document.getElementById("btn-share-result");
  const wasDisabled = !!(btn && btn.disabled);
  if (btn) btn.disabled = true;
  try {
    try {
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
    } catch (_) {}
    const blob = await canvasToPngBlob(buildResultCard());
    if (!blob) throw new Error("png blob unavailable");
    const file = new File([blob], RESULT_CARD_FILE, { type: "image/png" });
    let method = "download";

    const canShareFile = !!(navigator.canShare && navigator.share && (() => {
      try { return navigator.canShare({ files: [file] }); } catch (_) { return false; }
    })());
    if (canShareFile) {
      try {
        await navigator.share({ files: [file], title: "Таня vs Бывшие", text: "Мой результат забега" });
        method = "share";
      } catch (err) {
        if (err && err.name === "AbortError") return; // user closed the share sheet
        if (!downloadResultCard(blob)) throw err;
      }
    } else if (!downloadResultCard(blob)) {
      // Last resort (e.g. blocked download): reuse the existing text share.
      const fallbackBtn = document.getElementById("btn-share-score");
      if (fallbackBtn) fallbackBtn.click();
      return;
    }

    if (typeof trackEvent === "function") trackEvent("result_share", { method, mode: state.mode || "story" });
    if (method === "download" && typeof showToast === "function") showToast("КАРТИНКА СОХРАНЕНА · tanya-result.png");
  } catch (_) {
    if (typeof showToast === "function") showToast("КАРТИНКА НЕ СОБРАЛАСЬ — ДЕЛЮСЬ ТЕКСТОМ");
    const fallbackBtn = document.getElementById("btn-share-score");
    if (fallbackBtn) fallbackBtn.click();
  } finally {
    if (btn) btn.disabled = wasDisabled;
  }
}

(function wireResultShare() {
  const btn = document.getElementById("btn-share-result");
  if (!btn) return;
  btn.addEventListener("click", () => {
    if (window.GameSFX && typeof window.GameSFX.click === "function") window.GameSFX.click();
    shareResultCard();
  });
})();

window.buildResultCard = buildResultCard;
window.shareResultCard = shareResultCard;
