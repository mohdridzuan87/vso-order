/* VSO Order app - UI, local storage, signatures and PDF export */
(function () {
  "use strict";
  var V = window.VSO;
  var STORE = "vso.orders.v1";
  var $ = function (id) { return document.getElementById(id); };

  /* ---------- storage ---------- */
  function load() {
    try { return JSON.parse(localStorage.getItem(STORE)) || []; } catch (e) { return []; }
  }
  /* noSync: the save comes from a Google Drive sync itself (do not start another sync) */
  function saveAll(list, noSync) {
    try { localStorage.setItem(STORE, JSON.stringify(list)); if (!noSync) scheduleSync(); return true; }
    catch (e) { toast("Could not save - phone storage is full."); return false; }
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  var orders = load();
  var current = null; /* {id, updated, data} */
  /* A deleted order stays as a marker {id, updated, deleted: true, data: {}} so the delete also reaches
     the other phones through Google Drive. Everything on screen uses live(). */
  function live() { return orders.filter(function (o) { return !o.deleted; }); }

  /* ---------- form schema ---------- */
  var T = function (key, label, o) { return Object.assign({ key: key, label: label, type: "text" }, o || {}); };
  var SECTIONS = [
    { title: "1. Order & outlet", open: true, fields: [
      T("orderno", "Order No. (e.g. B888934)"), T("date", "Date", { type: "date" }),
      T("outlet_code", "Outlet Code"), T("outlet_address", "Outlet Address", { type: "textarea" }),
      T("sa_name", "SA's Name"), T("sa_staff", "SA's Staff No.")] },
    { title: "2. Customer", open: true, pre: bankRefButton, fields: [
      T("name", "Name", { ph: "Wan Jasni" }), T("cust_id", "Customer's ID"), T("ic", "IC / Biz Reg / Passport No"),
      T("address", "Address", { type: "textarea" }), T("postcode", "Post Code", { mode: "numeric" }),
      T("email", "Email", { type: "email" }), T("tel_mobile", "Tel (Mobile)", { type: "tel", ph: "012-345 6789" }),
      T("tel_home", "Tel (Home)", { type: "tel", ph: "03-1234 5678" }), T("tel_office", "Tel (Office)", { type: "tel", ph: "03-8765 4321" })] },
    { title: "3. Vehicle", custom: "vehicle" },
    { title: "4. Price & accessories", custom: "pricing" },
    { title: "5. Fees & insurance", custom: "fees" },
    { title: "6. Trade-in vehicle", fields: [
      T("ti_model", "Model Description"), T("ti_reg", "Registration No"),
      T("ti_year_reg", "Year of Registration", { mode: "numeric" }), T("ti_year_mfg", "Year of Manufacture", { mode: "numeric" }),
      T("ti_appraisal", "Appraisal Number"),
      T("tender_yn", "Tender Registration", { type: "select", options: ["", "Yes", "No"] }), T("tender_no", "Tender Registration No."),
      T("tax_yn", "Tax Exemption", { type: "select", options: ["", "Yes", "No"] })] },
    { title: "7. Totals & payment", custom: "totals" },
    { title: "8. Booking, remarks & signatures", custom: "signoff" }
  ];

  /* ---------- builders ---------- */
  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === "text") e.textContent = attrs[k];
      else if (k === "html") e.innerHTML = attrs[k];
      else e.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (k) { if (k) e.appendChild(k); });
    return e;
  }
  function field(f) {
    var input;
    if (f.type === "select") {
      input = el("select", { "data-k": f.key });
      f.options.forEach(function (o) { input.appendChild(el("option", { value: o, text: o || "- select -" })); });
    } else if (f.type === "textarea") {
      input = el("textarea", { "data-k": f.key, rows: "3" });
      if (f.ph) input.setAttribute("placeholder", f.ph);
    } else {
      input = el("input", { "data-k": f.key, type: f.type });
      if (f.ph) input.setAttribute("placeholder", f.ph);
      if (f.mode) input.setAttribute("inputmode", f.mode);
    }
    if (f.type !== "select" && V.isCapsKey(f.key)) input.setAttribute("autocapitalize", "characters");
    return el("label", { class: "f" }, [el("span", { html: "" }, [document.createTextNode(f.label), star(f.key)]), input]);
  }
  /* red * after the label of a required field */
  var REQ = {};
  V.REQUIRED.forEach(function (r) { REQ[r[0]] = 1; });
  function star(key) {
    if (!REQ[key]) return null;
    return el("b", { class: "req", text: " *", title: "Required" });
  }
  function moneyRow(key, label, code, o) {
    o = o || {};
    var left = o.freeLabel
      ? el("input", { class: "lblin", "data-k": key + "_label", autocapitalize: "characters", placeholder: o.placeholder || "Other item (type name)" })
      : el("div", { class: "lbl" }, [code ? el("span", { class: "code", text: code }) : null, document.createTextNode(label), star(key)]);
    var inp = el("input", { "data-k": key, type: "text", inputmode: o.text ? "text" : "decimal", placeholder: o.ph || "0.00" });
    if (o.pct) inp.setAttribute("placeholder", "%");
    else inp.setAttribute("data-amt", "1"); /* price field: shown as 89,000.00 */
    if (o.text) { inp.setAttribute("placeholder", "Amount or text"); inp.setAttribute("autocapitalize", "characters"); inp.style.textAlign = "left"; }
    return el("div", { class: "money" }, [left, inp]);
  }
  function calcLine(id, label, big) {
    var lab = el("span", { text: label });
    if (id === "c_totSales" || id === "c_dueCust") lab.appendChild(el("b", { class: "req", text: " *", title: "Required" }));
    return el("div", { class: "calc" + (big ? " big" : "") }, [lab, el("span", { id: id, text: "-" })]);
  }
  function sub(text) { return el("div", { class: "sub", text: text }); }
  function hint(text) { return el("div", { class: "hint", text: text }); }

  /* ---------- model & colour pickers (list comes from Toyota Malaysia; everything stays editable) ---------- */
  var MODELS = []; /* [{model, desc, code, colours:[{name, code, hex}]}] */
  function setModels(j) {
    MODELS = [];
    ((j && j.families) || []).forEach(function (f) {
      (f.variants || []).forEach(function (v) {
        MODELS.push({ model: f.model, desc: v.desc, code: v.code, colours: v.colours || [], price: v.price || null });
      });
    });
  }
  function loadModels() {
    if (window.__VSO_MODELS) { setModels(window.__VSO_MODELS); return; }
    fetch("data/models.json").then(function (r) { return r.ok ? r.json() : null; }).then(setModels).catch(function () { /* typing still works */ });
  }
  function findVariant(desc) {
    var d = String(desc || "").trim().toUpperCase();
    if (!d) return null;
    for (var i = 0; i < MODELS.length; i++) if (MODELS[i].desc === d) return MODELS[i];
    return null;
  }
  function currentVariant() { return current ? findVariant(current.data.model_desc) : null; }
  function modelItems() {
    if (!MODELS.length) return [{ note: "Model list not available - type the model yourself" }];
    return MODELS.map(function (m) { return { text: m.desc, sub: m.code, group: m.model }; });
  }
  function colourItems() {
    var v = currentVariant();
    if (!v) return [{ note: "Select Model Description first (or type the colour yourself)" }];
    if (!v.colours.length) return [{ note: "No colour list for this model - type the colour yourself" }];
    return v.colours.map(function (c) { return { text: c.name, sub: c.code, hex: c.hex }; });
  }
  function comboField(key, label, itemsFn, ph) {
    var input = el("input", { "data-k": key, type: "text", autocapitalize: "characters", autocomplete: "off", placeholder: ph || "" });
    var btn = el("button", { type: "button", class: "combo-btn", "aria-label": "Show list", text: "▾" });
    var panel = el("div", { class: "combo-panel" });
    panel.hidden = true;
    var wrap = el("div", { class: "combo" }, [input, btn, panel]);
    var typed = false;
    function render() {
      panel.innerHTML = "";
      var q = typed ? input.value.trim().toUpperCase().split(/\s+/).filter(Boolean) : [];
      var items = itemsFn(), shown = 0, group = null;
      items.forEach(function (it) {
        if (it.note) { panel.appendChild(el("div", { class: "combo-note", text: it.note })); return; }
        var hay = (it.text + " " + (it.sub || "")).toUpperCase();
        if (!q.every(function (w) { return hay.indexOf(w) >= 0; })) return;
        if (it.group && it.group !== group) { panel.appendChild(el("div", { class: "combo-group", text: it.group })); group = it.group; }
        var dot = it.hex ? el("i", { class: "dot" }) : null;
        if (dot) dot.style.background = it.hex;
        var row = el("div", { class: "combo-item", role: "option" },
          [dot, el("span", { class: "ci-main", text: it.text }), it.sub ? el("span", { class: "ci-sub", text: it.sub }) : null]);
        row.addEventListener("mousedown", function (e) { e.preventDefault(); }); /* keep the keyboard focus */
        row.addEventListener("click", function () {
          input.value = it.text;
          input.dispatchEvent(new Event("input", { bubbles: true })); /* saves + fills the code */
          close(); /* after the event: typing normally re-opens the list */
          input.blur();
        });
        panel.appendChild(row);
        shown++;
      });
      if (!shown && !items.some(function (i) { return i.note; })) panel.appendChild(el("div", { class: "combo-note", text: "No match - keep typing, or type it yourself" }));
    }
    function open() { typed = false; render(); panel.hidden = false; setTimeout(function () { panel.scrollIntoView({ block: "nearest" }); }, 30); }
    function close() { panel.hidden = true; }
    input.addEventListener("focus", open);
    input.addEventListener("input", function () { typed = true; render(); panel.hidden = false; });
    input.addEventListener("keydown", function (e) { if (e.key === "Escape" || e.key === "Tab") close(); });
    btn.addEventListener("mousedown", function (e) { e.preventDefault(); });
    btn.addEventListener("click", function () { if (panel.hidden) { input.focus({ preventScroll: true }); open(); } else close(); });
    document.addEventListener("pointerdown", function (e) { if (!panel.hidden && !wrap.contains(e.target)) close(); });
    return el("div", { class: "f" }, [el("span", {}, [document.createTextNode(label), star(key)]), wrap]);
  }

  function customBody(kind) {
    var b = [];
    if (kind === "vehicle") {
      b.push(comboField("model_desc", "Model Description", modelItems, "Select or type the model"));
      b.push(field(T("model_code", "Model Code", { ph: "Select Model Description First" })));
      b.push(comboField("colour_desc", "Colour Description", colourItems, "Select or type the colour"));
      b.push(field(T("colour_code", "Colour Code", { ph: "Select Description 1st" })));
      b.push(field(T("reg_type", "Registration Type", { type: "select", options: ["", "PI", "PC", "CC"] })));
      b.push(field(T("pay_type", "Payment Type", { type: "select", options: ["", "CASH", "HP"] })));
      b.push(field(T("hp_company", "Hire Purchase / Leasing Company")));
      b.push(field(T("delivery", "Estimated Delivery Date", { type: "date" })));
    } else if (kind === "pricing") {
      b.push(moneyRow("selling", "SELLING PRICE", "", { ph: "CAR ORIGINAL PRICE" }), moneyRow("pearl", "Pearl White", "", { text: true }), moneyRow("metallic", "Metallic Paint", "", { text: true }));
      b.push(hint("Pearl White / Metallic Paint: type an amount (added to the total) or words, e.g. \"Yes\" or \"Included\" (printed as typed, not added)."));
      b.push(sub("Accessories"));
      V.ACC.forEach(function (a) { b.push(moneyRow(V.accKey(a[0]), a[1], a[0])); });
      b.push(moneyRow("acc_x1", "", "", { freeLabel: true }), moneyRow("acc_x2", "", "", { freeLabel: true }));
      b.push(calcLine("c_totAcc", "Total Accessories"));
      b.push(sub("Sales contracting"));
      b.push(moneyRow("sales_20", "Sign Writing / Partition", "20"));
      b.push(moneyRow("sales_x1", "", "", { freeLabel: true }), moneyRow("sales_x2", "", "", { freeLabel: true }));
      b.push(calcLine("c_totSc", "Total Sales Contracting"));
    } else if (kind === "fees") {
      b.push(moneyRow("reg_fee", "Registration / Ownership Endorsement Fee"), moneyRow("road_tax", "Road Tax / Haulage Permit Fee"),
        moneyRow("puspakom", "Puspakom Inspection Fee"), moneyRow("freight", "Freight / Marine / Insurance / Handling"),
        moneyRow("ins_amt", "Insurance - Amount Insured", "", { ph: "Amount yg Di Insurans Kan" }), moneyRow("ins_prem", "Insurance Premium"),
        moneyRow("ncd", "Less NCD (%)", "", { pct: true }));
      b.push(calcLine("c_netIns", "Net Insurance Premium"));
      b.push(hint("Net Insurance Premium = Insurance Premium x (1 - NCD%)."));
    } else if (kind === "totals") {
      b.push(calcLine("c_totSales", "TOTAL SALES PRICE"));
      b.push(moneyRow("discount", "Less Total Discount"));
      b.push(calcLine("c_invBefore", "Invoice value before trade-in"));
      b.push(moneyRow("tradein", "Less Trade-in"));
      b.push(calcLine("c_totInv", "TOTAL INVOICE VALUE"));
      b.push(moneyRow("hp_settle", "Add HP Settlement of Trade-in"), moneyRow("booking", "Less Booking Fee(s) Paid"));
      b.push(calcLine("c_totDue", "Total Amount Due"));
      b.push(moneyRow("loan", "Loan Amount Due"));
      b.push(calcLine("c_dueCust", "AMOUNT DUE FROM / (TO) CUSTOMER", true));
      b.push(hint("Enter discount, trade-in, booking fee and loan as positive numbers - they are deducted automatically."));
      b.push(sub("Hire purchase terms"));
      b.push(el("div", { class: "row2" }, [
        field(T("hp_rate", "Interest (% p.a.)", { mode: "decimal" })), field(T("hp_months", "Tenure (months)", { mode: "numeric" }))]));
    } else if (kind === "signoff") {
      b.push(field(T("draft_no", "Booking paid vide Cash / Cheque / Credit card Sales Draft No.")));
      b.push(field(T("receipt", "Receipt No.")));
      b.push(field(T("remarks", "Remarks", { type: "textarea", ph: "Loan Amount?\nTenure?" })));
      b.push(sub("Authorised executive"));
      b.push(field(T("sig_name", "Name")), field(T("sig_desig", "Designation")));
      b.push(sigPad("sig_customer", "Customer signature"), sigPad("sig_exec", "Authorised executive signature"));
      b.push(hint("Signatures are optional - you can also sign on the printed copy."));
    }
    return b;
  }

  function buildForm() {
    var form = $("form");
    form.innerHTML = "";
    SECTIONS.forEach(function (s) {
      var body = el("div", { class: "sec-body" }, (s.pre ? [s.pre()] : []).concat(s.custom ? customBody(s.custom) : s.fields.map(field)));
      var d = el("details", { class: "sec" }, [el("summary", { text: s.title }), body]);
      if (s.open) d.open = true;
      form.appendChild(d);
    });
    form.addEventListener("input", onInput);
    form.addEventListener("change", onInput);
    /* price fields: plain number while typing, 89,000.00 once you leave the field (words are left alone) */
    form.addEventListener("focusin", function (e) {
      var t = e.target;
      if (t.getAttribute && t.getAttribute("data-amt") && V.isNumText(t.value)) t.value = t.value.replace(/,/g, "");
    });
    /* Remarks: start typing the loan amount straight after "RM ", and show it as 70,000.00 once you leave the box */
    form.addEventListener("focusin", function (e) {
      var t = e.target;
      if (t.getAttribute && t.getAttribute("data-k") === "remarks") t._prev = t.value; /* text before the next keystroke */
      if (!t.getAttribute || t.getAttribute("data-k") !== "remarks" || !V.isUntouchedRemarks(t.value)) return;
      var at = t.value.indexOf("\n");
      if (at < 0) at = t.value.length;
      setTimeout(function () { try { t.setSelectionRange(at, at); } catch (err) { /* not selectable */ } }, 0);
    });
    form.addEventListener("focusout", function (e) {
      var t = e.target;
      if (!t.getAttribute || t.getAttribute("data-k") !== "remarks" || !current) return;
      var f = V.formatLoanRemarks(t.value);
      if (f === t.value) return;
      t.value = f;
      current.data.remarks = f;
      scheduleSave();
    });
    /* phone numbers: tidy into Malaysian format when you leave the field (012-345 6789, 03-1234 5678) */
    form.addEventListener("focusout", function (e) {
      var t = e.target, k = t.getAttribute && t.getAttribute("data-k");
      if ((k !== "tel_home" && k !== "tel_mobile" && k !== "tel_office") || !current) return;
      var f = V.formatTel(t.value);
      if (f === t.value) return;
      t.value = f;
      current.data[k] = f;
      scheduleSave();
    });
    form.addEventListener("focusout", function (e) {
      var t = e.target;
      if (!t.getAttribute || !t.getAttribute("data-amt") || !current) return;
      var f = fmtPrice(t.value);
      if (f === null || f === t.value) return;
      t.value = f;
      current.data[t.getAttribute("data-k")] = f;
      refreshCalc();
      scheduleSave();
    });
  }
  /* "89000" -> "89,000.00", "1234.5" -> "1,234.50"; null when blank or not a number */
  function fmtPrice(v) {
    if (!V.isNumText(v)) return null;
    var n = V.num(v);
    return (n < 0 ? "-" : "") + V.money(n);
  }

  /* ---------- signature pads ---------- */
  var pads = {};
  function sigPad(key, label) {
    var canvas = el("canvas", { "data-sig": key });
    var clear = el("button", { type: "button", class: "small", text: "Clear" });
    var wrap = el("div", { class: "sig" }, [el("div", { class: "f" }, [el("span", { text: label })]), canvas,
      el("div", { class: "sigbar" }, [el("span", { text: "Sign with finger" }), clear])]);
    var ctx, drawing = false, dirty = false;
    function setup() {
      var r = canvas.getBoundingClientRect();
      if (!r.width) return false;
      var ratio = Math.max(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(r.width * ratio); canvas.height = Math.round(r.height * ratio);
      ctx = canvas.getContext("2d");
      ctx.scale(ratio, ratio); ctx.lineWidth = 2.2; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#0a2a8a";
      var img = current && current.data[key];
      if (img) { var im = new Image(); im.onload = function () { ctx.drawImage(im, 0, 0, r.width, r.height); }; im.src = img; }
      return true;
    }
    function pos(e) { var r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    canvas.addEventListener("pointerdown", function (e) {
      if (!ctx && !setup()) return;
      drawing = true; canvas.setPointerCapture(e.pointerId);
      var p = pos(e); ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + 0.1, p.y + 0.1); ctx.stroke();
    });
    canvas.addEventListener("pointermove", function (e) {
      if (!drawing) return; var p = pos(e); ctx.lineTo(p.x, p.y); ctx.stroke(); dirty = true;
    });
    function end() {
      if (!drawing) return; drawing = false;
      if (current) { current.data[key] = canvas.toDataURL("image/png"); scheduleSave(); }
    }
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
    clear.addEventListener("click", function () {
      if (!ctx) setup();
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (current) { delete current.data[key]; scheduleSave(); }
    });
    pads[key] = { reset: function () { ctx = null; var c2 = canvas.getContext("2d"); c2.setTransform(1, 0, 0, 1, 0, 0); c2.clearRect(0, 0, canvas.width, canvas.height); },
      setup: setup };
    return wrap;
  }

  /* ---------- binding ---------- */
  function fillForm(data) {
    document.querySelectorAll("#form [data-k]").forEach(function (inp) {
      var v = data[inp.getAttribute("data-k")];
      inp.value = v === undefined || v === null ? "" : v;
      if (inp.getAttribute("data-amt")) { var f = fmtPrice(inp.value); if (f !== null) inp.value = f; }
      if (/^tel_(home|mobile|office)$/.test(inp.getAttribute("data-k"))) inp.value = V.formatTel(inp.value);
    });
    Object.keys(pads).forEach(function (k) { pads[k].reset(); });
    setTimeout(function () {
      document.querySelectorAll("details.sec[open] canvas").forEach(function (c) { pads[c.getAttribute("data-sig")].setup(); });
    }, 50);
    refreshCalc();
  }
  document.addEventListener("toggle", function (e) {
    if (e.target.matches && e.target.matches("details.sec") && e.target.open) {
      e.target.querySelectorAll("canvas[data-sig]").forEach(function (c) { pads[c.getAttribute("data-sig")].setup(); });
    }
  }, true);

  function onInput(e) {
    var k = e.target.getAttribute && e.target.getAttribute("data-k");
    if (!k || !current) return;
    var t = e.target;
    /* typed text becomes CAPITAL letters, except email, dates, dropdowns and signatures */
    if (V.isCapsKey(k) && (t.tagName === "TEXTAREA" || (t.tagName === "INPUT" && /^(text|tel)$/.test(t.type)))) {
      var up = t.value.toUpperCase();
      if (up !== t.value) {
        var s = t.selectionStart, en = t.selectionEnd;
        t.value = up;
        try { t.setSelectionRange(s, en); } catch (err) { /* not selectable */ }
      }
    }
    if (k === "remarks" && t.tagName === "TEXTAREA") {
      /* loan amount over 4 digits shows as 70,000.00 while you type; a tenure number gets " YEAR" / " YEARS" */
      var live = V.formatLoanLive(t.value, t.selectionStart);
      live = V.formatTenureLive(live.text, live.caret, t._prev);
      if (live.text !== t.value) {
        t.value = live.text;
        try { t.setSelectionRange(live.caret, live.caret); } catch (err) { /* not selectable */ }
      }
      t._prev = t.value;
    }
    current.data[k] = t.value;
    if (k === "address") autoPostcode();
    else if (k === "model_desc") autoModel();
    else if (k === "colour_desc") autoColour();
    if (t.classList.contains("invalid") && String(t.value).trim() !== "") t.classList.remove("invalid");
    refreshCalc();
    scheduleSave();
  }
  /* A 5-digit number typed in the customer address fills Post Code. Only the value the app filled itself
     is replaced or cleared, so a post code the user typed by hand is never overwritten. */
  function setValue(key, val) {
    current.data[key] = val;
    var n = fieldEl(key);
    if (n) { n.value = val; if (val) n.classList.remove("invalid"); }
  }
  /* Choosing a different listed model fills its Model Code (and offers its colours); choosing a different listed
     colour fills its Colour Code. After that the code box is yours: typing in it is never undone until you choose
     again. d.mc_desc / d.cc_name remember the last listed choice. */
  /* Prices from the Toyota price list (Individual Private): choosing a different listed model fills Selling Price,
     Registration + Ownership Endorsement Fee, Puspakom Inspection Fee (when the list has one), Insurance - Amount
     Insured (Toyota's recommended sum insured) and 1 Year Road Tax. All stay editable. */
  var PRICE_MAP = [
    ["selling", function (p) { return p.selling; }],
    ["reg_fee", function (p) { return Math.round(((p.reg || 0) + (p.own || 0)) * 100) / 100; }],
    ["puspakom", function (p) { return p.puspakom; }],
    ["ins_amt", function (p) { return p.ins; }],
    ["road_tax", function (p) { return p.road_tax; }]
  ];
  function applyPrices(v) {
    var d = current.data, auto = {};
    PRICE_MAP.forEach(function (m) {
      var val = m[1](v.price);
      var text = (val === undefined || val === null) ? "" : (fmtPrice(String(val)) || "");
      setValue(m[0], text);
      auto[m[0]] = text;
    });
    d.pr_auto = auto; d.pr_desc = v.desc;
  }
  function clearAutoPrices() { /* only values the app filled itself, and only if you have not changed them */
    var d = current.data, auto = d.pr_auto;
    if (!auto) return;
    PRICE_MAP.forEach(function (m) { if ((d[m[0]] || "") === (auto[m[0]] || "")) setValue(m[0], ""); });
    d.pr_auto = null; d.pr_desc = "";
  }
  function autoModel() {
    var d = current.data, v = findVariant(d.model_desc);
    if (v) {
      if (d.mc_desc !== v.desc) { /* a different listed model was chosen */
        setValue("model_code", v.code);
        d.mc_desc = v.desc; d.mc_auto = v.code;
        if (v.price) applyPrices(v); else clearAutoPrices();
        var cname = (d.colour_desc || "").trim().toUpperCase();
        var offered = v.colours.some(function (c) { return c.name === cname; });
        if (cname && !offered && d.cc_name) { /* the colour was picked from the old model's list: drop it */
          setValue("colour_desc", "");
          setValue("colour_code", "");
          d.cc_name = ""; d.cc_auto = "";
        } else if (cname && offered) { d.cc_name = ""; autoColour(); } /* same colour, this model's code */
      }
    } else if (d.mc_desc) { /* text no longer matches a listed model */
      if ((d.model_code || "") === (d.mc_auto || "")) setValue("model_code", "");
      d.mc_desc = ""; d.mc_auto = "";
      clearAutoPrices();
    }
  }
  function autoColour() {
    var d = current.data, v = currentVariant(), name = (d.colour_desc || "").trim().toUpperCase();
    var c = null;
    if (v) for (var i = 0; i < v.colours.length; i++) if (v.colours[i].name === name) { c = v.colours[i]; break; }
    if (c) {
      if (d.cc_name !== c.name) { /* a different listed colour was chosen */
        setValue("colour_code", c.code || "");
        d.cc_name = c.name; d.cc_auto = c.code || "";
      }
    } else if (d.cc_name) { /* text no longer matches a listed colour */
      if ((d.colour_code || "") === (d.cc_auto || "")) setValue("colour_code", "");
      d.cc_name = ""; d.cc_auto = "";
    }
  }
  function autoPostcode() {
    var d = current.data, pc = V.postcodeFromAddress(d.address);
    var cur = d.postcode || "", auto = d.pc_auto || "";
    if (pc) {
      if (cur === "" || cur === auto) { setValue("postcode", pc); d.pc_auto = pc; }
    } else if (auto && cur === auto) {
      setValue("postcode", ""); d.pc_auto = "";
    }
  }
  function rm(n) { return (n < 0 ? "(RM " + V.money(n) + ")" : "RM " + V.money(n)); }
  function refreshCalc() {
    if (!current) return;
    var c = V.compute(current.data);
    ["totAcc", "totSc", "netIns", "totSales", "invBefore", "totInv", "totDue", "dueCust"].forEach(function (k) {
      var n = $("c_" + k); if (n) n.textContent = rm(c[k]);
    });
    $("dueVal").textContent = rm(c.dueCust);
  }

  var saveTimer = null;
  /* dirty: the open order was really changed. Only then does its "updated" time move, so just opening an
     order and going back never makes this phone's copy look newer than an edit made on another phone. */
  var dirty = false;
  function scheduleSave() { dirty = true; clearTimeout(saveTimer); saveTimer = setTimeout(saveCurrent, 300); }
  /* Branches change the pre-filled outlet details: remember them so the next new order starts with them (Wan, 21 Dec 2026) */
  var DEFAULT_KEYS = ["outlet_code", "outlet_address", "sa_name", "sa_staff", "sig_name", "sig_desig"];
  function loadDefaults() {
    try { return JSON.parse(localStorage.getItem(STORE + "-defaults")) || {}; } catch (e) { return {}; }
  }
  function rememberDefaults() {
    if (!current) return;
    var def = loadDefaults();
    DEFAULT_KEYS.forEach(function (k) {
      var v = current.data[k];
      if (typeof v === "string" && v.trim()) def[k] = v; else if (k === "outlet_address") delete def[k];
    });
    try { localStorage.setItem(STORE + "-defaults", JSON.stringify(def)); } catch (e) { /* ignore */ }
  }
  function saveCurrent() {
    if (!current || !dirty) return;
    rememberDefaults();
    dirty = false;
    current.updated = Date.now();
    var i = orders.findIndex(function (o) { return o.id === current.id; });
    if (i < 0) orders.unshift(current); else orders[i] = current;
    saveAll(orders);
  }

  /* ---------- views ---------- */
  function showList() {
    saveCurrent();
    current = null;
    $("listView").hidden = false; $("editView").hidden = true; $("editBar").hidden = true;
    $("backBtn").hidden = true; $("menuBtn").hidden = true; $("title").textContent = "VSO Orders";
    renderList();
    window.scrollTo(0, 0);
  }
  function renderList() {
    orders.sort(function (a, b) { return b.updated - a.updated; });
    var box = $("orderList"); box.innerHTML = "";
    var shown = live();
    $("emptyMsg").hidden = shown.length > 0;
    if (SYNC.on && window.Drive && !Drive.connected()) {
      var rb = el("button", { type: "button", class: "banner", text: "☁ Reconnect Google Drive to sync" });
      rb.addEventListener("click", function () { syncNow(true); });
      box.appendChild(rb);
    }
    shown.forEach(function (o) {
      var d = o.data, c = V.compute(d);
      var info = el("div", { class: "info" }, [
        el("div", { class: "name", text: d.name || "(no name yet)" }),
        el("div", { class: "meta", text: [d.orderno, d.model_desc, V.fmtDate(d.date)].filter(Boolean).join(" | ") || "Draft" }),
        el("div", { class: "amt", text: "Due: " + rm(c.dueCust) })]);
      var dup = el("button", { class: "small", text: "Copy" });
      var del = el("button", { class: "small danger", text: "Delete" });
      var fu = el("button", { class: "small fu", html: "Copy Info For<br>Follow Up App" });
      var card = el("div", { class: "order" }, [info, el("div", { class: "acts" }, [fu, dup, del])]);
      info.addEventListener("click", function () { openOrder(o.id); });
      fu.addEventListener("click", function () { copyForFollowUp(o.data); });
      dup.addEventListener("click", function () {
        var copy = { id: uid(), updated: Date.now(), data: JSON.parse(JSON.stringify(o.data)) };
        delete copy.data.sig_customer; delete copy.data.sig_exec; copy.data.orderno = ""; copy.data.date = V.today();
        copy.data.remarks = V.REMARKS_TEMPLATE; /* the loan details belong to the previous customer */
        orders.unshift(copy); saveAll(orders); renderList(); toast("Copied - signatures, order no. and remarks cleared");
      });
      del.addEventListener("click", function () {
        if (!confirm("Delete the order for " + (d.name || "this customer") + "? This cannot be undone.")) return;
        o.deleted = true; o.data = {}; o.updated = Date.now(); saveAll(orders); renderList();
      });
      box.appendChild(card);
    });
  }
  /* ---------- hand-over to the Follow Up Cust app ----------
     Copies the customer details as text ("VSO1:" + JSON). In Follow Up Cust, tap "Add Data From VSO" > Paste.
     Works even when the two apps do not share phone storage (e.g. both installed on the iPhone Home Screen). */
  var FU_KEYS = ["orderno", "date", "name", "ic", "email", "address", "postcode", "tel_mobile", "tel_home", "tel_office", "model_desc", "colour_desc"];
  function legacyCopy(s) {
    return new Promise(function (res, rej) {
      var ta = el("textarea", { readonly: "readonly" }); ta.value = s;
      ta.style.cssText = "position:fixed;top:0;left:0;opacity:0;font-size:16px";
      document.body.appendChild(ta); ta.focus(); ta.select(); ta.setSelectionRange(0, s.length);
      var ok = false; try { ok = document.execCommand("copy"); } catch (e) { /* blocked */ }
      document.body.removeChild(ta); ok ? res() : rej(new Error("copy blocked"));
    });
  }
  function copyForFollowUp(d) {
    var out = {}; FU_KEYS.forEach(function (k) { if (d[k]) out[k] = String(d[k]); });
    var s = "VSO1:" + JSON.stringify(out);
    var p = navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(s).catch(function () { return legacyCopy(s); }) : legacyCopy(s);
    p.then(function () { toast("Copied. Open Follow Up Cust > Add Data From VSO > Paste"); })
      .catch(function () { toast("Could not copy - allow clipboard access and try again"); });
  }
  /* ---------- fill from the customer's Bank Reference PDF ----------
     The customer form (mohdridzuan87.github.io/maklumat-pelanggan) is shared as a PDF. That PDF carries the
     answers VSO needs as hidden data ("BANKREF1:" + JSON in the PDF Subject). A PDF without it is read from its
     visible text instead: the label (normal font), then the value (bold font, may wrap onto more lines).
     Fills Name, IC, Address (-> Post Code), Email, Tel (Mobile), Tel (Office), Model Description (-> Model Code
     and prices) and Colour Description (-> Colour Code), as if typed / chosen from the list. */
  var BR_KEYS = ["name", "ic", "address", "postcode", "email", "tel_mobile", "tel_office", "model_desc", "colour_desc"];
  function bankRefButton() {
    var inp = el("input", { type: "file", accept: "application/pdf,.pdf", hidden: "hidden" });
    var btn = el("button", { type: "button", class: "primary act bankref", text: "Fill from Bank Reference PDF" });
    btn.addEventListener("click", function () { inp.value = ""; inp.click(); });
    inp.addEventListener("change", function () {
      var f = inp.files && inp.files[0]; if (!f || !current) return;
      readBankRef(f, fillFromBankRef);
    });
    return el("div", { class: "f" }, [btn, inp, hint("Customer sent the Bank Reference PDF? Choose it to fill name, IC, address, email, phones, model and colour.")]);
  }
  /* Read a Bank Reference PDF; calls done(values) only when something was found */
  /* A PDF saved again by Chrome / "Print to PDF" / a PDF editor has its page text compressed (FlateDecode) and
     loses the hidden BANKREF1 data. Unpack those streams so the visible text can still be read. */
  function inflateBytes(bytes) {
    var ds = new DecompressionStream("deflate");
    var end = bytes.length; /* the line break before "endstream" is not part of the compressed data */
    while (end > 0 && (bytes[end - 1] === 10 || bytes[end - 1] === 13)) end--;
    var w = ds.writable.getWriter();
    w.write(bytes.subarray(0, end)).catch(function () { }); w.close().catch(function () { });
    return new Response(ds.readable).arrayBuffer().then(function (b) { return new Uint8Array(b); });
  }
  function expandPdf(buf) {
    var bytes = new Uint8Array(buf), raw = new TextDecoder("latin1").decode(bytes);
    if (typeof DecompressionStream === "undefined") return Promise.resolve({ text: raw, noInflate: true });
    var re = /stream\r?\n/g, m, jobs = [];
    while ((m = re.exec(raw))) {
      var st = m.index + m[0].length, en = raw.indexOf("endstream", st);
      if (en < 0) break;
      /* only streams whose dictionary says FlateDecode (the 300 characters before "stream") */
      if (/\/FlateDecode/.test(raw.slice(Math.max(0, m.index - 300), m.index)))
        jobs.push({ at: st, len: en - st });
      re.lastIndex = en;
    }
    return Promise.all(jobs.map(function (j) {
      return inflateBytes(bytes.subarray(j.at, j.at + j.len)).then(function (u) {
        var t = new TextDecoder("latin1").decode(u);
        return /\bBT\b[\s\S]*\bTf\b/.test(t) ? t : ""; /* keep page-text streams only (not fonts / images) */
      }, function () { return ""; });
    })).then(function (parts) { return { text: raw + "\n" + parts.join("\n"), noInflate: false }; });
  }
  function readBankRef(f, done) {
    var rd = new FileReader();
    rd.onload = function () {
      expandPdf(rd.result).then(function (p) {
        var r = bankRefValues(parseBankRef(p.text));
        if (!Object.keys(r).length) {
          toast(p.noInflate ? "This phone cannot unpack this PDF - use the original PDF from the customer form"
                            : "Nothing found in this PDF - is it the customer's Bank Reference PDF?");
          return;
        }
        done(r);
      }).catch(function () { toast("Could not read the PDF"); });
    };
    rd.onerror = function () { toast("Could not read the PDF"); };
    rd.readAsArrayBuffer(f);
  }
  /* List screen "Import PDF Bank Ref": pick the PDF, then a new order opens already filled */
  function importBankRefOrder() {
    var inp = $("importFile"), f = inp.files && inp.files[0]; if (!f) return;
    readBankRef(f, function (r) { newOrder(); fillFromBankRef(r); });
  }
  /* PDF string escapes: \( \) \\ \n ... and \ddd (octal) */
  function pdfUnesc(x) { return x.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, function (m, c) {
    if (/^[0-7]/.test(c)) return String.fromCharCode(parseInt(c, 8));
    return { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" }[c] || c; }); }
  function parseBankRef(raw) {
    var i = raw.indexOf("BANKREF1:");
    if (i >= 0) {
      var m = /^BANKREF1:((?:[^\\)]|\\.)*)\)/.exec(raw.slice(i));
      if (m) try { return JSON.parse(pdfUnesc(m[1])); } catch (e) { /* read the visible text instead */ }
    }
    var items = [], re = /\/(F\d+)\s+[\d.]+\s+Tf|\(((?:[^\\)]|\\.)*)\)\s*(?:Tj|')/g, t, font = "";
    while ((t = re.exec(raw))) { if (t[1]) font = t[1]; else items.push({ f: font, s: pdfUnesc(t[2]).trim() }); }
    function after(rx) { /* the first row with this label (customer's own rows come before spouse / contacts) */
      for (var k = 0; k < items.length - 1; k++) if (rx.test(items[k].s)) {
        var out = [], lf = items[k].f;
        for (var n = k + 1; n < items.length && items[n].f !== lf && !/^\d+[A-Z]?\. /.test(items[n].s); n++) out.push(items[n].s);
        return out.join(" ").replace(/\s+/g, " ").trim();
      }
      return "";
    }
    return {
      name: after(/^(Full name|Nama penuh)$/i), ic: after(/^(IC number|No\. I\/C)$/i),
      address: after(/^(Home address|Alamat kediaman)$/i), postcode: after(/^(Postcode|Poskod)$/i), email: after(/^(Email|E-mel)$/i),
      tel_mobile: after(/^(Mobile number|No\. telefon bimbit)$/i), tel_office: after(/^(Office phone number|No\. telefon pejabat)$/i),
      variant: after(/^(Car variant|Varian kereta)$/i), colour: after(/^(Colour|Warna)$/i)
    };
  }
  /* PDF values -> VSO keys, tidied the way VSO stores them; blanks and "-" are left out */
  function bankRefValues(j) {
    var out = {}, U = function (v) { return String(v || "").replace(/\s+/g, " ").trim().toUpperCase(); };
    if (!j) return out;
    var v = {
      name: U(j.name), ic: String(j.ic || "").replace(/\s*\(.*\)\s*$/, "").trim(), /* "900101-01-1234 (36 years old)" */
      address: U(j.address), postcode: (String(j.postcode || "").match(/\d{5}/) || [""])[0], email: String(j.email || "").trim(),
      tel_mobile: V.formatTel(String(j.tel_mobile || "").trim()), tel_office: V.formatTel(String(j.tel_office || "").trim()),
      model_desc: U(j.variant), colour_desc: U(j.colour)
    };
    BR_KEYS.forEach(function (k) { if (v[k] && v[k] !== "-") out[k] = v[k]; });
    return out;
  }
  function fillFromBankRef(r) {
    var d = current.data;
    var diff = BR_KEYS.filter(function (k) { return r[k] && d[k] && String(d[k]).trim() !== "" && String(d[k]).trim().toUpperCase() !== r[k].toUpperCase(); });
    if (diff.length && !confirm("This order already has different details (" + diff.length + " field" + (diff.length > 1 ? "s" : "") +
      "). Replace them with the Bank Reference PDF?")) return;
    BR_KEYS.forEach(function (k) {
      if (!r[k]) return;
      setValue(k, r[k]);
      if (k === "address") autoPostcode();
      else if (k === "postcode") current.data.pc_auto = ""; /* typed by the customer: not an auto-filled value */
      else if (k === "model_desc") autoModel();
      else if (k === "colour_desc") autoColour();
    });
    refreshCalc(); scheduleSave();
    ["name", "model_desc"].forEach(function (k) { var n = fieldEl(k), s = n && n.closest("details"); if (s) s.open = true; });
    var miss = [];
    if (r.model_desc && !findVariant(r.model_desc)) miss.push("model");
    if (r.colour_desc && !(currentVariant() && currentVariant().colours.some(function (c) { return c.name === r.colour_desc; }))) miss.push("colour");
    var n = Object.keys(r).length;
    toast(miss.length ? "Filled " + n + " fields - but the " + miss.join(" and ") + " is not in the price list, check it"
                      : "Filled " + n + " fields from the Bank Reference PDF");
  }
  function openOrder(id) {
    var o = orders.find(function (x) { return x.id === id && !x.deleted; });
    if (!o) return;
    current = o; dirty = false;
    $("listView").hidden = true; $("editView").hidden = false; $("editBar").hidden = false;
    $("backBtn").hidden = false; $("title").textContent = "Retail Customer Order";
    fillForm(o.data);
    window.scrollTo(0, 0);
    location.hash = "#edit";
  }
  function newOrder() {
    var o = { id: uid(), updated: Date.now(), data: V.emptyOrder() };
    var last = live()[0] && live()[0].data;
    var def = loadDefaults();
    DEFAULT_KEYS.forEach(function (k) {
      if (def[k]) o.data[k] = def[k];            /* remembered outlet details (address etc.) */
      else if (last && last[k]) o.data[k] = last[k];
    });
    orders.unshift(o); saveAll(orders);
    openOrder(o.id);
  }

  /* ---------- PDF ---------- */
  function makePdf() {
    var doc = V.buildPdf(window.jspdf.jsPDF, current.data);
    var name = V.fileName(current.data);
    var blob = doc.output("blob");
    return { blob: blob, name: name };
  }
  /* ---------- required fields ---------- */
  function fieldEl(key) { return document.querySelector('#form [data-k="' + key + '"]'); }
  function markInvalid(missing) {
    document.querySelectorAll("#form .invalid").forEach(function (n) { n.classList.remove("invalid"); });
    missing.forEach(function (m) { var n = fieldEl(m.key); if (n) n.classList.add("invalid"); });
  }
  function jumpTo(key) {
    var n = fieldEl(key); if (!n) return;
    var sec = n.closest("details"); if (sec) sec.open = true;
    closeSheet();
    setTimeout(function () { n.scrollIntoView({ block: "center", behavior: "smooth" }); n.focus({ preventScroll: true }); }, 80);
  }
  function showMissing(missing) {
    $("sheetTitle").textContent = "Please fill in (" + missing.length + ")";
    var body = $("sheetBody"); body.innerHTML = "";
    body.appendChild(el("div", { class: "fname", text: "These required fields are marked * in red. Tap one to go to it." }));
    var list = el("div", { class: "missing" });
    missing.forEach(function (m) {
      var b = el("button", { type: "button", class: "miss", text: m.label + " - " + m.msg });
      b.addEventListener("click", function () { jumpTo(m.key); });
      list.appendChild(b);
    });
    body.appendChild(list);
    $("sheet").hidden = false;
    var first = fieldEl(missing[0].key);
    if (first) { var sec = first.closest("details"); if (sec) sec.open = true; }
  }
  function openSheet() {
    saveCurrent();
    var missing = V.validate(current.data);
    markInvalid(missing);
    if (missing.length) { showMissing(missing); return; }
    var p;
    try { p = makePdf(); } catch (e) { toast("Could not create PDF: " + e.message); return; }
    var url = URL.createObjectURL(p.blob);
    $("sheetTitle").textContent = "Export PDF (A4)";
    var body = $("sheetBody"); body.innerHTML = "";
    body.appendChild(el("div", { class: "fname", text: p.name + "  (" + Math.round(p.blob.size / 1024) + " KB, A4 1 page)" }));
    var dl = el("a", { class: "primary act", href: url, download: p.name, text: "Download PDF" });
    body.appendChild(dl);
    var file = null;
    try { file = new File([p.blob], p.name, { type: "application/pdf" }); } catch (e) { /* old browser */ }
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      var sh = el("button", { class: "primary act sec2", type: "button", text: "Share (WhatsApp, Email, Drive...)" });
      sh.addEventListener("click", function () {
        navigator.share({ files: [file], title: p.name }).catch(function (e) { if (e.name !== "AbortError") toast("Share failed: " + e.message); });
      });
      body.appendChild(sh);
    }
    var op = el("a", { class: "primary act sec2", href: url, target: "_blank", rel: "noopener", text: "Open / Print" });
    body.appendChild(op);
    $("sheet").hidden = false;
    $("sheet").dataset.url = url;
  }
  function closeSheet() {
    $("sheet").hidden = true;
    $("sheet").dataset.drive = "";
    var u = $("sheet").dataset.url;
    if (u) setTimeout(function () { URL.revokeObjectURL(u); }, 60000);
  }

  var toastTimer;
  function toast(msg) {
    var t = $("toast"); t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.hidden = true; }, 2600);
  }

  /* ---------- Google Drive sync (optional, same way as the Follow Up Cust app) ----------
     The orders are kept in the user's own Google Drive (file "Data VSO Order" in the folder
     "App VSO Order - Wan Jasni"). Changes are merged per order by their "updated" time, never replaced as a whole:
     a new phone first reads EVERY data file, then writes the merged list to the one data file (no dated backup copies, Wan 9 Dec 2026).
     A file that cannot be read stops the sync with nothing written. Sync runs ~2.5 s after a change, when the app
     is opened or comes back to the screen, and every minute while it is open. */
  var SK = "vso.drive.set";
  var SYNC = (function () { try { return JSON.parse(localStorage.getItem(SK)) || {}; } catch (e) { return {}; } })();
  function saveSet() { try { localStorage.setItem(SK, JSON.stringify(SYNC)); } catch (e) { /* full */ } }
  var syncing = false, syncAgain = false, syncState = "", syncErr = "", syncTimer = null;
  function scheduleSync() {
    if (!SYNC.on || !window.Drive) return;
    clearTimeout(syncTimer); syncTimer = setTimeout(function () { syncNow(false); }, 2500);
  }
  function syncSoon() { /* right after Save: do not wait */
    if (!SYNC.on || !window.Drive) return;
    clearTimeout(syncTimer);
    if (syncing) { syncAgain = true; return; }
    syncNow(false);
  }
  function mergeOrders(a, b) {
    var m = {}, out = [];
    (a || []).concat(b || []).forEach(function (o) {
      if (!o || !o.id) return;
      var k = m[o.id];
      if (k === undefined) { m[o.id] = out.length; out.push(o); }
      else if ((o.updated || 0) > (out[k].updated || 0)) out[k] = o;
    });
    return out;
  }
  /* fingerprint of the list: which orders and how recent (to skip uploads when nothing changed) */
  function sig(list) {
    return list.map(function (o) { return o.id + ":" + (o.updated || 0) + (o.deleted ? "x" : ""); }).sort().join("|");
  }
  var validDoc = function (d) { return d && Array.isArray(d.orders); };
  function today() { var d = new Date(); return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); }
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function when(iso) {
    if (!iso) return "never";
    var d = new Date(iso);
    return d.getDate() + " " + MON[d.getMonth()] + " " + d.getFullYear() + ", " + ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
  }
  /* put the merged list on this phone; the order that is open stays as it is while it has unsaved typing */
  function adopt(merged) {
    orders = merged;
    if (current) {
      var m = orders.find(function (o) { return o.id === current.id; });
      var typing = document.activeElement && $("form").contains(document.activeElement);
      if (m && m !== current) {
        if (!dirty && !typing && !m.deleted) { current = m; fillForm(m.data); }
        else if (!m.deleted || dirty) orders[orders.indexOf(m)] = current;
      }
    }
    saveAll(orders, true);
    if (!$("listView").hidden) renderList();
  }
  function syncNow(interactive) {
    if (!window.Drive) return Promise.resolve();
    if (syncing) { syncAgain = true; return Promise.resolve(); }
    saveCurrent();
    syncing = true; syncState = "busy"; updateCloud();
    var fileId = SYNC.fileId || "", remoteMod = "";
    return Promise.resolve().then(function () {
      if (Drive.hasToken()) return;
      if (!interactive && !Drive.canRefresh()) throw new Error("NEED_SIGNIN");
      return Drive.getToken(interactive && !SYNC.email, SYNC.email, interactive);
    }).then(function () {
      if (!fileId) return null;
      return Drive.meta(fileId).then(function (m) {
        if (m.trashed) { fileId = ""; return null; }
        remoteMod = m.modifiedTime || "";
        /* nothing new in Drive and nothing new here: done */
        if (remoteMod && remoteMod === SYNC.mod && sig(orders) === SYNC.sig) return "same";
        return Drive.read(fileId).then(function (d) { if (!validDoc(d)) throw new Error("REMOTE_UNREADABLE"); return { remote: d, first: false }; });
      }, function (e) { if (/ 404/.test(e.message)) { fileId = ""; return null; } throw e; });
    }).then(function (st) {
      if (st || fileId) return st;
      /* first link on this phone (or the file was deleted): read every data file in Drive and merge them all */
      return Drive.findFiles().then(function (files) {
        var all = [], best = null, bestN = -1;
        return files.reduce(function (p, f) {
          return p.then(function () {
            return Drive.read(f.id).then(function (d) {
              if (!validDoc(d)) throw new Error("REMOTE_UNREADABLE");
              all = mergeOrders(all, d.orders);
              if (d.orders.length > bestN) { best = f; bestN = d.orders.length; }
            });
          });
        }, Promise.resolve()).then(function () {
          if (!best) return null;
          fileId = best.id;
          return { remote: { orders: all }, first: true };
        });
      });
    }).then(function (st) {
      if (st === "same") return null;
      var changed = true;
      if (st) {
        var merged = mergeOrders(orders, st.remote.orders);
        var have = {}; merged.forEach(function (o) { have[o.id] = 1; });
        if (st.remote.orders.some(function (o) { return o && o.id && !have[o.id]; })) throw new Error("MERGE_GUARD");
        changed = sig(merged) !== sig(st.remote.orders);
        adopt(merged);
        if (st.first && st.remote.orders.length) return true;   /* one data file only, no dated backup copies (Wan 9 Dec 2026) */
      }
      return changed || !fileId;
    }).then(function (upload) {
      if (!upload) return null;
      var payload = { app: "VSO Order", version: 1, updatedAt: new Date().toISOString(), orders: orders };
      return (fileId ? Drive.update(fileId, payload) : Drive.create(payload)).then(function (r) {
        fileId = r.id || fileId; remoteMod = r.modifiedTime || "";
      });
    }).then(function () {
      if (SYNC.folderFor === fileId) return;
      return Drive.toFolder(fileId).then(function () { SYNC.folderFor = fileId; }, function (e) { if (e.message === "AUTH_EXPIRED") throw e; });
    }).then(function () {
      SYNC.fileId = fileId; SYNC.mod = remoteMod; SYNC.sig = sig(orders); SYNC.lastSync = new Date().toISOString();
      return SYNC.email ? "" : Drive.email();
    }).then(function (em) {
      if (em) SYNC.email = em;
      saveSet(); syncState = ""; syncErr = "";
      if (interactive) toast("Synced with Google Drive");
    }).catch(function (e) {
      syncState = e.message === "NEED_SIGNIN" ? "" : "err"; syncErr = e.message;
      if (interactive) toast(e.message === "NO_CLIENT_ID" ? "Google Drive is not set up (no client ID)"
        : /REMOTE_UNREADABLE|MERGE_GUARD/.test(e.message) ? "Sync stopped to keep your data safe - nothing was written. Try again later."
        : "Sync failed: " + e.message);
    }).then(function () {
      syncing = false; updateCloud();
      if (!$("listView").hidden) renderList();
      if (!$("sheet").hidden && $("sheet").dataset.drive) driveSheet();
      if (syncAgain) { syncAgain = false; setTimeout(function () { syncNow(false); }, 200); }
    });
  }
  function signIn() {
    SYNC.on = true; saveSet();
    return syncNow(true).then(function () {
      if (!Drive.connected()) { SYNC.on = false; saveSet(); }
      updateCloud(); driveSheet();
    });
  }
  function disconnect() {
    if (!confirm("Disconnect Google Drive on this phone? Your orders stay on this phone and in Google Drive.")) return;
    Drive.forget();
    SYNC = {}; saveSet(); updateCloud(); renderList(); driveSheet();
  }
  function updateCloud() {
    var b = $("cloudBtn"); if (!b) return;
    b.hidden = !window.Drive;
    var st = !SYNC.on ? "" : syncState === "busy" ? "busy" : syncState === "err" ? "err" : window.Drive && Drive.connected() ? "on" : "off";
    b.className = "iconbtn cloudbtn " + st;
    b.title = !SYNC.on ? "Google Drive: not connected" : st === "on" ? "Google Drive: connected" : st === "busy" ? "Syncing..." : st === "err" ? "Sync problem" : "Google Drive: reconnect";
  }
  function driveSheet() {
    var ok = SYNC.on && Drive.connected();
    $("sheetTitle").textContent = "Google Drive sync";
    var body = $("sheetBody"); body.innerHTML = "";
    $("sheet").dataset.url = ""; $("sheet").dataset.drive = "1";
    var info = el("div", { class: "drv" });
    if (!SYNC.on) {
      info.appendChild(el("p", { text: "Keep every VSO order in your own Google Drive, the same as the Follow Up Cust app. Sign in on each phone or tablet with the same Google account and the orders stay the same on all of them." }));
      info.appendChild(el("p", { class: "muted", text: "Lost or changed phone? Sign in again and all orders come back. Saved in Drive folder \"" + Drive.folderName() + "\"." }));
      body.appendChild(info);
      var si = el("button", { type: "button", class: "primary act", text: "Sign in with Google" });
      si.addEventListener("click", signIn);
      body.appendChild(si);
    } else {
      info.appendChild(el("p", {}, [el("b", { text: ok ? "Connected" : "Needs reconnect" }), document.createTextNode(SYNC.email ? " · " + SYNC.email : "")]));
      if (ok && Drive.canRefresh()) info.appendChild(el("p", { class: "muted", text: "Permanent key on - no more reconnecting." }));
      info.appendChild(el("p", {}, [el("b", { text: "Last sync: " + when(SYNC.lastSync) })]));
      if (syncState === "err") info.appendChild(el("p", { class: "bad", text: "Last try failed: " + syncErr }));
      info.appendChild(el("p", { class: "muted", text: live().length + (live().length === 1 ? " order" : " orders") + " · Drive folder \"" + Drive.folderName() + "\"" }));
      body.appendChild(info);
      var sn = el("button", { type: "button", class: "primary act", text: syncing ? "Syncing..." : ok ? "Sync now" : "Reconnect Google Drive" });
      sn.addEventListener("click", function () { syncNow(true); });
      body.appendChild(sn);
      if (ok && Drive.hasServer() && !Drive.canRefresh()) {
        var pk = el("button", { type: "button", class: "primary act sec2", text: "🔑 Turn on permanent key" });
        pk.addEventListener("click", function () {
          Drive.grantKey(SYNC.email).then(function () {
            toast(Drive.canRefresh() ? "Permanent key on. No more reconnecting." : "Google did not give a permanent key.");
            syncNow(false);
          }).catch(function (e) { toast("Could not turn on: " + e.message); });
        });
        body.appendChild(pk);
      }
      var dc = el("button", { type: "button", class: "primary act sec2", text: "Disconnect Google Drive" });
      dc.addEventListener("click", disconnect);
      body.appendChild(dc);
    }
    $("sheet").hidden = false;
  }
  var silentTry = 0;
  /* the 1-hour key ran out and there is no permanent key: the first tap reconnects quietly (Google needs a tap) */
  document.addEventListener("click", function (e) {
    if (!window.Drive || !SYNC.on || !SYNC.email || Drive.connected() || syncing || Date.now() - silentTry < 60000) return;
    if (e.target.closest && e.target.closest("#cloudBtn,.banner,#sheet")) return;
    silentTry = Date.now();
    Drive.getToken(false, SYNC.email).then(function () { syncNow(false); }).catch(function () { /* stays "reconnect" */ });
  });
  function autoPull() { if (SYNC.on && window.Drive && Drive.connected() && !document.hidden && !syncing) syncNow(false); }

  /* ---------- wire up ---------- */
  loadModels();
  buildForm();
  $("newBtn").addEventListener("click", newOrder);
  $("importBtn").addEventListener("click", function () { $("importFile").value = ""; $("importFile").click(); });
  $("importFile").addEventListener("change", importBankRefOrder);
  $("backBtn").addEventListener("click", function () { if (location.hash === "#edit") history.back(); else showList(); });
  $("pdfBtn").addEventListener("click", openSheet);
  $("saveBtn").addEventListener("click", function () {
    if (!current) return;
    clearTimeout(saveTimer);
    rememberDefaults();
    current.updated = Date.now();
    var i = orders.findIndex(function (o) { return o.id === current.id; });
    if (i < 0) orders.unshift(current); else orders[i] = current;
    dirty = false;
    if (saveAll(orders, true)) { toast("Saved"); syncSoon(); }
  });
  if ($("cloudBtn")) $("cloudBtn").addEventListener("click", function () { if (window.Drive) driveSheet(); });
  document.addEventListener("visibilitychange", autoPull);
  setInterval(autoPull, 60000);
  updateCloud();
  if (SYNC.on && window.Drive && Drive.connected()) setTimeout(autoPull, 800); /* fetch the latest orders when the app opens */
  $("sheetClose").addEventListener("click", closeSheet);
  $("sheet").addEventListener("click", function (e) { if (e.target.id === "sheet") closeSheet(); });
  window.addEventListener("hashchange", function () { if (location.hash !== "#edit" && current) showList(); });
  window.addEventListener("pagehide", saveCurrent);
  document.addEventListener("visibilitychange", function () { if (document.hidden) saveCurrent(); });
  if (location.hash === "#edit") history.replaceState(null, "", location.pathname);
  showList();

  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol) && !window.__VSO_STANDALONE) {
    navigator.serviceWorker.register("sw.js").catch(function () { /* offline cache unavailable */ });
  }
  window.__vso = { orders: function () { return live(); }, makePdf: function () { return makePdf(); }, merge: mergeOrders };
})();
