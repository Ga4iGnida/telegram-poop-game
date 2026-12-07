// Module: tutorial_hub.js
// Единый обучающий хаб: все системы игры в одном экране.

function tutHubKey() {
  const uid = typeof PLAYER !== "undefined" && PLAYER && PLAYER.user_id ? String(PLAYER.user_id) : "";
  return uid ? `tanya_tut_hub_v1_${uid}` : "tanya_tut_hub_v1";
}

const TUT_HUB_MODULES = [
  {
    id: "basics",
    cat: "basics",
    icon: "home",
    tag: "СТАРТ",
    title: "Первые шаги",
    desc: "Как устроен забег: ОД, карты, Ярость и награды.",
    featured: true,
    intro: "Забег — это путь от первого этапа до босса. Ты собираешь колоду, копишь Ярость и решаешь, когда бить Ультой. Умер — вернулся в меню, но профиль и награды остались.",
    sections: [
      { title: "Цель", text: "Дойди до конца Сюжетного режима или продержись подольше в Бесконечном. Смерть не отбирает прогресс профиля и уже полученные награды." },
      { title: "Ресурсы", bullets: [
        "ОД: базово 3 очка на ход. Карты стоят ОД.",
        "Рука: 4 карты. Атаки бьют, защита даёт Щит, тактики меняют правила.",
        "Ярость: копится от твоих действий. На 100% открывается Ульта.",
        "HP: упало до нуля — забег окончен."
      ] },
      { title: "Награды", text: "За этапы дают Тугрики, XP и карты. Первое закрытие этапа 8 приносит +600 Тугриков. Первое закрытие Акта II — +2 AP, дальше AP платят только новые ступени сложности." }
    ],
    tip: "Не сливай весь ОД в атаку: Щит и контроль часто решают бой.",
    actions: [{ label: "В ТРЕНИРОВОЧНЫЙ БОЙ", action: "training" }]
  },
  {
    id: "battle",
    cat: "battle",
    icon: "sword",
    tag: "ПРАКТИКА",
    title: "Тренировочный бой",
    desc: "Базово 3 ОД, 4 карты, ход босса и Ульта на 100% Ярости.",
    featured: true,
    intro: "Бой пошаговый: сначала ты, потом враг. Под HP босса видно, что он сделает в ответ. Прочитал — спланировал ход.",
    sections: [
      { title: "Ход", bullets: [
        "Базово 3 ОД на ход и 4 карты в руке.",
        "Атаки бьют, защита даёт Щит, тактики меняют правила.",
        "Щит сгорает в начале твоего следующего хода.",
        "Ход врага виден заранее: атака, защита или дебафф."
      ] },
      { title: "Ярость и Ульта", text: "Ярость растёт от сыгранных карт. На 100% жми «УЛЬТА!» — это бесплатный мощный ход." },
      { title: "Напарники", text: "Лиза и Рита помогают бесплатно, но уходят на КД. Каждое применение заряжает их Ульту — она открывается на 5-м уровне напарницы." }
    ],
    tip: "Серая кнопка напарницы — не баг: либо КД, либо Ульта ещё закрыта.",
    actions: [{ label: "НАЧАТЬ ТРЕНИРОВКУ", action: "training" }]
  },
  {
    id: "synergies",
    cat: "battle",
    icon: "bonuses",
    tag: "20 ПАР",
    title: "Синергии карт",
    desc: "20 пар карт, которые срабатывают при игре подряд.",
    featured: true,
    intro: "Синергия срабатывает, когда карты пары идут друг за другом. Бонус бывает пассивным или усиливает следующие действия.",
    sections: [
      { title: "Как это работает", bullets: [
        "Обе карты должны быть в колоде.",
        "Сыграй первую, сразу за ней вторую — пара активируется.",
        "Бонус у каждой пары свой: урон, Яд, Щит, ОД или лечение."
      ] }
    ],
    tip: "Собирай колоду вокруг двух-трёх пар. Пихать все 20 — верный способ не собрать ни одной.",
    custom: "synergies",
    actions: [{ label: "ОТКРЫТЬ КОЛОДУ", action: "deck" }]
  },
  {
    id: "deck",
    cat: "battle",
    icon: "shield",
    tag: "10 + ГЕРОЙ",
    title: "Колода",
    desc: "10 базовых карт, уникальные карты героя и 1 легендарная. 68 карт и 5 пресетов.",
    intro: "Колода — 10 базовых карт, уникальные карты героя и 1 легендарная. В пуле 68 карт, из них 10 легендарных, и 5 слотов под пресеты.",
    sections: [
      { title: "Правила", bullets: [
        "10 базовых карт и уникальные карты героя.",
        "1 легендарная карта; с Русланом открывается второй слот.",
        "В пуле 68 карт: обычные, редкие, эпические, уникальные и 10 легендарных.",
        "Уровни 1–10: чем выше, тем сильнее эффект.",
        "5 пресетов для быстрых сборок."
      ] },
      { title: "Как собрать", text: "Открой «КОЛОДУ», выбери карты и сохрани пресет. Легендарка одна — выбирай под свой план." }
    ],
    tip: "Синергия работает, только если обе карты пары в колоде. Проверь перед сохранением.",
    actions: [{ label: "ОТКРЫТЬ КОЛОДУ", action: "deck" }]
  },
  {
    id: "story",
    cat: "content",
    icon: "home",
    tag: "12 ЭТАПОВ",
    title: "Сюжет",
    desc: "12 этапов, развилки А/Б/В и боссы. Акт I — бывшие Тани, Акт II — разборка за подруг и финальная Бывшая, с которой пять лет.",
    intro: "12 этапов. На каждом — шестёрка, развилка А/Б/В, вторая шестёрка и босс. В сюжете играет выбранный герой; история рассказана от лица Тани.",
    sections: [
      { title: "Структура", bullets: [
        "Акт I: этапы 1–8. Восемь бывших Тани, от Вани (1/10) до Никиты (10/10).",
        "Между актами — «Перемотка»: двор помогает подругам с их бывшими.",
        "Акт II: этапы 9–12. Кидала Лизы, Алёна Жени, Арина Руслана и Бывшая, с которой пять лет, — та, о которой не говорят.",
        "После первой шестёрки выбираешь развилку: А, Б или В.",
        "Вторая шестёрка, затем босс этапа."
      ] },
      { title: "Награды", text: "За первое закрытие этапа 8 — +600 Тугриков. За остальные этапы — карты, XP и Тугрики." }
    ],
    tip: "Развилки меняют врагов и награды. Худший выбор — не выбирать.",
    actions: [{ label: "ОТКРЫТЬ ХРОНИКУ", action: "story" }]
  },
  {
    id: "endless",
    cat: "content",
    icon: "rage",
    tag: "ВОЛНЫ",
    title: "Бесконечность",
    desc: "Цикл из 5 узлов, талоны смены и сундук босса.",
    intro: "Бесконечный режим: круги по 5 узлов. Каждый забег собирается заново.",
    sections: [
      { title: "Узлы", bullets: [
        "Волна — обычный бой.",
        "Элита — сильный враг, жирнее награда.",
        "Торговец — карты и предметы за талоны смены.",
        "Лагерь — лечение, чистка колоды или бафф.",
        "Событие — риск и награда."
      ] },
      { title: "Прогресс", text: "За узлы дают талоны смены. AP Бесконечный режим не платит — AP только за сюжетные ступени. На финале ждёт сундук босса." }
    ],
    tip: "Не гонись за каждой волной. Иногда лагерь полезнее лишнего боя.",
    actions: [{ label: "В БЕСКОНЕЧНОСТЬ", action: "endless" }]
  },
  {
    id: "events",
    cat: "content",
    icon: "crown",
    tag: "РЕЙД",
    title: "Ивенты и рейды",
    desc: "Мировой рейд Сони и соло-архив Созвон-Босса. Награды и косметика.",
    intro: "Два больших ивента: мировой рейд Сони Сплетницы и соло-архив Созвон-Босса.",
    sections: [
      { title: "Рейд Сони", bullets: [
        "5 фаз, кенты, рулетка бонусов и предметы.",
        "Топ-1 и Топ-3 получают косметику.",
        "В зачёт идёт лучший урон за сутки (UTC+7)."
      ] },
      { title: "Архив Созвон-Босса", bullets: [
        "Соло-испытание: 1 800 HP, 5 кентов, прогресс сохраняется после каждого.",
        "За полное прохождение — 700 Тугриков."
      ] },
      { title: "Как попасть", text: "Меню → «ИВЕНТЫ · АРХИВ». Рейд доступен, пока ивент активен." }
    ],
    tip: "Сначала добей кентов: их награды усиливают тебя перед фазами босса.",
    actions: [{ label: "ОТКРЫТЬ ИВЕНТЫ", action: "events" }]
  },
  {
    id: "ascension",
    cat: "progress",
    icon: "trophy",
    tag: "AP 0–12",
    title: "Восхождение",
    desc: "AP за сложность сюжетки, потолок 12 и прогресс ступеней.",
    intro: "AP — Очки Восхождения. Тратишь их на узлы Восхождения в профиле. Зарабатываются только сюжетом.",
    sections: [
      { title: "Как дают AP", bullets: [
        "Пройди все 12 этапов на новой ступени — +2 AP.",
        "Ступени идут по очереди: Обычный, +1, +2 и так далее.",
        "Платят Обычный…+5. На +6…+10 — только прогресс и слава.",
        "Перепроход нижних ступеней AP не даёт."
      ] },
      { title: "Потолок", text: "Максимум 12 AP — это потолок. Бесконечный режим AP не платит." },
      { title: "Ступени сложности", text: "За каждую ступень HP врагов +20%, урон +12%: 100% → 120% → … → 300% на +10. Модификаторы копятся: на +3 работают моды +1, +2 и +3." },
      { title: "Рейтинг", text: "Очки сюжетного рейтинга умножаются на (1 + 0,3 × ступень): на +10 это ×4. В таблице видно, на какой сложности сыгран забег." },
      { title: "ДоТы (Яд / Ожог / Мороз / Молния)", bullets: [
        "Яд: бьёт сквозь Щит, каждый тик уменьшает стаки вдвое.",
        "Ожог: не стакается — остаётся большее значение. Сначала выжигает Щит цели.",
        "Мороз: цель лечится на 50% слабее и бьёт на 25% слабее.",
        "Молния: бьёт врага и его суммонов, проходит сквозь Щит, не снимая его."
      ] }
    ],
    tip: "Не прыгай сразу на +10. Каждая новая ступень — это +2 AP, а не медаль за героизм.",
    custom: "ascension",
    actions: [{ label: "ОТКРЫТЬ ВОСХОЖДЕНИЕ", action: "ascension" }]
  },
  {
    id: "shop",
    cat: "content",
    icon: "crown",
    tag: "КЕЙСЫ",
    title: "Магазин и кейсы",
    desc: "3 кейса, гарант легендарки, ежедневная витрина и герои.",
    intro: "Кейсы, ежедневная витрина и разблокировка героев. Тугрики сами не появятся — заглядывай в награды.",
    sections: [
      { title: "Кейсы", bullets: [
        "3 кейса: 120 / 240 / 360 Тугриков.",
        "Счётчик гаранта: чем дольше нет легендарки, тем выше шанс. На лимите — 100%.",
        "Внутри — карты, а дубликаты превращаются в Тугрики."
      ] },
      { title: "Ежедневная витрина", text: "Обновляется в 00:00 МСК. Можно докупить карту или прокрутить ассортимент за Тугрики." },
      { title: "Герои", text: "Разблокировка героя — 1200 Тугриков. У каждого свой стиль, Ульта и уникальные карты." }
    ],
    tip: "Сначала глянь витрину: нужная карта может лежать там дешевле, чем ловить её в кейсе.",
    actions: [{ label: "В МАГАЗИН", action: "shop" }]
  },
  {
    id: "profile",
    cat: "progress",
    icon: "energy",
    tag: "XP 1–60",
    title: "Профиль и дерево",
    desc: "XP 1–60, дерево навыков, 16 узлов Восхождения и SP/AP.",
    intro: "Профиль — твой долгосрочный прогресс. Здесь растут статы, открываются награды и новые стили игры.",
    sections: [
      { title: "Уровень", text: "XP 1–60. Уровни открывают награды и возможности." },
      { title: "Дерево навыков", text: "Трать SP на пассивные бонусы." },
      { title: "Восхождения", text: "16 узлов на героя, меняют стиль. Стоят AP." },
      { title: "Сброс", text: "Первый сброс бесплатный, дальше каждый вдвое дороже предыдущего: 100, 200, 400 Тугриков и так далее." }
    ],
    tip: "Не спеши сбрасывать дерево: сначала обкатай билд в бою.",
    actions: [{ label: "ОТКРЫТЬ ПРОФИЛЬ", action: "profile" }]
  },
  {
    id: "achievements",
    cat: "progress",
    icon: "trophy",
    tag: "ТОП",
    title: "Достижения и рейтинг",
    desc: "Награды за подвиги и таблицы лидеров.",
    intro: "Достижения дают награды за конкретные подвиги, а рейтинг показывает, кто глубже всех закопался.",
    sections: [
      { title: "Достижения", text: "Список задач с наградами. Прогресс копится сам — забирай, когда готово." },
      { title: "Рейтинг", text: "Три таблицы: Сюжет, Бесконечный режим и Рейд." }
    ],
    tip: "После каждого забега проверяй «ЗАБРАТЬ»: награда не упадёт сама.",
    actions: [
      { label: "ДОСТИЖЕНИЯ", action: "achievements" },
      { label: "РЕЙТИНГ", action: "leaderboard" }
    ]
  },
  {
    id: "allies",
    cat: "progress",
    icon: "shield",
    tag: "6 ГЕРОЕВ",
    title: "Напарники",
    desc: "6 героев: уровни 1–10, скиллы на 2/3/4 и Ульта на 5-м.",
    intro: "В бою помогают напарницы. Базовые — Лиза и Рита, всего в ростере 6 героев.",
    sections: [
      { title: "Уровни", text: "Уровни 1–10. Скиллы открываются на 2, 3 и 4-м; на 5-м — Ульта. XP получают только 2 выбранные напарницы." },
      { title: "Ульта", text: "Ульта открывается на 5-м уровне; для заряда нужно 3 применения напарницы в этом забеге." },
      { title: "КД", text: "Пока напарница на КД, кнопка серая. Закрытая Ульта блокирует только кнопку Ульты в её окне. Это не баг." }
    ],
    tip: "Прокачивай напарниц: на 5-м уровне они становятся заметно сильнее.",
    actions: [{ label: "В ТРЕНИРОВОЧНЫЙ БОЙ", action: "training" }]
  },
  {
    id: "cosmetics",
    cat: "progress",
    icon: "music",
    tag: "VHS",
    title: "Косметика",
    desc: "Рамки, титулы, рубашки карт и эффекты крита.",
    intro: "Косметика меняет внешний вид, но не трогает баланс.",
    sections: [
      { title: "Откуда", bullets: [
        "Награды ивентов и рейдов.",
        "Достижения."
      ] },
      { title: "Где надеть", text: "Профиль → Гардероб. Там же вся коллекция." }
    ],
    tip: "Косметика не даёт силы. Собирай то, что нравится.",
    actions: [{ label: "ПРОФИЛЬ → ГАРДЕРОБ", action: "wardrobe" }]
  }
];

const TUT_HUB_BONUS_LABELS = {
  dmg_mult: "урон",
  vuln: "уязвимость",
  pierce: "пробой",
  poison: "Яд",
  detonate_dots: "взрыв ДоТ",
  energy: "ОД",
  ally_cd_reduce: "КД напарниц",
  shield_steal: "кража щита",
  summon_attack: "атака призыва",
  summon_buff: "бафф призыва",
  stun: "стан",
  block: "Щит",
  atk_strip: "снятие атаки",
  heal: "лечение",
  draw: "карты",
  tick_dots: "тик ДоТ",
  rage: "ярость",
  cd_reduce_all: "КД карт"
};

const TUT_HUB_ACTIONS = {
  training: () => {
    const saved = typeof loadSavedRun === "function" ? loadSavedRun() : null;
    if (saved && !window.confirm("Тренировка начнёт новый забег и удалит сохранённый прогресс. Продолжить?")) return;
    if (typeof applyHardmodeToConfig === "function") applyHardmodeToConfig(0);
    if (typeof startNewRun === "function") startNewRun(true);
  },
  deck: () => {
    const btn = $("btn-deckbuilder");
    if (btn) btn.click();
    else if (typeof renderDeckBuilder === "function") { renderDeckBuilder(); showScreen("deckbuilder"); }
  },
  story: () => {
    const btn = $("btn-start-run");
    if (btn) btn.click();
    else if (typeof renderStoryChronicle === "function") { renderStoryChronicle(); showScreen("story"); }
  },
  endless: () => {
    // Бесконечность не хардмод: сбрасываем ступень, чтобы не тащить баффы сюжета.
    if (typeof applyHardmodeToConfig === "function") applyHardmodeToConfig(0);
    const btn = $("btn-endless");
    if (btn && (btn.classList.contains("hidden") || btn.disabled)) {
      if (typeof showToast === "function") showToast("Бесконечность откроется после Акта I (этап 8).");
      return;
    }
    if (btn) btn.click();
    else if (typeof startNewRun === "function") startNewRun(false, "endless");
  },
  events: () => {
    const btn = $("btn-events-hub");
    if (btn && (btn.classList.contains("hidden") || btn.disabled)) {
      if (typeof showToast === "function") showToast("Ивенты откроются после Акта I (этап 8).");
      return;
    }
    if (typeof showEventsHub === "function") showEventsHub();
  },
  shop: () => {
    const btn = $("btn-shop");
    if (btn) btn.click();
    else if (typeof renderShopScreen === "function") { renderShopScreen(); showScreen("shop"); }
  },
  profile: () => {
    const btn = $("btn-profile");
    if (btn) btn.click();
    else if (typeof renderProfileScreen === "function") { renderProfileScreen(); showScreen("profile"); }
  },
  ascension: () => {
    const btn = $("btn-profile");
    if (btn) btn.click();
    else if (typeof renderProfileScreen === "function") { renderProfileScreen(); showScreen("profile"); }
    const tab = document.querySelector('#profile-tabs [data-ptab="asc"]');
    if (tab) tab.click();
  },
  achievements: () => {
    const btn = $("btn-achievements");
    if (btn) btn.click();
    else if (typeof renderAchievementsScreen === "function") { renderAchievementsScreen(); showScreen("achievements"); }
  },
  leaderboard: () => {
    const btn = $("btn-leaderboard");
    if (btn) btn.click();
  },
  wardrobe: () => {
    const profileBtn = $("btn-profile");
    if (profileBtn) profileBtn.click();
    else if (typeof renderProfileScreen === "function") { renderProfileScreen(); showScreen("profile"); }
    const tab = document.querySelector('#profile-tabs [data-ptab="wardrobe"]');
    if (tab) tab.click();
  }
};

let tutHubFilter = "all";
let tutHubOpenId = null;

function getTutHubSeen() {
  try {
    const raw = localStorage.getItem(tutHubKey());
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((id) => typeof id === "string") : [];
  } catch (_) {
    return [];
  }
}

function saveTutHubSeen(ids) {
  try {
    localStorage.setItem(tutHubKey(), JSON.stringify(ids));
  } catch (_) {}
}

function markTutHubSeen(id) {
  if (!id) return;
  const seen = getTutHubSeen();
  if (!seen.includes(id)) {
    seen.push(id);
    saveTutHubSeen(seen);
  }
}

function tutHubCardHtml(mod, seen) {
  const icon = ico(mod.icon, mod.featured ? "px-ico-lg" : "px-ico-md");
  return `<button class="tut-hub-card cat-${mod.cat}${mod.featured ? " is-featured" : ""}${seen ? " is-seen" : ""}" data-tut-module="${mod.id}" type="button">
    <span class="tut-hub-card-top">
      <span class="tut-hub-card-ico">${icon}</span>
      <span class="tut-hub-card-tag">${escHtml(mod.tag)}</span>
    </span>
    <span class="tut-hub-card-title">${escHtml(mod.title)}</span>
    <span class="tut-hub-card-desc">${escHtml(mod.desc)}</span>
    <span class="tut-hub-card-foot"><span>${seen ? "ИЗУЧЕНО" : "ПОДРОБНЕЕ"}</span><span class="tut-hub-card-arrow">→</span></span>
  </button>`;
}

function renderTutorialHub() {
  const grid = $("tut-hub-grid");
  if (!grid) return;
  const seen = getTutHubSeen();
  const seenSet = new Set(seen);
  const modules = tutHubFilter === "all"
    ? TUT_HUB_MODULES
    : TUT_HUB_MODULES.filter((m) => m.cat === tutHubFilter);
  grid.innerHTML = modules.map((m) => tutHubCardHtml(m, seenSet.has(m.id))).join("");

  document.querySelectorAll("#tut-hub-tabs .tut-hub-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tutCat === tutHubFilter);
  });

  const total = TUT_HUB_MODULES.length;
  const done = TUT_HUB_MODULES.filter((m) => seenSet.has(m.id)).length;
  const pct = total ? Math.round((done / total) * 100) : 0;
  const fill = $("tut-hub-progress-fill");
  if (fill) fill.style.width = `${pct}%`;
  const label = $("tut-hub-progress-label");
  if (label) label.textContent = `${done} / ${total}`;
  const stamp = $("tut-hub-hero-stamp");
  if (stamp) stamp.innerHTML = `${pct}%<br/>ГАЙД`;
  const seenCount = $("tut-hub-seen-count");
  if (seenCount) seenCount.textContent = String(done);
  const totalLbl = $("tut-hub-total");
  if (totalLbl) totalLbl.textContent = String(total);
}

function tutHubBonusHtml(bonus) {
  if (!bonus || typeof bonus !== "object") return "";
  const bits = Object.keys(bonus).map((key) => {
    const label = TUT_HUB_BONUS_LABELS[key] || key;
    const value = bonus[key];
    if (typeof value === "number") {
      if (key === "dmg_mult") return `${label} ×${value}`;
      if (key === "stun") return `${label} ${Math.round(value * 100)}%`;
      if (key === "ally_cd_reduce" || key === "cd_reduce_all" || key === "atk_strip") return `${label} −${value}`;
      return `${label} +${value}`;
    }
    if (value === true) return label;
    if (value && typeof value === "object") {
      const atk = value.atk ?? "?";
      const hp = value.hp ?? "?";
      return `${label} +${atk}/${hp}`;
    }
    return label;
  });
  return bits.length ? `<div class="tut-hub-synergy-bonus">${escHtml(bits.join(" · "))}</div>` : "";
}

function renderTutHubSynergyList(query = "") {
  const list = $("tut-hub-synergy-list");
  if (!list) return;
  const pairs = (CONFIG && Array.isArray(CONFIG.synergies)) ? CONFIG.synergies : [];
  const cards = (CONFIG && CONFIG.cards) || {};
  if (!pairs.length) {
    list.innerHTML = `<div class="muted">Синергии не загрузились. Попробуй открыть хаб ещё раз.</div>`;
    return;
  }
  const q = String(query || "").trim().toLowerCase();
  const filtered = pairs.filter((pair) => {
    if (!q) return true;
    const a = cards[pair.a] || {};
    const b = cards[pair.b] || {};
    return [pair.name, pair.desc, a.name, b.name]
      .some((value) => String(value || "").toLowerCase().includes(q));
  });
  if (!filtered.length) {
    list.innerHTML = `<div class="muted">Ничего не найдено. Попробуй другое имя карты.</div>`;
    return;
  }
  list.innerHTML = filtered.map((pair) => {
    const a = cards[pair.a] || {};
    const b = cards[pair.b] || {};
    const aName = a.name || pair.a || "?";
    const bName = b.name || pair.b || "?";
    const aArt = a.art || "/game/assets/card_back.jpg";
    const bArt = b.art || "/game/assets/card_back.jpg";
    return `<div class="tut-hub-synergy">
      <div class="tut-hub-synergy-head">
        <div class="tut-hub-synergy-imgs">
          <img src="${aArt}" alt="${escHtml(aName)}" loading="lazy" />
          <img src="${bArt}" alt="${escHtml(bName)}" loading="lazy" />
        </div>
        <div class="tut-hub-synergy-info">
          <div class="tut-hub-synergy-name">${escHtml(pair.name || "Синергия")}</div>
          <div class="tut-hub-synergy-cards">${escHtml(aName)} + ${escHtml(bName)}</div>
        </div>
      </div>
      <div class="tut-hub-synergy-desc">${escHtml(pair.desc || "")}</div>
      ${tutHubBonusHtml(pair.bonus)}
    </div>`;
  }).join("");
}

function tutHubAscensionHtml() {
  const hm = (CONFIG && CONFIG.hardmode) || {};
  const st = (META && META.profile && META.profile.stats) || {};
  const best = Number.isFinite(Number(st.hardmode_best_tier)) ? Number(st.hardmode_best_tier) : -1;
  const ap = Math.max(0, Number(st.hardmode_ap || 0));
  const cap = (hm.ap && hm.ap.cap) || 12;
  const tiers = (hm.tiers || []).map((t) => {
    const done = t.tier <= best;
    const color = done ? "#7ce38b" : t.tier === best + 1 ? "#c49bff" : "#666";
    return `<span class="rating-chip" style="border-color:${color};color:${color};margin:2px;">${escHtml(t.label)}${done ? " OK" : ""}</span>`;
  }).join("");
  return `<div class="profile-summary-box"><strong>Твой прогресс: AP ${ap}/${cap} · лучшая ступень ${best < 0 ? "—" : escHtml(hardmodeTierLabel(best))}</strong><div style="display:flex;flex-wrap:wrap;margin-top:6px;">${tiers}</div></div>`;
}

function tutHubActionLocked(action) {
  if (action === "endless") return !!($("btn-endless") && ($("btn-endless").classList.contains("hidden") || $("btn-endless").disabled));
  if (action === "events") return !!($("btn-events-hub") && ($("btn-events-hub").classList.contains("hidden") || $("btn-events-hub").disabled));
  return false;
}

function tutHubDetailHtml(mod) {
  const parts = [];
  if (mod.intro) parts.push(`<p class="tut-hub-detail-intro">${escHtml(mod.intro)}</p>`);
  (mod.sections || []).forEach((section) => {
    parts.push(`<div class="tut-hub-detail-section"><h4>${escHtml(section.title)}</h4>`);
    if (section.text) parts.push(`<p>${escHtml(section.text)}</p>`);
    if (section.bullets && section.bullets.length) {
      parts.push(`<ul>${section.bullets.map((item) => `<li>${escHtml(item)}</li>`).join("")}</ul>`);
    }
    parts.push("</div>");
  });
  if (mod.custom === "synergies") {
    parts.push(`<div class="tut-hub-synergy-tools"><input id="tut-hub-synergy-search" class="tut-hub-search" type="text" placeholder="Поиск по карте или синергии…" maxlength="40" /></div>`);
    parts.push(`<div id="tut-hub-synergy-list" class="tut-hub-synergy-list"></div>`);
  }
  if (mod.custom === "ascension") parts.push(tutHubAscensionHtml());
  if (mod.tip) {
    parts.push(`<div class="tut-hub-tip"><span class="tut-hub-tip-ico">${ico("bonuses", "px-ico-sm")}</span><span>${escHtml(mod.tip)}</span></div>`);
  }
  if (mod.actions && mod.actions.length) {
    parts.push(`<div class="tut-hub-actions">${mod.actions.map((action) => {
      const locked = tutHubActionLocked(action.action);
      return `<button class="btn-primary tut-hub-action" data-tut-action="${action.action}" type="button"${locked ? ' disabled aria-disabled="true"' : ""}>${escHtml(locked ? "ОТКРОЕТСЯ ПОСЛЕ АКТА I" : action.label)}</button>`;
    }).join("")}</div>`);
  }
  return parts.join("");
}

function openTutHubModule(id) {
  const mod = TUT_HUB_MODULES.find((item) => item.id === id);
  if (!mod) return;
  window.GameSFX.click();
  tutHubOpenId = id;
  const title = $("tut-hub-modal-title");
  if (title) title.textContent = mod.title;
  const body = $("tut-hub-modal-body");
  if (body) body.innerHTML = tutHubDetailHtml(mod);
  const modal = $("modal-tut-hub");
  if (modal) modal.classList.remove("hidden");
  renderTutorialHub();
  if (mod.custom === "synergies") renderTutHubSynergyList("");
}

function closeTutorialHubDetail() {
  if (tutHubOpenId) {
    markTutHubSeen(tutHubOpenId);
    tutHubOpenId = null;
  }
  const modal = $("modal-tut-hub");
  if (modal) modal.classList.add("hidden");
}

function openTutorialHub() {
  window.GameSFX.click();
  tutHubFilter = "all";
  renderTutorialHub();
  showScreen("tutorial");
}

window.openTutorialHub = openTutorialHub;

document.querySelectorAll("#tut-hub-tabs .tut-hub-tab").forEach((btn) => {
  btn.onclick = () => {
    window.GameSFX.click();
    tutHubFilter = btn.dataset.tutCat || "all";
    renderTutorialHub();
  };
});

const tutHubGrid = $("tut-hub-grid");
if (tutHubGrid) {
  tutHubGrid.addEventListener("click", (event) => {
    const card = event.target.closest("[data-tut-module]");
    if (!card) return;
    openTutHubModule(card.dataset.tutModule);
  });
}

const tutHubModal = $("modal-tut-hub");
if (tutHubModal) {
  tutHubModal.addEventListener("click", (event) => {
    if (event.target === tutHubModal) closeTutorialHubDetail();
  });
}

if ($("btn-close-tut-hub")) {
  $("btn-close-tut-hub").onclick = () => {
    window.GameSFX.click();
    closeTutorialHubDetail();
  };
}

const tutHubModalBody = $("tut-hub-modal-body");
if (tutHubModalBody) {
  tutHubModalBody.addEventListener("click", (event) => {
    const actionBtn = event.target.closest("[data-tut-action]");
    if (!actionBtn) return;
    const action = actionBtn.dataset.tutAction;
    closeTutorialHubDetail();
    const fn = TUT_HUB_ACTIONS[action];
    if (fn) fn();
  });
  tutHubModalBody.addEventListener("input", (event) => {
    if (event.target && event.target.id === "tut-hub-synergy-search") {
      renderTutHubSynergyList(event.target.value);
    }
  });
}

if ($("btn-tut-hub-reset")) {
  $("btn-tut-hub-reset").onclick = () => {
    window.GameSFX.click();
    if (!window.confirm("Сбросить прогресс обучения?")) return;
    try {
      localStorage.removeItem(tutHubKey());
      localStorage.removeItem("tanya_tut_seen_v2");
    } catch (_) {}
    renderTutorialHub();
  };
}
