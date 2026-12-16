// Module: shop_cases.js — Daily Showcase, Fair-Odds Cases, Telegram Stars Packs, Hero Switch & Achievements

let shopTab = "daily";
let achFilter = "all";
let paymentConfigPromise = null;
let caseSpinTimer = null;
let caseTickTimers = [];

function getShopBalances() {
  const p = (META && META.profile) || {};
  const total = Math.max(0, Number(p.tugriki) || 0);
  const paid = Math.max(0, Math.min(total, Number(p.tugriki_paid) || 0));
  const earned = Math.max(0, total - paid);
  return { total, paid, earned };
}

function formatMskResetCountdown() {
  const nowMsk = Date.now() + 3 * 3600e3;
  const secOfDay = Math.floor((nowMsk / 1000) % 86400);
  const left = Math.max(60, 86400 - secOfDay);
  const h = Math.floor(left / 3600);
  const m = Math.floor((left % 3600) / 60);
  return `${String(h).padStart(2, "0")}ч ${String(m).padStart(2, "0")}м`;
}

function getShopNotifCounts() {
  if (!META || !META.profile) return { quests: 0, freeCases: 0, total: 0 };
  const dq = (META.daily_quests && Array.isArray(META.daily_quests.quests))
    ? META.daily_quests.quests
    : ((META.profile.stats && META.profile.stats.daily_quests && META.profile.stats.daily_quests.quests) || []);
  const quests = dq.filter((q) => !q.claimed && (q.progress || 0) >= (q.goal || 1)).length;
  const freeCases = Math.max(0, Number(META.profile.stats && META.profile.stats.free_standard_cases) || 0);
  return { quests, freeCases, total: quests + (freeCases > 0 ? 1 : 0) };
}

async function loadPaymentConfig() {
  if (paymentConfigPromise) return paymentConfigPromise;
  paymentConfigPromise = apiFetch("/api/game/payments/config", { cache: "no-store" }, 5000)
    .then((resp) => (resp.ok ? resp.json() : { enabled: false, products: [] }))
    .catch(() => ({ enabled: false, products: [] }));
  return paymentConfigPromise;
}

const activePaymentPolls = new Set();

async function waitForPayment(orderId) {
  if (!orderId || activePaymentPolls.has(orderId)) return;
  activePaymentPolls.add(orderId);
  let sawPaid = false;
  try {
    for (let attempt = 0; attempt < 24; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      try {
        const resp = await apiFetch(`/api/game/payments/status?order_id=${encodeURIComponent(orderId)}`, {
          headers: authHeaders(), cache: "no-store",
        }, 5000);
        if (!resp.ok) continue;
        const data = await resp.json();
        const st = data?.order?.status;
        if (st === "paid") sawPaid = true;
        if (st === "delivered") {
          await refreshAfterPayment(true);
          return;
        }
      } catch (_) {}
    }
    if (sawPaid) {
      showToast("Платёж ещё обрабатывается. Нажми «Проверить оплату» через минуту.");
    }
  } finally {
    activePaymentPolls.delete(orderId);
  }
}

async function refreshAfterPayment(celebrate = false) {
  try {
    const resp = await apiFetch("/api/game/meta/state", { headers: authHeaders(), cache: "no-store" }, 8000);
    if (!resp.ok) return;
    const data = await resp.json();
    if (META) {
      META.profile = data.profile;
      META.daily_shop = data.daily_shop;
      META.cards = data.cards;
    }
    if (celebrate) {
      sfx("achvFanfare");
      haptic("success");
      showToast("⭐ ЗВЁЗДНЫЕ ТУГРИКИ ЗАЧИСЛЕНЫ!", "stamp");
    }
    renderShopScreen();
    renderMenuProfile();
  } catch (_) {}
}

const RARITY_LABEL_RU = { common: "ОБЫЧНАЯ", rare: "РЕДКАЯ", epic: "ЭПИЧЕСКАЯ", legendary: "ЛЕГЕНДАРНАЯ" };

function showShopNeedToast(price, isPaid = false) {
  showToast(isPaid
    ? `Нужно ${price} ⭐ Звёздных тугр. — пополни баланс через Telegram Stars`
    : `Нужно ${price} Тугр. — забери в заданиях или заработай в забеге`);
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
  const bal = getShopBalances();
  if (pill) {
    pill.textContent = bal.paid > 0
      ? `${bal.earned} Тугр. · ⭐ ${bal.paid}`
      : `${bal.total} Тугр.`;
    pill.title = bal.paid > 0
      ? `Заработано: ${bal.earned} Тугр. | Звёздные: ${bal.paid} Тугр.`
      : `Баланс: ${bal.total} Тугр.`;
  }
  const notifs = getShopNotifCounts();
  document.querySelectorAll("#shop-tabs .db-filter-btn").forEach((b) => {
    const tab = b.dataset.stab || "daily";
    b.classList.toggle("active", tab === shopTab);
    if (tab === "daily") {
      b.innerHTML = notifs.quests > 0 ? `Витрина <span class="tab-dot">${notifs.quests}</span>` : "Ежедневная витрина";
    } else if (tab === "cases") {
      b.innerHTML = notifs.freeCases > 0 ? `Кейсы <span class="tab-dot">FREE</span>` : "Кейсы";
    }
    b.onclick = () => {
      sfx("click");
      shopTab = tab;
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
  const bal = getShopBalances();
  const resetIn = formatMskResetCountdown();
  let html = "";
  if (Array.isArray(dq.quests) && dq.quests.length) {
    html += `<div class="daily-quests-box"><div class="shop-top-row"><strong>ЕЖЕДНЕВНЫЕ ЗАДАНИЯ</strong><span class="shop-timer-pill">⏱ ${resetIn}</span></div><div class="dq-list">`;
    dq.quests.forEach((q) => {
      const cur = Math.min(q.goal || 1, q.progress || 0);
      const goal = Math.max(1, q.goal || 1);
      const pct = Math.min(100, Math.round((cur / goal) * 100));
      const done = cur >= goal;
      html += `<div class="dq-row ${q.claimed ? "is-claimed" : done ? "is-ready" : ""}">
        <div class="dq-info">
          <strong>${escHtml(q.title)}</strong>
          <div class="dq-prog-wrap"><div class="dq-prog-fill" style="width:${pct}%"></div><span>${cur} / ${goal} · +${q.reward} Тугр.</span></div>
        </div>
        <button class="btn-small btn-dq-claim" data-qid="${escHtml(q.id)}" ${q.claimed || !done ? "disabled" : ""}>${q.claimed ? "ЗАБРАНО" : done ? "ЗАБРАТЬ" : "В ПУТИ"}</button>
      </div>`;
    });
    html += `</div></div>`;
  }
  const canReroll = bal.earned >= (shop.reroll_cost || 50);
  html += `
    <div class="shop-top-row">
      <div class="muted">Ежедневная витрина · до сброса ${resetIn}</div>
      <button id="btn-daily-reroll" class="btn-small" aria-disabled="${canReroll ? "false" : "true"}">ОБНОВИТЬ (${shop.reroll_cost} Тугр.)</button>
    </div>
    <div class="daily-grid">
  `;
  (shop.slots || []).forEach((sl) => {
    const card = (CONFIG && CONFIG.cards && CONFIG.cards[sl.card_id]) || { name: sl.card_id, art: "", cost: 1, short_desc: "" };
    const curLv = owned[sl.card_id] || 0;
    const canBuy = !sl.bought && bal.earned >= (sl.price || 0);
    html += `<div class="daily-slot-card rarity-${sl.rarity} ${sl.bought ? "is-bought" : ""}">
      ${sl.discount_pct ? `<span class="discount-badge">-${sl.discount_pct}%</span>` : ""}
      <span class="daily-cost-badge">${card.cost ?? 1} ОД</span>
      <img src="${escHtml(card.art || "/game/assets/card_back.jpg")}" onerror="this.src='/game/assets/card_back.jpg'" alt="" />
      <strong class="daily-card-name">${escHtml(card.name)}</strong>
      <div class="daily-card-short">${escHtml(card.short_desc || "")}</div>
      <div class="muted">${RARITY_LABEL_RU[sl.rarity] || RARITY_LABEL_RU.common} · ${curLv > 0 ? `Ур. ${curLv} → ${Math.min(10, curLv + 1)}` : "НОВАЯ"}</div>
      <button class="btn-play btn-daily-buy" data-slot="${sl.slot}" data-price="${sl.price || 0}" ${sl.bought ? "disabled" : ""} aria-disabled="${canBuy ? "false" : "true"}">
        ${sl.bought ? "КУПЛЕНО" : `${sl.price} ТУГР.`}
      </button>
    </div>`;
  });
  html += `</div>
    <div class="shop-wardrobe-cta">
      <div>
        <strong>ГАРДЕРОБ И СТИЛЬ</strong>
        <div class="muted">Рамки, титулы, рубашки карт и эффекты крита — без P2W.</div>
      </div>
      <button id="btn-shop-to-wardrobe" class="btn-small" type="button">ОТКРЫТЬ →</button>
    </div>
    <div id="payment-packs"></div>`;
  body.innerHTML = html;
  renderPaymentPacks();

  const wardBtn = $("btn-shop-to-wardrobe");
  if (wardBtn) {
    wardBtn.onclick = () => {
      sfx("click");
      if (typeof profileTab !== "undefined") profileTab = "wardrobe";
      showScreen("profile");
      if (typeof renderProfileScreen === "function") renderProfileScreen();
    };
  }

  const rerollBtn = $("btn-daily-reroll");
  if (rerollBtn) {
    rerollBtn.onclick = async () => {
      if (rerollBtn.getAttribute("aria-disabled") === "true") {
        showShopNeedToast(shop.reroll_cost || 50, false);
        return;
      }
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
      btn.disabled = true;
      const res = await metaApiPost("/api/game/meta/daily-quest/claim", { quest_id: btn.dataset.qid });
      if (!res.ok) { btn.disabled = false; return showToast(res.error || "Ошибка"); }
      META.daily_quests = res.daily_quests;
      META.profile.tugriki = res.tugriki;
      if (META.profile.stats) META.profile.stats.daily_quests = res.daily_quests;
      sfx("achvFanfare");
      haptic("success");
      showToast(`+${res.reward} Тугриков!`, "stamp");
      renderShopScreen();
      renderMenuProfile();
    };
  });
  body.querySelectorAll(".btn-daily-buy").forEach((btn) => {
    btn.onclick = async () => {
      if (btn.getAttribute("aria-disabled") === "true") {
        showShopNeedToast(Number(btn.dataset.price) || 0, false);
        return;
      }
      btn.disabled = true;
      const res = await metaApiPost("/api/game/shop/daily/buy", { slot: Number(btn.dataset.slot) });
      if (!res.ok) { btn.disabled = false; return showToast(res.error || "Ошибка покупки"); }
      META.daily_shop = res.shop;
      META.cards = res.cards;
      META.profile.tugriki = res.tugriki;
      sfx("rewardEnter");
      haptic("light");
      showToast("Карта добавлена в коллекцию!");
      renderShopScreen();
      renderMenuProfile();
    };
  });
}

function renderPaymentPacks(targetId = "payment-packs") {
  const host = $(targetId);
  if (!host || (typeof GUEST_MODE !== "undefined" && GUEST_MODE)) return;
  loadPaymentConfig().then((cfg) => {
    if (!host.isConnected || !cfg || !cfg.enabled || !Array.isArray(cfg.products) || !cfg.products.length) return;
    const baseRate = cfg.products[0] && cfg.products[0].stars > 0
      ? (Number(cfg.products[0].title.replace(/\D/g, "")) || 1500) / cfg.products[0].stars
      : 50;
    const packMeta = (p, idx) => {
      const amt = Number(String(p.title || "").replace(/\D/g, "")) || 0;
      const rate = p.stars > 0 ? amt / p.stars : baseRate;
      const bonus = Math.round(((rate / baseRate) - 1) * 100);
      if (idx === cfg.products.length - 1 && bonus > 0) return { tag: `ВЫГОДА +${bonus}%`, cls: "is-best" };
      if (idx === 1 && bonus > 0) return { tag: `ХИТ · +${bonus}%`, cls: "is-hit" };
      return { tag: "СТАРТ", cls: "" };
    };
    host.innerHTML = `<div class="stars-store-box">
      <div class="shop-top-row">
        <strong>⭐ ЗВЁЗДНЫЕ ТУГРИКИ</strong>
        <span class="stars-fair-chip">Telegram Stars · Честный донат</span>
      </div>
      <div class="stars-packs-grid">${cfg.products.map((p, idx) => {
        const m = packMeta(p, idx);
        return `<button class="stars-pack-card ${m.cls} btn-payment-pack" data-sku="${escHtml(p.sku)}" type="button">
          <span class="stars-pack-badge">${m.tag}</span>
          <strong class="stars-pack-title">${escHtml(p.title)}</strong>
          <span class="stars-pack-price">${Number(p.stars) || 0} ⭐</span>
        </button>`;
      }).join("")}</div>
      <div class="muted stars-store-note">Идут на VIP-кейсы «Звёздный» и косметику в Гардеробе. Рейтинг и кампания остаются честными для всех.</div>
      <div id="${targetId}-pending" class="stars-pending-slot"></div>
      <div id="payment-history" class="muted" style="margin-top:6px;"></div>
    </div>`;
    apiFetch("/api/game/payments/history", { headers: authHeaders(), cache: "no-store" }, 5000).then((r) => r.json()).then((data) => {
      const box = host.querySelector("#payment-history");
      if (!box || !data || !data.ok || !Array.isArray(data.orders) || !data.orders.length) return;
      const labels = { pending: "ожидает", paid: "оплачен", delivered: "зачислен", refunded: "возврат", failed: "ошибка" };
      box.innerHTML = "Последние заказы: " + data.orders.slice(0, 5).map((o) =>
        `${escHtml(o.sku)} — ${Number(o.amount_xtr) || 0} ⭐ (${labels[o.status] || escHtml(o.status)})`
      ).join(" · ");
    }).catch(() => {});
    const showPendingInvoiceBox = (orderId, invoiceUrl, title, stars) => {
      const slot = host.querySelector(`#${targetId}-pending`);
      if (!slot) return;
      slot.innerHTML = `<div class="stars-pending-box">
        <div>
          <strong>Счёт готов: ${escHtml(title)} (${stars} ⭐)</strong>
          <div class="muted">Если окно оплаты не открылось само, нажми кнопку ниже:</div>
        </div>
        <div class="stars-pending-actions">
          <a class="btn-primary stars-open-link" href="${escHtml(invoiceUrl)}" target="_blank" rel="noopener">ОТКРЫТЬ СЧЁТ В TELEGRAM ⭐</a>
          <button class="btn-small stars-check-btn" type="button">ПРОВЕРИТЬ ОПЛАТУ</button>
        </div>
      </div>`;
      const linkEl = slot.querySelector(".stars-open-link");
      if (linkEl) {
        linkEl.onclick = () => {
          sfx("click");
          waitForPayment(orderId);
        };
      }
      const chkBtn = slot.querySelector(".stars-check-btn");
      if (chkBtn) {
        chkBtn.onclick = async () => {
          sfx("click");
          chkBtn.disabled = true;
          try {
            const r = await apiFetch(`/api/game/payments/status?order_id=${encodeURIComponent(orderId)}`, {
              headers: authHeaders(), cache: "no-store",
            }, 5000);
            const d = r.ok ? await r.json() : null;
            if (d?.order?.status === "delivered") {
              await refreshAfterPayment(true);
              return;
            }
            showToast(d?.order?.status === "paid" ? "Платёж получен — ждём зачисление…" : "Счёт ещё не оплачен. Открой его в Telegram.");
          } catch (_) {
            showToast("Не удалось проверить статус счёта.");
          } finally {
            chkBtn.disabled = false;
          }
        };
      }
    };
    host.querySelectorAll(".btn-payment-pack").forEach((btn) => {
      btn.onclick = async () => {
        sfx("click");
        btn.disabled = true;
        const packTitle = btn.querySelector(".stars-pack-title")?.textContent || btn.dataset.sku;
        const packStars = btn.querySelector(".stars-pack-price")?.textContent?.replace(/[^\d]/g, "") || "";
        const res = await metaApiPost("/api/game/payments/invoice", { sku: btn.dataset.sku });
        if (!res.ok || !res.invoice_link) {
          btn.disabled = false;
          return showToast(res.error || "Не удалось создать счёт", "error");
        }
        const invoiceUrl = String(res.invoice_link);
        const orderId = String(res.order_id || "");
        const starsNum = Number(res.amount_xtr) || Number(packStars) || 0;
        const tg = window.Telegram && window.Telegram.WebApp;
        // telegram-web-app.js always defines openInvoice even outside a real Mini App
        // (e.g. regular browser or HTML5 Game webview), where calling it silently no-ops.
        const isRealMiniApp = Boolean(
          tg && typeof tg.openInvoice === "function"
          && tg.initData && tg.platform && tg.platform !== "unknown"
          && (typeof tg.isVersionAtLeast !== "function" || tg.isVersionAtLeast("6.1"))
        );
        showPendingInvoiceBox(orderId, invoiceUrl, packTitle, starsNum);
        if (isRealMiniApp) {
          let settled = false;
          const fallbackTimer = setTimeout(() => {
            if (!settled) btn.disabled = false;
          }, 2500);
          try {
            tg.openInvoice(invoiceUrl, (status) => {
              settled = true;
              clearTimeout(fallbackTimer);
              btn.disabled = false;
              if (status === "paid") {
                showToast("Оплата получена — проверяю зачисление…");
                waitForPayment(orderId);
              } else if (status === "cancelled") {
                showToast("Оплата отменена.");
              } else if (status === "failed") {
                showToast("Оплата не прошла. Попробуй ещё раз.", "error");
              }
            });
          } catch (_) {
            settled = true;
            clearTimeout(fallbackTimer);
            btn.disabled = false;
            if (typeof tg.openTelegramLink === "function") tg.openTelegramLink(invoiceUrl);
            else window.open(invoiceUrl, "_blank", "noopener");
            waitForPayment(orderId);
          }
        } else {
          btn.disabled = false;
          let opened = false;
          if (tg && tg.platform && tg.platform !== "unknown" && typeof tg.openTelegramLink === "function") {
            try { tg.openTelegramLink(invoiceUrl); opened = true; } catch (_) {}
          }
          if (!opened) {
            const win = window.open(invoiceUrl, "_blank", "noopener");
            opened = Boolean(win);
          }
          showToast(opened
            ? "Счёт открыт в Telegram — после оплаты баланс обновится!"
            : "Нажми «ОТКРЫТЬ СЧЁТ В TELEGRAM ⭐» ниже для оплаты.");
          waitForPayment(orderId);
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

function formatOddsBar(odds) {
  if (!odds) return "";
  const pct = (v) => {
    const n = Math.round((Number(v) || 0) * 1000) / 10;
    return n % 1 === 0 ? `${n}%` : `${n.toFixed(1)}%`;
  };
  return `<div class="case-odds-row" title="Честные шансы выпадения за каждую карту">
    <span class="odds-chip odds-common">Обыч ${pct(odds.common)}</span>
    <span class="odds-chip odds-rare">Редк ${pct(odds.rare)}</span>
    <span class="odds-chip odds-epic">Эпик ${pct(odds.epic)}</span>
    <span class="odds-chip odds-leg">Лег ${pct(odds.legendary)}</span>
  </div>`;
}

function renderCasesTab(body, mc) {
  const banners = Object.values(mc.case_banners || {});
  const pity = META.pity || {};
  const bal = getShopBalances();
  const freeStd = (META.profile.stats && META.profile.stats.free_standard_cases) || 0;
  let html = `<div class="cases-list">`;
  banners.forEach((b) => {
    const isPaid = String(b.currency || "") === "paid";
    const accent = b.accent || (isPaid ? "#ffd24d" : "#5aa9ff");
    const p = pity[b.id] || { pulls_since_leg: 0, leg_hard_pity: b.leg_hard_pity };
    const hardPity = Math.max(1, Number(p.leg_hard_pity || b.leg_hard_pity) || 25);
    const pct = Math.min(100, Math.round((p.pulls_since_leg / hardPity) * 100));
    const useFree = !isPaid && b.id === "standard" && freeStd > 0;
    const caseIco = b.icon || b.art || `/game/assets/cases/case_${b.id}.png`;
    const curUnit = isPaid ? "⭐" : "Тугр.";
    const p5 = useFree ? Math.max(0, 5 - freeStd) * b.price : b.price * 5;
    html += `<div class="case-banner-card ${isPaid ? "is-vip-case" : ""}" style="border-color:${accent}">
      <div class="case-head">
        <div class="case-head-left">
          <img class="case-banner-ico" src="${escHtml(caseIco)}" onerror="this.src='/game/assets/cases/case_standard.png'" alt="" />
          <div>
            <strong>${isPaid ? "⭐ " : ""}${escHtml(b.name)}</strong>
            <div class="muted">${escHtml(b.subtitle || "")}</div>
          </div>
        </div>
        <div class="case-open-actions">
          <button class="btn-primary btn-open-case" data-bid="${b.id}" data-count="1" data-price="${b.price}" data-paid="${isPaid ? 1 : 0}" data-free="${useFree ? 1 : 0}">
            ${useFree ? `БЕСПЛАТНО (${freeStd})` : `×1 · ${b.price} ${curUnit}`}
          </button>
          <button class="btn-secondary btn-open-case" data-bid="${b.id}" data-count="5" data-price="${p5}" data-paid="${isPaid ? 1 : 0}" data-free="${useFree && freeStd >= 5 ? 1 : 0}">
            ×5 · ${p5} ${curUnit}
          </button>
        </div>
      </div>
      ${b.desc ? `<p class="muted case-desc-txt">${escHtml(b.desc)}</p>` : ""}
      ${formatOddsBar(b.odds)}
      <div class="pity-bar-wrap">
        <div class="pity-bar-fill" style="width:${pct}%;background:${accent}"></div>
        <span>Гарант легендарки: ${p.pulls_since_leg} / ${hardPity} кейсов</span>
      </div>
    </div>`;
  });
  html += `</div><div id="cases-payment-packs"></div>`;
  body.innerHTML = html;
  renderPaymentPacks("cases-payment-packs");

  body.querySelectorAll(".btn-open-case").forEach((btn) => {
    const price = Number(btn.dataset.price) || 0;
    const isFree = btn.dataset.free === "1";
    const isPaid = btn.dataset.paid === "1";
    const poolBal = isPaid ? bal.paid : bal.earned;
    const affordable = isFree || price === 0 ? true : (poolBal >= price);
    btn.setAttribute("aria-disabled", affordable ? "false" : "true");
    btn.onclick = async () => {
      if (btn.dataset.busy === "1") return;
      if (btn.getAttribute("aria-disabled") === "true") {
        showShopNeedToast(price, isPaid);
        if (isPaid) $("cases-payment-packs")?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
        return;
      }
      btn.dataset.busy = "1";
      btn.classList.add("is-busy");
      const cnt = Number(btn.dataset.count) === 5 ? 5 : 1;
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
      if (res.tugriki_paid != null) META.profile.tugriki_paid = res.tugriki_paid;
      if (META.profile.stats) META.profile.stats.free_standard_cases = res.free_standard_cases;
      renderShopScreen();
      renderMenuProfile();
      playGenshinCaseAnimation(res);
    };
  });
}

function clearCaseSpinTimers() {
  if (caseSpinTimer) { clearTimeout(caseSpinTimer); caseSpinTimer = null; }
  caseTickTimers.forEach((t) => clearTimeout(t));
  caseTickTimers = [];
}

function playGenshinCaseAnimation(res) {
  const modal = $("case-open-modal");
  const cometStage = $("case-comet-stage");
  const rouletteStage = $("case-roulette-stage");
  const rouletteTrack = $("case-roulette-track");
  const cardsStage = $("case-cards-stage");
  const skipBtn = $("btn-case-skip-spin");
  const revAllBtn = $("btn-case-reveal-all");
  const closeBtn = $("btn-case-close");
  const openTag = $("case-open-tag");
  if (!modal) return;
  clearCaseSpinTimers();

  const high = res.highest_rarity || "common";
  const rewards = res.rewards || [];
  const rankOrd = { common: 0, rare: 1, epic: 2, legendary: 3 };
  const topRw = rewards.slice().sort((a, b) => (rankOrd[b.rarity] || 0) - (rankOrd[a.rarity] || 0))[0] || rewards[0];
  // Do NOT spoil the rarity glow until the spin finishes!
  modal.className = "modal";
  if (openTag) openTag.textContent = "КРУТИМ БАРАБАН…";
  if (cometStage) cometStage.classList.add("hidden");
  cardsStage.classList.add("hidden");
  cardsStage.innerHTML = "";
  if (skipBtn) skipBtn.classList.add("hidden");
  revAllBtn.classList.add("hidden");
  closeBtn.classList.add("hidden");

  let revealedStage = false;
  const enterCardsStage = () => {
    if (revealedStage) return;
    revealedStage = true;
    clearCaseSpinTimers();
    modal.className = `modal rarity-glow-${high}`;
    if (openTag) {
      openTag.textContent = high === "legendary" ? "★ ЛЕГЕНДАРНЫЙ ДРОП! ★"
        : high === "epic" ? "✦ ЭПИЧЕСКИЙ ДРОП! ✦"
        : high === "rare" ? "РЕДКАЯ НАХОДКА"
        : "ДОБЫЧА ИЗ КЕЙСА";
    }
    if (rouletteStage) rouletteStage.classList.add("hidden");
    if (skipBtn) skipBtn.classList.add("hidden");
    cardsStage.classList.remove("hidden");
    revAllBtn.classList.remove("hidden");

    if (high === "legendary") {
      sfx("ult");
      shakeApp();
      haptic("heavy");
      flashScreenOverlay?.("anime-impact-flash", 220);
    } else if (high === "epic") {
      sfx("allyUlt");
      haptic("light");
    } else {
      sfx("rewardEnter");
    }

    rewards.forEach((rw, idx) => {
      const card = (CONFIG && CONFIG.cards && CONFIG.cards[rw.card_id]) || {};
      const slot = document.createElement("div");
      slot.className = `case-flip-card rarity-${rw.rarity}`;
      slot.style.animationDelay = `${VIS(idx * 55)}ms`;
      const stampTxt = rw.status === "new" ? "НОВАЯ!" : rw.status === "upgrade" ? `+1 УР. (Ур.${rw.level})` : `MAX +${rw.tugriki} Тугр.`;
      slot.innerHTML = `
        <div class="case-flip-back"><span>?</span><small>${RARITY_LABEL_RU[rw.rarity] || RARITY_LABEL_RU.common}</small></div>
        <div class="case-flip-front hidden">
          <img src="${escHtml(card.art || "/game/assets/card_back.jpg")}" onerror="this.src='/game/assets/card_back.jpg'" alt="" />
          <strong>${escHtml(rw.name)}</strong>
          <div class="case-card-meta">${card.cost != null ? `${card.cost} ОД · ` : ""}${escHtml(card.short_desc || "")}</div>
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
          spawnParticles(cardsStage, 14, "px-spark", { color: "#ffd24d", spread: true, dist: 62, dur: VIS(750) });
        } else if (rw.rarity === "epic") {
          sfx("achvFanfare");
          haptic("light");
          spawnParticles(cardsStage, 8, "px-spark", { color: "#c77dff", spread: true, dist: 46, dur: VIS(600) });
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
  };

  // TastyDrop-style spinning roulette tape (skip for x5 multi-pull)
  const spinMs = rewards.length > 3 ? 0 : VIS(2800 + Math.floor(Math.random() * 900));
  const pool = Object.values((CONFIG && CONFIG.cards) || {});
  const WIN_IDX = 30;
  const TOTAL_SLOTS = 36;
  if (spinMs > 0 && rouletteStage && rouletteTrack && topRw && pool.length) {
    rouletteStage.classList.remove("hidden");
    if (skipBtn) {
      skipBtn.classList.remove("hidden");
      skipBtn.onclick = () => { sfx("click"); enterCardsStage(); };
    }
    rouletteTrack.style.transition = "none";
    rouletteTrack.style.transform = "translateX(0px)";
    let trackHtml = "";
    for (let i = 0; i < TOTAL_SLOTS; i++) {
      const isWin = i === WIN_IDX;
      const c = isWin ? ((CONFIG.cards && CONFIG.cards[topRw.card_id]) || { name: topRw.name, rarity: topRw.rarity }) : pool[Math.floor(Math.random() * pool.length)];
      const rar = isWin ? topRw.rarity : (c.rarity || "common");
      trackHtml += `<div class="case-roulette-item rarity-${rar} ${isWin ? "is-winner" : ""}">
        <img src="${escHtml(c.art || "/game/assets/card_back.jpg")}" onerror="this.src='/game/assets/card_back.jpg'" alt="" />
        <span>${escHtml(c.name || "")}</span>
      </div>`;
    }
    rouletteTrack.innerHTML = trackHtml;
    sfx("betSpin");
    // Decelerating tick cadence synced to roulette easing
    [120, 260, 440, 680, 980, 1360, 1820, 2320].forEach((ms) => {
      if (ms < spinMs - 180) {
        caseTickTimers.push(setTimeout(() => sfx("click"), ms));
      }
    });
    setTimeout(() => {
      const itemW = 86;
      const stageW = rouletteStage.clientWidth || 300;
      const offset = WIN_IDX * itemW - stageW / 2 + itemW / 2 + Math.round((Math.random() - 0.5) * 18);
      rouletteTrack.style.transition = `transform ${spinMs}ms cubic-bezier(0.08, 0.88, 0.18, 1)`;
      rouletteTrack.style.transform = `translateX(-${Math.max(0, offset)}px)`;
    }, 30);
    caseSpinTimer = setTimeout(enterCardsStage, spinMs + VIS(140));
  } else {
    enterCardsStage();
  }

  closeBtn.onclick = () => {
    clearCaseSpinTimers();
    modal.classList.add("hidden");
    sfx("click");
  };
}

function renderHeroesShopTab(body, mc) {
  const roster = mc.hero_roster || [];
  const unlocked = new Set(META.profile.unlocked_heroes || ["tanya"]);
  const activeHero = META.profile.active_hero || "tanya";
  let html = `<div class="muted" style="margin-bottom:6px;">Выбранный герой играет в сюжете, Бесконечности и рейдах. Остальные герои поддерживают тебя как напарники.</div><div class="heroes-shop-grid">`;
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
          ${isAct ? `<span class="meta-chip meta-chip-lv">АКТИВЕН</span>`
            : isUnl ? `<button class="btn-small btn-select-hero" data-hid="${escHtml(h.id)}" type="button">ВЫБРАТЬ</button>`
            : `<span class="meta-chip">ПО СЮЖЕТУ</span>`}
        </div>
        <div class="hero-shop-role">${escHtml(h.role)}</div>
        ${passiveDesc ? `<div class="muted hero-shop-desc"><b>Пассивка:</b> ${escHtml(passiveDesc)}</div>` : ""}
        ${ultName ? `<div class="muted hero-shop-desc"><b>Ульта:</b> ${escHtml(ultName)} · <b>Карты:</b> ${escHtml(uNames)}</div>` : ""}
        ${!isUnl ? `<div class="muted hero-shop-desc">Откроется за прохождение ${h.id === "liza" ? "Акта I" : h.id === "rita" ? "Акта II" : "Акта III"}</div>` : ""}
      </div>
    </div>`;
  });
  html += `</div>`;
  body.innerHTML = html;
  body.querySelectorAll(".btn-select-hero").forEach((btn) => {
    btn.onclick = async () => {
      const hid = btn.dataset.hid;
      if (!hid || btn.disabled) return;
      btn.disabled = true;
      const allies = typeof getActiveAllies === "function" ? getActiveAllies(hid) : ["liza", "rita"].filter((x) => x !== hid);
      const res = await metaApiPost("/api/game/meta/loadout", { hero_id: hid, allies });
      btn.disabled = false;
      if (!res.ok) return showToast(res.error || "Не удалось выбрать героя", "error");
      META.profile = res.profile;
      sfx("ally");
      showToast(`Активный герой: ${(CONFIG?.heroes?.[hid]?.name) || hid}`, "stamp");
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
      btn.disabled = true;
      const res = await metaApiPost("/api/game/meta/achievements/claim", { achievement_id: btn.dataset.aid });
      if (!res.ok) { btn.disabled = false; return showToast(res.error || "Ошибка"); }
      const claimed = (META.achievements || []).find((x) => x.id === btn.dataset.aid);
      META.profile = res.profile;
      META.achievements = res.achievements;
      sfx("achvFanfare");
      haptic("success");
      showToast(claimed ? `${claimed.name} — ЗАБРАНО!` : "ДОСТИЖЕНИЕ ПОЛУЧЕНО!", "stamp");
      renderAchievementsScreen();
      renderMenuProfile();
    };
  });
}
