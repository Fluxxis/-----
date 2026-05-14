// Marketplace storefront logic
// - List products
// - Buy: shows warning about city/zip, requires them, then pays from balance OR via TON Connect
// - Deposit: TON (>=$15) or manual methods (RUB/UAH) routed via admin

(async function () {
  const $ = (s) => document.querySelector(s);
  const productsGrid = $("#productsGrid");
  const emptyHint = $("#emptyHint");
  const cfg = await window.getPublicConfig();
  const minUsd = Number(cfg.payments?.minUsd || 15);

  $("#minUsdLabel").textContent = `$${minUsd}`;
  $("#minUsdFooter").textContent = `$${minUsd}`;
  $("#depMinUsd").textContent = `$${minUsd}`;

  const wallet = cfg.payments?.tonWallet || "";
  $("#tonWalletShort").textContent = wallet
    ? wallet.slice(0, 6) + "…" + wallet.slice(-6)
    : "—";

  if (cfg.payments?.rateInfoUrl) {
    $("#rateInfo").href = cfg.payments.rateInfoUrl;
  }

  // Tabs
  document.querySelectorAll(".tab[data-tab]").forEach((b) => {
    b.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((x) => x.classList.remove("active"));
      document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
      b.classList.add("active");
      document.getElementById(b.dataset.tab).classList.add("active");
      if (b.dataset.tab === "orders") loadOrders();
    });
  });

  // ---- TON Connect (lazy) ----
  let tonUI = null;
  function getTonUI() {
    if (tonUI) return tonUI;
    const manifestUrl = new URL("./tonconnect-manifest.json", location.href).toString();
    tonUI = new TON_CONNECT_UI.TonConnectUI({ manifestUrl });
    return tonUI;
  }

  // ---- TON rate ----
  async function loadTonRate() {
    try {
      const r = await fetch(cfg.payments.tonRateApi);
      const j = await r.json();
      // tonapi.io returns { rates: { TON: { prices: { USD: 5.12 } } } }
      const usd = j?.rates?.TON?.prices?.USD;
      if (usd) {
        $("#tonRate").textContent = Number(usd).toFixed(3);
        window.__tonUsd = Number(usd);
      } else {
        $("#tonRate").textContent = "—";
      }
    } catch {
      $("#tonRate").textContent = "—";
    }
  }
  loadTonRate();

  // ---- Products ----
  async function loadProducts() {
    const r = await fetch("/api/products");
    const list = await r.json();
    productsGrid.innerHTML = "";
    if (!list.length) { emptyHint.style.display = "block"; return; }
    emptyHint.style.display = "none";
    for (const p of list) {
      const card = document.createElement("div");
      card.className = "product-card";
      card.innerHTML = `
        <div class="product-img" style="${p.image ? `background-image:url('${p.image}')` : ""}"></div>
        <div class="product-body">
          <div class="product-title">${escapeHtml(p.title)}</div>
          <div class="product-desc">${escapeHtml(p.description || "")}</div>
          <div class="product-price">$${Number(p.priceUsd).toFixed(2)}</div>
          <div class="product-actions">
            <button class="btn haptic" data-buy="${p.id}">Купить</button>
          </div>
        </div>
      `;
      productsGrid.appendChild(card);
    }
    productsGrid.querySelectorAll("[data-buy]").forEach((b) =>
      b.addEventListener("click", () => openBuy(b.dataset.buy)));
  }

  function escapeHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  // ---- Buy flow ----
  let currentBuy = null;
  async function openBuy(id) {
    const r = await fetch("/api/products");
    const list = await r.json();
    const p = list.find((x) => x.id === id);
    if (!p) return;
    currentBuy = p;
    $("#buyTitle").textContent = `Покупка: ${p.title}`;
    $("#buySummary").textContent = `Сумма: $${Number(p.priceUsd).toFixed(2)}`;
    $("#buyCity").value = "";
    $("#buyZip").value = "";
    $("#buyStatus").textContent = "";
    $("#buyModal").classList.add("show");
    window.haptic("light");
  }

  $("#buyCancel").addEventListener("click", () => $("#buyModal").classList.remove("show"));

  $("#payBalance").addEventListener("click", async () => {
    if (!currentBuy) return;
    const city = $("#buyCity").value.trim();
    const zip  = $("#buyZip").value.trim();
    if (!city || !zip) { $("#buyStatus").textContent = "Укажите город и индекс."; window.haptic("heavy"); return; }
    $("#buyStatus").textContent = "Отправка заявки…";
    const me = await window.fetchMe();
    if ((me.balanceUsd || 0) < currentBuy.priceUsd) {
      $("#buyStatus").textContent = "Недостаточно средств. Пополните баланс.";
      window.haptic("heavy");
      return;
    }
    // Заявка на админа: списания производит админ вручную (безопаснее)
    const r = await fetch("/api/ton-paid", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        amountUsd: currentBuy.priceUsd, txHash: "BALANCE",
        city, zip, productId: currentBuy.id,
      }),
    });
    const j = await r.json();
    if (j.ok) {
      $("#buyStatus").textContent = "Заявка отправлена админу. Ожидайте подтверждение.";
      window.haptic("medium");
    } else {
      $("#buyStatus").textContent = "Ошибка: " + (j.error || "unknown");
    }
  });

  $("#payTon").addEventListener("click", async () => {
    if (!currentBuy) return;
    const city = $("#buyCity").value.trim();
    const zip  = $("#buyZip").value.trim();
    if (!city || !zip) { $("#buyStatus").textContent = "Укажите город и индекс."; window.haptic("heavy"); return; }

    if (currentBuy.priceUsd < minUsd) {
      $("#buyStatus").textContent = `Минимальная TON-оплата: $${minUsd}. Пополните баланс другим способом.`;
      window.haptic("heavy");
      return;
    }
    if (!window.__tonUsd) await loadTonRate();
    const tonAmount = currentBuy.priceUsd / (window.__tonUsd || 5);
    const nano = Math.ceil(tonAmount * 1e9);
    const ui = getTonUI();
    try {
      $("#buyStatus").textContent = "Открываю кошелёк…";
      await ui.connectWallet().catch(() => {});
      const tx = await ui.sendTransaction({
        validUntil: Math.floor(Date.now() / 1000) + 600,
        messages: [{ address: cfg.payments.tonWallet, amount: String(nano) }],
      });
      $("#buyStatus").textContent = "Платёж отправлен. Регистрируем заказ…";
      const r = await fetch("/api/ton-paid", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amountUsd: currentBuy.priceUsd,
          txHash: tx?.boc?.slice(0, 80) || "TON_TX",
          city, zip, productId: currentBuy.id,
        }),
      });
      const j = await r.json();
      if (j.ok) { $("#buyStatus").textContent = "✓ Заказ принят. Админ проверит транзакцию."; window.haptic("medium"); }
      else { $("#buyStatus").textContent = "Ошибка: " + (j.error || "unknown"); }
    } catch (e) {
      $("#buyStatus").textContent = "Платёж не выполнен: " + (e?.message || e);
      window.haptic("heavy");
    }
  });

  // ---- Deposit ----
  const depMethod = $("#depMethod");
  const manualMethods = cfg.payments?.manualMethods || [];
  for (const m of manualMethods) {
    const opt = document.createElement("option");
    opt.value = m.id; opt.textContent = m.label + " (через админа)";
    depMethod.appendChild(opt);
  }
  depMethod.addEventListener("change", () => {
    const v = depMethod.value;
    if (v === "ton") {
      $("#manualBox").style.display = "none";
      $("#manualInstructions").style.display = "none";
    } else {
      $("#manualBox").style.display = "block";
      const m = manualMethods.find((x) => x.id === v);
      if (m) {
        const box = $("#manualInstructions");
        box.style.display = "block";
        box.textContent = m.instructions;
      }
    }
  });

  $("#btnDeposit").addEventListener("click", () => {
    $("#depAmount").value = "";
    $("#depStatus").textContent = "";
    $("#depModal").classList.add("show");
  });
  $("#depCancel").addEventListener("click", () => $("#depModal").classList.remove("show"));

  $("#depSubmit").addEventListener("click", async () => {
    const amt = Number($("#depAmount").value);
    const method = depMethod.value;
    if (!Number.isFinite(amt) || amt <= 0) { $("#depStatus").textContent = "Введите сумму."; return; }

    if (method === "ton") {
      if (amt < minUsd) { $("#depStatus").textContent = `Минимум для TON: $${minUsd}.`; window.haptic("heavy"); return; }
      if (!window.__tonUsd) await loadTonRate();
      const tonAmount = amt / (window.__tonUsd || 5);
      const nano = Math.ceil(tonAmount * 1e9);
      const ui = getTonUI();
      try {
        $("#depStatus").textContent = "Открываю кошелёк…";
        await ui.connectWallet().catch(() => {});
        const tx = await ui.sendTransaction({
          validUntil: Math.floor(Date.now() / 1000) + 600,
          messages: [{ address: cfg.payments.tonWallet, amount: String(nano) }],
        });
        // По задаче: даже на пополнение нужен город/индекс — спросим
        const city = prompt("Город / посёлок (требуется для последующих покупок):") || "";
        const zip  = prompt("Почтовый индекс:") || "";
        if (!city || !zip) { $("#depStatus").textContent = "Без города/индекса заявка не отправлена."; return; }
        const r = await fetch("/api/ton-paid", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ amountUsd: amt, txHash: tx?.boc?.slice(0,80) || "TON_TX", city, zip }),
        });
        const j = await r.json();
        $("#depStatus").textContent = j.ok ? "✓ Заявка зарегистрирована, ждите админа." : ("Ошибка: " + (j.error || ""));
        window.haptic("medium");
      } catch (e) {
        $("#depStatus").textContent = "Ошибка: " + (e?.message || e);
        window.haptic("heavy");
      }
      return;
    }

    // Manual method (RUB/UAH)
    const contact = $("#depContact").value.trim();
    if (!contact) { $("#depStatus").textContent = "Укажите контакт."; return; }
    const note = $("#depNote").value.trim();
    const r = await fetch("/api/deposit-request", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ methodId: method, amountUsd: amt, contact, note }),
    });
    const j = await r.json();
    if (j.ok) {
      $("#depStatus").textContent = "✓ Заявка отправлена. Инструкции: " + (j.instructions || "—");
      window.haptic("medium");
    } else {
      $("#depStatus").textContent = "Ошибка: " + (j.error || "unknown");
    }
  });

  // ---- Orders panel ----
  async function loadOrders() {
    const list = $("#ordersList");
    list.innerHTML = "<div class='muted'>Загрузка…</div>";
    const me = await window.fetchMe();
    list.innerHTML = "";
    if (!me.history || !me.history.length) {
      list.innerHTML = "<div class='card muted'>Пока пусто.</div>";
      return;
    }
    for (const h of me.history.slice().reverse()) {
      const div = document.createElement("div");
      div.className = "card";
      const sign = (h.delta || 0) >= 0 ? "+" : "";
      div.innerHTML = `<div><b>${sign}${(h.delta||0).toFixed(2)} USD</b> · <span class="muted">${escapeHtml(h.reason||"")}</span></div>
        <div class="muted small">${new Date(h.ts).toLocaleString()}</div>`;
      list.appendChild(div);
    }
  }

  loadProducts();
})();
