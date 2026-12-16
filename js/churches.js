// Connect page: the list of our churches, the map, and "find the church nearest me".
// Two maps share one box:
//   all the churches  - our own map (Leaflet in js/vendor/leaflet, OpenStreetMap
//                       pictures) with a pin for each church;
//   one chosen church - Google's map of that church (the embed can show one place only).
// If our own map cannot be drawn, the Google map of a church is all there is.
//
// The list comes from the church app (NH_CONFIG.churchesEndpoint), where the
// churches and their map points are kept. If the app can't be reached, the copy
// in js/churches.json is used instead, so the page always has a list.
// The visitor's location is only used here, in the browser, to measure distance.
// It is never sent anywhere.
(function () {
  var root = document.getElementById('church-picker');
  if (!root) return;

  var listEl = document.getElementById('church-list');
  var mapEl = document.getElementById('church-map');
  var nearBtn = document.getElementById('church-near');
  var statusEl = document.getElementById('church-status');

  var map = null;       // the Leaflet map (null when the library did not load)
  var pins = {};        // church id -> marker
  var youPin = null;    // where the visitor is, after "nearest me"
  var allBtn = document.getElementById('church-all');
  var bar = document.getElementById('church-bar');      // above Google's map: the way back, and "Open in Google Maps"
  var openLink = document.getElementById('church-open');
  var frame = null;     // Google's map of the chosen church
  var frameNote = null;
  var ownMapFailed = false; // our own map could not be drawn: only the Google map is used

  var churches = [];
  var selected = null;

  // ---- small helpers ----
  function lang() { return typeof nhGetLang === 'function' ? nhGetLang() : 'en'; }

  // An element whose text follows the language switch (js/script.js re-reads data-en / data-np).
  function text(tag, cls, en, np) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    setText(el, en, np);
    return el;
  }
  function setText(el, en, np) {
    el.setAttribute('data-en', en);
    el.setAttribute('data-np', np || en);
    el.textContent = lang() === 'np' ? (np || en) : en;
  }
  function npDigits(s) {
    return String(s).replace(/[0-9]/g, function (d) { return '०१२३४५६७८९'.charAt(+d); });
  }
  function hasPoint(c) {
    return typeof c.lat === 'number' && typeof c.lng === 'number' && isFinite(c.lat) && isFinite(c.lng) &&
      Math.abs(c.lat) <= 90 && Math.abs(c.lng) <= 180 && !(c.lat === 0 && c.lng === 0);
  }
  // Distance in km between two points on the earth (haversine).
  function km(aLat, aLng, bLat, bLng) {
    var R = 6371, rad = Math.PI / 180;
    var dLat = (bLat - aLat) * rad, dLng = (bLng - aLng) * rad;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function kmText(d) {
    var n = d < 10 ? Math.round(d * 10) / 10 : Math.round(d);
    return { en: 'About ' + n + ' km away', np: 'करिब ' + npDigits(n) + ' किमी टाढा' };
  }
  function clean(v) { return typeof v === 'string' ? v.trim() : ''; }

  // Keep only what the page uses, as plain text.
  function tidy(list) {
    if (!Array.isArray(list)) return [];
    return list.filter(function (c) { return c && clean(c.name); }).map(function (c) {
      return {
        id: clean(c.id) || clean(c.code) || clean(c.name),
        // the short name used in a link to this church: connect?church=ktm
        slug: (clean(c.code) || clean(c.id)).toLowerCase().replace(/[^a-z0-9_-]/g, ''),
        name: clean(c.name), name_ne: clean(c.name_ne),
        address: clean(c.address), address_ne: clean(c.address_ne),
        plus_code: clean(c.plus_code),
        service_times: clean(c.service_times), service_times_ne: clean(c.service_times_ne),
        phone: clean(c.phone),
        is_central: c.is_central === true,
        lat: c.lat, lng: c.lng,
        km: null
      };
    });
  }

  // ---- loading: the app first, then the copy kept with the site ----
  function getJson(url, ms) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () { reject(new Error('timeout')); }, ms);
      fetch(url, { credentials: 'omit' }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).then(function (d) {
        clearTimeout(timer);
        var list = tidy(d && d.churches);
        if (!list.length) throw new Error('empty list');
        resolve(list);
      }).catch(function (e) { clearTimeout(timer); reject(e); });
    });
  }

  function load() {
    var live = window.NH_CONFIG && NH_CONFIG.churchesEndpoint;
    var fallback = function () { return getJson('js/churches.json?v=' + (root.getAttribute('data-v') || ''), 8000); };
    var first = live ? getJson(live, 6000).then(function (l) { root.setAttribute('data-source', 'app'); return l; }) : Promise.reject(new Error('no endpoint'));
    return first.catch(function () {
      return fallback().then(function (l) { root.setAttribute('data-source', 'copy'); return l; });
    });
  }

  // ---- the map ----
  function pinIcon(on) {
    return L.divIcon({
      className: 'church-pin' + (on ? ' on' : ''),
      html: '<svg viewBox="0 0 32 42" width="32" height="42" aria-hidden="true">' +
        '<path class="pin-body" d="M16 1.5C8 1.5 1.5 8 1.5 16c0 10.2 14.5 24.5 14.5 24.5S30.5 26.2 30.5 16C30.5 8 24 1.5 16 1.5z"/>' +
        '<path class="pin-cross" d="M15.2 5h1.6v2h1.8v1.5h-1.8v1.7l5.2 4.3v9.5h-4v-4.5a2 2 0 0 0-4 0V24h-4v-9.5l5.2-4.3V8.5h-1.8V7h1.8z"/></svg>',
      iconSize: [32, 42], iconAnchor: [16, 41]
    });
  }
  function makeFrame() {
    if (frame) return;
    frame = document.createElement('iframe');
    frame.id = 'church-frame';
    frame.hidden = true;
    frame.setAttribute('loading', 'lazy');
    frame.setAttribute('allowfullscreen', '');
    frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    frameNote = text('p', 'church-frame-note', 'This church is not on the map yet.', 'यो चर्च अझै नक्सामा छैन।');
    frameNote.hidden = true;
    mapEl.parentNode.appendChild(frame);
    mapEl.parentNode.appendChild(frameNote);
  }
  // One church: Google's map of it takes the place of the map of all churches.
  function showOne(c) {
    makeFrame();
    if (!hasPoint(c)) {
      if (!ownMapFailed) return showAllChurches();
      frame.hidden = true;
      frameNote.hidden = false;
      if (bar) bar.hidden = true;
      return;
    }
    // t=h: the satellite picture with road and place names on it
    var src = 'https://www.google.com/maps?q=' + c.lat + ',' + c.lng + '&z=17&t=h&output=embed';
    if (frame.getAttribute('src') !== src) frame.setAttribute('src', src);
    frame.setAttribute('title', c.name);
    frame.hidden = false;
    frameNote.hidden = true;
    mapEl.hidden = true;
    if (allBtn) allBtn.hidden = ownMapFailed;
    // the same place in the Google Maps app or site, with everything Google offers there
    if (openLink) openLink.href = 'https://www.google.com/maps/search/?api=1&query=' + c.lat + ',' + c.lng;
    if (bar) bar.hidden = false;
    root.setAttribute('data-view', 'one');
  }
  // Back to our own map with every church on it.
  function showAllChurches() {
    if (!map) return;
    if (frame) { frame.hidden = true; frameNote.hidden = true; }
    mapEl.hidden = false;
    if (bar) bar.hidden = true;
    root.setAttribute('data-view', 'all');
    map.invalidateSize();
    showAll(false);
  }
  // Our own map cannot be drawn (the library or the map pictures did not load):
  // the Google map of a church is used alone, starting with the first church.
  function useFrame() {
    if (ownMapFailed || !mapEl) return;
    ownMapFailed = true;
    if (map) { map.remove(); map = null; }
    pins = {};
    youPin = null;
    mapEl.hidden = true;
    if (allBtn) allBtn.hidden = true;
    if (bar) bar.hidden = true;
    root.setAttribute('data-map', 'google');
    var c = selected || churches.filter(hasPoint)[0] || churches[0];
    if (c) select(c, 'start');
  }

  function startMap() {
    if (!mapEl) return;
    if (!window.L) return useFrame();
    try {
      map = L.map(mapEl, { scrollWheelZoom: false, zoomControl: true, attributionControl: true });
    } catch (e) { map = null; return useFrame(); }
    root.setAttribute('data-map', 'own');
    var tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
    });
    // no map picture at all (blocked, or the map service is down): use the Google map
    var got = 0, missed = 0;
    tiles.on('tileload', function () { got++; });
    tiles.on('tileerror', function () { missed++; if (!got && missed >= 4) useFrame(); });
    setTimeout(function () { if (!got && map) useFrame(); }, 9000);
    tiles.addTo(map);
    // the wheel moves the page until the map has been clicked
    map.on('click', function () { map.scrollWheelZoom.enable(); });
    mapEl.addEventListener('mouseleave', function () { map.scrollWheelZoom.disable(); });
    if (allBtn) allBtn.addEventListener('click', clearChoice);
    churches.forEach(function (c) {
      if (!hasPoint(c)) return;
      var m = L.marker([c.lat, c.lng], { icon: pinIcon(false), title: c.name, alt: c.name, keyboard: true });
      m.on('click', function () { select(c, 'pin'); });
      // the name beside the pin, without the words every church shares; pressing the name
      // chooses the church too (Leaflet passes a press on the name to the pin)
      m.nhLabel = text('span', '', shortName(c.name), shortNameNe(c.name_ne) || shortName(c.name));
      m.nhSide = '';
      m.addTo(map);
      pins[c.id] = m;
    });
    root.setAttribute('data-view', 'all');
    map.on('zoomend', placeLabels);
    showAll(false);
    placeLabels();
  }
  // A name goes to the right of its pin, unless another pin sits just to the
  // right on about the same line: then it goes to the left, so two names never
  // cover each other. Worked out again whenever the map is zoomed.
  function placeLabels() {
    if (!map) return;
    var ids = Object.keys(pins);
    var at = {};
    ids.forEach(function (id) { at[id] = map.latLngToContainerPoint(pins[id].getLatLng()); });
    ids.forEach(function (id) {
      var crowded = ids.some(function (o) {
        var dx = at[o].x - at[id].x;
        return o !== id && Math.abs(at[o].y - at[id].y) < 28 && dx > 0 && dx < 150;
      });
      var side = crowded ? 'left' : 'right';
      var m = pins[id];
      if (m.nhSide === side) return;
      m.nhSide = side;
      m.unbindTooltip();
      m.bindTooltip(m.nhLabel, { permanent: true, direction: side, offset: [side === 'left' ? -13 : 13, -25], className: 'church-label', interactive: true });
    });
  }
  function shortName(n) { return n.replace(/^New Hope\s+/i, '').replace(/\s+Church$/i, '') || n; }
  function shortNameNe(n) { return n ? (n.replace(/^न्य[ुू]\s*ह[ाो]+[ेे]?प\s+/, '').replace(/\s+चर्च$/, '') || n) : ''; }
  function points() {
    return churches.filter(hasPoint).map(function (c) { return [c.lat, c.lng]; });
  }
  function showAll(animate) {
    if (!map) return;
    var pts = points();
    if (!pts.length) return map.setView([27.7, 85.3], 8);
    if (pts.length === 1) return map.setView(pts[0], 13);
    map.fitBounds(pts, { padding: [36, 36], animate: animate });
  }

  // ---- the list ----
  function line(kind, en, np) {
    var el = text('span', 'church-line church-' + kind, en, np);
    return el;
  }
  function mapsLink(c) { return 'https://www.google.com/maps/dir/?api=1&destination=' + c.lat + ',' + c.lng; }
  // ---- a link to one church: connect?church=ktm ----
  function pageLink(c) {
    return location.origin + location.pathname + (c && c.slug ? '?church=' + encodeURIComponent(c.slug) : '');
  }
  // the address bar follows the choice, so the page can be bookmarked or sent as it is
  function setAddress(c) {
    try { history.replaceState(null, '', pageLink(c) + (c ? '' : location.hash)); } catch (e) { /* not allowed here */ }
  }
  function wantedChurch() {
    var m = /[?&]church=([^&#]+)/.exec(location.search);
    if (!m) return null;
    var want = decodeURIComponent(m[1]).toLowerCase();
    return churches.filter(function (c) { return c.slug === want || c.id.toLowerCase() === want; })[0] || null;
  }

  // Send a church to someone: its name, where and when, the place on Google Maps
  // and a link back to this page with the church already chosen. The phone's
  // share sheet (WhatsApp, Messenger, SMS) when there is one, otherwise copied.
  function share(c, btn) {
    var np = lang() === 'np';
    var name = np ? (c.name_ne || c.name) : c.name;
    var lines = [name];
    var where = np ? (c.address_ne || c.address || c.plus_code) : (c.address || c.plus_code);
    if (where) lines.push(where);
    if (c.service_times) lines.push(np ? (c.service_times_ne || c.service_times) : c.service_times);
    if (hasPoint(c)) lines.push((np ? 'नक्सा: ' : 'Map: ') + 'https://www.google.com/maps/search/?api=1&query=' + c.lat + ',' + c.lng);
    var link = pageLink(c);
    var all = lines.join('\n') + '\n' + link;
    var label = btn.getAttribute('data-en'), labelNp = btn.getAttribute('data-np');
    var copied = function () {
      setText(btn, 'Copied. Paste it in a message', 'कपी भयो। सन्देशमा टाँस्नुहोस्');
      setTimeout(function () { setText(btn, label, labelNp); }, 3000);
    };
    // No share sheet, and copying not allowed: the message is shown in the card
    // to copy by hand. Never a pop-up from the browser.
    var showIt = function () {
      var more = btn.closest ? btn.closest('.church-more') : null;
      if (!more) return;
      var box = more.querySelector('.church-sharebox');
      if (!box) {
        box = document.createElement('textarea');
        box.className = 'church-sharebox';
        box.readOnly = true;
        box.rows = lines.length + 2;
        box.setAttribute('aria-label', np ? 'पठाउने सन्देश' : 'Message to send');
        more.appendChild(box);
      }
      box.value = all;
      box.focus();
      box.select();
      setText(btn, 'Copy the text below', 'तलको पाठ कपी गर्नुहोस्');
      setTimeout(function () { setText(btn, label, labelNp); }, 4000);
    };
    // Copying the older way, for pages the browser does not let use the clipboard directly.
    var oldCopy = function () {
      var t = document.createElement('textarea');
      t.value = all;
      t.setAttribute('readonly', '');
      t.style.position = 'fixed';
      t.style.top = '0';
      t.style.opacity = '0';
      document.body.appendChild(t);
      t.select();
      t.setSelectionRange(0, all.length);
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(t);
      if (ok) copied(); else showIt();
    };
    if (navigator.share) {
      navigator.share({ title: name, text: lines.join('\n'), url: link }).catch(function (e) {
        if (!e || e.name !== 'AbortError') oldCopy(); // closing the share sheet is not a failure
      });
    } else if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(all).then(copied, oldCopy);
    } else {
      oldCopy();
    }
  }
  function render() {
    listEl.textContent = '';
    churches.forEach(function (c) {
      var on = !!selected && selected.id === c.id;
      var item = document.createElement('div');
      item.className = 'church-item' + (on ? ' active' : '');
      item.setAttribute('data-id', c.id);

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'church-pick';
      btn.setAttribute('aria-expanded', on ? 'true' : 'false');
      var top = document.createElement('span');
      top.className = 'church-top';
      top.appendChild(text('strong', '', c.name, c.name_ne));
      if (c.km !== null) { var t = kmText(c.km); top.appendChild(text('span', 'church-km', t.en, t.np)); }
      else if (c.is_central) top.appendChild(text('span', 'church-tag', 'Central church', 'केन्द्रीय चर्च'));
      btn.appendChild(top);
      var where = c.address || c.plus_code;
      if (where) btn.appendChild(line('where', where, c.address_ne || where));
      if (c.service_times) btn.appendChild(line('when', c.service_times, c.service_times_ne || c.service_times));
      btn.appendChild(hasPoint(c) ? text('span', 'church-hint', 'Show on the map', 'नक्सामा हेर्नुहोस्') : text('span', 'church-hint', 'More', 'थप'));
      btn.addEventListener('click', function () { select(c, 'list'); });
      item.appendChild(btn);
      var x = document.createElement('button');
      x.type = 'button';
      x.className = 'church-close';
      x.textContent = '\u00d7';
      x.setAttribute('aria-label', lang() === 'np' ? 'सबै चर्च देखाउनुहोस्' : 'Show all churches');
      x.addEventListener('click', clearChoice);
      item.appendChild(x);

      // what a visitor does next, shown for the chosen church only
      var more = document.createElement('div');
      more.className = 'church-more';
      more.hidden = !on;
      if (!hasPoint(c)) more.appendChild(text('p', 'church-nomap', 'This church is not on the map yet.', 'यो चर्च अझै नक्सामा छैन।'));
      if (!c.service_times) {
        var ask = text('a', 'church-ask', 'Ask us about service times', 'आराधनाको समयबारे सोध्नुहोस्');
        ask.href = '#contact-form';
        more.appendChild(ask);
      }
      var acts = document.createElement('div');
      acts.className = 'church-acts';
      if (hasPoint(c)) {
        var a = text('a', 'btn btn-primary church-act', 'Get directions', 'बाटो हेर्नुहोस्');
        a.href = mapsLink(c);
        a.target = '_blank';
        a.rel = 'noopener';
        acts.appendChild(a);
      }
      var tel = c.phone.replace(/[^0-9+]/g, '');
      if (tel.length >= 7) {
        var p = text('a', 'btn btn-ghost church-act', 'Call ' + c.phone, 'फोन गर्नुहोस् ' + c.phone);
        p.href = 'tel:' + tel;
        acts.appendChild(p);
      }
      var sh = hasPoint(c) ? text('button', 'btn btn-ghost church-act', 'Share location', 'स्थान पठाउनुहोस्')
        : text('button', 'btn btn-ghost church-act', 'Share', 'पठाउनुहोस्');
      sh.type = 'button';
      sh.addEventListener('click', function () { share(c, sh); });
      acts.appendChild(sh);
      if (acts.children.length) more.appendChild(acts);
      item.appendChild(more);
      listEl.appendChild(item);
    });
    var all = text('button', 'church-showall', 'Show all ' + churches.length + ' churches', 'सबै ' + npDigits(churches.length) + ' चर्च देखाउनुहोस्');
    all.type = 'button';
    all.addEventListener('click', clearChoice);
    listEl.appendChild(all);
    listEl.classList.toggle('one', !!selected);
  }

  // Back to every church: the list in full, and the map of all of them.
  function clearChoice() {
    listEl.classList.remove('one');
    if (ownMapFailed) return; // the Google map always needs a church: only the list opens up
    selected = null;
    setAddress(null);
    Array.prototype.forEach.call(listEl.querySelectorAll('.church-item'), function (item) {
      item.classList.remove('active');
      var b = item.querySelector('.church-pick'), m = item.querySelector('.church-more');
      if (b) b.setAttribute('aria-expanded', 'false');
      if (m) m.hidden = true;
    });
    Object.keys(pins).forEach(function (id) { pins[id].setIcon(pinIcon(false)); pins[id].setZIndexOffset(0); });
    showAllChurches();
  }

  // from: 'list' (a card was pressed), 'pin' (a pin on the map), 'near', or 'start'
  function select(c, from) {
    selected = c;
    listEl.classList.add('one'); // only the chosen church stays in the list, until it is closed
    if (from !== 'start') setAddress(c);
    Array.prototype.forEach.call(listEl.querySelectorAll('.church-item'), function (item) {
      var on = item.getAttribute('data-id') === c.id;
      item.classList.toggle('active', on);
      var b = item.querySelector('.church-pick'), m = item.querySelector('.church-more');
      if (b) b.setAttribute('aria-expanded', on ? 'true' : 'false');
      if (m) m.hidden = !on;
    });
    Object.keys(pins).forEach(function (id) {
      pins[id].setIcon(pinIcon(id === c.id));
      pins[id].setZIndexOffset(id === c.id ? 1000 : 0);
    });
    if (ownMapFailed) return showOne(c);
    if (!map || from === 'start') return;
    showOne(c);
  }

  function say(en, np) {
    setText(statusEl, en, np);
    statusEl.classList.remove('found');
    statusEl.hidden = false;
  }

  // ---- "find the church nearest me" ----
  function nearMe() {
    if (!navigator.geolocation) {
      return say('This browser cannot tell where you are. Please choose a church from the list.', 'यो ब्राउजरले तपाईं कहाँ हुनुहुन्छ भन्न सक्दैन। कृपया सूचीबाट चर्च छान्नुहोस्।');
    }
    nearBtn.disabled = true;
    say('Finding where you are…', 'तपाईं कहाँ हुनुहुन्छ खोज्दै…');
    navigator.geolocation.getCurrentPosition(function (pos) {
      nearBtn.disabled = false;
      var lat = pos.coords.latitude, lng = pos.coords.longitude;
      churches.forEach(function (c) { c.km = hasPoint(c) ? km(lat, lng, c.lat, c.lng) : null; });
      // nearest first; churches without a map point keep their order at the end
      var withKm = churches.filter(function (c) { return c.km !== null; }).sort(function (a, b) { return a.km - b.km; });
      var without = churches.filter(function (c) { return c.km === null; });
      churches = withKm.concat(without);
      if (!withKm.length) {
        render();
        return say('None of our churches is on the map yet. Please choose one from the list.', 'हाम्रा कुनै पनि चर्च अझै नक्सामा छैनन्। कृपया सूचीबाट छान्नुहोस्।');
      }
      if (map) {
        if (youPin) youPin.setLatLng([lat, lng]);
        else youPin = L.marker([lat, lng], { icon: L.divIcon({ className: 'you-pin', html: '<span></span>', iconSize: [18, 18], iconAnchor: [9, 9] }), interactive: false, keyboard: false }).addTo(map);
      }
      selected = withKm[0];
      render();
      select(withKm[0], 'near');
      var t = kmText(withKm[0].km);
      say('Nearest to you: ' + withKm[0].name + '. ' + t.en + ', in a straight line.',
        'तपाईंको सबैभन्दा नजिक: ' + (withKm[0].name_ne || withKm[0].name) + '। ' + t.np + ', सिधा रेखामा।');
      statusEl.classList.add('found');
    }, function (err) {
      nearBtn.disabled = false;
      if (err && err.code === 1) {
        say('Location is turned off for this site. Allow it in your browser, or choose a church from the list.', 'यो साइटका लागि स्थान बन्द छ। ब्राउजरमा अनुमति दिनुहोस्, वा सूचीबाट चर्च छान्नुहोस्।');
      } else {
        say('We could not find where you are. Please choose a church from the list.', 'तपाईं कहाँ हुनुहुन्छ पत्ता लागेन। कृपया सूचीबाट चर्च छान्नुहोस्।');
      }
    }, { enableHighAccuracy: false, timeout: 12000, maximumAge: 300000 });
  }

  // "Say hello" shows the central church's address and service times when the app has them
  function fillCentral() {
    var c = churches.filter(function (x) { return x.is_central; })[0];
    if (!c) return;
    var a = document.getElementById('central-address'), w = document.getElementById('central-times');
    if (a && c.address) setText(a, c.address, c.address_ne || c.address);
    if (w && c.service_times) setText(w, c.service_times, c.service_times_ne || c.service_times);
  }

  // ---- start ----
  load().then(function (list) {
    churches = list;
    var wanted = wantedChurch();   // the page was opened with a link to one church
    if (wanted) selected = wanted;
    startMap();   // all the churches; nothing is chosen until the visitor picks one
    render();
    if (wanted) {
      select(wanted, 'link');
      var sec = document.getElementById('visit-map');
      if (sec && sec.scrollIntoView) sec.scrollIntoView();
    }
    fillCentral();
    nearBtn.hidden = false;
    nearBtn.addEventListener('click', nearMe);
    root.setAttribute('data-ready', '1');
  }).catch(function () {
    // neither the app nor the copy could be read
    listEl.textContent = '';
    listEl.appendChild(text('p', 'church-status', 'The list of churches could not be loaded. Please try again later.', 'चर्चहरूको सूची खोल्न सकिएन। कृपया पछि फेरि प्रयास गर्नुहोस्।'));
    root.setAttribute('data-ready', '0');
  });
})();
