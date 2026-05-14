// Admin panel logic
(async function () {
  const $ = (s) => document.querySelector(s);
  const escapeHtml = (s) => String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  async function whoami() {
    const r = await fetch("/api/admin/whoami");
    return (await r.json()).admin;
  }

  function showLogin() {
    $("#loginPanel").classList.add("active");
    $("#adminPanel").classList.remove("active");
    $("#sessState").textContent = "не вошёл";
    $("#btnLogout").style.display = "none";
  }
  async function showAdmin() {
    $("#loginPanel").classList.remove("active");
    $("#adminPanel").classList.add("active");
    $("#sessState").textContent = "вошёл";
    $("#btnLogout").style.display = "inline-block";
    await Promise.all([loadProducts(), loadUsers(), loadDeposits(), loadOrders()]);
  }

  $("#btnLogin").addEventListener("click", async () => {
    const username = $("#loginUser").value.trim();
    const password = $("#loginPass").value;
    const r = await fetch("/api/admin/login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const j = await r.json();
    if (j.ok) { window.haptic("medium"); showAdmin(); }
    else { $("#loginStatus").textContent = "Неверный логин/пароль"; window.haptic("heavy"); }
  });

  $("#btnLogout").addEventListener("click", async () => {
    await fetch("/api/admin/logout", { method: "POST" });
    showLogin();
  });

  // Top tabs (Products / Users / Deposits / Orders)
  document.querySelectorAll("#adminPanel > nav .tab").forEach((b) => {
    b.addEventListener("click", () => {
      document.querySelectorAll("#adminPanel > nav .tab").forEach((x) => x.classList.remove("active"));
      document.querySelectorAll("#adminPanel > section.panel").forEach((p) => p.classList.remove("active"));
      b.classList.add("active");
      document.getElementById(b.dataset.tab).classList.add("active");
    });
  });

  // ---- Products ----
  async function loadProducts() {
    const r = await fetch("/api/admin/products");
    const list = await r.json();
    const root = $("#prList");
    root.innerHTML = "";
    if (!list.length) { root.innerHTML = "<div class='muted'>Пусто.</div>"; return; }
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
            <button class="btn secondary haptic" data-del="${p.id}">Удалить</button>
          </div>
        </div>
      `;
      root.appendChild(card);
    }
    root.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
      if (!confirm("Удалить товар?")) return;
      await fetch("/api/admin/products/" + b.dataset.del, { method: "DELETE" });
      loadProducts();
    }));
  }

  $("#prAdd").addEventListener("click", async () => {
    const title = $("#prTitle").value.trim();
    const description = $("#prDesc").value.trim();
    const priceUsd = $("#prPrice").value;
    const file = $("#prImage").files[0];
    if (!title || !priceUsd) { $("#prStatus").textContent = "Нужно название и цена."; return; }
    const fd = new FormData();
    fd.append("title", title);
    fd.append("description", description);
    fd.append("priceUsd", priceUsd);
    if (file) fd.append("image", file);
    $("#prStatus").textContent = "Сохраняю…";
    const r = await fetch("/api/admin/products", { method: "POST", body: fd });
    const j = await r.json();
    if (j.ok) {
      $("#prStatus").textContent = "✓ Добавлено";
      $("#prTitle").value = ""; $("#prDesc").value = ""; $("#prPrice").value = ""; $("#prImage").value = "";
      window.haptic("medium");
      loadProducts();
    } else {
      $("#prStatus").textContent = "Ошибка: " + (j.error || "");
    }
  });

  // ---- Users ----
  async function loadUsers() {
    const r = await fetch("/api/admin/users");
    const obj = await r.json();
    const tb = $("#usersTbody"); tb.innerHTML = "";
    for (const [uid, u] of Object.entries(obj)) {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><span class="mono">${escapeHtml(uid)}</span></td>
        <td><b>$${Number(u.balanceUsd || 0).toFixed(2)}</b></td>
        <td>
          <div class="stack-h">
            <input class="input" data-d="${uid}" placeholder="±USD" style="width:90px" />
            <button class="btn haptic" data-apply="${uid}">Применить</button>
          </div>
        </td>
        <td><span class="muted small">${(u.history||[]).length} зап.</span></td>
      `;
      tb.appendChild(tr);
    }
    tb.querySelectorAll("[data-apply]").forEach((b) => b.addEventListener("click", async () => {
      const uid = b.dataset.apply;
      const inp = tb.querySelector(`input[data-d="${uid}"]`);
      const delta = Number(inp.value);
      if (!Number.isFinite(delta)) return;
      const reason = prompt("Причина (для истории):", "manual") || "manual";
      await fetch("/api/admin/users/" + encodeURIComponent(uid) + "/balance", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ delta, reason }),
      });
      window.haptic("medium");
      loadUsers();
    }));
  }

  // ---- Deposits ----
  async function loadDeposits() {
    const r = await fetch("/api/admin/deposits");
    const list = await r.json();
    const tb = $("#depTbody"); tb.innerHTML = "";
    for (const d of list.slice().reverse()) {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><span class="mono">${escapeHtml(d.id)}</span></td>
        <td><span class="mono">${escapeHtml(d.uid)}</span></td>
        <td>${escapeHtml(d.methodLabel)}<br><span class="muted small">${escapeHtml(d.currency)}</span></td>
        <td><b>$${Number(d.amountUsd).toFixed(2)}</b></td>
        <td>${escapeHtml(d.contact || "")}</td>
        <td><span class="muted small">${escapeHtml(d.note || "")}</span></td>
        <td><span class="badge ${escapeHtml(d.status)}">${escapeHtml(d.status)}</span></td>
        <td>
          ${d.status === "pending" ? `
            <div class="stack-h">
              <button class="btn haptic" data-apv="${d.id}">Зачислить</button>
              <button class="btn secondary haptic" data-rej="${d.id}">Отклонить</button>
            </div>` : ""}
        </td>
      `;
      tb.appendChild(tr);
    }
    tb.querySelectorAll("[data-apv]").forEach((b) => b.addEventListener("click", async () => {
      await fetch("/api/admin/deposits/" + b.dataset.apv + "/approve", { method: "POST" });
      window.haptic("medium");
      loadDeposits(); loadUsers();
    }));
    tb.querySelectorAll("[data-rej]").forEach((b) => b.addEventListener("click", async () => {
      await fetch("/api/admin/deposits/" + b.dataset.rej + "/reject", { method: "POST" });
      loadDeposits();
    }));
  }

  // ---- Orders ----
  async function loadOrders() {
    const [rOrders, rProducts] = await Promise.all([
      fetch("/api/admin/orders"), fetch("/api/admin/products"),
    ]);
    const list = await rOrders.json();
    const products = await rProducts.json();
    const pById = Object.fromEntries(products.map((p) => [p.id, p]));
    const tb = $("#ordTbody"); tb.innerHTML = "";
    for (const o of list.slice().reverse()) {
      const product = o.productId ? pById[o.productId] : null;
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><span class="mono">${escapeHtml(o.id)}</span></td>
        <td><span class="mono">${escapeHtml(o.uid)}</span></td>
        <td>${escapeHtml(o.type)}</td>
        <td>${escapeHtml(product?.title || "—")}</td>
        <td><b>$${Number(o.amountUsd).toFixed(2)}</b></td>
        <td><span class="mono small">${escapeHtml((o.txHash||"").slice(0,24))}</span></td>
        <td>${escapeHtml(o.city)}</td>
        <td>${escapeHtml(o.zip)}</td>
        <td><span class="badge ${escapeHtml(o.status)}">${escapeHtml(o.status)}</span></td>
        <td>
          <div class="stack-h">
            <button class="btn haptic" data-done="${o.id}">Готово</button>
            <button class="btn secondary haptic" data-cancel="${o.id}">Отмена</button>
          </div>
        </td>
      `;
      tb.appendChild(tr);
    }
    tb.querySelectorAll("[data-done]").forEach((b) => b.addEventListener("click", async () => {
      await fetch("/api/admin/orders/" + b.dataset.done + "/status", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "done" }),
      });
      loadOrders();
    }));
    tb.querySelectorAll("[data-cancel]").forEach((b) => b.addEventListener("click", async () => {
      await fetch("/api/admin/orders/" + b.dataset.cancel + "/status", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "rejected" }),
      });
      loadOrders();
    }));
  }

  if (await whoami()) showAdmin(); else showLogin();
})();
