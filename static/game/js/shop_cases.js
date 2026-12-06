// Module: shop_cases.js — Clash Royale Daily Showcase, Genshin Impact Pity Cases, Hero Unlocks & Achievements

let shopTab = "daily";
let achFilter = "all";
let paymentConfigPromise = null;

async function loadPaymentConfig() {
  if (paymentConfigPromise) return paymentConfigPromise;
  paymentConfigPromise = apiFetch("/api/game/payments/config", { cache: "no-store" }, 5000)
    .then((resp) => (resp.ok ? resp.json() : { enabled: false, products: [] }))
    .catch(() => ({ enabled: false, products: [] }));
  return paymentConfigPromise;
}

async function waitForPayment(orderId) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    try {
      const resp = await apiFetch(`/api/game/payments/status?order_id=${encodeURIComponent(orderId)}`, {
        headers: authHeaders(), cache: "no-store",
      }, 5000);
      if (!resp.ok) continue;
      const data = await resp.json();
      if (data?.order?.status === "delivered") {
        await refreshAfterPayment();
        return;
      }
    } catch (_) {}
  }
  showToast("Платёж ещё обрабатывается. Загляни в магазин через минуту.");
}

async function refreshAfterPayment() {
  try {
    const resp = await apiFetch("/api/game/meta/state", { headers: authHeaders(), cache: "no-store" }, 8000);
    if (!resp.ok) return;
    const data = await resp.json();
    if (META) {
      META.profile = data.profile;
      META.daily_shop = data.daily_shop;
      META.cards = data.cards;
    }
    renderShopScreen();
    renderMenuProfile();
  } catch (_) {}
}

const RARITY_LABEL_RU = { common: "ОБЫЧНАЯ", rare: "РЕДКАЯ", epic: "ЭПИЧЕСКАЯ", legendary: "ЛЕГЕНДАРНАЯ" };

function showShopNeedToast(price) {
  showToast(`Нужно ${price} Тугр. — забери в Наградах или заработай в забеге`);
  const tg = window.Telegram && window.Telegram.WebApp;
  if (tg && tg.HapticFeedback && typeof tg.HapticFeedback.notificationOccurred === "function") {
    try { tg.HapticFeedback.notificationOccurred("warning"); } catch (_) {}
  }
}

function renderShopScreen() {
  const pill = $("shop-tugriki-pill");
  if (!META || !META.profile) {
    const body = $("shop-tab-body");
    if (body) body.innerHTML = `<div class="muted">Авторизуйся через Telegram, чтобы открывать кейсы и покупать карты.</div><button class="btn-secondary" data-open-auth type="button">ВОЙТИ ЧЕРЕЗ TELEGRAM</button>`;
    return;
  }
  if (pill) {
    const paid = Math.max(0, Number(META.profile.tugriki_paid) || 0);
    pill.textContent = paid > 0
      ? `${META.profile.tugriki} Тугр. · куплено ${paid}`
      : `${META.profile.tugriki} Тугр.`;
  }
  document.querySelectorAll("#shop-tabs .db-filter-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.stab === shopTab);
    b.onclick = () => {
      sfx("click");
      shopTab = b.dataset.stab || "daily";
      renderShopScreen();
    };
  });

  const body = $("shop-tab-body");
  if (!body) return;
  const mc = (CONFIG && CONFIG.meta_config) || {};
  if (shopTab === "daily") renderDailyShowcase(body);
  else if (shopTab === "cases") renderCasesTab(body, mc);
  else if (shopTab === "heroes") renderHeroesShopTab(body, mc);
}

function renderDailyShowcase(body) {
  const shop = META.daily_shop || { slots: [], reroll_cost: 50 };
  const dq = (META.daily_quests && Array.isArray(META.daily_quests.quests)) ? META.daily_quests : ((META.profile.stats && META.profile.stats.daily_quests) || { quests: [] });
  const owned = META.cards || {};
  let html = "";
  if (Array.isArray(dq.quests) && dq.quests.length) {
    html += `<div class="daily-quests-box"><div class="shop-top-row"><strong>ЕЖЕДНЕВНЫЕ ЗАДАНИЯ</strong><span class="muted">Сброс 00:00 МСК</span></div><div class="dq-list">`;
    dq.quests.forEach((q) => {
      const done = (q.progress || 0) >= (q.goal || 1);
      html += `<div class="dq-row ${q.claimed ? "is-claimed" : done ? "is-ready" : ""}">
        <div class="dq-info"><strong>${escHtml(q.title)}</strong><div class="muted">${Math.min(q.goal, q.progress || 0)} / ${q.goal} · Награда: ${q.reward} Тугр.</div></div>
        <button class="btn-small btn-dq-claim" data-qid="${escHtml(q.id)}" ${q.claimed || !done ? "disabled" : ""}>${q.claimed ? "ЗАБРАНО" : done ? "ЗАБРАТЬ" : "В ПРОЦЕССЕ"}</button>
      </div>`;
    });
    html += `</div></div>`;
  }
  html += `
    <div class="shop-top-row">
      <div class="muted">Ежедневная витрина · Обновляется в 00:00 МСК</div>
      <button id="btn-daily-reroll" class="btn-small">ОБНОВИТЬ (${shop.reroll_cost} Тугр.)</button>
    </div>
    <div class="daily-grid">
  `;
  (shop.slots || []).forEach((sl) => {
    const card = (CONFIG && CONFIG.cards && CONFIG.cards[sl.card_id]) || { name: sl.card_id, art: "" };
    const curLv = owned[sl.card_id] || 0;
    html += `<div class="daily-slot-card rarity-${sl.rarity} ${sl.bought ? "is-bought" : ""}">
      ${sl.discount_pct ? `<span class="discount-badge">-${sl.discount_pct}%</span>` : ""}
      <img src="${escHtml(card.art || "/game/assets/card_back.jpg")}" alt="" />
      <strong class="daily-card-name">${escHtml(card.name)}</strong>
      <div class="muted">${RARITY_LABEL_RU[sl.rarity] || RARITY_LABEL_RU.common} · ${curLv > 0 ? `Ур. ${curLv} » ${Math.min(10, curLv + 1)}` : "НОВАЯ (Ур. 1)"}</div>
      <button class="btn-play btn-daily-buy" data-slot="${sl.slot}" ${sl.bought ? "disabled" : ""}>
        ${sl.bought ? "КУПЛЕНО" : `${sl.price} ТУГР.`}
      </button>
    </div>`;
  });
  html += `</div><div id="payment-packs"></div>`;
  body.innerHTML = html;
  renderPaymentPacks();

  const rerollBtn = $("btn-daily-reroll");
  if (rerollBtn) {
    rerollBtn.onclick = async () => {
      const res = await metaApiPost("/api/game/shop/daily/reroll");
      if (!res.ok) return showToast(res.error || "Ошибка");
      META.daily_shop = res.shop;
      META.profile.tugriki = res.tugriki;
      sfx("deal");
      renderShopScreen();
      renderMenuProfile();
    };
  }
  body.querySelectorAll(".btn-dq-claim").forEach((btn) => {
    btn.onclick = async () => {
      const res = await metaApiPost("/api/game/meta/daily-quest/claim", { quest_id: btn.dataset.qid });
      if (!res.ok) return showToast(res.error || "Ошибка");
      META.daily_quests = res.daily_quests;
      META.profile.tugriki = res.tugriki;
      if (META.profile.stats) META.profile.stats.daily_quests = res.daily_quests;
      sfx("heal");
      showToast(`+${res.reward} Тугриков!`);
      renderShopScreen();
      renderMenuProfile();
    };
  });
  body.querySelectorAll(".btn-daily-buy").forEach((btn) => {
    btn.onclick = async () => {
      const res = await metaApiPost("/api/game/shop/daily/buy", { slot: Number(btn.dataset.slot) });
      if (!res.ok) return showToast(res.error || "Ошибка покупки");
      META.daily_shop = res.shop;
      META.cards = res.cards;
      META.profile.tugriki = res.tugriki;
      sfx("heal");
      renderShopScreen();
      renderMenuProfile();
    };
  });
}

function renderPaymentPacks() {
  const host = $("payment-packs");
  if (!host || (typeof GUEST_MODE !== "undefined" && GUEST_MODE)) return;
  loadPaymentConfig().then((cfg) => {
    if (!host.isConnected || !cfg || !cfg.enabled || !Array.isArray(cfg.products) || !cfg.products.length) return;
    host.innerHTML = `<div class="daily-quests-box"><div class="shop-top-row"><strong>ПОПОЛНИТЬ БАЛАНС</strong><span class="muted">Telegram Stars · XTR</span></div><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px;">${cfg.products.map((p) => `
      <button class="btn-secondary btn-payment-pack" data-sku="${escHtml(p.sku)}" type="button" style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
        <strong>${escHtml(p.title)}</strong><span>${Number(p.stars) || 0} ⭐</span>
      </button>`).join("")}</div><div class="muted" style="margin-top:6px;">Оплата проходит в Telegram. Купленные Тугрики нельзя тратить на случайные кейсы и ежедневную витрину — только на детерминированные покупки. После возврата обнови экран магазина.</div><div id="payment-history" class="muted" style="margin-top:6px;"></div></div>`;
    apiFetch("/api/game/payments/history", { headers: authHeaders(), cache: "no-store" }, 5000).then((r) => r.json()).then((data) => {
      const box = host.querySelector("#payment-history");
      if (!box || !data || !data.ok || !Array.isArray(data.orders) || !data.orders.length) return;
      const labels = { pending: "ожидает", paid: "оплачен", delivered: "зачислен", refunded: "возврат", failed: "ошибка" };
      box.innerHTML = "Последние покупки: " + data.orders.slice(0, 5).map((o) =>
        `${escHtml(o.sku)} — ${Number(o.amount_xtr) || 0} ⭐ (${labels[o.status] || escHtml(o.status)})`
      ).join("; ");
    }).catch(() => {});
    host.querySelectorAll(".btn-payment-pack").forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        const res = await metaApiPost("/api/game/payments/invoice", { sku: btn.dataset.sku });
        if (!res.ok) {
          btn.disabled = false;
          return showToast(res.error || "Не удалось создать счёт");
        }
        const tg = window.Telegram && window.Telegram.WebApp;
        if (tg && typeof tg.openInvoice === "function") {
          tg.openInvoice(res.invoice_link, (status) => {
            btn.disabled = false;
            if (status === "paid") {
              showToast("Оплата получена — проверяю зачисление");
              waitForPayment(res.order_id);
            }
          });
        } else {
          btn.disabled = false;
          window.open(res.invoice_link, "_blank", "noopener");
          showToast("Оплата открыта в новой вкладке");
        }
      };
    });
  });
}

function newCasePurchaseId() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return `case-${window.crypto.randomUUID()}`;
  }
  return `case-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function renderCasesTab(body, mc) {
  const banners = Object.values(mc.case_banners || {});
  const pity = META.pity || {};
  const freeStd = (META.profile.stats && META.profile.stats.free_standard_cases) || 0;
  let html = `<div class="cases-list">`;
  banners.forEach((b) => {
    const p = pity[b.id] || { pulls_since_leg: 0, leg_hard_pity: b.leg_hard_pity };
    const pct = Math.min(100, Math.round((p.pulls_since_leg / p.leg_hard_pity) * 100));
    const useFree = b.id === "standard" && freeStd > 0;
    const caseIco = b.icon || `/game/assets/cases/case_${b.id}.png`;
    html += `<div class="case-banner-card" style="border-color:${b.accent}">
      <div class="case-head">
        <div class="case-head-left">
          <img class="case-banner-ico" src="${escHtml(caseIco)}" alt="" />
          <div>
            <strong>${escHtml(b.name)}</strong>
            <div class="muted">${escHtml(b.subtitle)}</div>
          </div>
        </div>
        <div class="case-open-actions">
          <button class="btn-primary btn-open-case" data-bid="${b.id}" data-count="1" data-price="${b.price}" data-free="${useFree ? 1 : 0}">
            ${useFree ? `БЕСПЛАТНО (${freeStd})` : `ОТКРЫТЬ · ${b.price}`}
          </button>
          <button class="btn-secondary btn-open-case" data-bid="${b.id}" data-count="5" data-price="${b.price * Math.max(0, 5 - (useFree ? freeStd : 0))}" data-free="${useFree && freeStd >= 5 ? 1 : 0}">
            ×5 · ${useFree ? Math.max(0, 5 - freeStd) * b.price : b.price * 5}
          </button>
        </div>
      </div>
      <p class="muted">${escHtml(b.desc)}</p>
      <div class="pity-bar-wrap">
        <div class="pity-bar-fill" style="width:${pct}%;background:${b.accent}"></div>
        <span>Гарант легендарки: ${p.pulls_since_leg} / ${p.leg_hard_pity} кейсов</span>
      </div>
    </div>`;
  });
  html += `</div>`;
  body.innerHTML = html;

  body.querySelectorAll(".btn-open-case").forEach((btn) => {
    const price = Number(btn.dataset.price) || 0;
    const isFree = btn.dataset.free === "1";
    const affordable = isFree || price === 0 ? true : ((META.profile.tugriki || 0) >= price);
    btn.setAttribute("aria-disabled", affordable ? "false" : "true");
    btn.onclick = async () => {
      if (btn.dataset.busy === "1") return;
      if (btn.getAttribute("aria-disabled") === "true") {
        showShopNeedToast(price);
        return;
      }
      btn.dataset.busy = "1";
      btn.classList.add("is-busy");
      const cnt = Number(btn.dataset.count) === 5 ? 5 : 1;
      // Keep the id on the button across a network failure so a retry asks the
      // server for the same immutable reward instead of charging twice.
      const purchaseId = btn.dataset.purchaseId || newCasePurchaseId();
      btn.dataset.purchaseId = purchaseId;
      const res = await metaApiPost("/api/game/shop/case/open", {
        banner_id: btn.dataset.bid,
        count: cnt,
        purchase_id: purchaseId
      });
      btn.dataset.busy = "0";
      btn.classList.remove("is-busy");
      if (!res.ok) return showToast(res.error || "Не удалось открыть кейс");
      delete btn.dataset.purchaseId;
      META.pity = res.pity;
      META.cards = res.cards;
      META.profile.tugriki = res.tugriki;
      if (META.profile.stats) META.profile.stats.free_standard_cases = res.free_standard_cases;
      renderShopScreen();
      renderMenuProfile();
      playGenshinCaseAnimation(res);
    };
  });
}

function playGenshinCaseAnimation(res) {
  const modal = $("case-open-modal");
  const cometStage = $("case-comet-stage");
  const rouletteStage = $("case-roulette-stage");
  const rouletteTrack = $("case-roulette-track");
  const cardsStage = $("case-cards-stage");
  const revAllBtn = $("btn-case-reveal-all");
  const closeBtn = $("btn-case-close");
  if (!modal) return;

  const high = res.highest_rarity || "common";
  const rewards = res.rewards || [];
  const rankOrd = { common: 0, rare: 1, epic: 2, legendary: 3 };
  const topRw = rewards.slice().sort((a, b) => (rankOrd[b.rarity] || 0) - (rankOrd[a.rarity] || 0))[0] || rewards[0];
  modal.className = `modal rarity-glow-${high}`;
  if (cometStage) cometStage.classList.add("hidden");
  cardsStage.classList.add("hidden");
  cardsStage.innerHTML = "";
  revAllBtn.classList.add("hidden");
  closeBtn.classList.add("hidden");

  // TastyDrop-style spinning roulette tape (skip for x5 multi-pull)
  const spinMs = rewards.length > 3 ? 0 : VIS(3000 + Math.floor(Math.random() * 2001));
  const pool = Object.values((CONFIG && CONFIG.cards) || {});
  const WIN_IDX = 30;
  const TOTAL_SLOTS = 36;
  if (spinMs > 0 && rouletteStage && rouletteTrack && topRw && pool.length) {
    rouletteStage.classList.remove("hidden");
    rouletteTrack.style.transition = "none";
    rouletteTrack.style.transform = "translateX(0px)";
    let trackHtml = "";
    for (let i = 0; i < TOTAL_SLOTS; i++) {
      const isWin = i === WIN_IDX;
      const c = isWin ? ((CONFIG.cards && CONFIG.cards[topRw.card_id]) || { name: topRw.name, rarity: topRw.rarity }) : pool[Math.floor(Math.random() * pool.length)];
      const rar = isWin ? topRw.rarity : (c.rarity || "common");
      trackHtml += `<div class="case-roulette-item rarity-${rar} ${isWin ? "is-winner" : ""}">
        <img src="${escHtml(c.art || "/game/assets/card_back.jpg")}" alt="" />
        <span>${escHtml(c.name || "")}</span>
      </div>`;
    }
    rouletteTrack.innerHTML = trackHtml;
    sfx("deal");
    setTimeout(() => {
      const itemW = 86;
      const stageW = rouletteStage.clientWidth || 300;
      const offset = WIN_IDX * itemW - stageW / 2 + itemW / 2 + Math.round((Math.random() - 0.5) * 20);
      rouletteTrack.style.transition = `transform ${spinMs}ms cubic-bezier(0.08, 0.88, 0.18, 1)`;
      rouletteTrack.style.transform = `translateX(-${Math.max(0, offset)}px)`;
    }, 30);
  }

  sfx(high === "legendary" ? "ult" : high === "epic" ? "allyUlt" : "deal");
  if (high === "legendary") {
    shakeApp();
    haptic("heavy");
  } else if (high === "epic") {
    haptic("light");
  }

  setTimeout(() => {
    if (rouletteStage) rouletteStage.classList.add("hidden");
    cardsStage.classList.remove("hidden");
    revAllBtn.classList.remove("hidden");

    rewards.forEach((rw, idx) => {
      const card = (CONFIG && CONFIG.cards && CONFIG.cards[rw.card_id]) || {};
      const slot = document.createElement("div");
      slot.className = `case-flip-card rarity-${rw.rarity}`;
      slot.style.animationDelay = `${VIS(idx * 60)}ms`;
      const stampTxt = rw.status === "new" ? "НОВАЯ!" : rw.status === "upgrade" ? `+1 УР. (Ур.${rw.level})` : `MAX +${rw.tugriki} Тугр.`;
      slot.innerHTML = `
        <div class="case-flip-back"><span>?</span><small>${RARITY_LABEL_RU[rw.rarity] || RARITY_LABEL_RU.common}</small></div>
        <div class="case-flip-front hidden">
          <img src="${escHtml(card.art || "/game/assets/card_back.jpg")}" alt="" />
          <strong>${escHtml(rw.name)}</strong>
          <span class="case-stamp stamp-${rw.status}">${stampTxt}</span>
        </div>
      `;
      const revealOne = () => {
        if (slot.classList.contains("is-revealed")) return;
        slot.classList.add("is-revealed");
        slot.querySelector(".case-flip-back").classList.add("hidden");
        slot.querySelector(".case-flip-front").classList.remove("hidden");
        triggerAnim(slot, "case-reveal-pop");
        if (rw.rarity === "legendary") {
          sfx("win");
          haptic("success");
          shakeApp();
          spawnParticles(cardsStage, 10, "px-spark", { color: "#ffd24d", spread: true, dist: 54, dur: VIS(700) });
        } else {
          sfx("cardSelect");
        }
        if (cardsStage.querySelectorAll(".is-revealed").length === rewards.length) {
          revAllBtn.classList.add("hidden");
          closeBtn.classList.remove("hidden");
        }
      };
      slot.onclick = revealOne;
      cardsStage.appendChild(slot);
    });

    revAllBtn.onclick = () => {
      sfx("revealAll");
      cardsStage.querySelectorAll(".case-flip-card").forEach((c) => c.click());
    };
  }, spinMs + VIS(150));

  closeBtn.onclick = () => {
    modal.classList.add("hidden");
    sfx("click");
  };
}

function renderHeroesShopTab(body, mc) {
  const roster = mc.hero_roster || [];
  const unlocked = new Set(META.profile.unlocked_heroes || ["tanya"]);
  const activeHero = META.profile.active_hero || "tanya";
  let html = `<div class="muted" style="margin-bottom:6px;">Выбранный герой играет и в сюжете, и в Бесконечности. История рассказана от лица Тани; остальные герои также доступны как напарники.</div><div class="heroes-shop-grid">`;
  roster.forEach((h) => {
    const isUnl = unlocked.has(h.id);
    const isAct = h.id === activeHero;
    const hDef = (CONFIG && CONFIG.heroes && CONFIG.heroes[h.id]) || {};
    const passiveDesc = (hDef.passive && hDef.passive.desc) || "";
    const ultName = (hDef.ult && hDef.ult.name) || "";
    const uNames = (hDef.unique_cards || []).map((c) => c.name).join(", ");
    html += `<div class="hero-shop-card ${isUnl ? "is-unlocked" : ""} ${isAct ? "is-active-hero" : ""}">
      <img class="hero-shop-ava" src="${escHtml(h.avatar)}" alt="" />
      <div class="hero-shop-info">
        <div class="hero-shop-top">
          <strong>${escHtml(h.name)}</strong>
          ${isAct ? `<span class="meta-chip meta-chip-lv">АКТИВЕН</span>` : isUnl ? `<span class="meta-chip">ОТКРЫТ</span>` : `<span class="meta-chip meta-chip-tug">${h.price} Тугр.</span>`}
        </div>
        <div class="hero-shop-role">${escHtml(h.role)}</div>
        ${passiveDesc ? `<div class="muted hero-shop-desc"><b>Пассивка:</b> ${escHtml(passiveDesc)}</div>` : ""}
        ${ultName ? `<div class="muted hero-shop-desc"><b>Ульта:</b> ${escHtml(ultName)} · <b>Карты:</b> ${escHtml(uNames)}</div>` : ""}
        ${!isUnl ? `<button class="btn-play btn-buy-hero" data-hid="${h.id}" data-price="${h.price}">ОТКРЫТЬ ГЕРОЯ · ${h.price} ТУГР.</button>` : ""}
      </div>
    </div>`;
  });
  html += `</div>`;
  body.innerHTML = html;
  body.querySelectorAll(".btn-buy-hero").forEach((btn) => {
    const price = Number(btn.dataset.price) || 0;
    const affordable = ((META.profile.tugriki || 0) >= price);
    btn.setAttribute("aria-disabled", affordable ? "false" : "true");
    btn.onclick = async () => {
      if (btn.dataset.busy === "1") return;
      if (btn.getAttribute("aria-disabled") === "true") {
        showShopNeedToast(price);
        return;
      }
      btn.dataset.busy = "1";
      btn.classList.add("is-busy");
      const res = await metaApiPost("/api/game/meta/hero/unlock", { hero_id: btn.dataset.hid });
      btn.dataset.busy = "0";
      btn.classList.remove("is-busy");
      if (!res.ok) return showShopNeedToast(price);
      META.profile = res.profile;
      sfx("win");
      renderShopScreen();
      renderMenuProfile();
    };
  });
}

function renderAchievementsScreen() {
  const list = $("ach-list");
  if (!list) return;
  if (!META || !META.achievements) {
    list.innerHTML = `<div class="muted">Авторизуйся через Telegram, чтобы отслеживать достижения.</div><button class="btn-secondary" data-open-auth type="button">ВОЙТИ ЧЕРЕЗ TELEGRAM</button>`;
    return;
  }
  document.querySelectorAll("#ach-tabs .db-filter-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.atab === achFilter);
    b.onclick = () => {
      sfx("click");
      achFilter = b.dataset.atab || "all";
      renderAchievementsScreen();
    };
  });
  const items = META.achievements.filter((a) => achFilter === "all" || a.cat === achFilter);
  list.innerHTML = items.map((a) => {
    const pct = Math.min(100, Math.round((a.progress / a.target) * 100));
    const rew = [`+${a.reward_tugriki} Тугр.`];
    if (a.reward_cases) rew.push(`Кейсы: +${a.reward_cases}`);
    if (a.reward_cosmetic) rew.push(`Косметика`);
    return `<div class="ach-card ${a.claimed ? "is-claimed" : a.ready ? "is-ready" : ""}">
      <div class="ach-head">
        <img class="px-ico ach-icon" src="${escHtml(a.icon || "/game/assets/icons/icon_trophy.png")}" alt="" />
        <strong>${escHtml(a.name)}</strong>
        <span class="muted ach-rew">${rew.join(" · ")}</span>
      </div>
      <div class="muted">${escHtml(a.desc)}</div>
      <div class="ach-foot">
        <div class="pity-bar-wrap"><div class="pity-bar-fill" style="width:${pct}%"></div><span>${a.progress} / ${a.target}</span></div>
        ${a.claimed ? `<span class="meta-chip">ПОЛУЧЕНО</span>`
          : a.ready ? `<button class="btn-play btn-claim-ach" data-aid="${a.id}">ЗАБРАТЬ</button>`
          : `<span class="muted">В процессе</span>`}
      </div>
    </div>`;
  }).join("");

  list.querySelectorAll(".btn-claim-ach").forEach((btn) => {
    btn.onclick = async () => {
      const res = await metaApiPost("/api/game/meta/achievements/claim", { achievement_id: btn.dataset.aid });
      if (!res.ok) return showToast(res.error || "Ошибка");
      const claimed = (META.achievements || []).find((x) => x.id === btn.dataset.aid);
      META.profile = res.profile;
      META.achievements = res.achievements;
      sfx("achvFanfare");
      showToast(claimed ? `${claimed.name} — ЗАБРАНО!` : "ДОСТИЖЕНИЕ ПОЛУЧЕНО!", "stamp");
      renderAchievementsScreen();
      renderMenuProfile();
    };
  });
}
