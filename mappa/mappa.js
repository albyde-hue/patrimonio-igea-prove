'use strict';
/*
 * Mappa del Patrimonio IGEA – ambiente di prova.
 * Parametri compatibili con l'app: ?id=&lat=&lng=&comune=&localita=&zoom=
 * Nessuna dipendenza da servizi a pagamento: librerie e dati serviti dal sito,
 * sfondi da servizi pubblici con ripiego automatico se uno non risponde.
 */
(function () {
  const RAS = 'https://webgis.regione.sardegna.it/geoserverraster/ows';
  const ADE = 'https://wms.cartografia.agenziaentrate.gov.it/inspire/wms/ows01.php';
  const ATT_RAS = '© <a href="https://www.sardegnageoportale.it" target="_blank" rel="noopener">Regione Autonoma della Sardegna</a>';
  const ATT_ADE = 'Catasto © <a href="https://www.agenziaentrate.gov.it" target="_blank" rel="noopener">Agenzia delle Entrate</a> CC BY 4.0';
  const ATT_OSM = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
  const ATT_ESRI = 'Immagini © Esri';
  const APP_SCHEDA = 'https://patrimonio.igeaspa.it/#appName=PATRIMONIOIGEASpA-335072229&page=detail&table=Patrimonio%20Immobiliare%20IGEA%20S.p.A.&row=';

  // Il catasto non pubblica in Web Mercator: si chiede in coordinate geografiche ETRS89.
  const CRS_4258 = L.extend({}, L.CRS.EPSG4326, { code: 'EPSG:4258' });

  const $ = (id) => document.getElementById(id);
  const leggi = (k) => {
    const q = new URLSearchParams(location.search);
    const h = new URLSearchParams(location.hash.replace(/^#/, ''));
    return (q.get(k) || h.get(k) || '').trim();
  };
  const idValido = (s) => /^[A-Z]\d{3,6}$/.test(s);
  const num = (s) => { const n = Number.parseFloat(String(s).replace(',', '.')); return Number.isFinite(n) ? n : null; };

  // ---------- mappa e sfondi ----------
  const mappa = L.map('mappa', { zoomControl: false, preferCanvas: true, minZoom: 7, maxZoom: 20 })
    .setView([40.05, 9.0], 8);
  L.control.zoom({ position: 'bottomright' }).addTo(mappa);
  L.control.scale({ position: 'bottomright', imperial: false }).addTo(mappa);
  mappa.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');

  const wmsRas = (layer) => L.tileLayer.wms(RAS, {
    layers: layer, format: 'image/jpeg', version: '1.1.1', maxZoom: 20, attribution: ATT_RAS, tileSize: 512
  });
  const esri = () => L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 20, maxNativeZoom: 19, attribution: ATT_ESRI
  });
  const osm = () => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 20, maxNativeZoom: 19, attribution: ATT_OSM });

  // Per ogni sfondo, l'elenco dei fornitori in ordine di preferenza.
  // Satellite Esri come predefinito: rete di distribuzione mondiale, regge molti utenti.
  // Le ortofoto della Regione si caricano solo su scelta, perché il server limita le richieste.
  const SFONDI = {
    satellite: [esri, osm],
    orto2025: [() => wmsRas('raster:Mosaico_ortofoto_2025'), esri, osm],
    orto1954: [() => wmsRas('raster:ortofoto_1954_1955'), () => wmsRas('raster:Mosaico_ortofoto_2025'), esri],
    orto1945: [() => wmsRas('raster:ortofoto_1940_1945'), () => wmsRas('raster:Mosaico_ortofoto_2025'), esri],
    strade: [osm, esri]
  };

  let sfondo = null;
  function mettiSfondo(nome, indice = 0) {
    if (sfondo) mappa.removeLayer(sfondo);
    const fornitori = SFONDI[nome];
    sfondo = fornitori[indice]().addTo(mappa);
    sfondo.bringToBack();
    sorvegliaErrori(sfondo, () => {
      if (indice + 1 < fornitori.length) {
        avvisa('Sfondo non raggiungibile: passo a quello alternativo.');
        mettiSfondo(nome, indice + 1);
      }
    });
    document.querySelectorAll('.segmenti button').forEach((b) =>
      b.setAttribute('aria-pressed', String(b.dataset.sfondo === nome)));
  }

  // Ripiego: se in pochi secondi falliscono molte tessere e nessuna arriva, si cambia fornitore.
  function sorvegliaErrori(strato, ripiega) {
    let errori = 0, buone = 0, fatto = false;
    strato.on('tileerror', () => {
      errori += 1;
      if (!fatto && errori >= 6 && buone === 0) { fatto = true; ripiega(); }
    });
    strato.on('tileload', () => { buone += 1; });
  }

  // Le zone con mappe catastali solo raster arrivano con fondo beige pieno:
  // il riquadro dedicato usa la fusione "moltiplica", così l'ortofoto resta visibile sotto.
  mappa.createPane('catasto').style.zIndex = 260;
  const catasto = L.tileLayer.wms(ADE, {
    pane: 'catasto',
    layers: 'CP.CadastralParcel', format: 'image/png', transparent: 'TRUE', version: '1.1.1', uppercase: true, // il server rende trasparente solo con parametri maiuscoli
    crs: CRS_4258, minZoom: 15, maxZoom: 20, opacity: 0.85, attribution: ATT_ADE
  });
  $('catasto').addEventListener('change', (e) => {
    if (e.target.checked) {
      catasto.addTo(mappa);
      if (mappa.getZoom() < 15) avvisa('Il catasto si vede da vicino: avvicinati alla zona.');
    } else mappa.removeLayer(catasto);
  });

  document.querySelectorAll('.segmenti button').forEach((b) =>
    b.addEventListener('click', () => mettiSfondo(b.dataset.sfondo)));

  // ---------- ieri / oggi ----------
  mappa.createPane('confronto').style.zIndex = 250;
  let strato1954 = null, posizione = 0.5;
  function ritaglia() {
    if (!strato1954) return;
    const nw = mappa.containerPointToLayerPoint([0, 0]);
    const se = mappa.containerPointToLayerPoint(mappa.getSize());
    const x = nw.x + mappa.getSize().x * posizione;
    mappa.getPane('confronto').style.clip = `rect(${nw.y}px, ${x}px, ${se.y}px, ${nw.x}px)`;
    $('cursore').style.left = `${posizione * 100}%`;
  }
  $('confronta').addEventListener('click', () => {
    const attivo = !strato1954;
    $('confronta').setAttribute('aria-pressed', String(attivo));
    $('cursore').hidden = !attivo;
    if (attivo) {
      mettiSfondo('satellite');
      strato1954 = L.tileLayer.wms(RAS, {
        layers: 'raster:ortofoto_1954_1955', format: 'image/jpeg', version: '1.1.1', pane: 'confronto',
        maxZoom: 20, attribution: ATT_RAS, tileSize: 512
      }).addTo(mappa);
      sorvegliaErrori(strato1954, () => {
        avvisa('Le foto storiche della Regione non rispondono ora: riprova più tardi.');
        $('confronta').click();
      });
      ritaglia();
    } else {
      mappa.removeLayer(strato1954); strato1954 = null;
      mappa.getPane('confronto').style.clip = '';
    }
  });
  mappa.on('move zoom resize', ritaglia);
  (function trascina() {
    const m = document.querySelector('.maniglia');
    let attivo = false;
    const muovi = (x) => { posizione = Math.min(0.95, Math.max(0.05, x / window.innerWidth)); ritaglia(); };
    m.addEventListener('pointerdown', (e) => { attivo = true; m.setPointerCapture(e.pointerId); e.preventDefault(); });
    m.addEventListener('pointermove', (e) => { if (attivo) muovi(e.clientX); });
    m.addEventListener('pointerup', () => { attivo = false; });
    L.DomEvent.disableClickPropagation(m);
  })();

  // ---------- dati ----------
  const beni = new Map(), perMappale = new Map();
  const chiaveMappale = (b) => [b.comune, b.sezione || '', b.foglio, b.mappale].join('|');
  let poligoni = null, evidenza = null, alone = null, pin = null;

  // Terreni gialli, fabbricati lilla: leggibili su ortofoto e coerenti con la legenda.
  const COLORE = { Terreno: '#ffd43b', Fabbricato: '#e599f7' };
  const stileBene = (id) => {
    const c = COLORE[(beni.get(id) || {}).natura] || '#ffd43b';
    return { color: c, weight: 1.2, opacity: 0.9, fillColor: c, fillOpacity: 0.1 };
  };
  const STILE_TUTTI = stileBene;
  const STILE_SCELTO = { color: '#ff6b2c', weight: 3, opacity: 1, fillColor: '#ff6b2c', fillOpacity: 0.18 };

  Promise.all([
    fetch('../dati/beni.json').then((r) => { if (!r.ok) throw new Error('beni'); return r.json(); }),
    fetch('../dati/poligoni.geojson').then((r) => { if (!r.ok) throw new Error('poligoni'); return r.json(); }),
    // Le concessioni sono un di più: se mancano, la mappa dei beni funziona lo stesso.
    fetch('../dati/concessioni.geojson').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch('../dati/concessioni_info.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
    fetch('../dati/beni_concessioni.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({}))
  ]).then(([elenco, geo, conc, info, quote]) => {
    schedeStoriche = info || {};
    quoteConc = quote || {};
    elenco.forEach((b) => {
      beni.set(b.id, b);
      const k = chiaveMappale(b);
      if (!perMappale.has(k)) perMappale.set(k, []);
      perMappale.get(k).push(b.id);
    });
    if (conc) preparaConcessioni(conc);
    poligoni = L.geoJSON(geo, {
      style: (f) => stileBene(f.properties.id),
      onEachFeature: (f, strato) => strato.on('click', () => seleziona(f.properties.id, false))
    });
    if ($('tutti').checked) poligoni.addTo(mappa);
    $('carico').hidden = true;
    avvio();
  }).catch(() => {
    $('carico').textContent = 'Dati non disponibili al momento. Riprova tra poco.';
  });

  $('tutti').addEventListener('change', (e) => {
    if (!poligoni) return;
    if (e.target.checked) poligoni.addTo(mappa); else mappa.removeLayer(poligoni);
  });

  // ---------- concessioni minerarie ----------
  const MINERALI = { Pb: 'piombo', Zn: 'zinco', Ag: 'argento', Cu: 'rame', Fe: 'ferro', F: 'fluorite', Ba: 'barite',
    Sb: 'antimonio', Au: 'oro', W: 'tungsteno', Mo: 'molibdeno', As: 'arsenico', Bi: 'bismuto', Mn: 'manganese',
    Ni: 'nichel', Co: 'cobalto', Hg: 'mercurio', Sn: 'stagno', Cd: 'cadmio' };
  const STILE_CONC = { color: '#22b8cf', weight: 2, dashArray: '6 6', opacity: 0.9, fillColor: '#22b8cf', fillOpacity: 0.05 };
  const STILE_CONC_SCELTA = { color: '#3bc9db', weight: 4, dashArray: null, opacity: 1, fillColor: '#3bc9db', fillOpacity: 0.12 };
  const STILE_IN_CONC = { color: '#66d9e8', weight: 1.5, opacity: 1, fillColor: '#66d9e8', fillOpacity: 0.35 };
  mappa.createPane('concessioni').style.zIndex = 350;
  const concPerId = new Map();
  let schedeStoriche = {}, quoteConc = {};
  let concessioni = null, concScelta = null;

  function preparaConcessioni(geo) {
    concessioni = L.geoJSON(geo, {
      pane: 'concessioni', style: STILE_CONC,
      onEachFeature: (f, s) => {
        concPerId.set(f.properties.cid, s);
        s.bindTooltip(f.properties.nome, { sticky: true, className: 'etichetta-conc' });
        s.on('click', () => apriConcessione(f.properties.cid, false));
      }
    });
    if ($('concessioni').checked) concessioni.addTo(mappa);
  }
  $('concessioni').addEventListener('change', (e) => {
    if (!concessioni) return;
    if (e.target.checked) concessioni.addTo(mappa); else { chiudiConcessione(); mappa.removeLayer(concessioni); }
  });
  const concDelBene = (id) => concessioni && concessioni.getLayers().find((s) => s.feature.properties.beni.includes(id));
  const minerali = (s) => s.split(/[,\s]+/).filter(Boolean).map((m) => MINERALI[m] || m).join(', ');

  function apriConcessione(cid, vola = true) {
    const s = concPerId.get(cid);
    if (!s) return;
    chiudiScheda(false);
    if (concScelta) concScelta.setStyle(STILE_CONC);
    concScelta = s; s.setStyle(STILE_CONC_SCELTA); s.bringToFront();
    const p = s.feature.properties, dentro = new Set(p.beni);
    if (poligoni) poligoni.eachLayer((l) => l.setStyle(dentro.has(l.feature.properties.id) ? STILE_IN_CONC : stileBene(l.feature.properties.id)));
    $('c-tipo').textContent = p.tipo || 'Concessione mineraria';
    $('c-nome').textContent = p.nome;
    $('c-comune').textContent = p.comune;
    $('c-tot').textContent = p.beni.length.toLocaleString('it-IT');
    $('c-terreni').textContent = p.terreni.toLocaleString('it-IT');
    $('c-fabbricati').textContent = p.fabbricati.toLocaleString('it-IT');
    const dl = $('c-dati'); dl.replaceChildren();
    [['Minerali', p.minerali && minerali(p.minerali)], ['Numero', p.numero], ['Codice IGEA', p.codice],
     ['Stato', p.rinunciata ? `Rinunciata (${p.rinunciata})` : '']].filter(([, v]) => v).forEach(([k, v]) => {
      const dt = document.createElement('dt'); dt.textContent = k;
      const dd = document.createElement('dd'); dd.textContent = v;
      dl.append(dt, dd);
    });
    mostraStoria(schedeStoriche[p.nome]);
    const ul = $('c-beni'); ul.replaceChildren();
    p.beni.map((i) => beni.get(i)).filter(Boolean)
      .sort((a, b) => a.id.localeCompare(b.id))
      .forEach((b) => {
        const li = document.createElement('li');
        li.textContent = b.id;
        const sp = document.createElement('span');
        sp.textContent = [b.natura, b.localita].filter(Boolean).join(' · ');
        li.append(sp);
        li.addEventListener('click', () => seleziona(b.id, true));
        ul.append(li);
      });
    if (!p.beni.length) { const li = document.createElement('li'); li.textContent = 'Nessun bene IGEA in questo perimetro'; ul.append(li); }
    $('concessione').hidden = false;
    document.body.classList.add('con-scheda');
    if (vola) mappa.flyToBounds(s.getBounds(), { ...margini(), maxZoom: 15, duration: 1.2 });
    else mappa.fitBounds(s.getBounds(), { ...margini(), maxZoom: 15 });
    history.replaceState(null, '', `?concessione=${encodeURIComponent(cid)}`);
  }
  // Sintesi storiche da fonti istituzionali, con link: i testi vengono solo inseriti come testo.
  function mostraStoria(s) {
    $('c-storia').hidden = !s;
    $('c-senza-storia').hidden = !!s;
    if (!s) return;
    const dl = $('c-storia-dati'); dl.replaceChildren();
    [['Cosa si estraeva', s.coltivazione], ['Periodo di attività', s.periodo], ['Storia', s.storia],
     ['Chiusura', s.chiusura], ['Oggi', s.oggi]].filter(([, v]) => v).forEach(([k, v]) => {
      const dt = document.createElement('dt'); dt.textContent = k;
      const dd = document.createElement('dd'); dd.textContent = v;
      dl.append(dt, dd);
    });
    const at = $('c-attenzione');
    at.hidden = !s.attenzione;
    at.textContent = s.attenzione ? `Date non concordi tra le fonti: ${s.attenzione}` : '';
    const ul = $('c-fonti'); ul.replaceChildren();
    (s.fonti || []).forEach(([titolo, url]) => {
      if (!/^https?:\/\//.test(url)) return;
      const li = document.createElement('li'), a = document.createElement('a');
      a.href = url; a.textContent = titolo; a.target = '_blank'; a.rel = 'noopener';
      li.append(a); ul.append(li);
    });
  }
  function chiudiConcessione() {
    if (concScelta) concScelta.setStyle(STILE_CONC);
    concScelta = null;
    if (poligoni) poligoni.eachLayer((l) => l.setStyle(stileBene(l.feature.properties.id)));
    $('concessione').hidden = true;
  }
  $('c-chiudi').addEventListener('click', () => {
    chiudiConcessione();
    document.body.classList.remove('con-scheda');
    history.replaceState(null, '', location.pathname);
  });

  function avvio() {
    mettiSfondo('satellite');
    const cid = leggi('concessione');
    if (/^c\d{1,3}$/.test(cid) && concPerId.has(cid)) { apriConcessione(cid, true); return; }
    const id = leggi('id').toUpperCase();
    if (idValido(id) && beni.has(id)) { seleziona(id, true, num(leggi('zoom'))); return; }
    // Solo coordinate (link vecchi): centra sul punto senza scheda.
    const lat = num(leggi('lat')), lng = num(leggi('lng'));
    if (lat && lng && lat > 38.8 && lat < 41.4 && lng > 8 && lng < 10) mappa.setView([lat, lng], num(leggi('zoom')) || 17);
  }

  function seleziona(id, vola, zoom) {
    const b = beni.get(id);
    if (!b) return;
    [evidenza, alone, pin].forEach((s) => s && mappa.removeLayer(s));
    evidenza = alone = pin = null;
    const f = poligoni && poligoni.getLayers().find((s) => s.feature.properties.id === id);
    if (f) {
      const g = f.feature;
      alone = L.geoJSON(g, { style: { color: '#ff6b2c', weight: 10, opacity: 0.3, fill: false }, interactive: false }).addTo(mappa);
      evidenza = L.geoJSON(g, { style: STILE_SCELTO, interactive: false }).addTo(mappa);
      if (vola) mappa.flyToBounds(evidenza.getBounds(), { ...margini(), maxZoom: zoom ? Math.min(zoom, 19) : 18, duration: 1.2 });
    } else {
      pin = L.marker([b.lat, b.lng], { icon: L.divIcon({ className: '', html: '<div class="pin-bene"></div>', iconSize: [22, 22] }) }).addTo(mappa);
      if (vola) mappa.flyTo([b.lat, b.lng], zoom || 17, { duration: 1.2 });
    }
    if (!$('concessione').hidden) chiudiConcessione();
    mostraScheda(b, !f);
    history.replaceState(null, '', `?id=${encodeURIComponent(id)}`);
  }

  // Su smartphone la scheda copre la metà bassa: il bene va inquadrato nella parte libera.
  function margini() {
    return window.innerWidth <= 720
      ? { paddingTopLeft: [30, 170], paddingBottomRight: [30, Math.round(window.innerHeight * 0.6)] }
      : { paddingTopLeft: [80, 90], paddingBottomRight: [420, 90] };
  }

  // ---------- scheda ----------
  function mq(v) {
    const n = num(String(v).replace(/\./g, '').replace(',', '.'));
    if (n === null) return String(v);
    return n >= 10000 ? `${(n / 10000).toLocaleString('it-IT', { maximumFractionDigits: 2 })} ha` : `${n.toLocaleString('it-IT')} m²`;
  }
  function mostraScheda(b, senzaPerimetro) {
    const nat = $('s-natura');
    nat.textContent = b.natura || 'Bene';
    nat.className = 'chip' + (b.natura === 'Fabbricato' ? ' fabbricato' : '');
    $('s-id').textContent = b.id;
    $('s-luogo').textContent = [b.comune, b.localita].filter(Boolean).join(' · ');
    const righe = [
      ['Foglio', b.foglio], ['Mappale', b.mappale], ['Subalterno', b.sub], ['Sezione', b.sezione],
      ['Categoria', b.categoria], ['Catasto', b.catasto && b.catasto !== 'Ordinario' ? b.catasto : ''],
      ['Accatastamento', b.stato], ['Superficie', b.superficie && mq(b.superficie)],
      ['Indirizzo', [b.indirizzo, b.civico].filter(Boolean).join(' ')]
    ];
    const dl = $('s-dati');
    dl.replaceChildren();
    righe.filter(([, v]) => v).forEach(([k, v]) => {
      const dt = document.createElement('dt'); dt.textContent = k;
      const dd = document.createElement('dd'); dd.textContent = v;
      dl.append(dt, dd);
    });
    $('s-nota').hidden = !senzaPerimetro;
    mostraQuote(b);
    mostraStessoMappale(b);
    const pos = `${b.lat},${b.lng}`;
    $('a-strada').href = `https://www.google.com/maps/dir/?api=1&destination=${pos}`;
    $('a-3d').href = `https://earth.google.com/web/@${pos},400a,800d,35y,0h,45t,0r`;
    $('a-app').href = APP_SCHEDA + encodeURIComponent(b.id);
    $('scheda').hidden = false;
    document.body.classList.add('con-scheda');
  }
  // Concessioni del bene: dal perimetro la quota stimata; senza perimetro, la sola appartenenza del punto.
  function mostraQuote(b) {
    const box = $('s-conc-elenco'); box.replaceChildren();
    let righe = (quoteConc[b.id] || []).filter(([, q]) => q > 0);
    if (!righe.length) { const c = concDelBene(b.id); if (c) righe = [[c.feature.properties.cid, null]]; }
    $('s-concessioni').hidden = !righe.length;
    righe.forEach(([cid, q]) => {
      const s = concPerId.get(cid); if (!s) return;
      const bt = document.createElement('button'); bt.type = 'button'; bt.className = 'quota';
      const nome = document.createElement('span'); nome.textContent = s.feature.properties.nome;
      const val = document.createElement('b'); val.textContent = q === null ? 'dentro' : `${q}%`;
      bt.append(nome, val);
      if (q !== null) {
        const barra = document.createElement('div'); barra.className = 'barra-quota';
        const pieno = document.createElement('span'); pieno.style.width = `${q}%`; barra.append(pieno); bt.append(barra);
      }
      bt.addEventListener('click', () => apriConcessione(cid));
      box.append(bt);
    });
    if (righe.some(([, q]) => q !== null && q < 100)) {
      const n = document.createElement('p'); n.className = 'fonti-titolo';
      n.textContent = 'Quote stimate sulla superficie del perimetro; la parte restante è fuori dalle concessioni.';
      box.append(n);
    }
  }
  // Subalterni e accatastamenti diversi sullo stesso foglio e mappale.
  function mostraStessoMappale(b) {
    const ids = (perMappale.get(chiaveMappale(b)) || []);
    $('s-mappale').hidden = ids.length < 2;
    if (ids.length < 2) return;
    $('s-mappale-titolo').textContent = `Stesso foglio ${b.foglio} e mappale ${b.mappale}: ${ids.length} beni`;
    const ul = $('s-mappale-elenco'); ul.replaceChildren();
    ids.map((i) => beni.get(i)).sort((x, y) => (Number(x.sub) || 0) - (Number(y.sub) || 0) || x.id.localeCompare(y.id))
      .forEach((x) => {
        const li = document.createElement('li');
        li.textContent = x.id + (x.sub ? ` · sub ${x.sub}` : '');
        const sp = document.createElement('span');
        sp.textContent = [x.natura, x.categoria, x.catasto && x.catasto !== 'Ordinario' ? x.catasto : '', x.stato && x.stato !== 'Accatastato' ? x.stato : '']
          .filter(Boolean).join(' · ');
        li.append(sp);
        if (x.id === b.id) li.className = 'corrente';
        else li.addEventListener('click', () => seleziona(x.id, true));
        ul.append(li);
      });
  }

  // ---------- foglio e mappale sulla mappa (solo da vicino e solo per i beni in vista) ----------
  const etichette = L.layerGroup().addTo(mappa);
  function aggiornaEtichette() {
    etichette.clearLayers();
    if (!$('etichette').checked || !poligoni || mappa.getZoom() < 17) return;
    const vista = mappa.getBounds(), fatti = new Set(), punti = [];
    poligoni.eachLayer((l) => {
      if (punti.length >= 120 || !vista.intersects(l.getBounds())) return;
      const b = beni.get(l.feature.properties.id); if (!b) return;
      const k = chiaveMappale(b);
      if (fatti.has(k)) return; // un'etichetta per foglio e mappale
      const c = l.getBounds().getCenter(), px = mappa.latLngToContainerPoint(c);
      if (punti.some((q) => Math.abs(q.x - px.x) < 70 && Math.abs(q.y - px.y) < 18)) return; // niente sovrapposizioni
      fatti.add(k); punti.push(px);
      const subs = (perMappale.get(k) || []).map((i) => Number(beni.get(i).sub)).filter((n) => n > 0).sort((x, y) => x - y);
      let testo = `F.${b.foglio || '?'} m.${b.mappale || '?'}`;
      if (subs.length === 1) testo += ` s.${subs[0]}`;
      else if (subs.length > 1) testo += ` s.${subs[0]}–${subs[subs.length - 1]} (${subs.length})`;
      etichette.addLayer(L.tooltip({ permanent: true, direction: 'center', className: 'etichetta-catasto', interactive: false })
        .setLatLng(c).setContent(testo));
    });
  }
  mappa.on('moveend zoomend', aggiornaEtichette);
  $('etichette').addEventListener('change', aggiornaEtichette);

  function chiudiScheda(togliClasse = true) {
    $('scheda').hidden = true;
    if (togliClasse) document.body.classList.remove('con-scheda');
    [evidenza, alone, pin].forEach((s) => s && mappa.removeLayer(s));
    evidenza = alone = pin = null;
  }
  $('chiudi').addEventListener('click', () => { chiudiScheda(); history.replaceState(null, '', location.pathname); });
  $('a-condividi').addEventListener('click', async () => {
    const url = location.href;
    const titolo = `Bene IGEA ${$('s-id').textContent}`;
    try {
      if (navigator.share) await navigator.share({ title: titolo, url });
      else { await navigator.clipboard.writeText(url); avvisa('Link copiato negli appunti.'); }
    } catch (_) { /* condivisione annullata dall'utente */ }
  });

  // ---------- ricerca ----------
  const input = $('cerca'), lista = $('risultati');
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  input.addEventListener('input', () => {
    const q = norm(input.value.trim());
    lista.replaceChildren();
    if (q.length < 2) { lista.hidden = true; return; }
    const trovati = [];
    for (const b of beni.values()) {
      if (norm(b.id).startsWith(q) || norm(b.comune).includes(q) || norm(b.localita).includes(q)) trovati.push(b);
      if (trovati.length >= 8) break;
    }
    trovati.forEach((b) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.textContent = `${b.id} – ${b.natura || ''}`;
      const s = document.createElement('small');
      s.textContent = [b.comune, b.localita].filter(Boolean).join(' · ');
      li.append(s);
      li.addEventListener('click', () => { lista.hidden = true; input.value = b.id; seleziona(b.id, true); });
      lista.append(li);
    });
    lista.hidden = trovati.length === 0;
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const p = lista.querySelector('li'); if (p) p.click(); }
    if (e.key === 'Escape') lista.hidden = true;
  });

  // ---------- avvisi ----------
  let tAvviso = 0;
  function avvisa(testo) {
    const a = $('avviso');
    a.textContent = testo; a.hidden = false;
    clearTimeout(tAvviso); tAvviso = setTimeout(() => { a.hidden = true; }, 3500);
  }
})();
