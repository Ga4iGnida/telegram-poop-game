// Module: story_dossier.js
let storyTypeTimer = null;

// Line-wipe typing for dialogue, <=480 ms total. Falls back to instant text where timers are stubbed.
function typeStoryText(el, text) {
  if (!el) return;
  if (typeof clearInterval === "function") clearInterval(storyTypeTimer);
  storyTypeTimer = null;
  const str = String(text || "");
  if (!str || typeof setInterval !== "function" || prefersReducedMotion()) {
    el.textContent = str;
    return;
  }
  const step = Math.max(1, Math.ceil(str.length / 24));
  let i = 0;
  el.textContent = "";
  storyTypeTimer = setInterval(() => {
    i += step;
    el.textContent = str.slice(0, i);
    if (Math.floor(i / step) % 3 === 0) sfx("storyTyping");
    if (i >= str.length) {
      clearInterval(storyTypeTimer);
      storyTypeTimer = null;
      el.textContent = str;
    }
  }, VIS(20));
}

function renderStoryLinesHtml(lines) {
  return (lines || []).map((ln) => `
    <div class="story-line">
      <img class="story-line-avatar" loading="lazy" src="${escHtml(ln.avatar)}" onerror="this.src='/game/assets/card_back.jpg'" alt="${escHtml(ln.speaker)}" />
      <div class="story-line-body">
        <b>${escHtml(ln.speaker)}</b> <span class="muted">(${escHtml(ln.role)})</span>: ${escHtml(ln.text)}
      </div>
    </div>
  `).join("");
}

let storyTab = "main";
let storyViewMode = "campaign";
let storyAct = 1;
let storyRailButtons = [];

function campaignProgressAct(act) {
  const campaign = META && META.campaign;
  if (!campaign || !Array.isArray(campaign.acts)) return null;
  return campaign.acts.find((row) => Number(row.act) === Number(act)) || null;
}

function campaignProgressChapter(stage, chapterId = null) {
  const campaign = META && META.campaign;
  if (!campaign || !Array.isArray(campaign.acts)) return null;
  if (chapterId) {
    for (const act of campaign.acts) {
      const row = (act.chapters || []).find((chapter) => String(chapter.chapter_id || "") === String(chapterId));
      if (row) return row;
    }
  }
  for (const act of campaign.acts) {
    const row = (act.chapters || []).find((chapter) => Number(chapter.stage) === Number(stage));
    if (row) return row;
  }
  return null;
}

// Acts come from CONFIG.campaign.acts; configs from before the campaign block
// keep the original Act I (1–8) / Act II (9–12) split.
function storyActs() {
  const v1 = (CONFIG && CONFIG.campaign_v1 && CONFIG.campaign_v1.acts) || [];
  if (Array.isArray(v1) && v1.length >= 5) {
    return v1.map((act, index) => ({
      id: Number(act.act || act.id || index + 1),
      order: index + 1,
      name: String(act.title || act.name || `Акт ${index + 1}`),
      hero: act.hero || null,
      stages: Array.isArray(act.stages) && act.stages.length
        ? act.stages.map(Number).filter((s) => Number.isInteger(s) && s > 0)
        : (index === 0 ? [1, 2, 3, 4, 5, 6, 7, 8] : [index + 8]),
    }));
  }
  const raw = (CONFIG && CONFIG.campaign && CONFIG.campaign.acts) || [];
  const acts = (Array.isArray(raw) ? raw : [])
    .filter((act) => act && Array.isArray(act.stages) && act.stages.length)
    .map((act, index) => ({
      id: Number(act.id),
      order: Number(act.order) || index + 1,
      name: String(act.name || `Акт ${act.id}`),
      stages: act.stages.map(Number).filter((stage) => Number.isInteger(stage) && stage > 0),
    }))
    .filter((act) => act.stages.length)
    .sort((a, b) => a.order - b.order);
  if (acts.length) return acts;
  const bosses = (CONFIG && CONFIG.bosses) || [];
  const stages = bosses.map((b) => Number(b.stage)).filter((stage) => Number.isInteger(stage) && stage > 0);
  const last = stages.length ? Math.max(...stages) : 12;
  const split = Math.min(8, last);
  const first = [];
  const second = [];
  for (let stage = 1; stage <= last; stage += 1) (stage <= split ? first : second).push(stage);
  return [
    { id: 1, order: 1, name: "Акт I", stages: first },
    { id: 2, order: 2, name: "Акт II", stages: second },
  ].filter((act) => act.stages.length);
}

function storyActById(act) {
  return storyActs().find((row) => row.id === Number(act)) || null;
}

function storyActName(act) {
  const row = storyActById(act);
  return row ? row.name : `Акт ${act}`;
}

function stageSpan(stages) {
  const list = [...new Set((stages || []).map(Number).filter((stage) => Number.isInteger(stage) && stage > 0))]
    .sort((a, b) => a - b);
  if (!list.length) return "—";
  return list.length === 1 ? String(list[0]) : `${list[0]}–${list[list.length - 1]}`;
}

// Stable runtime chapter id from content_ids, with the legacy fallback for old configs.
function chapterRuntimeId(boss) {
  const chapters = (CONFIG && CONFIG.content_ids && CONFIG.content_ids.chapters) || {};
  const entry = chapters[`chapter:${boss && boss.id}`];
  return (entry && entry.runtime_id) || `chapter_${boss && boss.id}`;
}

// Главы = те же карточки хроники, что рендерит renderStoryChronicle: якорная перемотка + подсветка.
function jumpToStoryCard(key, btn) {
  const list = $("story-chronicle-list");
  if (!list) return;
  if (typeof sfx === "function") sfx("click");
  const cards = Array.from(list.children || []);
  const card = cards.find((c) => c && c.dataset && c.dataset.storyJump === key);
  storyRailButtons.forEach((b) => b.classList.toggle("active", b === btn));
  cards.forEach((c) => { if (c.style) c.style.borderColor = ""; });
  if (!card) return;
  if (card.style) card.style.borderColor = "#ffd24d";
  const top = card.getBoundingClientRect().top - list.getBoundingClientRect().top + (list.scrollTop || 0) - 4;
  if (typeof list.scrollTo === "function") list.scrollTo({ top, behavior: uiPrefs.animationsDisabled ? "auto" : "smooth" });
  else list.scrollTop = top;
}

function isStoryNewbie() {
  if (META && META.profile && META.profile.story_cleared_tanya) return false;
  if (PLAYER && PLAYER.stats && (PLAYER.stats.wins_count || 0) > 0) return false;
  const metaStats = (META && META.profile && META.profile.stats) || {};
  const playerStats = (PLAYER && PLAYER.stats) || {};
  const seen = { ...(metaStats.story_stage_seen || {}), ...(playerStats.story_stage_seen || {}) };
  const clears = { ...(metaStats.story_stage_clears || {}), ...(playerStats.story_stage_clears || {}) };
  return !Object.keys(seen).length && !Object.keys(clears).length;
}

const ACT_NOTES = {
  1: ["I", "Таня", "Ваня заблокирован. Домофон — нет.", "У двери Душнила. Разбей его щит, потом выбери, как пройти к Ване."],
  2: ["II", "Лиза", "У Лизы в чеке за 22:41 застрял билет в Ленск.", "Лиза травит врага и прикрывается щитом. Яд работает, пока ты держишь оборону."],
  3: ["III", "Рита", "Вместо салфетки Рита вытянула бумагу из ЗАГСа.", "Рита доводит дело до конца ударами и ожогом. Следи, сколько ходов он горит."],
  4: ["IV", "Парни", "На крючке три бейджа. Сегодня каждый отвечает за свой.", "Сначала Женя, Артём и Руслан выходят по одному. Последний бой — втроём."],
  5: ["V", "Все шестеро", "В домофоне шесть голосов. Все наши.", "У Супер-Бывшей четыре формы. Сохрани команду до последнего звонка."]
};

function storyWins() {
  const stats = META?.profile?.stats || {};
  const won = new Set();
  for (const table of [stats.special_boss_clears, stats.secret_boss_clears]) {
    for (const [id, count] of Object.entries(table || {})) if (Number(count) > 0) won.add(id);
  }
  // Old guest notes are device-wide. They must not override a signed-in
  // player's route or expose another player's finished encounters.
  if (!TOKEN && !META?.profile) {
    try {
      const local = JSON.parse(localStorage.getItem("dymok_special_cleared") || "[]");
      if (Array.isArray(local)) local.forEach(id => won.add(String(id)));
    } catch (_) {}
  }
  return won;
}

function storyItinerary(act) {
  if (!act) return { bosses: [], count: 0, target: null, next: -1 };
  const pool = specialBossPool(`act${act.id}`);
  const bosses = pool.length ? pool : (CONFIG.bosses || []).filter(b => act.stages.includes(Number(b.stage)));
  const wins = pool.length ? storyWins() : new Set(getCaseProgress().rows.filter(r => r.closed).map(r => r.stage));
  const done = bosses.map(b => wins.has(pool.length ? String(b.id) : Number(b.stage)));
  const next = done.indexOf(false);
  // Act I is one continuous run. A fresh start always begins at the door.
  return { bosses, count: done.filter(Boolean).length, next, target: bosses[pool.length && next >= 0 ? next : 0] };
}

function openCampaignAt(requested, jump = "") {
  const open = storyActs().filter(a => storyActUnlocked(a.id));
  const act = open.find(a => a.id === requested) || open[open.length - 1];
  storyAct = act?.id || 1;
  storyTab = "main";
  storyViewMode = jump ? "dialogue" : "campaign";
  storySkipAll = false;
  renderStoryChronicle();
  showScreen("story");
  $("screen-story").scrollTop = 0;
  $("story-campaign-pane").scrollTop = 0;
  $("story-chronicle-list").scrollTop = 0;
  const selected = storyAct;
  const reveal = () => {
    if (selected !== storyAct || !screens.story?.classList.contains("active")) return;
    const box = $("story-act-picker");
    const active = box.querySelector(".is-active");
    if (active) box.scrollLeft = active.offsetLeft - (box.clientWidth - active.offsetWidth) / 2;
    if (jump) {
      const button = storyRailButtons.find(b => b.dataset.storyJump === jump);
      if (button) jumpToStoryCard(jump, button);
    }
  };
  if (!CONFIG.story) ensureStoryLoaded().then(reveal);
  else reveal();
}

function renderStoryChapterRail() {
  const rail = $("story-chapter-rail");
  if (!rail) return;
  rail.innerHTML = "";
  storyRailButtons = [];
  rail.classList.toggle("hidden", storyTab !== "main");
  if (storyTab !== "main" || !CONFIG || !CONFIG.story) return;
  const story = CONFIG.story;
  const acts = storyActs();
  const act = storyActById(storyAct) || acts[0];
  if (!act) return;
  const actStages = new Set(act.stages);
  const firstAct = acts[0];
  const entries = [];
  if (act.id === firstAct.id && story.prologue && story.prologue.lines) {
    entries.push({ key: "prologue", label: "Пролог", title: story.prologue.title });
  }
  const newbie = isStoryNewbie();
  if (act.id !== 1) {
    const route = storyItinerary(act);
    route.bosses.forEach((b, i) => entries.push({ key: `fight:${b.id}`, label: `Бой ${i + 1}`, title: b.name }));
    if (act.id === 5 && META?.profile?.stats?.act5_cleared) {
      entries.push({ key: "epilogue", label: "Послесловие" });
      if (CONFIG.secret_bosses?.length) entries.push({ key: "secrets", label: "Секретные бои" });
    }
  } else (CONFIG.bosses || []).forEach((b, i) => {
    if (!actStages.has(Number(b.stage))) return;
    if (newbie && i > 0) return;
    const ch = story.chapters && story.chapters[b.id];
    if (ch) entries.push({ key: `ch:${i}`, label: `Глава ${i + 1}`, title: ch.title });
  });
  entries.forEach((e) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "db-filter-btn";
    btn.textContent = e.label;
    if (e.title) btn.title = e.title;
    btn.style.flex = "0 0 auto";
    btn.dataset.storyJump = e.key;
    btn.onclick = () => jumpToStoryCard(e.key, btn);
    rail.appendChild(btn);
    storyRailButtons.push(btn);
  });
}

function storyActUnlocked(act) {
  const acts = storyActs();
  const current = acts.find((row) => row.id === Number(act)) || null;
  const first = acts[0];
  if (!current || !first) return false;
  if (current.id === first.id) return true;
  const st = (META && META.profile && META.profile.stats) || {};
  const unlocked = Array.isArray(META && META.profile && META.profile.unlocked_heroes) ? META.profile.unlocked_heroes : ["tanya"];
  if (current.id === 2) return Boolean(META && META.profile && META.profile.story_cleared_tanya) || Boolean(st.act1_cleared) || Boolean(st.act2_cleared);
  if (current.id === 3) return Boolean(st.act2_cleared);
  if (current.id === 4) return Boolean(st.act3_cleared);
  if (current.id === 5) return Boolean(st.act4_cleared) || Boolean(st.act5_cleared);
  const campaign = campaignProgressAct(current.id);
  if (campaign) return Boolean(campaign.unlocked) || Boolean(campaign.cleared);
  return false;
}

function renderStoryActPicker() {
  const box = $("story-act-picker");
  if (!box) return;
  if (storyTab !== "main") {
    box.classList.add("hidden");
    return;
  }
  const acts = storyActs();
  if (!acts.length) {
    box.classList.add("hidden");
    return;
  }
  if (!storyActById(storyAct) || !storyActUnlocked(storyAct)) storyAct = acts[0].id;
  box.classList.remove("hidden");
  box.innerHTML = acts.map((act, index) => {
    const open = storyActUnlocked(act.id);
    const route = storyItinerary(act);
    const [number, hero] = ACT_NOTES[act.id] || [String(act.id), act.name];
    const status = open ? `${route.count}/${route.bosses.length}` : `После ${ACT_NOTES[acts[index - 1]?.id]?.[0] || "предыдущего"}`;
    const selected = storyAct === act.id;
    return `<button class="story-act-card ${selected ? "is-active" : ""}" data-story-act="${act.id}"
      type="button" aria-pressed="${selected}" ${open ? "" : "disabled"}>
      <small>АКТ ${escHtml(number)}</small><strong>${escHtml(hero)}</strong>
      <small>${escHtml(status)}</small>
    </button>`;
  }).join("");
  const active = box.querySelector(".is-active");
  if (active) box.scrollLeft = active.offsetLeft - (box.clientWidth - active.offsetWidth) / 2;
  box.querySelectorAll("[data-story-act]").forEach((btn) => {
    btn.onclick = () => {
      if (btn.disabled) return;
      const next = Number(btn.dataset.storyAct);
      if (!storyActUnlocked(next)) return;
      if (typeof sfx === "function") sfx("click");
      storyAct = next;
      $("story-campaign-pane").scrollTop = 0;
      $("story-chronicle-list").scrollTop = 0;
      renderStoryChronicle();
    };
  });
}

function renderStoryChronicle() {
  if (!CONFIG) return;
  if (!CONFIG.story) {
    const loading = $("hardmode-picker");
    const show = () => {
      loading.classList.remove("hidden");
      $("story-campaign-pane").classList.remove("hidden");
      loading.innerHTML = '<div class="story-chapter-card" role="status">Перематываем кассету…</div>';
      ensureStoryLoaded().then(loaded => {
        if (loaded) { renderStoryChronicle(); return; }
        loading.innerHTML = '<div class="story-chapter-card">Сюжет не загрузился. <button type="button" class="btn-small">Повторить</button></div>';
        loading.querySelector("button").onclick = show;
      });
    };
    if (loading && typeof ensureStoryLoaded === "function") show();
    return;
  }
  const list = $("story-chronicle-list");
  if (!list) return;
  const viewTabs = $("story-view-tabs");
  const campPane = $("story-campaign-pane");
  const diagPane = $("story-dialogue-pane");
  const isMainTab = storyTab === "main";
  if (viewTabs) {
    viewTabs.classList.toggle("hidden", !isMainTab);
    viewTabs.querySelectorAll("[data-story-view]").forEach((vb) => {
      const m = vb.dataset.storyView || "campaign";
      vb.classList.toggle("active", m === storyViewMode);
      vb.onclick = () => {
        sfx("click");
        storyViewMode = m;
        renderStoryChronicle();
      };
    });
  }
  const showCampaign = isMainTab && storyViewMode === "campaign";
  if (campPane) campPane.classList.toggle("hidden", !showCampaign);
  if (diagPane) diagPane.classList.toggle("hidden", showCampaign);

  renderStoryActPicker();
  renderHardmodePicker();
  document.querySelectorAll("#story-tabs .db-filter-btn").forEach((tb) => {
    const selected = tb.dataset.storyTab === storyTab;
    tb.classList.toggle("active", selected);
    tb.setAttribute("aria-selected", selected ? "true" : "false");
  });
  list.innerHTML = "";
  // Avoid parsing long transcripts and requesting hidden art on the play tab.
  if (showCampaign) return;
  const story = CONFIG.story;
  const newbie = isStoryNewbie();
  const acts = storyActs();
  const act = storyActById(storyAct) || acts[0];
  if (!act) return;
  storyAct = act.id;
  const actStages = new Set(act.stages);
  const firstAct = acts[0];
  const lastAct = acts[acts.length - 1];

  const addSimpleCard = (sec, jumpKey = null) => {
    if (!sec) return;
    const card = document.createElement("div");
    card.className = "story-chapter-card";
    if (jumpKey) card.dataset.storyJump = jumpKey;
    card.innerHTML = `
      <div class="story-chapter-head">
        <strong>${escHtml(sec.title)}</strong>
        <span class="rating-chip">${escHtml(sec.tag)}</span>
      </div>
      ${renderStoryLinesHtml(sec.lines)}
    `;
    list.appendChild(card);
  };

  if (storyTab === "raid") {
    const rStory = (CONFIG.raid_event && CONFIG.raid_event.story) || {};
    const order = [...((CONFIG.raid_event && CONFIG.raid_event.story_order) || []), "epilogue"];
    order.forEach((k) => addSimpleCard(rStory[k]));
    renderStoryChapterRail();
    return;
  }

  if (storyTab === "archive") {
    const vlad = (CONFIG.raid_events || []).find((e) => e.id === "vlad_husband");
    const vStory = (vlad && vlad.story) || {};
    const order = [...((vlad && vlad.story_order) || []), "epilogue"];
    order.forEach((k) => addSimpleCard(vStory[k]));
    if (!order.length) {
      list.innerHTML = `<div class="muted">Архивный сюжет пока пуст.</div>`;
    }
    renderStoryChapterRail();
    return;
  }

  if (act.id === firstAct.id) addSimpleCard(story.prologue, "prologue");
  if (act.order === 2 && story.interludes && (story.interludes.act2_liza || story.interludes.act2)) {
    addSimpleCard(story.interludes.act2_liza || story.interludes.act2);
  }
  if (act.order === 3 && story.interludes && story.interludes.act3_rita) {
    addSimpleCard(story.interludes.act3_rita);
  }

  const caseRows = getCaseProgress().rows;
  if (act.id === 1) CONFIG.bosses.forEach((b, i) => {
    if (!actStages.has(Number(b.stage))) return;
    if (newbie && i > 0) return;
    const ch = story.chapters && story.chapters[b.id];
    const creepsHtml = (b.creeps || []).map((c, idx) => {
      const cScene = story.creeps && story.creeps[c.id];
      if (!cScene) return "";
      return `
        <div class="story-subhead">ШЕСТЁРКА ${idx + 1}/2 · ${escHtml(c.name)}</div>
        ${renderStoryLinesHtml(cScene.lines)}
      `;
    }).join("");
    const bossHtml = ch ? `
      <div class="story-subhead boss-subhead">БОСС ЭТАПА · ${escHtml(b.name)} (${b.rating}/10)</div>
      ${renderStoryLinesHtml(ch.lines)}
    ` : "";
    if (!creepsHtml && !bossHtml) {
      // Chapter exists in the campaign but its scene/case is not authored yet.
      const card = document.createElement("div");
      card.className = "story-chapter-card";
      card.dataset.storyJump = `ch:${i}`;
      card.innerHTML = `
        <div class="story-chapter-head">
          <strong>${escHtml(b.name)}</strong>
          <span class="rating-chip">${escHtml(`${b.rating}/10`)}</span>
        </div>
        <div class="story-case-row"><span class="case-status is-locked">КОНТЕНТ НЕ ДОБАВЛЕН</span><span class="story-case-sep">·</span><span>Глава есть в кампании, сценарий и дело ещё не написаны.</span></div>
      `;
      list.appendChild(card);
      return;
    }

    const caseRow = caseRows.find((row) => row.stage === Number(b.stage) && row.hasCase);
    const caseMeta = caseStatus(caseRow);
    const caseTitle = caseFile(b.stage)?.title || `Дело №${b.stage}`;
    const aftermath = caseRow?.closed && story.boss_aftermath && story.boss_aftermath[b.id];
    const card = document.createElement("div");
    card.className = "story-chapter-card";
    card.dataset.storyJump = `ch:${i}`;
    card.innerHTML = `
      <div class="story-chapter-head">
        <strong>${escHtml((ch && ch.title) || b.name)}</strong>
        <span class="rating-chip">${escHtml((ch && ch.tag) || `${b.rating}/10`)}</span>
      </div>
      ${caseRow ? `<div class="story-case-row"><span class="case-status ${caseMeta.cls}">${caseMeta.label}</span><span class="story-case-sep">·</span><span>${escHtml(caseTitle)}</span></div>` : ""}
      ${creepsHtml}
      ${bossHtml}
      ${aftermath ? `
        <div class="story-subhead">${escHtml(aftermath.tag || "ПОСЛЕ БОЯ")}</div>
        ${renderStoryLinesHtml(aftermath.lines)}
      ` : ""}
    `;
    list.appendChild(card);
  });

  if (act.id === 4 && story.interludes && story.interludes.act4_boys) addSimpleCard(story.interludes.act4_boys);
  if (act.id === 5 && story.interludes && story.interludes.act5_super_ex) addSimpleCard(story.interludes.act5_super_ex);
  const specialCleared = storyWins();
  if (act.id >= 2) {
    const specialList = storyItinerary(act).bosses;
    specialList.forEach((sb, idx) => {
      const done = specialCleared.has(String(sb.id));
      const card = document.createElement("div");
      card.className = "story-chapter-card";
      card.dataset.storyJump = `fight:${sb.id}`;
      const heroName = sb.hero_id === "trio" ? "Трое" : CONFIG.heroes?.[sb.hero_id]?.name;
      const p2 = sb.phase2 ? ` · Фаза 2 (${Math.round((Number(sb.phase2.hp_pct || 0.5)) * 100)}%): ${sb.phase2.title || "усиление"}` : "";
      const mech = sb.mechanic && sb.mechanic.label ? ` · ${sb.mechanic.label}` : "";
      card.innerHTML = `
        <div class="story-chapter-head">
          <div style="display:flex;align-items:center;gap:8px;">
            ${sb.avatar ? `<img src="${escHtml(sb.avatar)}" onerror="this.src='/game/assets/card_back.jpg'" style="width:42px;height:42px;border-radius:6px;object-fit:cover;border:1px solid #444;" alt="${escHtml(sb.name || "")}" />` : ""}
            <strong>${escHtml(sb.name || `Босс ${idx + 1}`)}</strong>
          </div>
          <span class="rating-chip">${done ? "ПРОЙДЕН" : escHtml(heroName || "Команда")}</span>
        </div>
        <div class="muted" style="margin:6px 0;">${escHtml(sb.subtitle || (sb.solo ? "Соло-линия (без Кентов)" : "Акт " + act.id))} · HP: ${Number(sb.hp) || 200}${escHtml(p2)}${escHtml(mech)}</div>
        <button class="btn-play btn-small" type="button" data-special-boss="${escHtml(sb.id)}">${done ? "ПЕРЕИГРАТЬ" : "В БОЙ"}</button>
      `;
      if (done && sb.aftermath?.lines?.length) {
        card.insertAdjacentHTML("beforeend", `<details class="story-after"><summary>После боя · ${escHtml(sb.aftermath.title || sb.name)}</summary>
          ${renderStoryLinesHtml(sb.aftermath.lines)}</details>`);
      }
      const btn = card.querySelector("[data-special-boss]");
      if (btn) btn.onclick = () => {
        if (typeof window.startSpecialBossBattle === "function") {
          window.startSpecialBossBattle(sb, {
            actId: `act${act.id}`,
            soloMode: Boolean(sb.solo),
            teamRoster: sb.team_roster || null,
            difficulty: Number(hardmodePick || 0),
          });
        }
      };
      list.appendChild(card);
    });
  }

  // Симпатия 6x6, TG-переписка и 18+ комикс-виньетки
  const tgKey = `act${act.id}`;
  const tgMsgs = story.tg_chats?.[tgKey] || (act.id === 4 && story.tg_chats?.act4_sonya) || [];
  if (tgMsgs.length) {
    const chatCard = document.createElement("div");
    chatCard.className = "story-chapter-card";
    chatCard.innerHTML = `<div class="story-chapter-head"><strong>TELEGRAM-ЧАТ КОМПАНИИ</strong><span class="rating-chip">Сюжет</span></div>${renderTelegramChatHtml(tgMsgs)}
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
        <button class="btn-small" type="button" data-tg-react="2">Поддержать (+2)</button>
        <button class="btn-small" type="button" data-tg-react="-1">Подколоть (-1)</button>
      </div>`;
    chatCard.querySelectorAll("[data-tg-react]").forEach((btn) => {
      btn.onclick = async () => {
        if (!TOKEN) return;
        const delta = Number(btn.getAttribute("data-tg-react") || 0);
        const heroId = (META && META.profile && META.profile.active_hero) || "tanya";
        const toId = heroId === "liza" ? "rita" : "liza";
        try {
          const r = await fetch("/api/game/meta/relations/event", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
            body: JSON.stringify({ token: TOKEN, from_id: heroId, to_id: toId, delta, flag_key: `tg_chat:act${act.id}` }),
          });
          const d = await r.json();
          if (d && d.ok && d.relations && META) {
            META.relations = d.relations;
            if (typeof renderStoryChronicle === "function") renderStoryChronicle();
          }
        } catch (_) {}
      };
    });
    list.appendChild(chatCard);
  }
  const actComics = (story.comic_frames && (story.comic_frames[`act${act.id}`] || (act.id >= 5 ? story.comic_frames.afterword : null))) || [];
  if (actComics.length && (act.id !== 5 || META?.profile?.stats?.act5_cleared)) {
    const comicCard = document.createElement("div");
    comicCard.className = "story-chapter-card";
    comicCard.innerHTML = `<details class="story-after"><summary>18+ · Кадры кассеты · ${actComics.length}</summary><div></div></details>`;
    const details = comicCard.querySelector("details");
    details.ontoggle = () => {
      if (details.open && !details.querySelector(".comic-strip")) details.querySelector("div").innerHTML = renderComicFramesHtml(actComics);
    };
    list.appendChild(comicCard);
  }
  const relCard = document.createElement("div");
  relCard.className = "story-chapter-card";
  const relHeroes = [["tanya", "Таня"], ["liza", "Лиза"], ["rita", "Рита"], ["jenya", "Женя"], ["artem", "Артём"], ["ruslan", "Руслан"]];
  const optsHtml = relHeroes.map(([id, nm]) => `<option value="${id}">${nm}</option>`).join("");
  relCard.innerHTML = `
    <div class="story-chapter-head"><strong>МАТРИЦА СИМПАТИИ (6×6)</strong><span class="rating-chip">18+ / Отношения</span></div>
    ${renderRelationsMatrixHtml((META && META.relations) || [])}
    <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:8px;">
      <select id="rel-from-sel" class="btn-small">${optsHtml}</select>
      <span>→</span>
      <select id="rel-to-sel" class="btn-small">${optsHtml}</select>
      <button class="btn-small" type="button" id="btn-rel-plus">+Симпатия</button>
      <button class="btn-small" type="button" id="btn-rel-minus">Подкол (-1)</button>
    </div>
  `;
  const toSel = relCard.querySelector("#rel-to-sel");
  if (toSel) toSel.value = "liza";
  const fireRelEvent = async (delta) => {
    const fEl = relCard.querySelector("#rel-from-sel");
    const tEl = relCard.querySelector("#rel-to-sel");
    const fromId = (fEl && fEl.value) || "tanya";
    const toId = (tEl && tEl.value) || "liza";
    if (fromId === toId) { if (typeof showToast === "function") showToast("Выбери двух разных героев."); return; }
    if (typeof metaApiPost === "function") {
      const res = await metaApiPost("/api/game/meta/relations/event", {
        from_id: fromId,
        to_id: toId,
        delta,
        flag_key: `matrix_choice:${fromId}:${toId}`,
      });
      if (res && res.ok && Array.isArray(res.relations)) {
        if (META) META.relations = res.relations;
        renderStoryChronicle();
      }
    }
  };
  const plusBtn = relCard.querySelector("#btn-rel-plus");
  const minusBtn = relCard.querySelector("#btn-rel-minus");
  if (plusBtn) plusBtn.onclick = () => fireRelEvent(1);
  if (minusBtn) minusBtn.onclick = () => fireRelEvent(-1);
  list.appendChild(relCard);

  // Секретные боссы постгейма (только после Акта V)
  const act5Done = Boolean(META && META.profile && META.profile.stats && META.profile.stats.act5_cleared);
  if (act.id === 5 && Array.isArray(CONFIG.secret_bosses) && CONFIG.secret_bosses.length) {
    const secCard = document.createElement("div");
    secCard.dataset.storyJump = "secrets";
    secCard.className = "story-chapter-card";
    secCard.innerHTML = `<div class="story-chapter-head"><strong>ПОСЛЕ ТИТРОВ</strong><span class="rating-chip">${act5Done ? `${CONFIG.secret_bosses.filter(sb => specialCleared.has(sb.id)).length}/${CONFIG.secret_bosses.length}` : "ПОСЛЕ АКТА V"}</span></div>`;
    if (!act5Done) {
      secCard.innerHTML += `<div class="muted" style="margin-top:6px;">Откроются после победы над Супер-Бывшей в Акте V.</div>`;
    } else {
      CONFIG.secret_bosses.forEach((sb) => {
        const done = specialCleared.has(String(sb.id));
        const row = document.createElement("div");
        row.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:8px;";
        row.innerHTML = `<span style="display:flex;align-items:center;gap:8px;">${sb.avatar ? `<img src="${escHtml(sb.avatar)}" onerror="this.src='/game/assets/card_back.jpg'" style="width:32px;height:32px;border-radius:4px;object-fit:cover;" alt="" />` : ""}<span><strong>${escHtml(sb.name)}</strong> <small class="muted">(${escHtml(CONFIG.heroes?.[sb.hero_id]?.name || "Таня")} · ${Number(sb.hp)} HP${done ? " · Пройдено" : ""})</small></span></span><button class="btn-small btn-play" type="button">${done ? "ЕЩЁ РАЗ" : "В БОЙ"}</button>`;
        const bBtn = row.querySelector("button");
        if (bBtn) bBtn.onclick = () => {
          if (typeof window.startSpecialBossBattle === "function") {
            window.startSpecialBossBattle(sb, { secretBossId: sb.id, difficulty: Number(hardmodePick || 0) });
          }
        };
        secCard.appendChild(row);
      });
    }
    list.appendChild(secCard);
  }

  if (act.id === lastAct.id && (act.id !== 5 || act5Done)) {
    const tier = Number(hardmodePick ?? window.HARDMODE_TIER) || 0;
    const ending = (tier >= 5 && story.epilogue_hardcore)
      || (tier >= 1 && story.epilogue_hard)
      || story.epilogue;
    addSimpleCard(ending, "epilogue");
    if (act5Done && story.tg_chats?.afterword?.length) {
      const chat = document.createElement("div");
      chat.className = "story-chapter-card";
      chat.innerHTML = `<div class="story-chapter-head"><strong>ЧАТ · ПОСЛЕ ТИТРОВ</strong></div>${renderTelegramChatHtml(story.tg_chats.afterword)}`;
      list.appendChild(chat);
    }
    const { closed, total } = getCaseProgress();
    if (total > 0 && closed >= total
      && typeof shouldShowArchiveEpilogue === "function"
      && shouldShowArchiveEpilogue()) {
      addSimpleCard(story.epilogue_archive);
    }
  }
  if (newbie && act.id === firstAct.id && acts[1]) {
    const hint = document.createElement("div");
    hint.className = "muted";
    hint.style.marginTop = "8px";
    hint.textContent = `${acts[1].name} откроется после закрытия ${firstAct.name} (этап ${Math.max(...firstAct.stages)}).`;
    list.appendChild(hint);
  }
  renderStoryChapterRail();
}

// --- Хардмод: выбор сложности перед стартом сюжетки (волна D) ---
let hardmodePick = null;

function renderHardmodePicker() {
  const box = $("hardmode-picker");
  if (!box) return;
  const hm = (CONFIG && CONFIG.hardmode) || null;
  if (!hm || !Array.isArray(hm.tiers) || storyTab !== "main") {
    box.classList.add("hidden");
    return;
  }
  const best = hardmodeBestTier();
  const newbie = isStoryNewbie() && storyAct === 1;
  const unlocked = newbie ? 0 : hardmodeUnlockedTier();
  if (hardmodePick === null || hardmodePick > unlocked) hardmodePick = unlocked;
  const pick = Math.max(0, Math.min(unlocked, hardmodePick));
  const row = hardmodeTierRow(pick) || {};
  const ap = (hm.ap || {});
  const visibleTiers = newbie ? [] : hm.tiers || [];
  const route = storyItinerary(storyActById(storyAct));
  const [roman, hero, hook, advice] = ACT_NOTES[storyAct] || [storyAct, "", "", ""];
  const launch = storyAct === 1 ? (newbie ? "К ДОМОФОНУ" : "НОВЫЙ ЗАБЕГ · С НАЧАЛА")
    : `${route.next < 0 ? "Повторить" : "В бой"} · ${route.target?.name || hero}`;
  const chip = (t) => {
    const state = t <= best ? "ПРОЙДЕН" : t <= unlocked ? "ОТКРЫТ" : "ЗАКРЫТ";
    const isPick = t === pick;
    const canPick = t <= unlocked;
    const color = isPick ? "#d8b870" : t <= best ? "#7ce38b" : canPick ? "#c49bff" : "#555";
    return `<button id="hm-tier-${t}" class="btn-small hm-tier-chip" type="button" ${canPick ? "" : "disabled"} style="margin:2px;border:1px solid ${color};color:${color};${canPick ? "" : "opacity:.45;cursor:default;"}">
      ${escHtml(hardmodeTierLabel(t))}<br /><span style="font-size:10px;opacity:.8;">${isPick ? "ВЫБРАНО" : state}</span>
    </button>`;
  };
  const mods = (hm.modifiers || []).filter((m) => Number(m.tier) <= pick);
  box.classList.remove("hidden");
  box.innerHTML = `
    <div class="story-chapter-card act-call">
      <div class="story-chapter-head">
        <strong>АКТ ${roman} · ${escHtml(hero)}</strong>
        <span class="rating-chip">${newbie ? "Первый бой" : escHtml(hardmodeTierLabel(pick))}</span>
      </div>
      <p>${escHtml(hook)}</p>
      <div class="muted">${escHtml(advice)}</div>
      <button id="btn-hardmode-start" class="btn-primary" type="button">${escHtml(launch)}</button>
      ${newbie ? "" : `<div class="act-tuning">
        <div class="story-chapter-head"><strong>СЛОЖНОСТЬ</strong><span class="rating-chip">AP ${ap.cap || 12}</span></div>
        <div class="hm-tier-row">${visibleTiers.map(t => chip(t.tier)).join("")}</div>
        <div class="muted">HP ×${row.hp_mult || 1} · урон ×${row.dmg_mult || 1} · очки ×${row.score_mult || 1}</div>
        ${mods.length ? `<div class="muted">${escHtml(mods.map(m => m.label).join(" · "))}</div>` : ""}
      </div>`}
      ${storyAct === 5 && META?.profile?.stats?.act5_cleared ? '<button type="button" class="btn-secondary" id="act-secrets">После титров · секретные бои</button>' : ""}
    </div>
  `;
  if ($("act-secrets")) $("act-secrets").onclick = () => openCampaignAt(5, "secrets");
  visibleTiers.forEach((t) => {
    const btn = $(`hm-tier-${t.tier}`);
    if (btn && t.tier <= unlocked) {
      btn.onclick = () => {
        sfx("click");
        hardmodePick = t.tier;
        renderHardmodePicker();
      };
    }
  });
  const startBtn = $("btn-hardmode-start");
  if (startBtn) {
    startBtn.onclick = () => {
      window.GameSFX.click();
      startStoryRunAtTier(pick, storyAct);
    };
  }
}

function renderStoryLine() {
  if (!storyQueue || !storyQueue.lines.length) {
    closeStoryModal(true);
    return;
  }
  clearInterval(storyTypeTimer);
  storyTypeTimer = null;
  const ln = storyQueue.lines[storyQueue.idx];
  const total = storyQueue.lines.length;
  const box = document.querySelector("#modal-story .story-box");
  if (box) {
    box.scrollTop = 0;
    box.dataset.act = storyQueue.actKey;
  }
  const playhead = $("story-playhead");
  if (playhead) playhead.style.width = `${100 * (storyQueue.idx + 1) / total}%`;
  const backBtn = $("btn-story-back");
  if (backBtn) backBtn.disabled = storyQueue.idx === 0;
  $("story-stage-tag").textContent = storyQueue.tag || "VHS·94";
  $("story-modal-title").textContent = storyQueue.title || "";
  $("story-progress").textContent = `${storyQueue.idx + 1} / ${total}`;
  const dialogBox = document.querySelector("#modal-story .story-dialog-box");
  const richStage = $("story-rich-stage");
  if (ln && (ln.type === "tg_chat" || ln.type === "comic") && richStage) {
    if (dialogBox) dialogBox.classList.add("hidden");
    richStage.classList.remove("hidden");
    if (ln.type === "tg_chat") {
      richStage.innerHTML = `<div class="tg-chat-window"><div class="tg-chat-header"><strong>Чат компании · Дым'ОК</strong><span>6 участников · онлайн</span></div>${renderTelegramChatHtml(ln.messages || [])}</div>`;
    } else {
      richStage.innerHTML = `<div class="story-comic-panel"><img class="story-comic-img" src="${escHtml(ln.art || "/game/assets/events/comic_dymok_party_1.jpg")}" onerror="this.src='/game/assets/card_back.jpg'" alt="" />${ln.caption ? `<div class="story-comic-caption">${escHtml(ln.caption)}</div>` : ""}</div>`;
    }
  } else {
    if (richStage) { richStage.classList.add("hidden"); richStage.innerHTML = ""; }
    if (dialogBox) dialogBox.classList.remove("hidden");
    $("story-speaker-avatar").src = ln.avatar || "/game/assets/chars/tanya.webp";
    $("story-speaker-name").textContent = ln.speaker || "Таня";
    $("story-speaker-role").textContent = ln.role || "";
    typeStoryText($("story-dialogue-text"), ln.text || "");
  }
  if (ln?.avatar && !prefersReducedMotion()) {
    const portrait = $("story-speaker-avatar");
    portrait.animate?.([{ opacity: 0.3, transform: "translateY(5px)" }, { opacity: 1, transform: "none" }], { duration: 180 });
  }
  const isLast = storyQueue.idx >= total - 1;
  const intent = $("story-intent");
  if (intent) {
    const move = isLast && storyQueue.battleIntro && !storyQueue.intercom
      ? $("boss-intent")?.textContent?.trim() : "";
    intent.textContent = move ? "Первый ход врага · " + move : "";
    intent.classList.toggle("hidden", !move);
  }
  $("btn-story-next").textContent = isLast ? (storyQueue.doneLabel || "В БОЙ!") : "ДАЛЬШЕ →";
}

function openStoryScene(scene, doneLabel = "В БОЙ!", onDone = null) {
  if (!scene || !scene.lines || !scene.lines.length || storySkipAll) {
    if (onDone) onDone();
    return;
  }
  const lines = scene.lines.slice();
  const actKey = (typeof state !== "undefined" && state && state.actId) ? String(state.actId) : "act1";
  const st = CONFIG && CONFIG.story;
  const battleIntro = state?.mode === "story" && typeof screens !== "undefined"
    && screens.battle?.classList.contains("active");
  if (st && typeof window !== "undefined" && (battleIntro || scene.intercom)) {
    window.__shownActExtras = window.__shownActExtras || {};
    // The full group chat and comic remain available in the chronicle.
    if (scene.intercom) window.__shownActExtras[actKey] = true;
    if (!window.__shownActExtras[actKey]) {
      window.__shownActExtras[actKey] = true;
      const tg = st.tg_chats && st.tg_chats[actKey];
      if (Array.isArray(tg) && tg.length) {
        lines.unshift({ type: "tg_chat", messages: tg });
      }
      // Illustration strips are opened explicitly from the Chronicle.
      // In particular the dawn frame must not precede the four-form fight.
    }
  }
  storyQueue = {
    actKey,
    battleIntro,
    intercom: Boolean(scene.intercom),
    tag: scene.tag,
    title: scene.title,
    lines,
    idx: 0,
    doneLabel,
    onDone
  };
  if (battleIntro || scene.intercom) syncMusicMood("story");
  if (scene.intercom) {
    sfx("doorCall");
    $("modal-story").classList.add("intercom");
  }
  renderStoryLine();
  $("modal-story").classList.remove("hidden");
}

function closeStoryModal(triggerCallback = true) {
  if (typeof clearInterval === "function") clearInterval(storyTypeTimer);
  storyTypeTimer = null;
  const modal = $("modal-story");
  if (modal) modal.classList.add("hidden");
  if (storyQueue?.intercom && modal) modal.classList.remove("intercom");
  if (storyQueue?.battleIntro || storyQueue?.intercom) syncMusicMood("battle");
  const cb = storyQueue && storyQueue.onDone;
  storyQueue = null;
  if (triggerCallback && typeof cb === "function") cb();
}

function clearTutSpotlight() {
  if (currentSpotEl) {
    currentSpotEl.classList.remove("tut-pulse-target");
    currentSpotEl = null;
  }
  const ptr = $("tut-pointer");
  if (ptr) ptr.classList.add("hidden");
}

function tutorialHandIndex(run) {
  const ready = (cid, i) => i !== run.lockedCardIdx && !(run.cardCooldowns?.[cid] > 0)
    && getCardCost(getCardView(cid)) <= run.hero.energy;
  if (run.mode === "story" && run.boss?.id === "creep_vanya_1" && run.boss.block > 0) {
    // Prefer a direct hit. Piercing cards leave the lock intact.
    for (const id of ["idi_v_pen", "chair_pgvgv"]) {
      const index = run.hand.findIndex((cid, i) => cid === id && ready(cid, i));
      if (index >= 0) return index;
    }
  }
  return run.hand.findIndex(ready);
}

function getTutTargetEl(targetKey) {
  if (!screens.battle || !screens.battle.classList.contains("active")) return null;
  if (targetKey === "hand") {
    const hc = $("hand-cards");
    if (!hc) return null;
    if (state && state.hand && CONFIG) {
      const idx = tutorialHandIndex(state);
      if (idx >= 0 && hc.children[idx]) return hc.children[idx];
    }
    return hc.children[0] || hc;
  }
  if (targetKey === "play_btn") return $("btn-play-selected");
  if (targetKey === "boss_intent") return $("boss-intent");
  if (targetKey === "end_turn") return $("btn-end-turn");
  if (targetKey === "allies") return $("allies-col");
  if (targetKey === "rage") return $("hero-rage-wrap");
  return null;
}

function positionTutorialUI() {
  const coach = $("tut-coach");
  const ptr = $("tut-pointer");
  if (!tutActive || !coach || coach.classList.contains("hidden")) return;

  const steps = (typeof getActiveTutorialSteps === "function" ? getActiveTutorialSteps() : (CONFIG && CONFIG.tutorial)) || [];
  const st = steps[tutStepIdx];
  if (!st) return;

  const modalAlly = $("modal-ally");
  const allyOpen = modalAlly && !modalAlly.classList.contains("hidden");
  const storyModal = $("modal-story");
  const storyOpen = storyModal && !storyModal.classList.contains("hidden");
  if (allyOpen || storyOpen) {
    clearTutSpotlight();
    return;
  }

  clearTutSpotlight();
  const targetEl = getTutTargetEl(st.target);
  if (!targetEl) return;

  targetEl.classList.add("tut-pulse-target");
  currentSpotEl = targetEl;

  if (ptr && typeof targetEl.getBoundingClientRect === "function") {
    const r = targetEl.getBoundingClientRect();
    if (r && (r.width > 0 || r.height > 0)) {
      const vw = window.innerWidth || 420;
      const vh = window.innerHeight || 740;
      const pointAbove = st.target === "hand" || st.target === "play_btn" || st.target === "end_turn";
      const arrowEl = $("tut-pointer-arrow");
      const labelEl = $("tut-pointer-label");
      if (arrowEl) arrowEl.textContent = pointAbove ? "▼" : "▲";
      if (labelEl) labelEl.textContent = st.pointer || "СЮДА";
      const cx = Math.max(76, Math.min(vw - 76, r.left + r.width / 2));
      const topPx = pointAbove ? Math.max(54, r.top - 32) : Math.min(vh - 38, r.bottom + 6);
      ptr.style.left = `${Math.round(cx)}px`;
      ptr.style.top = `${Math.round(topPx)}px`;
      ptr.classList.remove("hidden");
    }
  }
}

const RAID_TUTORIAL_STEPS = [
  {
    id: "raid_intro",
    mode: "ack",
    target: "boss_intent",
    pos: "bottom",
    pointer: "МИРОВОЙ РЕЙД / АРХИВ",
    title: "ШАГ 1/4 · КЕНТЫ И ФАЗЫ",
    icons: [{ icon: "sword", label: "Кенты" }, { icon: "shield", label: "5 фаз босса" }],
    body: "В мировом ивенте «Соня Сплетница» (5 000 000 HP, общий пул чата) и в Архиве Созвон-Босса сначала идут 4–5 кентов, а затем босс меняет фазу каждые 20% HP — с новой механикой и артом!",
    tip: "Тапни по портрету босса, чтобы посмотреть его текущие механики."
  },
  {
    id: "raid_roulette",
    mode: "ack",
    target: "hand",
    pos: "top",
    pointer: "РУЛЕТКА И ПРЕДМЕТЫ",
    title: "ШАГ 2/4 · РУЛЕТКА БОНУСОВ И ПРЕДМЕТЫ",
    icons: [{ icon: "energy", label: "Рулетка" }, { icon: "rage", label: "Предметы" }],
    body: "За победу над каждым кентом открывается награда: выбери 1 из 3 предметов или покрути рулетку усилений! Статы, предметы и прокачка карт сохраняются в профиле.",
    tip: "Все активные статы и предметы можно посмотреть по кнопке «Мои бонусы»."
  },
  {
    id: "raid_artem",
    mode: "ack",
    target: "allies",
    pos: "bottom",
    pointer: "ГЕРОЙ РЕЙДА",
    title: "ШАГ 3/4 · АРТЁМ, ПОХУИЗМ И СОХРАНЕНИЕ В СОЛО",
    icons: [{ avatar: "/game/assets/chars/artem_hero.webp", label: "Артём" }, { icon: "shield", label: "Сейв" }],
    body: "В рейде Сони гость доступен бесплатно всем участникам, а в Архиве Созвон-Босса прогресс сохраняется после каждого кента и фазы — можно выйти и продолжить позже!",
    tip: "В мировой зачёт Сони идёт твой лучший урон за сутки (UTC+7)."
  },
  {
    id: "raid_ult5",
    mode: "ack",
    target: "rage",
    pos: "bottom",
    pointer: "ФИНАЛЬНАЯ 5-Я ФАЗА",
    title: "ШАГ 4/4 · УЛЬТА В 5-Й ФАЗЕ И НАГРАДЫ",
    icons: [{ icon: "rage", label: "Ульта ×1.5" }, { icon: "poop", label: "Топ-3 Косметика" }],
    body: "В 5-й фазе Сони Ульта «МНЕ СУПЕР ПОХУЙ» бьёт ×1.5 и станит! По итогам ивента Топ-1 и Топ-3 рейтинга получают эксклюзивные рамки, титулы, рубашку и крит-VFX.",
    tip: "Удачи в бою! Нажми «ДОБИВАЙ!», чтобы закрыть подсказку."
  }
];

function getActiveTutorialSteps() {
  if (state && state.mode === "raid") return RAID_TUTORIAL_STEPS;
  return (CONFIG && CONFIG.tutorial) || [];
}

function doorLesson(id, boss, hero, index) {
  switch (id) {
    case "pick_card":
      return {
        title: "ДОМОФОН · ВЫБЕРИ КАРТУ",
        body: boss.block > 0 ? `Щит двери: ${boss.block}. Разбей его ударом — осколки нанесут ещё 4 урона.` : "Дверь без щита. Теперь можно бить прямо по HP.",
        tip: "Тап — посмотреть карту. Свайп вверх — сразу сыграть."
      };
    case "play_card": {
      if (index == null || !state.hand[index]) return {
        title: "ВЫБЕРИ КАРТУ", body: "Коснись карты в руке.", tip: "Потом нажми «Сыграть»."
      };
      const card = getCardView(state.hand[index]);
      const cost = getCardCost(card);
      const ready = !$("btn-play-selected").disabled;
      let hint = "Жми «Сыграть» или смени карту.";
      if (boss.block > 0) {
        if (card.id === "fact" || card.id === "tarelochnitsa") hint = "Бьёт по HP, щит останется.";
        if (card.id === "idi_v_pen") hint = "Удар по замку и щит для тебя.";
        if (card.id === "chair_pgvgv") hint = "Удар по замку с шансом оглушить.";
      }
      return {
        title: card.displayName || card.name,
        body: card.desc,
        tip: ready ? `ОД: ${hero.energy} − ${cost} = ${hero.energy - cost}. ${hint}` : "Эту карту сейчас не сыграть. Выбери другую."
      };
    }
    case "boss_intent":
      return {
        title: "ЧТО ОН ЗАДУМАЛ?",
        body: $("boss-intent").textContent.trim(),
        tip: `У тебя ${hero.block || 0} щита. Он действует до твоего следующего хода.`
      };
    case "end_turn":
      return {
        title: "ТВОЙ ХОД · " + hero.energy + " ОД",
        body: "Можешь сыграть ещё карты. Когда закончишь, передай ход Душниле.",
        tip: "Неиспользованные ОД сгорят."
      };
    case "call_ally":
      return { title: "ЗВОНОК ДРУГУ", body: "Коснись портрета напарника и выбери приём. Это бесплатно.", tip: "После помощи напарнику нужна передышка." };
    case "rage_ult":
      return { title: "БИЙСКАЯ ЗАКАЛКА", body: `Ярость: ${Math.floor(hero.rage)}%. На 100% откроется бесплатная ульта.`, tip: "Добей Душнилу и забери награду." };
    default: return null;
  }
}

function renderTutorialStep() {
  const steps = getActiveTutorialSteps();
  const inBattle = !!(screens.battle && screens.battle.classList.contains("active"));
  if (!steps.length || !inBattle) {
    closeTutorial(false);
    return;
  }
  if (tutStepIdx < 0) tutStepIdx = 0;
  if (tutStepIdx >= steps.length) tutStepIdx = steps.length - 1;

  const st = steps[tutStepIdx];
  const coach = $("tut-coach");
  if (!coach) return;

  $("tut-step-badge").textContent = `${tutStepIdx + 1}/${steps.length}`;
  const copy = state.mode === "story" && state.boss?.id === "creep_vanya_1"
    ? doorLesson(st.id, state.boss, state.hero, selectedHandIdx) : null;
  coach.classList.toggle("door-lesson", !!copy);
  coach.classList.toggle("door-preview", !!copy && st.id === "play_card");
  $("tut-title").textContent = copy?.title || st.title;
  $("tut-body").textContent = copy?.body || st.body;
  $("tut-tip").textContent = copy?.tip || st.tip || "";

  const iconsBar = $("tut-icons");
  iconsBar.innerHTML = (st.icons || []).map((item) => {
    const pic = item.icon
      ? ico(item.icon, "px-ico-sm")
      : `<img src="${escHtml(item.avatar)}" class="px-ico-sm" style="border:1px solid #d4b97c;" alt="" />`;
    return `<span class="tut-ico-chip">${pic}<span>${escHtml(item.label)}</span></span>`;
  }).join("");

  coach.classList.remove("tut-pos-top", "tut-pos-bottom");
  coach.classList.add(`tut-pos-${st.pos === "bottom" ? "bottom" : "top"}`);

  const nextBtn = $("btn-tut-next");
  const canAllySkip = st.id === "call_ally" && state && Object.values(state.allies || {}).every((al) => al.cd > 0);
  const showNext = st.mode === "ack" || canAllySkip;
  nextBtn.classList.toggle("hidden", !showNext);
  if (showNext) {
    nextBtn.textContent = tutStepIdx >= steps.length - 1 ? "ДОБИВАЙ!" : "ДАЛЬШЕ →";
  }

  coach.classList.remove("hidden");
  positionTutorialUI();
}

function openTutorial(startIdx = 0) {
  const steps = getActiveTutorialSteps();
  if (!steps.length) return;
  if (!screens.battle || !screens.battle.classList.contains("active")) {
    startNewRun(true);
    return;
  }
  tutActive = true;
  tutStepIdx = startIdx;
  trackEvent("tutorial_start", { mode: (state && state.mode) || "story" });
  renderTutorialStep();
}

function advanceTutorial(expectedId) {
  if (!tutActive) return;
  const steps = getActiveTutorialSteps();
  // A successful swipe plays directly, without a preview tap.
  if (expectedId === "play_card" && steps[tutStepIdx]?.id === "pick_card"
      && steps[tutStepIdx + 1]?.id === "play_card") tutStepIdx += 1;
  const cur = steps[tutStepIdx];
  if (!cur || cur.id !== expectedId) return;
  if (tutStepIdx >= steps.length - 1) {
    closeTutorial(true);
    return;
  }
  tutStepIdx += 1;
  renderTutorialStep();
}

function closeTutorial(markSeen = true) {
  const wasActive = tutActive;
  tutActive = false;
  if (markSeen) {
    if (wasActive) trackEvent("tutorial_finish", { mode: (state && state.mode) || "story" });
    markTutorialSeen();
  }
  clearTutSpotlight();
  const coach = $("tut-coach");
  if (coach) coach.classList.add("hidden");
}

function describeEnemyMove(m, enemy) {
  const atkBonus = (enemy && enemy.atkBonus) || 0;
  const rawDmg = (m.dmg || 0) + atkBonus;
  const dmg = enemy && enemy === state?.boss && m.dmg > 0
    ? estimateIncoming(enemy, state.hero, m).hit
    : Math.max(0, enemy?.weakTurns > 0 ? Math.round(rawDmg * 0.65) : rawDmg);
  switch (m.type) {
    case "attack": return `${dmg} урона`;
    case "heavy": return `${dmg} урона, тяжёлый удар`;
    case "multi_attack":
    case "multi": return `${dmg} × ${m.hits || 2} = ${dmg * (m.hits || 2)} урона`;
    case "buff": return `${dmg} урона и +${m.block} Щита себе`;
    case "buff_atk": return `${dmg} урона и +${m.atk_up} АТК до конца боя`;
    case "poison": return `${dmg} урона и +${m.poison} Яда` + (m.id === "chips" || m.id === "crunch_mic" ? " (лечение −50%!)" : "");
    case "burn": return `+${m.block || 0} Щита, ${dmg} урона и Духота −${m.burn} HP/ход`;
    case "lock": return `${dmg} урона и блокирует случайную карту на 1 ход`;
    case "evade": return `+${m.block} Щита, ${dmg} урона и Уклонение (−40% от прямых атак)`;
    case "pierce_attack":
    case "pierce": return `${dmg} урона СКВОЗЬ половину Щита`;
    case "steal_card": return `${dmg} урона, лечится на +10 HP и забирает 1 карту на след. ход`;
    case "debuff_vuln":
    case "vulnerable": return `${dmg} урона и Слухи (+35% урона по герою)`;
    case "drain": return `${dmg} урона, враг лечится на +${m.heal} HP`;
    case "attack_tax":
    case "tax": return `${dmg} урона и следующая карта +${m.tax || 1} ОД`;
    case "attack_energy_drain":
    case "choke": return `${dmg} урона и −${m.drain || 1} ОД в следующем ходу`;
    case "lightning": return `Удар сквозь щит. Количество щита прибавляется к силе молнии.`;
    case "steal_block_hit": return `Крадёт половину щита и наносит ${dmg} урона`;
    case "lock_ally_cd": return `${dmg} урона, кенты недоступны на ${m.turns || 2} хода`;
    case "buff_cheat": return `+${m.block} Щита и ${dmg} урона сквозь половину Щита`;
    case "attack_self": return `${dmg} урона (сам теряет ${m.self_dmg} HP)`;
    case "attack_discard": return `${dmg} урона и +6% Ярости герою`;
    default: return `${dmg} урона`;
  }
}

function openEnemyModal(enemy, overrideStage = null, isCreepFlag = null) {
  if (!enemy) return;
  const isCr = isCreepFlag !== null ? isCreepFlag : !!enemy.isCreep;
  const stageNum = overrideStage || enemy.stage || "?";
  $("enemy-modal-tag").textContent = ((state && state.mode === "raid") || enemy.isRaidBoss || enemy.isRaidKent)
    ? ((enemy.isKent || enemy.isRaidKent) ? "КЕНТ БОССА" : `РЕЙД · ФАЗА ${enemy.phaseNum || 1}/5`)
    : (isCr
      ? `ШЕСТЁРКА ЭТАПА ${stageNum}`
      : `БОСС · ${enemy.rating}/10 · ЭТАП ${stageNum}/${(CONFIG && CONFIG.bosses) ? CONFIG.bosses.length : 12}`);
  $("enemy-modal-avatar").src = enemy.avatar || "/game/assets/card_back.jpg";
  $("enemy-modal-name").textContent = enemy.name || "Враг";
  $("enemy-modal-sub").textContent = enemy.subtitle || "";
  $("enemy-modal-hp").textContent = enemy.hp !== undefined
    ? `HP: ${Math.max(0, Math.round(Number(enemy.hp) || 0))} / ${Math.max(1, Math.round(Number(enemy.max_hp) || 1))}${enemy.block ? ` · Щит: ${Math.max(0, Math.round(Number(enemy.block) || 0))}` : ""}`
    : `Макс. HP: ${Math.max(1, Math.round(Number(enemy.max_hp) || 1))}`;
  $("enemy-modal-trait").textContent = enemy.trait || "Коварный противник у подъезда.";
  $("enemy-modal-intro").textContent = enemy.intro || "";
  const caseBox = $("enemy-modal-case");
  if (caseBox) {
    const storyBoss = state && state.mode === "story" && !isCr && Number(enemy.stage) > 0;
    if (storyBoss && caseFile(enemy.stage)) {
      caseBox.innerHTML = renderCaseBlock(Number(enemy.stage));
      caseBox.classList.remove("hidden");
    } else {
      caseBox.innerHTML = "";
      caseBox.classList.add("hidden");
    }
  }

  const movesList = $("enemy-modal-moves");
  movesList.innerHTML = "";
  if (enemy === state?.boss && $("boss-intent").title) {
    const now = document.createElement("div");
    now.className = "intent-recap";
    now.textContent = $("boss-intent").title;
    movesList.appendChild(now);
  }
  (enemy.moves || []).forEach((m) => {
    const row = document.createElement("div");
    const isNext = !enemy.stunned && !(enemy === state?.boss && state.hero.skipEnemyTurn)
      && (enemy.nextMove === m || !!(m.id && m.id === enemy.nextMove?.id));
    row.className = `enemy-move-row ${isNext ? "is-next" : ""}`;
    const nextMark = isNext ? " [СЛЕДУЮЩИЙ ХОД]" : "";
    row.innerHTML = `<strong>${escHtml(m.name)}${nextMark}</strong>: ${escHtml(describeEnemyMove(m, enemy))}`;
    movesList.appendChild(row);
  });

    const p2 = enemy.phase2Cfg || (typeof enemy.phase2 === "object" ? enemy.phase2 : null);
  if (p2) {
    const p2Row = document.createElement("div");
    p2Row.className = "enemy-move-row enemy-phase2-row";
    const pct = Math.round((p2.threshold || 0.5) * 100);
    const p2Art = p2.art ? `<img src="${escHtml(p2.art)}" onerror="this.style.display='none'" style="width:42px;height:42px;border-radius:4px;object-fit:cover;float:right;margin-left:8px;border:1px solid #ff5744;" alt="" />` : "";
    p2Row.innerHTML = `${p2Art}<strong>ФАЗА 2 (&lt;=${pct}% HP · ${escHtml(p2.title || "ЯРОСТЬ")})</strong>: ${escHtml(p2.desc || "")}`;
    movesList.appendChild(p2Row);
    if (p2.extra_move && !(enemy.moves || []).some((m) => m.id === p2.extra_move.id)) {
      const em = p2.extra_move;
      const emRow = document.createElement("div");
      emRow.className = "enemy-move-row";
      emRow.innerHTML = `<strong>[ФАЗА 2] ${escHtml(em.name)}</strong>: ${escHtml(describeEnemyMove(em, enemy))}`;
      movesList.appendChild(emRow);
    }
  } else {
    if (enemy.antistun) {
      const asRow = document.createElement("div");
      asRow.className = "enemy-move-row enemy-phase2-row";
      asRow.innerHTML = `<strong>АНТИ-СТАН</strong>: После оглушения получает 1 ход невосприимчивости к новому стану.`;
      movesList.appendChild(asRow);
    }
    if (Array.isArray(enemy.mechanics) && enemy.mechanics.length) {
      enemy.mechanics.forEach((mc) => {
        const mRow = document.createElement("div");
        mRow.className = "enemy-move-row enemy-phase2-row";
        mRow.innerHTML = `<strong>МЕХАНИКА ФАЗЫ (${escHtml(mc.label || "")})</strong>: ${escHtml(mc.desc || "")}`;
        movesList.appendChild(mRow);
      });
    } else if (enemy.mechanic) {
      const mRow = document.createElement("div");
      mRow.className = "enemy-move-row enemy-phase2-row";
      mRow.innerHTML = `<strong>ОСОБАЯ МЕХАНИКА (${escHtml(enemy.mechanic.label || "")})</strong>: ${escHtml(enemy.mechanic.desc || "")}`;
      movesList.appendChild(mRow);
    }
  }

  $("modal-enemy").classList.remove("hidden");
}

let dossierTab = "main";
let dossierActFilter = "all";

// Case files are derived from server-side story_stage_seen / story_stage_clears.
// No extra table: the dossier is a readable layer over already-earned progress.
const CASE_FILES = {
  1: {
    title: "Дело №1 · Душнила у домофона",
    clue_seen: "Ваня требовал объяснений даже от закрытой двери. Дверь объяснений не давала.",
    clue_clear: "Стул вернулся в ПГВГВ, а печать «закрыт навсегда» высохла быстрее его извинений.",
  },
  2: {
    title: "Дело №2 · Пятнадцать секунд",
    clue_seen: "Вова утверждал, что отношения — это спринт. Секундомер подтвердил: дистанция короткая.",
    clue_clear: "Секундомер сдох на втором толчке. Вова остался свободен. Очень пунктуально.",
  },
  3: {
    title: "Дело №3 · Гаражный кредит",
    clue_seen: "Егор вложил фотоаппарат в «творческую переработку активов». Отчётность не сохранилась.",
    clue_clear: "Кредит не вернулся, механиком он не стал. Зато у Жени выпали три семёрки.",
  },
  4: {
    title: "Дело №4 · Временный жилец",
    clue_seen: "В запеканке нашли крошку. Крошка утверждала, что она — пицца. Денис подтвердил.",
    clue_clear: "Вентилятор изъят, сохранения в архиве. Клавиатура всё ещё хрустит при наборе.",
  },
  5: {
    title: "Дело №5 · Три километра",
    clue_seen: "Первый Бывший называл расстояние чувством. Чувство жило в том же дворе и отвечало сердечками в три ночи.",
    clue_clear: "Три километра, два сердечка, один закрытый реестр. Штраф списан вместе с понтами.",
  },
  6: {
    title: "Дело №6 · Народный информатор",
    clue_seen: "Толя сохранял переписку «для истории». История почему-то знала только его версию.",
    clue_clear: "Протокол сдал сам информатор. Бабки у подъезда хлопали стоя. Бита отдыхала.",
  },
  7: {
    title: "Дело №7 · Дверной вопрос",
    clue_seen: "Второй Бывший громко хлопнул дверью и назвал это силой. Петли назвали это сантехникой.",
    clue_clear: "Дверь отправилась в коллекцию Жени. Вход — только по кассете.",
  },
  8: {
    title: "Дело №8 · Турникет 10/10",
    clue_seen: "Никита обещал вернуться. Турникет запомнил его лицо и заранее открыл кредитную линию.",
    clue_clear: "Кредит не одобрен, 10/10 по шкале грубияна вычтено. Турникет выдохнул.",
  },
  9: {
    title: "Дело №9 · Один билет, два рейса",
    clue_seen: "Кидала взял кредит «на нас». В билете было два рейса и ни одного пассажира.",
    clue_clear: "Счёт закрыт с процентами. Командировочные, Лиза, не возвращаются.",
  },
  10: {
    title: "Дело №10 · Плоскогубцы",
    clue_seen: "Алёна не хотела отношений, но хотела плоскогубцы. Инструмент был единственным честным участником.",
    clue_clear: "Плоскогубцы вернулись и теперь крутят барабан у Жени. Джекпот без эмоциональной аренды.",
  },
  11: {
    title: "Дело №11 · Третий возврат",
    clue_seen: "Арина называла возвраты инвестицией. Банкомат с чувствами уже стёр кнопки.",
    clue_clear: "Третий возврат не прошёл. Портфель пуст, турникет закрыт, проценты списаны.",
  },
  12: {
    title: "Дело №12 · Архив на 50 гигабайт",
    clue_seen: "Бывшая, с которой пять лет, хранила смех, фотографии и телевизор по чеку. Архив был её единственной собственностью.",
    clue_clear: "Хор выключен, микрофон забран, кассета перемотана. Пять лет закрыты без права перезаписи.",
  },
};

function caseFile(stage) {
  return CASE_FILES[Number(stage)] || null;
}

function caseStatus(progress) {
  if (!progress) return { label: "НЕ ОТКРЫТО", cls: "is-locked" };
  if (progress.closed) return { label: "ДЕЛО ЗАКРЫТО", cls: "is-closed" };
  if (progress.seen) return { label: "УЛИКА 1/2", cls: "is-open" };
  return { label: "НЕ ОТКРЫТО", cls: "is-locked" };
}

function getCaseProgress() {
  const metaStats = (META && META.profile && META.profile.stats) || {};
  const playerStats = (typeof PLAYER !== "undefined" && PLAYER && PLAYER.stats) || {};
  const seen = { ...(metaStats.story_stage_seen || {}), ...(playerStats.story_stage_seen || {}) };
  const clears = { ...(metaStats.story_stage_clears || {}), ...(playerStats.story_stage_clears || {}) };
  const rows = [];
  const byStage = new Map();
  const addRow = (stage, boss) => {
    const n = Number(stage);
    if (!Number.isInteger(n) || n <= 0 || byStage.has(n)) return;
    const clue = caseFile(n);
    const chapterId = boss
      ? chapterRuntimeId(boss)
      : (campaignProgressChapter(n)?.chapter_id || `chapter_${n}`);
    const campaignChapter = campaignProgressChapter(n, chapterId);
    const row = {
      stage: n,
      chapterId,
      title: clue ? clue.title : (boss && boss.name) || `Этап ${n}`,
      clueSeen: clue ? clue.clue_seen : "",
      clueClear: clue ? clue.clue_clear : "",
      hasCase: Boolean(clue),
      seen: Boolean(Number(seen[n])),
      closed: Boolean(Number(clears[n])) || Boolean(campaignChapter && campaignChapter.cleared),
    };
    byStage.set(n, row);
    rows.push(row);
  };
  (CONFIG && CONFIG.bosses ? CONFIG.bosses : []).forEach((boss) => addRow(boss && boss.stage, boss));
  // Legacy saves may hold stages that are no longer in CONFIG.bosses; keep their case files.
  Object.keys({ ...seen, ...clears }).forEach((stage) => addRow(stage, null));
  const campaign = (META && META.campaign) || null;
  (campaign && Array.isArray(campaign.acts) ? campaign.acts : []).forEach((act) => {
    (act.chapters || []).forEach((chapter) => addRow(chapter.stage, null));
  });
  const specialClears = metaStats.special_boss_clears || {};
  const specialCampaignBosses = [
    ...((CONFIG && CONFIG.act2_liza_bosses) || []),
    ...((CONFIG && CONFIG.act3_rita_bosses) || []),
    ...((CONFIG && CONFIG.act4_bosses) || []),
    ...((CONFIG && CONFIG.act5_super_ex) ? [CONFIG.act5_super_ex] : []),
  ];
  specialCampaignBosses.forEach((sb, idx) => {
    if (!sb || !sb.id || !sb.name) return;
    const isClosed = Boolean(Number(specialClears[sb.id]) > 0);
    rows.push({
      stage: 100 + idx,
      chapterId: `chapter_${sb.id}`,
      title: sb.name,
      clueSeen: sb.subtitle || sb.trait || "",
      clueClear: sb.bio || sb.subtitle || "",
      hasCase: true,
      seen: isClosed,
      closed: isClosed,
    });
  });
  const cases = rows.filter((row) => row.hasCase);
  const closed = cases.filter((row) => row.closed).length;
  const seenCount = cases.filter((row) => row.seen || row.closed).length;
  const evidence = cases.reduce((sum, row) => sum + (row.closed ? 2 : row.seen ? 1 : 0), 0);
  return { rows, total: cases.length, closed, seenCount, evidence };
}

function announceCaseClosure(stage) {
  const file = caseFile(stage);
  if (!file) return false;
  const row = getCaseProgress().rows.find((r) => r.stage === Number(stage));
  if (!row || row.closed) return false;
  if (typeof logMsg === "function") logMsg(`ДЕЛО №${stage} ЗАКРЫТО · улика 2/2: ${file.clue_clear}`);
  if (typeof spawnFloat === "function") spawnFloat("boss-float-layer", `ДЕЛО №${stage} ЗАКРЫТО`, "crit");
  if (typeof trackEvent === "function") trackEvent("case_closed", { stage: Number(stage) });
  return true;
}

function archiveEpilogueKey() {
  const uid = (typeof PLAYER !== "undefined" && PLAYER && PLAYER.user_id) || "guest";
  return `tanya_archive_epilogue_seen_${uid}`;
}

function shouldShowArchiveEpilogue() {
  try {
    return localStorage.getItem(archiveEpilogueKey()) !== "1";
  } catch (_) {
    return true;
  }
}

function markArchiveEpilogueSeen() {
  try {
    localStorage.setItem(archiveEpilogueKey(), "1");
  } catch (_) {}
}

function getArchiveBonuses() {
  const { closed, evidence } = getCaseProgress();
  return {
    closed,
    hp: Math.min(24, closed * 2),
    block: closed >= 6 ? 2 : 0,
    energy: closed >= 9 ? 1 : 0,
    // Evidence is also a small, permanent crit layer: every 4 clues = +1%.
    crit: Math.min(0.06, Math.floor(evidence / 4) * 0.01),
  };
}

function renderCaseArchiveCard() {
  const progress = getCaseProgress();
  const archive = getArchiveBonuses();
  const total = progress.total;
  const evidenceMax = total * 2;
  const critPct = Math.round(archive.crit * 100);
  const bonus = [
    archive.hp ? `+${archive.hp} HP` : "",
    archive.block ? `+${archive.block} стартового щита` : "",
    archive.energy ? "+1 ОД на старте" : "",
    critPct ? `+${critPct}% крита` : "",
  ].filter(Boolean).join(" · ") || "Пока без бонусов — закрой первое дело.";
  return `
    <div class="dossier-item case-archive-card">
      <div class="dossier-meta">
        <div><strong>ДЕЛО ВСЕЙ ЖИЗНИ</strong><span class="rating-chip">${archive.closed}/${total}</span></div>
        <div style="color:#d8b870;margin:2px 0;">Улик: ${progress.evidence}/${evidenceMax} · Закрыто: ${archive.closed}/${total}</div>
        <div class="muted">${bonus}. Каждые 4 улики дают +1% крита. Дело закрывается после победы над боссом этапа; улики видны ниже.</div>
      </div>
    </div>`;
}

function renderCaseBlock(stage) {
  const progress = getCaseProgress().rows.find((row) => row.stage === Number(stage));
  if (!progress) return "";
  if (!progress.hasCase) {
    return `
    <div class="case-file is-locked">
      <div class="case-file-head"><strong>${escHtml(progress.title)}</strong><span class="case-status">КОНТЕНТ НЕ ДОБАВЛЕН</span></div>
      <div class="case-clue muted">Глава есть в кампании, но текст дела и улики ещё не добавлены.</div>
    </div>`;
  }
  const status = caseStatus(progress);
  return `
    <div class="case-file ${status.cls}">
      <div class="case-file-head"><strong>${escHtml(progress.title)}</strong><span class="case-status">${status.label}</span></div>
      ${progress.seen || progress.closed ? `<div class="case-clue"><b>Улика 1.</b> ${escHtml(progress.clueSeen)}</div>` : `<div class="case-clue muted">Встреться с боссом, чтобы открыть первую улику.</div>`}
      ${progress.closed ? `<div class="case-clue"><b>Улика 2.</b> ${escHtml(progress.clueClear)}</div>` : `<div class="case-clue muted">Закрой дело победой, чтобы получить вторую улику и архивный бонус.</div>`}
    </div>`;
}

function renderDossier() {
  if (!CONFIG) return;
  const list = $("dossier-list");
  if (!list) return;
  document.querySelectorAll("#dossier-tabs .db-filter-btn").forEach((tb) => {
    const selected = tb.dataset.dossierTab === dossierTab;
    tb.classList.toggle("active", selected);
    tb.setAttribute("aria-selected", selected ? "true" : "false");
  });
  list.innerHTML = "";
  if (dossierTab === "heroes") {
    const mc = (CONFIG && CONFIG.meta_config) || {};
    const roster = Array.isArray(mc.hero_roster) && mc.hero_roster.length
      ? mc.hero_roster
      : Object.values((CONFIG && CONFIG.heroes) || {});
    const unlocked = new Set((META && META.profile && META.profile.unlocked_heroes) || ["tanya"]);
    const activeHero = (META && META.profile && META.profile.active_hero) || "tanya";
    const unlockHints = {
      liza: "Откроется после Акта I",
      rita: "Откроется после Акта II",
      jenya: "Откроется после Акта III",
      artem: "Откроется в Акте IV или в Магазине",
      ruslan: "Откроется в Акте IV или в Магазине",
    };
    list.innerHTML = `<div class="muted" style="margin-bottom:8px;">Главные герои кампании. Разблокированные герои доступны как основной боец или напарник.</div>` +
      roster.map((h) => {
        const hDef = (CONFIG && CONFIG.heroes && CONFIG.heroes[h.id]) || h || {};
        const isUnl = unlocked.has(h.id);
        const isAct = h.id === activeHero;
        const passive = hDef.passive || {};
        const ult = hDef.ult || {};
        const uCards = (hDef.unique_cards || []).map((c) => c.name).filter(Boolean).join(", ");
        const ava = h.avatar || hDef.avatar || "/game/assets/chars/tanya.webp";
        const badge = isAct
          ? `<span class="meta-chip meta-chip-lv">АКТИВЕН</span>`
          : isUnl
            ? `<button class="btn-small btn-dossier-select-hero" data-hid="${escHtml(h.id)}" type="button">ВЫБРАТЬ</button>`
            : `<span class="meta-chip">🔒 ЗАКРЫТ</span>`;
        return `<div class="dossier-hero-card ${isUnl ? "is-unlocked" : "is-locked"} ${isAct ? "is-active-hero" : ""}">
          <img class="dossier-hero-ava" src="${escHtml(ava)}" onerror="this.src='/game/assets/chars/tanya.webp'" alt="${escHtml(h.name || hDef.name || "")}" />
          <div class="dossier-hero-body">
            <div class="dossier-hero-head">
              <div>
                <strong>${escHtml(h.name || hDef.name || h.id)}</strong>
                <div class="dossier-hero-role">${escHtml(h.role || hDef.role || "")}${hDef.max_hp ? ` · ${hDef.max_hp} HP` : ""}</div>
              </div>
              ${badge}
            </div>
            ${hDef.bio ? `<div class="muted dossier-hero-line">${escHtml(hDef.bio)}</div>` : ""}
            ${passive.desc ? `<div class="dossier-hero-line"><b>Пассивка${passive.name ? ` «${escHtml(passive.name)}»` : ""}:</b> ${escHtml(passive.desc)}</div>` : ""}
            ${ult.name ? `<div class="dossier-hero-line"><b>Ульта «${escHtml(ult.name)}»:</b> ${escHtml(ult.desc || "")}</div>` : ""}
            ${uCards ? `<div class="muted dossier-hero-line"><b>Фирменные карты:</b> ${escHtml(uCards)}</div>` : ""}
            ${!isUnl ? `<div class="dossier-hero-lock">${escHtml(h.unlock_hint || unlockHints[h.id] || "Откроется по ходу кампании")}</div>` : ""}
          </div>
        </div>`;
      }).join("");
    list.querySelectorAll(".btn-dossier-select-hero").forEach((btn) => {
      btn.onclick = async () => {
        const hid = btn.dataset.hid;
        if (!hid || btn.disabled || typeof metaApiPost !== "function") return;
        btn.disabled = true;
        const allies = typeof getActiveAllies === "function" ? getActiveAllies(hid) : ["liza", "rita"].filter((x) => x !== hid);
        const res = await metaApiPost("/api/game/meta/loadout", { hero_id: hid, allies });
        btn.disabled = false;
        if (!res.ok) return showToast(res.error || "Не удалось выбрать героя", "error");
        META.profile = res.profile;
        sfx("ally");
        showToast(`Активный герой: ${(CONFIG?.heroes?.[hid]?.name) || hid}`, "stamp");
        renderDossier();
        if (typeof renderMenuProfile === "function") renderMenuProfile();
      };
    });
    return;
  }
  if (dossierTab === "main") {
    list.insertAdjacentHTML("beforeend", renderCaseArchiveCard());
    const secretClears = (META && META.profile && META.profile.stats && META.profile.stats.secret_boss_clears) || {};
    const hasSecretClear = (CONFIG.secret_bosses || []).some((sb) => sb && Number(secretClears[sb.id]) > 0);
    const actFilters = [
      ["all", "Все"],
      ["act1", "Акт I"],
      ["act2", "Акт II"],
      ["act3", "Акт III"],
      ["act4", "Акт IV"],
      ["act5", "Акт V"],
      ...(hasSecretClear ? [["secret", "Секретные"]] : []),
    ];
    const filterBar = document.createElement("div");
    filterBar.className = "dossier-act-filters";
    filterBar.style.cssText = "display:flex;gap:6px;flex-wrap:wrap;margin:8px 0;";
    actFilters.forEach(([key, label]) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `db-filter-btn${dossierActFilter === key ? " active" : ""}`;
      btn.textContent = label;
      btn.onclick = () => {
        dossierActFilter = key;
        renderDossier();
      };
      filterBar.appendChild(btn);
    });
    list.appendChild(filterBar);
  }
  if ((dossierTab === "raid" || dossierTab === "archive")) {
    const rev = dossierTab === "archive"
      ? ((CONFIG.raid_events || []).find((e) => e.id === "vlad_husband") || null)
      : CONFIG.raid_event;
    if (!rev) {
      list.innerHTML = `<div class="muted">Данные ивента не найдены.</div>`;
      return;
    }
    const boss = rev.boss;
    const maxHpDefault = (rev.solo_config && rev.solo_config.hp) || (RAID_STATE && RAID_STATE.max_hp) || 5000000;
    const bossLabel = boss.name;
    if (boss) {
      const phases = boss.phases || [];
      const p0 = phases[0] || {};
      const bossDiv = document.createElement("div");
      bossDiv.className = "dossier-item clickable";
      bossDiv.innerHTML = `
        <img src="${escHtml(boss.art || boss.avatar || "/game/assets/card_back.jpg")}" onerror="this.src='/game/assets/card_back.jpg'" alt="${escHtml(boss.name)}" />
        <div class="dossier-meta">
          <div><strong>${escHtml(bossLabel)}</strong><span class="rating-chip">${boss.rating || 20}/10</span></div>
          <div style="color:#d8b870;margin:2px 0;">${escHtml(boss.rating_label || "Босс ивента")} · 5 фаз (${maxHpDefault.toLocaleString("ru-RU")} HP)</div>
          <div class="muted">${escHtml(boss.bio || "")}</div>
        </div>
      `;
      const mkPhaseEnemy = (ph) => ({
        id: boss.id,
        name: boss.name,
        rating: boss.rating || 20,
        isRaidBoss: true,
        phaseNum: ph.phase || 1,
        avatar: ph.art || boss.art,
        subtitle: ph.name,
        max_hp: (RAID_STATE && RAID_STATE.max_hp) || 500000,
        trait: boss.bio,
        intro: (ph.barks && ph.barks.length) ? `Реплики: «${ph.barks.join("» · «")}»` : "",
        moves: ph.moves || [],
        antistun: !!boss.antistun,
        mechanics: ph.mechanics || [],
      });
      bossDiv.onclick = () => {
        window.GameSFX.click();
        openEnemyModal(mkPhaseEnemy(p0), 1, false);
      };
      if (phases.length) {
        const meta = bossDiv.children[1] || bossDiv;
        const phRow = document.createElement("div");
        phRow.className = "dossier-creeps-row";
        phases.forEach((ph) => {
          const btn = document.createElement("button");
          btn.className = "dossier-creep-btn";
          btn.innerHTML = `<img src="${escHtml(ph.art || boss.art)}" alt="Фаза ${ph.phase}" /><span>Фаза ${ph.phase} (${ph.max_pct}%-${ph.min_pct}%)</span>`;
          btn.onclick = (e) => {
            if (e && e.stopPropagation) e.stopPropagation();
            window.GameSFX.click();
            openEnemyModal(mkPhaseEnemy(ph), ph.phase, false);
          };
          phRow.appendChild(btn);
        });
        meta.appendChild(phRow);
      }
      list.appendChild(bossDiv);
    }

    (rev.kents || []).forEach((k, idx) => {
      const kEnemy = {
        id: k.id,
        name: k.name,
        rating: k.rating,
        isKent: true,
        isRaidKent: true,
        avatar: k.art,
        subtitle: `${k.rating_label} · Кент ${boss.name}`,
        max_hp: k.max_hp,
        trait: k.desc,
        intro: (k.barks && k.barks.length) ? `Фразы: «${k.barks.join("» · «")}»` : "",
        moves: k.moves || [],
        mechanic: { label: "Механика кента", desc: k.mech || "" },
      };
      const kDiv = document.createElement("div");
      kDiv.className = "dossier-item clickable";
      kDiv.innerHTML = `
        <img src="${escHtml(k.art)}" onerror="this.src='/game/assets/card_back.jpg'" alt="${escHtml(k.name)}" />
        <div class="dossier-meta">
          <div><strong>Кент #${idx + 1}. ${escHtml(k.name)}</strong><span class="rating-chip">${escHtml(k.rating_label || `${k.rating}/10`)}</span></div>
          <div style="color:#d8b870;margin:2px 0;">${escHtml(k.mech || "")}</div>
          <div class="muted">${escHtml(k.desc || "")} (HP: ${k.max_hp})</div>
        </div>
      `;
      kDiv.onclick = () => {
        window.GameSFX.click();
        openEnemyModal(kEnemy, 1, true);
      };
      list.appendChild(kDiv);
    });
    return;
  }
  const visibleBosses = CONFIG.bosses.filter((b) => Number(b.stage) <= 8);
  visibleBosses.forEach((b) => {
    const div = document.createElement("div");
    div.className = "dossier-item clickable";
    div.innerHTML = `
      <img src="${b.avatar}" onerror="this.src='/game/assets/card_back.jpg'" alt="${b.name}" />
      <div class="dossier-meta">
        <div><strong>${b.stage}. ${b.name}</strong><span class="rating-chip">${b.rating}/10</span></div>
        <div style="color:#d8b870;margin:2px 0;">${b.subtitle}</div>
        <div class="muted">${b.bio ? `<em>${b.bio}</em><br>` : ""}${b.trait} (HP: ${b.max_hp})</div>
      </div>
    `;
    div.onclick = () => {
      window.GameSFX.click();
      openEnemyModal(b, b.stage, false);
    };
    if (dossierActFilter === "all" || (dossierActFilter === "act1" && Number(b.stage) <= 8) || (dossierActFilter === "act2" && Number(b.stage) > 8)) {
      const extraRow = document.createElement("div");
      extraRow.className = "dossier-creeps-row";
      let hasExtras = false;
      if (b.creeps && b.creeps.length) {
        hasExtras = true;
        b.creeps.forEach((cr) => {
          const btn = document.createElement("button");
          btn.className = "dossier-creep-btn";
          btn.innerHTML = `<img src="${cr.avatar}" alt="${escHtml(cr.name)}" /><span>${escHtml(cr.name)}</span>`;
          btn.onclick = (e) => {
            if (e && e.stopPropagation) e.stopPropagation();
            window.GameSFX.click();
            openEnemyModal(cr, b.stage, true);
          };
          extraRow.appendChild(btn);
        });
      }
      if (b.phase2) {
        hasExtras = true;
        const p2Btn = document.createElement("button");
        p2Btn.className = "dossier-creep-btn";
        p2Btn.type = "button";
        p2Btn.innerHTML = `<img src="${escHtml(b.phase2.art || b.avatar || "/game/assets/card_back.jpg")}" onerror="this.src='/game/assets/card_back.jpg'" alt="Фаза 2" /><span>Фаза 2: ${escHtml(b.phase2.title || "Ярость")}</span>`;
        p2Btn.onclick = (e) => {
          if (e && e.stopPropagation) e.stopPropagation();
          window.GameSFX.click();
          openEnemyModal({
            ...b,
            name: `${b.name} — Фаза 2`,
            avatar: b.phase2.art || b.avatar,
            subtitle: b.phase2.title || "Фаза 2",
            trait: b.phase2.desc || b.trait || "",
          }, b.stage, false);
        };
        extraRow.appendChild(p2Btn);
      }
      const summons = [
        ...(Array.isArray(b.start_summons) ? b.start_summons : []),
        ...(Array.isArray(b.summons) ? b.summons : []),
        ...((b.moves || []).map((m) => m && m.summon).filter(Boolean)),
      ];
      const seenSum = new Set();
      summons.forEach((sm) => {
        if (!sm || !sm.id || seenSum.has(sm.id)) return;
        seenSum.add(sm.id);
        hasExtras = true;
        const sBtn = document.createElement("button");
        sBtn.className = "dossier-creep-btn";
        sBtn.type = "button";
        sBtn.innerHTML = `<img src="${escHtml(sm.art || sm.avatar || "/game/assets/card_back.jpg")}" onerror="this.src='/game/assets/card_back.jpg'" alt="${escHtml(sm.name || "Суммон")}" /><span>Суммон: ${escHtml(sm.name || sm.id)}</span>`;
        sBtn.onclick = (e) => {
          if (e && e.stopPropagation) e.stopPropagation();
          window.GameSFX.click();
          openEnemyModal({
            id: sm.id,
            name: sm.name || sm.id,
            avatar: sm.art || sm.avatar || "/game/assets/card_back.jpg",
            max_hp: Number(sm.max_hp || sm.hp || 20),
            trait: `Призыв · Атака ${Number(sm.atk || 0)}`,
            moves: [],
          }, b.stage, true);
        };
        extraRow.appendChild(sBtn);
      });
      if (hasExtras) {
        const meta = div.children[1] || div;
        meta.appendChild(extraRow);
      }
      const caseBlock = renderCaseBlock(b.stage);
      const meta = div.children[1];
      if (caseBlock && meta && typeof meta.insertAdjacentHTML === "function") {
        meta.insertAdjacentHTML("beforeend", caseBlock);
      }
      list.appendChild(div);
    }
  });
  const secretClearsMap = (META && META.profile && META.profile.stats && META.profile.stats.secret_boss_clears) || {};
  const specialGroups = [
    ["act2", "Акт II · Лиза", CONFIG.act2_liza_bosses || []],
    ["act3", "Акт III · Рита", CONFIG.act3_rita_bosses || []],
    ["act4", "Акт IV · Парни и Общий босс", CONFIG.act4_bosses || []],
    ["act5", "Акт V · Финал шестёрки", CONFIG.act5_super_ex ? [CONFIG.act5_super_ex] : []],
    ["secret", "Постгейм · Секретные боссы", (CONFIG.secret_bosses || []).filter((sb) => sb && Number(secretClearsMap[sb.id]) > 0)],
  ];
  specialGroups.forEach(([actKey, label, group]) => {
    if (dossierActFilter !== "all" && dossierActFilter !== actKey) return;
    group.forEach((sb, idx) => {
      if (!sb || !sb.name) return;
      const p2Text = sb.phase2 ? `Фаза 2 (${Math.round((Number(sb.phase2.hp_pct || 0.5)) * 100)}% HP): ${sb.phase2.title || "Усиление"}${sb.phase2.desc ? ` — ${sb.phase2.desc}` : ""}` : "";
      const mechText = sb.mechanic && (sb.mechanic.label || sb.mechanic.desc) ? `${sb.mechanic.label || "Механика"}${sb.mechanic.desc ? `: ${sb.mechanic.desc}` : ""}` : "";
      const div = document.createElement("div");
      div.className = "dossier-item clickable";
      div.innerHTML = `
        <img src="${escHtml(sb.avatar || "/game/assets/card_back.jpg")}" onerror="this.src='/game/assets/card_back.jpg'" alt="${escHtml(sb.name)}" />
        <div class="dossier-meta">
          <div><strong>${escHtml(sb.name)}</strong><span class="rating-chip">${escHtml(label)}</span></div>
          <div style="color:#d8b870;margin:2px 0;">${escHtml(sb.subtitle || "")}</div>
          ${sb.bio ? `<div class="muted">${escHtml(sb.bio)}</div>` : ""}
          <div class="muted">Герой: ${escHtml(String(sb.hero_id || "Шестёрка").toUpperCase())} · HP: ${Number(sb.hp) || 200}</div>
          ${mechText ? `<div class="muted">${escHtml(mechText)}</div>` : ""}
          ${p2Text ? `<div class="muted">${escHtml(p2Text)}</div>` : ""}
        </div>
      `;
      {
        const meta = div.querySelector(".dossier-meta");
        const phRow = document.createElement("div");
        phRow.className = "dossier-creeps-row";
        let hasExtras = false;
        if (sb.phase2) {
          hasExtras = true;
          const p2Btn = document.createElement("button");
          p2Btn.className = "dossier-creep-btn";
          p2Btn.type = "button";
          p2Btn.innerHTML = `<img src="${escHtml(sb.phase2.art || sb.avatar || "/game/assets/card_back.jpg")}" onerror="this.src='/game/assets/card_back.jpg'" alt="Фаза 2" /><span>Фаза 2: ${escHtml(sb.phase2.title || "Ярость")}</span>`;
          p2Btn.onclick = (e) => {
            if (e && e.stopPropagation) e.stopPropagation();
            window.GameSFX.click();
            openEnemyModal({
              id: sb.id,
              name: `${sb.name} — Фаза 2`,
              rating: sb.rating || 10,
              avatar: sb.phase2.art || sb.avatar || "/game/assets/card_back.jpg",
              subtitle: sb.phase2.title || "Фаза 2",
              max_hp: Number(sb.hp) || 200,
              trait: sb.phase2.desc || sb.subtitle || "",
              bio: sb.bio || "",
              moves: sb.phase2.extra_move ? [...(sb.moves || []), sb.phase2.extra_move] : (sb.moves || []),
              phase2: sb.phase2,
              mechanics: sb.mechanic ? [sb.mechanic] : [],
            }, idx + 1, false);
          };
          phRow.appendChild(p2Btn);
        }
        const summons = [
          ...(Array.isArray(sb.start_summons) ? sb.start_summons : []),
          ...(Array.isArray(sb.summons) ? sb.summons : []),
          ...((sb.moves || []).map((m) => m && m.summon).filter(Boolean)),
        ];
        const seenSum = new Set();
        summons.forEach((sm) => {
          if (!sm || !sm.id || seenSum.has(sm.id)) return;
          seenSum.add(sm.id);
          hasExtras = true;
          const sBtn = document.createElement("button");
          sBtn.className = "dossier-creep-btn";
          sBtn.type = "button";
          sBtn.innerHTML = `<img src="${escHtml(sm.art || sm.avatar || "/game/assets/card_back.jpg")}" onerror="this.src='/game/assets/card_back.jpg'" alt="${escHtml(sm.name || "Суммон")}" /><span>Суммон: ${escHtml(sm.name || sm.id)}</span>`;
          sBtn.onclick = (e) => {
            if (e && e.stopPropagation) e.stopPropagation();
            window.GameSFX.click();
            openEnemyModal({
              id: sm.id,
              name: sm.name || sm.id,
              avatar: sm.art || sm.avatar || "/game/assets/card_back.jpg",
              max_hp: Number(sm.max_hp || sm.hp || 20),
              trait: `Призыв · Атака ${Number(sm.atk || 0)}`,
              moves: [],
            }, idx + 1, true);
          };
          phRow.appendChild(sBtn);
        });
        if (hasExtras && meta) meta.appendChild(phRow);
      }
      div.onclick = () => {
        window.GameSFX.click();
        openEnemyModal({
          id: sb.id,
          name: sb.name,
          rating: sb.rating || 10,
          avatar: sb.avatar || "/game/assets/card_back.jpg",
          subtitle: sb.subtitle || label,
          max_hp: Number(sb.hp) || 200,
          trait: sb.trait || sb.subtitle || "",
          bio: sb.bio || "",
          moves: sb.moves || [],
          phase2: sb.phase2 || null,
          mechanics: sb.mechanic ? [sb.mechanic] : [],
          startSummons: sb.start_summons || [],
        }, idx + 1, false);
      };
      list.appendChild(div);
    });
  });
}

let RAID_STATE = { event_id: "sonya_syphilis", active: true, title: "Бывшая гостя", boss_name: "Соня Сплетница", max_hp: 5000000, current_hp: 5000000 };
let RAID_PARTICIPANT = null;
let RAID_LEADERBOARD = [];
let lbTab = "global";
let lbLoadError = null;
let crownBurstTimer = null;

function renderRaidMenuBanner() {
  const btn = $("btn-raid-event");
  const bar = $("menu-raid-bar");
  if (!btn || !bar) return;
  const ev = RAID_STATE || {};
  const active = ev.active !== false;
  btn.classList.toggle("hidden", !active);
  bar.classList.toggle("hidden", !active);
  if (!active) return;
  if (typeof isMenuNewbie === "function" && isMenuNewbie()) {
    btn.classList.add("hidden");
    bar.classList.add("hidden");
    return;
  }
  const maxHp = Math.max(1, ev.max_hp || 500000);
  const curHp = Math.max(0, ev.current_hp ?? maxHp);
  const pct = Math.max(0, Math.min(100, (curHp / maxHp) * 100));
  const evTitle = ev.title || "Ивент";
  const bossName = ev.boss_name || "Босс";
  if ($("btn-raid-label")) {
    $("btn-raid-label").textContent = curHp <= 0 ? "ИВЕНТ ПРОЙДЕН · ТОП-3 И КОРОНЫ" : `ИВЕНТ: ${evTitle.toUpperCase()}`;
  }
  if ($("menu-raid-title")) {
    if (curHp <= 0) {
      $("menu-raid-title").textContent = `${bossName} ПОВЕРЖЕН!`;
    } else {
      const myBest = RAID_PARTICIPANT ? RAID_PARTICIPANT.best_run_damage : 0;
      $("menu-raid-title").textContent = myBest > 0 ? `${bossName} · Твой рекорд: ${myBest.toLocaleString("ru-RU")}` : bossName;
    }
  }
  if ($("menu-raid-hp-txt")) $("menu-raid-hp-txt").textContent = `${curHp.toLocaleString("ru-RU")} / ${maxHp.toLocaleString("ru-RU")}`;
  if ($("menu-raid-hp-fill")) $("menu-raid-hp-fill").style.width = `${pct}%`;
}

function spawnCrownBurst(count = 24) {
  const layer = $("crown-burst-layer");
  if (!layer) return;
  layer.innerHTML = "";
  for (let i = 0; i < count; i++) {
    const img = document.createElement("img");
    img.src = "/game/assets/icons/icon_crown.png";
    img.className = "flying-crown";
    img.alt = "";
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.35;
    const dist = 120 + Math.random() * 210;
    const dx = Math.round(Math.cos(angle) * dist);
    const dy = Math.round(Math.sin(angle) * dist);
    const rot = Math.round((Math.random() - 0.5) * 540);
    const sc = (0.85 + Math.random() * 0.85).toFixed(2);
    const dur = ((VIS(1400) + Math.random() * VIS(1100)) / 1000).toFixed(2);
    const delay = ((Math.random() * VIS(450)) / 1000).toFixed(2);
    img.style.cssText = `--dx:${dx}px;--dy:${dy}px;--rot:${rot}deg;--sc:${sc};--dur:${dur}s;animation-delay:${delay}s;`;
    layer.appendChild(img);
  }
}

function closeRaidVictoryModal() {
  if (crownBurstTimer && typeof clearInterval === "function") {
    clearInterval(crownBurstTimer);
    crownBurstTimer = null;
  }
  const modal = $("modal-raid-victory");
  if (modal) modal.classList.add("hidden");
  const layer = $("crown-burst-layer");
  if (layer) layer.innerHTML = "";
}

function openRaidVictoryModal() {
  const modal = $("modal-raid-victory");
  const topBox = $("raid-victory-top3");
  if (!modal || !topBox) return;
  const top3 = (RAID_LEADERBOARD || []).slice(0, 3);
  if (!top3.length) {
    topBox.innerHTML = `<div class="victory-podium-row"><span class="muted">Нет данных о победителях.</span></div>`;
  } else {
    topBox.innerHTML = top3.map((r, i) => {
      const rank = r.rank || (i + 1);
      const uname = r.username ? ` <span class="muted">(@${escHtml(r.username)})</span>` : "";
      return `
        <div class="victory-podium-row top-${rank}">
          <div>
            <div class="victory-podium-name">
              <strong>#${rank} ${escHtml(r.display_name || "Игрок")}</strong>${uname}
              <img src="/game/assets/icons/icon_crown.png" class="px-ico-sm crown-ico" alt="Корона" />
            </div>
            <div class="muted">Макс заход: ${(r.best_run_damage || 0).toLocaleString("ru-RU")} · Кентов: ${r.kents_killed || 0}</div>
          </div>
          <div class="victory-podium-dmg">${(r.total_damage || 0).toLocaleString("ru-RU")}</div>
        </div>
      `;
    }).join("");
  }
  modal.classList.remove("hidden");
  spawnCrownBurst(28);
  if (crownBurstTimer && typeof clearInterval === "function") clearInterval(crownBurstTimer);
  if (typeof setInterval === "function") {
    crownBurstTimer = setInterval(() => {
      if (!modal.classList.contains("hidden")) spawnCrownBurst(22);
    }, VIS(2100));
  }
}

function showRaidVictoryWithEpilogue() {
  const ep = CONFIG && CONFIG.raid_event && CONFIG.raid_event.story && CONFIG.raid_event.story.epilogue;
  const seen = getRaidStorySeenSet();
  if (ep && ep.lines && ep.lines.length && !seen.has("epilogue")) {
    openStoryScene(ep, "К ИТОГАМ!", () => {
      markRaidStorySeen("epilogue");
      openRaidVictoryModal();
    });
    return;
  }
  openRaidVictoryModal();
}

async function openPlayerProfileModal(uid) {
  const modal = $("modal-player-profile");
  const body = $("player-prof-modal-body");
  if (!modal || !body || !uid) return;
  body.innerHTML = `<div class="muted">Загрузка профиля…</div>`;
  modal.classList.remove("hidden");
  const closeBtn = $("btn-close-player-prof");
  if (closeBtn) closeBtn.onclick = () => { sfx("click"); modal.classList.add("hidden"); };
  try {
    const resp = await fetchWithTimeout(`/api/game/profile/${uid}`, { headers: authHeaders() }, 6000);
    const data = await resp.json();
    if (!data || !data.ok || !data.profile) {
      body.innerHTML = `<div class="muted">Не удалось загрузить профиль игрока.</div>`;
      return;
    }
    const p = data.profile;
    const mc = (CONFIG && CONFIG.meta_config) || {};
    const cos = mc.cosmetics || {};
    const selFrame = (cos.frames || []).find((f) => f.id === (p.selected_cosmetics && p.selected_cosmetics.frames)) || { css_class: "frame-default" };
    const selTitle = (cos.titles || []).find((x) => x.id === (p.selected_cosmetics && p.selected_cosmetics.titles)) || { name: "Новичок Дым'Ока" };
    const heroCfg = (mc.hero_roster || []).find((h) => h.id === p.active_hero) || { name: "Таня", avatar: "/game/assets/chars/tanya.webp" };
    const cachedAva = (typeof getCachedAvatarBlob === "function" && TOKEN) ? getCachedAvatarBlob(p.user_id) : null;
    const avaUrl = (typeof cachedAva === "string" ? cachedAva : heroCfg.avatar);
    const buffs = Object.entries(p.computed_stats || {}).map(([k, v]) => typeof formatStatBadge === "function" ? formatStatBadge(k, v) : `${k}: ${v}`).join("");
    body.innerHTML = `
      <div class="profile-hero-header" style="margin-bottom:10px;">
        <div class="profile-avatar-frame ${escHtml(selFrame.css_class || "frame-default")}">
          <img src="${escHtml(avaUrl)}" data-avatar-uid="${p.user_id}" data-avatar-fallback="${escHtml(heroCfg.avatar)}" onerror="this.src='${escHtml(heroCfg.avatar)}'" alt="" />
        </div>
        <div class="profile-head-meta">
          <div class="profile-name-row">
            <strong>${escHtml(p.display_name || "Игрок")}</strong>
            <span class="meta-chip meta-chip-lv">Ур. ${p.level}</span>
          </div>
          <div class="profile-title-txt"><span class="profile-title-badge ${escHtml(selTitle.css_class || "")}">${escHtml(selTitle.name)}</span></div>
          <div class="muted">Герой: ${escHtml(heroCfg.name)} · Открыто ГГ: ${p.unlocked_heroes_count}/6</div>
        </div>
      </div>
      <div class="stats-grid" style="margin-bottom:8px;">
        <div class="stat-box"><span>Сумма актов</span><strong>${p.leaderboard_score ?? p.best_score}</strong></div>
        <div class="stat-box"><span>Акт I / Акт II</span><strong>${p.act1_best_score || 0} / ${p.act2_best_score || 0}</strong></div>
        <div class="stat-box"><span>Побед в Сюжете</span><strong>${p.wins_count}</strong></div>
        <div class="stat-box"><span>Макс. волна</span><strong>${p.endless_best_wave}</strong></div>
        <div class="stat-box"><span>Карты / Ачивки</span><strong>${p.cards_owned} / ${p.achievements_done}</strong></div>
        <div class="stat-box"><span>Сложность сюжета</span><strong>${p.difficulty > 0 ? "+" + p.difficulty : "Обычный"}</strong></div>
        <div class="stat-box"><span>AP от сюжетки</span><strong>${p.hardmode_ap || 0}</strong></div>
      </div>
      ${buffs ? `<div class="profile-summary-box"><strong>Бонусы дерева:</strong><div class="buff-badges-grid">${buffs}</div></div>` : ""}
    `;
    if (typeof hydrateAvatarBlobs === "function") hydrateAvatarBlobs(body);
  } catch (_) {
    body.innerHTML = `<div class="muted">Ошибка загрузки профиля.</div>`;
  }
}

function lbTopClass(rank) {
  return rank >= 1 && rank <= 5 ? `lb-top-${rank}` : "";
}

function lbRankBadge(rank) {
  if (rank === 1) return `<span class="lb-rank-pill top1">TOP 1</span>`;
  if (rank === 2) return `<span class="lb-rank-pill top2">TOP 2</span>`;
  if (rank === 3) return `<span class="lb-rank-pill top3">TOP 3</span>`;
  if (rank <= 5) return `<span class="lb-rank-pill top45">#${rank}</span>`;
  return `#${rank}`;
}

function lbProofBadge(row) {
  const status = row && row.verification_status;
  if (row && row.ranking_status === "provisional_client_damage") return ' <span class="muted" title="Клиентский урон без серверного replay; награды заблокированы">вне рейтинга</span>';
  if (row && row.endless_verified === false) return ' <span class="muted" title="Старый рекорд без серверного доказательства">архив</span>';
  if (status === "provisional") return ' <span class="muted" title="Клиентский результат без серверного replay; награды заблокированы">вне рейтинга</span>';
  if (status === "verified") return ' <span class="muted" title="Подтверждено сервером">✅</span>';
  if (status === "mixed") return ' <span class="muted" title="Есть старые неподтверждённые записи">⚠️</span>';
  if (status === "unverified") return ' <span class="muted" title="Нет серверного replay">⚠️</span>';
  return ' <span class="muted" title="Старый рекорд без серверного доказательства">архив</span>';
}

function renderLeaderboard() {
  const list = $("leaderboard-list");
  list.innerHTML = "";

  const tabBtns = document.querySelectorAll("#lb-tabs .db-filter-btn");
  tabBtns.forEach((tb) => {
    const k = tb.dataset.lbtab || "global";
    tb.classList.toggle("active", k === lbTab);
    tb.onclick = () => {
      sfx("click");
      lbTab = k;
      renderLeaderboard();
    };
  });

  const tabRows = lbTab === "endless" ? ENDLESS_LEADERBOARD : lbTab === "raid" ? RAID_LEADERBOARD : LEADERBOARD;
  if (lbLoadError) {
    const err = document.createElement("div");
    err.className = "dossier-item leaderboard-error";
    err.innerHTML = `<div class="dossier-meta"><strong>Рейтинг не загрузился</strong><div class="muted">${escHtml(lbLoadError)}</div><button class="btn-small" type="button">ПОВТОРИТЬ</button></div>`;
    const retry = err.querySelector("button");
    if (retry) retry.onclick = () => {
      sfx("click");
      if (typeof window.reloadLeaderboardData === "function") window.reloadLeaderboardData();
    };
    list.appendChild(err);
    if (!(tabRows && tabRows.length)) return;
  }

  if (lbTab === "endless") {
    const head = document.createElement("div");
    head.className = "dossier-item";
    head.innerHTML = `<div class="dossier-meta">Бесконечный режим · Отдельный рейтинг по волнам и очкам</div>`;
    list.appendChild(head);
    const rows = ENDLESS_LEADERBOARD || [];
    if (!rows.length) {
      const empty = document.createElement("div");
      empty.className = "dossier-item";
      empty.innerHTML = `<div class="dossier-meta">Пока пусто. Зайди в Бесконечный режим и поставь рекорд!</div>`;
      list.appendChild(empty);
      return;
    }
    rows.forEach((r) => {
      const isMe = PLAYER.user_id && r.user_id === PLAYER.user_id;
      const div = document.createElement("div");
      div.className = `lb-item lb-clickable ${lbTopClass(r.rank)} ${isMe ? "lb-me" : ""}`;
      const uname = r.username ? ` (@${escHtml(r.username)})` : "";
      const crown = r.raid_crown ? ` <img src="/game/assets/icons/icon_crown.png" class="px-ico-sm crown-ico" title="Топ-${r.raid_crown} рейда" alt="Корона" />` : "";
      div.innerHTML = `
        <div>
          <strong>${lbRankBadge(r.rank)} ${escHtml(r.display_name)}${uname}${crown}${lbProofBadge(r)}</strong>
          <div class="muted">Макс волна: ${(r.endless_verified === true || Number(r.verified_endless_wave || 0) > 0) ? Number(r.verified_endless_wave || 0) : Number(r.endless_best_wave || 0)}</div>
        </div>
        <div style="text-align:right;">
          <strong style="color:#c49bff;font-size:15px;font-family:var(--font-pixel);">${(r.endless_verified === true || Number(r.verified_endless_wave || 0) > 0) ? Number(r.verified_endless_score || 0) : Number(r.endless_best_score || 0)}</strong>
          <div class="muted">очков</div>
        </div>
      `;
      if (r.user_id) div.onclick = () => { sfx("click"); openPlayerProfileModal(r.user_id); };
      list.appendChild(div);
    });
    return;
  }

  if (lbTab === "raid") {
    const ev = RAID_STATE || {};
    const head = document.createElement("div");
    head.className = "dossier-item";
    head.innerHTML = `<div class="dossier-meta">Рейд «${escHtml(ev.title || "Бывший Муж Риты")}» · Осталось HP: ${(ev.current_hp ?? 500000).toLocaleString("ru-RU")} / ${(ev.max_hp || 500000).toLocaleString("ru-RU")} (учитывается макс. урон за день)</div>`;
    list.appendChild(head);
    const provisional = document.createElement("div");
    provisional.className = "dossier-item";
    provisional.textContent = "\u26a0\ufe0f \u041f\u0440\u0435\u0434\u0432\u0430\u0440\u0438\u0442\u0435\u043b\u044c\u043d\u044b\u0435 \u0440\u0435\u0437\u0443\u043b\u044c\u0442\u0430\u0442\u044b: \u0443\u0440\u043e\u043d \u043e\u0442\u043f\u0440\u0430\u0432\u043b\u044f\u0435\u0442 \u043a\u043b\u0438\u0435\u043d\u0442, \u0441\u0435\u0440\u0432\u0435\u0440\u043d\u043e\u0433\u043e replay \u043d\u0435\u0442. \u041d\u0430\u0433\u0440\u0430\u0434\u044b \u0437\u0430\u0431\u043b\u043e\u043a\u0438\u0440\u043e\u0432\u0430\u043d\u044b.";
    list.appendChild(provisional);

    if (!RAID_LEADERBOARD.length) {
      const empty = document.createElement("div");
      empty.className = "dossier-item";
      empty.innerHTML = `<div class="dossier-meta">Пока никто не бил босса ивента. Будь первым!</div>`;
      list.appendChild(empty);
      return;
    }
    RAID_LEADERBOARD.forEach((r) => {
      const isMe = PLAYER.user_id && r.user_id === PLAYER.user_id;
      const div = document.createElement("div");
      div.className = `lb-item lb-clickable ${lbTopClass(r.rank)} ${isMe ? "lb-me" : ""}`;
      const uname = r.username ? ` (@${escHtml(r.username)})` : "";
      const crown = r.rank <= 3 ? ` <img src="/game/assets/icons/icon_crown.png" class="px-ico-sm crown-ico" alt="Корона" />` : "";
      div.innerHTML = `
        <div>
          <strong>${lbRankBadge(r.rank)} ${escHtml(r.display_name)}${uname}${crown}${lbProofBadge(r)}</strong>
          <div class="muted">Макс заход: ${r.best_run_damage.toLocaleString("ru-RU")} · Кентов: ${r.kents_killed}</div>
        </div>
        <div style="text-align:right;">
          <strong style="color:#ff7ac6;font-size:15px;font-family:var(--font-pixel);">${r.total_damage.toLocaleString("ru-RU")}</strong>
          <div class="muted">урон за рейд</div>
        </div>
      `;
      if (r.user_id) div.onclick = () => { sfx("click"); openPlayerProfileModal(r.user_id); };
      list.appendChild(div);
    });
    return;
  }

  const metaParts = [`Общий рейтинг · Акт I + Акт II · Игроков: ${TOTAL_PLAYERS || LEADERBOARD.length}`];
  if (PLAYER_RANK) metaParts.push(`Твоё место: #${PLAYER_RANK}`);
  const headCard = document.createElement("div");
  headCard.className = "dossier-item";
  headCard.innerHTML = `<div class="dossier-meta">${escHtml(metaParts.join(" · "))}</div>`;
  list.appendChild(headCard);

  if (!LEADERBOARD.length) {
    const emptyCard = document.createElement("div");
    emptyCard.className = "dossier-item";
    emptyCard.innerHTML = `<div class="dossier-meta">Пока пусто. Стань первым, кто закроет Бывшую на пять лет (10/10) и весь хор бывших!</div>`;
    list.appendChild(emptyCard);
    return;
  }
  LEADERBOARD.forEach((r) => {
    const isMe = PLAYER.user_id && r.user_id === PLAYER.user_id;
    const div = document.createElement("div");
    div.className = `lb-item lb-clickable ${lbTopClass(r.rank)} ${isMe ? "lb-me" : ""}`;
    const uname = r.username ? ` (@${escHtml(r.username)})` : "";
    const turns = r.best_turns ? ` · ${ico("energy", "px-ico-sm")} ${r.best_turns}х` : "";
    const act1 = Number(r.act1_best_score ?? r.act1_score ?? r.best_score ?? 0);
    const act2 = Number(r.act2_best_score ?? r.act2_score ?? 0);
    const total = Number(r.leaderboard_score ?? (act1 + act2));
    const d1 = Number(r.act1_best_difficulty ?? r.act1_difficulty ?? 0);
    const d2 = Number(r.act2_best_difficulty ?? r.act2_difficulty ?? 0);
    const d1Txt = d1 > 0 ? `+${d1}` : "Обычный";
    const d2Txt = d2 > 0 ? `+${d2}` : "Обычный";
    const rankBadge = lbRankBadge(r.rank);
    const crown = r.raid_crown ? ` <img src="/game/assets/icons/icon_crown.png" class="px-ico-sm crown-ico" title="Топ-${r.raid_crown} рейда" alt="Корона" />` : "";
    div.innerHTML = `
      <div>
        <strong>${rankBadge} ${escHtml(r.display_name)}${uname}${crown}${lbProofBadge(r)}</strong>
        <div class="muted">Макс этап: ${r.max_stage}/${(CONFIG && CONFIG.bosses) ? CONFIG.bosses.length : 12} · Побед: ${r.wins_count}${turns}</div>
        <div class="lb-act-line"><span>Акт I · ${d1Txt}</span><b>${act1.toLocaleString("ru-RU")}</b></div>
        <div class="lb-act-line"><span>Акт II · ${d2Txt}</span><b>${act2 > 0 ? act2.toLocaleString("ru-RU") : "не начат"}</b></div>
      </div>
      <div style="text-align:right;">
        <strong style="color:#d8b870;font-size:16px;font-family:var(--font-pixel);">${total.toLocaleString("ru-RU")}</strong>
        <div class="muted">Сумма</div>
      </div>
    `;
    if (r.user_id) div.onclick = () => { sfx("click"); openPlayerProfileModal(r.user_id); };
    list.appendChild(div);
  });
}

// --- RUN LIFECYCLE ---

function getCardLevel(cardId) {
  return (state && state.cardLevels && state.cardLevels[cardId]) || 1;
}

// --- STORY FORK (спека §8.1): шаг 2 этапа — путь А (элита) / Б (событие) / В (лагерь) ---

const ITEM_RARITY_RANK = { common: 0, rare: 1, epic: 2, legendary: 3 };

function forkData() {
  return (CONFIG && CONFIG.story_fork) || { events: [], elites: {} };
}

function getForkElite(stageIdx) {
  return (forkData().elites || {})[String(stageIdx + 1)] || null;
}

function resetForkState(stageIdx) {
  const prev = state.fork || {};
  state.fork = {
    st: stageIdx, path: null, ev: null, done: false,
    seen: prev.seen || [], atk: prev.atk || 0, tug: prev.tug || 0
  };
  return state.fork;
}

function renderForkModal(tag, title, desc, artUrl = null, mutator = null) {
  $("fork-tag").textContent = tag;
  $("fork-title").textContent = title;
  const artWrap = $("fork-art-wrap");
  const artImg = $("fork-art-img");
  if (artWrap && artImg) {
    if (artUrl) {
      artImg.src = artUrl;
      artWrap.classList.remove("hidden");
    } else {
      artImg.src = "";
      artWrap.classList.add("hidden");
    }
  }
  const descEl = $("fork-desc");
  if (mutator) {
    const iconHtml = mutator.icon ? `<img src="${escHtml(mutator.icon)}" class="px-ico-sm" alt="" /> ` : "";
    descEl.innerHTML = `${escHtml(desc)}<div class="fork-mutator-pill">${iconHtml}<strong>${escHtml(mutator.name)}:</strong> ${escHtml(mutator.desc)}</div>`;
  } else {
    descEl.textContent = desc;
  }
  $("fork-options").innerHTML = "";
  $("modal-fork").classList.remove("route-picker", "camp-stop");
  $("modal-fork").classList.remove("hidden");
  $("modal-fork").querySelector(".modal-box").scrollTop = 0;
  if (state && state.boss) {
    showScreen("battle");
    renderBattle();
  }
}

function addForkChoice(pathTag, label, title, desc, onClick, imgUrl = null, imgCaption = "") {
  const btn = document.createElement("button");
  btn.className = "reward-choice";
  if (pathTag) btn.dataset.fork = pathTag;
  const media = imgUrl
    ? `<div class="fork-media"><img src="${escHtml(imgUrl)}" alt="" />${imgCaption ? `<small class="fork-img-cap">${escHtml(imgCaption)}</small>` : ""}</div>`
    : `<div class="item-tag">${escHtml(label)}</div>`;
  btn.innerHTML = `${media}<div><strong>${escHtml(title)}</strong><div class="muted">${escHtml(desc)}</div></div>`;
  btn.onclick = onClick;
  $("fork-options").appendChild(btn);
  return btn;
}

function openForkScreen() {
  const stageIdx = state.stageIndex || 0;
  if (!state.fork || state.fork.st !== stageIdx || state.fork.done) resetForkState(stageIdx);
  state.waveIndex = 1;
  state.busy = true;
  saveRunProgress();
  renderForkModal(
    `РАЗВИЛКА · ЭТАП ${stageIdx + 1}/${(CONFIG && CONFIG.bosses) ? CONFIG.bosses.length : 12}`,
    stageIdx === 0 ? "За дверью три дороги. Куда идём?" : "Куда двинуть перед боссом?",
    stageIdx === 0 ? `Осталось ${state.hero.hp}/${state.hero.maxHp} HP. Дальше — Адвокат Вани.` : "Три дороги: элитная бригада, случайная история Дым'Ока или лагерь."
  );
  $("modal-fork").classList.add("route-picker");
  addForkChoice("a", "ПУТЬ А", "Элитная бригада", "Мини-босс со свитой → Редкий+ предмет и больше очков.", () => chooseForkPath("a"));
  addForkChoice("b", "ПУТЬ Б", "История Дым'Ока", "Случайная ситуация: 2–3 выбора со своими последствиями.", () => chooseForkPath("b"));
  const gain = campHealAmount(state.hero);
  addForkChoice("v", "ПУТЬ В", "Лагерь", `${gain ? "+" + gain + " HP" : "HP полные"} · убрать карту или зарядить напарниц.`, () => chooseForkPath("v"));
}

function pickForkEvent() {
  const act = (state.stageIndex || 0) >= 8 ? 2 : 1;
  const evs = (forkData().events || []).filter((e) => (e.act || 1) === act);
  if (!evs.length) return null;
  const f = state.fork;
  let pool = evs.filter((e) => !(f.seen || []).includes(e.id));
  if (!pool.length) { f.seen = []; pool = evs; }
  return pool[Math.floor(Math.random() * pool.length)];
}

function chooseForkPath(path) {
  const f = state.fork;
  if (!f || f.st !== state.stageIndex || f.done) return;
  $("modal-fork").classList.add("hidden");
  f.path = path;
  if (path === "a") {
    f.done = true;
    saveRunProgress();
    startEncounter(state.stageIndex, 1, getForkElite(state.stageIndex));
    return;
  }
  if (path === "b") {
    const ev = pickForkEvent();
    f.ev = ev ? ev.id : null;
    saveRunProgress();
    openStoryEvent(ev);
    return;
  }
  saveRunProgress();
  openCampScreen();
}

function grantForkItem(floor) {
  if (!Array.isArray(state.items)) state.items = [];
  // Кап предметов за забег (баланс-патч): на полном рюкзаке даём хил вместо реликвии.
  if (state.items.length >= 14) {
    const heal = Math.max(4, Math.round((state.hero && state.hero.maxHp || 80) * 0.1));
    state.hero.hp = Math.min(state.hero.maxHp, state.hero.hp + heal);
    logMsg(`Рюкзак полон: вместо предмета +${heal} HP.`);
    return;
  }
  const items = ((CONFIG && CONFIG.items) || []).slice();
  const minRank = ITEM_RARITY_RANK[floor] || 0;
  const eligible = items.filter((it) => (ITEM_RARITY_RANK[it.rarity] || 0) >= minRank);
  const pool = eligible.length ? eligible : items;
  const unowned = pool.filter((it) => !state.items.includes(it.id));
  const cand = unowned.length ? unowned : pool;
  const pick = (typeof pickWeightedItem === "function") ? pickWeightedItem(cand) : cand[Math.floor(Math.random() * cand.length)];
  if (!pick) return;
  state.items.push(pick.id);
  logMsg(`Награда события: предмет «${pick.name}».`);
}

function openStoryEvent(ev) {
  const f = state.fork;
  if (!ev) { finishForkNode(); return; }
  f.path = "b";
  f.ev = ev.id;
  renderForkModal(ev.tag || "ДЫМ'ОК · ИСТОРИЯ", ev.title, ev.text, ev.art || null);
  (ev.choices || []).forEach((ch, idx) => {
    const btn = addForkChoice(null, `ВАРИАНТ ${idx + 1}`, ch.label, ch.desc || "", () => applyForkChoice(ch));
    btn.dataset.opt = String(idx);
    btn.dataset.safe = ch.safe ? "1" : "0";
    btn.dataset.value = String(ch.hp || 0);
  });
}

function applyForkChoice(ch) {
  const f = state.fork;
  if (!f || f.done) return;
  $("modal-fork").classList.add("hidden");
  const h = state.hero;
  if (ch.hp) {
    h.hp = Math.max(1, Math.min(h.maxHp, h.hp + ch.hp));
    logMsg(ch.hp > 0 ? `Событие: +${ch.hp} HP.` : `Событие: ${ch.hp} HP.`);
  }
  if (ch.tug) f.tug = Math.round((f.tug || 0) + ch.tug * 100) / 100;
  if (ch.atk) {
    f.atk = Math.round((f.atk || 0) + ch.atk * 100) / 100;
    logMsg(`Бонус: +${Math.round(ch.atk * 100)}% урона до конца этапа.`);
  }
  if (ch.item) grantForkItem(ch.item);
  if (f.ev && !(f.seen || []).includes(f.ev)) f.seen = [...(f.seen || []), f.ev];
  finishForkNode();
}

function campHealAmount(hero) {
  const cap = Math.max(1, Math.round(hero.maxHp * 0.35));
  return Math.max(0, Math.min(cap, hero.maxHp - hero.hp));
}

// Show the same trade-off on the route and at the fire. Never guess a
// server candidate from local rarity/cost rules, including after reconnect.
function endlessCampPlan() {
  const route = state.endlessServer ? state.endlessRoute : null;
  const preview = route?.camp_preview;
  const deck = (route ? route.deck : state.deck) || [];
  const levels = (route ? route.deck_levels : state.cardLevels) || {};
  const hp = route?.hero_hp ?? state.hero.hp;
  const max = route?.hero_max_hp ?? state.hero.maxHp;
  const heal = preview ? preview.heal_hp - hp : campHealAmount({ hp, maxHp: max });
  const min = preview?.min_deck ?? 8;
  const id = state.endlessServer ? preview?.remove_id : deck[weakestLocalCardIndex()];
  const card = id && deck.includes(id) ? { ...getCardView(id, Number(levels[id]) || 1), id } : null;
  const copies = card ? deck.filter(cid => cid === id).length : 0;
  const pairs = [];
  if (copies === 1) {
    for (const syn of CONFIG.synergies || []) {
      const other = syn.a === id ? syn.b : syn.b === id ? syn.a : null;
      if (other && other !== id && deck.includes(other)) {
        pairs.push(`«${syn.name}» с картой «${findCardDef(other)?.name || other}»`);
      }
    }
  }
  const blocked = state.endlessServer && deck.length <= min ? `В колоде должно остаться хотя бы ${min} карт.`
    : !card && (!state.endlessServer || preview) ? "Нет карт, которые можно убрать." : "";
  const summons = deck.filter(cid => findCardDef(cid)?.type === "summon").length;
  const fights = preview?.summon_fights || endlessCfg().buff?.fights || 3;
  const left = Number(state.endless.buffs?.summon) || 0;
  return { hp, max, heal, card, copies, pairs, blocked, summons, fights, left,
    size: deck.length, version: state.endless.stateVersion };
}

function campBranchText() {
  const p = endlessCampPlan();
  const recovery = p.heal ? `+${p.heal} HP` : "здоровье полное";
  const cut = p.blocked ? "чистка недоступна" : p.card ? `убрать «${p.card.name}»` : "чистка колоды";
  return `${recovery} · ${cut}${p.pairs.length ? " (последняя в связке)" : ""} · усилить призыв. Выбери одно.`;
}

function confirmCampCut(plan) {
  const { card, copies, pairs, size } = plan;
  renderForkModal("КОСТЁР · КОЛОДА", card ? `Убрать «${card.name}»?` : "Убрать одну карту?",
    "Только до конца забега. Лечение и усиление останутся у костра.");
  $("modal-fork").classList.add("camp-stop");
  const proof = document.createElement("div");
  proof.className = "camp-proof";
  if (card) {
    const art = document.createElement("img");
    art.src = card.art || "/game/assets/card_back.jpg";
    art.alt = "";
    art.onerror = () => art.remove();
    proof.appendChild(art);
  }
  const info = document.createElement("div");
  info.textContent = card ? `${card.cost} ОД · Ур. ${card.lvl} · ${card.desc || card.short_desc || card.name}`
    : "Сервер не прислал название. Если важна каждая карта, вернись к костру.";
  proof.appendChild(info);
  const warning = pairs.length ? `Без последней копии потеряешь ${pairs.join(" и ")}.` : "";
  const loss = card ? `Копии ${copies} → ${copies - 1}` : "−1 карта";
  const tag = document.createElement("strong");
  tag.textContent = `${loss} · Колода ${size} → ${size - 1}`;
  proof.appendChild(tag);
  if (warning) {
    const alert = document.createElement("div");
    alert.className = "camp-warning";
    alert.textContent = warning;
    proof.appendChild(alert);
  }
  $("fork-options").appendChild(proof);
  const back = addForkChoice(null, "НАЗАД", "Вернуться к костру", "Карта останется в колоде.", () => {
    openCampScreen();
    $("fork-options").querySelector('[data-fork="remove"]')?.focus({ preventScroll: true });
  });
  back.dataset.modalClose = "1";
  addForkChoice("cut", "−1", "Убрать одну копию", "Идти дальше по кругу.", () => resolveCamp("remove", plan));
  back.focus({ preventScroll: true });
}

function openCampScreen() {
  const endless = state.mode === "endless";
  const f = state.fork;
  if (endless) {
    const e = ensureEndlessState();
    e.pending = "camp";
    saveRunProgress();
  } else {
    if (!f || f.st !== state.stageIndex || f.done) return;
    f.path = "v";
  }
  const e = endless ? state.endless : null;
  const plan = endless ? endlessCampPlan() : null;
  const heal = plan?.heal ?? campHealAmount(state.hero);
  const hp = plan?.hp ?? state.hero.hp;
  renderForkModal(
    endless
      ? `КОСТЁР · КРУГ ${e.cycle} · УЗЕЛ ${e.node + 1}/5`
      : `ЛАГЕРЬ · ЭТАП ${state.stageIndex + 1}/${(CONFIG && CONFIG.bosses) ? CONFIG.bosses.length : 12}`,
    "Перекус перед боем",
    endless ? `${hp}/${plan.max} HP · Карт в колоде ${plan.size}. Времени на что-то одно.`
      : "Один выбор: здоровье, чистка колоды или заряд напарниц."
  );
  const rest = addForkChoice("heal", "ОТДЫХ", heal ? `Полечиться (+${heal} HP)` : "Здоровье уже полное",
    heal ? `${hp} → ${hp + heal} HP · до 35% от максимума.` : "Отдых не добавит HP. Можно выбрать другой бонус.",
    () => resolveCamp("heal"));
  if (!endless) {
    addForkChoice("remove", "КОЛОДА", "Убрать слабую карту", "Удаляет 1 слабую карту из колоды на этот забег.", () => resolveCamp("remove"));
    addForkChoice("ally", "НАПАРНИЦЫ", "Зарядить напарниц", "Сбрасывает КД всех напарниц — приём готов сразу.", () => resolveCamp("ally"));
    return;
  }
  $("modal-fork").classList.add("camp-stop");
  rest.disabled = !heal;
  const { card, copies, pairs, blocked, summons, left, fights } = plan;
  const cut = addForkChoice("remove", "КОЛОДА", card ? `Убрать «${card.name}»?` : "Чистка колоды",
    blocked || (card ? `${card.cost} ОД · Копии ${copies} → ${copies - 1}. ${pairs.length ? "Потеря связки!" : "Посмотреть карту"}`
      : "Сервер выберет карту. Сначала покажем условия."),
    () => confirmCampCut(plan));
  cut.disabled = !!blocked;
  cut.classList.toggle("camp-at-risk", !!pairs.length);
  const duration = left ? `Боёв с усилением ${left} → ${fights}.` : `Боёв с усилением — ${fights}.`;
  addForkChoice("summon", "ПРИЗЫВ", state.endlessServer ? "Усилить урон суммонов" : "+30% к урону суммонов",
    `${duration} ${summons ? `Карт призыва в колоде — ${summons}.` : "В колоде нет карт призыва."}`,
    () => resolveCamp("summon"));
}

async function resolveCamp(kind, plan = null) {
  const endless = state.mode === "endless";
  if (endless && (state.endless?.pending !== "camp" || $("modal-fork").classList.contains("hidden"))) return;
  if (endless && kind === "remove" && (!plan || plan.blocked || plan.version !== state.endless.stateVersion
      || plan.card?.id !== endlessCampPlan().card?.id)) {
    openCampScreen();
    showToast("Колода изменилась. Проверь карту ещё раз.");
    return;
  }
  const f = state.fork;
  if (!endless && (!f || f.done)) return;
  $("modal-fork").classList.add("hidden");
  if (endless && state.endlessServer) {
    const run = state;
    try {
      const e = ensureEndlessState();
      const route = await endlessApi("complete", {
        run_id: state.runId,
        transition_id: `camp:${e.cycle}:${e.node}`,
        choice: kind,
        target: plan?.card?.id,
        expected_version: e.stateVersion || 0
      });
      if (state !== run) return;
      applyEndlessRoute(route);
      await finishEndlessNode();
      return;
    } catch (err) {
      if (state !== run) return;
      console.warn("endless camp rejected", err);
      if (await refreshEndlessConflict(err)) return;
      $("modal-fork").classList.remove("hidden");
      if (typeof showToast === "function") showToast("Сервер не подтвердил привал. Попробуй ещё раз.");
      return;
    }
  }
  let removed = null;
  if (kind === "heal") {
    const heal = campHealAmount(state.hero);
    state.hero.hp += heal;
    logMsg(`Отдых: +${heal} HP.`);
  } else if (kind === "remove") {
    removed = removeWeakestCardFromDeck();
  } else if (kind === "summon") {
    const e = ensureEndlessState();
    e.buffs.summon = (((CONFIG && CONFIG.endless) || {}).buff || {}).fights || 3;
    logMsg("Привал: +30% к урону суммонов на 3 боя.");
  } else {
    Object.values(state.allies || {}).forEach((al) => { al.cd = 0; });
    logMsg("Привал: союзники отдохнули!");
  }
  if (endless) {
    const e = state.endless;
    e.lastEvent = { type: `camp_${kind}`, card_id: removed, cycle: e.cycle, node_index: e.node };
    finishEndlessNode();
    return;
  }
  finishForkNode();
}

function finishForkNode() {
  const f = state.fork;
  if (f) f.done = true;
  saveRunProgress();
  if (state.mode === "endless") { finishEndlessNode(); return; }
  startEncounter(state.stageIndex, 2);
}

// --- ENDLESS ROGUELIKE (спека §8.2): круг из 5 узлов, ветки, торговец на талонах, мутаторы ---

function endlessCfg() {
  return (CONFIG && CONFIG.endless) || { branches: [], mutators: [], trader: [], tokens: {}, buff: {} };
}

function endlessServerAvailable() {
  return Boolean(TOKEN && typeof fetch === "function" && state && state.runId);
}

async function endlessApi(path, payload) {
  const query = path === "state" && payload && payload.run_id
    ? `?run_id=${encodeURIComponent(payload.run_id)}`
    : "";
  const resp = await fetch(`/api/game/endless/${path}${query}`, {
    method: path === "state" ? "GET" : "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: path === "state" ? undefined : JSON.stringify({ token: TOKEN, ...payload })
  });
  const data = await resp.json();
  if (!resp.ok || !data || data.ok !== true || !data.endless) {
    throw new Error((data && data.error) || `endless ${path} failed`);
  }
  return data.endless;
}

// last_event may survive several battles. Only show a slip at the very next stop.
function recentCamp(e) {
  const event = e.lastEvent;
  return event && event.cycle === e.cycle && event.node_index + 1 === e.node
    && event.type?.startsWith("camp_") ? event : null;
}

function campReceipt(e) {
  const event = recentCamp(e);
  if (!event) return "";
  if (event.type === "camp_heal") return `Чай допит · ${state.hero.hp}/${state.hero.maxHp} HP`;
  if (event.type === "camp_remove" && event.card_id) {
    const name = findCardDef(event.card_id)?.name || event.card_id;
    return `У костра оставили «${name}» · В колоде ${state.deck.length}`;
  }
  if (event.type === "camp_summon") return `Призыв усилен · Боёв осталось ${e.buffs.summon}`;
  return "";
}

function applyEndlessRoute(route) {
  if (!route) return;
  const e = ensureEndlessState();
  state.endlessServer = true;
  state.endlessRoute = route;
  e.cycle = Math.max(1, Number(route.cycle) || 1);
  e.node = Math.max(0, Number(route.node_index) || 0);
  e.tokens = Math.max(0, Number(route.tokens) || 0);
  e.offers = (route.offers || []).map((o) => String(o.id));
  e.kind = route.current_kind || null;
  e.buffs = route.buffs || e.buffs || { atk: 0, summon: 0 };
  e.mutator = route.mutator ? route.mutator.id : e.mutator;
  e.nodeStatus = route.node_status || "offers";
  e.bought = route.node && Array.isArray(route.node.bought) ? route.node.bought.slice() : [];
  e.stateVersion = Math.max(0, Number(route.state_version) || 0);
  e.lastEvent = route.last_event || null;
  state._serverEndlessNode = route.node || null;
  if (route.risk_buff && Number(route.risk_buff.pct) > 0) {
    state._riskDmgBuff = { pct: Number(route.risk_buff.pct) || 0.15, turns: Math.max(1, Number(route.risk_buff.turns) || 2) };
    state._riskToken = route.risk_buff.token || state._riskToken || null;
  }
  if (Array.isArray(route.deck) && route.deck.length) state.deck = route.deck.slice();
  if (route.deck_levels && typeof route.deck_levels === "object") state.cardLevels = { ...route.deck_levels };
  if (Array.isArray(route.items)) state.items = route.items.slice();
  state.endlessWave = route.node && route.node.wave
    ? Number(route.node.wave)
    : (e.cycle - 1) * 5 + e.node + 1;
  // Camp healing arrives on the *next* node, sometimes straight at a boss.
  // Never restore HP from an older receipt after a battle.
  const rested = recentCamp(e)?.type === "camp_heal" && route.status === "active"
    && (route.node_status === "offers" || route.node?.kind === "boss");
  if (rested || (route.node_status === "active" && ["camp", "trader"].includes(route.node?.kind))) {
    if (Number(route.hero_max_hp) > 0) state.hero.maxHp = Number(route.hero_max_hp);
    if (Number(route.hero_hp) > 0) state.hero.hp = Math.min(state.hero.maxHp, Number(route.hero_hp));
  } else if (route.risk_buff && Number(route.hero_hp) > 0) {
    // The risk endpoint already charged the authoritative route HP.
    state.hero.hp = Math.min(state.hero.maxHp, Number(route.hero_hp));
  }
}

async function refreshEndlessConflict(err) {
  const msg = String((err && err.message) || err || "");
  if (!msg.includes("state_conflict") && !msg.includes("deck_conflict")) return false;
  try {
    const route = await endlessApi("state", { run_id: state.runId });
    applyEndlessRoute(route);
    if (typeof showToast === "function") showToast("Маршрут обновился в другой вкладке. Проверь узел ещё раз.");
    startEndlessNode();
    return true;
  } catch (_) {
    return false;
  }
}

function ensureEndlessState() {
  if (!state.endless) {
    const muts = endlessCfg().mutators || [];
    state.endless = {
      cycle: 1, node: 0, tokens: 0, branch: null, offers: [], pending: null, kind: null,
      stock: [], bought: [], mutator: (muts[0] && muts[0].id) || null,
      buffs: { atk: 0, summon: 0 }, atkPct: 0, seen: [], fog: null
    };
  }
  return state.endless;
}

async function startEndlessRun() {
  const e = ensureEndlessState();
  e.cycle = 1;
  e.node = 0;
  e.tokens = 0;
  e.atkPct = 0;
  e.buffs = { atk: 0, summon: 0 };
  e.seen = [];
  state._serverEndlessNode = null;
  state.endlessRoute = null;
  const muts = endlessCfg().mutators || [];
  e.mutator = (muts[0] && muts[0].id) || null;
  state.endlessServer = false;
  if (endlessServerAvailable()) {
    try {
      const route = await endlessApi("start", {
        run_id: state.runId,
        hero_id: state.heroId || "tanya",
        hero_hp: state.hero.hp,
        hero_max_hp: state.hero.maxHp
      });
      applyEndlessRoute(route);
    } catch (err) {
      console.warn("endless server start failed; using legacy route", err);
      state.endlessServer = false;
    }
  }
  startEndlessNode();
}

function startEndlessNode() {
  const e = ensureEndlessState();
  state.busy = false;
  const route = state.endlessServer ? state.endlessRoute : null;
  if (route) {
    applyEndlessRoute(route);
    if ($("screen-reward")) $("screen-reward").classList.remove("active");
    e.branch = null;
    e.stock = [];
    e.bought = [];
    e.fog = null;
    if (route.node_status === "offers") {
      e.pending = "branch";
      saveRunProgress();
      openEndlessBranchScreen();
      return;
    }
    if (route.node_status === "active" && route.node) {
      const kind = route.node.kind;
      if (kind === "camp") { openCampScreen(); return; }
      if (kind === "trader") { openTraderScreen(); return; }
      if (kind === "event") { openEndlessEvent(); return; }
      if (kind === "wave" || kind === "elite" || kind === "boss") {
        e.pending = null;
        saveRunProgress();
        startEncounter(0, 0);
        return;
      }
    }
    if (route.node_status === "failed" || route.status === "failed") {
      if (typeof showToast === "function") showToast("Забег завершён: узел не пройден.");
      return;
    }
    return;
  }
  // Legacy/local fallback for guests and offline play.
  state.endlessWave = (e.cycle - 1) * 5 + e.node + 1;
  e.branch = null;
  e.kind = null;
  e.stock = [];
  e.bought = [];
  e.fog = null;
  if (e.node >= 4) {
    e.kind = "boss";
    e.pending = null;
    saveRunProgress();
    startEncounter(0, 0);
    return;
  }
  e.pending = "branch";
  e.offers = pickEndlessOffers();
  saveRunProgress();
  openEndlessBranchScreen();
}

function pickEndlessOffers() {
  const ids = shuffle(((endlessCfg().branches) || []).map((b) => b.id));
  const offers = ids.slice(0, 3);
  if (!offers.some((id) => id === "wave" || id === "elite")) offers[0] = "wave";
  return offers;
}

function openEndlessBranchScreen() {
  const e = ensureEndlessState();
  const branches = endlessCfg().branches || [];
  // Ветка выбирается до первого боя круга: без showScreen модалка остаётся за пределами активного экрана.
  showScreen("battle");
  // Мутатор применяется только к боссу круга (узел 4/5) — не пугаем им на промежуточных ветках.
  const mutBase = (endlessCfg().mutators || []).find((m) => m.id === e.mutator) || null;
  const mut = (mutBase && e.node === 3) ? { ...mutBase, name: `Босс круга: ${mutBase.name}` } : null;
  renderForkModal(
    `КРУГ ${e.cycle} · УЗЕЛ ${e.node + 1}/5`,
    "Выбери ветку",
    `Волна ${state.endlessWave} · Талоны смены: ${e.tokens}`,
    null,
    mut
  );
  const receipt = campReceipt(e);
  if (receipt) {
    const slip = document.createElement("div");
    slip.className = "camp-receipt";
    slip.setAttribute("role", "status");
    slip.textContent = receipt;
    $("fork-options").appendChild(slip);
  }
  (e.offers || []).forEach((bid) => {
    const b = branches.find((x) => x.id === bid);
    if (!b) return;
    const imgName = bid === "event" ? "endless_boss" : `endless_${bid}`;
    const btn = addForkChoice(
      null,
      b.name.toUpperCase(),
      b.name,
      bid === "camp" ? campBranchText() : b.desc,
      () => chooseEndlessBranch(bid),
      `/game/assets/endless/${imgName}.png`,
      b.name
    );
    btn.dataset.endless = bid;
  });
}

async function chooseEndlessBranch(bid) {
  const e = ensureEndlessState();
  if (e.pending !== "branch" || e.branch) return;
  e.branch = bid;
  $("modal-fork").classList.add("hidden");
  if (state.endlessServer) {
    try {
      const route = await endlessApi("choose", { run_id: state.runId, choice: bid });
      applyEndlessRoute(route);
      e.pending = null;
      e.branch = null;
      saveRunProgress();
      if (route.node && (route.node.kind === "wave" || route.node.kind === "elite" || route.node.kind === "boss")) {
        startEncounter(0, 0);
      } else {
        startEndlessNode();
      }
      return;
    } catch (err) {
      console.warn("endless choose rejected", err);
      e.branch = null;
      startEndlessNode();
      return;
    }
  }
  if (bid === "wave" || bid === "elite") {
    e.kind = bid;
    e.pending = null;
    saveRunProgress();
    startEncounter(0, 0);
    return;
  }
  if (bid === "trader") { openTraderScreen(); return; }
  if (bid === "camp") { openCampScreen(); return; }
  openEndlessEvent();
}

function openTraderScreen() {
  const e = ensureEndlessState();
  e.pending = "trader";
  if (!e.stock.length) e.stock = (endlessCfg().trader || []).map((t) => t.id);
  saveRunProgress();
  renderForkModal(
    `ТОРГОВЕЦ · КРУГ ${e.cycle} · УЗЕЛ ${e.node + 1}/5`,
    "Полевой торговец",
    `Талоны смены: ${e.tokens}. Тугрики тут не ходят — платим талонами.`
  );
  (endlessCfg().trader || []).forEach((t) => {
    const bought = (e.bought || []).includes(t.id);
    const lbl = bought ? "КУПЛЕНО" : `${t.price} ТАЛ.`;
    const btn = addForkChoice(
      null,
      lbl,
      t.name,
      t.desc,
      () => buyTrader(t.id),
      "/game/assets/endless/endless_trader.png",
      lbl
    );
    btn.dataset.buy = t.id;
    if (bought) btn.disabled = true;
  });
  addForkChoice(
    null,
    "УЙТИ",
    "Закрыть лавку",
    "Дальше по кругу.",
    () => leaveEndlessTrader(),
    "/game/assets/endless/endless_leave.png",
    "Уйти"
  );
}

async function buyTrader(id) {
  const e = ensureEndlessState();
  if (e.pending !== "trader" || (e.bought || []).includes(id)) return;
  const t = (endlessCfg().trader || []).find((x) => x.id === id);
  if (!t || e.tokens < t.price) { logMsg("Не хватает талонов смены!"); return; }
  if (state.endlessServer) {
    try {
      const route = await endlessApi("trader", { run_id: state.runId, item_id: id });
      applyEndlessRoute(route);
      if (route.last_event && route.last_event.relic && typeof logMsg === "function") {
        logMsg(`Торговец выдал реликвию: ${route.last_event.relic}.`);
      }
      if ((id === "cd_reset" || id === "rage_boost") && typeof logMsg === "function") {
        logMsg("Эффект применится в начале следующего боя.");
      }
      saveRunProgress();
      openTraderScreen();
      return;
    } catch (err) {
      console.warn("endless trader rejected", err);
      if (await refreshEndlessConflict(err)) return;
      if (typeof showToast === "function") showToast("Сервер не подтвердил покупку. Талоны не списаны.");
      return;
    }
  }
  e.tokens -= t.price;
  e.bought.push(id);
  if (id === "potion_full") {
    state.hero.hp = state.hero.maxHp;
  } else if (id === "relic") {
    grantForkItem("rare");
  } else if (id === "cd_reset") {
    state.cardCooldowns = {};
    Object.values(state.allies || {}).forEach((al) => { al.cd = 0; });
  } else if (id === "buff_copy") {
    e.buffs.atk = Math.max(e.buffs.atk || 0, (endlessCfg().buff || {}).fights || 3);
  } else if (id === "max_hp_up") {
    state.hero.maxHp += 12;
    state.hero.hp = Math.min(state.hero.maxHp, state.hero.hp + 12);
  } else if (id === "epic_relic") {
    grantForkItem("epic");
  } else if (id === "buff_summon") {
    e.buffs.summon = Math.max(e.buffs.summon || 0, (endlessCfg().buff || {}).fights || 3);
  } else if (id === "rage_boost") {
    state.hero.rage = Math.min(100, (state.hero.rage || 0) + 50);
  }
  saveRunProgress();
  openTraderScreen();
}

function openEndlessEvent(force) {
  const e = ensureEndlessState();
  e.pending = "event";
  const chest = force === "chest" || (!force && Math.random() < 0.5);
  if (chest) {
    e.fog = "chest";
    saveRunProgress();
    renderForkModal("СУНДУК · ТАЛОНЫ СМЕНЫ", "Сундук с реликвиями", "Старый ящик смены: внутри пыль и одна вещь.");
    addForkChoice(null, "ОТКРЫТЬ", "Открыть сундук", "Редкий+ предмет и 1 талон.", () => {
      $("modal-fork").classList.add("hidden");
      grantForkItem("rare");
      e.tokens += (((endlessCfg().tokens || {}).event) || 1);
      finishEndlessEventChoice("chest");
    });
    return;
  }
  const events = forkData().events || [];
  let pool = events.filter((x) => !(e.seen || []).includes(x.id));
  if (!pool.length) { e.seen = []; pool = events; }
  const forced = force && events.find((x) => x.id === force);
  const ev = forced || pool[Math.floor(Math.random() * pool.length)];
  if (!ev) { e.tokens += 1; finishEndlessEventChoice("empty"); return; }
  e.fog = ev.id;
  saveRunProgress();
  renderForkModal(ev.tag || "ДЫМ'ОК · ИСТОРИЯ", ev.title, ev.text, ev.art || null);
  (ev.choices || []).forEach((ch, idx) => {
    const btn = addForkChoice(null, `ВАРИАНТ ${idx + 1}`, ch.label, ch.desc || "", () => applyEndlessChoice(ch));
    btn.dataset.opt = String(idx);
    btn.dataset.safe = ch.safe ? "1" : "0";
  });
}

async function applyEndlessChoice(ch) {
  const e = ensureEndlessState();
  $("modal-fork").classList.add("hidden");
  const h = state.hero;
  if (ch.hp) {
    h.hp = Math.max(1, Math.min(h.maxHp, h.hp + ch.hp));
  }
  if (ch.atk) e.atkPct = Math.round(((e.atkPct || 0) + ch.atk) * 100) / 100;
  if (ch.tug) e.tokens += Math.max(1, Math.round(ch.tug * 20));
  if (ch.item) grantForkItem(ch.item);
  if (e.fog && e.fog !== "chest" && !(e.seen || []).includes(e.fog)) e.seen = [...(e.seen || []), e.fog];
  if (state.endlessServer) {
    try {
      const route = await endlessApi("complete", {
        run_id: state.runId,
        transition_id: `event:${e.cycle}:${e.node}:${e.fog || "event"}`,
        choice: String(e.fog || "event")
      });
      applyEndlessRoute(route);
    } catch (err) {
      console.warn("endless event rejected", err);
      $("modal-fork").classList.remove("hidden");
      if (typeof showToast === "function") showToast("Сервер не подтвердил событие. Попробуй ещё раз.");
      return;
    }
  }
  finishEndlessNode();
}

async function completeEndlessServerChoice(choice, transitionId) {
  if (!state.endlessServer) { finishEndlessNode(); return; }
  const e = ensureEndlessState();
  try {
    const route = await endlessApi("complete", {
      run_id: state.runId,
      transition_id: transitionId || `${choice}:${e.cycle}:${e.node}`,
      choice,
      expected_version: e.stateVersion || 0
    });
    applyEndlessRoute(route);
    await finishEndlessNode();
  } catch (err) {
    console.warn("endless noncombat completion rejected", err);
    if (await refreshEndlessConflict(err)) return;
    if (typeof showToast === "function") showToast("Сервер не подтвердил узел. Попробуй ещё раз.");
  }
}

function leaveEndlessTrader() {
  completeEndlessServerChoice("leave");
}

function finishEndlessEventChoice(choice) {
  completeEndlessServerChoice(choice);
}

async function finishEndlessNode() {
  const e = ensureEndlessState();
  e.pending = null;
  e.branch = null;
  e.kind = null;
  e.stock = [];
  e.bought = [];
  e.fog = null;
  if (state.endlessServer) {
    try {
      const route = await endlessApi("state", { run_id: state.runId });
      applyEndlessRoute(route);
    } catch (err) {
      console.warn("endless state refresh failed", err);
    }
    saveRunProgress();
    startEndlessNode();
    if (e.kind === "boss" && recentCamp(e)) showToast(campReceipt(e));
    return;
  }
  e.node += 1;
  if (e.node >= 5) {
    e.cycle += 1;
    e.node = 0;
    const muts = endlessCfg().mutators || [];
    const next = muts[(e.cycle - 1) % Math.max(1, muts.length)];
    e.mutator = (next && next.id) || null;
  }
  saveRunProgress();
  startEndlessNode();
  if (e.kind === "boss" && recentCamp(e)) showToast(campReceipt(e));
}

async function resumeEndlessNode() {
  const e = ensureEndlessState();
  if (typeof SERVER_ACTIVE_BATTLE !== "undefined" && SERVER_ACTIVE_BATTLE
    && SERVER_ACTIVE_BATTLE.status === "active" && SERVER_ACTIVE_BATTLE.mode === "endless") {
    return false;
  }
  if (state.endlessServer) {
    try {
      const route = await endlessApi("state", { run_id: state.runId });
      applyEndlessRoute(route);
      startEndlessNode();
      return true;
    } catch (err) {
      console.warn("endless resume failed; keeping local state", err);
    }
  }
  if (e.pending === "branch") { openEndlessBranchScreen(); return true; }
  if (e.pending === "trader") { openTraderScreen(); return true; }
  if (e.pending === "camp") { openCampScreen(); return true; }
  if (e.pending === "event") { openEndlessEvent(e.fog === "chest" ? "chest" : e.fog); return true; }
  return false;
}

function applyEndlessMutatorToBattle(mutatorId) {
  const mut = (endlessCfg().mutators || []).find((m) => m.id === mutatorId);
  if (!mut) return;
  if (mut.heal_cut) state.hero.healCutPct = mut.heal_cut;
  if (mut.poison) state.hero.poison = (state.hero.poison || 0) + mut.poison;
  if (mut.hero_frost) state.hero.frostTurns = Math.max(state.hero.frostTurns || 0, mut.hero_frost);
  if (mut.hero_crit) state.hero.critBuffTurns = Math.max(state.hero.critBuffTurns || 0, 99), state.hero.critBuffPct = Math.max(state.hero.critBuffPct || 0, mut.hero_crit);
  if (mut.enemy_atk) state.boss.atkBonus = (state.boss.atkBonus || 0) + mut.enemy_atk;
  if (mut.boss_reflect) state.boss.reflectTurns = Math.max(state.boss.reflectTurns || 0, mut.boss_reflect);
  if (mut.boss_shield) state.boss.block = (state.boss.block || 0) + mut.boss_shield;
  if (mut.boss_rage_drain) state.boss.mechanic = { id: "rage_drain_hit", val: mut.boss_rage_drain, label: `Выгорание -${mut.boss_rage_drain}%`, desc: mut.desc };
  if (mut.tax) {
    state.boss.mechanic = { id: "debt_tax", val: mut.tax, label: `Налог +${mut.tax} ОД`, desc: mut.desc };
    state.boss.mechanicId = mut.id;
  }
  logMsg(`МУТАТОР: ${mut.name} — ${mut.desc}`);
}




function renderTelegramChatHtml(messages) {
  if (!Array.isArray(messages) || !messages.length) return "";
  return `<div class="tg-chat-feed">${messages.map((m) => {
    const side = m.self ? " is-self" : "";
    const sender = escHtml(m.sender || "Неизвестный");
    const text = escHtml(m.text || "");
    const time = m.time ? `<span class="tg-msg-time">${escHtml(m.time)}</span>` : "";
    return `<div class="tg-msg${side}"><div class="tg-msg-sender">${sender}</div><div class="tg-msg-text">${text}</div>${time}</div>`;
  }).join("")}</div>`;
}

function renderComicFramesHtml(frames) {
  if (!Array.isArray(frames) || !frames.length) return "";
  return `<div class="comic-strip">${frames.map((f, idx) => {
    const cap = f.caption ? `<div class="comic-caption">${escHtml(f.caption)}</div>` : "";
    const img = f.art ? `<img class="comic-art" src="${escHtml(f.art)}" alt="Кадр ${idx + 1}" />` : "";
    return `<div class="comic-frame">${img}${cap}</div>`;
  }).join("")}</div>`;
}

function renderRelationsMatrixHtml(relations) {
  if (!Array.isArray(relations) || !relations.length) {
    return '<div class="muted">Отношения в компании пока нейтральные (Норм).</div>';
  }
  return `<div class="relations-grid">${relations.map((r) => {
    const label = escHtml(r.tier?.label || "Норм");
    const tierId = escHtml(r.tier?.id || "norm");
    return `<div class="rel-card tier-${tierId}"><span class="rel-pair">${escHtml(r.from_id)} → ${escHtml(r.to_id)}</span><span class="rel-tier">${label}</span></div>`;
  }).join("")}</div>`;
}
