/*
 * Vetrina GNTN sulla piattaforma.
 *
 * Una pagina CMS per gioco. Il contenitore dice quale gioco e, se serve,
 * quale sezione (`data-gntn-game="SuperEnalotto"`,
 * `data-gntn-section="QuickPick"`: i nomi delle costanti della libreria
 * Sisal). La pagina carica con <InjectScript> la libreria Sisal e questo
 * file, in qualunque ordine: il modello è in cms-vetrina.html.
 *
 * Un click dentro la vetrina che porta a un gioco con una pagina in PAGES
 * apre quella pagina. Per RM0722 Sisal non ha una mappa, quindi la vetrina
 * naviga da sola dentro l'iframe e l'unica traccia che arriva è l'evento di
 * analytics del click (`analytic-click-vetr`, con il link in
 * `click_detail`): è quello che si segue. Con una mappa arriverebbe invece
 * `navigation-vetr`, e la vetrina aspetterebbe il sito: anche quello si
 * cerca in PAGES, e un path senza pagina si apre nell'iframe già montato.
 *
 * Alla fine dell'animazione WinBox di una giocata SuperEnalotto la vetrina
 * manda tipoOperazione 36: qui diventa l'evento `gntn-winbox-end` sul window,
 * per la finestra di cross-selling che Sisal lascia al sito.
 *
 * Conto e token del giocatore: il conto è l'accountCode della piattaforma, il
 * token non è quello della piattaforma ma la sessione di gioco che apre il
 * nostro servizio di integrazione con Sisal, all'indirizzo API o a quello
 * del contenitore (data-gntn-api): POST session, con userId = idAccount e
 * l'accountCode nel body e il token della piattaforma ($olab.user.token) in
 * Authorization: Bearer. Se ne apre una per login, e si chiude (POST
 * session/logout) quando il giocatore esce, scade o cambia. Finché si apre la
 * vetrina aspetta; se non si apre è pubblica, e si riprova dopo un po'.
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
  // Il servizio che apre e chiude la sessione di gioco: il suo sessionId è il
  // token che va alla vetrina: il gateway pubblico ('https://<host>/api/v1/');
  // il contenitore lo cambia con data-gntn-api. Vuoto, e senza l'attributo,
  // la vetrina sarebbe sempre pubblica.
  var API = 'https://ca-api-sisal-gateway.bravestone-02de204e.italynorth.azurecontainerapps.io/api/v1/';
  var ID = 'gntn-vet-container';
  // Gli attributi che decidono che cosa mostra l'iframe, e come.
  var ATTRS = [
    'data-gntn-game', 'data-gntn-section', 'data-gntn-background',
    'data-gntn-site-id', 'data-gntn-premium', 'data-gntn-pvd',
    'data-gntn-min-height', 'data-gntn-api'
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
  // qui vale per tutte e due), la pagina è l'URL sul sito. Una voce senza
  // pagina va tolta: il suo path resta nella vetrina. Il Classico di Win for
  // Life nella vetrina è win-for-life-classico, sul CMS win-for-life.html.
  // Grattacieli non c'è più: Sisal l'ha tolto (specifiche 2.8).
  var PAGES = {
    '/superenalotto': '/other/sisal/superenalotto.html',
    '/sivincetutto': '/other/sisal/sivincetutto.html',
    '/eurojackpot': '/other/sisal/eurojackpot.html',
    '/win-for-life-classico': '/other/sisal/win-for-life.html',
    '/vincicasa': '/other/sisal/vincicasa.html',
    '/play-your-date': '/other/sisal/play-your-date.html',
    '/super-win-for-life': '/other/sisal/super-win-for-life.html',
    '/win-for-italia-team': '/other/sisal/win-for-italia-team.html'
  };
  var LIB_WAIT = 15000;
  var IDENTITY_POLL = 2000;
  // La sessione di gioco: quanto si aspetta il servizio e, dopo un errore,
  // quanto prima di riprovare (intanto la vetrina è pubblica).
  var SESSION_TIMEOUT = 10000;
  var SESSION_RETRY = 30000;
  // L'evento sul window con cui si dice alla piattaforma che è finita
  // l'animazione WinBox (tipoOperazione 36).
  var WINBOX_END = 'gntn-winbox-end';

  var VERSION = '1.0.6';

  var g = window.__gntnVetrina = window.__gntnVetrina || {};

  // Rieseguito da un'altra pagina: è già tutto installato, basta guardare.
  // Una versione nuova pubblicata mentre la SPA ha in memoria la vecchia non
  // la sostituisce: lo si dice, perché senza un ricaricamento non cambia
  // niente.
  if (g.installed) {
    if (g.version !== VERSION) {
      console.warn('[gntn] è attiva la versione ' + (g.version || 'precedente') +
        ' di sisal-gntn.js: ricaricare la pagina per usare la ' + VERSION);
    }
    if (g.schedule) g.schedule();
    return;
  }
  g.installed = true;
  g.version = VERSION;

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
  function currentRoute() {
    var r = router();
    var c = r && r.currentRoute;
    if (c && 'value' in c) c = c.value;
    return c || null;
  }

  function query() {
    var c = currentRoute();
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

  /* ── il giocatore e la sessione di gioco ──────────────────────────────── */

  // Il giocatore della piattaforma, solo con una sessione viva: `isTimedOut`
  // vale come sloggato (il token c'è ancora, la sessione no). La chiave è il
  // giocatore e non il token della piattaforma: se la piattaforma lo rinnova
  // la sessione di gioco resta, e la vetrina non si ricarica a metà giocata.
  // `token` e' quello della piattaforma: serve solo per aprire la sessione.
  function identity() {
    var u = window.$olab && window.$olab.user;
    var acc = u && u.authInfo && u.authInfo.account;
    var live = u && (u.isAuthenticated || u.isLogged) && !u.isTimedOut;
    if (!live || !u.token || !acc || !acc.accountCode ||
        acc.idAccount == null || acc.idAccount === '') return null;
    // Il servizio vuole userId numerico: "123" diventa 123.
    var id = acc.idAccount;
    if (typeof id === 'string' && /^\d+$/.test(id)) id = Number(id);
    return {
      key: [acc.idAccount, acc.accountCode].join('|'),
      userId: id,
      accountCode: String(acc.accountCode),
      token: String(u.token)
    };
  }

  // L'indirizzo del servizio della sessione di gioco: quello del contenitore
  // (data-gntn-api) o API, sempre https e con la barra finale, perché i path
  // si aggiungono in coda. Senza nessuno dei due la vetrina è pubblica, e con
  // un giocatore loggato lo si dice.
  function apiOf(el) {
    var given = (el.getAttribute('data-gntn-api') || '').trim() || API;
    if (!given) {
      if (identity()) warnOnce('api', 'manca l\'indirizzo del servizio della sessione di gioco (API in sisal-gntn.js): la vetrina resta pubblica');
      return null;
    }
    var u = null;
    try { u = new URL(given); } catch (e) {}
    if (u && u.protocol === 'https:') return u.href.replace(/\/?$/, '/');
    warnOnce('api:' + given, 'indirizzo del servizio di sessione non valido: ' + given);
    return null;
  }

  // Una POST JSON al servizio, con un tempo massimo. Un esito che non è 2xx
  // diventa un errore col message del servizio, se c'è.
  // Con `bearer` la richiesta porta Authorization: Bearer <bearer>.
  function post(url, body, bearer) {
    var ctl = window.AbortController ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, SESSION_TIMEOUT) : 0;
    var headers = { 'Content-Type': 'application/json' };
    if (bearer) headers.Authorization = 'Bearer ' + bearer;
    return fetch(url, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(body),
      signal: ctl ? ctl.signal : undefined
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (b) {
        if (!r.ok) throw new Error((b && b.message) || 'HTTP ' + r.status);
        return b;
      });
    }).then(function (b) {
      clearTimeout(timer);
      return b;
    }, function (e) {
      clearTimeout(timer);
      throw e;
    });
  }

  // POST session con userId = idAccount e il conto, e il token della
  // piattaforma in Authorization (letto adesso, perche' la piattaforma puo'
  // averlo rinnovato): risponde { data: { sessionId } }, e il sessionId e' il
  // token per Sisal. Se intanto il giocatore e' cambiato, la sessione appena
  // aperta si richiude subito.
  function openSession(s) {
    var who = identity();
    if (!who || who.key !== s.key) return;
    s.pending = true;
    post(s.api + 'session', { userId: s.userId, accountCode: s.accountCode }, who.token)
      .then(function (b) {
        var id = b && b.data && b.data.sessionId;
        if (!id) throw new Error('risposta senza sessionId');
        s.token = String(id);
      })
      .catch(function (e) {
        s.failedAt = Date.now();
        console.warn('[gntn] sessione di gioco non aperta, la vetrina resta pubblica: ' + e.message);
      })
      .then(function () {
        s.pending = false;
        if (g.session === s) schedule();
        else closeSession(s);
      });
  }

  // POST session/logout. Il servizio risponde allo stesso modo che la
  // sessione ci sia o no, e un errore non cambia niente per la pagina.
  function closeSession(s) {
    if (!s.token) return;
    var token = s.token;
    s.token = null;
    post(s.api + 'session/logout', { accountCode: s.accountCode, token: token })
      .catch(function (e) { console.warn('[gntn] sessione di gioco non chiusa: ' + e.message); });
  }

  // La sessione di gioco del giocatore di adesso. Se il giocatore è uscito,
  // scaduto o cambiato, o è cambiato il servizio, quella di prima si chiude;
  // se non c'è se ne apre una, ma dopo un errore solo passato SESSION_RETRY.
  // Senza `api` (nessun contenitore) si guarda solo se chiudere.
  function currentSession(api) {
    var who = identity();
    var s = g.session;
    if (s && (!who || s.key !== who.key || (api && s.api !== api))) {
      closeSession(s);
      s = g.session = null;
    }
    if (!who || !api) return null;
    if (!s) {
      s = g.session = {
        key: who.key, api: api, userId: who.userId, accountCode: who.accountCode,
        token: null, pending: false, failedAt: 0
      };
    }
    if (!s.token && !s.pending && Date.now() - s.failedAt >= SESSION_RETRY) openSession(s);
    return s;
  }

  // Conto e token per la vetrina: con la sessione di gioco aperta il conto e
  // il suo sessionId, senza nulli e la vetrina è pubblica. `pending`: la
  // sessione si sta aprendo, e la vetrina aspetta invece di mostrarsi
  // pubblica per un attimo.
  function player(api) {
    var s = currentSession(api);
    if (s && s.token) return { conto: s.accountCode, token: s.token };
    return { conto: null, token: null, pending: !!(s && s.pending) };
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

  // L'altezza minima dell'iframe: un numero di pixel ("600") o una lunghezza
  // CSS ("600px", "70vh"). La libreria non dà altezza all'iframe, che resta
  // a 150 px finché la vetrina non manda la sua: questa tiene il posto prima,
  // e vale anche dopo se la vetrina ne chiede meno. Senza, o se non è valida,
  // resta il min-height della libreria.
  function minHeightOf(el) {
    var given = (el.getAttribute('data-gntn-min-height') || '').trim();
    if (!given) return null;
    var value = /^\d+(\.\d+)?$/.test(given) ? given + 'px' : given;
    if (window.CSS && CSS.supports && CSS.supports('min-height', value)) return value;
    warnOnce('min-height:' + given, 'altezza minima non valida, ignorata: ' + given);
    return null;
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
    var p = player(apiOf(el));
    if (p.pending) return { pending: true };
    var section = sectionOf(Game, el);
    var colors = V.Vetrina || {};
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
      premium: el.getAttribute('data-gntn-premium'),
      minHeight: minHeightOf(el)
    };
    w.key = [name, section, w.conto, w.token, w.pvd, w.background, w.siteId, w.premium,
      w.minHeight].join('|');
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
    // Il contenitore c'è, quindi la libreria ha già aggiunto l'iframe.
    var f = w.minHeight && el.querySelector('iframe');
    if (f) f.style.minHeight = w.minHeight;
  }

  function sync() {
    var el = document.getElementById(ID);
    if (!el) {
      g.box = null;
      currentSession(null);
      return;
    }
    if (!window.VetrinaGNTN) {
      waitLib();
      return;
    }
    // Con la sessione che si sta aprendo l'iframe resta com'è: si rifà
    // quando arriva il token.
    var w = wanted(el);
    if (!w || w.pending) return;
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
    var page = pageFor(path);
    if (page) openPage(page);
    else stay(path, u);
  }

  // La pagina del sito per un path della vetrina, o null.
  function pageFor(path) {
    var key = (path.replace(/\/+$/, '') || '/').replace(/^\/vetrina(?=\/)/, '');
    return Object.prototype.hasOwnProperty.call(PAGES, key) ? PAGES[key] : null;
  }

  // Senza la mappa di Sisal la vetrina naviga da sola, e del click arriva
  // solo l'evento di analytics. Di solito il link è in click_detail
  // ("/fr/superenalotto"); le card "Gioca anche a" non lo mandano e mettono
  // in cta_label il fornitore della card ("eurojackpot", "vinci-casa",
  // "si-vince-tutto", e nel codice Sisal anche "playYourDate"), che si
  // cerca in PAGES così com'è, con i trattini al posto delle maiuscole e
  // senza trattini. Se il gioco ha una pagina si apre la pagina, altrimenti
  // la vetrina va avanti da sola. Nell'ultima estrazione e nei banner
  // click_detail è il nome del gioco e non un link: quelli restano nella
  // vetrina, come i blocchi che navigano senza mandare niente ("CASE VINTE"
  // nell'hub). È un messaggio di analytics, non un contratto: se Sisal lo
  // cambia la pagina smette di cambiare, e la vetrina continua a funzionare
  // come prima.
  function followClick(v) {
    var detail = v.click_detail, page = null;
    if (typeof detail === 'string' && detail.charAt(0) === '/') {
      page = pageFor(detail.split(/[?#]/)[0].replace(/^\/fr(?=\/)/, ''));
    } else if (detail === undefined && typeof v.cta_label === 'string' &&
        /^[A-Za-z0-9-]+$/.test(v.cta_label)) {
      var name = v.cta_label.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
      page = pageFor('/' + name) || pageFor('/' + name.replace(/-/g, ''));
    }
    if (page) openPage(page);
  }

  // Una pagina che il router conosce la apre lui, senza ricaricare il sito;
  // una che non conosce (un file .html fuori dalla SPA) la apre il browser,
  // perché il router la mostrerebbe come pagina inesistente. La pagina in
  // cui si è già non si riapre: il link è alla home del gioco che si sta
  // guardando, e la vetrina ci va da sola.
  function openPage(url) {
    var target;
    try { target = new URL(url, location.href); } catch (e) { return; }
    var c = currentRoute();
    if (target.pathname === (c ? c.path : location.pathname)) return;
    var r = router();
    if (r && routable(r, url)) navigate('push', url);
    else location.href = url;
  }

  // Vue Router 4 dà `matched` sulla route risolta, il 3 su `route`. Un router
  // senza resolve si prende in parola.
  function routable(r, url) {
    if (typeof r.resolve !== 'function') return true;
    try {
      var res = r.resolve(url);
      var matched = res && (res.matched || (res.route && res.route.matched));
      return !!(matched && matched.length);
    } catch (e) {
      return false;
    }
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
    if (!w || w.pending) return;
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

  // Finita l'animazione WinBox di una giocata SuperEnalotto, la vetrina
  // manda tipoOperazione 36 (specifiche 2.6). Conferma solo la convalida: la
  // finestra di cross-selling e i suoi redirect li lascia al sito. Qui si
  // passa la notizia alla piattaforma con l'evento WINBOX_END sul window, col
  // message di Sisal in `detail` (nel codice Sisal ci si legge il tipo di
  // giocata in tipologia_giocata, tipo_giocata o event). Senza chi lo ascolta
  // non succede niente.
  function winboxEnd(msg) {
    window.dispatchEvent(new CustomEvent(WINBOX_END, { detail: msg == null ? null : msg }));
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
      if (!d || !d.value) return;
      if (d.code === 'navigation-vetr') go(d.value);
      else if (d.code === 'analytic-click-vetr' && typeof d.value === 'object') followClick(d.value);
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
    } else if (op === '36') {
      winboxEnd(msg);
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
  // Il controllo dell'identità gira con una vetrina in pagina, o con una
  // sessione di gioco aperta: un logout altrove la deve chiudere lo stesso.
  setInterval(function () {
    if ((g.box && g.box.isConnected) || g.session) schedule();
  }, IDENTITY_POLL);
  schedule();
})();
