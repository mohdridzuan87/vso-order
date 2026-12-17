/* Daily usage count with GoatCounter (free, no cookies). Off until config.js has a site code.
   Only the page address, title and screen size are sent: never orders or customer details.
   The app can stay open for days on a phone, so it is counted once more when it is opened on a new day. */
(function () {
  "use strict";
  var code = ((window.VSO_CONFIG || {}).goatcounter || "").trim();
  if (!/^[a-z0-9-]+$/i.test(code)) return;
  var day = new Date().toDateString();
  var s = document.createElement("script");
  s.async = true;
  s.src = "https://gc.zgo.at/count.js";
  s.setAttribute("data-goatcounter", "https://" + code + ".goatcounter.com/count");
  document.head.appendChild(s);
  document.addEventListener("visibilitychange", function () {
    var today = new Date().toDateString();
    if (document.hidden || today === day || !window.goatcounter || !window.goatcounter.count) return;
    day = today;
    window.goatcounter.count({ path: location.pathname });
  });
})();
