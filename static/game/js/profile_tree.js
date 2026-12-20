// Module: profile_tree.js — Profile, Pan/Zoom Skill Tree, 16-node Hero Ascendancy Tree, Wardrobe

let profileTab = "stats";
let selectedTreeNodeId = "origin";
let treePan = { x: 0, y: 0, zoom: 0.72, dragging: false, sx: 0, sy: 0 };
let ascPreviewId = "";
let ascSwitchOpen = false;
let ascLadderOpen = false;
let selectedAscNodeId = "";
let ascPan = { x: 0, y: 0, zoom: 0.92, dragging: false, sx: 0, sy: 0 };

function getCustomAvatarKey(uid) {
  return `tanya_custom_avatar_${uid || 0}`;
}

function getProfileAvatarSrc(uid, fallbackHeroAvatar) {
  try {
    const custom = window.localStorage && window.localStorage.getItem(getCustomAvatarKey(uid));
    if (custom) return custom;
  } catch (_) {}
  const tgPhoto = window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initDataUnsafe &&
    window.Telegram.WebApp.initDataUnsafe.user && window.Telegram.WebApp.initDataUnsafe.user.photo_url;
  if (tgPhoto) return tgPhoto;
  if (uid && TOKEN && typeof getCachedAvatarBlob === "function") {
    const cached = getCachedAvatarBlob(uid);
    if (typeof cached === "string") return cached;
  }
  return fallbackHeroAvatar || "/game/assets/chars/tanya.webp";
}

function promptUploadAvatar(uid) {
  const inp = document.createElement("input");
  inp.type = "file";
  inp.accept = "image/*";
  inp.onchange = () => {
    const file = inp.files && inp.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const cv = document.createElement("canvas");
        cv.width = 128;
        cv.height = 128;
        const ctx = cv.getContext("2d");
        const s = Math.min(img.width, img.height);
        ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 128, 128);
        try {
          window.localStorage.setItem(getCustomAvatarKey(uid), cv.toDataURL("image/jpeg", 0.85));
        } catch (_) {}
        sfx("cardSelect");
        renderProfileScreen();
      };
      img.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  };
  inp.click();
}

async function metaApiPost(url, body = {}) {
  if (!TOKEN || (typeof GUEST_MODE !== "undefined" && GUEST_MODE)) {
    return { ok: false, error: "Гостевой режим (локально): войди через Telegram, чтобы прогресс сохранялся." };
  }
  try {
    const fetcher = typeof apiFetch === "function" ? apiFetch : fetchWithTimeout;
    const resp = await fetcher(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: TOKEN, ...body }),
    }, 8000);
    return await resp.json();
  } catch (e) {
    return { ok: false, error: "Ошибка соединения с сервером" };
  }
}

function renderProfileScreen() {
  // Bind tabs before the auth guard so guest taps still switch the visible tab
  // and show the login hint instead of doing nothing.
  document.querySelectorAll("#profile-tabs .db-filter-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.ptab === profileTab);
    b.onclick = () => {
      sfx("click");
      profileTab = b.dataset.ptab || "stats";
      if (profileTab !== "wardrobe") wardrobeTapeTrial = null;
      renderProfileScreen();
    };
  });
  if (!META || !META.profile) {
    const body = $("profile-tab-body");
    if (body) body.innerHTML = `<div class="muted">Авторизуйся через Telegram, чтобы сохранять профиль и дерево навыков.</div>`;
    return;
  }
  const p = META.profile;
  const t = META.talents || {};
  const mc = (CONFIG && CONFIG.meta_config) || {};
  const cos = mc.cosmetics || {};
  const selFrame = (cos.frames || []).find((f) => f.id === (p.selected_cosmetics && p.selected_cosmetics.frames)) || { css_class: "frame-default" };
  const selTitle = (cos.titles || []).find((x) => x.id === (p.selected_cosmetics && p.selected_cosmetics.titles)) || { name: "Новичок Дым'Ока" };
  const xpPct = p.xp_next > 0 ? Math.min(100, Math.round((p.xp / p.xp_next) * 100)) : 100;
  const heroCfg = (mc.hero_roster || []).find((h) => h.id === p.active_hero) || { avatar: "/game/assets/chars/tanya.webp" };
  const avaSrc = getProfileAvatarSrc(p.user_id, heroCfg.avatar);

  const hdr = $("profile-hero-header");
  if (hdr) {
    hdr.innerHTML = `
      <div class="profile-avatar-col">
        <div class="profile-avatar-frame ${escHtml(selFrame.css_class || "frame-default")}">
          <img id="profile-tg-avatar" src="${escHtml(avaSrc)}" data-avatar-uid="${p.user_id}" data-avatar-fallback="${escHtml(heroCfg.avatar)}" alt="" />
        </div>
        <button id="btn-upload-avatar" class="btn-small profile-ava-btn hidden" title="Фото скрыто приватностью TG — загрузить своё">Своё фото</button>
      </div>
      <div class="profile-head-meta">
        <div class="profile-name-row">
          <strong>${escHtml(PLAYER.display_name || "Игрок")}</strong>
          <span class="meta-chip meta-chip-lv">Ур. ${p.level}</span>
        </div>
        <div class="profile-title-txt"><span class="profile-title-badge ${escHtml(selTitle.css_class || "")}">${escHtml(selTitle.name)}</span> · ID: <code>${p.user_id}</code>
          <button id="btn-copy-uid" class="btn-small">Копир.</button>
        </div>
        <div class="menu-xp-wrap profile-xp-bar"><div class="menu-xp-fill" style="width:${xpPct}%"></div><span>${p.xp_next > 0 ? `${p.xp} / ${p.xp_next} XP` : "MAX LEVEL"}</span></div>
        <div class="profile-res-row">
          <span class="meta-chip meta-chip-tug">${p.tugriki} Тугриков</span>
          <span class="meta-chip meta-chip-sp">SP: ${t.skill_points_avail || 0}/${t.skill_points_total || 0}</span>
          <span class="meta-chip meta-chip-ap">AP: ${t.ascendancy_points_avail || 0}/${t.ascendancy_points_total || 0}</span>
        </div>
      </div>
    `;
    if (typeof hydrateAvatarBlobs === "function") hydrateAvatarBlobs(hdr);
    const avaImg = $("profile-tg-avatar");
    const upBtn = $("btn-upload-avatar");
    if (avaImg) {
      avaImg.onerror = () => {
        avaImg.onerror = null;
        avaImg.src = heroCfg.avatar || "/game/assets/chars/tanya.webp";
        if (upBtn) upBtn.classList.remove("hidden");
      };
    }
    if (upBtn) {
      const hasCustom = (() => { try { return !!window.localStorage.getItem(getCustomAvatarKey(p.user_id)); } catch (_) { return false; } })();
      if (hasCustom) {
        upBtn.textContent = "Сменить фото";
        upBtn.classList.remove("hidden");
      }
      upBtn.onclick = () => promptUploadAvatar(p.user_id);
    }
    const cpBtn = $("btn-copy-uid");
    if (cpBtn) {
      cpBtn.onclick = () => {
        sfx("click");
        if (navigator.clipboard) navigator.clipboard.writeText(String(p.user_id)).catch(() => {});
        cpBtn.textContent = "Скопир.!";
      };
    }
  }

  const body = $("profile-tab-body");
  if (!body) return;
  if (profileTab === "stats") renderProfileStats(body, p, t);
  else if (profileTab === "tree") renderProfileTree(body, p, t, mc);
  else if (profileTab === "asc") renderProfileAscendancies(body, p, t, mc);
  else if (profileTab === "wardrobe") renderProfileWardrobe(body, p, mc);
}

const STAT_META = {
  max_hp: { label: "Макс. HP", pct: false },
  max_hp_pct: { label: "Макс. HP", pct: true },
  turn_block: { label: "Броня/ход", pct: false },
  block_pct: { label: "Броня карт", pct: true },
  block_mult: { label: "Сила защиты", pct: true },
  atk_pct: { label: "Урон атак", pct: true },
  crit: { label: "Шанс крита", pct: true },
  crit_dmg: { label: "Крит. урон", pct: true },
  rage_mult: { label: "Набор Ярости", pct: true },
  armor_pen: { label: "Пробив щита", pct: true },
  combo_atk_pct: { label: "Урон комбо", pct: true },
  ult_mult: { label: "Сила Ульты", pct: true },
  debuff_resist: { label: "Сопр. дебаффам", pct: true },
  first_hit_reduce: { label: "Первый удар слабее", pct: true },
  cleanse_block: { label: "Броня за снятие", pct: false },
  max_debuff_turns: { label: "Макс. ходов дебаффа", pct: false, raw: true },
  thorns: { label: "Шипы", pct: false },
  heal_pct: { label: "Лечение", pct: true },
  poison_pct: { label: "Урон Яда/Ожога", pct: true },
  bonus_poison: { label: "Доп. стаки Яда", pct: false },
  poison_start_tick: { label: "Тик Яда в начале хода", pct: true },
  poison_instant_tick: { label: "Яд бьёт сразу", pct: true },
  summon_atk_pct: { label: "АТК суммонов", pct: true },
  summon_hp_pct: { label: "HP суммонов", pct: true },
  summon_armor: { label: "Броня суммонов", pct: false },
  summon_poison: { label: "Яд суммонов", pct: false },
  summon_double_first: { label: "Двойной удар призыва", flag: true },
  turn1_energy: { label: "ОД на 1-м ходе", pct: false },
  turn1_energy_chance: { label: "Шанс +1 ОД (1 ход)", pct: true },
  turn1_draw: { label: "Добор на 1-м ходе", pct: false },
  start_cd_reduce: { label: "-КД на старте", pct: false },
  ally_cd_reduce: { label: "-КД напарников", pct: false },
  card_max_cd_reduce: { label: "-КД карт", pct: false },
  leg_cd_reduce: { label: "-КД Легендарок", pct: false },
  item_power_pct: { label: "Сила реликвий", pct: true },
  item_reroll: { label: "Реролл реликвий", pct: false },
  item_choices: { label: "Выбор реликвий", pct: false, raw: true },
  item_weight_crit: { label: "Шанс дропа Крит", pct: true },
  item_weight_def: { label: "Шанс дропа Защита", pct: true },
  item_weight_summon: { label: "Шанс дропа Суммоны", pct: true },
  item_weight_toxic: { label: "Шанс дропа Яд", pct: true },
  synergy_dmg_pct: { label: "Сила синергий", pct: true },
  synergy_refund_energy: { label: "+ОД за синергию", pct: false },
  tugriki_pct: { label: "Тугрики", pct: true },
  xp_pct: { label: "Опыт (XP)", pct: true },
  enemy_hp_mult: { label: "HP врагов", pct: true },
  debuff_duration: { label: "+Ход дебаффов", pct: false },
  every3_energy: { label: "+ОД каждые 3 хода", pct: false },
  cost2_discount: { label: "Скидка карт 2+ ОД", pct: false },
  stunned_bonus_dmg: { label: "Урон по оглушённым", pct: true },
  stun_bonus: { label: "Шанс Стана", pct: true },
  vuln_bonus_dmg: { label: "Урон по Уязвимым", pct: true },
  rage_to_block: { label: "Ярость » Броня", pct: true },
  ult_debuff_chance: { label: "Шанс эффектов Ульты", pct: true, raw: true },
  ult_bonus_hit_on_crit: { label: "5-й удар Ульты при Крите", flag: true },
  ult_pierce_all: { label: "Ульта пробивает щит", flag: true },
  ult_refund_energy: { label: "Возврат ОД с Ульты", pct: false },
  lifesteal: { label: "Вампиризм", pct: false },
  overheal_to_block: { label: "Излишек лечения » Броня", pct: true },
  debuff_dmg_pct: { label: "Урон по дебаффу", pct: true },
  cleanse_on_ult: { label: "Снятие дебаффов Ультой", flag: true },
  strip_bonus_dmg: { label: "Урон без щита", pct: true },
  strip_energy: { label: "+ОД за срыв щита", pct: false },
  shield_bash_pct: { label: "Урон от Брони", pct: true },
  pohui_burn: { label: "Ожог от Похуизма", pct: false },
  pohui_guarantee: { label: "100% Похуизм", flag: true },
  low_hp_atk_pct: { label: "Урон при HP ≤60%", pct: true },
  crit_heal: { label: "Лечение с крита", pct: false },
  evade_chance: { label: "Уклонение", pct: true },
  bonus_fine: { label: "Доп. Штрафы", pct: false },
  fine_atk_reduce: { label: "Штраф режет АТК врага", flag: true },
};

function formatStatBadge(k, v) {
  const m = STAT_META[k] || { label: k, pct: false };
  const num = Number(v);
  let valStr = String(v);
  if (m.flag) {
    valStr = "ВКЛ";
  } else if (m.pct) {
    const p = Math.round(num * 100);
    valStr = m.raw ? `${p}%` : `${p >= 0 ? "+" : ""}${p}%`;
  } else if (!Number.isNaN(num)) {
    valStr = m.raw ? `${num}` : `${num >= 0 ? "+" : ""}${num}`;
  }
  const neg = !m.flag && ((k === "enemy_hp_mult" && num > 0) || (k !== "enemy_hp_mult" && num < 0));
  return `<span class="buff-badge ${neg ? "is-neg" : "is-pos"}"><span class="buff-lbl">${escHtml(m.label)}</span><b>${escHtml(valStr)}</b></span>`;
}

function renderProfileStats(body, p, t) {
  const st = p.stats || {};
  const cardsOwned = Object.keys(META.cards || {}).length;
  const totalCards = Object.keys((CONFIG && CONFIG.cards) || {}).length;
  const achDone = (META.achievements || []).filter((a) => a.claimed || a.ready).length;
  const achTotal = (META.achievements || []).length;
  const entries = Object.entries(t.computed_stats || {});
  body.innerHTML = `
    <div class="stats-grid">
      <div class="stat-box"><span>Всего урона</span><strong>${(st.total_damage || 0).toLocaleString("ru-RU")}</strong></div>
      <div class="stat-box"><span>Побед в Сюжете</span><strong>${st.story_wins || 0}</strong></div>
      <div class="stat-box"><span>Макс. волна</span><strong>${st.max_endless_wave || 0}</strong></div>
      <div class="stat-box"><span>Открыто карт</span><strong>${cardsOwned} / ${totalCards}</strong></div>
      <div class="stat-box"><span>Открыто героев</span><strong>${(p.unlocked_heroes || []).length} / 6</strong></div>
      <div class="stat-box"><span>Достижения</span><strong>${achDone} / ${achTotal}</strong></div>
    </div>
    <div class="profile-summary-box">
      <strong>Активные бонусы дерева и Восхождения:</strong>
      ${entries.length
        ? `<div class="buff-badges-grid">${entries.map(([k, v]) => formatStatBadge(k, v)).join("")}</div>`
        : `<div class="muted">Пока пусто: открой первый узел</div>`}
    </div>
  `;
}

function renderProfileTree(body, p, t, mc) {
  const nodes = mc.skill_tree || {};
  const unlocked = new Set(t.unlocked_nodes || ["origin"]);
  const avail = new Set();
  Object.values(nodes).forEach((n) => {
    if (!unlocked.has(n.id) && (n.edges || []).some((e) => unlocked.has(e))) avail.add(n.id);
  });

  const resetTxt = t.reset_cost === 0 ? "СБРОСИТЬ (БЕСПЛАТНО)" : `СБРОСИТЬ (${t.reset_cost} Тугр.)`;
  body.innerHTML = `
    <div class="tree-toolbar">
      <span>Доступно SP: <b>${t.skill_points_avail || 0}</b></span>
      <div class="tree-zoom-btns">
        <button id="btn-tree-zout" class="btn-small">-</button>
        <button id="btn-tree-center" class="btn-small">Центр</button>
        <button id="btn-tree-zin" class="btn-small">+</button>
        <button id="btn-tree-reset" class="btn-small btn-danger-sm">${resetTxt}</button>
      </div>
    </div>
    <div class="tree-search-row">
      <input id="tree-search-input" class="db-preset-input" type="text" placeholder="Поиск узлов: яд / крит / броня / суммон…" />
    </div>
    <div id="tree-viewport" class="tree-viewport">
      <div id="tree-canvas" class="tree-canvas">
        <svg id="tree-edges-svg" class="tree-edges-svg" viewBox="-650 -560 1300 1120"></svg>
        <div id="tree-nodes-layer" class="tree-nodes-layer"></div>
      </div>
    </div>
    <div id="tree-inspector" class="tree-inspector"></div>
  `;

  const svg = $("tree-edges-svg");
  const layer = $("tree-nodes-layer");
  const drawn = new Set();
  Object.values(nodes).forEach((n) => {
    (n.edges || []).forEach((otherId) => {
      const key = n.id < otherId ? `${n.id}|${otherId}` : `${otherId}|${n.id}`;
      if (drawn.has(key) || !nodes[otherId]) return;
      drawn.add(key);
      const o = nodes[otherId];
      const both = unlocked.has(n.id) && unlocked.has(o.id);
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", String(n.x));
      line.setAttribute("y1", String(n.y));
      line.setAttribute("x2", String(o.x));
      line.setAttribute("y2", String(o.y));
      line.setAttribute("class", both ? "tree-edge is-active" : "tree-edge");
      svg.appendChild(line);
    });

    const el = document.createElement("button");
    const isUnl = unlocked.has(n.id);
    const isAv = avail.has(n.id);
    el.className = `tree-node branch-${n.branch} tier-${n.tier} ${isUnl ? "is-unlocked" : isAv ? "is-available" : "is-locked"} ${selectedTreeNodeId === n.id ? "is-selected" : ""}`;
    el.style.left = `${n.x + 650}px`;
    el.style.top = `${n.y + 560}px`;
    el.title = n.name;
    el.dataset.search = `${n.name || ""} ${n.desc || ""} ${Object.keys(n.stats || {}).join(" ")}`.toLowerCase();
    el.innerHTML = n.icon ? `<img class="px-ico-sm" src="${escHtml(n.icon)}" alt="" />` : (n.tier === "keystone" ? "K" : n.tier === "notable" ? "N" : n.tier === "origin" ? "S" : "+");
    el.onclick = (e) => {
      e.stopPropagation();
      sfx("click");
      selectedTreeNodeId = n.id;
      renderTreeInspector(nodes[n.id], isUnl, isAv, t.skill_points_avail || 0);
      layer.querySelectorAll(".tree-node").forEach((x) => x.classList.remove("is-selected"));
      el.classList.add("is-selected");
    };
    layer.appendChild(el);
  });

  const vp = $("tree-viewport");
  const canvas = $("tree-canvas");
  const applyTransform = () => {
    canvas.style.transform = `translate(${treePan.x}px, ${treePan.y}px) scale(${treePan.zoom})`;
  };
  applyTransform();

  vp.onpointerdown = (e) => {
    if (e.target && e.target.classList && e.target.classList.contains("tree-node")) return;
    treePan.dragging = true;
    treePan.sx = e.clientX - treePan.x;
    treePan.sy = e.clientY - treePan.y;
  };
  vp.onpointermove = (e) => {
    if (!treePan.dragging) return;
    treePan.x = e.clientX - treePan.sx;
    treePan.y = e.clientY - treePan.sy;
    applyTransform();
  };
  vp.onpointerup = () => { treePan.dragging = false; };
  vp.onpointerleave = () => { treePan.dragging = false; };
  vp.onwheel = (e) => {
    e.preventDefault();
    const step = e.deltaY < 0 ? 0.1 : -0.1;
    treePan.zoom = Math.max(0.35, Math.min(1.4, +(treePan.zoom + step).toFixed(2)));
    applyTransform();
  };
  if (!vp.dataset.touchWired) {
    vp.dataset.touchWired = "1";
    let pinchDist = 0;
    vp.addEventListener("touchstart", (e) => {
      if (e.touches && e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        pinchDist = Math.hypot(dx, dy);
        treePan.dragging = false;
      }
    }, { passive: true });
    vp.addEventListener("touchmove", (e) => {
      if (e.touches && e.touches.length === 2 && pinchDist > 0) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const d = Math.hypot(dx, dy);
        const ratio = d / pinchDist;
        pinchDist = d;
        treePan.zoom = Math.max(0.35, Math.min(1.4, +(treePan.zoom * ratio).toFixed(2)));
        const cv = $("tree-canvas");
        if (cv) cv.style.transform = `translate(${treePan.x}px, ${treePan.y}px) scale(${treePan.zoom})`;
      }
    }, { passive: true });
  }

  const searchInp = $("tree-search-input");
  if (searchInp) {
    searchInp.oninput = () => {
      const q = searchInp.value.trim().toLowerCase();
      layer.querySelectorAll(".tree-node").forEach((nodeEl) => {
        const match = q && (nodeEl.dataset.search || "").includes(q);
        nodeEl.classList.toggle("is-search-match", Boolean(match));
      });
    };
  }

  $("btn-tree-zin").onclick = () => { treePan.zoom = Math.min(1.4, +(treePan.zoom + 0.15).toFixed(2)); applyTransform(); };
  $("btn-tree-zout").onclick = () => { treePan.zoom = Math.max(0.35, +(treePan.zoom - 0.15).toFixed(2)); applyTransform(); };
  $("btn-tree-center").onclick = () => { treePan = { x: 0, y: 0, zoom: 0.72, dragging: false, sx: 0, sy: 0 }; applyTransform(); };
  $("btn-tree-reset").onclick = async () => {
    if (!window.confirm("Сбросить все таланты? Потраченные SP вернутся, стоимость списания — по правилам дерева.")) return;
    const res = await metaApiPost("/api/game/meta/talents/reset");
    if (!res.ok) return showToast(res.error || "Ошибка сброса", "error");
    META.talents = res.talents;
    META.profile.tugriki = res.tugriki;
    sfx("deal");
    renderProfileScreen();
    renderMenuProfile();
  };

  const selNode = nodes[selectedTreeNodeId] || nodes.origin;
  renderTreeInspector(selNode, unlocked.has(selNode.id), avail.has(selNode.id), t.skill_points_avail || 0);
}

function renderTreeInspector(node, isUnl, isAv, spAvail) {
  const box = $("tree-inspector");
  if (!box || !node) return;
  box.innerHTML = `
    <div class="tree-insp-text">
      <strong>${node.icon ? `<img class="px-ico" src="${escHtml(node.icon)}" alt="" /> ` : ""}${escHtml(node.name)}</strong>
      <div class="muted">${escHtml(node.desc)}</div>
    </div>
    ${isUnl ? `<span class="meta-chip meta-chip-lv">ОТКРЫТО</span>`
      : isAv && spAvail > 0 ? `<button id="btn-node-unlock" class="btn-play">ОТКРЫТЬ (-1 SP)</button>`
      : `<span class="muted">${isAv ? "Не хватает SP" : "Нужен соседний узел"}</span>`}
  `;
  const btn = $("btn-node-unlock");
  if (btn) {
    btn.onclick = async () => {
      const res = await metaApiPost("/api/game/meta/talents/unlock", { node_id: node.id });
      if (!res.ok) return showToast(res.error || "Ошибка", "error");
      META.talents = res.talents;
      sfx("ally");
      renderProfileScreen();
      renderMenuProfile();
    };
  }
}

function hardmodeLadderHtml(p) {
  const hm = (CONFIG && CONFIG.hardmode) || {};
  const st = (p && p.stats) || {};
  const best = Number.isFinite(Number(st.hardmode_best_tier)) ? Number(st.hardmode_best_tier) : -1;
  const ap = Math.max(0, Number(st.hardmode_ap || 0));
  const cap = (hm.ap && hm.ap.cap) || 12;
  const lastPaid = (hm.ap && hm.ap.last_paid_tier !== undefined) ? hm.ap.last_paid_tier : 5;
  const tiers = hm.tiers || [];
  const chips = tiers.map((t) => {
    const done = t.tier <= best;
    const next = t.tier === best + 1;
    const color = done ? "#7ce38b" : next ? "#c49bff" : "#555";
    return `<span class="rating-chip" style="border-color:${color};color:${color};margin:2px;" title="${t.stat_pct}% статов · очки ×${t.score_mult}">${escHtml(t.label)}${done ? " OK" : ""}</span>`;
  }).join("");
  return `<div class="profile-summary-box" style="margin-bottom:8px;">
    <div class="loadout-collapse-bar">
      <strong>Восхождение · AP от сюжетки: ${ap}/${cap}</strong>
      <button id="btn-toggle-asc-ladder" class="btn-small" type="button" aria-expanded="${ascLadderOpen}">${ascLadderOpen ? "Свернуть" : "Показать"}</button>
    </div>
    <div id="asc-ladder-body" class="${ascLadderOpen ? "" : "hidden"}">
      <div class="muted" style="margin:4px 0;">+2 AP за полное прохождение сюжетки (12 этапов) на новой ступени. Платят ступени Обычный…+${lastPaid}, выше — только прогресс. Перепроход нижних ступеней AP не даёт.</div>
      <div style="display:flex;flex-wrap:wrap;">${chips}</div>
      <div class="muted" style="margin-top:4px;">Лучшая пройденная: ${best < 0 ? "—" : escHtml(hardmodeTierLabel(best))} · следующие ступени открываются по очереди.</div>
    </div>
  </div>`;
}

function renderProfileAscendancies(body, p, t, mc) {
  const ascs = mc.ascendancies || {};
  const roster = mc.hero_roster || [];
  const activeHero = p.active_hero || "tanya";
  const hero = roster.find((h) => h.id === activeHero) || { id: activeHero, name: activeHero, role: "" };
  const heroAscs = Object.values(ascs).filter((a) => a.hero_id === activeHero);
  const ascMap = t.ascendancy_map || {};
  const entry = ascMap[activeHero] || {};
  const chosenAsc = entry.id || "";
  const unlSet = new Set(entry.nodes || []);

  if (!heroAscs.some((a) => a.id === ascPreviewId)) {
    ascPreviewId = (chosenAsc && heroAscs.some((a) => a.id === chosenAsc)) ? chosenAsc : (heroAscs[0] ? heroAscs[0].id : "");
  }
  const curAsc = heroAscs.find((a) => a.id === ascPreviewId) || heroAscs[0];
  if (!curAsc) {
    body.innerHTML = `<div class="muted">Для этого героя нет Восхождений.</div>`;
    return;
  }

  const byId = {};
  (curAsc.nodes || []).forEach((n) => { byId[n.id] = n; });
  if (!byId[selectedAscNodeId]) {
    selectedAscNodeId = (curAsc.nodes[0] && curAsc.nodes[0].id) || "";
  }
  const lockedOther = !!(chosenAsc && chosenAsc !== curAsc.id && unlSet.size > 0);
  const smallCnt = (curAsc.nodes || []).filter((n) => n.tier === "small").length;
  const keyCnt = (curAsc.nodes || []).filter((n) => n.tier === "key").length;

  body.innerHTML = `
    <div class="asc-topbar">
      <div class="muted">Герой: <b>${escHtml(hero.name)}</b> · AP: <b>${t.ascendancy_points_avail || 0}/${t.ascendancy_points_total || 0}</b> · ${smallCnt} обычных + ${keyCnt} ключевых.</div>
      <div class="tree-zoom-btns">
        <button id="btn-asc-zout" class="btn-small">-</button>
        <button id="btn-asc-center" class="btn-small">Центр</button>
        <button id="btn-asc-zin" class="btn-small">+</button>
        ${chosenAsc ? `<button id="btn-asc-reset" class="btn-small btn-danger-sm">Сбросить</button>` : ""}
      </div>
    </div>
    <div class="loadout-collapse-bar asc-switch-bar">
      <span class="loadout-summary-txt">Восхождения героя: ${heroAscs.length}</span>
      <button id="btn-asc-switch-toggle" class="btn-small" type="button" aria-expanded="${ascSwitchOpen}">${ascSwitchOpen ? "Свернуть" : "Показать"}</button>
    </div>
    <div class="asc-switch-row ${ascSwitchOpen ? "" : "hidden"}">
      ${heroAscs.map((a) => {
        const isChosen = chosenAsc === a.id;
        const isViewing = curAsc.id === a.id;
        return `<button class="asc-switch-btn ${isViewing ? "is-viewing" : ""} ${isChosen ? "is-chosen" : ""}" data-aid="${a.id}">
          <strong>${escHtml(a.name)}</strong>
          <span>${isChosen ? "ВЫБРАНО" : chosenAsc ? "ПРЕДПРОСМОТР" : "ДОСТУПНО"}</span>
        </button>`;
      }).join("")}
    </div>
    <div class="asc-subtitle muted">${escHtml(curAsc.subtitle)}${lockedOther ? " · Предпросмотр (для выбора сбросьте текущее Восхождение)" : ""}</div>
    ${hardmodeLadderHtml(p)}
    <div id="asc-tree-viewport" class="asc-tree-viewport">
      <div id="asc-tree-canvas" class="asc-tree-canvas">
        <svg id="asc-edges-svg" class="asc-edges-svg" viewBox="-210 -225 420 420"></svg>
        <div id="asc-nodes-layer" class="asc-nodes-layer"></div>
      </div>
    </div>
    <div id="asc-inspector" class="tree-inspector"></div>
  `;

  const svg = $("asc-edges-svg");
  const layer = $("asc-nodes-layer");
  (curAsc.nodes || []).forEach((n) => {
    (n.requires || []).forEach((reqId) => {
      const o = byId[reqId];
      if (!o) return;
      const both = !lockedOther && unlSet.has(n.id) && unlSet.has(o.id);
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", String(n.x));
      line.setAttribute("y1", String(n.y));
      line.setAttribute("x2", String(o.x));
      line.setAttribute("y2", String(o.y));
      line.setAttribute("class", both ? "tree-edge is-active" : "tree-edge");
      svg.appendChild(line);
    });

    const isUnl = !lockedOther && unlSet.has(n.id);
    const reqOk = !n.requires.length || n.requires.every((r) => unlSet.has(r));
    const isAv = !lockedOther && !isUnl && reqOk;
    const missing = (n.requires || []).filter((r) => !unlSet.has(r)).map((r) => (byId[r] && byId[r].name) || r);
    const el = document.createElement("button");
    el.className = `asc-node tier-${n.tier || "small"} ${isUnl ? "is-unlocked" : isAv ? "is-available" : "is-locked"} ${selectedAscNodeId === n.id ? "is-selected" : ""}`;
    el.style.left = `${n.x + 210}px`;
    el.style.top = `${n.y + 225}px`;
    el.title = n.name;
    el.innerHTML = n.icon ? `<img class="px-ico-sm" src="${escHtml(n.icon)}" alt="" />` : (n.tier === "key" ? "K" : "+");
    el.onclick = (e) => {
      if (e && typeof e.stopPropagation === "function") e.stopPropagation();
      sfx("click");
      selectedAscNodeId = n.id;
      layer.querySelectorAll(".asc-node").forEach((x) => x.classList.remove("is-selected"));
      el.classList.add("is-selected");
      renderAscInspector(curAsc, n, isUnl, isAv, lockedOther, t.ascendancy_points_avail || 0, missing);
    };
    layer.appendChild(el);
  });

  const ascVp = $("asc-tree-viewport");
  const ascCanvas = $("asc-tree-canvas");
  const applyAscTransform = () => {
    if (ascCanvas) ascCanvas.style.transform = `translate(${ascPan.x}px, ${ascPan.y}px) scale(${ascPan.zoom})`;
  };
  applyAscTransform();
  if (ascVp) {
    ascVp.onpointerdown = (e) => {
      if (e.target && e.target.closest && e.target.closest(".asc-node")) return;
      ascPan.dragging = true;
      ascPan.sx = e.clientX - ascPan.x;
      ascPan.sy = e.clientY - ascPan.y;
    };
    ascVp.onpointermove = (e) => {
      if (!ascPan.dragging) return;
      ascPan.x = e.clientX - ascPan.sx;
      ascPan.y = e.clientY - ascPan.sy;
      applyAscTransform();
    };
    ascVp.onpointerup = () => { ascPan.dragging = false; };
    ascVp.onpointerleave = () => { ascPan.dragging = false; };
    ascVp.onwheel = (e) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.12 : -0.12;
      ascPan.zoom = Math.max(0.45, Math.min(2.0, +(ascPan.zoom + delta).toFixed(2)));
      applyAscTransform();
    };
  }
  if ($("btn-asc-zin")) $("btn-asc-zin").onclick = () => { ascPan.zoom = Math.min(2.0, +(ascPan.zoom + 0.18).toFixed(2)); applyAscTransform(); };
  if ($("btn-asc-zout")) $("btn-asc-zout").onclick = () => { ascPan.zoom = Math.max(0.45, +(ascPan.zoom - 0.18).toFixed(2)); applyAscTransform(); };
  if ($("btn-asc-center")) $("btn-asc-center").onclick = () => { ascPan = { x: 0, y: 0, zoom: 0.92, dragging: false, sx: 0, sy: 0 }; applyAscTransform(); };

  const selNode = byId[selectedAscNodeId] || curAsc.nodes[0];
  if (selNode) {
    const isUnl = !lockedOther && unlSet.has(selNode.id);
    const reqOk = !selNode.requires.length || selNode.requires.every((r) => unlSet.has(r));
    const missing = (selNode.requires || []).filter((r) => !unlSet.has(r)).map((r) => (byId[r] && byId[r].name) || r);
    renderAscInspector(curAsc, selNode, isUnl, !lockedOther && !isUnl && reqOk, lockedOther, t.ascendancy_points_avail || 0, missing);
  }

  const ascLadderToggle = $("btn-toggle-asc-ladder");
  if (ascLadderToggle) {
    ascLadderToggle.onclick = () => {
      sfx("click");
      ascLadderOpen = !ascLadderOpen;
      ascLadderToggle.setAttribute("aria-expanded", String(ascLadderOpen));
      ascLadderToggle.textContent = ascLadderOpen ? "Свернуть" : "Показать";
      $("asc-ladder-body")?.classList.toggle("hidden", !ascLadderOpen);
    };
  }
  const ascSwitchToggle = $("btn-asc-switch-toggle");
  if (ascSwitchToggle) {
    ascSwitchToggle.onclick = () => {
      sfx("click");
      ascSwitchOpen = !ascSwitchOpen;
      ascSwitchToggle.setAttribute("aria-expanded", String(ascSwitchOpen));
      ascSwitchToggle.textContent = ascSwitchOpen ? "Свернуть" : "Показать";
      const row = body.querySelector(".asc-switch-row");
      if (row) row.classList.toggle("hidden", !ascSwitchOpen);
    };
  }
  body.querySelectorAll(".asc-switch-btn").forEach((btn) => {
    btn.onclick = () => {
      sfx("click");
      ascPreviewId = btn.dataset.aid;
      selectedAscNodeId = "";
      renderProfileAscendancies(body, p, t, mc);
    };
  });

  const resetBtn = $("btn-asc-reset");
  if (resetBtn) {
    resetBtn.onclick = async () => {
      if (!window.confirm("Сбросить восхождение героя? Потраченные AP вернутся.")) return;
      const res = await metaApiPost("/api/game/meta/talents/ascendancy/reset", { hero_id: activeHero });
      if (!res.ok) return showToast(res.error || "Ошибка сброса", "error");
      META.talents = res.talents;
      sfx("deal");
      renderProfileScreen();
      renderMenuProfile();
    };
  }
}

function renderAscInspector(asc, node, isUnl, isAv, lockedOther, apAvail, missing = []) {
  const box = $("asc-inspector");
  if (!box || !node) return;
  const tierBadge = node.tier === "key" ? `<span class="meta-chip meta-chip-tug">КЛЮЧЕВОЙ</span>` : `<span class="muted">Обычный</span>`;
  box.innerHTML = `
    <div class="tree-insp-text">
      <strong>${node.icon ? `<img class="px-ico" src="${escHtml(node.icon)}" alt="" /> ` : ""}${escHtml(node.name)}</strong> ${tierBadge}
      <div class="muted">${escHtml(node.desc)}</div>
    </div>
    ${isUnl ? `<span class="meta-chip meta-chip-lv">ОТКРЫТО</span>`
      : lockedOther ? `<span class="muted">Сначала сбросьте выбранное Восхождение</span>`
      : isAv && apAvail >= (node.cost || 1) ? `<button id="btn-asc-node-buy" class="btn-play">ВЗЯТЬ (-${node.cost || 1} AP)</button>`
      : `<span class="muted">${isAv ? "Не хватает AP" : (missing.length ? `Сначала откройте: ${missing.join(", ")}` : "Нужен соседний узел")}</span>`}
  `;
  const btn = $("btn-asc-node-buy");
  if (btn) {
    btn.onclick = async () => {
      const res = await metaApiPost("/api/game/meta/talents/ascendancy", {
        ascendancy_id: asc.id,
        node_id: node.id,
      });
      if (!res.ok) return showToast(res.error || "Ошибка", "error");
      META.talents = res.talents;
      sfx("ult");
      renderProfileScreen();
      renderMenuProfile();
    };
  }
}

let wardrobeFilter = "all";
let wardrobeTapeTrial = null;
let wardrobePreview = { frames: null, titles: null, card_backs: null, vfx: null };

function cosmeticStarsPriceClient(it) {
  if (Number(it && it.stars) > 0) return Math.trunc(Number(it.stars));
  const price = Math.max(0, Math.trunc(Number((it && it.price) || 0)));
  if (price <= 0) return 0;
  return it && it.premium ? Math.max(15, Math.ceil(price / 9)) : Math.max(10, Math.ceil(price / 25));
}

function triggerWardrobeVfxDemo(vfxItem) {
  const stage = $("wardrobe-preview-stage");
  const vid = (vfxItem && vfxItem.id) || "vfx_default";
  const vname = (vfxItem && vfxItem.name) || "Стандартный удар";
  sfx("crit");
  if (typeof playAnimeFX === "function") playAnimeFX("crit", "app", { label: vname });
  if (stage) {
    stage.classList.remove("vfx-demo-flash", "vfx-demo-fine", "vfx-demo-toxic", "vfx-demo-vhs", "vfx-demo-prism", "vfx-demo-nova", "vfx-demo-crimson");
    void stage.offsetWidth;
    const cls = vid === "vfx_fine" ? "vfx-demo-fine"
      : vid === "vfx_toxic" ? "vfx-demo-toxic"
      : vid === "vfx_vhs" ? "vfx-demo-vhs"
      : vid === "vfx_top_prism" ? "vfx-demo-prism"
      : vid === "vfx_star_nova" ? "vfx-demo-nova"
      : vid === "vfx_crimson_lightning" ? "vfx-demo-crimson"
      : "vfx-demo-flash";
    stage.classList.add(cls);
    const burst = stage.querySelector(".wp-vfx-burst");
    if (burst) {
      burst.textContent = vid === "vfx_fine" ? "ШТРАФ! КРИТ!"
        : vid === "vfx_toxic" ? "☣ ТОКСИК КРИТ!"
        : vid === "vfx_vhs" ? "VHS-94 GLITCH!"
        : vid === "vfx_star_nova" ? "💠 ЗВЁЗДНЫЙ РАЗЛОМ!"
        : vid === "vfx_crimson_lightning" ? "⚡ АЛАЯ МОЛНИЯ!"
        : `💥 ${vname.toUpperCase()}`;
      burst.classList.remove("hidden");
      clearTimeout(burst._t);
      burst._t = setTimeout(() => burst.classList.add("hidden"), 1100);
    }
  }
  if (typeof showToast === "function") showToast(`КРИТ · ${vname}`, "stamp");
}

function renderProfileWardrobe(body, p, mc) {
  const cos = mc.cosmetics || {};
  const owned = new Set(p.owned_cosmetics || []);
  const selected = p.selected_cosmetics || {};
  const balTotal = Math.max(0, Number(p.tugriki) || 0);
  const balPaid = Math.max(0, Math.min(balTotal, Number(p.tugriki_paid) || 0));
  const balEarned = Math.max(0, balTotal - balPaid);

  const slotLabels = {
    frames: "Рамки профиля",
    titles: "Титулы · подпись в профиле и на обложке",
    card_backs: "Рубашки карт",
    vfx: "Эффекты крита",
  };
  const activeFrameId = wardrobePreview.frames || selected.frames;
  const activeTitleId = wardrobePreview.titles || selected.titles;
  const activeBackId = wardrobePreview.card_backs || selected.card_backs;
  const activeVfxId = wardrobePreview.vfx || selected.vfx;
  const hasAnyPreview = Boolean(wardrobePreview.frames || wardrobePreview.titles || wardrobePreview.card_backs || wardrobePreview.vfx);

  const selFrame = (cos.frames || []).find((f) => f.id === activeFrameId) || { id: "frame_default", name: "Пластик 90-х", css_class: "frame-default" };
  const selTitle = (cos.titles || []).find((x) => x.id === activeTitleId) || { id: "title_default", name: "Новичок Дым'Ока" };
  const selBack = (cos.card_backs || []).find((x) => x.id === activeBackId) || { id: "back_default", name: "Классика Дым'Ока" };
  const selVfx = (cos.vfx || []).find((x) => x.id === activeVfxId) || { id: "vfx_default", name: "Стандартный удар" };
  const heroCfg = (mc.hero_roster || []).find((h) => h.id === p.active_hero) || { avatar: "/game/assets/chars/tanya.webp" };
  const avaSrc = getProfileAvatarSrc(p.user_id, heroCfg.avatar);

  const filterTabs = [
    ["all", "Всё"],
    ["premium", "💠 Премиум"],
    ["frames", "Рамки"],
    ["titles", "Титулы"],
    ["card_backs", "Рубашки"],
    ["vfx", "Крит-VFX"],
  ];

  let html = `
    <div id="wardrobe-preview-stage" class="wardrobe-preview-card ${hasAnyPreview ? "is-previewing" : ""}">
      <div class="wp-vfx-burst hidden"></div>
      <div class="wp-top-bal">
        <span class="muted">${hasAnyPreview ? "👁 РЕЖИМ ПРИМЕРКИ" : "Твой образ"}</span>
        <span><span class="cur-tug">🪙 ${balEarned}</span> · <span class="cur-zt">💠 ${balPaid} ЗТ</span></span>
      </div>
      <div class="wp-main-row">
        <div class="wp-left">
          <div class="profile-avatar-frame ${escHtml(selFrame.css_class || "frame-default")}">
            <img src="${escHtml(avaSrc)}" data-avatar-uid="${p.user_id}" data-avatar-fallback="${escHtml(heroCfg.avatar || "/game/assets/chars/tanya.webp")}" onerror="this.src='${escHtml(heroCfg.avatar || "/game/assets/chars/tanya.webp")}'" alt="" />
          </div>
          <div>
            <strong>${escHtml(PLAYER.display_name || "Игрок")}</strong>
            <div class="profile-title-txt"><span class="profile-title-badge ${escHtml(selTitle.css_class || "")}">${escHtml(selTitle.name)}</span></div>
            <div class="muted" style="font-size:11px;">Рамка: ${escHtml(selFrame.name)}</div>
            <div class="muted" style="font-size:11px;">Крит: ${escHtml(selVfx.name)}</div>
          </div>
        </div>
        <div class="wp-right">
          <div class="wp-card-back-preview ${escHtml(selBack.id)}" title="${escHtml(selBack.name)}">
            <span>${escHtml(selBack.name)}</span>
          </div>
          <div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:center;">
            <button id="btn-preview-vfx" class="btn-small" type="button">⚡ Тест крита</button>
            ${hasAnyPreview ? `<button id="btn-preview-reset" class="btn-small" type="button">Сбросить</button>` : ""}
          </div>
        </div>
      </div>
    </div>
    <div id="wardrobe-tape-studio"></div>
    <div id="wardrobe-filters" class="db-filters wardrobe-filters">
      ${filterTabs.map(([k, lbl]) => `<button class="db-filter-btn ${wardrobeFilter === k ? "active" : ""}" data-wfilter="${k}" type="button">${lbl}</button>`).join("")}
    </div>
  `;

  Object.entries(slotLabels).forEach(([slot, title]) => {
    if (wardrobeFilter !== "all" && wardrobeFilter !== "premium" && wardrobeFilter !== slot) return;
    let items = (cos[slot] || []).slice();
    if (wardrobeFilter === "premium") items = items.filter((it) => Boolean(it.premium));
    if (!items.length) return;

    html += `<div class="wardrobe-sec"><h4>${title}</h4><div class="wardrobe-grid">`;
    items.forEach((it) => {
      const isOwned = owned.has(it.id);
      const isSel = selected[slot] === it.id;
      const isPrev = wardrobePreview[slot] === it.id;
      const isPrem = Boolean(it.premium);
      const starsPrice = cosmeticStarsPriceClient(it);
      const swatch = slot === "frames"
        ? `<span class="cos-swatch ${escHtml(it.css_class || "")}"></span>`
        : slot === "card_backs"
          ? `<span class="cos-swatch ${escHtml(it.id)}"></span>`
          : slot === "titles"
            ? `<span class="profile-title-badge cos-title-chip ${escHtml(it.css_class || "")}">${escHtml(it.name)}</span>`
            : `<span class="cos-vfx-swatch ${escHtml(it.id)}">⚡</span>`;

      let actHtml = "";
      if (isSel) {
        actHtml = `<button class="btn-small btn-cos-act" data-slot="${slot}" data-cid="${escHtml(it.id)}" type="button">✓ НАДЕТО</button>`;
      } else if (isOwned) {
        actHtml = `<button class="btn-small btn-cos-act" data-slot="${slot}" data-cid="${escHtml(it.id)}" type="button">НАДЕТЬ</button>`;
      } else if (it.achievement_only) {
        actHtml = `<span class="meta-chip meta-chip-tug">ЗА ДОСТИЖЕНИЕ</span>`;
      } else if (it.event_top) {
        actHtml = `<span class="meta-chip meta-chip-tug">${escHtml(it.event_label || `ТОП-${it.event_top} ИВЕНТА`)}</span>`;
      } else {
        const curBtn = isPrem
          ? `<button class="btn-zt btn-cos-act" data-slot="${slot}" data-cid="${escHtml(it.id)}" type="button">💠 ${it.price} ЗТ</button>`
          : `<button class="btn-small btn-cos-act" data-slot="${slot}" data-cid="${escHtml(it.id)}" type="button">🪙 ${it.price}</button>`;
        const starBtn = starsPrice > 0
          ? `<button class="btn-stars btn-cos-stars" data-sku="direct_cosmetic:${escHtml(it.id)}" data-title="${escHtml(it.name)}" data-stars="${starsPrice}" type="button">⭐ ${starsPrice}</button>`
          : "";
        actHtml = `<div class="dual-buy-row">${curBtn}${starBtn}</div>`;
      }

      html += `<div class="cosmetic-card ${isSel ? "is-selected" : ""} ${isPrev ? "is-previewed" : ""} ${isPrem ? "is-premium-cos" : ""}">
        <div class="cos-top-row">
          ${isPrem ? `<span class="cos-prem-tag">💠 ПРЕМИУМ</span>` : `<span></span>`}
          <button class="btn-preview-cos ${isPrev ? "active" : ""}" data-pslot="${slot}" data-pcid="${escHtml(it.id)}" type="button" title="Примерить на превью">👁 ${isPrev ? "ПРИМЕРЕНО" : "ПРИМЕРИТЬ"}</button>
        </div>
        <div class="cos-head">${slot === "titles" ? swatch : `${swatch}<strong>${escHtml(it.name)}</strong>`}</div>
        <div class="muted cos-desc">${escHtml(it.desc || "")}</div>
        ${slot === "titles" ? `<div class="cos-signature">Подпись на PNG · без бонусов к бою</div>` : ""}
        ${actHtml}
      </div>`;
    });
    html += `</div></div>`;
  });

  body.innerHTML = html;
  if (typeof hydrateAvatarBlobs === "function") hydrateAvatarBlobs(body);

  const trial = wardrobePreview.titles && selTitle.id !== selected.titles;
  let source = "";
  if (trial) {
    if (owned.has(selTitle.id) || selTitle.id === "title_default") source = "Уже есть · надень в разделе «Титулы»";
    else if (selTitle.event_top) source = selTitle.event_label || `Топ-${selTitle.event_top} события`;
    else if (selTitle.achievement_only) {
      const achievement = (mc.achievements || []).find(a => a.reward_cosmetic === selTitle.id);
      source = achievement?.name ? `Достижение «${achievement.name}»` : "За достижение";
    } else {
      const stars = cosmeticStarsPriceClient(selTitle);
      source = `${selTitle.price} ${selTitle.premium ? "ЗТ" : "тугриков"}${stars ? ` или ${stars} ★` : ""} · только титул`;
    }
  }
  mountTapeStudio($("wardrobe-tape-studio"), {
    sample: true, signature: selTitle.name, trial: Boolean(trial), source, hero: heroCfg.name,
    draft: wardrobeTapeTrial, onDraft: id => { wardrobeTapeTrial = id; }
  });
  const vfxBtn = $("btn-preview-vfx");
  if (vfxBtn) {
    vfxBtn.onclick = () => triggerWardrobeVfxDemo(selVfx);
  }
  const resetBtn = $("btn-preview-reset");
  if (resetBtn) {
    resetBtn.onclick = () => {
      sfx("click");
      wardrobeTapeTrial = null;
      wardrobePreview = { frames: null, titles: null, card_backs: null, vfx: null };
      renderProfileWardrobe(body, p, mc);
    };
  }
  body.querySelectorAll("#wardrobe-filters .db-filter-btn").forEach((b) => {
    b.onclick = () => {
      sfx("click");
      wardrobeFilter = b.dataset.wfilter || "all";
      renderProfileWardrobe(body, p, mc);
    };
  });
  body.querySelectorAll(".btn-preview-cos").forEach((btn) => {
    btn.onclick = () => {
      const slot = btn.dataset.pslot;
      const cid = btn.dataset.pcid;
      sfx("cardSelect");
      wardrobePreview[slot] = wardrobePreview[slot] === cid ? null : cid;
      renderProfileWardrobe(body, p, mc);
      if (slot === "vfx" && wardrobePreview.vfx) {
        const it = (cos.vfx || []).find((x) => x.id === cid);
        if (it) triggerWardrobeVfxDemo(it);
      }
      const focusId = slot === "titles" ? "wardrobe-tape-studio" : "wardrobe-preview-stage";
      $(focusId)?.scrollIntoView?.({ behavior: uiPrefs.animationsDisabled ? "auto" : "smooth", block: "nearest" });
    };
  });
  body.querySelectorAll(".btn-cos-stars").forEach((btn) => {
    btn.onclick = () => {
      if (typeof window.startStarsCheckout === "function") {
        window.startStarsCheckout({
          sku: btn.dataset.sku,
          title: `Косметика: ${btn.dataset.title}`,
          stars: Number(btn.dataset.stars) || 0,
          btn,
        });
      }
    };
  });
  body.querySelectorAll(".btn-cos-act").forEach((btn) => {
    btn.onclick = async () => {
      const res = await metaApiPost("/api/game/meta/cosmetic", { slot: btn.dataset.slot, cosmetic_id: btn.dataset.cid });
      if (!res.ok) { sfx("error"); return showToast(res.error || "Не хватает средств", "error"); }
      const wasOwned = owned.has(btn.dataset.cid);
      META.profile = res.profile;
      wardrobePreview[btn.dataset.slot] = null;
      if (!wasOwned) {
        sfx("purchase");
        haptic("success");
        showToast("КОСМЕТИКА КУПЛЕНА И НАДЕТА!", "stamp");
      } else {
        sfx("cardSelect");
      }
      renderProfileScreen();
      renderMenuProfile();
    };
  });
}
