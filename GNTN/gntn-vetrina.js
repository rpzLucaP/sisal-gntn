/*
 * Vetrina GNTN sulla piattaforma.
 *
 * Una pagina CMS per gioco. Il contenitore dice quale gioco e, se serve,
 * quale sezione (`data-gntn-game="SuperEnalotto"`,
 * `data-gntn-section="QuickPick"`: i nomi delle costanti della libreria
 * Sisal). La pagina carica con <InjectScript> la libreria Sisal e questo
 * file, in qualunque ordine: il modello è in cms-vetrina.html.
 *
 * Alcuni click dentro la vetrina non la fanno navigare: mandano alla pagina
 * `navigation-vetr` con un path (`/superenalotto`) o con un URL esterno (gli
 * store delle app), e aspettano che sia il sito a decidere. Il path si cerca
 * in PAGES: se c'è una pagina del sito per lui la si apre col router,
 * altrimenti la vetrina resta quella montata e ci si va dentro l'iframe.
 *
 * Il file si installa una volta per caricamento del sito, non per pagina:
 * <InjectScript> può non rieseguire uno script che è già in pagina, e la SPA
 * cambia pagina senza ricaricare. Per questo non monta la vetrina quando
 * parte ma quando la trova. Un MutationObserver vede comparire il
 * contenitore, o cambiarne gli attributi se la pagina nuova lo riusa, e un
 * controllo ogni due secondi vede un login o un logout. A ogni occasione si
 * calcola che cosa dovrebbe mostrare l'iframe (gioco, sezione, conto, token,
 * pvd) e lo si rifà solo se è cambiato qualcosa.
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
  // Gli attributi che decidono che cosa mostra l'iframe.
  var ATTRS = [
    'data-gntn-game', 'data-gntn-section', 'data-gntn-background',
    'data-gntn-site-id', 'data-gntn-premium', 'data-gntn-pvd'
  ];
  // I messaggi dell'iframe arrivano dai domini Sisal; dal nostro solo quelli
  // del banco di prova.
  var TRUSTED = /^https:\/\/([a-z0-9-]+\.)*(gntn-pgd\.it|sisal\.it)$/;
  // I parametri che la vetrina aggiunge ai suoi link, e che rimanda indietro
  // con l'URL mappato: conto e token del giocatore compresi.
  var SISAL_PARAMS = [
    'pvd', 'siteId', 'bc', 'conto', 'token', 'premium',
    'sezione', 'tipoApplicazione', 'tipoGioco'
  ];
  // Le pagine del sito, per path della vetrina: il path è quello che arriva
  // con navigation-vetr (la home di un gioco arriva come "/superenalotto"
  // dalle card e come "/vetrina/superenalotto" dalle pagine dei giochi, e
  // qui vale per tutte e due), la pagina è l'URL sul sito. I valori vanno
  // adattati agli URL veri, e una voce senza pagina va tolta: il suo path
  // resta nella vetrina.
  var PAGES = {
    '/superenalotto': '/superenalotto',
    '/sivincetutto': '/sivincetutto',
    '/eurojackpot': '/eurojackpot',
    '/win-for-life-classico': '/win-for-life-classico',
    '/win-for-life-grattacieli': '/win-for-life-grattacieli',
    '/vincicasa': '/vincicasa',
    '/play-your-date': '/play-your-date',
    '/super-win-for-life': '/super-win-for-life',
    '/win-for-italia-team': '/win-for-italia-team'
  };
  var LIB_WAIT = 15000;
  var IDENTITY_POLL = 2000;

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

  /* ── la piattaforma ───────────────────────────────────────────────────── */

  function router() {
    return (window.$olab && window.$olab.$router) || null;
  }

  // Vue Router 4 tiene la route corrente in un ref, il 3 no.
  function query() {
    var r = router();
    var c = r && r.currentRoute;
    if (c && 'value' in c) c = c.value;
    var q = {}, k;
    if (c && c.query) {
      for (k in c.query) if (Object.prototype.hasOwnProperty.call(c.query, k)) q[k] = c.query[k];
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
      return;
    }
    Promise.resolve(r[method](to)).catch(function () {});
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
  // vetrina: PATH, SERVICE_URL, prototype e il resto non passano.
  function isSection(Game, name) {
    if (!name || !/^[A-Za-z]+$/.test(name)) return false;
    var value = Game[name];
    return typeof value === 'string' && /^\/[^\/]/.test(value);
  }

  function sectionOf(Game, el) {
    var given = el.getAttribute('data-gntn-section');
    if (!given || isSection(Game, given)) return given || 'HomePage';
    warnOnce('section:' + given, 'sezione sconosciuta, si apre la home del gioco: ' + given);
    return 'HomePage';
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
    var el = document.getElementById(ID);
    if (!el) {
      g.box = null;
      return;
    }
    if (!window.VetrinaGNTN) {
      waitLib();
      return;
    }
    var w = wanted(el);
    if (!w) return;
    if (el === g.box && w.key === g.key && el.querySelector('iframe')) return;
    render(el, w);
  }

  // Una mutazione del DOM e il controllo dell'identità arrivano spesso
  // insieme: un solo passaggio per tutti.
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

  /* ── i messaggi dell'iframe ───────────────────────────────────────────── */

  // La vetrina chiede di andare da qualche parte e non si muove finché il
  // sito non decide. Un URL esterno si apre in una scheda nuova. Un path con
  // una pagina in PAGES apre quella pagina col router, senza la query della
  // vetrina, dove c'è il token del giocatore. Un path senza pagina resta
  // nella vetrina già montata.
  function go(url) {
    var u;
    try { u = new URL(url, location.href); } catch (e) { return; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return;
    if (u.origin !== location.origin) {
      window.open(u.href, '_blank', 'noopener');
      return;
    }
    var path = u.pathname.replace(/\/+$/, '') || '/';
    var key = path.replace(/^\/vetrina(?=\/)/, '');
    if (Object.prototype.hasOwnProperty.call(PAGES, key)) {
      if (router()) navigate('push', PAGES[key]);
      else location.href = PAGES[key];
      return;
    }
    stay(path, u);
  }

  // Senza una pagina del sito, l'iframe va dove sarebbe andata la vetrina
  // da sola: i suoi link interni sono "/fr" + path, con pvd, siteId, bc,
  // conto e token in query. Questi si rimettono dai valori della pagina,
  // codificati, invece di fidarsi di quelli arrivati col messaggio.
  function stay(path, u) {
    var el = g.box && g.box.isConnected ? g.box : null;
    var f = el && el.querySelector('iframe');
    var V = window.VetrinaGNTN;
    var w = f && V && V.Vetrina && wanted(el);
    if (!w) return;
    var q = new URLSearchParams(u.search);
    for (var i = 0; i < SISAL_PARAMS.length; i++) q.delete(SISAL_PARAMS[i]);
    q.set('pvd', w.pvd);
    if (w.siteId) q.set('siteId', w.siteId);
    if (w.background) q.set('bc', w.background);
    if (w.conto != null) {
      q.set('conto', w.conto);
      q.set('token', w.token);
    }
    var vetrinaPath = /^\/fr(\/|$)/.test(path) ? path : '/fr' + path;
    f.src = location.protocol + V.Vetrina.SERVICE_URL + vetrinaPath + '?' + q.toString() + u.hash;
  }

  // Il login si apre aggiungendo `modal` alla query che c'è già.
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
  new MutationObserver(function (records) {
    var el = document.getElementById(ID);
    if (el !== g.box || (el && !el.querySelector('iframe'))) {
      schedule();
      return;
    }
    for (var i = 0; i < records.length; i++) {
      if (records[i].type === 'attributes' && records[i].target === el) {
        schedule();
        return;
      }
    }
  }).observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ATTRS
  });
  setInterval(function () {
    if (g.box && g.box.isConnected) schedule();
  }, IDENTITY_POLL);
  schedule();
})();
