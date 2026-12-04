/* Route 45 — GPS pour voiture sans permis.
   Calcul : Valhalla (profil « motor_scooter » = cyclomoteur : pas d'autoroute, vitesse plafonnée).
   Recherche : Photon (komoot) + Géoplateforme (adresses françaises). Carte : OpenFreeMap. */
(() => {
'use strict';

const VALHALLA = 'https://valhalla1.openstreetmap.de/route';
const PHOTON = 'https://photon.komoot.io';
const GEOPF = 'https://data.geopf.fr/geocodage/search';
const STYLE_VECTOR = 'https://tiles.openfreemap.org/styles/liberty';
const STYLE_RASTER = {
  version: 8,
  sources: { osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19, attribution: '© OpenStreetMap' } },
  layers: [{ id: 'osm', type: 'raster', source: 'osm' }]
};

/* ---------- Réglages ---------- */
const DEF = { vmax: 45, corr: 0, primary: 0.5, voice: true, home: null, work: null, recents: [] };
let cfg = { ...DEF };
try { cfg = { ...DEF, ...JSON.parse(localStorage.getItem('route45') || '{}') }; } catch (e) {}
const save = () => { try { localStorage.setItem('route45', JSON.stringify(cfg)); } catch (e) {} };

/* ---------- Utilitaires ---------- */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const R = 6371000, rad = d => d * Math.PI / 180;
function hav(a, b) { // a,b = [lon,lat]
  const dLa = rad(b[1] - a[1]), dLo = rad(b[0] - a[0]);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function bearing(a, b) {
  const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]));
  const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]));
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}
function fmtDist(m) {
  if (m < 950) return (m < 300 ? Math.max(10, Math.round(m / 10) * 10) : Math.round(m / 50) * 50) + ' m';
  const km = m / 1000;
  return (km < 10 ? km.toFixed(1).replace('.', ',') : Math.round(km)) + ' km';
}
function voiceDist(m) {
  if (m < 950) return (m < 300 ? Math.round(m / 50) * 50 || 50 : Math.round(m / 100) * 100) + ' mètres';
  const km = Math.round(m / 100) / 10;
  return (km === 1 ? '1 kilomètre' : String(km).replace('.', ',') + ' kilomètres');
}
function fmtDur(s) {
  const min = Math.round(s / 60);
  if (min < 1) return '< 1 min';
  if (min < 60) return min + ' min';
  const h = Math.floor(min / 60), m = min % 60;
  return h + ' h ' + String(m).padStart(2, '0');
}
const fmtClock = d => d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const corrected = s => s * (1 + cfg.corr / 100);
const lowerFirst = s => s ? s.charAt(0).toLowerCase() + s.slice(1) : s;

let toastT;
function toast(msg, ms = 3200) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms);
}

function decode(str, prec = 6) { // polyline Valhalla (précision 6) -> [[lon,lat],...]
  let i = 0, lat = 0, lon = 0; const out = [], f = 10 ** prec;
  while (i < str.length) {
    let b, s = 0, r = 0;
    do { b = str.charCodeAt(i++) - 63; r |= (b & 0x1f) << s; s += 5; } while (b >= 0x20);
    lat += (r & 1) ? ~(r >> 1) : (r >> 1);
    s = 0; r = 0;
    do { b = str.charCodeAt(i++) - 63; r |= (b & 0x1f) << s; s += 5; } while (b >= 0x20);
    lon += (r & 1) ? ~(r >> 1) : (r >> 1);
    out.push([lon / f, lat / f]);
  }
  return out;
}

/* ---------- Icônes de manœuvre ---------- */
const ARROW = '<path d="M24 6 12 18h8v22h8V18h8Z" fill="currentColor"/>';
function turnSvg(type, color = '#fff') {
  const rot = { 9: 45, 10: 90, 11: 135, 12: 180, 13: 180, 14: -135, 15: -90, 16: -45, 18: 35, 19: -35, 20: 35, 21: -35, 23: 25, 24: -25, 2: 90, 3: -90, 37: 25, 38: -25 }[type] ?? 0;
  if (type === 4 || type === 5 || type === 6)
    return `<g fill="${color}"><path d="M14 6h3v36h-3z"/><path d="M17 7h19l-5 7 5 7H17z"/></g>`;
  if (type === 26 || type === 27)
    return `<g fill="none" stroke="${color}" stroke-width="4.5"><circle cx="24" cy="24" r="9"/><path d="M24 42V33M33 15l5-5" stroke-linecap="round"/></g><path d="M40 6v10H30z" fill="${color}"/>`;
  return `<g style="color:${color}" transform="rotate(${rot} 24 24)">${ARROW}</g>`;
}

/* ---------- Carte ---------- */
let usedRaster = false;
const map = new maplibregl.Map({
  container: 'map', style: STYLE_VECTOR, center: [2.4, 46.6], zoom: 5,
  attributionControl: { compact: true }, pitchWithRotate: true, dragRotate: true, maxPitch: 60
});
map.on('error', e => {
  if (!usedRaster && !map.isStyleLoaded()) { usedRaster = true; map.setStyle(STYLE_RASTER); }
  else if (e && e.error) console.warn(e.error);
});
const emptyFC = { type: 'FeatureCollection', features: [] };
let routeFC = emptyFC;
map.on('style.load', () => {
  map.addSource('routes', { type: 'geojson', data: routeFC });
  map.addLayer({ id: 'route-alt', type: 'line', source: 'routes', filter: ['!', ['get', 'sel']],
    layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#8aa0b8', 'line-width': 7, 'line-opacity': .85 } });
  map.addLayer({ id: 'route-case', type: 'line', source: 'routes', filter: ['get', 'sel'],
    layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#0b2a8a', 'line-width': 11 } });
  map.addLayer({ id: 'route-main', type: 'line', source: 'routes', filter: ['get', 'sel'],
    layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#1a56ff', 'line-width': 7 } });
});
map.on('click', 'route-alt', e => { const f = e.features && e.features[0]; if (f) selectAlt(f.properties.idx); });
map.on('mouseenter', 'route-alt', () => { map.getCanvas().style.cursor = 'pointer'; });
map.on('mouseleave', 'route-alt', () => { map.getCanvas().style.cursor = ''; });

const meEl = document.createElement('div'); meEl.className = 'me';
const meDot = '<div class="dot"></div>';
const meArrow = '<svg viewBox="0 0 40 40"><path d="M20 3 33 35l-13-7-13 7Z" fill="#1a56ff" stroke="#fff" stroke-width="3" stroke-linejoin="round"/></svg>';
meEl.innerHTML = meDot;
const meMarker = new maplibregl.Marker({ element: meEl, rotationAlignment: 'map', pitchAlignment: 'map' });
const pinEl = document.createElement('div'); pinEl.className = 'pin';
pinEl.innerHTML = '<svg viewBox="0 0 34 44"><path d="M17 1C8 1 1 8 1 17c0 12 16 26 16 26s16-14 16-26C33 8 26 1 17 1Z" fill="#ff6b1a" stroke="#fff" stroke-width="2.5"/><circle cx="17" cy="17" r="6" fill="#fff"/></svg>';
const pinMarker = new maplibregl.Marker({ element: pinEl, anchor: 'bottom' });

/* ---------- GPS ---------- */
let here = null;          // {lon,lat,acc,speed,heading,t}
let lastHeading = null, firstFix = true, gpsWarned = false;
function onPos(p) {
  const c = p.coords;
  const pt = { lon: c.longitude, lat: c.latitude, acc: c.accuracy || 50, speed: c.speed != null && c.speed >= 0 ? c.speed : null, t: p.timestamp };
  if (pt.speed == null && here) { const dt = (pt.t - here.t) / 1000; if (dt > 0.5 && dt < 10) pt.speed = hav([here.lon, here.lat], [pt.lon, pt.lat]) / dt; }
  if (c.heading != null && !isNaN(c.heading) && (pt.speed ?? 0) > 1) lastHeading = c.heading;
  else if (here && hav([here.lon, here.lat], [pt.lon, pt.lat]) > 8 && pt.acc < 30) lastHeading = bearing([here.lon, here.lat], [pt.lon, pt.lat]);
  pt.heading = lastHeading;
  here = pt;
  meMarker.setLngLat([pt.lon, pt.lat]);
  if (!meMarker._map) meMarker.addTo(map);
  if (lastHeading != null && (nav || (pt.speed ?? 0) > 1)) { meEl.innerHTML = meArrow; meMarker.setRotation(lastHeading); }
  else if (!nav) { meEl.innerHTML = meDot; }
  if (firstFix) {
    firstFix = false;
    if (!route) map.jumpTo({ center: [pt.lon, pt.lat], zoom: 14 });
    if (pendingRoute) { pendingRoute = false; computeRoute(); }
  }
  if (nav) navUpdate();
}
function onPosErr(e) {
  if (e.code === 3 || here || gpsWarned) return; // simple délai dépassé : on attend la suite
  gpsWarned = true;
  toast(e.code === 1 ? 'Autorise la localisation pour Route 45 (Réglages > Confidentialité > Service de localisation).' : 'GPS indisponible pour l’instant…', 6000);
}
if ('geolocation' in navigator) navigator.geolocation.watchPosition(onPos, onPosErr, { enableHighAccuracy: true, maximumAge: 1000 });
else toast('Ce navigateur ne donne pas accès au GPS.');

$('locate').onclick = () => {
  if (!here) return toast('J’attends ton GPS…');
  map.flyTo({ center: [here.lon, here.lat], zoom: Math.max(map.getZoom(), 15), bearing: 0, pitch: 0 });
};

/* ---------- Recherche ---------- */
let origin = null;        // null = ma position, sinon {lon,lat,label}
let dest = null;          // {lon,lat,label,sub}
let searchMode = 'dest';  // 'dest' | 'dep' | 'home' | 'work'
let searchSeq = 0, searchT;
const q = $('q'), list = $('results');

function setMode(m) {
  searchMode = m;
  q.placeholder = { dest: 'Où on va ?', dep: 'D’où tu pars ?', home: 'Adresse de ta maison', work: 'Adresse de ton travail' }[m];
}
function placeLabel(p) {
  const pr = p.properties || {};
  const street = [pr.housenumber, pr.street].filter(Boolean).join(' ');
  const title = pr.name || street || pr.city || 'Lieu';
  const sub = [pr.name && street ? street : '', [pr.postcode, pr.city || pr.county].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return { title, sub };
}
async function photon(text, signal) {
  const u = new URL(PHOTON + '/api/');
  u.searchParams.set('q', text); u.searchParams.set('limit', '7'); u.searchParams.set('lang', 'fr');
  if (here) { u.searchParams.set('lat', here.lat.toFixed(5)); u.searchParams.set('lon', here.lon.toFixed(5)); }
  const r = await fetch(u, { signal }); if (!r.ok) throw new Error('photon ' + r.status);
  const j = await r.json();
  return (j.features || []).map(f => ({ lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], ...placeLabel(f) }));
}
async function geopf(text, signal) {
  const u = new URL(GEOPF);
  u.searchParams.set('q', text); u.searchParams.set('limit', '4'); u.searchParams.set('index', 'address');
  if (here) { u.searchParams.set('lat', here.lat.toFixed(5)); u.searchParams.set('lon', here.lon.toFixed(5)); }
  const r = await fetch(u, { signal }); if (!r.ok) throw new Error('geopf ' + r.status);
  const j = await r.json();
  return (j.features || []).filter(f => (f.properties.score ?? 1) > 0.4).map(f => ({
    lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1],
    title: f.properties.name || f.properties.label, sub: [f.properties.postcode, f.properties.city].filter(Boolean).join(' ')
  }));
}
let searchCtl = null;
async function search(text) {
  const seq = ++searchSeq;
  if (searchCtl) searchCtl.abort();
  searchCtl = new AbortController();
  renderList([{ msg: 'Recherche…' }]);
  const looksAddress = /^\s*\d/.test(text);
  const [a, b] = await Promise.allSettled([photon(text, searchCtl.signal), geopf(text, searchCtl.signal)]);
  if (seq !== searchSeq) return;
  const P = a.status === 'fulfilled' ? a.value : [], G = b.status === 'fulfilled' ? b.value : [];
  let all = looksAddress ? [...G, ...P] : [...P, ...G];
  const seen = []; all = all.filter(x => { if (seen.some(s => hav([s.lon, s.lat], [x.lon, x.lat]) < 40)) return false; seen.push(x); return true; });
  if (!all.length) return renderList([{ msg: a.status === 'rejected' && b.status === 'rejected' ? 'Pas de réseau ? La recherche ne répond pas.' : 'Rien trouvé. Essaie avec la ville.' }]);
  renderList(all.slice(0, 8));
}
function renderList(items) {
  list.hidden = !items.length;
  list.innerHTML = items.map((it, i) => it.msg
    ? `<li class="msg">${esc(it.msg)}</li>`
    : `<li data-i="${i}"><span class="ico${it.fav ? ' star' : ''}">${esc(it.icon || '•')}</span><div><div class="t">${esc(it.title)}</div><div class="s">${esc(it.sub || '')}</div></div>${here && !it.fav ? `<span class="d">${fmtDist(hav([here.lon, here.lat], [it.lon, it.lat]))}</span>` : ''}</li>`).join('');
  list._items = items;
}
function quickList() {
  const items = [];
  if (searchMode === 'dep') items.push({ fav: true, icon: '◎', title: 'Ma position', sub: 'GPS', mine: true });
  if (searchMode === 'dest' || searchMode === 'dep') {
    if (cfg.home) items.push({ ...cfg.home, fav: true, icon: 'M', title: 'Maison', sub: cfg.home.title });
    if (cfg.work) items.push({ ...cfg.work, fav: true, icon: 'T', title: 'Travail', sub: cfg.work.title });
    cfg.recents.forEach(r => items.push({ ...r, icon: '↺' }));
  }
  renderList(items);
}
q.addEventListener('focus', () => { if (!q.value.trim()) quickList(); });
q.addEventListener('input', () => {
  clearTimeout(searchT);
  const t = q.value.trim();
  if (t.length < 3) { searchSeq++; return quickList(); }
  searchT = setTimeout(() => search(t), 350);
});
q.addEventListener('keydown', e => {
  if (e.key === 'Enter') { const it = (list._items || []).find(x => !x.msg); if (it) choose(it); }
  if (e.key === 'Escape') closeSearch();
});
list.addEventListener('click', e => {
  const li = e.target.closest('li[data-i]'); if (!li) return;
  choose(list._items[+li.dataset.i]);
});
function closeSearch() { list.hidden = true; q.value = ''; q.blur(); setMode('dest'); }
document.addEventListener('pointerdown', e => { if (!e.target.closest('#top')) { list.hidden = true; if (searchMode !== 'dest' && !q.value) setMode('dest'); } });

function choose(it) {
  const place = it.mine ? null : { lon: it.lon, lat: it.lat, title: it.fav ? (it.sub || it.title) : it.title, sub: it.fav ? '' : it.sub };
  const label = it.fav && !it.mine ? it.title : it.title;
  if (searchMode === 'home' || searchMode === 'work') {
    cfg[searchMode] = place; save(); renderSettings();
    toast(searchMode === 'home' ? 'Maison enregistrée' : 'Travail enregistré');
    closeSearch(); $('settings').hidden = false; return;
  }
  if (searchMode === 'dep') {
    origin = place ? { ...place, label } : null;
    $('depLabel').textContent = origin ? label : 'ma position';
    closeSearch();
    if (dest) computeRoute();
    return;
  }
  if (!it.fav && place) {
    cfg.recents = [{ lon: place.lon, lat: place.lat, title: place.title, sub: place.sub }, ...cfg.recents.filter(r => hav([r.lon, r.lat], [place.lon, place.lat]) > 40)].slice(0, 6);
    save();
  }
  dest = { ...place, label };
  closeSearch();
  computeRoute();
}
$('depBtn').onclick = () => { setMode('dep'); q.value = ''; q.focus(); quickList(); };

/* Appui long sur la carte = destination */
let lpT = null, lpStart = null;
map.on('touchstart', e => {
  if (e.originalEvent.touches.length !== 1 || nav) return;
  lpStart = e.point; clearTimeout(lpT);
  const ll = e.lngLat;
  lpT = setTimeout(() => pickPoint(ll), 600);
});
map.on('touchmove', e => { if (lpStart && (Math.abs(e.point.x - lpStart.x) > 10 || Math.abs(e.point.y - lpStart.y) > 10)) clearTimeout(lpT); });
map.on('touchend', () => clearTimeout(lpT));
map.on('touchcancel', () => clearTimeout(lpT));
map.on('movestart', () => clearTimeout(lpT));
map.on('contextmenu', e => { if (!nav) pickPoint(e.lngLat); });
async function pickPoint(ll) {
  if (navigator.vibrate) navigator.vibrate(20);
  dest = { lon: ll.lng, lat: ll.lat, label: 'Point sur la carte', title: 'Point sur la carte', sub: '' };
  computeRoute();
  try {
    const r = await fetch(`${PHOTON}/reverse?lat=${ll.lat}&lon=${ll.lng}&lang=fr`);
    const f = (await r.json()).features?.[0];
    if (f && dest && dest.lon === ll.lng) { const l = placeLabel(f); dest.label = l.title; dest.sub = l.sub; renderSheet(); }
  } catch (e) {}
}

/* ---------- Itinéraire ---------- */
let routes = [], sel = 0, route = null, carTime = null, pendingRoute = false, routeSeq = 0;
function valhallaUrl(from, to, costing, extra = {}) {
  const loc0 = { lat: from.lat, lon: from.lon, type: 'break' };
  if (extra.heading != null) { loc0.heading = Math.round(extra.heading); loc0.heading_tolerance = 60; }
  const body = {
    locations: [loc0, { lat: to.lat, lon: to.lon, type: 'break' }],
    costing, language: 'fr-FR', units: 'kilometers'
  };
  if (costing === 'motor_scooter') {
    body.costing_options = { motor_scooter: { top_speed: cfg.vmax, use_primary: cfg.primary, use_hills: 0.5, use_ferry: 0 } };
    if (extra.alternates) body.alternates = extra.alternates;
  }
  return VALHALLA + '?json=' + encodeURIComponent(JSON.stringify(body));
}
async function valhalla(url) {
  const r = await fetch(url);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.trip) {
    const code = j.error_code;
    if (code === 442 || code === 443) throw new Error('Pas de route possible sans autoroute jusque-là (ou point inaccessible).');
    if (code === 171 || code === 170) throw new Error('Point de départ ou d’arrivée trop loin d’une route.');
    if (r.status === 429) throw new Error('Serveur d’itinéraires saturé, réessaie dans quelques secondes.');
    throw new Error(j.error || 'Le calcul d’itinéraire a échoué (' + r.status + ').');
  }
  return j;
}
function parseTrip(trip) {
  const leg = trip.legs[0];
  const coords = decode(leg.shape);
  const cum = [0];
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + hav(coords[i - 1], coords[i]));
  return { coords, cum, man: leg.maneuvers, time: trip.summary.time, len: trip.summary.length * 1000 };
}
function fromPoint() { return origin || (here ? { lon: here.lon, lat: here.lat } : null); }

async function computeRoute(opts = {}) {
  const from = opts.from || fromPoint();
  if (!dest) return;
  pinMarker.setLngLat([dest.lon, dest.lat]).addTo(map);
  if (!from) { pendingRoute = true; showSheetLoading('J’attends ton GPS pour calculer…'); return; }
  const seq = ++routeSeq;
  if (!opts.silent) showSheetLoading('Calcul de l’itinéraire…');
  try {
    const j = await valhalla(valhallaUrl(from, dest, 'motor_scooter', { alternates: opts.silent ? 0 : 2, heading: opts.heading }));
    if (seq !== routeSeq) return;
    routes = [j.trip, ...(j.alternates || []).map(a => a.trip)].map(parseTrip);
    sel = 0; route = routes[0];
    drawRoutes();
    if (opts.silent) return route;
    renderSheet();
    fitRoute();
    carTime = null;
    setTimeout(async () => { // comparaison avec une voiture normale (ce que te dirait un GPS classique)
      try {
        const c = await valhalla(valhallaUrl(from, dest, 'auto'));
        if (seq !== routeSeq) return;
        carTime = c.trip.summary.time; renderSheet();
      } catch (e) {}
    }, 1100);
  } catch (e) {
    if (seq !== routeSeq) return;
    if (opts.silent) throw e;
    routes = []; route = null; drawRoutes();
    showSheetError(e.message === 'Failed to fetch' || e.name === 'TypeError' ? 'Pas de réseau, impossible de calculer l’itinéraire.' : e.message);
  }
}
function drawRoutes() {
  routeFC = { type: 'FeatureCollection', features: routes.map((r, i) => ({ type: 'Feature', properties: { idx: i, sel: i === sel }, geometry: { type: 'LineString', coordinates: r.coords } })) };
  routeFC.features.sort((a, b) => a.properties.sel - b.properties.sel);
  const src = map.getSource('routes'); if (src) src.setData(routeFC);
}
function fitRoute() {
  if (!route) return;
  const b = new maplibregl.LngLatBounds();
  routes.forEach(r => r.coords.forEach(c => b.extend(c)));
  const sh = $('sheet').offsetHeight || 260;
  map.fitBounds(b, { padding: { top: 110, bottom: sh + 30, left: 40, right: 40 }, maxZoom: 16, duration: 700, bearing: 0, pitch: 0 });
}
function selectAlt(i) { sel = +i; route = routes[sel]; drawRoutes(); renderSheet(); }

const sheet = $('sheet');
function openSheet() { sheet.hidden = false; document.body.classList.add('sheet-open'); syncSheetH(); }
function syncSheetH() { requestAnimationFrame(() => document.body.style.setProperty('--sheet-h', sheet.offsetHeight + 'px')); }
function showSheetLoading(msg) {
  openSheet();
  $('sumTime').textContent = '…'; $('sumMeta').textContent = msg;
  $('dest').textContent = dest ? dest.label : ''; $('compare').hidden = true; $('alts').innerHTML = '';
  $('go').disabled = true; $('steps').hidden = true; syncSheetH();
}
function showSheetError(msg) {
  openSheet();
  $('sumTime').textContent = 'Oups'; $('sumMeta').textContent = msg;
  $('compare').hidden = true; $('alts').innerHTML = ''; $('go').disabled = true; syncSheetH();
}
function renderSheet() {
  if (!route) return;
  openSheet();
  const t = corrected(route.time);
  $('sumTime').textContent = fmtDur(t);
  $('sumMeta').textContent = `${fmtDist(route.len)} · arrivée ${fmtClock(new Date(Date.now() + t * 1000))}`;
  $('dest').textContent = (origin ? origin.label + ' → ' : '') + (dest.label || '') + (dest.sub ? ' · ' + dest.sub : '');
  const cmp = $('compare');
  if (carTime) {
    const diff = Math.round((t - carTime) / 60);
    cmp.innerHTML = `Une appli GPS classique t’aurait annoncé <b>${esc(fmtDur(carTime))}</b>` + (diff > 0 ? ` : en vrai, compte <b>${diff} min de plus</b>.` : '.');
    cmp.hidden = false;
  } else cmp.hidden = true;
  $('alts').innerHTML = routes.length > 1 ? routes.map((r, i) =>
    `<button type="button" class="alt${i === sel ? ' on' : ''}" data-i="${i}"><b>${esc(fmtDur(corrected(r.time)))}</b><span>${esc(fmtDist(r.len))}${i === 0 ? ' · conseillé' : ''}</span></button>`).join('') : '';
  $('go').textContent = origin ? 'Guidage dispo depuis ta position' : 'C’est parti';
  $('go').disabled = !!origin;
  renderSteps();
  syncSheetH();
}
function renderSteps() {
  $('steps').innerHTML = route.man.map(m => `<li>${'<svg viewBox="0 0 48 48">' + turnSvg(m.type, '#1a56ff') + '</svg>'}<span>${esc(m.instruction)}</span><span class="k">${m.length > 0 ? esc(fmtDist(m.length * 1000)) : ''}</span></li>`).join('');
}
$('alts').addEventListener('click', e => { const b = e.target.closest('.alt'); if (b) selectAlt(b.dataset.i); });
$('stepsBtn').onclick = () => { $('steps').hidden = !$('steps').hidden; $('stepsBtn').textContent = $('steps').hidden ? 'Étapes' : 'Masquer'; syncSheetH(); };
$('closeSheet').onclick = clearRoute;
function clearRoute() {
  routeSeq++; routes = []; route = null; dest = null; drawRoutes(); pinMarker.remove();
  sheet.hidden = true; document.body.classList.remove('sheet-open');
  $('steps').hidden = true; $('stepsBtn').textContent = 'Étapes';
}

/* ---------- Voix ---------- */
let frVoice = null;
function pickVoice() { const v = speechSynthesis.getVoices(); frVoice = v.find(x => /^fr[-_]FR/i.test(x.lang)) || v.find(x => /^fr/i.test(x.lang)) || null; }
if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
function say(text) {
  if (!cfg.voice || !('speechSynthesis' in window) || !text) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'fr-FR'; if (frVoice) u.voice = frVoice; u.rate = 1.02;
  speechSynthesis.cancel(); speechSynthesis.speak(u);
}

/* ---------- Navigation ---------- */
let nav = null, follow = true, wakeLock = null;
async function keepAwake() {
  try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) {}
}
document.addEventListener('visibilitychange', () => { if (nav && document.visibilityState === 'visible') keepAwake(); });

$('go').onclick = () => {
  if (!route || origin) return;
  if (!here) return toast('J’attends ton GPS…');
  startNav();
};
function startNav() {
  nav = { idx: 0, cur: 0, off: 0, lastReroute: 0, reroutes: 0, rerouting: false, far: new Set(), near: new Set(),
          t0: Date.now(), plannedRaw: route.time, startLen: route.len };
  routes = [route]; sel = 0; drawRoutes();
  sheet.hidden = true; document.body.classList.remove('sheet-open');
  document.body.classList.add('nav');
  $('navTop').hidden = false; $('navBottom').hidden = false; $('top').hidden = true;
  meEl.innerHTML = meArrow; if (lastHeading != null) meMarker.setRotation(lastHeading);
  follow = true; $('recenter').hidden = true;
  keepAwake();
  say('C’est parti. ' + (route.man[0].verbal_pre_transition_instruction || route.man[0].instruction || ''));
  nav.near.add(0); nav.far.add(0);
  navUpdate();
}
function stopNav(arrived) {
  if (!nav) return;
  const n = nav; nav = null;
  try { wakeLock && wakeLock.release(); } catch (e) {} wakeLock = null;
  document.body.classList.remove('nav');
  $('navTop').hidden = true; $('navBottom').hidden = true; $('top').hidden = false; $('recenter').hidden = true;
  map.easeTo({ pitch: 0, bearing: 0, duration: 600 });
  if (arrived) showArrived(n); else if (route) renderSheet();
}
$('stop').onclick = () => stopNav(false);

function snap(pt) { // projette la position sur l'itinéraire -> {i, s (m le long), d (écart m)}
  const c = route.coords, n = c.length, k = Math.cos(rad(pt[1]));
  const P = p => [(p[0] - pt[0]) * 111320 * k, (p[1] - pt[1]) * 110540];
  function scan(a, b) {
    let best = { d: Infinity, i: 0, t: 0 };
    for (let i = a; i < b; i++) {
      const A = P(c[i]), B = P(c[i + 1]), dx = B[0] - A[0], dy = B[1] - A[1], L = dx * dx + dy * dy;
      let t = L ? -(A[0] * dx + A[1] * dy) / L : 0; t = Math.max(0, Math.min(1, t));
      const x = A[0] + t * dx, y = A[1] + t * dy, d = Math.hypot(x, y);
      if (d < best.d) best = { d, i, t };
    }
    return best;
  }
  let b = scan(Math.max(0, nav.idx - 5), Math.min(n - 1, nav.idx + 400));
  if (b.d > 60) { const g = scan(0, n - 1); if (g.d < b.d) b = g; }
  const s = route.cum[b.i] + b.t * (route.cum[b.i + 1] - route.cum[b.i] || 0);
  return { i: b.i, s, d: b.d };
}

function navUpdate() {
  if (!nav || !route || !here) return;
  const pt = [here.lon, here.lat];
  const kmh = here.speed != null ? Math.round(here.speed * 3.6) : null;
  $('spdVal').textContent = kmh != null ? kmh : '–';
  $('speed').classList.toggle('over', kmh != null && kmh > cfg.vmax + 3);
  if (follow) {
    const H = map.getContainer().clientHeight;
    map.easeTo({ center: pt, bearing: lastHeading ?? map.getBearing(), pitch: 50, zoom: (here.speed ?? 0) > 9 ? 16.6 : 17.2,
                 padding: { top: Math.round(H * 0.42), bottom: 90, left: 0, right: 0 }, duration: 950, easing: t => t });
  }
  if (nav.rerouting) return;
  const sn = snap(pt);
  // Hors itinéraire ?
  const tol = Math.max(40, Math.min(here.acc * 1.5, 90));
  if (sn.d > tol && here.acc < 60) nav.off++; else nav.off = 0;
  if (nav.off >= 3 && Date.now() - nav.lastReroute > 8000) return reroute();
  if (sn.d <= tol) nav.idx = sn.i;
  const s = sn.s, man = route.man, cum = route.cum, total = cum[cum.length - 1];
  // manœuvre en cours = dernière dont le début est derrière nous
  let cur = 0;
  for (let k = 0; k < man.length; k++) if (cum[man[k].begin_shape_index] <= s + 3) cur = k;
  nav.cur = cur;
  const next = man[cur + 1];
  const left = total - s;
  // Temps restant
  const m = man[cur], b0 = cum[m.begin_shape_index], e0 = cum[m.end_shape_index];
  let rem = m.time * (e0 > b0 ? Math.max(0, Math.min(1, (e0 - s) / (e0 - b0))) : 0);
  for (let k = cur + 1; k < man.length; k++) rem += man[k].time;
  rem = corrected(rem);
  $('etaTime').textContent = fmtClock(new Date(Date.now() + rem * 1000));
  $('etaMeta').textContent = `${fmtDur(rem)} · ${fmtDist(left)}`;
  // Arrivée
  const last = man[man.length - 1];
  if (left < 40 || (!next && [4, 5, 6].includes(m.type))) {
    say(last.verbal_pre_transition_instruction || 'Vous êtes arrivé.');
    return stopNav(true);
  }
  if (!next) return;
  const dNext = cum[next.begin_shape_index] - s;
  $('turnIcon').innerHTML = turnSvg(next.type);
  $('tDist').textContent = fmtDist(dNext);
  $('tInstr').textContent = next.instruction || '';
  const after = man[cur + 2];
  $('tThen').textContent = after && (cum[after.begin_shape_index] - cum[next.begin_shape_index]) < 250 ? 'Puis ' + lowerFirst(after.instruction || '') : '';
  // Voix : annonce à ~20 s et juste avant
  const v = Math.max(here.speed ?? 8, 6);
  const farD = Math.max(160, v * 20), nearD = Math.max(35, v * 4);
  const id = cur + 1;
  if (!nav.near.has(id) && dNext <= nearD) {
    nav.near.add(id); nav.far.add(id);
    say(next.verbal_pre_transition_instruction || next.instruction);
  } else if (!nav.far.has(id) && dNext <= farD && dNext > nearD * 1.6) {
    nav.far.add(id);
    say('Dans ' + voiceDist(dNext) + ', ' + lowerFirst(next.verbal_transition_alert_instruction || next.verbal_pre_transition_instruction || next.instruction));
  }
}
async function reroute() {
  nav.rerouting = true; nav.lastReroute = Date.now(); nav.off = 0; nav.reroutes++;
  $('tInstr').textContent = 'Recalcul de l’itinéraire…'; $('tDist').textContent = '';
  say('Recalcul.');
  try {
    await computeRoute({ silent: true, from: { lon: here.lon, lat: here.lat }, heading: lastHeading });
    if (!nav) return;
    nav.idx = 0; nav.far = new Set([0]); nav.near = new Set([0]);
  } catch (e) {
    toast('Recalcul impossible : ' + (e.message || 'réseau'));
  }
  if (nav) { nav.rerouting = false; navUpdate(); }
}
map.on('dragstart', () => { if (nav) { follow = false; $('recenter').hidden = false; } });
$('recenter').onclick = () => { follow = true; $('recenter').hidden = true; navUpdate(); };

function showArrived(n) {
  const real = (Date.now() - n.t0) / 1000;
  const planned = corrected(n.plannedRaw);
  const ratio = real / n.plannedRaw;
  let txt = `Trajet réel : <b>${esc(fmtDur(real))}</b> · prévu : <b>${esc(fmtDur(planned))}</b>.`;
  const ok = n.reroutes === 0 && real > 300;
  const suggested = Math.max(-20, Math.min(50, Math.round((cfg.corr + (ratio - 1) * 100) / 2)));
  if (ok && Math.abs(suggested - cfg.corr) >= 2) {
    txt += ` Je peux ajuster tes prochaines estimations à <b>${suggested > 0 ? '+' : ''}${suggested} %</b>.`;
    $('applyCorr').hidden = false; $('applyCorr').onclick = () => { cfg.corr = suggested; save(); renderSettings(); $('arrived').hidden = true; toast('Estimations ajustées'); };
  } else $('applyCorr').hidden = true;
  $('arrTxt').innerHTML = txt;
  $('arrived').hidden = false;
  clearRoute();
}
$('closeArrived').onclick = () => { $('arrived').hidden = true; };

/* ---------- Réglages ---------- */
function renderSettings() {
  $('vmax').value = cfg.vmax; $('vmaxVal').textContent = cfg.vmax + ' km/h'; $('badge').textContent = cfg.vmax;
  $('corr').value = cfg.corr; $('corrVal').textContent = (cfg.corr > 0 ? '+' : '') + cfg.corr + ' %';
  $('voice').checked = cfg.voice;
  [...$('primarySeg').children].forEach(b => b.classList.toggle('on', +b.dataset.v === cfg.primary));
  $('homeLbl').textContent = cfg.home ? cfg.home.title : 'non définie';
  $('workLbl').textContent = cfg.work ? cfg.work.title : 'non défini';
}
let dirty = false;
$('vmax').oninput = e => { cfg.vmax = +e.target.value; dirty = true; save(); renderSettings(); };
$('corr').oninput = e => { cfg.corr = +e.target.value; save(); renderSettings(); if (route && !nav) renderSheet(); };
$('voice').onchange = e => { cfg.voice = e.target.checked; save(); if (cfg.voice) say('Voix activée.'); };
$('primarySeg').onclick = e => { const b = e.target.closest('button'); if (!b) return; cfg.primary = +b.dataset.v; dirty = true; save(); renderSettings(); };
document.querySelectorAll('[data-fav]').forEach(b => b.onclick = () => {
  $('settings').hidden = true; setMode(b.dataset.fav); q.value = ''; q.focus(); renderList([]);
});
$('gear').onclick = () => { renderSettings(); dirty = false; $('settings').hidden = false; };
$('closeSettings').onclick = () => { $('settings').hidden = true; if (dirty && dest && !nav) computeRoute(); dirty = false; };
$('settings').addEventListener('click', e => { if (e.target.id === 'settings') $('closeSettings').onclick(); });
renderSettings();

/* ---------- Hors ligne (coquille de l'appli) ---------- */
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

window.__r45 = { map, cfg, get route() { return route; }, get nav() { return nav; }, onPos, decode, snap: p => snap(p) };
})();
