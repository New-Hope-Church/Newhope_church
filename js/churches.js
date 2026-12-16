// Connect page: the list of our churches, the map, and "find the church nearest me".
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
  var frame = document.getElementById('church-map');
  var noMap = document.getElementById('church-nomap');
  var detail = document.getElementById('church-detail');
  var nearBtn = document.getElementById('church-near');
  var statusEl = document.getElementById('church-status');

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

  // ---- drawing ----
  function render() {
    listEl.textContent = '';
    churches.forEach(function (c) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'church-item' + (selected && selected.id === c.id ? ' active' : '');
      btn.setAttribute('data-id', c.id);
      btn.setAttribute('aria-pressed', selected && selected.id === c.id ? 'true' : 'false');
      btn.appendChild(text('strong', '', c.name, c.name_ne));
      if (c.is_central) btn.appendChild(text('span', 'church-tag', 'Central church', 'केन्द्रीय चर्च'));
      var where = c.address || c.plus_code;
      if (where) btn.appendChild(text('span', '', where, c.address_ne || where));
      if (c.km !== null) { var t = kmText(c.km); btn.appendChild(text('span', 'church-km', t.en, t.np)); }
      btn.addEventListener('click', function () { select(c, true); });
      listEl.appendChild(btn);
    });
  }

  function select(c, byHand) {
    selected = c;
    Array.prototype.forEach.call(listEl.children, function (b) {
      var on = b.getAttribute('data-id') === c.id;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });

    if (hasPoint(c)) {
      var src = 'https://www.google.com/maps?q=' + c.lat + ',' + c.lng + '&z=15&output=embed';
      if (frame.getAttribute('src') !== src) frame.setAttribute('src', src);
      frame.setAttribute('title', c.name);
      frame.hidden = false;
      noMap.hidden = true;
    } else {
      frame.hidden = true;
      noMap.hidden = false;
    }

    detail.textContent = '';
    detail.appendChild(text('strong', 'church-detail-name', c.name, c.name_ne));
    var where = c.address || c.plus_code;
    if (where) detail.appendChild(text('span', '', where, c.address_ne || where));
    if (c.service_times) detail.appendChild(text('span', '', 'Services: ' + c.service_times, 'सेवा: ' + (c.service_times_ne || c.service_times)));
    if (c.km !== null) { var t = kmText(c.km); detail.appendChild(text('span', 'church-km', t.en, t.np)); }
    var links = document.createElement('span');
    links.className = 'church-links';
    if (hasPoint(c)) {
      var a = text('a', '', 'Get directions', 'बाटो हेर्नुहोस्');
      a.href = 'https://www.google.com/maps/dir/?api=1&destination=' + c.lat + ',' + c.lng;
      a.target = '_blank';
      a.rel = 'noopener';
      links.appendChild(a);
    }
    var tel = c.phone.replace(/[^0-9+]/g, '');
    if (tel.length >= 7) {
      var p = document.createElement('a');
      p.href = 'tel:' + tel;
      p.textContent = c.phone;
      links.appendChild(p);
    }
    if (links.children.length) detail.appendChild(links);
    detail.hidden = false;

    // on a phone the map is above the list: bring it back into view after a tap
    if (byHand && window.matchMedia && window.matchMedia('(max-width: 760px)').matches && root.scrollIntoView) {
      root.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function say(en, np) {
    setText(statusEl, en, np);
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
      selected = withKm[0];
      render();
      select(withKm[0], false);
      var t = kmText(withKm[0].km);
      say('Nearest to you: ' + withKm[0].name + '. ' + t.en + ', in a straight line.',
        'तपाईंको सबैभन्दा नजिक: ' + (withKm[0].name_ne || withKm[0].name) + '। ' + t.np + ', सिधा रेखामा।');
    }, function (err) {
      nearBtn.disabled = false;
      if (err && err.code === 1) {
        say('Location is turned off for this site. Allow it in your browser, or choose a church from the list.', 'यो साइटका लागि स्थान बन्द छ। ब्राउजरमा अनुमति दिनुहोस्, वा सूचीबाट चर्च छान्नुहोस्।');
      } else {
        say('We could not find where you are. Please choose a church from the list.', 'तपाईं कहाँ हुनुहुन्छ पत्ता लागेन। कृपया सूचीबाट चर्च छान्नुहोस्।');
      }
    }, { enableHighAccuracy: false, timeout: 12000, maximumAge: 300000 });
  }

  // ---- start ----
  load().then(function (list) {
    churches = list;
    selected = churches[0];
    render();
    select(churches[0], false);
    nearBtn.hidden = false;
    nearBtn.addEventListener('click', nearMe);
    root.setAttribute('data-ready', '1');
  }).catch(function () {
    // neither the app nor the copy could be read: the map of the central church stays
    listEl.textContent = '';
    listEl.appendChild(text('p', 'church-status', 'The list of churches could not be loaded. Please try again later.', 'चर्चहरूको सूची खोल्न सकिएन। कृपया पछि फेरि प्रयास गर्नुहोस्।'));
    root.setAttribute('data-ready', '0');
  });
})();
