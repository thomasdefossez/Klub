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
  // Aperçu dans l'espace Klubo (page « Paywall ») : réglages déjà fournis, aucun appel et aucun cookie.
  var PREVIEW = window.__kluboPreview;
  var API = PREVIEW ? "" : new URL(me.src).origin + "/api/paywall/";
  var LANG = (me.getAttribute("data-lang") || document.documentElement.lang || "en").slice(0, 2).toLowerCase();
  var COOKIE = "klubo_token";

  // Page et site d'origine : pour l'activité des abonnés connectés, et l'article qui a mené à l'abonnement.
  // Envoyés seulement si le lecteur a accepté le suivi dans le bandeau cookies du site : voir Klubo.consent plus bas.
  var PAGE = location.pathname;
  var REF = (document.referrer.match(/^(?:https?|android-app):\/\/([^/:]+)/) || [])[1] || "";
  if (REF === location.hostname) REF = "";
  REF = (location.search.match(/[?&]utm_source=([\w.-]{1,60})(?:&|$)/) || [])[1] || REF;
  var SEEN = Date.now();
  var consent = null; // true ou false une fois le choix connu
  var known = false; // lecteur connecté, devant un article réservé
  var viewed = false;

  function getToken() {
    if (PREVIEW) return "";
    var m = document.cookie.match(/(?:^|;\s*)klubo_token=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : "";
  }
  // Articles offerts : compteur signé par Klubo, sans rien qui identifie le visiteur.
  function getVisitor() {
    if (PREVIEW) return "";
    var m = document.cookie.match(/(?:^|;\s*)klubo_visitor=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : "";
  }
  function setVisitor(v) {
    if (v) document.cookie = "klubo_visitor=" + encodeURIComponent(v) + "; Path=/; Max-Age=31536000; SameSite=Lax" + (location.protocol === "https:" ? "; Secure" : "");
  }
  function setToken(v, days) {
    var secure = location.protocol === "https:" ? "; Secure" : "";
    document.cookie = COOKIE + "=" + encodeURIComponent(v) + "; Path=/; Max-Age=" + (days ? days * 86400 : 0) + "; SameSite=Lax" + secure;
  }
  // Article offert par un abonné. Le lien porte le cadeau après le « # » : ni le site ni ses outils de mesure ne le reçoivent.
  var GIFT = PREVIEW ? "" : (location.hash.match(/^#klubo-gift=([0-9a-f-]{36})$/) || [])[1] || "";
  function post(path, body) {
    if (PREVIEW) return Promise.resolve(PREVIEW.answer ? PREVIEW.answer(path) : { __status: 503 });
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

  // sendBeacon : part même si le clic change de page.
  function track(type) {
    if (PREVIEW || !getToken()) return;
    var body = { site: SITE, token: getToken(), consent: consent };
    if (type && consent) { body.type = type; body.page = PAGE; body.ref = REF; }
    navigator.sendBeacon(API + "track", JSON.stringify(body));
  }
  // Choix du lecteur, à transmettre à chaque page et à chaque changement : Klubo.consent(true) ou Klubo.consent(false).
  function setConsent(yes) {
    if (typeof yes !== "boolean" || (yes === consent && known)) return;
    consent = yes;
    if (!known) return; // sera traité à la réponse de « me »
    if (!yes) return track();
    track(viewed ? "" : "view");
    viewed = true;
  }

  window.Klubo = {
    consent: setConsent,
    logout: function () { setToken("", 0); location.reload(); },
    token: getToken,
  };

  // Le lecteur arrive de la page de son pass commun : son billet, dans l'adresse, le connecte ici. Un abonné du média garde sa connexion.
  var ticket = !PREVIEW && SITE && (location.hash.match(/^#klubo-pass=([\w-]{43})$/) || [])[1];
  if (ticket) {
    history.replaceState(history.state, "", location.pathname + location.search);
    (getToken() ? post("me", { site: SITE, token: getToken() }) : Promise.resolve({})).then(function (s) {
      return s.access ? {} : post("pass", { site: SITE, ticket: ticket });
    }).then(function (r) {
      if (r.token) { setToken(r.token, r.days || 30); location.reload(); }
    }).catch(function () { /* hors ligne : le paywall reste affiché */ });
  }

  // Bandeau chargé avant ce script : il laisse son choix dans window.kluboConsent.
  setConsent(window.kluboConsent);

  var targets = document.querySelectorAll("[data-klubo-locked]");
  if (!SITE || !targets.length) return;

  Promise.all([
    PREVIEW || fetch(API + "config?site=" + encodeURIComponent(SITE) + "&lang=" + encodeURIComponent(LANG)).then(function (r) { return r.ok ? r.json() : null; }),
    getToken() ? post("me", { site: SITE, token: getToken(), read: true }) : Promise.resolve({ access: false, loggedIn: false }),
  ]).then(function (res) {
    var cfg = res[0], state = res[1];
    if (state.loggedIn) {
      known = true;
      if (consent !== null) { var choice = consent; consent = null; setConsent(choice); }
    }
    if (!cfg) return;
    if (state.access) { 
      if (state.institution) via(targets[targets.length - 1], cfg, state.institution);
      else if (cfg.gift && !state.pass) offerGift(targets[targets.length - 1], cfg);
      return;
    }
    function block(ask) {
      for (var i = 0; i < targets.length; i++) render(targets[i], cfg, state.loggedIn, i === 0, ask, state.institution);
    }
    // Lien cadeau : l'e-mail contre cet article. S'il n'est plus bon, le paywall habituel, avec une ligne qui le dit.
    function locked(ask) {
      if (!GIFT) return block(ask);
      return post("gift/open", { site: SITE, gift: GIFT, page: PAGE + location.search }).then(function (r) {
        if (r.ok) return block("gift");
        if (r.__status !== 410) return block(ask);
        cfg.t.locked = cfg.t.giftGone;
        block(ask);
      }, function () { block(ask); });
    }
    if (PREVIEW) return block(PREVIEW.ask);
    if (!cfg.gate && !getVisitor()) return locked(false);
    // Le média laisse lire certains visiteurs. Sans réponse, l'article reste bloqué.
    return post("visit", { site: SITE, visitor: getVisitor(), page: PAGE + location.search, ref: document.referrer }).then(function (v) {
      setVisitor(v.visitor);
      if (!v.access) return locked(v.reason === "email");
      if (v.reason === "gift") giftNote(targets[targets.length - 1], cfg);
    }, function () { locked(false); });
  }).catch(function () { /* hors ligne : le serveur a déjà limité le contenu */ });

  // Aucun cookie : si le lecteur accepte le suivi, le parcours voyage dans le lien, et n'est enregistré que s'il s'abonne.
  function subscribeLink(cls, url, text) {
    var a = el("a", { class: cls, href: url, target: "_top" }, text);
    function aim() {
      var u = new URL(url);
      if (consent) {
        u.searchParams.set("kp", PAGE);
        if (REF) u.searchParams.set("kr", REF);
        u.searchParams.set("kt", String(SEEN));
      }
      a.href = u.toString();
    }
    a.addEventListener("mousedown", aim); // clic du milieu, clic droit
    a.addEventListener("click", function () { aim(); if (consent && known) track("click"); });
    return a;
  }

  // Nombre d'éléments à garder pour montrer « max » paragraphes : images, boutons et intertitres ne comptent pas.
  function keepFor(target, max) {
    var seen = 0, blocks = target.children;
    for (var i = 0; i < blocks.length; i++) {
      if (blocks[i].textContent.trim().length > 40 && ++seen >= max) return max > 0 ? i + 1 : 0;
    }
    return seen ? blocks.length : max;
  }

  // Fenêtre par-dessus la page. La fermer ne débloque rien : le bloc reprend sa place à la fin du texte visible.
  function openModal(root, box, t) {
    var win = el("dialog", { "aria-label": t.headline });
    if (!win.showModal) return;
    var veil = el("div", { class: "veil" });
    var x = el("button", { class: "close", type: "button", "aria-label": t.close }, "\u00d7");
    x.onclick = function () { win.close(); };
    win.addEventListener("close", function () { x.remove(); veil.remove(); root.appendChild(box); win.remove(); });
    root.appendChild(veil);
    root.appendChild(win);
    win.appendChild(box);
    box.appendChild(x);
    // Dans l'aperçu, la fenêtre s'affiche sans prendre le curseur à la personne qui écrit ses textes.
    if (PREVIEW) win.setAttribute("open", ""); else win.showModal();
  }

  // L'e-mail contre quelques articles (infolettre), ou contre celui qu'un abonné offre (gift).
  // La phrase d'accord est toujours affichée avec le bouton.
  function newsletterStep(box, t, gift) {
    box.appendChild(el("h2", null, gift ? t.giftHeadline : t.nlHeadline));
    box.appendChild(el("p", null, gift ? t.giftSub : t.nlSub));
    var f = el("form");
    var inp = el("input", { id: "klubo-nl", type: "email", required: "", autocomplete: "email", maxlength: "120", placeholder: t.email });
    var b = el("button", { class: "btn", type: "submit" }, gift ? t.giftButton : t.nlButton);
    f.appendChild(el("label", { class: "sr", for: "klubo-nl" }, t.email));
    f.appendChild(inp); f.appendChild(b);
    box.appendChild(f);
    var note = el("p", { class: "note" }, t.nlConsent);
    box.appendChild(note);
    var err = el("p", { class: "msg", role: "alert" });
    box.appendChild(err);
    f.onsubmit = function (e) {
      e.preventDefault();
      b.disabled = true;
      err.textContent = "";
      var sent = { site: SITE, email: inp.value.trim(), lang: LANG, page: PAGE + location.search, visitor: getVisitor() };
      if (gift) sent.gift = GIFT;
      post(gift ? "gift/open" : "newsletter", sent).then(function (r) {
        if (gift && r.visitor) history.replaceState(null, "", PAGE + location.search); // l'adresse à repartager n'est plus celle du cadeau
        if (r.__status === 410) return fail(t.giftGone);
        // La page est relue : le serveur du média peut alors envoyer l'article complet.
        if (r.visitor) { setVisitor(r.visitor); location.reload(); return; }
        fail();
      }, function () { fail(); });
    };
    function fail(why) {
      b.disabled = false;
      err.textContent = "";
      err.appendChild(el("span", { class: "err" }, why || t.nlError));
    }
  }

  // Lecture ouverte par un établissement : une ligne discrète, sans toucher à l'article.
  function via(target, cfg, name) {
    var host = el("div", { "data-klubo-via": "" });
    target.parentNode.insertBefore(host, target.nextSibling);
    var root = host.attachShadow ? host.attachShadow({ mode: "open" }) : host;
    root.appendChild(el("style", null, ":host{all:initial;display:block}p{font:14px/1.5 " + cfg.style.font + ";color:#666;text-align:center;margin:20px 0}button{background:none;border:0;padding:0;font:inherit;color:inherit;text-decoration:underline;cursor:pointer}"));
    var p = el("p", null, cfg.t.instVia.replace("{name}", function () { return name; }) + " \u00b7 ");
    var out = el("button", { type: "button" }, cfg.t.logout);
    out.onclick = window.Klubo.logout;
    p.appendChild(out);
    root.appendChild(p);
  }

  // Une ligne sous l'article, dans la police du média. Rend la racine et le paragraphe à remplir.
  function under(target, cfg) {
    var host = el("div", { "data-klubo-gift": "" });
    target.parentNode.insertBefore(host, target.nextSibling);
    var root = host.attachShadow ? host.attachShadow({ mode: "open" }) : host, s = cfg.style;
    root.appendChild(el("style", null, ":host{all:initial;display:block}*{box-sizing:border-box}.g{font:15px/1.5 " + s.font + ";color:" + s.text + ";background:" + s.bg + ";border:1px solid rgb(128 128 128/.35);border-radius:14px;max-width:560px;margin:24px auto;padding:16px 18px;text-align:center}.g.bare{border:0;background:none;padding:0}p{margin:0 0 12px}p:last-child{margin:0}p.s{font-size:13px;opacity:.8;margin-top:12px}" +
      ".btn{background:" + s.accent + ";color:" + s.accentInk + ";border:0;border-radius:" + s.radius + ";padding:13px 22px;font:700 15px/1 " + s.font + ";cursor:pointer;text-decoration:none}.btn[disabled]{opacity:.6;cursor:wait}a{color:inherit;font-weight:700}" +
      ".r{display:flex;flex-wrap:wrap;gap:8px;justify-content:center}input{flex:1 1 200px;min-width:0;padding:11px 12px;border:1px solid #888;border-radius:8px;font:14px " + s.font + ";color:#111;background:#fff}"));
    var box = el("div", { class: "g" });
    root.appendChild(box);
    return box;
  }

  // L'ami lit l'article offert : on lui dit d'où il vient, et où s'abonner.
  function giftNote(target, cfg) {
    var p = el("p", null, cfg.t.giftVia + " ");
    p.appendChild(subscribeLink("", cfg.subscribeUrl, cfg.t.subscribe));
    under(target, cfg).appendChild(p);
  }

  // Abonné : offrir l'article qu'il lit. Le lien n'est créé qu'au clic, et c'est lui qui l'envoie.
  function offerGift(target, cfg) {
    var t = cfg.t, box = under(target, cfg);
    box.className = "g bare";
    var b = el("button", { class: "btn", type: "button" }, t.giftOffer);
    box.appendChild(b);
    var said = el("p", { class: "s", role: "status" });
    b.onclick = function () {
      b.disabled = true;
      post("gift", { site: SITE, token: getToken(), page: PAGE + location.search, lang: LANG }).then(function (r) {
        if (r.gift) return show(r);
        said.textContent = r.text || t.unavailable;
        box.appendChild(said);
        if (r.__status !== 429) b.disabled = false; else b.remove();
      }, function () { b.disabled = false; said.textContent = t.unavailable; box.appendChild(said); });
    };
    function show(r) {
      // Sans les étiquettes de provenance : l'ami vient de son ami, pas de la campagne qui a amené l'abonné.
      var u = new URL(location.href);
      Array.from(u.searchParams.keys()).forEach(function (k) { if (/^(utm_|fbclid$|gclid$)/i.test(k)) u.searchParams.delete(k); });
      u.hash = "klubo-gift=" + r.gift;
      var url = u.toString();
      box.className = "g";
      box.textContent = "";
      box.appendChild(el("p", null, r.text));
      var row = el("div", { class: "r" });
      var inp = el("input", { readonly: "", "aria-label": t.giftLink });
      inp.value = url;
      inp.onfocus = function () { inp.select(); };
      var copy = el("button", { class: "btn", type: "button" }, t.giftCopy);
      copy.onclick = function () {
        function done() { copy.textContent = t.giftCopied; }
        function byHand() { inp.focus(); inp.select(); if (document.execCommand("copy")) done(); }
        if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, byHand); else byHand();
      };
      row.appendChild(inp);
      row.appendChild(copy);
      if (navigator.share) {
        var send = el("button", { class: "btn", type: "button" }, t.giftSend);
        send.onclick = function () { navigator.share({ title: document.title, url: url }).catch(function () { /* partage annulé */ }); };
        row.appendChild(send);
      }
      box.appendChild(row);
      box.appendChild(el("p", { class: "s" }, r.left));
      (navigator.share ? row.lastChild : copy).focus();
    }
  }

  function render(target, cfg, loggedIn, first, ask, institution) {
    var s = cfg.style, t = cfg.t;
    // Paywall strict : si le serveur n'a pas déjà coupé l'article, on ne garde que les premiers paragraphes.
    var keep = keepFor(target, parseInt(target.getAttribute("data-klubo-keep") || cfg.keep || "3", 10));
    if (keep >= 0 && target.children.length > keep) {
      while (target.children.length > keep) target.removeChild(target.lastElementChild);
    }
    // Fondu sur la fin du texte visible, quelle que soit la couleur de fond du site.
    var fade = "linear-gradient(to bottom,#000 calc(100% - 140px),transparent)";
    target.style.webkitMaskImage = fade;
    target.style.maskImage = fade;

    var host = el("div", { "data-klubo-paywall": "" });
    target.parentNode.insertBefore(host, target.nextSibling);
    var root = host.attachShadow ? host.attachShadow({ mode: "open" }) : host;
    var css = el("style", null,
      ":host{all:initial;display:block}" +
      ".locked{font:14px/1.4 " + s.font + ";color:#666;text-align:center;margin:20px 0 22px}" +
      ".box{font-family:" + s.font + ";background:" + s.primary + ";color:" + s.primaryInk + ";border-radius:" + (s.radius === "999px" ? "18px" : s.radius) + ";padding:36px 24px;margin:0 0 32px;text-align:center;box-sizing:border-box}" +
      ".logo{max-height:56px;max-width:240px;margin:0 auto 18px;display:block}" +
      "h2{font-size:26px;line-height:1.25;font-weight:400;margin:0 0 10px}" +
      "p{font-size:16px;line-height:1.5;margin:0 0 22px}" +
      ".btn{display:inline-block;background:" + s.accent + ";color:" + s.accentInk + ";border:0;border-radius:" + s.radius + ";padding:16px 40px;font:700 16px/1 " + s.font + ";letter-spacing:.02em;text-transform:uppercase;text-decoration:none;cursor:pointer}" +
      ".btn[disabled]{opacity:.6;cursor:wait}" +
      ".have{margin-top:20px;font-size:15px}" +
      ".inst{margin-top:14px}" +
      ".link{background:none;border:0;color:inherit;font:700 15px " + s.font + ";cursor:pointer;padding:0;text-decoration:none}.link:hover{text-decoration:underline}" +
      "form{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin-top:16px}" +
      "form .btn{padding:13px 22px;font-size:14px}" +
      "input{flex:1 1 200px;max-width:280px;padding:12px;border:0;border-radius:8px;font:15px " + s.font + ";color:#111;background:#fff}" +
      ".msg{font-size:14px;margin:14px 0 0}.err{display:inline-block;background:#fff;color:#B00020;border-radius:8px;padding:6px 10px}" +
      "dialog{position:fixed;inset:0;margin:auto;width:min(560px,calc(100% - 32px));height:fit-content;max-height:calc(100% - 32px);overflow:auto;border:0;padding:0;background:none;z-index:2147483647}dialog .box{margin:0;padding:48px 28px 36px;position:relative}" +
      "dialog::backdrop{background:none}.veil{position:fixed;inset:0;background:rgb(0 0 0/.6);z-index:2147483646}" +
      ".close{position:absolute;top:6px;right:6px;width:44px;height:44px;border:0;background:none;color:inherit;font:28px/1 sans-serif;cursor:pointer}" +
      ".note{font-size:13px;opacity:.85;margin:14px auto 0;max-width:460px}.msg:empty{display:none}" +
      ".sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}"
    );
    root.appendChild(css);
    root.appendChild(el("p", { class: "locked" }, t.locked));
    var box = el("div", { class: "box", role: "region", "aria-label": t.headline });
    root.appendChild(box);
    if (cfg.layout === "modal" && first) openModal(root, box, t);

    if (s.logo) box.appendChild(el("img", { class: "logo", src: s.logo, alt: cfg.name }));
    if (ask === "gift" || (ask && !loggedIn)) newsletterStep(box, t, ask === "gift");
    else {
      ask = false;
      box.appendChild(el("h2", null, t.headline));
      box.appendChild(el("p", null, institution ? t.instNoAccess.replace("{name}", function () { return institution; }) : loggedIn ? t.noAccess : t.sub));
      box.appendChild(subscribeLink("btn", cfg.subscribeUrl, t.subscribe));
    }
    var zone = el("div", { class: "have" });
    box.appendChild(zone);

    if (loggedIn) {
      var out = el("button", { class: "link", type: "button" }, t.logout);
      out.onclick = window.Klubo.logout;
      zone.appendChild(out);
      return;
    }
    if (ask) {
      zone.appendChild(subscribeLink("link", cfg.subscribeUrl, t.subscribe));
      if (!cfg.login) return;
      zone.appendChild(document.createTextNode(" \u00b7 "));
    } else if (!cfg.login) return;

    zone.appendChild(document.createTextNode(t.haveSubQ + " "));
    var open = el("button", { class: "link", type: "button" }, t.login);
    open.onclick = function () { emailStep("", false); };
    zone.appendChild(open);
    if (cfg.institution) {
      var line = el("div", { class: "inst" }, t.instQ + " ");
      var school = el("button", { class: "link", type: "button" }, t.instLogin);
      school.onclick = function () { emailStep("", true); };
      line.appendChild(school);
      zone.appendChild(line);
    }

    function msg(text, isErr) {
      var p = el("p", { class: "msg" + (isErr ? " err" : ""), role: isErr ? "alert" : "status" }, text);
      zone.appendChild(p);
    }

    // inst : connexion par l'établissement, seuls les textes changent
    function emailStep(prefill, inst) {
      var ask = inst ? t.instEmail : t.email;
      zone.textContent = "";
      var f = el("form");
      var lab = el("label", { class: "sr", for: "klubo-email" }, ask);
      var inp = el("input", { id: "klubo-email", type: "email", required: "", autocomplete: "email", maxlength: "120", placeholder: ask });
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
          if (r.ok) return codeStep(email, inst);
          var old = zone.querySelector(".msg"); if (old) old.remove();
          msg(r.__status === 429 ? t.tooMany : r.__status === 503 ? t.unavailable : ask, true);
        }, function () { b.disabled = false; msg(t.unavailable, true); });
      };
    }

    function codeStep(email, inst) {
      zone.textContent = "";
      msg((inst ? t.instCodeSent : t.codeSent).replace("{email}", function () { return email; }), false);
      var f = el("form");
      var lab = el("label", { class: "sr", for: "klubo-code" }, t.code);
      var inp = el("input", { id: "klubo-code", inputmode: "numeric", autocomplete: "one-time-code", pattern: "[0-9]{6}", maxlength: "6", required: "", placeholder: t.code });
      var b = el("button", { class: "btn", type: "submit" }, t.verify);
      f.appendChild(lab); f.appendChild(inp); f.appendChild(b);
      zone.appendChild(f);
      var other = el("button", { class: "link", type: "button" }, t.otherEmail);
      other.onclick = function () { emailStep(email, inst); };
      zone.appendChild(other);
      inp.focus();
      f.onsubmit = function (e) {
        e.preventDefault();
        b.disabled = true;
        post("verify", { site: SITE, email: email, code: inp.value.trim(), consent: consent === true, page: consent ? PAGE : "" }).then(function (r) {
          if (r.token) { setToken(r.token, r.days || 30); location.reload(); return; }
          b.disabled = false;
          var old = zone.querySelectorAll(".err"); for (var i = 0; i < old.length; i++) old[i].remove();
          msg(r.error === "institution_full" ? t.instFull : t.badCode, true);
        }, function () { b.disabled = false; msg(t.unavailable, true); });
      };
    }
  }
})();
