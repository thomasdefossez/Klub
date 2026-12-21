/* Klubo paywall : bandeau d'abonnement + connexion abonné par code email.
   Usage : <script src="https://<klubo>/paywall.js" data-site="pk_…" defer></script>
   et data-klubo-locked sur l'élément qui contient l'article (le serveur n'y met que le début si le lecteur n'a pas accès).
   Le vrai verrou est côté serveur du média (API /api/paywall/access) : ce script ne gère que l'affichage. */
(function () {
  "use strict";
  var me = document.currentScript;
  if (!me || window.__kluboPaywall) return;
  window.__kluboPaywall = true;
  var SITE = me.getAttribute("data-site") || "";
  var API = new URL(me.src).origin + "/api/paywall/";
  var LANG = (me.getAttribute("data-lang") || document.documentElement.lang || "en").slice(0, 2).toLowerCase();
  var COOKIE = "klubo_token";

  function getToken() {
    var m = document.cookie.match(/(?:^|;\s*)klubo_token=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : "";
  }
  function setToken(v, days) {
    var secure = location.protocol === "https:" ? "; Secure" : "";
    document.cookie = COOKIE + "=" + encodeURIComponent(v) + "; Path=/; Max-Age=" + (days ? days * 86400 : 0) + "; SameSite=Lax" + secure;
  }
  function post(path, body) {
    return fetch(API + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(function (r) {
      return r.json().then(function (j) { j.__status = r.status; return j; }, function () { return { __status: r.status }; });
    });
  }
  function el(tag, attrs, text) {
    var n = document.createElement(tag);
    for (var k in attrs || {}) n.setAttribute(k, attrs[k]);
    if (text != null) n.textContent = text;
    return n;
  }

  window.Klubo = {
    logout: function () { setToken("", 0); location.reload(); },
    token: getToken,
  };

  var targets = document.querySelectorAll("[data-klubo-locked]");
  if (!SITE || !targets.length) return;

  Promise.all([
    fetch(API + "config?site=" + encodeURIComponent(SITE) + "&lang=" + encodeURIComponent(LANG)).then(function (r) { return r.ok ? r.json() : null; }),
    getToken() ? post("me", { site: SITE, token: getToken() }) : Promise.resolve({ access: false, loggedIn: false }),
  ]).then(function (res) {
    var cfg = res[0], state = res[1];
    if (!cfg || state.access) return;
    for (var i = 0; i < targets.length; i++) render(targets[i], cfg, state.loggedIn);
  }).catch(function () { /* hors ligne : le serveur a déjà limité le contenu */ });

  function render(target, cfg, loggedIn) {
    var s = cfg.style, t = cfg.t;
    var host = el("div", { "data-klubo-paywall": "" });
    target.parentNode.insertBefore(host, target.nextSibling);
    var root = host.attachShadow ? host.attachShadow({ mode: "open" }) : host;
    var css = el("style", null,
      ":host{all:initial;display:block}" +
      ".fade{height:80px;margin-top:-80px;position:relative;background:linear-gradient(to bottom,rgba(255,255,255,0)," + s.bg + ")}" +
      ".box{font-family:" + s.font + ";background:" + s.bg + ";color:" + s.text + ";border:1px solid rgba(0,0,0,.12);border-radius:16px;padding:28px 24px;margin:8px 0 32px;text-align:center;box-sizing:border-box}" +
      ".logo{max-height:40px;max-width:160px;margin:0 auto 12px;display:block}" +
      "h2{font-size:22px;line-height:1.25;margin:0 0 8px}" +
      "p{font-size:15px;line-height:1.5;margin:0 0 16px;opacity:.85}" +
      ".btn{display:inline-block;background:" + s.primary + ";color:" + s.primaryInk + ";border:0;border-radius:" + s.radius + ";padding:12px 22px;font:600 15px/1 " + s.font + ";text-decoration:none;cursor:pointer}" +
      ".btn[disabled]{opacity:.6;cursor:wait}" +
      ".link{display:inline-block;margin-top:14px;background:none;border:0;color:inherit;text-decoration:underline;font:14px " + s.font + ";cursor:pointer;opacity:.85}" +
      "form{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin-top:16px}" +
      "input{flex:1 1 200px;max-width:280px;padding:11px 12px;border:1px solid rgba(0,0,0,.25);border-radius:10px;font:15px " + s.font + ";color:#111;background:#fff}" +
      ".msg{font-size:14px;margin:12px 0 0}.err{color:#B00020;opacity:1}" +
      ".sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}"
    );
    root.appendChild(css);
    root.appendChild(el("div", { class: "fade", "aria-hidden": "true" }));
    var box = el("div", { class: "box", role: "region", "aria-label": t.title });
    root.appendChild(box);

    if (s.logo) box.appendChild(el("img", { class: "logo", src: s.logo, alt: cfg.name }));
    box.appendChild(el("h2", null, t.title));
    box.appendChild(el("p", null, loggedIn ? t.noAccess : t.lead));
    box.appendChild(el("a", { class: "btn", href: cfg.subscribeUrl, target: "_top" }, t.subscribe));
    var zone = el("div");
    box.appendChild(zone);

    if (loggedIn) {
      var out = el("button", { class: "link", type: "button" }, t.logout);
      out.onclick = window.Klubo.logout;
      zone.appendChild(out);
      return;
    }
    if (!cfg.login) return;

    var open = el("button", { class: "link", type: "button" }, t.haveSub);
    open.onclick = function () { emailStep(""); };
    zone.appendChild(open);

    function msg(text, isErr) {
      var p = el("p", { class: "msg" + (isErr ? " err" : ""), role: isErr ? "alert" : "status" }, text);
      zone.appendChild(p);
    }

    function emailStep(prefill) {
      zone.textContent = "";
      var f = el("form");
      var lab = el("label", { class: "sr", for: "klubo-email" }, t.email);
      var inp = el("input", { id: "klubo-email", type: "email", required: "", autocomplete: "email", maxlength: "120", placeholder: t.email });
      inp.value = prefill;
      var b = el("button", { class: "btn", type: "submit" }, t.sendCode);
      f.appendChild(lab); f.appendChild(inp); f.appendChild(b);
      zone.appendChild(f);
      inp.focus();
      f.onsubmit = function (e) {
        e.preventDefault();
        b.disabled = true;
        var email = inp.value.trim();
        post("code", { site: SITE, email: email, lang: LANG }).then(function (r) {
          b.disabled = false;
          if (r.ok) return codeStep(email);
          var old = zone.querySelector(".msg"); if (old) old.remove();
          msg(r.__status === 429 ? t.tooMany : r.__status === 503 ? t.unavailable : t.email, true);
        }, function () { b.disabled = false; msg(t.unavailable, true); });
      };
    }

    function codeStep(email) {
      zone.textContent = "";
      msg(t.codeSent.replace("{email}", email), false);
      var f = el("form");
      var lab = el("label", { class: "sr", for: "klubo-code" }, t.code);
      var inp = el("input", { id: "klubo-code", inputmode: "numeric", autocomplete: "one-time-code", pattern: "[0-9]{6}", maxlength: "6", required: "", placeholder: t.code });
      var b = el("button", { class: "btn", type: "submit" }, t.verify);
      f.appendChild(lab); f.appendChild(inp); f.appendChild(b);
      zone.appendChild(f);
      var other = el("button", { class: "link", type: "button" }, t.otherEmail);
      other.onclick = function () { emailStep(email); };
      zone.appendChild(other);
      inp.focus();
      f.onsubmit = function (e) {
        e.preventDefault();
        b.disabled = true;
        post("verify", { site: SITE, email: email, code: inp.value.trim() }).then(function (r) {
          if (r.token) { setToken(r.token, r.days || 30); location.reload(); return; }
          b.disabled = false;
          var old = zone.querySelectorAll(".err"); for (var i = 0; i < old.length; i++) old[i].remove();
          msg(t.badCode, true);
        }, function () { b.disabled = false; msg(t.unavailable, true); });
      };
    }
  }
})();
