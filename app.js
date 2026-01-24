// =============================
// 1) Firebase config (REQUIRED)
// =============================
// Это НЕ секрет. Но без него Google вход не заработает.
//
// ШАГИ:
// - Создай проект Firebase
// - Включи Authentication -> Sign-in method -> Google
// - Добавь домен (например: your-site.vercel.app) в Authorized domains
// - Скопируй web app config сюда
const FIREBASE_CONFIG = {
  apiKey: "PASTE",
  authDomain: "PASTE",
  projectId: "PASTE",
  appId: "PASTE",
};

// =============================
// 2) TON API config (optional)
// =============================
// Пробуем tonapi.io публично. Если будет 401/429/CORS — ставь свой прокси или API key.
// Можно заменить на свой endpoint-прокси: /api/ton?address=...
const TON_ACCOUNT_ENDPOINT = (address) => `https://tonapi.io/v2/blockchain/accounts/${encodeURIComponent(address)}`;

// =============================
// 3) TON Connect UI setup
// =============================
const manifestUrl = new URL("./tonconnect-manifest.json", window.location.href).toString();

const tonConnectUI = new TON_CONNECT_UI.TonConnectUI({
  manifestUrl,
});

const elBalance = document.getElementById("tonBalance");
const elAddress = document.getElementById("tonAddress");
const elStatus = document.getElementById("statusLine");
const elApiInfo = document.getElementById("apiInfo");

const btnConnect = document.getElementById("btnConnectWallet");
const btnDisconnect = document.getElementById("btnDisconnectWallet");

function shortAddr(addr) {
  if (!addr) return "—";
  return addr.length > 12 ? `${addr.slice(0, 6)}…${addr.slice(-6)}` : addr;
}

function setWalletUI(connected, addrText) {
  btnConnect.disabled = connected;
  btnDisconnect.disabled = !connected;
  elAddress.textContent = connected ? addrText : "не подключен";
}

async function fetchTonBalance(address) {
  elApiInfo.textContent = TON_ACCOUNT_ENDPOINT(address);
  const res = await fetch(TON_ACCOUNT_ENDPOINT(address), {
    method: "GET",
    headers: {
      "Accept": "application/json",
    }
  });

  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`TON API error: ${res.status} ${res.statusText}${t ? " | " + t.slice(0, 120) : ""}`);
  }

  const data = await res.json();
  // tonapi возвращает balance в nanotons (строка или число)
  const nano = typeof data.balance === "string" ? Number(data.balance) : data.balance;
  if (!Number.isFinite(nano)) throw new Error("Unexpected balance format");
  return nano / 1e9;
}

async function updateBalanceForWallet(wallet) {
  try {
    elBalance.textContent = "…";
    if (!wallet?.account?.address) {
      elBalance.textContent = "—";
      return;
    }

    // В TON Connect адрес может быть в user-friendly или raw. Для tonapi подходит user-friendly тоже.
    const addr = wallet.account.address;
    const bal = await fetchTonBalance(addr);
    elBalance.textContent = bal.toFixed(4);
    elStatus.textContent = `Кошелёк подключен: ${shortAddr(addr)}. Баланс обновлён.`;
  } catch (e) {
    elBalance.textContent = "—";
    elStatus.textContent = `Баланс не удалось получить: ${e.message}`;
  }
}

// Initial state
(async () => {
  // restore session if exists
  const wallet = tonConnectUI.wallet;
  if (wallet?.account?.address) {
    setWalletUI(true, shortAddr(wallet.account.address));
    await updateBalanceForWallet(wallet);
  } else {
    setWalletUI(false);
    elBalance.textContent = "—";
  }
})();

tonConnectUI.onStatusChange(async (wallet) => {
  if (wallet?.account?.address) {
    setWalletUI(true, shortAddr(wallet.account.address));
    await updateBalanceForWallet(wallet);
  } else {
    setWalletUI(false);
    elBalance.textContent = "—";
    elStatus.textContent = "Кошелёк отключён.";
  }
});

btnConnect.addEventListener("click", async () => {
  try {
    elStatus.textContent = "Открываю выбор кошелька…";
    await tonConnectUI.connectWallet();
  } catch (e) {
    elStatus.textContent = `Не получилось подключить: ${e?.message || e}`;
  }
});

btnDisconnect.addEventListener("click", async () => {
  try {
    await tonConnectUI.disconnect();
  } catch (e) {
    // ignore
  }
});

// =============================
// 4) Tabs
// =============================
const tabs = document.querySelectorAll(".tab");
const panels = document.querySelectorAll(".panel");
tabs.forEach(btn => {
  btn.addEventListener("click", () => {
    tabs.forEach(b => b.classList.remove("active"));
    panels.forEach(p => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(btn.dataset.tab).classList.add("active");
  });
});

// =============================
// 5) Google Auth (Firebase)
// =============================
const btnGoogleSignIn = document.getElementById("btnGoogleSignIn");
const btnGoogleSignOut = document.getElementById("btnGoogleSignOut");
const elUserName = document.getElementById("userName");
const elUserEmail = document.getElementById("userEmail");
const elAvatar = document.getElementById("avatar");

function looksConfiguredFirebase(cfg) {
  const bad = Object.values(cfg).some(v => !v || v === "PASTE");
  return !bad;
}

async function initGoogleAuth() {
  // firebase modules exposed from module script
  const fb = window.__firebase;
  if (!fb) {
    elStatus.textContent = "Firebase не загрузился (проверь интернет или блокировщики).";
    return;
  }
  if (!looksConfiguredFirebase(FIREBASE_CONFIG)) {
    elStatus.textContent = "Вставь Firebase config в app.js — иначе Google вход не заработает.";
    return;
  }

  const app = fb.initializeApp(FIREBASE_CONFIG);
  const auth = fb.getAuth(app);
  const provider = new fb.GoogleAuthProvider();

  fb.onAuthStateChanged(auth, (user) => {
    if (user) {
      elUserName.textContent = user.displayName || "Пользователь";
      elUserEmail.textContent = user.email || "—";
      if (user.photoURL) {
        elAvatar.style.backgroundImage = `url("${user.photoURL}")`;
      } else {
        elAvatar.style.backgroundImage = "";
      }
      btnGoogleSignIn.disabled = true;
      btnGoogleSignOut.disabled = false;
      elStatus.textContent = "Вход через Google выполнен.";
    } else {
      elUserName.textContent = "Не вошёл";
      elUserEmail.textContent = "—";
      elAvatar.style.backgroundImage = "";
      btnGoogleSignIn.disabled = false;
      btnGoogleSignOut.disabled = true;
    }
  });

  btnGoogleSignIn.addEventListener("click", async () => {
    try {
      await fb.signInWithPopup(auth, provider);
    } catch (e) {
      elStatus.textContent = `Google вход не удался: ${e?.message || e}`;
    }
  });

  btnGoogleSignOut.addEventListener("click", async () => {
    try {
      await fb.signOut(auth);
    } catch (e) {
      elStatus.textContent = `Выход не удался: ${e?.message || e}`;
    }
  });
}

initGoogleAuth();
