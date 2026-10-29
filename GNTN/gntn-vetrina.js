/*
 * Vetrina GNTN sulla piattaforma.
 *
 * Una pagina CMS per gioco. Il contenitore dice quale gioco
 * (`data-gntn-game="SuperEnalotto"`), la query dice quale sezione
 * (`?sezione=QuickPick`, il nome di una costante della libreria Sisal). La
 * pagina carica con <InjectScript> la libreria Sisal e questo file, in
 * qualunque ordine: il modello è in cms-vetrina.html.
 *
 * Il file si installa una volta per caricamento del sito, non per pagina:
 * <InjectScript> può non rieseguire uno script che è già in pagina, e la SPA
 * cambia pagina senza ricaricare. Per questo non monta la vetrina quando
 * parte ma quando la trova. Un MutationObserver vede comparire il
 * contenitore, il router dice quando cambia la query, un controllo ogni due
 * secondi vede un login o un logout. A ogni occasione si calcola che cosa
 * dovrebbe mostrare l'iframe (gioco, sezione, conto, token, pvd) e lo si
 * rifà solo se è cambiato qualcosa.
 *
 * Della libreria (versione 5.5) contano tre cose che il PDF non dice: le
 * sezioni sono path della vetrina (`/fr/vetrina/superenalotto/quick-pick`),
 * l'iframe viene aggiunto al contenitore e non sostituito, e conto e token
 * finiscono nel suo URL così come sono, quindi qui si codificano prima.
 */
(function () {
  'use strict';

  var PVD = 'RM0722';
  var ID = 'gntn-vet-container';
  var PARAM = 'sezione';
  // I messaggi dell'iframe arrivano dai domini Sisal; il framehelper è
  // servito dal nostro.
  var TRUSTED = /^https:\/\/([a-z0-9-]+\.)*(gntn-pgd\.it|sisal\.it)$/;
  var LIB_WAIT = 15000;
  var IDENTITY_POLL = 2000;
  // Quanto si lascia al CMS per sostituire il contenitore dopo un cambio di
  // pagina, prima di concludere che la pagina nuova riusa quello vecchio.
  var PAGE_SWAP = 500;

  var g = window.__gntnVetrina = window.__gntnVetrina || {};

  // Rieseguito da un'altra pagina: è già tutto installato, basta guardare.
  if (g.installed) {
    if (g.schedule) g.schedule();
    return;
  }
  g.installed = true;

  var warned = {};

  function warnOnce(key, text) {
    if (warned[key]) return;
    warned[key] = true;
    console.warn('[gntn] ' + text);
  }

  function has(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function first(value) {
    return Array.isArray(value) ? value[0] : value;
  }

  /* ── la piattaforma ───────────────────────────────────────────────────── */

  function router() {
    return (window.$olab && window.$olab.$router) || null;
  }

  // Vue Router 4 tiene la route corrente in un ref, il 3 no.
  function currentRoute() {
    var r = router();
    var c = r && r.currentRoute;
    if (c && 'value' in c) c = c.value;
    return c || null;
  }

  function routePath() {
    var c = currentRoute();
    return c ? c.path : location.pathname;
  }

  function query() {
    var c = currentRoute(), q = {}, k;
    if (c && c.query) {
      for (k in c.query) if (has(c.query, k)) q[k] = first(c.query[k]);
    } else {
      new URLSearchParams(location.search).forEach(function (v, key) { q[key] = v; });
    }
    return q;
  }

  // Un push verso la route in cui si è già il router lo rifiuta: non è un
  // errore, e non deve finire in console come promessa non gestita.
  function navigate(method, to) {
    var r = router();
    if (!r) {
      warnOnce('router', 'nessun $olab.$router: navigazione ignorata');
      return Promise.resolve();
    }
    return Promise.resolve(r[method](to)).catch(function () {});
  }

  // Conto e token solo con una sessione viva: senza, la vetrina è pubblica.
  // `isTimedOut` vale come sloggato: il token c'è ancora, la sessione no.
  function player() {
    var u = window.$olab && window.$olab.user;
    var acc = u && u.authInfo && u.authInfo.account;
    var live = u && (u.isAuthenticated || u.isLogged) && !u.isTimedOut;
    if (!live || !u.token || !acc || !acc.accountCode) return { conto: null, token: null };
    return { conto: String(acc.accountCode), token: String(u.token) };
  }

  /* ── che cosa mostrare ────────────────────────────────────────────────── */

  // Una sezione è una costante della libreria che vale un path della
  // vetrina: PATH, SERVICE_URL, prototype e il resto non passano, e un nome
  // scritto a mano nell'URL non può portare l'iframe fuori dalla vetrina.
  function isSection(Game, name) {
    if (!name || !/^[A-Za-z]+$/.test(name)) return false;
    var value = Game[name];
    return typeof value === 'string' && /^\/[^\/]/.test(value);
  }

  function sectionOf(Game, el) {
    var asked = query()[PARAM];
    if (isSection(Game, asked)) return asked;
    if (asked) warnOnce('section:' + asked, 'sezione sconosciuta, si apre la home del gioco: ' + asked);
    var given = el.getAttribute('data-gntn-section');
    return isSection(Game, given) ? given : 'HomePage';
  }

  function wanted(el) {
    var V = window.VetrinaGNTN;
    var name = el.getAttribute('data-gntn-game') || 'Vetrina';
    var Game = /^[A-Za-z]+$/.test(name) ? V[name] : null;
    if (typeof Game !== 'function' || !Game.prototype ||
        typeof Game.prototype.showGameContent !== 'function') {
      warnOnce('game:' + name, 'gioco sconosciuto: ' + name);
      return null;
    }
    var section = sectionOf(Game, el);
    var colors = V.Vetrina || {};
    var p = player();
    var w = {
      Game: Game,
      conto: p.conto,
      token: p.token,
      pvd: el.getAttribute('data-gntn-pvd') || PVD,
      path: Game[section],
      background: el.getAttribute('data-gntn-background') === 'light'
        ? colors.BackGroundLight
        : colors.BackGroundDark,
      siteId: el.getAttribute('data-gntn-site-id'),
      premium: el.getAttribute('data-gntn-premium')
    };
    w.key = [name, section, w.conto, w.token, w.pvd, w.background, w.siteId, w.premium].join('|');
    return w;
  }

  function render(el, w) {
    g.box = el;
    g.key = w.key;
    g.path = routePath();
    el.innerHTML = '';
    new w.Game(ID).showGameContent(
      w.conto == null ? null : encodeURIComponent(w.conto),
      w.token == null ? null : encodeURIComponent(w.token),
      w.pvd,
      w.path,
      w.background,
      w.siteId ? Number(w.siteId) : undefined,
      w.premium || undefined
    );
  }

  function sync() {
    hookRouter();
    if (g.restoring) return;
    var el = document.getElementById(ID);
    if (!el) {
      g.box = null;
      return;
    }
    if (!window.VetrinaGNTN) {
      waitLib();
      return;
    }
    // La route è cambiata ma il contenitore è ancora quello di prima: il CMS
    // non ha ancora montato la pagina nuova, e rifare l'iframe adesso
    // ricaricherebbe la vetrina vecchia. Se dopo PAGE_SWAP è ancora lì, la
    // pagina nuova lo ha riusato e lo si aggiorna.
    if (el === g.box && routePath() !== g.path) {
      if (!g.swap) {
        g.swap = setTimeout(function () {
          g.swap = 0;
          if (document.getElementById(ID) === g.box) g.path = routePath();
          schedule();
        }, PAGE_SWAP);
      }
      return;
    }
    var w = wanted(el);
    if (!w) return;
    if (el === g.box && w.key === g.key && el.querySelector('iframe')) return;
    render(el, w);
  }

  // Un cambio di route, una mutazione del DOM e il controllo dell'identità
  // arrivano spesso insieme: un solo passaggio per tutti.
  function schedule() {
    if (g.timer) return;
    g.timer = setTimeout(function () {
      g.timer = 0;
      sync();
    }, 30);
  }
  g.schedule = schedule;

  // L'ordine fra la libreria Sisal e questo file non è garantito.
  function waitLib() {
    if (g.waiting) return;
    g.waiting = true;
    var started = Date.now();
    (function poll() {
      if (window.VetrinaGNTN) {
        g.waiting = false;
        schedule();
      } else if (Date.now() - started > LIB_WAIT) {
        g.waiting = false;
        warnOnce('lib', 'libreria Sisal non caricata: VetrinaGNTN non c\'è');
      } else {
        setTimeout(poll, 100);
      }
    })();
  }

  /* ── il router ────────────────────────────────────────────────────────── */

  function hookRouter() {
    var r = router();
    if (g.hooked || !r || typeof r.afterEach !== 'function') return;
    g.hooked = true;
    r.afterEach(function (to, from, failure) {
      if (failure) return;
      if (!keepSection(to, from)) schedule();
    });
  }

  // La piattaforma apre e chiude le sue modali riscrivendo tutta la query
  // (`?modal=login`): la sezione andrebbe persa, e dopo il login il giocatore
  // si ritroverebbe sulla home del gioco. Se un cambio di route sulla stessa
  // pagina tocca `modal` e perde la sezione, la si rimette, senza ricaricare
  // l'iframe.
  function keepSection(to, from) {
    if (!g.box || !g.box.isConnected || !to || !from || to.path !== from.path) return false;
    var tq = to.query || {}, fq = from.query || {};
    var lost = first(fq[PARAM]);
    if (!lost || first(tq[PARAM]) || !(tq.modal || fq.modal)) return false;
    var q = {}, k;
    for (k in tq) if (has(tq, k)) q[k] = tq[k];
    q[PARAM] = lost;
    g.restoring = true;
    navigate('replace', { query: q }).then(function () {
      g.restoring = false;
      schedule();
    });
    return true;
  }

  /* ── i messaggi dell'iframe ───────────────────────────────────────────── */

  // Il framehelper chiede una pagina del sito: la apre il router, non il
  // browser. Fuori dal sito non si va.
  function go(url) {
    var u;
    try { u = new URL(url, location.href); } catch (e) { return; }
    if (u.origin !== location.origin) return;
    var path = u.pathname + u.search + u.hash;
    if (router()) navigate('push', path);
    else location.href = path;
  }

  // Il login si apre aggiungendo `modal` alla query, senza buttare la sezione.
  function openLogin() {
    var q = query();
    q.modal = 'login';
    navigate('push', { query: q });
  }

  function onMessage(e) {
    if (e.origin !== location.origin && !TRUSTED.test(e.origin)) return;
    var d = e.data;
    var el = g.box && g.box.isConnected ? g.box : null;

    if (d && d.iFrameHeight && el) {
      var f = el.querySelector('iframe');
      if (f) {
        f.style.display = 'block';
        f.style.height = d.iFrameHeight + 'px';
      }
    }

    if (typeof d === 'string') {
      try { d = JSON.parse(d); } catch (err) { return; }
      if (d && d.code === 'navigation-vetr' && d.value) go(d.value);
      return;
    }

    if (!d || d.esito !== '0') return;
    var op = d.tipoOperazione, msg = d.message;
    if (op === '13') {
      openLogin();
    } else if (op === '12' && msg && /^https?:\/\//.test(msg.id_view)) {
      window.open(msg.id_view, '_blank', 'noopener');
    } else if (op === '16' && typeof window.pushToAnalytics === 'function') {
      window.pushToAnalytics(msg, false);
    }
  }

  /* ── installazione, una volta per caricamento del sito ────────────────── */

  window.addEventListener('message', onMessage);
  window.addEventListener('popstate', schedule);
  new MutationObserver(function () {
    var el = document.getElementById(ID);
    if (el !== g.box || (el && !el.querySelector('iframe'))) schedule();
  }).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(function () {
    if (g.box && g.box.isConnected) schedule();
  }, IDENTITY_POLL);
  schedule();
})();
