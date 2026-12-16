// Module: shop_cases.js — 3-Currency Store (🪙 Тугр. / 💠 ЗТ / ⭐ Stars), In-App Stars Modal,
// Dual-Currency Checkout, VIP, 20-Tier Season Pass, Weekly & Daily Quests, 7-Day Streak, Cases, Heroes, Promo & Referrals, Achievements

let shopTab = "stars";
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

function fmtTug(n) {
  return `<span class="cur-tug">🪙 ${Number(n || 0).toLocaleString("ru-RU")}</span>`;
}
function fmtZt(n) {
  return `<span class="cur-zt">💠 ${Number(n || 0).toLocaleString("ru-RU")} ЗТ</span>`;
}
function fmtStars(n) {
  return `<span class="cur-stars">⭐ ${Number(n || 0).toLocaleString("ru-RU")} Stars</span>`;
}

function formatMskResetCountdown() {
  const nowUtc7 = Date.now() + 7 * 3600e3;
  const secOfDay = Math.floor((nowUtc7 / 1000) % 86400);
  const left = Math.max(60, 86400 - secOfDay);
  const h = Math.floor(left / 3600);
  const m = Math.floor((left % 3600) / 60);
  return `${String(h).padStart(2, "0")}ч ${String(m).padStart(2, "0")}м`;
}

function formatRewardBundle(rw) {
  if (!rw || typeof rw !== "object") return "";
  const parts = [];
  if (rw.tugriki) parts.push(`+${Number(rw.tugriki)} 🪙`);
  if (rw.tugriki_paid) parts.push(`+${Number(rw.tugriki_paid)} 💠 ЗТ`);
  if (rw.free_cases) parts.push(`+${Number(rw.free_cases)} Кейс${Number(rw.free_cases) > 1 ? "а" : ""}`);
  if (rw.free_vip_cases) parts.push(`+${Number(rw.free_vip_cases)} VIP-кейс`);
  if (rw.bp_xp) parts.push(`+${Number(rw.bp_xp)} БП XP`);
  if (rw.cosmetic) parts.push("🎨 Косметика");
  else if (Array.isArray(rw.cosmetics) && rw.cosmetics.length) parts.push(`🎨 Косметика ×${rw.cosmetics.length}`);
  return parts.join(" · ");
}

function getShopNotifCounts() {
  if (!META || !META.profile) {
    return { quests: 0, weekly: 0, freeCases: 0, freeVipCases: 0, calendar: 0, vipDaily: 0, passReady: 0, passTotal: 0, total: 0 };
  }
  const dq = (META.daily_quests && Array.isArray(META.daily_quests.quests))
    ? META.daily_quests.quests
    : ((META.profile.stats && META.profile.stats.daily_quests && META.profile.stats.daily_quests.quests) || []);
  const wq = (META.weekly_quests && Array.isArray(META.weekly_quests.quests))
    ? META.weekly_quests.quests
    : ((META.profile.stats && META.profile.stats.weekly_quests && META.profile.stats.weekly_quests.quests) || []);
  const quests = dq.filter((q) => !q.claimed && (q.progress || 0) >= (q.goal || 1)).length;
  const weekly = wq.filter((q) => !q.claimed && (q.progress || 0) >= (q.goal || 1)).length;
  const freeCases = Math.max(0, Number(META.profile.stats && META.profile.stats.free_standard_cases) || 0);
  const freeVipCases = Math.max(0, Number(META.profile.stats && META.profile.stats.free_vip_cases) || 0);
  const mon = META.monetization || {};
  const calendar = (mon.calendar && !mon.calendar.claimed_today) ? 1 : 0;
  const vipDaily = (mon.vip && mon.vip.active && !mon.vip.claimed_today) ? 1 : 0;
  const passReady = Math.max(0, Number(mon.season_pass && mon.season_pass.claimable_count) || 0);
  const passTotal = calendar + quests + weekly + passReady;
  const total = calendar + vipDaily + passReady + quests + weekly + (freeCases + freeVipCases > 0 ? 1 : 0);
  return { quests, weekly, freeCases, freeVipCases, calendar, vipDaily, passReady, passTotal, total };
}

async function refreshMonetizationSilent() {
  if (!TOKEN || !META) return;
  try {
    const resp = await apiFetch("/api/game/monetization/state", { headers: authHeaders(), cache: "no-store" }, 5000);
    if (!resp.ok) return;
    const data = await resp.json();
    if (data && data.ok && data.monetization) {
      META.monetization = data.monetization;
      if (typeof renderMenuProfile === "function") renderMenuProfile();
      if (screens && screens.shop && screens.shop.classList.contains("active")) renderShopScreen();
    }
  } catch (_) {}
}

async function loadPaymentConfig() {
  if (paymentConfigPromise) return paymentConfigPromise;
  paymentConfigPromise = apiFetch("/api/game/payments/config", { cache: "no-store" }, 5000)
    .then((resp) => (resp.ok ? resp.json() : { enabled: false, products: [], direct_cases: [] }))
    .catch(() => ({ enabled: false, products: [], direct_cases: [] }));
  return paymentConfigPromise;
}

const activePaymentPolls = new Set();

function closeStarsPayModal() {
  const modal = $("modal-stars-pay");
  if (modal) modal.classList.add("hidden");
}

async function waitForPayment(orderId) {
  if (!orderId || activePaymentPolls.has(orderId)) return;
  activePaymentPolls.add(orderId);
  let sawPaid = false;
  try {
    for (let attempt = 0; attempt < 30; attempt += 1) {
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
          closeStarsPayModal();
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
      if (data.daily_quests) META.daily_quests = data.daily_quests;
      if (data.weekly_quests) META.weekly_quests = data.weekly_quests;
      if (data.monetization) META.monetization = data.monetization;
    }
    if (celebrate) {
      sfx("purchase");
      haptic("success");
      showToast("⭐ ПОКУПКА ЗАЧИСЛЕНА!", "stamp");
    }
    if (screens && screens.shop && screens.shop.classList.contains("active")) renderShopScreen();
    if (screens && screens.profile && screens.profile.classList.contains("active") && typeof renderProfileScreen === "function") {
      renderProfileScreen();
    }
    renderMenuProfile();
  } catch (_) {}
}

function openStarsPayModal({ orderId, invoiceUrl, title, stars, dmSent }) {
  const modal = $("modal-stars-pay");
  const body = $("stars-pay-modal-body");
  const closeBtn = $("btn-close-stars-pay");
  if (!modal || !body) return;
  const botUser = (PLAYER && PLAYER.bot_username) || "Ga4iGnida_bot";
  body.innerHTML = `
    <div class="stars-modal-item">
      <strong>${escHtml(title)}</strong>
      <span class="cur-stars">⭐ ${Number(stars) || 0} Stars</span>
    </div>
    <p class="muted" style="margin:8px 0;">
      ${dmSent
        ? `Счёт на оплату отправлен прямо в чат с <b>@${escHtml(botUser)}</b>. Ты остаёшься в игре — оплати счёт в чате или по кнопке ниже, и награда зачислится автоматически.`
        : `Ты остаёшься в игре. Нажми кнопку ниже, чтобы подтвердить оплату через Telegram Stars, затем вернись в игру — баланс обновится автоматически.`}
    </p>
    <div class="stars-modal-actions">
      <a class="btn-primary stars-open-link" href="${escHtml(invoiceUrl)}" target="_blank" rel="noopener">⭐ ОТКРЫТЬ СЧЁТ В TELEGRAM</a>
      <button class="btn-secondary stars-check-btn" type="button">ПРОВЕРИТЬ ОПЛАТУ</button>
    </div>
    <div class="muted" style="font-size:11px;margin-top:8px;">Совет: запускай игру в личке @${escHtml(botUser)} кнопкой «🎮 Играть» — тогда окно Stars открывается прямо поверх игры.</div>
  `;
  modal.classList.remove("hidden");
  if (closeBtn) closeBtn.onclick = () => { sfx("click"); closeStarsPayModal(); };
  const linkEl = body.querySelector(".stars-open-link");
  if (linkEl) {
    linkEl.onclick = () => {
      sfx("click");
      waitForPayment(orderId);
    };
  }
  const chkBtn = body.querySelector(".stars-check-btn");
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
          closeStarsPayModal();
          await refreshAfterPayment(true);
          return;
        }
        showToast(d?.order?.status === "paid" ? "Платёж получен — ждём зачисление…" : "Счёт ещё не оплачен. Подтверди его в Telegram.");
      } catch (_) {
        showToast("Не удалось проверить статус счёта.", "error");
      } finally {
        chkBtn.disabled = false;
      }
    };
  }
}

async function startStarsCheckout({ sku, title, stars, btn }) {
  if (!sku) return;
  if (typeof GUEST_MODE !== "undefined" && GUEST_MODE) {
    showToast("Войди через Telegram для покупок за Stars", "error");
    return;
  }
  sfx("click");
  if (btn) btn.disabled = true;
  const tg = window.Telegram && window.Telegram.WebApp;
  // Real Mini App supports native in-app tg.openInvoice() overlay without exiting the game.
  // HTML5 Game webview / regular browser has no initData: request DM invoice + in-game modal,
  // NEVER auto-redirecting with window.open / openTelegramLink (which kicks the player out!).
  const isRealMiniApp = Boolean(
    tg && typeof tg.openInvoice === "function"
    && tg.initData && tg.platform && tg.platform !== "unknown"
    && (typeof tg.isVersionAtLeast !== "function" || tg.isVersionAtLeast("6.1"))
  );
  const res = await metaApiPost("/api/game/payments/invoice", {
    sku,
    send_dm: !isRealMiniApp,
  });
  if (!res.ok || !res.invoice_link) {
    if (btn) btn.disabled = false;
    const msg = res.error === "already_purchased"
      ? "Этот набор уже куплен"
      : res.error === "already_owned"
        ? "Эта косметика уже есть в Гардеробе"
        : (res.error || "Не удалось создать счёт");
    sfx("error");
    return showToast(msg, "error");
  }
  const invoiceUrl = String(res.invoice_link);
  const orderId = String(res.order_id || "");
  const starsNum = Number(res.amount_xtr) || Number(stars) || 0;

  if (isRealMiniApp) {
    let settled = false;
    const fallbackTimer = setTimeout(() => {
      if (!settled && btn) btn.disabled = false;
    }, 2500);
    try {
      tg.openInvoice(invoiceUrl, (status) => {
        settled = true;
        clearTimeout(fallbackTimer);
        if (btn) btn.disabled = false;
        if (status === "paid") {
          showToast("Оплата получена — зачисляю…");
          waitForPayment(orderId);
        } else if (status === "cancelled") {
          showToast("Оплата отменена.");
        } else if (status === "failed") {
          sfx("error");
          showToast("Оплата не прошла. Попробуй ещё раз.", "error");
        }
      });
      return;
    } catch (_) {
      settled = true;
      clearTimeout(fallbackTimer);
    }
  }
  // Safe fallback: stay inside the game and show the in-game payment modal.
  if (btn) btn.disabled = false;
  openStarsPayModal({
    orderId,
    invoiceUrl,
    title: title || sku,
    stars: starsNum,
    dmSent: Boolean(res.dm_sent),
  });
  waitForPayment(orderId);
}
window.startStarsCheckout = startStarsCheckout;

async function buyProductWithZtAction({ sku, title, ztPrice, btn }) {
  const bal = getShopBalances();
  if (bal.paid < Number(ztPrice || 0)) {
    sfx("error");
    return showToast(`Нужно ${ztPrice} 💠 ЗТ (у тебя ${bal.paid} 💠 ЗТ). Заработай в Пропуске/Недельных заданиях или пополни за ⭐ Stars!`);
  }
  sfx("click");
  if (btn) btn.disabled = true;
  const res = await metaApiPost("/api/game/monetization/buy-with-zt", { sku });
  if (btn) btn.disabled = false;
  if (!res.ok) {
    sfx("error");
    return showToast(res.error || "Не удалось купить за 💠 ЗТ", "error");
  }
  if (res.profile) META.profile = res.profile;
  if (res.monetization) META.monetization = res.monetization;
  sfx("purchase");
  haptic("success");
  showToast(`Куплено за ${res.spent_zt} 💠 ЗТ: ${title}!`, "stamp");
  renderShopScreen();
  renderMenuProfile();
}

const RARITY_LABEL_RU = { common: "ОБЫЧНАЯ", rare: "РЕДКАЯ", epic: "ЭПИЧЕСКАЯ", legendary: "ЛЕГЕНДАРНАЯ" };

function showShopNeedToast(price, isPaid = false) {
  sfx("error");
  showToast(isPaid
    ? `Нужно ${price} 💠 ЗТ — заработай в Пропуске/Недельных заданиях или купи за ⭐ Stars`
    : `Нужно ${price} 🪙 Тугр. — забери в заданиях или заработай в забеге`);
  const tg = window.Telegram && window.Telegram.WebApp;
  if (tg && tg.HapticFeedback && typeof tg.HapticFeedback.notificationOccurred === "function") {
    try { tg.HapticFeedback.notificationOccurred("warning"); } catch (_) {}
  }
}

function renderShopScreen() {
  const pill = $("shop-tugriki-pill");
  if (!META || !META.profile) {
    const body = $("shop-tab-body");
    if (body) body.innerHTML = `<div class="muted">Авторизуйся через Telegram, чтобы открывать кейсы, забирать награды и покупать карты.</div><button class="btn-secondary" data-open-auth type="button">ВОЙТИ ЧЕРЕЗ TELEGRAM</button>`;
    return;
  }
  const bal = getShopBalances();
  if (pill) {
    pill.innerHTML = `${fmtTug(bal.earned)} <span class="cur-sep">·</span> ${fmtZt(bal.paid)}`;
    pill.title = `🪙 Обычные Тугрики: ${bal.earned} | 💠 Звёздные тугрики (ЗТ): ${bal.paid}`;
  }
  const notifs = getShopNotifCounts();
  const hasVipReroll = Boolean(META.monetization && META.monetization.vip && META.monetization.vip.free_reroll_avail);
  document.querySelectorAll("#shop-tabs .db-filter-btn").forEach((b) => {
    const tab = b.dataset.stab || "stars";
    b.classList.toggle("active", tab === shopTab);
    if (tab === "stars") {
      b.innerHTML = notifs.vipDaily > 0 ? `⭐ ЗВЁЗДЫ <span class="tab-dot">!</span>` : "⭐ ЗВЁЗДЫ";
    } else if (tab === "pass") {
      b.innerHTML = notifs.passTotal > 0 ? `🎟 ПРОПУСК <span class="tab-dot">${notifs.passTotal}</span>` : "🎟 ПРОПУСК";
    } else if (tab === "daily") {
      b.innerHTML = hasVipReroll ? `ВИТРИНА <span class="tab-dot">VIP</span>` : "ВИТРИНА";
    } else if (tab === "cases") {
      const hasFreeAny = notifs.freeCases + notifs.freeVipCases > 0;
      b.innerHTML = hasFreeAny ? `КЕЙСЫ <span class="tab-dot">FREE</span>` : "КЕЙСЫ";
    } else if (tab === "heroes") {
      b.textContent = "ГЕРОИ";
    } else if (tab === "promo") {
      b.textContent = "🎁 ПРОМО";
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
  if (shopTab === "stars") renderStarsTab(body);
  else if (shopTab === "pass") renderPassTab(body);
  else if (shopTab === "daily") renderDailyShowcase(body);
  else if (shopTab === "cases") renderCasesTab(body, mc);
  else if (shopTab === "heroes") renderHeroesShopTab(body, mc);
  else if (shopTab === "promo") renderPromoTab(body);
  else renderStarsTab(body);
}

function renderStarsTab(body) {
  const mon = META.monetization || {};
  const vip = mon.vip || { active: false, days_left: 0, claimed_today: false, free_reroll_avail: false };
  const sp = mon.season_pass || { is_premium: false };
  const boughtOnce = new Set(Array.isArray(mon.bought_once) ? mon.bought_once : []);
  const vipTug = Number(mon.vip_daily_tugriki) || 150;
  const vipXp = Number(mon.vip_daily_bp_xp) || 25;

  const vipStrip = vip.active
    ? `<div class="vip-active-strip">
        <div>
          <strong>★ VIP «КРЫША 90-Х» АКТИВЕН</strong>
          <div class="muted">Осталось ${vip.days_left} дн. · +${vipTug} 🪙 и +${vipXp} БП XP ежедневно · 1 бесплатный реролл витрины</div>
        </div>
        <button id="btn-vip-daily-claim" class="btn-play" type="button" ${vip.claimed_today ? "disabled" : ""}>
          ${vip.claimed_today ? "ЗАБРАНО ✓" : `ЗАБРАТЬ +${vipTug} 🪙`}
        </button>
      </div>`
    : "";

  const legend = `<div class="currency-legend-box">
    <div class="cur-leg-row"><span class="cur-tug">🪙 Тугрики</span> <span class="muted">— из боёв, для витрины и обычных кейсов</span></div>
    <div class="cur-leg-row"><span class="cur-zt">💠 ЗТ</span> <span class="muted">— премиум-валюта: копится БЕСПЛАТНО в Пропуске, Недельных заданиях и Ачивках или докупается за ⭐ Stars</span></div>
    <div class="cur-leg-row"><span class="cur-stars">⭐ Stars</span> <span class="muted">— официальные звёзды Telegram (любой товар берётся за 💠 ЗТ или ⭐ Stars)</span></div>
  </div>`;

  body.innerHTML = `${vipStrip}${legend}
    <div id="stars-catalog-host" class="stars-catalog-host"><div class="muted">Загружаем витрину…</div></div>`;

  const vipClaimBtn = $("btn-vip-daily-claim");
  if (vipClaimBtn) {
    vipClaimBtn.onclick = async () => {
      vipClaimBtn.disabled = true;
      const res = await metaApiPost("/api/game/monetization/vip/claim");
      if (!res.ok) {
        vipClaimBtn.disabled = false;
        sfx("error");
        return showToast(res.error || "Ошибка получения VIP-награды", "error");
      }
      if (res.profile) META.profile = res.profile;
      if (res.monetization) META.monetization = res.monetization;
      sfx("dailyClaim");
      haptic("success");
      showToast(`VIP награда: ${formatRewardBundle(res.granted)}!`, "stamp");
      renderShopScreen();
      renderMenuProfile();
    };
  }

  loadPaymentConfig().then((cfg) => {
    const host = $("stars-catalog-host");
    if (!host || !host.isConnected) return;
    if (!cfg || !Array.isArray(cfg.products) || !cfg.products.length) {
      host.innerHTML = `<div class="muted">Витрина временно недоступна.</div>`;
      return;
    }

    const featured = cfg.products.filter((p) => p.featured || p.category !== "tugriki");
    const packs = cfg.products.filter((p) => !p.featured && p.category === "tugriki");
    const starsOn = Boolean(cfg.enabled);

    const renderSkuCard = (p, wide = false) => {
      const isBought = Boolean(
        (p.one_time && boughtOnce.has(p.sku))
        || (p.sku === "bp_s1_premium" && sp.is_premium)
      );
      const ztPrice = Number(p.zt_price) || 0;
      const cls = [
        "stars-sku-card",
        wide ? "is-featured" : "",
        p.category ? `cat-${p.category}` : "",
        isBought ? "is-bought" : "",
      ].filter(Boolean).join(" ");
      const buyRow = isBought
        ? `<button class="btn-play" type="button" disabled>КУПЛЕНО ✓</button>`
        : `<div class="dual-buy-row">
            ${ztPrice > 0 ? `<button class="btn-zt btn-buy-zt" data-sku="${escHtml(p.sku)}" data-title="${escHtml(p.title)}" data-zt="${ztPrice}" type="button">💠 ${ztPrice.toLocaleString("ru-RU")} ЗТ</button>` : ""}
            ${starsOn ? `<button class="btn-stars btn-stars-buy" data-sku="${escHtml(p.sku)}" data-title="${escHtml(p.title)}" data-stars="${Number(p.stars) || 0}" type="button">⭐ ${Number(p.stars) || 0} Stars</button>` : `<span class="muted">Stars выкл.</span>`}
          </div>`;
      return `<div class="${cls}">
        <div class="stars-sku-top">
          ${p.badge ? `<span class="stars-sku-badge">${escHtml(p.badge)}</span>` : "<span></span>"}
          <span class="cur-stars">⭐ ${Number(p.stars) || 0}</span>
        </div>
        <strong class="stars-sku-title">${escHtml(p.title)}</strong>
        <div class="stars-sku-short">${escHtml(p.short || "")}</div>
        ${wide && p.description ? `<div class="muted stars-sku-desc">${escHtml(p.description)}</div>` : ""}
        ${buyRow}
      </div>`;
    };

    let html = "";
    if (featured.length) {
      html += `<div class="mon-block">
        <div class="mon-block-head"><strong>НАБОРЫ, VIP И ПРОПУСК</strong><span class="muted">За 💠 ЗТ или ⭐ Stars</span></div>
        <div class="stars-featured-list">${featured.map((p) => renderSkuCard(p, true)).join("")}</div>
      </div>`;
    }
    if (packs.length && starsOn) {
      html += `<div class="mon-block">
        <div class="mon-block-head"><strong>ПАКЕТЫ 💠 ЗВЁЗДНЫХ ТУГРИКОВ</strong><span class="muted">Обмен ⭐ → 💠 ЗТ</span></div>
        <div class="stars-grid">${packs.map((p) => renderSkuCard(p, false)).join("")}</div>
      </div>`;
    }
    html += `<div class="shop-wardrobe-cta">
      <div>
        <strong>🎨 ПРЕМИУМ-КОСМЕТИКА В ГАРДЕРОБЕ</strong>
        <div class="muted">Рамки, титулы, рубашки и крит-эффекты с живым предпросмотром — за 💠 ЗТ или ⭐ Stars.</div>
      </div>
      <button id="btn-stars-to-wardrobe" class="btn-small" type="button">ГАРДЕРОБ →</button>
    </div>`;
    host.innerHTML = html;

    const wBtn = $("btn-stars-to-wardrobe");
    if (wBtn) {
      wBtn.onclick = () => {
        sfx("click");
        if (typeof profileTab !== "undefined") profileTab = "wardrobe";
        if (typeof wardrobeFilter !== "undefined") wardrobeFilter = "premium";
        showScreen("profile");
        if (typeof renderProfileScreen === "function") renderProfileScreen();
      };
    }

    host.querySelectorAll(".btn-stars-buy").forEach((btn) => {
      btn.onclick = () => startStarsCheckout({
        sku: btn.dataset.sku,
        title: btn.dataset.title,
        stars: Number(btn.dataset.stars) || 0,
        btn,
      });
    });
    host.querySelectorAll(".btn-buy-zt").forEach((btn) => {
      btn.onclick = () => buyProductWithZtAction({
        sku: btn.dataset.sku,
        title: btn.dataset.title,
        ztPrice: Number(btn.dataset.zt) || 0,
        btn,
      });
    });
  });
}

function renderPassTab(body) {
  const mon = META.monetization || {};
  const cal = mon.calendar || { streak: 0, claimed_today: false, next_day: 1 };
  const streakDefs = Array.isArray(mon.daily_streak) ? mon.daily_streak : [];
  const sp = mon.season_pass || {
    xp: 0, tier: 0, max_tier: 20, xp_per_tier: 100, xp_in_tier: 0,
    is_premium: false, claimed_free: [], claimed_premium: [], claimable_count: 0,
  };
  const tiers = Array.isArray(mon.season_tiers) ? mon.season_tiers : [];
  const dq = (META.daily_quests && Array.isArray(META.daily_quests.quests))
    ? META.daily_quests
    : ((META.profile.stats && META.profile.stats.daily_quests) || { quests: [] });
  const wq = (META.weekly_quests && Array.isArray(META.weekly_quests.quests))
    ? META.weekly_quests
    : ((META.profile.stats && META.profile.stats.weekly_quests) || { quests: [] });
  const resetIn = formatMskResetCountdown();
  const cfSet = new Set((sp.claimed_free || []).map(Number));
  const cpSet = new Set((sp.claimed_premium || []).map(Number));

  // 1. 7-Day Streak Calendar
  const curDaySlot = Number(cal.next_day) || 1;
  const completedInCycle = cal.claimed_today ? curDaySlot : (curDaySlot - 1);
  let html = `<div class="mon-block">
    <div class="mon-block-head">
      <strong>📅 КАЛЕНДАРЬ ВХОДОВ</strong>
      <span class="shop-timer-pill">Серия: ${cal.streak || 0} дн.</span>
    </div>
    <div class="streak-strip">
      ${streakDefs.map((d) => {
        const done = d.day <= completedInCycle;
        const isToday = !cal.claimed_today && d.day === curDaySlot;
        return `<div class="streak-day ${done ? "is-done" : ""} ${isToday ? "is-today" : ""} ${d.day === 7 ? "is-grand" : ""}">
          <span class="streak-day-num">ДЕНЬ ${d.day}</span>
          <strong>${escHtml(d.label)}</strong>
          <small>${done ? "✓" : isToday ? "ЗАБРАТЬ" : `+${d.rewards?.bp_xp || 0} XP`}</small>
        </div>`;
      }).join("")}
    </div>
    <button id="btn-claim-streak" class="btn-play" type="button" style="width:100%;margin-top:8px;" ${cal.claimed_today ? "disabled" : ""}>
      ${cal.claimed_today ? "НАГРАДА ДНЯ ЗАБРАНА ✓" : `ЗАБРАТЬ НАГРАДУ ДНЯ ${curDaySlot}`}
    </button>
  </div>`;

  // 2. Weekly Quests (Free 💠 ЗТ like Fortnite!)
  if (Array.isArray(wq.quests) && wq.quests.length) {
    html += `<div class="mon-block mon-weekly-block">
      <div class="mon-block-head">
        <strong>📆 ЕЖЕНЕДЕЛЬНЫЕ ЗАДАНИЯ</strong>
        <span class="cur-zt">до +140 💠 ЗТ / нед.</span>
      </div>
      <div class="dq-list">`;
    wq.quests.forEach((q) => {
      const cur = Math.min(q.goal || 1, q.progress || 0);
      const goal = Math.max(1, q.goal || 1);
      const pct = Math.min(100, Math.round((cur / goal) * 100));
      const done = cur >= goal;
      html += `<div class="dq-row ${q.claimed ? "is-claimed" : done ? "is-ready" : ""}">
        <div class="dq-info">
          <strong>${escHtml(q.title)}</strong>
          <div class="dq-prog-wrap"><div class="dq-prog-fill" style="width:${pct}%"></div><span>${cur} / ${goal} · +${q.reward_zt || 35} 💠 ЗТ · +${q.reward_tugriki || 200} 🪙 · +${q.bp_xp || 120} БП XP</span></div>
        </div>
        <button class="btn-small btn-pass-wq-claim" data-wqid="${escHtml(q.id)}" ${q.claimed || !done ? "disabled" : ""}>${q.claimed ? "ЗАБРАНО" : done ? "ЗАБРАТЬ" : "В ПУТИ"}</button>
      </div>`;
    });
    html += `</div></div>`;
  }

  // 3. Daily Quests (+50 BP XP each)
  if (Array.isArray(dq.quests) && dq.quests.length) {
    html += `<div class="mon-block">
      <div class="mon-block-head">
        <strong>🎯 ЕЖЕДНЕВНЫЕ ЗАДАНИЯ</strong>
        <span class="shop-timer-pill">⏱ ${resetIn}</span>
      </div>
      <div class="dq-list">`;
    dq.quests.forEach((q) => {
      const cur = Math.min(q.goal || 1, q.progress || 0);
      const goal = Math.max(1, q.goal || 1);
      const pct = Math.min(100, Math.round((cur / goal) * 100));
      const done = cur >= goal;
      html += `<div class="dq-row ${q.claimed ? "is-claimed" : done ? "is-ready" : ""}">
        <div class="dq-info">
          <strong>${escHtml(q.title)}</strong>
          <div class="dq-prog-wrap"><div class="dq-prog-fill" style="width:${pct}%"></div><span>${cur} / ${goal} · +${q.reward} 🪙 · +50 БП XP</span></div>
        </div>
        <button class="btn-small btn-pass-dq-claim" data-qid="${escHtml(q.id)}" ${q.claimed || !done ? "disabled" : ""}>${q.claimed ? "ЗАБРАНО" : done ? "ЗАБРАТЬ" : "В ПУТИ"}</button>
      </div>`;
    });
    html += `</div></div>`;
  }

  // 4. 20-Tier Season Pass
  const xpPct = sp.xp_per_tier > 0 ? Math.min(100, Math.round((sp.xp_in_tier / sp.xp_per_tier) * 100)) : 100;
  html += `<div class="mon-block">
    <div class="mon-block-head">
      <strong>🎟 ${escHtml(mon.season_name || "СЕЗОН 1: КАССЕТА 94")}</strong>
      <span class="meta-chip ${sp.is_premium ? "meta-chip-lv" : ""}">${sp.is_premium ? "★ ПРЕМИУМ" : "БАЗОВЫЙ"}</span>
    </div>
    <div class="bp-head-meta">
      <span>Уровень <b>${sp.tier}</b> / ${sp.max_tier}</span>
      <span class="muted">${sp.tier >= sp.max_tier ? "MAX" : `${sp.xp_in_tier} / ${sp.xp_per_tier} БП XP`}</span>
    </div>
    <div class="pity-bar-wrap" style="margin:6px 0 8px;">
      <div class="pity-bar-fill" style="width:${xpPct}%;background:linear-gradient(90deg,#5de2ff,#c77dff)"></div>
      <span>Бесплатно до +500 💠 ЗТ · Премиум до +1 450 💠 ЗТ + 4 косметики</span>
    </div>
    <div class="bp-actions-row">
      ${sp.claimable_count > 0 ? `<button id="btn-bp-claim-all" class="btn-play" type="button">ЗАБРАТЬ ВСЁ (${sp.claimable_count})</button>` : ""}
      ${!sp.is_premium ? `
        <button id="btn-bp-buy-zt" class="btn-zt" type="button">💠 1 800 ЗТ</button>
        <button id="btn-bp-buy-prem" class="btn-stars" type="button">⭐ 199 Stars</button>
      ` : ""}
    </div>
    <div class="bp-tiers-list">
      <div class="bp-tier-head-row">
        <span>УР.</span><span>БЕСПЛАТНО</span><span>★ ПРЕМИУМ</span>
      </div>
      ${tiers.map((t) => {
        const reached = t.tier <= sp.tier;
        const freeClaimed = cfSet.has(t.tier);
        const premClaimed = cpSet.has(t.tier);
        const freeReady = reached && !freeClaimed;
        const premReady = reached && sp.is_premium && !premClaimed;
        const mkSlot = (rw, track, claimed, ready, lockedPrem) => {
          const txt = formatRewardBundle(rw) || "—";
          if (claimed) return `<div class="bp-slot is-claimed"><span>${escHtml(txt)}</span><small>✓</small></div>`;
          if (ready) return `<button class="bp-slot is-ready btn-bp-claim" data-tier="${t.tier}" data-track="${track}" type="button"><span>${escHtml(txt)}</span><small>ЗАБРАТЬ</small></button>`;
          return `<div class="bp-slot is-locked"><span>${escHtml(txt)}</span><small>${lockedPrem ? "★ 🔒" : "🔒"}</small></div>`;
        };
        return `<div class="bp-tier-row ${reached ? "is-reached" : ""}">
          <span class="bp-tier-num">${t.tier}</span>
          ${mkSlot(t.free, "free", freeClaimed, freeReady, false)}
          ${mkSlot(t.premium, "premium", premClaimed, premReady, !sp.is_premium)}
        </div>`;
      }).join("")}
    </div>
  </div>`;

  body.innerHTML = html;

  const streakBtn = $("btn-claim-streak");
  if (streakBtn) {
    streakBtn.onclick = async () => {
      streakBtn.disabled = true;
      const res = await metaApiPost("/api/game/monetization/streak/claim");
      if (!res.ok) {
        streakBtn.disabled = false;
        sfx("error");
        return showToast(res.error || "Ошибка календаря", "error");
      }
      if (res.profile) META.profile = res.profile;
      if (res.monetization) META.monetization = res.monetization;
      sfx("dailyClaim");
      haptic("success");
      showToast(`День ${res.day}: ${formatRewardBundle(res.granted)}!`, "stamp");
      renderShopScreen();
      renderMenuProfile();
    };
  }

  body.querySelectorAll(".btn-pass-wq-claim").forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      const res = await metaApiPost("/api/game/meta/weekly-quest/claim", { quest_id: btn.dataset.wqid });
      if (!res.ok) { btn.disabled = false; sfx("error"); return showToast(res.error || "Ошибка", "error"); }
      if (res.profile) META.profile = res.profile;
      META.weekly_quests = res.weekly_quests;
      if (META.profile.stats) META.profile.stats.weekly_quests = res.weekly_quests;
      sfx("dailyClaim");
      haptic("success");
      showToast(`+${res.reward_zt} 💠 ЗТ · +${res.reward_tugriki} 🪙 · +${res.bp_xp} БП XP!`, "stamp");
      await refreshMonetizationSilent();
      renderShopScreen();
      renderMenuProfile();
    };
  });

  body.querySelectorAll(".btn-pass-dq-claim").forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      const res = await metaApiPost("/api/game/meta/daily-quest/claim", { quest_id: btn.dataset.qid });
      if (!res.ok) { btn.disabled = false; sfx("error"); return showToast(res.error || "Ошибка", "error"); }
      META.daily_quests = res.daily_quests;
      META.profile.tugriki = res.tugriki;
      if (META.profile.stats) META.profile.stats.daily_quests = res.daily_quests;
      sfx("coinClink");
      haptic("success");
      showToast(`+${res.reward} 🪙 · +50 БП XP!`, "stamp");
      await refreshMonetizationSilent();
      renderShopScreen();
      renderMenuProfile();
    };
  });

  const claimAllBtn = $("btn-bp-claim-all");
  if (claimAllBtn) {
    claimAllBtn.onclick = async () => {
      claimAllBtn.disabled = true;
      const res = await metaApiPost("/api/game/monetization/pass/claim-all");
      if (!res.ok) { claimAllBtn.disabled = false; sfx("error"); return showToast(res.error || "Ошибка", "error"); }
      if (res.profile) META.profile = res.profile;
      if (res.monetization) META.monetization = res.monetization;
      sfx("levelUp");
      haptic("success");
      showToast(`Забрано наград (${res.claimed_count}): ${formatRewardBundle(res.granted)}!`, "stamp");
      renderShopScreen();
      renderMenuProfile();
    };
  }

  const buyZtBtn = $("btn-bp-buy-zt");
  if (buyZtBtn) {
    buyZtBtn.onclick = () => buyProductWithZtAction({
      sku: "bp_s1_premium",
      title: "Премиум Пропуск Смены",
      ztPrice: 1800,
      btn: buyZtBtn,
    });
  }
  const buyPremBtn = $("btn-bp-buy-prem");
  if (buyPremBtn) {
    buyPremBtn.onclick = () => startStarsCheckout({
      sku: "bp_s1_premium",
      title: "Премиум Пропуск Смены",
      stars: 199,
      btn: buyPremBtn,
    });
  }

  body.querySelectorAll(".btn-bp-claim").forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      const res = await metaApiPost("/api/game/monetization/pass/claim", {
        tier: Number(btn.dataset.tier),
        track: btn.dataset.track === "premium" ? "premium" : "free",
      });
      if (!res.ok) { btn.disabled = false; sfx("error"); return showToast(res.error || "Ошибка", "error"); }
      if (res.profile) META.profile = res.profile;
      if (res.monetization) META.monetization = res.monetization;
      sfx("coinClink");
      haptic("light");
      showToast(`Ур. ${res.tier}: ${formatRewardBundle(res.granted)}!`, "stamp");
      renderShopScreen();
      renderMenuProfile();
    };
  });
}

function renderDailyShowcase(body) {
  const shop = META.daily_shop || { slots: [], reroll_cost: 50 };
  const owned = META.cards || {};
  const bal = getShopBalances();
  const resetIn = formatMskResetCountdown();
  const hasVipFree = Boolean(META.monetization && META.monetization.vip && META.monetization.vip.free_reroll_avail);
  const canReroll = hasVipFree || bal.earned >= (shop.reroll_cost || 50);

  let html = `
    <div class="shop-top-row">
      <div class="muted">Ежедневная витрина · до сброса ${resetIn}</div>
      <button id="btn-daily-reroll" class="btn-small" aria-disabled="${canReroll ? "false" : "true"}">
        ${hasVipFree ? "★ ОБНОВИТЬ (VIP 0 🪙)" : `ОБНОВИТЬ (${shop.reroll_cost} 🪙)`}
      </button>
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
        ${sl.bought ? "КУПЛЕНО" : `🪙 ${sl.price} ТУГР.`}
      </button>
    </div>`;
  });
  html += `</div>
    <div class="shop-wardrobe-cta">
      <div>
        <strong>🎨 ГАРДЕРОБ И СТИЛЬ</strong>
        <div class="muted">Рамки, титулы, рубашки и крит-эффекты с предпросмотром — без P2W.</div>
      </div>
      <button id="btn-shop-to-wardrobe" class="btn-small" type="button">ОТКРЫТЬ →</button>
    </div>`;
  body.innerHTML = html;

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
      if (!res.ok) { sfx("error"); return showToast(res.error || "Ошибка", "error"); }
      META.daily_shop = res.shop;
      META.profile.tugriki = res.tugriki;
      if (res.used_vip_free && META.monetization && META.monetization.vip) {
        META.monetization.vip.free_reroll_avail = false;
        showToast("★ Бесплатный VIP-реролл витрины!");
      }
      sfx("deal");
      renderShopScreen();
      renderMenuProfile();
    };
  }
  body.querySelectorAll(".btn-daily-buy").forEach((btn) => {
    btn.onclick = async () => {
      if (btn.getAttribute("aria-disabled") === "true") {
        showShopNeedToast(Number(btn.dataset.price) || 0, false);
        return;
      }
      btn.disabled = true;
      const res = await metaApiPost("/api/game/shop/daily/buy", { slot: Number(btn.dataset.slot) });
      if (!res.ok) { btn.disabled = false; sfx("error"); return showToast(res.error || "Ошибка покупки", "error"); }
      META.daily_shop = res.shop;
      META.cards = res.cards;
      META.profile.tugriki = res.tugriki;
      sfx("coinClink");
      haptic("light");
      showToast("Карта добавлена в коллекцию!");
      renderShopScreen();
      renderMenuProfile();
    };
  });
}

function renderPromoTab(body) {
  const mon = META.monetization || {};
  const ref = mon.referrals || { ref_code: "", referred_by: null, invited_count: 0, claimed_milestones: [] };
  const refDefs = mon.referral_rewards || { invitee: {}, inviter: {}, milestones: [] };
  const botUser = (PLAYER && PLAYER.bot_username) || "Ga4iGnida_bot";
  const refLink = ref.ref_code ? `https://t.me/${botUser}?start=ref_${ref.ref_code}` : `https://t.me/${botUser}`;
  const claimedSet = new Set((ref.claimed_milestones || []).map(Number));

  body.innerHTML = `
    <div class="mon-block">
      <div class="mon-block-head"><strong>🎁 ПРОМОКОД</strong><span class="muted">Подарки от Бийска-94</span></div>
      <div class="promo-input-row">
        <input id="promo-code-input" class="promo-input" type="text" maxlength="32" placeholder="Введи промокод (например DYMOK94)" autocomplete="off" />
        <button id="btn-promo-redeem" class="btn-play" type="button">ОК</button>
      </div>
      <div class="muted" style="margin-top:6px;">Промокоды дают 🪙 Тугрики, 💠 ЗТ, кейсы, опыт Пропуска и косметику.</div>
    </div>

    <div class="mon-block">
      <div class="mon-block-head">
        <strong>🤝 ПРИГЛАСИ ДРУЗЕЙ</strong>
        <span class="meta-chip meta-chip-lv">Приглашено: ${ref.invited_count || 0}</span>
      </div>
      <div class="muted" style="margin-bottom:8px;">
        Друг получит: <b>${escHtml(formatRewardBundle(refDefs.invitee) || "+250 🪙 · +25 💠 ЗТ · +1 Кейс")}</b><br/>
        Ты получишь за каждого: <b>${escHtml(formatRewardBundle(refDefs.inviter) || "+350 🪙 · +40 💠 ЗТ · +1 Кейс")}</b>
      </div>
      <div class="ref-link-box">
        <div>
          <small class="muted">Твой код приглашения</small>
          <strong class="ref-code-big">${escHtml(ref.ref_code || "—")}</strong>
        </div>
        <div class="ref-link-actions">
          <button id="btn-ref-copy" class="btn-small" type="button">КОПИРОВАТЬ</button>
          <button id="btn-ref-share" class="btn-play" type="button">ПОДЕЛИТЬСЯ</button>
        </div>
      </div>
      ${Array.isArray(refDefs.milestones) && refDefs.milestones.length ? `
        <div class="ref-milestones">
          ${refDefs.milestones.map((m) => {
            const done = claimedSet.has(Number(m.count)) || (ref.invited_count || 0) >= Number(m.count);
            return `<div class="ref-ms-row ${done ? "is-done" : ""}">
              <span>${done ? "✓" : "○"} ${escHtml(m.label)}</span>
              <b>${escHtml(formatRewardBundle(m.rewards))}</b>
            </div>`;
          }).join("")}
        </div>` : ""}
      <div class="ref-apply-wrap">
        ${ref.referred_by
          ? `<div class="muted">✓ Код приглашения друга уже активирован.</div>`
          : `<div class="muted" style="margin-bottom:4px;">Есть код друга? Введи и забери бонус:</div>
             <div class="promo-input-row">
               <input id="ref-code-input" class="promo-input" type="text" maxlength="32" placeholder="Код друга (TANYA...)" autocomplete="off" />
               <button id="btn-ref-apply" class="btn-secondary" type="button">ПРИМЕНИТЬ</button>
             </div>`}
      </div>
    </div>`;

  const promoBtn = $("btn-promo-redeem");
  const promoInp = $("promo-code-input");
  if (promoBtn && promoInp) {
    promoBtn.onclick = async () => {
      const code = promoInp.value.trim();
      if (!code) { sfx("error"); return showToast("Введи промокод", "error"); }
      promoBtn.disabled = true;
      const res = await metaApiPost("/api/game/monetization/promo/redeem", { code });
      promoBtn.disabled = false;
      if (!res.ok) { sfx("error"); return showToast(res.error || "Промокод не сработал", "error"); }
      promoInp.value = "";
      if (res.profile) META.profile = res.profile;
      if (res.monetization) META.monetization = res.monetization;
      sfx("purchase");
      haptic("success");
      showToast(`Промокод ${res.code}: ${formatRewardBundle(res.granted)}!`, "stamp");
      renderShopScreen();
      renderMenuProfile();
    };
  }

  const copyBtn = $("btn-ref-copy");
  if (copyBtn) {
    copyBtn.onclick = () => {
      sfx("click");
      const text = ref.ref_code || refLink;
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        navigator.clipboard.writeText(refLink).then(
          () => showToast("Ссылка скопирована!"),
          () => showToast(`Твой код: ${text}`),
        );
      } else {
        showToast(`Твой код: ${text}`);
      }
    };
  }

  const shareBtn = $("btn-ref-share");
  if (shareBtn) {
    shareBtn.onclick = () => {
      sfx("click");
      const text = `Залетай в «Таня против Бывших»! Введи мой код ${ref.ref_code} в Магазине → Промо и забери +250 🪙, +25 💠 ЗТ и бесплатный кейс!`;
      const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(refLink)}&text=${encodeURIComponent(text)}`;
      const tg = window.Telegram && window.Telegram.WebApp;
      if (tg && typeof tg.openTelegramLink === "function") tg.openTelegramLink(shareUrl);
      else window.open(shareUrl, "_blank", "noopener");
    };
  }

  const refApplyBtn = $("btn-ref-apply");
  const refInp = $("ref-code-input");
  if (refApplyBtn && refInp) {
    refApplyBtn.onclick = async () => {
      const code = refInp.value.trim();
      if (!code) { sfx("error"); return showToast("Введи код друга", "error"); }
      refApplyBtn.disabled = true;
      const res = await metaApiPost("/api/game/monetization/referral/apply", { code });
      refApplyBtn.disabled = false;
      if (!res.ok) { sfx("error"); return showToast(res.error || "Код не найден", "error"); }
      if (res.profile) META.profile = res.profile;
      if (res.monetization) META.monetization = res.monetization;
      sfx("purchase");
      haptic("success");
      showToast(`Бонус друга: ${formatRewardBundle(res.granted)}!`, "stamp");
      renderShopScreen();
      renderMenuProfile();
    };
  }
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
  const freeVip = (META.profile.stats && META.profile.stats.free_vip_cases) || 0;
  let html = `<div class="cases-list">`;
  banners.forEach((b) => {
    const isPaid = String(b.currency || "") === "paid";
    const accent = b.accent || (isPaid ? "#5de2ff" : "#5aa9ff");
    const p = pity[b.id] || { pulls_since_leg: 0, leg_hard_pity: b.leg_hard_pity };
    const hardPity = Math.max(1, Number(p.leg_hard_pity || b.leg_hard_pity) || 25);
    const pct = Math.min(100, Math.round((p.pulls_since_leg / hardPity) * 100));
    const freeCnt = b.id === "standard" ? freeStd : b.id === "vip" ? freeVip : 0;
    const useFree = freeCnt > 0;
    const caseIco = b.icon || b.art || `/game/assets/cases/case_${b.id}.png`;
    const curUnit = isPaid ? "💠 ЗТ" : "🪙";
    const has5Discount = !useFree && (b.id === "vip" || b.id === "elite");
    const p5 = useFree ? Math.max(0, 5 - freeCnt) * b.price : Math.round(b.price * 5 * (has5Discount ? 0.9 : 1));
    const pullsLeft = Math.max(1, hardPity - (p.pulls_since_leg || 0));
    const nearPityTag = pullsLeft <= 3 ? ` <span class="stars-sku-badge" style="margin-left:4px;">🔥 ДО ГАРАНТА ${pullsLeft}!</span>` : "";
    const stars1 = Number(b.stars_price) || 50;
    const stars5 = Number(b.stars_price_5) || 225;
    html += `<div class="case-banner-card ${isPaid ? "is-vip-case" : ""}" style="border-color:${accent}">
      <div class="case-head">
        <div class="case-head-left">
          <img class="case-banner-ico" src="${escHtml(caseIco)}" onerror="this.src='/game/assets/cases/case_standard.png'" alt="" />
          <div>
            <strong>${isPaid ? "💠 " : ""}${escHtml(b.name)}${nearPityTag}</strong>
            <div class="muted">${escHtml(b.subtitle || "")}</div>
          </div>
        </div>
        <div class="case-open-actions">
          <button class="${isPaid ? "btn-zt" : "btn-primary"} btn-open-case" data-bid="${b.id}" data-count="1" data-price="${b.price}" data-paid="${isPaid ? 1 : 0}" data-free="${useFree ? 1 : 0}">
            ${useFree ? `ОТКРЫТЬ (${freeCnt} БИЛ.)` : `×1 · ${b.price} ${curUnit}`}
          </button>
          <button class="btn-secondary btn-open-case" data-bid="${b.id}" data-count="5" data-price="${p5}" data-paid="${isPaid ? 1 : 0}" data-free="${useFree && freeCnt >= 5 ? 1 : 0}">
            ×5 · ${p5} ${curUnit}${has5Discount ? " (-10%)" : ""}
          </button>
        </div>
      </div>
      ${isPaid ? `<div class="case-direct-stars-row">
        <span class="muted">Или купить билеты напрямую за Telegram Stars:</span>
        <div class="dual-buy-row">
          <button class="btn-stars btn-direct-vip-stars" data-sku="direct_vip_case_1" data-title="VIP-кейс ×1" data-stars="${stars1}" type="button">⭐ ${stars1} Stars (×1)</button>
          <button class="btn-stars btn-direct-vip-stars" data-sku="direct_vip_case_5" data-title="VIP-кейс ×5" data-stars="${stars5}" type="button">⭐ ${stars5} Stars (×5)</button>
        </div>
      </div>` : ""}
      ${b.desc ? `<p class="muted case-desc-txt">${escHtml(b.desc)}</p>` : ""}
      ${formatOddsBar(b.odds)}
      <div class="pity-bar-wrap">
        <div class="pity-bar-fill" style="width:${pct}%;background:${accent}"></div>
        <span>Гарант легендарки: ${p.pulls_since_leg} / ${hardPity} кейсов · +15 БП XP</span>
      </div>
    </div>`;
  });
  html += `</div>`;
  body.innerHTML = html;

  body.querySelectorAll(".btn-direct-vip-stars").forEach((btn) => {
    btn.onclick = () => startStarsCheckout({
      sku: btn.dataset.sku,
      title: btn.dataset.title,
      stars: Number(btn.dataset.stars) || 50,
      btn,
    });
  });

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
        purchase_id: purchaseId,
      });
      btn.dataset.busy = "0";
      btn.classList.remove("is-busy");
      if (!res.ok) { sfx("error"); return showToast(res.error || "Не удалось открыть кейс", "error"); }
      delete btn.dataset.purchaseId;
      META.pity = res.pity;
      META.cards = res.cards;
      META.profile.tugriki = res.tugriki;
      if (res.tugriki_paid != null) META.profile.tugriki_paid = res.tugriki_paid;
      if (META.profile.stats) {
        META.profile.stats.free_standard_cases = res.free_standard_cases;
        if (res.free_vip_cases != null) META.profile.stats.free_vip_cases = res.free_vip_cases;
      }
      renderShopScreen();
      renderMenuProfile();
      refreshMonetizationSilent();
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
      const stampTxt = rw.status === "new" ? "НОВАЯ!" : rw.status === "upgrade" ? `+1 УР. (Ур.${rw.level})` : `MAX +${rw.tugriki} 🪙`;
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
    [120, 260, 440, 680, 980, 1360, 1820, 2320].forEach((ms) => {
      if (ms < spinMs - 180) {
        caseTickTimers.push(setTimeout(() => sfx("rouletteTick"), ms));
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
      if (!res.ok) { sfx("error"); return showToast(res.error || "Не удалось выбрать героя", "error"); }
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
    const rew = [`+${a.reward_tugriki} 🪙`];
    if (a.reward_tugriki_paid) rew.push(`+${a.reward_tugriki_paid} 💠 ЗТ`);
    if (a.reward_cases) rew.push(`+${a.reward_cases} Кейс.`);
    if (a.reward_cosmetic) rew.push("🎨 Косметика");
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
      if (!res.ok) { btn.disabled = false; sfx("error"); return showToast(res.error || "Ошибка", "error"); }
      const claimed = (META.achievements || []).find((x) => x.id === btn.dataset.aid);
      META.profile = res.profile;
      META.achievements = res.achievements;
      sfx("achvFanfare");
      haptic("success");
      const ztBonus = claimed && claimed.reward_tugriki_paid ? ` (+${claimed.reward_tugriki_paid} 💠 ЗТ!)` : "";
      showToast(claimed ? `${claimed.name} — ЗАБРАНО!${ztBonus}` : "ДОСТИЖЕНИЕ ПОЛУЧЕНО!", "stamp");
      renderAchievementsScreen();
      renderMenuProfile();
    };
  });
}
