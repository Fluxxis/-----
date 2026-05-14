// Общие клиентские утилиты: виброотклик (iOS+Android), пинг визита, баланс $.
// Подключается на всех страницах перед страничным скриптом.

(function () {
  // ---------- Haptics ----------
  // Android + большинство браузеров: navigator.vibrate
  // iOS Safari: vibrate API не поддерживается, поэтому используем легчайший
  // workaround через AudioContext "tick" (короткий импульс), который ощущается
  // на устройствах с Taptic Engine при включённой системной обратной связи.
  // Также если страница открыта внутри Telegram WebApp — используем нативный haptic.
  let audioCtx = null;
  function iosTick() {
    try {
      if (!audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        audioCtx = new Ctx();
      }
      if (audioCtx.state === "suspended") audioCtx.resume();
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.frequency.value = 220;
      g.gain.value = 0.0001; // практически беззвучно
      o.connect(g).connect(audioCtx.destination);
      o.start();
      o.stop(audioCtx.currentTime + 0.01);
    } catch (e) { /* noop */ }
  }
  function isIOS() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  }
  window.haptic = function (style) {
    // style: "light" | "medium" | "heavy" | "selection"
    try {
      // Telegram WebApp
      if (window.Telegram?.WebApp?.HapticFeedback) {
        const hf = window.Telegram.WebApp.HapticFeedback;
        if (style === "selection") return hf.selectionChanged();
        return hf.impactOccurred(style === "heavy" ? "heavy" : style === "medium" ? "medium" : "light");
      }
      if (navigator.vibrate) {
        const ms = style === "heavy" ? 30 : style === "medium" ? 18 : 10;
        navigator.vibrate(ms);
        return;
      }
      if (isIOS()) iosTick();
    } catch (e) { /* noop */ }
  };
  // Auto-bind: любая кнопка/ссылка с классом .haptic
  document.addEventListener("click", (ev) => {
    const t = ev.target.closest(".haptic");
    if (t) window.haptic(t.dataset.haptic || "light");
  }, { passive: true });

  // ---------- Visit ping ----------
  async function pingVisit() {
    try {
      await fetch("/api/visit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          page: location.pathname,
          url: location.href,
          referrer: document.referrer || "",
          lang: navigator.language || "",
          screen: `${screen.width}x${screen.height}@${devicePixelRatio || 1}`,
          tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "",
          platform: navigator.userAgentData?.platform || navigator.platform || "",
        }),
      });
    } catch (e) { /* noop */ }
  }
  // запускаем после полной загрузки, чтобы не мешать первому экрану
  if (document.readyState === "complete") pingVisit();
  else window.addEventListener("load", pingVisit, { once: true });

  // ---------- Balance ----------
  window.fetchMe = async function () {
    const r = await fetch("/api/me", { credentials: "same-origin" });
    return r.json();
  };
  window.renderBalance = async function () {
    const el = document.getElementById("usdBalance");
    if (!el) return;
    try {
      const me = await window.fetchMe();
      el.textContent = (Number(me.balanceUsd) || 0).toFixed(2);
    } catch (e) { /* noop */ }
  };
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", () => window.renderBalance());
  else window.renderBalance();

  // ---------- Public config ----------
  let _cfg = null;
  window.getPublicConfig = async function () {
    if (_cfg) return _cfg;
    const r = await fetch("/api/config-public");
    _cfg = await r.json();
    return _cfg;
  };
})();
