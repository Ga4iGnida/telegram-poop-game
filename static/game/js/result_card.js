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
    modeLine = `${st.raid?.isSolo ? "СОЛО-АРХИВ" : "РЕЙД"} · ${bossName}`;
  } else if (mode === "endless") {
    modeLine = `БЕСКОНЕЧНОСТЬ · ВОЛНА ${Math.max(1, Number(st.endlessWave) || 1)}`;
  } else if (st.secretBossId) {
    modeLine = `СЕКРЕТ · ${String((st.boss && st.boss.name) || "ТАЙНЫЙ БОСС").toUpperCase()}`;
  } else {
    const sp = typeof getActStageProgress === "function"
      ? getActStageProgress(st)
      : { stage: Math.max(1, (Number(st.stageIndex) || 0) + 1), total: 8 };
    const act = { act2: "II", act3: "III", act4: "IV", act5: "V" }[st.actId] || "I";
    const step = sp.total > 1 ? ` · ${sp.stage}/${sp.total}` : "";
    const foe = st.boss?.name ? ` · ${String(st.boss.name).toUpperCase()}` : "";
    modeLine = `АКТ ${act}${step}${foe}`;
  }
  // A resumed run keeps its own tier even if the menu has changed.
  const tier = Number(st.difficulty ?? window.HARDMODE_TIER) || 0;
  if (mode === "story" && tier > 0) modeLine += ` · ХАРДМОД +${tier}`;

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
  const playerName = String(player.display_name || "ГОСТЬ").replace(/\s+/g, " ").trim().toUpperCase();
  return {
    player: Array.from(playerName).slice(0, 24).join(""),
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

// Covers are UI preferences. Unlocks and an equipped title always come from
// the current profile. Wardrobe previews never enter the export path.
const TAPE_COVERS = {
  door: { name: "Подъезд 147", code: "01", cue: "Две катушки, голос из домофона.",
    palette: ["#0a0d0b", "#131814", "#475044", "#f2ead8", "#bfc3b3", "#e7c37e", "#ff7955", "#48746f"] },
  receipt: { name: "Чек 22:41", code: "02", cue: "Улика Лизы из «Дым’ОК».",
    palette: ["#161012", "#2a1b20", "#6b4944", "#fff1d1", "#e1bca5", "#ffc879", "#ff877c", "#bb5b46"] },
  dawn: { name: "Рассвет", code: "03", cue: "Последнее окно в доме гаснет.",
    palette: ["#151532", "#232346", "#575383", "#fff2d7", "#c4c7ee", "#ffce82", "#ff96ad", "#9dbdea"] },
};

function tapeAvailable(id) {
  if (!Object.prototype.hasOwnProperty.call(TAPE_COVERS, id)) return false;
  if (id !== "dawn") return true;
  const p = META?.profile;
  return !!(p?.story_cleared_tanya || p?.stats?.act1_cleared || p?.stats?.act2_cleared);
}

function activeTapeCover() {
  return tapeAvailable(uiPrefs.tapeCover) ? uiPrefs.tapeCover : "door";
}

function equippedTapeTitle() {
  const titles = CONFIG?.meta_config?.cosmetics?.titles || [];
  const current = META?.profile?.selected_cosmetics?.titles;
  return (titles.find(t => t.id === current) || titles.find(t => t.id === "title_default"))?.name || "Новичок Дым’Ока";
}

// Three small pieces of vector/pixel art, all in export coordinates. No
// external images, avatar permissions or cross-origin canvas dependencies.
function drawTapeHeader(ctx, text, id, c, fc, won) {
  const box = (x, y, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
  const centered = { align: "center", maxWidth: 906 };
  if (id === "receipt") {
    const paper = "#f6e5c0", ink = "#332329", red = "#a43930";
    box(94, 157, 892, 280, paper);
    for (let x = 94; x < 982; x += 24) {
      box(x, 150, 12, 8, paper);
      box(x + 6, 436, 12, 8, paper);
    }
    text("ДЫМ’ОК  /  БИЙСК", 128, 200, 29, ink, { font: fc, maxWidth: 520 });
    text("ЧЕК №147", 950, 200, 28, ink, { font: fc, align: "right" });
    for (let x = 125; x < 954; x += 20) box(x, 230, 11, 3, ink);
    text("ТАНЯ", 124, 300, 80, ink);
    text("VS БЫВШИЕ", 125, 384, 41, red);
    // A stamp and a short run of register marks echo the intercom clue.
    ctx.save();
    ctx.translate(755, 300);
    ctx.rotate(-0.075);
    ctx.strokeStyle = red;
    ctx.lineWidth = 6;
    ctx.strokeRect(-167, -46, 334, 92);
    text("22:41", 0, 3, 48, red, { align: "center" });
    ctx.restore();
    for (let i = 0; i < 48; i++) box(574 + i * 8, 370, 2 + (i * 7 % 5), 36 - i % 3 * 3, ink);
  } else if (id === "dawn") {
    const sky = ctx.createLinearGradient(0, 148, 0, 448);
    sky.addColorStop(0, "#303266");
    sky.addColorStop(0.56, "#b16484");
    sky.addColorStop(1, "#ffb480");
    box(64, 148, 952, 300, sky);
    for (let y = -76; y <= 76; y += 8) {
      const width = Math.floor(Math.sqrt(76 ** 2 - y ** 2) / 8) * 8;
      box(836 - width, 308 + y, 2 * width, y > 0 ? 5 : 8, "#ffe1a5");
    }
    [5, 3, 4, 6, 3, 2, 4, 3, 4, 6, 9, 5, 4, 7].forEach((floors, i) => {
      const x = 64 + i * 68;
      const roof = 448 - floors * 16;
      box(x, roof, 68, 448 - roof, i % 2 ? "#202048" : "#151532");
      box(x + 12, roof - 6, 20, 6, "#151532");
      for (let j = 0; j < floors; j++) for (let k = 0; k < 3; k++) {
        const lit = (i * 13 + j * 5 + k) % 17 === 0;
        box(x + 9 + 19 * k, roof + 6 + j * 16, 10, 7, lit ? "#ffda96" : "#41446a");
      }
    });
    text("ТАНЯ", 100, 235, 102, c.paper, { shadow: c.bg });
    text("VS БЫВШИЕ", 102, 324, 51, c.paper, { shadow: c.bg });
    text("147", 784, 390, 32, c.nicotine, { font: fc, align: "center" });
  } else {
    text("БИЙСК · НЕМИРОВИЧА 147", 540, 178, 28, c.muted, { ...centered, font: fc });
    for (const x of [157, 923]) {
      for (const [radius, color] of [[74, c.line], [69, c.bg], [53, c.paper], [40, c.line], [24, c.bg]]) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(x, 294, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      for (let i = 0; i < 6; i++) {
        ctx.save();
        ctx.translate(x, 294);
        ctx.rotate(Math.PI * i / 3);
        box(-6, 16, 12, 18, c.paper);
        ctx.restore();
      }
    }
    text("ТАНЯ", 540, 300, 126, c.paper, { ...centered, shadow: "#7a1f12", shadowX: 6, shadowY: 6 });
    text("VS БЫВШИЕ", 540, 418, 76, c.nicotine, { ...centered, shadow: "#1f4f4a" });
  }
  text(won ? "[ ПОБЕДА ]" : "[ ЗАБЕГ ОКОНЧЕН ]", 540, 491, 25, won ? c.nicotine : c.rust, centered);
}

function buildResultCard() {
  return drawResultTape(getResultCardData(), activeTapeCover(), equippedTapeTitle());
}

function drawResultTape(d, cover, signature, scale = 1) {
  const W = 1080;
  const H = 1350;
  const canvas = document.createElement("canvas");
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas 2d unavailable");
  ctx.scale(scale, scale);

  const F = '"Press Start 2P", monospace';
  const FC = '"Tiny5", "Press Start 2P", monospace';
  const [bg, panel, line, paper, muted, nicotine, rust, teal] = TAPE_COVERS[cover].palette;
  const C = { bg, panel, line, paper, muted, nicotine, rust, teal };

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
  text(`VHS·94 / ${TAPE_COVERS[cover].name.toUpperCase()}`, W / 2, 106, 20, C.nicotine, { align: "center", maxWidth: 540 });
  text(d.date, W - 64, 106, 26, C.muted, { align: "right", font: FC });

  drawTapeHeader(ctx, text, cover, C, FC, d.won);
  ctx.fillStyle = C.panel;
  ctx.fillRect(64, 530, W - 128, 128);
  ctx.fillStyle = C.rust;
  ctx.fillRect(64, 530, 8, 128);
  text("ИГРОК", 100, 551, 22, C.muted, { font: FC });
  text(uiPrefs.tapeHideName ? "ИНКОГНИТО" : d.player, 100, 593, 34, C.paper, { maxWidth: 508 });
  // Echo the title finish in print. Unknown or starter titles keep the
  // sleeve's normal ink. The catalog is also used for samples on try-on.
  const titleItem = CONFIG?.meta_config?.cosmetics?.titles?.find(t => t.name === signature);
  const stamp = titleItem?.event_top ? "#a8f1d2" : titleItem?.achievement_only ? "#8bdcff"
    : titleItem?.premium ? "#ffd885" : C.nicotine;
  ctx.fillStyle = stamp;
  for (const [dx, dy, w, h] of [[0, -4, 19, 8], [5, -9, 9, 18]]) ctx.fillRect(100 + dx, 633 + dy, w, h);
  text(signature, 131, 633, 28, stamp, { font: FC, maxWidth: 475 });
  ctx.fillStyle = C.line;
  ctx.fillRect(634, 545, 2, 96);
  text("ГЕРОЙ", 668, 551, 22, C.muted, { font: FC });
  text(d.hero, 668, 593, 34, C.paper, { maxWidth: 320 });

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
  const chipW = Math.min(864, ctx.measureText(d.modeLine).width + 64);
  ctx.fillStyle = "#0f1310";
  ctx.fillRect((W - chipW) / 2, 895, chipW, 56);
  ctx.strokeStyle = C.teal;
  ctx.lineWidth = 2;
  ctx.strokeRect((W - chipW) / 2, 895, chipW, 56);
  text(d.modeLine, W / 2, 923, modeSize, C.nicotine, { align: "center", maxWidth: 800 });

  // Deck highlights + synergy count.
  text("ИЗ КОЛОДЫ", 64, 1005, 24, C.muted, { font: FC });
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
  ctx.fillRect(0, 660, W, 6);
  ctx.fillStyle = "rgba(72,209,255,0.05)";
  ctx.fillRect(0, 666, W, 3);
  ctx.fillStyle = "rgba(0,0,0,0.16)";
  for (let y = 0; y < H; y += 6) ctx.fillRect(0, y, W, 2);
  // Keep the grain identical in a preview and the exported PNG.
  ctx.fillStyle = "rgba(255,255,255,0.03)";
  for (let i = 0; i < 840; i++) ctx.fillRect((i * 137) % W, (i * 67 + i * i) % H, 2, 1);
  const vignette = ctx.createRadialGradient(W / 2, H / 2, 300, W / 2, H / 2, 820);
  vignette.addColorStop(0, "rgba(0,0,0,0)");
  vignette.addColorStop(1, "rgba(0,0,0,0.35)");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, W, H);
  text(`ХОДОВ: ${d.turns || 1}`, 64, 1302, 22, "rgba(216,184,112,0.8)", { font: FC });
  text(`ЛЕНТА ${TAPE_COVERS[cover].code} · VHS·94`, W - 64, 1302, 22, C.muted, { font: FC, align: "right" });

  return canvas;
}

function labelEndTape() {
  const name = TAPE_COVERS[activeTapeCover()].name;
  $("end-tape-name").textContent = name;
  const share = $("btn-share-result")?.querySelector("span:last-child");
  if (share) share.textContent = `ОТКРЫТЬ PNG · ${name.toUpperCase()}`;
}

function syncEndTape(screenName) {
  closeTapeExport();
  $("end-text-fallback").classList.add("hidden");
  $("end-text-copy").value = "";
  const details = $("end-tape");
  if (!details) return;
  // Release the preview bitmap between runs. Only draw on demand on phones.
  const mount = $("end-tape-studio");
  details.ontoggle = null;
  details.open = false;
  mount.replaceChildren();
  if (screenName !== "end") return;
  labelEndTape();
  details.ontoggle = () => {
    if (!details.open) { mount.replaceChildren(); return; }
    mountTapeStudio(mount, { signature: equippedTapeTitle() });
  };
}

// A local preference, shared by the fitting room, result and final PNG.
// Listen on the mounted control so re-opening a panel leaves no global listeners.
function bindTapePrivacy(host, repaint) {
  const input = host.querySelector(".tape-privacy input");
  input.checked = uiPrefs.tapeHideName;
  input.addEventListener("tapeprivacy", repaint);
  input.onchange = () => {
    uiPrefs.tapeHideName = input.checked;
    const saved = saveUiPrefs();
    for (const peer of document.querySelectorAll(".tape-privacy input")) {
      peer.checked = input.checked;
      peer.dispatchEvent(new Event("tapeprivacy"));
    }
    if (!saved) showToast("Выбор действует до закрытия игры");
  };
}

function mountTapeStudio(host, { sample = false, signature, trial, source, hero, draft, onDraft }) {
  if (!host) return;
  let id = TAPE_COVERS[draft] ? draft : activeTapeCover();
  const d = getResultCardData();
  if (sample) {
    // No simulated result can be shared. The actual export builds fresh data.
    Object.assign(d, {
      won: true, modeLine: "ОБРАЗЕЦ  /  НЕМИРОВИЧА 147", turns: 7, synergies: 2,
      hero: (hero || "Таня").toUpperCase(), cards: [],
      statA: { label: "ОЧКОВ ЗА ЗАБЕГ", value: 1470 },
      statB: { label: "НАНЕСЁННЫЙ УРОН", value: 241 }
    });
    d.cards = Object.values(CONFIG.cards || {}).filter(c => c.starter && c.name).slice(0, 3).map(c => c.name);
  }
  host.innerHTML = `<section class="tape-studio" aria-label="Оформление результата">
    <div class="tape-caption"><b>${sample ? "МОЯ КАССЕТА" : "ТВОЙ РЕЗУЛЬТАТ"}</b><span>${sample ? "ОБРАЗЕЦ" : "PNG · 1080 × 1350"}</span></div>
    <div class="tape-main">
      <button class="tape-proof" type="button" aria-expanded="false" aria-label="Увеличить обложку"></button>
      <div class="tape-deck" role="group" aria-label="Выбери обложку">
        ${Object.entries(TAPE_COVERS).map(([key, c]) => `<button type="button" data-tape="${key}" aria-pressed="false">
          <span>${c.code}</span> ${c.name}${!tapeAvailable(key) ? '<small>За акт I</small>' : ""}
        </button>`).join("")}
      </div>
    </div>
    <div class="tape-signature">${trial ? "Примерка" : "Подпись"} · <strong>${escHtml(signature)}</strong>
      ${source ? `<small>${escHtml(source)}. Примерка не изменит твой титул.</small>` : ""}
    </div>
    <label class="tape-privacy"><input type="checkbox"> Скрыть имя на PNG</label>
    <div class="tape-save"><span role="status"></span><button class="btn-small" type="button">Выбрать</button></div>
  </section>`;
  const studio = host.firstElementChild;
  const proof = studio.querySelector(".tape-proof");
  const buttons = studio.querySelectorAll("[data-tape]");
  const apply = studio.querySelector(".tape-save button");
  const status = studio.querySelector('[role="status"]');
  const paint = () => {
    if (!studio.isConnected) return;
    try {
      const canvas = drawResultTape(d, id, signature, 0.5);
      canvas.setAttribute("aria-hidden", "true");
      proof.replaceChildren(canvas);
    } catch (_) {
      proof.textContent = "Просмотр недоступен";
    }
  };
  bindTapePrivacy(studio, paint);
  function select(message) {
    const current = activeTapeCover();
    const allowed = tapeAvailable(id);
    const selected = current === id;
    studio.dataset.cover = id;
    for (const b of buttons) {
      const key = b.dataset.tape;
      b.setAttribute("aria-pressed", String(key === id));
      b.classList.toggle("tape-equipped", key === current);
      b.setAttribute("aria-label", TAPE_COVERS[key].name + (key === current ? ", выбрано для PNG"
        : tapeAvailable(key) ? ", бесплатная примерка" : ", откроется после первого акта за Таню"));
    }
    status.textContent = message || (!allowed ? `Откроется после акта I за Таню. Сейчас выбрано «${TAPE_COVERS[current].name}».`
      : selected ? `${TAPE_COVERS[id].cue} Выбор на этом устройстве.`
      : `${TAPE_COVERS[id].cue} Бесплатно. Сейчас выбрано «${TAPE_COVERS[current].name}».`);
    apply.disabled = selected || !allowed;
    apply.textContent = !allowed ? "За акт I" : selected ? "На PNG" : "Выбрать";
    studio.querySelector(".tape-caption b").textContent = !selected ? "ПРИМЕРКА" : sample ? "МОЯ КАССЕТА" : "ТВОЙ РЕЗУЛЬТАТ";
    if (!sample) labelEndTape();
    paint();
  }
  for (const b of buttons) b.onclick = () => {
    if (id === b.dataset.tape) return;
    id = b.dataset.tape;
    onDraft?.(id);
    sfx("cardSelect");
    select();
  };
  apply.onclick = () => {
    if (id === activeTapeCover() || !tapeAvailable(id)) return;
    uiPrefs.tapeCover = id;
    const saved = saveUiPrefs();
    sfx("click");
    select(saved ? `На PNG — «${TAPE_COVERS[id].name}». Выбор на этом устройстве.` : "Хранилище недоступно. Выбор только до закрытия игры.");
  };
  proof.onclick = () => {
    const enlarged = studio.classList.toggle("is-enlarged");
    proof.setAttribute("aria-expanded", String(enlarged));
    proof.setAttribute("aria-label", enlarged ? "Уменьшить обложку" : "Увеличить обложку");
  };
  select();
  if (document.fonts?.status === "loading") document.fonts.ready.then(paint);
}

function canvasToPngBlob(canvas) {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob === "function") canvas.toBlob((blob) => resolve(blob), "image/png");
    else resolve(null);
  });
}

// Keep the image on the device. A native share sheet must be opened
// synchronously from a second tap, after the PNG is ready.
let tapePrint = null;

function clearTapePrint() {
  if (!tapePrint) return;
  const old = tapePrint;
  tapePrint = null; // discard any outstanding canvas work, including a previous name setting
  $("tape-print-image").replaceChildren();
  $("tape-download").removeAttribute("href");
  for (const id of ["btn-send-tape", "tape-download", "btn-retry-tape"]) $(id).classList.add("hidden");
  if (old.url) {
    const url = old.url;
    if (old.downloading) setTimeout(() => URL.revokeObjectURL(url), 5000);
    else URL.revokeObjectURL(url);
  }
}

function closeTapeExport() {
  $("modal-tape-export").classList.add("hidden");
  clearTapePrint();
}

function shareableTape(blob) {
  if (!blob || !navigator.share || !navigator.canShare || typeof File !== "function") return null;
  try {
    const file = new File([blob], RESULT_CARD_FILE, { type: "image/png" });
    return navigator.canShare({ files: [file] }) ? file : null;
  } catch (_) { return null; }
}

async function prepareTapePrint() {
  const modal = $("modal-tape-export");
  if (modal.classList.contains("hidden") || !state) return;
  clearTapePrint();
  const print = tapePrint = { mode: state.mode || "story" };
  const cover = activeTapeCover();
  const sleeve = TAPE_COVERS[cover];
  const status = $("tape-print-status");
  const download = $("tape-download");
  const send = $("btn-send-tape");
  modal.dataset.cover = cover;
  $("tape-print-name").textContent = `${sleeve.code} / ${sleeve.name}`;
  status.textContent = "Готовим обложку…";
  try {
    const data = getResultCardData();
    const title = equippedTapeTitle();
    await document.fonts?.ready;
    if (print !== tapePrint) return;
    const canvas = drawResultTape(data, cover, title);
    const blob = await canvasToPngBlob(canvas);
    if (print !== tapePrint) return;
    const img = new Image();
    img.alt = `${sleeve.name} · ${data.hero} · ${data.modeLine} · ${data.statA.label} ${data.statA.value}`;
    img.onerror = () => {
      if (print !== tapePrint) return;
      status.textContent = "Просмотр недоступен. Можно скачать PNG или вернуться к результату.";
    };
    if (blob && typeof URL.createObjectURL === "function") {
      print.url = URL.createObjectURL(blob);
      img.src = print.url;
    } else {
      // Older WebViews may support images but not Blob URLs or the File constructor.
      img.src = canvas.toDataURL("image/png");
    }
    canvas.width = canvas.height = 0;
    $("tape-print-image").replaceChildren(img);
    download.href = img.src;
    download.download = RESULT_CARD_FILE;
    download.classList.remove("hidden");
    print.file = shareableTape(blob);
    send.disabled = false;
    send.classList.toggle("hidden", !print.file);
    status.textContent = "Если скачивание не начнётся, нажми и удерживай картинку.";
  } catch (_) {
    if (print !== tapePrint) return;
    $("btn-retry-tape").classList.remove("hidden");
    status.textContent = "Не удалось собрать PNG. Попробуй ещё раз или выбери «Результат текстом» на экране итогов.";
  }
}

function shareResultCard() {
  if (!state || !screens.end.classList.contains("active")) return;
  const modal = $("modal-tape-export");
  modal.querySelector(".tape-privacy input").checked = uiPrefs.tapeHideName;
  modal.classList.remove("hidden");
  modal.querySelector(".modal-box").scrollTop = 0;
  return prepareTapePrint();
}

(function wireResultShare() {
  const modal = $("modal-tape-export");
  const send = $("btn-send-tape");
  const status = $("tape-print-status");
  bindTapePrivacy(modal, prepareTapePrint);
  $("btn-share-result").onclick = () => { sfx("click"); shareResultCard(); };
  $("btn-close-tape-export").onclick = closeTapeExport;
  $("btn-retry-tape").onclick = prepareTapePrint;
  modal.onclick = e => { if (e.target === modal) closeTapeExport(); };
  $("tape-download").onclick = () => {
    if (!tapePrint) return false;
    tapePrint.downloading = true;
    status.textContent = "Запрос на скачивание отправлен. Если файл не появился, удерживай картинку.";
    trackEvent("result_share", { method: "download", mode: tapePrint.mode });
  };
  send.onclick = async () => {
    const print = tapePrint;
    if (!print?.file || send.disabled) return;
    send.disabled = true;
    try {
      await navigator.share({ files: [print.file] });
      trackEvent("result_share", { method: "share", mode: print.mode });
    } catch (e) {
      if (print === tapePrint && e?.name !== "AbortError") {
        status.textContent = "Не удалось открыть отправку. Скачай PNG или удерживай картинку.";
      }
    } finally {
      if (print === tapePrint) send.disabled = false;
    }
  };
})();

window.buildResultCard = buildResultCard;
window.shareResultCard = shareResultCard;
