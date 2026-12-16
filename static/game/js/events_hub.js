// Module: events_hub.js — хаб ивентов: активный рейд + архив с соло-перепрохождением.

let eventsHubData = null;
let eventsHubTab = "active";
let eventsHubLoading = false;

function findRaidEventCfg(eventId) {
  const list = (CONFIG && Array.isArray(CONFIG.raid_events)) ? CONFIG.raid_events : (CONFIG && CONFIG.raid_event ? [CONFIG.raid_event] : []);
  return list.find((e) => e && e.id === eventId) || (CONFIG && CONFIG.raid_event) || null;
}

function setEventsHubTab(tab) {
  eventsHubTab = tab === "archive" ? "archive" : "active";
  renderEventsHub();
}

function renderEventsHubTabs() {
  document.querySelectorAll("#events-tabs .db-filter-btn").forEach((btn) => {
    const key = btn.dataset.eventsTab || "active";
    btn.classList.toggle("active", key === eventsHubTab);
    btn.onclick = () => {
      sfx("click");
      setEventsHubTab(key);
    };
  });
}

function eventsHubCrown(rank) {
  return rank <= 3 ? ` <img src="/game/assets/icons/icon_crown.png" class="px-ico-sm crown-ico" alt="Корона" />` : "";
}

function renderEventsHubRows(rows) {
  if (!Array.isArray(rows) || !rows.length) {
    return `<div class="muted">Пока пусто.</div>`;
  }
  return rows.slice(0, 10).map((r, i) => {
    const rank = r.rank || (i + 1);
    const uname = r.username ? ` <span class="muted">(@${escHtml(r.username)})</span>` : "";
    return `
      <div class="lb-item">
        <div>
          <strong>#${rank} ${escHtml(r.display_name || "Игрок")}${uname}${eventsHubCrown(rank)}</strong>
          <div class="muted">Кентов: ${r.kents_killed || 0}</div>
        </div>
        <div style="text-align:right;">
          <strong style="color:#ff7ac6;font-size:15px;font-family:var(--font-pixel);">${Number(r.total_damage || 0).toLocaleString("ru-RU")}</strong>
          <div class="muted">урон</div>
        </div>
      </div>`;
  }).join("");
}

function renderEventsHubCard(ev, isActive) {
  const cfg = findRaidEventCfg(ev.event_id) || {};
  const boss = cfg.boss || {};
  const art = boss.art || "/game/assets/card_back.jpg";
  const maxHp = Math.max(1, ev.max_hp || 1);
  const curHp = Math.max(0, ev.current_hp != null ? ev.current_hp : maxHp);
  const pct = Math.max(0, Math.min(100, (curHp / maxHp) * 100));
  const title = escHtml(ev.title || "Ивент");
  const bossName = escHtml(ev.boss_name || "Босс");
  const rating = boss.rating ? `<span class="rating-chip">${boss.rating}/10</span>` : "";
  const phases = (boss.phases || []).map((p) => `
    <button class="dossier-creep-btn js-event-phase" type="button" data-phase-title="${escHtml(p.title || `Фаза ${p.phase}`)}" data-phase-desc="${escHtml(p.desc || `Фаза ${p.phase} босса ${boss.name || ""}`)}">
      <img src="${escHtml(p.art || art)}" onerror="this.src='/game/assets/card_back.jpg'" alt="Фаза ${p.phase}" />
      <span>Фаза ${p.phase}</span>
    </button>`).join("");

  if (isActive) {
    return `
      <div class="dossier-item">
        <img src="${escHtml(art)}" onerror="this.src='/game/assets/card_back.jpg'" alt="${bossName}" />
        <div class="dossier-meta">
          <div><strong>${bossName}</strong>${rating}</div>
          <div style="color:#d8b870;margin:2px 0;">${title} · HP ${curHp.toLocaleString("ru-RU")} / ${maxHp.toLocaleString("ru-RU")}</div>
          <div class="hp-bar-wrap raid-hp-mini" style="margin:6px 0;"><div class="hp-fill hp-boss" style="width:${pct}%"></div></div>
          <div class="dossier-creeps-row">${phases}</div>
          <button id="events-active-fight" class="btn-primary" type="button" style="width:100%;margin-top:8px;">В БОЙ</button>
          <div style="margin-top:8px;">${renderEventsHubRows(ev.leaderboard || [])}</div>
        </div>
      </div>`;
  }

  const my = ev.my || {};
  const runState = my.run_state || {};
  const inProgress = (Number(runState.kents_killed) || 0) > 0 || (Number(runState.phase_index) || 0) > 0;
  const lore = (boss.bio || "").slice(0, 240);
  return `
    <div class="dossier-item">
      <img src="${escHtml(art)}" onerror="this.src='/game/assets/card_back.jpg'" alt="${bossName}" />
      <div class="dossier-meta">
        <div><strong>${bossName}</strong><span class="rating-chip">АРХИВ</span></div>
        <div style="color:#d8b870;margin:2px 0;">${title}</div>
        <div class="muted">${escHtml(lore)}</div>
        <div style="margin:8px 0 4px;">${renderEventsHubRows(ev.hall_of_fame || [])}</div>
        <div class="muted">Топ-3 первого закрытия — навсегда. Закрытий в соло: ${my.completions_count || 0}.</div>
        <button class="btn-primary js-events-solo" type="button" data-event-id="${escHtml(ev.event_id || "")}" style="width:100%;margin-top:8px;">${inProgress ? "ПРОДОЛЖИТЬ ЗАБЕГ" : "ПЕРЕПРОЙТИ В СОЛО (30–40 МИН)"}</button>
      </div>
    </div>`;
}

function renderEventsHub() {
  renderEventsHubTabs();
  const body = $("events-hub-body");
  if (!body) return;
  if (!TOKEN) {
    body.innerHTML = `<div class="dossier-item"><div class="dossier-meta"><strong>Мировые ивенты и Зал славы</strong><div class="muted" style="margin:6px 0;">Войди через Telegram, чтобы участвовать в мировых рейдах и перепроходить архивных боссов.</div><button class="btn-secondary" data-open-auth type="button">ВОЙТИ ЧЕРЕЗ TELEGRAM</button></div></div>`;
    return;
  }
  if (!eventsHubData) {
    body.innerHTML = `<div class="dossier-item"><div class="dossier-meta">${eventsHubLoading ? "Загрузка ивентов…" : "Не удалось загрузить ивенты. Попробуй ещё раз."}</div></div>`;
    return;
  }
  const list = (eventsHubTab === "archive" ? eventsHubData.archive : eventsHubData.active) || [];
  if (!list.length) {
    body.innerHTML = `<div class="dossier-item"><div class="dossier-meta">Здесь пока пусто.</div></div>`;
    return;
  }
  body.innerHTML = list.map((ev) => renderEventsHubCard(ev, eventsHubTab !== "archive")).join("");
  const fightBtn = $("events-active-fight");
  if (fightBtn) fightBtn.onclick = () => { sfx("click"); startRaidRun(); };
  document.querySelectorAll("#events-hub-body .js-event-phase").forEach((btn) => {
    btn.onclick = () => {
      sfx("click");
      if (typeof showToast === "function") {
        showToast(`${btn.dataset.phaseTitle}: ${btn.dataset.phaseDesc}`);
      }
    };
  });
  document.querySelectorAll("#events-hub-body .js-events-solo").forEach((btn) => {
    btn.onclick = () => {
      sfx("click");
      startSoloFromHub(btn.dataset.eventId || "");
    };
  });
}

async function loadEventsHub() {
  if (!TOKEN || typeof fetch !== "function") return;
  try {
    const resp = await fetch("/api/game/events/hub", { headers: authHeaders() });
    const d = await resp.json();
    if (d && d.ok) eventsHubData = d;
  } catch (_) {}
}

async function showEventsHub() {
  eventsHubLoading = true;
  eventsHubTab = eventsHubTab || "active";
  renderEventsHub();
  showScreen("events");
  await loadEventsHub();
  eventsHubLoading = false;
  renderEventsHub();
}

async function startSoloFromHub(eventId) {
  if (!eventId || !TOKEN || typeof fetch !== "function") return;
  try {
    const resp = await fetch("/api/game/raid/solo/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: TOKEN, event_id: eventId })
    });
    const d = await resp.json();
    if (d && d.ok && d.run) {
      const runState = d.run.run_state || d.run;
      startSoloRaidRun(eventId, runState);
    }
  } catch (_) {}
}

if ($("btn-events-hub")) {
  $("btn-events-hub").onclick = () => {
    sfx("click");
    showEventsHub();
  };
}
