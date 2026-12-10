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
 * Come sisal-gntn.js, il file si installa una volta per caricamento del
 * sito, non per pagina: <InjectScript> può non rieseguire uno script che è
 * già in pagina, e la SPA cambia pagina senza ricaricare. Un
 * MutationObserver vede comparire il menu di una pagina nuova o cambiare la
 * sua voce attiva.
 */
(function () {
  'use strict';

  var MENU = '.menu-sisal';
  var ACTIVE = 'a[aria-current="page"], a.router-link-exact-active';

  var VERSION = '1.0.0';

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

  function center() {
    var menu = document.querySelector(MENU);
    var a = menu && menu.querySelector(ACTIVE);
    if (!a || a === g.active) return;
    g.active = a;
    if (menu.scrollWidth <= menu.clientWidth) return;
    var m = menu.getBoundingClientRect(), r = a.getBoundingClientRect();
    menu.scrollLeft += (r.left + r.width / 2) - (m.left + m.width / 2);
  }

  // Le mutazioni di un cambio pagina arrivano a raffiche: un solo passaggio.
  function schedule() {
    if (g.timer) return;
    g.timer = setTimeout(function () {
      g.timer = 0;
      center();
    }, 50);
  }
  g.schedule = schedule;

  /* ── installazione, una volta per caricamento del sito ────────────────── */

  new MutationObserver(schedule).observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-current']
  });
  schedule();
})();
