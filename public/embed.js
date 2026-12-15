(function () {
  try {
    var params = new URLSearchParams(window.location.search);
    var code = params.get("pv_code");
    var vid = params.get("pv_vid");
    var sid = params.get("pv_sid");
    if (code) {
      var script = document.currentScript;
      var origin = "";
      try { origin = new URL(script.src).origin; } catch (e) { origin = ""; }
      var start = Date.now();
      var sent = false;
      function send() {
        if (sent || !origin || window.__pvTracked) return;
        window.__pvTracked = true;
        sent = true;
        var seconds = Math.max(0, Math.round((Date.now() - start) / 1000));
        var payload = JSON.stringify({ code: code, visitorId: vid || "", sessionId: sid || "", timeOnPageSeconds: seconds });
        var url = origin + "/api/track";
        try {
          if (navigator.sendBeacon) {
            navigator.sendBeacon(url, new Blob([payload], { type: "application/json" }));
          } else {
            fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: payload, keepalive: true }).catch(function () {});
          }
        } catch (e) {}
      }
      document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") send(); });
      window.addEventListener("pagehide", send);
      window.addEventListener("beforeunload", send);
    }
  } catch (e) {}
})();

﻿(function () {
  if (window.__chatbotLoaded) return;
  window.__chatbotLoaded = true;

  var script = document.currentScript;
  var vendorId = (script && script.getAttribute("data-vendor-id")) || "default";
  var botId = (script && script.getAttribute("data-bot-id")) || "";
  var baseUrl = new URL(script.src).origin;
  var iframe = null, open = false;
  var accent = "#00ac54";
  var primary = "#045da2";
  var gradient = "linear-gradient(135deg, " + primary + ", " + accent + ")";
  var side = "right";

  function applySide() {
    var isLeft = side === "left";
    btn.style.right = isLeft ? "auto" : "20px";
    btn.style.left = isLeft ? "20px" : "auto";
    teaser.style.right = isLeft ? "auto" : "20px";
    teaser.style.left = isLeft ? "20px" : "auto";
    if (iframe) {
      var mobile = window.matchMedia("(max-width: 480px)").matches;
      if (!mobile) {
        iframe.style.right = isLeft ? "auto" : "20px";
        iframe.style.left = isLeft ? "20px" : "auto";
      }
    }
  }

  var btn = document.createElement("button");
  btn.setAttribute("aria-label", "Open chat");
  btn.setAttribute("type", "button");
  btn.innerHTML =
    '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
    '<path d="M21 12c0 4.418-4.03 8-9 8-1.06 0-2.07-.16-3-.46L4 21l1.2-3.6C4.45 16.12 4 14.61 4 13c0-4.418 4.03-8 9-8s8 3.582 8 7z" fill="white" fill-opacity="0.95"/>' +
    '<circle cx="9" cy="12" r="1.2" fill="' + primary + '"/><circle cx="12" cy="12" r="1.2" fill="' + primary + '"/><circle cx="15" cy="12" r="1.2" fill="' + primary + '"/>' +
    "</svg>";
  btn.style.cssText =
    "position:fixed;bottom:20px;right:20px;width:60px;height:60px;border-radius:50%;border:none;" +
    "background:" + gradient + ";color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer;z-index:2147483000;" +
    "box-shadow:0 10px 28px rgba(4,93,162,.38),0 4px 10px rgba(0,172,84,.22);transition:transform .2s ease,box-shadow .2s ease;";

  btn.onmouseenter = function () { btn.style.transform = "scale(1.06)"; };
  btn.onmouseleave = function () { btn.style.transform = "scale(1)"; };

  // Automated teaser bubble
  var teaser = document.createElement("div");
  teaser.style.cssText =
    "position:fixed;bottom:92px;right:20px;max-width:240px;background:#fff;color:#111;padding:10px 14px;" +
    "border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.16);font:14px sans-serif;cursor:pointer;z-index:2147483000;display:none;" +
    "border:1px solid rgba(4,93,162,.12)";

  function setButtonOpen(isOpen) {
    open = isOpen;
    if (iframe) iframe.style.display = open ? "block" : "none";
    teaser.style.display = "none";
    btn.setAttribute("aria-label", open ? "Close chat" : "Open chat");
    btn.innerHTML = open
      ? '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" stroke="white" stroke-width="2.2" stroke-linecap="round"/></svg>'
      : '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
        '<path d="M21 12c0 4.418-4.03 8-9 8-1.06 0-2.07-.16-3-.46L4 21l1.2-3.6C4.45 16.12 4 14.61 4 13c0-4.418 4.03-8 9-8s8 3.582 8 7z" fill="white" fill-opacity="0.95"/>' +
        '<circle cx="9" cy="12" r="1.2" fill="' + primary + '"/><circle cx="12" cy="12" r="1.2" fill="' + primary + '"/><circle cx="15" cy="12" r="1.2" fill="' + primary + '"/>' +
        "</svg>";
  }

  function parentDomain() {
    try { return window.location.origin; } catch (e) { return ""; }
  }

  function createIframe() {
    iframe = document.createElement("iframe");
    var params = "vendorId=" + encodeURIComponent(vendorId) + "&domain=" + encodeURIComponent(parentDomain());
    if (botId) params += "&botId=" + encodeURIComponent(botId);
    iframe.src = baseUrl + "/widget?" + params;
    iframe.title = "Chat";
    var mobile = window.matchMedia("(max-width: 480px)").matches;
    iframe.style.cssText = mobile
      ? "position:fixed;inset:0;width:100%;height:100%;border:none;z-index:2147483001;display:none"
      : "position:fixed;bottom:90px;right:20px;width:380px;height:560px;max-height:calc(100vh - 110px);border:none;" +
        "border-radius:16px;box-shadow:0 16px 40px rgba(0,0,0,.22);z-index:2147483001;display:none;background:#fff";
    document.body.appendChild(iframe);
    applySide();
  }

  function toggle(state) {
    var next = typeof state === "boolean" ? state : !open;
    if (next && !iframe) createIframe(); // load the iframe only on first open
    setButtonOpen(next);
  }

  btn.onclick = function () { toggle(); };
  teaser.onclick = function () { toggle(true); };
  window.addEventListener("message", function (e) {
    if (e.origin === baseUrl && e.data === "chatbot:close") toggle(false);
  });

  // Load the vendor's appearance and teaser message
  var configUrl = baseUrl + "/api/config?vendorId=" + encodeURIComponent(vendorId) + "&origin=" + encodeURIComponent((function(){ try { return window.location.origin; } catch(e){ return ""; } })());
  if (botId) configUrl += "&botId=" + encodeURIComponent(botId);
  fetch(configUrl)
    .then(function (r) { return r.json(); })
    .then(function (cfg) {
      if (cfg && cfg.domainAllowed === false) {
        // Domain is not allowed; do not show chatbot.
        if (btn && btn.parentNode) btn.parentNode.removeChild(btn);
        if (teaser && teaser.parentNode) teaser.parentNode.removeChild(teaser);
        return;
      }
      if (cfg.position === "left" || cfg.position === "right") {
        side = cfg.position;
        applySide();
      }
      if (cfg.primaryColor) {
        primary = cfg.primaryColor;
        gradient = "linear-gradient(135deg, " + primary + ", " + accent + ")";
        btn.style.background = gradient;
        btn.style.boxShadow = "0 10px 28px rgba(4,93,162,.38),0 4px 10px rgba(0,172,84,.22)";
        if (!open) setButtonOpen(false); // refresh icon colors
      }
      if (cfg.teaserMessage) {
        teaser.textContent = cfg.teaserMessage;
        setTimeout(function () { if (!open) teaser.style.display = "block"; }, (cfg.teaserDelaySeconds || 5) * 1000);
      }
    })
    .catch(function () {});

  document.body.appendChild(teaser);
  document.body.appendChild(btn);
})();

