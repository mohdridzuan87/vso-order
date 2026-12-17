/* VSO Order settings for Google Drive sync (optional).
   googleClientId: the same OAuth Web client as the Follow Up Cust app ("Follow Up Cust Web", Google Cloud project
   follow-up-cust). Both apps live on https://mohdridzuan87.github.io, which is the allowed origin. Not a secret.
   tokenServer: the same Cloudflare Worker as Follow Up Cust (permanent key / refresh token). Empty = reconnect every hour. */
window.VSO_CONFIG = {
  googleClientId: "257910466877-hrdm7uu70uskqnamkk3232gbefpvi92m.apps.googleusercontent.com",
  driveFileName: "Data VSO Order",
  driveFolderName: "SA Hub Data",
  tokenServer: "https://fuc-token.mohdridzuanjasni.workers.dev",
  /* GoatCounter site code for the daily usage count (stats.js). Empty = nothing is counted. */
  goatcounter: "wanjasni"
};
