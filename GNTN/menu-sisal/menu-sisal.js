/*
 * Menu dei giochi Sisal sulla piattaforma: la ul.menu-sisal in cima a ogni
 * pagina CMS dei giochi (modello in cms-vetrina.html, stile in
 * menu-sisal.css).
 *
 * La voce della pagina aperta la segna il router (aria-current="page"). Sul
 * telefono il menu scorre di lato e ogni pagina lo mostra dall'inizio, quindi
 * quella voce può restare fuori schermo: qui la si porta in mezzo. Una volta
 * sola per voce: se la voce attiva è ancora quella, il menu può averlo fatto
 * scorrere chi lo sta usando, e lì resta. Quando le voci ci stanno tutte non
 * si muove niente.
 *
 * Le frecce accanto al menu (nel modello, dentro .menu-sisal-nav) si vedono
 * solo dal lato dove c'è ancora da scorrere, e a ogni click il menu scorre di
 * due terzi della larghezza visibile. Una pagina senza frecce ha solo il
 * menu.
 *
 * Come sisal-gntn.js, il file si installa una volta per caricamento del
 * sito, non per pagina: <InjectScript> può non rieseguire uno script che è
 * già in pagina, e la SPA cambia pagina senza ricaricare. Un
 * MutationObserver vede comparire il menu di una pagina nuova o cambiare la
 * sua voce attiva; click e scorrimento si ascoltano sul documento, quindi
 * valgono per il menu di ogni pagina.
 */
(function () {
  'use strict';

  var MENU = '.menu-sisal';
  var ACTIVE = 'a[aria-current="page"], a.router-link-exact-active';
  var ARROW = 'menu-sisal__freccia';
  // Quanto scorre il menu a ogni freccia, in parti della larghezza visibile.
  var STEP = 2 / 3;

  var VERSION = '1.1.0';

  var g = window.__gntnMenu = window.__gntnMenu || {};

  // Rieseguito da un'altra pagina: è già tutto installato, basta guardare.
  // Una versione nuova pubblicata mentre la SPA ha in memoria la vecchia non
  // la sostituisce: lo si dice, perché senza un ricaricamento non cambia
  // niente.
  if (g.installed) {
    if (g.version !== VERSION) {
      console.warn('[gntn] è attiva la versione ' + (g.version || 'precedente') +
        ' di menu-sisal.js: ricaricare la pagina per usare la ' + VERSION);
    }
    if (g.schedule) g.schedule();
    return;
  }
  g.installed = true;
  g.version = VERSION;

  function center(menu) {
    var a = menu.querySelector(ACTIVE);
    if (!a || a === g.active) return;
    g.active = a;
    if (menu.scrollWidth <= menu.clientWidth) return;
    var m = menu.getBoundingClientRect(), r = a.getBoundingClientRect();
    menu.scrollLeft += (r.left + r.width / 2) - (m.left + m.width / 2);
  }

  // Una freccia si vede solo se da quella parte c'è ancora qualcosa. Il
  // pixel di tolleranza è per gli scorrimenti che si fermano a mezzo pixel.
  function arrows(menu) {
    var box = menu.parentElement;
    if (!box) return;
    var max = menu.scrollWidth - menu.clientWidth;
    var sx = box.querySelector('.' + ARROW + '--sx');
    var dx = box.querySelector('.' + ARROW + '--dx');
    if (sx) sx.hidden = menu.scrollLeft <= 1;
    if (dx) dx.hidden = menu.scrollLeft >= max - 1;
  }

  function sync() {
    var menu = document.querySelector(MENU);
    if (!menu) return;
    center(menu);
    arrows(menu);
  }

  // Le mutazioni di un cambio pagina arrivano a raffiche: un solo passaggio.
  function schedule() {
    if (g.timer) return;
    g.timer = setTimeout(function () {
      g.timer = 0;
      sync();
    }, 50);
  }
  g.schedule = schedule;

  function onClick(e) {
    var b = e.target && e.target.closest ? e.target.closest('.' + ARROW) : null;
    var menu = b && b.parentElement && b.parentElement.querySelector(MENU);
    if (!menu) return;
    var dir = b.classList.contains(ARROW + '--sx') ? -1 : 1;
    var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    menu.scrollBy({ left: dir * menu.clientWidth * STEP, behavior: still ? 'auto' : 'smooth' });
  }

  // Lo scroll di un elemento non risale il DOM: lo si prende in cattura.
  function onScroll(e) {
    var t = e.target;
    if (t && t.matches && t.matches(MENU)) arrows(t);
  }

  /* ── installazione, una volta per caricamento del sito ────────────────── */

  document.addEventListener('click', onClick);
  document.addEventListener('scroll', onScroll, { capture: true, passive: true });
  window.addEventListener('resize', schedule);
  new MutationObserver(schedule).observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-current']
  });
  schedule();
})();
