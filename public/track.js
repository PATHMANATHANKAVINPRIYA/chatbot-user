(function () {
  try {
    var params = new URLSearchParams(window.location.search);
    var code = params.get("pv_code");
    var vid = params.get("pv_vid");
    var sid = params.get("pv_sid");
    if (!code) return;

    var script = document.currentScript;
    var origin = "";
    try { origin = new URL(script.src).origin; } catch (e) { return; }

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
            keepalive: true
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
