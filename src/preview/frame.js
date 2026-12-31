/* eslint-disable @typescript-eslint/no-unused-expressions -- expression appelée par src/lib/paywall-preview.ts */
(function (opts) {
  "use strict";
  // S'exécute dans le cadre isolé de l'aperçu : remet la page copiée en état, trouve le texte de l'article,
  // puis lance le vrai paywall.js dessus. Lu et inséré par src/lib/paywall-preview.ts.
  function tell(msg) {
    msg.from = "klubo-preview";
    parent.postMessage(msg, "*");
  }
  function each(sel, fn) { Array.prototype.forEach.call(document.querySelectorAll(sel), fn); }

  // Sans ses scripts, la page n'affiche ni ses images différées, ni ses feuilles de style chargées après coup.
  function revive() {
    each("img,source", function (n) {
      ["data-src", "data-lazy-src", "data-original"].some(function (a) { var v = n.getAttribute(a); if (v && n.tagName === "IMG") n.src = v; return v; });
      ["data-srcset", "data-lazy-srcset"].some(function (a) { var v = n.getAttribute(a); if (v) n.srcset = v; return v; });
    });
    each('link[rel~="preload"][as="style"]', function (n) { n.rel = "stylesheet"; });
    each('link[rel~="stylesheet"][media="print"][onload]', function (n) { n.media = "all"; });
    each("noscript", function (n) {
      var d = new DOMParser().parseFromString(n.textContent, "text/html");
      Array.prototype.forEach.call(d.querySelectorAll('link[rel~="stylesheet"],style'), function (l) { document.head.appendChild(document.importNode(l, true)); });
    });
    var css = document.createElement("style");
    // Aperçu à regarder, pas à utiliser : on défile, mais rien n'est cliquable.
    css.textContent = "html,body{opacity:1!important;visibility:visible!important;animation:none!important;height:auto!important;position:static!important}html{overflow:hidden auto!important}body{overflow:visible!important}html *{pointer-events:none!important}iframe,ins.adsbygoogle{display:none!important}";
    document.head.appendChild(css);
    each("a[href]", function (a) { a.removeAttribute("href"); });
    each("input,button,select,textarea", function (n) { n.tabIndex = -1; });
  }

  // « Voir comme un lecteur » (page /reader) : les boutons du paywall marchent. Ils font avancer la visite, sans aucun appel à Klubo.
  function walk(config) {
    var css = document.createElement("style");
    css.textContent = "html [data-klubo-paywall]{pointer-events:auto!important}";
    document.head.appendChild(css);
    config.answer = function (path) {
      if (path === "code") return { ok: true };
      tell({ go: "read" });
      return new Promise(function () {}); // la visite change d'étape : rien d'autre à dessiner
    };
    document.addEventListener("click", function (e) {
      if (!e.composedPath().some(function (n) { return n.tagName === "A"; })) return;
      e.preventDefault();
      e.stopPropagation();
      tell({ go: "offers" });
    }, true);
  }

  // Bandeaux de cookies et fenêtres posés par-dessus la page (l'en-tête du site, moins haut, reste).
  function clearOverlays() {
    each("body *", function (n) {
      if (n.hasAttribute("data-klubo-paywall") || getComputedStyle(n).position !== "fixed") return;
      var r = n.getBoundingClientRect();
      if (r.height > innerHeight * 0.3 || (r.height && r.bottom > innerHeight - 5 && r.top > innerHeight * 0.4)) n.style.setProperty("display", "none", "important");
    });
  }

  function textOf(p) { var s = p.textContent.trim(); return s.length > 40 ? s.length : 0; }

  // L'élément dont les paragraphes directs portent le plus de texte.
  function findBody() {
    var ready = document.querySelector("[data-klubo-locked]");
    if (ready) return ready;
    var best = null, most = 0, seen = new Map();
    each("p", function (p) {
      if (p.closest("footer,aside,nav,form,dialog,[role=dialog],[class*=comment],[id*=comment],[class*=cookie],[id*=cookie],[class*=consent],[id*=consent]")) return;
      var n = (seen.get(p.parentElement) || 0) + textOf(p);
      seen.set(p.parentElement, n);
    });
    seen.forEach(function (n, el) {
      if (el.closest('[itemprop~="articleBody"],article,main')) n *= 1.5;
      if (n > most) { most = n; best = el; }
    });
    if (!best || most < 200) return null;
    return best === document.body ? wrapInside(best) : best;
  }
  function wrapInside(el) {
    var d = document.createElement("div");
    while (el.firstChild) d.appendChild(el.firstChild);
    el.appendChild(d);
    return d;
  }
  // Le bloc se place juste après l'article : dans une mise en page en colonnes, il irait à côté. On le met alors à l'intérieur.
  // À refaire une fois les feuilles de style chargées, qui seules disent s'il y a des colonnes.
  function settle() {
    var box = document.querySelector("[data-klubo-paywall]");
    if (!box || !box.previousElementSibling || !/flex|grid/.test(getComputedStyle(box.parentElement).display)) return;
    var inner = wrapInside(body);
    inner.style.webkitMaskImage = inner.style.maskImage = body.style.maskImage || body.style.webkitMaskImage;
    body.style.webkitMaskImage = body.style.maskImage = "none";
    body.appendChild(box);
  }

  // Affiche le paywall sur l'article d'origine : au chargement, puis à chaque réglage changé dans Klubo.
  var body, original;
  function draw(config) {
    each("[data-klubo-paywall]", function (n) { n.remove(); });
    body.replaceChildren.apply(body, original.map(function (n) { return n.cloneNode(true); }));
    window.__kluboPaywall = false;
    window.__kluboPreview = config;
    var s = document.createElement("script");
    s.nonce = opts.nonce;
    s.setAttribute("data-site", "preview");
    s.setAttribute("data-lang", opts.lang);
    s.textContent = opts.paywall;
    document.head.appendChild(s);
    s.remove();
    // Le bloc est dessiné juste après, dans une promesse.
    return new Promise(function (ok) { setTimeout(function () { settle(); show(); ok(); }, 30); });
  }

  var moved = false;
  ["wheel", "touchstart", "keydown"].forEach(function (e) { addEventListener(e, function () { moved = true; }, { passive: true }); });
  function show() {
    var box = document.querySelector("[data-klubo-paywall]");
    if (!box || moved) return;
    // Pas de scrollIntoView : il ferait aussi défiler la page Klubo autour du cadre.
    var r = box.getBoundingClientRect();
    // Site d'exemple : bloc en bas de l'écran, pour voir le plus de page possible au-dessus.
    var gap = innerHeight - r.height;
    scrollTo({ top: scrollY + r.top - Math.max(80, opts.demo ? gap - 24 : gap / 2), behavior: "instant" });
  }

  document.addEventListener("DOMContentLoaded", function () {
    revive();
    body = findBody();
    if (!body) return tell({ issue: "noArticle", url: opts.url });
    body.setAttribute("data-klubo-locked", "");
    original = Array.prototype.slice.call(body.childNodes);
    if (opts.config.walk === "read") return; // article ouvert : aucun paywall
    if (opts.config.walk) walk(opts.config);
    var title = document.querySelector('meta[property="og:title"]');
    draw(opts.config).then(function () {
      clearOverlays();
      tell({ ok: true, demo: !!opts.demo, url: opts.url, title: ((title && title.content) || document.title || "").trim().slice(0, 160) });
    });
    addEventListener("message", function (e) {
      if (e.source !== parent || !e.data || e.data.from !== "klubo-app") return;
      var d = e.data;
      draw(Object.assign({}, opts.config, { keep: d.keep, layout: d.layout, ask: d.ask, t: Object.assign({}, opts.config.t, d.t) }));
    });
    addEventListener("load", function () { settle(); clearOverlays(); show(); });
    addEventListener("resize", show); // passage ordinateur / téléphone
  });
})
