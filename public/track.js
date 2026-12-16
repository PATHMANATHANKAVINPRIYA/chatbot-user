(function () {
  try {
    var params = new URLSearchParams(window.location.search);
    var code = params.get("pv_code");
    var vid = params.get("pv_vid");
    var sid = params.get("pv_sid");
    if (!code) return;

    var script = document.currentScript;
    var origin = "";
    try {
      if (script && script.src) origin = new URL(script.src).origin;
      if (!origin) {
        var scripts = document.getElementsByTagName("script");
        for (var i = 0; i < scripts.length; i++) {
          var src = scripts[i].src || "";
          if (src.indexOf("/track.js") !== -1) { origin = new URL(src).origin; break; }
        }
      }
    } catch (e) {}
    if (!origin) return;

    var start = Date.now();
    var sent = false;

    function send() {
      if (sent) return;
      sent = true;
      var seconds = Math.max(0, Math.round((Date.now() - start) / 1000));
      var payload = JSON.stringify({
        code: code,
        visitorId: vid || "",
        sessionId: sid || "",
        timeOnPageSeconds: seconds
      });
      var url = origin + "/api/track";
      try {
        if (navigator.sendBeacon) {
          var blob = new Blob([payload], { type: "application/json" });
          navigator.sendBeacon(url, blob);
        } else {
          fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: payload,
            keepalive: true,
            credentials: "omit"
          }).catch(function () {});
        }
      } catch (e) {}
    }

    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "hidden") send();
    });
    window.addEventListener("pagehide", send);
    window.addEventListener("beforeunload", send);
  } catch (e) {}
})();
