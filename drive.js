/* Google Drive sync for VSO Order (same approach as the Follow Up Cust app).
   Scope drive.file: the app only sees files it created itself. Data file "Data VSO Order" (JSON) in the folder
   "App VSO Order - Wan Jasni". The 1-hour access token is kept on this device; with config.tokenServer the app also
   keeps a permanent key (refresh token) and gets new access tokens silently, without a Google window.
   Disconnect only forgets the keys on this device. It does NOT revoke the Google grant, because Follow Up Cust uses
   the same Google client and revoking would also disconnect that app. */
(function () {
  "use strict";
  var SCOPE = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email";
  var API = "https://www.googleapis.com/drive/v3/files";
  var UP = "https://www.googleapis.com/upload/drive/v3/files";
  var TK = "vso.drive.tok", RT = "vso.drive.rt";
  var cfg = function () { return window.VSO_CONFIG || {}; };
  var token = null, expiry = 0, client = null, pending = null, folderId = "";
  try { var s = JSON.parse(localStorage.getItem(TK) || "null"); if (s && s.token && Date.now() < s.expiry - 60000) { token = s.token; expiry = s.expiry; } } catch (e) { /* none */ }
  function keep() { try { token ? localStorage.setItem(TK, JSON.stringify({ token: token, expiry: expiry })) : localStorage.removeItem(TK); } catch (e) { /* full */ } }

  var clientId = function () { return (cfg().googleClientId || "").trim(); };
  var fileName = function () { return cfg().driveFileName || "Data VSO Order"; };
  var folderName = function () { return cfg().driveFolderName || "App VSO Order - Wan Jasni"; };
  var q = function (s) { return String(s).replace(/\\/g, "\\\\").replace(/'/g, "\\'"); };

  function gisReady() {
    return new Promise(function (res, rej) {
      var n = 0;
      (function wait() {
        if (window.google && google.accounts && google.accounts.oauth2) return res();
        if (++n > 100) return rej(new Error("Google sign-in could not load"));
        setTimeout(wait, 100);
      })();
    });
  }

  /* ---- permanent key through the token Worker (client secret stays in the Worker) ---- */
  var rt = "", refreshing = null, badUntil = 0;
  try { rt = localStorage.getItem(RT) || ""; } catch (e) { /* none */ }
  function keepRt() { try { rt ? localStorage.setItem(RT, rt) : localStorage.removeItem(RT); } catch (e) { /* full */ } }
  function server() { return Date.now() < badUntil ? "" : (cfg().tokenServer || "").trim().replace(/\/+$/, ""); }
  function markBad() { badUntil = Date.now() + 10 * 60000; } /* Worker unreachable: old way for 10 minutes */
  function setTok(a, s) { token = a; expiry = Date.now() + (s || 3600) * 1000; keep(); }
  function post(path, body) {
    return fetch(server() + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || "SERVER_" + r.status); return j; });
      });
  }
  function refresh() {
    if (!refreshing) refreshing = post("/refresh", { refresh_token: rt })
      .then(function (j) { setTok(j.access_token, j.expires_in); return token; })
      .catch(function (e) { if (e.message === "invalid_grant") { rt = ""; keepRt(); } throw e; })
      .finally(function () { refreshing = null; });
    return refreshing;
  }
  function codeGrant(id, hint) {
    return new Promise(function (res, rej) {
      var o = { client_id: id, scope: SCOPE, ux_mode: "popup", prompt: "consent", select_account: !hint,
        callback: function (r) {
          if (r.error) return rej(new Error(r.error));
          post("/exchange", { code: r.code }).then(function (j) {
            if (j.refresh_token) { rt = j.refresh_token; keepRt(); }
            setTok(j.access_token, j.expires_in); res(token);
          }).catch(function (e) { if (e.message !== "invalid_grant" && e.message !== "missing_code") markBad(); rej(e); });
        },
        error_callback: function (e) { rej(new Error(e.type || "popup_failed")); } };
      if (hint) o.login_hint = hint;
      google.accounts.oauth2.initCodeClient(o).requestCode();
    });
  }

  /* interactive: choose the account. Otherwise (hint = email): silent reconnect.
     grant: may open the consent window to get the permanent key (only when the user tapped a button). */
  function getToken(interactive, hint, grant) {
    if (token && Date.now() < expiry - 60000) return Promise.resolve(token);
    var viaRefresh = (rt && server()) ? refresh().catch(function (e) { if (e.message !== "invalid_grant") markBad(); return null; }) : Promise.resolve(null);
    return viaRefresh.then(function (t) {
      if (t) return t;
      var id = clientId();
      if (!id) throw new Error("NO_CLIENT_ID");
      return gisReady().then(function () {
        if (server() && (interactive || grant)) {
          return codeGrant(id, interactive ? "" : hint).catch(function (e) { if (server()) throw e; return tokenPopup(id, interactive, hint); });
        }
        return tokenPopup(id, interactive, hint);
      });
    });
  }
  function tokenPopup(id, interactive, hint) {
    if (!client) {
      client = google.accounts.oauth2.initTokenClient({
        client_id: id, scope: SCOPE,
        callback: function (r) {
          var p = pending; pending = null;
          if (!p) return;
          if (r.error) return p.rej(new Error(r.error));
          setTok(r.access_token, r.expires_in); p.res(token);
        },
        error_callback: function (e) { var p = pending; pending = null; if (p) p.rej(new Error(e.type || "popup_failed")); }
      });
    }
    return new Promise(function (res, rej) {
      pending = { res: res, rej: rej };
      client.requestAccessToken(interactive ? { prompt: "select_account" } : (hint ? { prompt: "", login_hint: hint, hint: hint } : { prompt: "" }));
    });
  }

  function api(url, opt) {
    opt = opt || {};
    return getToken(false).then(function (t) {
      var h = Object.assign({ Authorization: "Bearer " + t }, opt.headers || {});
      return fetch(url, Object.assign({}, opt, { headers: h }));
    }).then(function (r) {
      if (r.status === 401) { token = null; expiry = 0; keep(); throw new Error("AUTH_EXPIRED"); }
      if (!r.ok) return r.text().then(function (x) { throw new Error("Drive " + r.status + ": " + x.slice(0, 200)); });
      return r;
    });
  }
  var json = function (r) { return r.json(); };

  /* the app folder in Drive: find the one this app created, otherwise create it */
  function folder() {
    if (folderId) return Promise.resolve(folderId);
    var qs = encodeURIComponent("name='" + q(folderName()) + "' and mimeType='application/vnd.google-apps.folder' and trashed=false");
    return api(API + "?q=" + qs + "&spaces=drive&fields=files(id)&orderBy=createdTime&pageSize=5").then(json).then(function (j) {
      if (j.files && j.files[0]) return (folderId = j.files[0].id);
      return api(API + "?fields=id", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: folderName(), mimeType: "application/vnd.google-apps.folder", description: "VSO Order app files" }) })
        .then(json).then(function (f) { return (folderId = f.id); });
    });
  }
  /* new files go into the folder; if the folder fails the file is still saved (Drive root) */
  function parentsOrNone() { return folder().then(function (f) { return [f]; }, function () { return undefined; }); }

  /* Wan 8 Dec 2026: SEMUA fail sync (SA Hub, VSO Order, Follow Up Cust) dalam SATU folder Drive "SA Hub Data".
     Sekali setiap kali app dibuka: fail dalam folder lama dipindah ke folder ini (id fail sama, tiada yang dipadam;
     fail dicari ikut nama di seluruh Drive, jadi sync tidak terjejas). Folder lama yang kosong dibiarkan, tidak dibuang. */
  var OLD_FOLDERS = ["App SA Hub", "App VSO Order - Wan Jasni", "App Follow Up Customer - Wan Jasni"];
  var gathering = null;
  function gatherOld() {
    if (gathering) return gathering;
    var esc = function (s) { return String(s).split("'").join("\\'"); };
    var js = function (r) { return r.json(); };
    var names = OLD_FOLDERS.filter(function (n) { return n !== folderName(); });
    if (!names.length) return Promise.resolve(0);
    var moved = 0;
    gathering = folder().then(function (dest) {
      var qs = encodeURIComponent("(" + names.map(function (n) { return "name='" + esc(n) + "'"; }).join(" or ") +
        ") and mimeType='application/vnd.google-apps.folder' and trashed=false");
      return api(API + "?q=" + qs + "&spaces=drive&fields=files(id)&pageSize=20").then(js).then(function (j) {
        /* also app files left at the top of My Drive (made before the apps had a folder) */
        return (j.files || []).concat([{ id: "root" }]).reduce(function (p, old) {
          return p.then(function () {
            var cq = encodeURIComponent("'" + old.id + "' in parents and trashed=false" + (old.id !== "root" ? "" :
              " and mimeType != 'application/vnd.google-apps.folder' and (name contains 'Data SA Hub' or name contains 'Data VSO Order' or name contains 'Data Follow Up Customer')"));
            return api(API + "?q=" + cq + "&spaces=drive&fields=files(id,parents)&pageSize=500").then(js).then(function (k) {
              return (k.files || []).filter(function (f) { return f.id !== dest; }).reduce(function (p2, f) {
                return p2.then(function () {
                  return api(API + "/" + f.id + "?addParents=" + encodeURIComponent(dest) + "&removeParents=" + encodeURIComponent((f.parents || [old.id]).join(",")) + "&fields=id",
                    { method: "PATCH", headers: { "Content-Type": "application/json" }, body: "{}" }).then(function () { moved++; });
                });
              }, Promise.resolve());
            });
          });
        }, Promise.resolve());
      });
    }).then(function () { return moved; }, function (e) { gathering = null; if (e && e.message === "AUTH_EXPIRED") throw e; return moved; });
    return gathering;
  }

  /* every data file with this name (another phone may have created its own) */
  function findFiles() {
    gatherOld().catch(function () {});
    var qs = encodeURIComponent("name='" + q(fileName()) + "' and trashed=false");
    return api(API + "?q=" + qs + "&spaces=drive&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&pageSize=50").then(json)
      .then(function (j) { return j.files || []; });
  }
  function meta(id) { return api(API + "/" + id + "?fields=id,trashed").then(json); }
  function read(id) {
    return api(API + "/" + id + "?alt=media").then(function (r) { return r.text(); })
      .then(function (t) { try { return JSON.parse(t); } catch (e) { return null; } });
  }
  /* backup copy before a new phone starts syncing (different name, so never read as the main data) */
  function copy(id, name) {
    return parentsOrNone().then(function (parents) {
      return api(API + "/" + id + "/copy?fields=id", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name, parents: parents, description: "VSO Order automatic backup" }) }).then(json);
    });
  }
  function create(data) {
    return parentsOrNone().then(function (parents) {
      var m = { name: fileName(), mimeType: "application/json", description: "VSO Order app data", parents: parents };
      var b = "vsob" + Math.random().toString(36).slice(2);
      var body = "--" + b + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + JSON.stringify(m) +
        "\r\n--" + b + "\r\nContent-Type: application/json\r\n\r\n" + JSON.stringify(data) + "\r\n--" + b + "--";
      return api(UP + "?uploadType=multipart&fields=id,modifiedTime", { method: "POST", headers: { "Content-Type": "multipart/related; boundary=" + b }, body: body }).then(json);
    });
  }
  function update(id, data) {
    return api(UP + "/" + id + "?uploadType=media&fields=id,modifiedTime", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }).then(json);
  }
  /* make sure the data file sits in the app folder (moves an old file from the Drive root; nothing is deleted) */
  function toFolder(id) {
    return folder().then(function (f) {
      return api(API + "/" + id + "?fields=id,parents").then(json).then(function (m) {
        var p = m.parents || [];
        if (p.indexOf(f) >= 0) return false;
        var rm = p.length ? "&removeParents=" + encodeURIComponent(p.join(",")) : "";
        return api(API + "/" + id + "?addParents=" + encodeURIComponent(f) + rm + "&fields=id", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: "{}" }).then(function () { return true; });
      });
    });
  }
  function email() {
    return api("https://www.googleapis.com/oauth2/v3/userinfo").then(json).then(function (j) { return j.email || ""; }).catch(function () { return ""; });
  }
  function forget() { token = null; expiry = 0; keep(); rt = ""; keepRt(); folderId = ""; }
  function grantKey(hint) {
    var id = clientId();
    if (!id) return Promise.reject(new Error("NO_CLIENT_ID"));
    return gisReady().then(function () { return codeGrant(id, hint); });
  }
  var hasToken = function () { return !!token && Date.now() < expiry - 60000; };
  var canRefresh = function () { return !!rt && !!server(); };
  window.Drive = { fileName: fileName, folderName: folderName, getToken: getToken, findFiles: findFiles, meta: meta, read: read,
    copy: copy, create: create, update: update, toFolder: toFolder, email: email, forget: forget, grantKey: grantKey,
    hasToken: hasToken, canRefresh: canRefresh, hasServer: function () { return !!server(); },
    connected: function () { return hasToken() || canRefresh(); } };
})();
