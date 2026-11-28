/* TV Player per browser VIDAA (Chrome 111). Nessun dato personale nel codice:
   le credenziali stanno solo nel localStorage della TV. */
(function () {
  'use strict';

  // ---------------------------------------------------------------- utilità
  var $ = function (id) { return document.getElementById(id); };
  var LS_KEY = 'vp.cfg.v1';
  var ROW_H = 76;
  var PAGE_HTTPS = location.protocol === 'https:';
  var DEFAULT_PROXY = (window.VP_CONFIG && window.VP_CONFIG.proxy) || '';

  var KEY = {
    LEFT: [37], UP: [38], RIGHT: [39], DOWN: [40], OK: [13],
    BACK: [8, 27, 461, 10009, 166],
    CH_UP: [33, 427], CH_DOWN: [34, 428],
    PLAY: [415, 250, 179], PAUSE: [19], PLAYPAUSE: [179, 463], STOP: [413, 178],
    FF: [417, 228], RW: [412, 227],
    RED: [403], INFO: [457],
    PGUP: [9001], PGDN: [9002]
  };
  function is(k, name) { return KEY[name].indexOf(k) >= 0; }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function b64(s) {
    if (!s) return '';
    try { return decodeURIComponent(escape(atob(s))); } catch (e) { try { return atob(s); } catch (e2) { return s; } }
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function hhmm(d) { return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function fmtDur(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    var h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
    return (h ? h + ':' + pad(m) : m) + ':' + pad(s);
  }
  function trimSlash(s) { return String(s || '').trim().replace(/\/+$/, ''); }

  // ---------------------------------------------------------------- impostazioni
  function loadCfg() {
    var c = {};
    try { c = JSON.parse(localStorage.getItem(LS_KEY) || '{}') || {}; } catch (e) { c = {}; }
    if (!c.mode) c.mode = 'xtream';
    if (c.proxy == null || c.proxy === '') c.proxy = DEFAULT_PROXY;
    return c;
  }
  function saveCfg() { try { localStorage.setItem(LS_KEY, JSON.stringify(cfg)); } catch (e) {} }

  // Dati passati nell'indirizzo dopo il # (es. #s=http://srv:8080&u=utente&p=pass&x=https://proxy/)
  // La parte dopo # non arriva al server; la cancelliamo subito dalla barra.
  function readHash() {
    var h = location.hash.replace(/^#/, '');
    if (!h) return null;
    var out = {};
    h.split('&').forEach(function (part) {
      var kv = part.split('=');
      var k = kv.shift();
      try { out[k] = decodeURIComponent(kv.join('=')); } catch (e) { out[k] = kv.join('='); }
    });
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    return out;
  }

  var cfg = loadCfg();
  var fromHash = readHash();
  if (fromHash) {
    if (fromHash.s) { cfg.mode = 'xtream'; cfg.server = fromHash.s; }
    if (fromHash.u) cfg.user = fromHash.u;
    if (fromHash.p) cfg.pass = fromHash.p;
    if (fromHash.m) { cfg.mode = 'm3u'; cfg.m3u = fromHash.m; }
    if (fromHash.x) cfg.proxy = fromHash.x;
  }

  // ---------------------------------------------------------------- rete
  function isMixed(url) { return PAGE_HTTPS && /^http:/i.test(url); }

  function proxify(url) {
    var p = trimSlash(cfg.proxy);
    if (!p) return '';
    var sep = p.indexOf('?') < 0 ? '?' : '&';
    if (/\.asp$/i.test(p.split('?')[0])) {
      // proxy.asp su IIS: il server è fisso nel file, si passa solo il percorso
      return p + sep + 'p=' + encodeURIComponent(url.replace(/^https?:\/\/[^\/]+\//i, ''));
    }
    if (/^https?:\/\/[^\/?]+$/i.test(p)) p += '/'; // solo dominio: aggiunge la barra
    return p + sep + 'url=' + encodeURIComponent(url);
  }

  function fetchText(url, timeoutMs) {
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var t = setTimeout(function () { if (ctrl) ctrl.abort(); }, timeoutMs || 20000);
    return fetch(url, { signal: ctrl ? ctrl.signal : undefined, credentials: 'omit', cache: 'no-store' })
      .then(function (r) {
        clearTimeout(t);
        return r.text().then(function (txt) {
          if (!r.ok) {
            var m = 'HTTP ' + r.status;
            try { var j = JSON.parse(txt); if (j && j.error) m += ': ' + j.error; } catch (e) {}
            var err = new Error(m); err.status = r.status; throw err;
          }
          return txt;
        });
      }, function (e) {
        clearTimeout(t);
        throw new Error(e && e.name === 'AbortError' ? 'tempo scaduto' : 'rete non raggiungibile');
      });
  }

  // Prova diretto (se possibile) e poi via proxy.
  function getText(url, timeoutMs) {
    var tries = [];
    if (!isMixed(url)) tries.push(url);
    var px = proxify(url);
    if (px) tries.push(px);
    if (!tries.length) {
      return Promise.reject(new Error('Il server è http e questa pagina è https: serve il proxy (campo "Proxy" nella schermata di accesso).'));
    }
    var i = 0, lastErr;
    function next() {
      if (i >= tries.length) return Promise.reject(lastErr);
      var u = tries[i++];
      return fetchText(u, timeoutMs).catch(function (e) {
        lastErr = e;
        if (e.status && e.status !== 403 && e.status !== 0 && u === px) throw e;
        return next();
      });
    }
    return next();
  }
  function getJson(url, timeoutMs) {
    return getText(url, timeoutMs).then(function (t) {
      try { return JSON.parse(t); } catch (e) { throw new Error('risposta non valida dal server'); }
    });
  }

  // ---------------------------------------------------------------- provider Xtream
  function Xtream(server, user, pass) {
    this.s = trimSlash(server);
    if (!/^https?:\/\//i.test(this.s)) this.s = 'http://' + this.s;
    this.u = user; this.p = pass;
    this.cache = {};
    this.sections = [
      { id: 'live', name: 'TV in diretta', itemsTitle: 'Canali' },
      { id: 'vod', name: 'Film', itemsTitle: 'Film' },
      { id: 'series', name: 'Serie TV', itemsTitle: 'Serie' }
    ];
  }
  Xtream.prototype.api = function (params, timeoutMs) {
    var url = this.s + '/player_api.php?username=' + encodeURIComponent(this.u) + '&password=' + encodeURIComponent(this.p) + (params ? '&' + params : '');
    var key = params || '_auth';
    var self = this;
    if (!this.cache[key]) {
      this.cache[key] = getJson(url, timeoutMs).catch(function (e) { delete self.cache[key]; throw e; });
    }
    return this.cache[key];
  };
  Xtream.prototype.login = function () {
    var self = this;
    return this.api('', 20000).then(function (j) {
      if (!j || !j.user_info) throw new Error('il server non ha risposto come un server Xtream');
      if (String(j.user_info.auth) !== '1') throw new Error('utente o password non accettati');
      self.info = j.user_info;
      var st = String(j.user_info.status || '');
      if (st && st.toLowerCase() !== 'active') throw new Error('abbonamento non attivo (' + st + ')');
      return j;
    });
  };
  Xtream.prototype.accountText = function () {
    var i = this.info || {};
    var t = 'Utente: ' + esc(i.username || this.u);
    if (i.exp_date) t += '<br>Scade: ' + new Date(Number(i.exp_date) * 1000).toLocaleDateString('it-IT');
    if (i.max_connections) t += '<br>Connessioni: ' + esc(i.active_cons || 0) + '/' + esc(i.max_connections);
    return t;
  };
  Xtream.prototype.categories = function (sec) {
    var action = { live: 'get_live_categories', vod: 'get_vod_categories', series: 'get_series_categories' }[sec];
    return this.api('action=' + action).then(function (arr) {
      var list = (arr || []).map(function (c) { return { id: String(c.category_id), name: c.category_name || '—' }; });
      list.push({ id: '*', name: 'Tutti' });
      return list;
    });
  };
  Xtream.prototype.items = function (sec, catId) {
    var action = { live: 'get_live_streams', vod: 'get_vod_streams', series: 'get_series' }[sec];
    var q = 'action=' + action + (catId && catId !== '*' ? '&category_id=' + encodeURIComponent(catId) : '');
    return this.api(q, 60000).then(function (arr) {
      if (!Array.isArray(arr)) arr = [];
      return arr.map(function (x) {
        if (sec === 'series') {
          return { type: 'series', id: x.series_id, name: x.name, logo: x.cover };
        }
        return {
          type: sec, id: x.stream_id, name: x.name, num: x.num,
          logo: x.stream_icon, ext: x.container_extension || 'mp4'
        };
      });
    });
  };
  Xtream.prototype.episodes = function (seriesId) {
    return this.api('action=get_series_info&series_id=' + encodeURIComponent(seriesId), 30000).then(function (j) {
      var out = [];
      var eps = (j && j.episodes) || {};
      Object.keys(eps).sort(function (a, b) { return Number(a) - Number(b); }).forEach(function (season) {
        (eps[season] || []).forEach(function (e) {
          out.push({
            type: 'episode', id: e.id, ext: e.container_extension || 'mp4',
            name: 'S' + pad(Number(season)) + 'E' + pad(Number(e.episode_num || 0)) + ' · ' + (e.title || ''),
            logo: e.info && e.info.movie_image
          });
        });
      });
      return out;
    });
  };
  Xtream.prototype.url = function (it) {
    var base = this.s, u = encodeURIComponent(this.u), p = encodeURIComponent(this.p);
    if (it.type === 'live') return base + '/live/' + u + '/' + p + '/' + it.id + '.m3u8';
    if (it.type === 'vod') return base + '/movie/' + u + '/' + p + '/' + it.id + '.' + it.ext;
    if (it.type === 'episode') return base + '/series/' + u + '/' + p + '/' + it.id + '.' + it.ext;
    return '';
  };
  Xtream.prototype.epg = function (it) {
    if (it.type !== 'live') return Promise.resolve(null);
    // niente cache permanente: la guida cambia
    var url = this.s + '/player_api.php?username=' + encodeURIComponent(this.u) + '&password=' + encodeURIComponent(this.p) +
      '&action=get_short_epg&limit=3&stream_id=' + encodeURIComponent(it.id);
    return getJson(url, 15000).then(function (j) {
      return ((j && j.epg_listings) || []).map(function (e) {
        return {
          title: b64(e.title),
          start: e.start_timestamp ? new Date(Number(e.start_timestamp) * 1000) : new Date(String(e.start).replace(' ', 'T')),
          end: e.stop_timestamp ? new Date(Number(e.stop_timestamp) * 1000) : new Date(String(e.end).replace(' ', 'T'))
        };
      });
    }).catch(function () { return null; });
  };

  // ---------------------------------------------------------------- provider M3U
  function fixStreamUrl(u) {
    // Le liste Xtream danno .../live/utente/pass/123.ts : sulla TV va meglio .m3u8
    return u.replace(/(\/live\/[^\/]+\/[^\/]+\/\d+)\.ts(\?.*)?$/i, '$1.m3u8$2');
  }
  function parseM3U(text) {
    var lines = text.split(/\r?\n/);
    var groups = {}, order = [], all = [];
    var cur = null, n = 0;
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i].trim();
      if (!l) continue;
      if (l.indexOf('#EXTINF') === 0) {
        var name = l.substring(l.lastIndexOf(',') + 1).trim();
        var g = /group-title="([^"]*)"/i.exec(l);
        var logo = /tvg-logo="([^"]*)"/i.exec(l);
        cur = { name: name || 'Senza nome', group: (g && g[1]) || 'Senza gruppo', logo: logo && logo[1] };
      } else if (l.indexOf('#EXTGRP:') === 0 && cur) {
        cur.group = l.substring(8).trim() || cur.group;
      } else if (l.charAt(0) !== '#') {
        if (!cur) cur = { name: l, group: 'Senza gruppo' };
        n++;
        var it = { type: 'm3u', id: n, num: n, name: cur.name, logo: cur.logo, link: fixStreamUrl(l) };
        if (!groups[cur.group]) { groups[cur.group] = []; order.push(cur.group); }
        groups[cur.group].push(it);
        all.push(it);
        cur = null;
      }
    }
    return { groups: groups, order: order, all: all };
  }
  function M3U(url) {
    this.src = url.trim();
    this.sections = [{ id: 'm3u', name: 'Canali', itemsTitle: 'Canali' }];
  }
  M3U.prototype.login = function () {
    var self = this;
    return getText(this.src, 90000).then(function (t) {
      if (t.indexOf('#EXT') < 0 && t.indexOf('http') < 0) throw new Error('il file non sembra una lista M3U');
      self.data = parseM3U(t);
      if (!self.data.all.length) throw new Error('la lista è vuota');
    });
  };
  M3U.prototype.accountText = function () { return 'Lista M3U<br>' + this.data.all.length + ' voci'; };
  M3U.prototype.categories = function () {
    var d = this.data;
    var list = d.order.map(function (g) { return { id: g, name: g }; });
    list.push({ id: '*', name: 'Tutti' });
    return Promise.resolve(list);
  };
  M3U.prototype.items = function (sec, catId) {
    return Promise.resolve(catId === '*' ? this.data.all : (this.data.groups[catId] || []));
  };
  M3U.prototype.url = function (it) { return it.link; };
  M3U.prototype.epg = function () { return Promise.resolve(null); };

  // Un indirizzo M3U del tipo .../get.php?username=..&password=.. è un server Xtream:
  // meglio usare le API (categorie, guida TV, film, serie).
  function m3uAsXtream(url) {
    try {
      var u = new URL(url.trim());
      if (!/\/get\.php$/i.test(u.pathname)) return null;
      var user = u.searchParams.get('username'), pass = u.searchParams.get('password');
      if (!user || !pass) return null;
      return { server: u.origin + u.pathname.replace(/\/get\.php$/i, ''), user: user, pass: pass };
    } catch (e) { return null; }
  }

  // ---------------------------------------------------------------- lista con scorrimento (solo le righe visibili)
  function List(el, render) {
    this.el = el; this.render = render;
    this.items = []; this.idx = 0; this.top = 0; this.empty = '';
  }
  List.prototype.set = function (items, idx, emptyText) {
    this.items = items || [];
    this.idx = Math.max(0, Math.min(idx || 0, this.items.length - 1));
    this.top = 0;
    this.empty = emptyText || 'Nessun elemento';
    this.draw();
  };
  List.prototype.rows = function () { return Math.max(1, Math.floor((this.el.clientHeight || 760) / ROW_H)); };
  List.prototype.current = function () { return this.items[this.idx]; };
  List.prototype.move = function (d) {
    if (!this.items.length) return false;
    var n = Math.max(0, Math.min(this.idx + d, this.items.length - 1));
    if (n === this.idx) {
      // in fondo si ricomincia dall'inizio e viceversa (solo con un passo singolo)
      if (d === 1 && this.items.length > 1) n = 0;
      else if (d === -1 && this.items.length > 1) n = this.items.length - 1;
      else return false;
    }
    this.idx = n; this.draw(); return true;
  };
  List.prototype.draw = function () {
    var rows = this.rows();
    if (!this.items.length) {
      this.el.innerHTML = '<div class="row empty">' + esc(this.empty) + '</div>';
      return;
    }
    if (this.idx < this.top) this.top = this.idx;
    if (this.idx >= this.top + rows) this.top = this.idx - rows + 1;
    var end = Math.min(this.items.length, this.top + rows);
    var html = '';
    for (var i = this.top; i < end; i++) {
      html += '<div tabindex="0" class="row' + (i === this.idx ? ' cur' : '') + '" data-i="' + i + '">' + this.render(this.items[i], i) + '</div>';
    }
    if (this.items.length > rows) html += '<div class="scroll-info">' + (this.idx + 1) + ' / ' + this.items.length + '</div>';
    this.el.innerHTML = html;
    this.focusCur();
  };
  // Il browser della TV usa la "manina" se nella pagina non c'è niente di selezionabile:
  // teniamo il fuoco del browser sulla riga corrente, così le frecce spostano la selezione.
  List.prototype.focusCur = function () {
    if (screen !== 'browse' || this.colIndex !== col) return;
    var r = this.el.querySelector('.row.cur');
    if (r && document.activeElement !== r) { try { r.focus({ preventScroll: true }); } catch (e) { r.focus(); } }
  };

  function logoHtml(src) {
    if (!src) return '';
    // le immagini http su pagina https vengono provate in https dal browser; se falliscono si nascondono
    return '<img class="logo" src="' + esc(src) + '" onerror="this.style.visibility=\'hidden\'" alt="">';
  }
  // Riga "Indietro" in cima alle liste: così basta OK per tornare (il tasto Indietro della TV esce dal browser)
  var BACK_ROW = { back: true, name: '‹ Indietro' };
  function withBack(arr) { return [BACK_ROW].concat(arr || []); }
  var renderSimple = function (x) { return '<span class="txt' + (x.back ? ' back' : '') + '">' + esc(x.name) + '</span>'; };
  var renderItem = function (x) {
    if (x.back) return renderSimple(x);
    return (x.num != null ? '<span class="num">' + esc(x.num) + '</span>' : '') + logoHtml(x.logo) +
      '<span class="txt">' + (x.fav ? '<span class="fav">★ </span>' : '') + esc(x.name) + '</span>';
  };

  // ---------------------------------------------------------------- schermate
  var screen = 'login';
  function show(name) {
    ['login', 'browse', 'player'].forEach(function (s) { $(s).classList.toggle('hidden', s !== name); });
    screen = name;
  }

  // ---------- LOGIN
  var loginFocus = 0;
  function loginEls() {
    var els = [$('tab-xtream'), $('tab-m3u')];
    if (cfg.mode === 'xtream') els.push($('in-server'), $('in-user'), $('in-pass'));
    else els.push($('in-m3u'));
    els.push($('in-proxy'), $('btn-login'));
    return els;
  }
  function setMode(m) {
    cfg.mode = m;
    $('tab-xtream').classList.toggle('active', m === 'xtream');
    $('tab-m3u').classList.toggle('active', m === 'm3u');
    $('form-xtream').classList.toggle('hidden', m !== 'xtream');
    $('form-m3u').classList.toggle('hidden', m !== 'm3u');
  }
  function loginFocusTo(i) {
    var els = loginEls();
    loginFocus = Math.max(0, Math.min(i, els.length - 1));
    els.forEach(function (e, j) { e.classList.toggle('focus', j === loginFocus); });
    var el = els[loginFocus];
    if (el.tagName === 'INPUT') el.focus(); else { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); el.focus(); }
  }
  function showLogin(msg) {
    show('login');
    setMode(cfg.mode);
    $('in-server').value = cfg.server || 'http://';
    $('in-user').value = cfg.user || '';
    $('in-pass').value = cfg.pass || '';
    $('in-m3u').value = cfg.m3u || '';
    $('in-proxy').value = cfg.proxy || '';
    loginMsg(msg || '', false);
    var els = loginEls();
    loginFocusTo(els.indexOf(cfg.mode === 'xtream' ? (cfg.user ? $('btn-login') : $('in-server')) : $('in-m3u')));
  }
  function loginMsg(t, ok) { var m = $('login-msg'); m.textContent = t; m.className = 'msg' + (ok ? ' ok' : ''); }

  function readLoginForm() {
    cfg.server = trimSlash($('in-server').value);
    cfg.user = $('in-user').value.trim();
    cfg.pass = $('in-pass').value;
    cfg.m3u = $('in-m3u').value.trim();
    cfg.proxy = $('in-proxy').value.trim();
  }

  var busy = false;
  function doLogin(fromForm) {
    if (busy) return;
    if (fromForm) readLoginForm();
    var prov;
    if (cfg.mode === 'm3u') {
      if (!cfg.m3u) { loginMsg('Scrivi l\'indirizzo della lista.'); return; }
      var xt = m3uAsXtream(cfg.m3u);
      if (xt) { cfg.mode = 'xtream'; cfg.server = xt.server; cfg.user = xt.user; cfg.pass = xt.pass; }
    }
    if (cfg.mode === 'xtream') {
      if (!cfg.server || cfg.server === 'http:' || !cfg.user) { loginMsg('Compila server, utente e password.'); return; }
      prov = new Xtream(cfg.server, cfg.user, cfg.pass);
    } else {
      prov = new M3U(cfg.m3u);
    }
    busy = true;
    if (screen === 'login') loginMsg('Accesso in corso…', true);
    else toast('Accesso in corso…');
    prov.login().then(function () {
      busy = false;
      saveCfg();
      P = prov;
      startBrowse();
    }, function (e) {
      busy = false;
      showLogin('Accesso non riuscito: ' + (e && e.message ? e.message : e));
    });
  }

  function loginKey(k, e) {
    var els = loginEls();
    var el = els[loginFocus];
    var inInput = el.tagName === 'INPUT';
    if (is(k, 'DOWN')) { loginFocusTo(loginFocus < 2 ? 2 : loginFocus + 1); return true; }
    if (is(k, 'UP')) { loginFocusTo(loginFocus <= 2 ? (cfg.mode === 'm3u' ? 1 : 0) : loginFocus - 1); return true; }
    if (!inInput && (is(k, 'LEFT') || is(k, 'RIGHT')) && loginFocus < 2) {
      setMode(is(k, 'LEFT') ? 'xtream' : 'm3u'); loginFocusTo(is(k, 'LEFT') ? 0 : 1); return true;
    }
    if (is(k, 'OK')) {
      if (el.id === 'btn-login') { doLogin(true); return true; }
      if (el.classList.contains('tab')) { setMode(el.getAttribute('data-mode')); loginFocusTo(loginFocus); return true; }
      if (inInput) {
        // OK su un campo: apre la tastiera della TV (comportamento normale del browser)
        return false;
      }
    }
    return false;
  }

  // ---------- BROWSE
  var P = null;              // provider attivo
  var col = 0;               // 0 menu, 1 categorie, 2 elementi
  var lists = {};
  var secIdx = 0;
  var itemsStack = [];       // per entrare nelle serie: [{items, idx, title}]
  var loadTimer = null, loadSeq = 0;
  var favs = {};
  try { favs = JSON.parse(localStorage.getItem('vp.favs.v1') || '{}') || {}; } catch (e) { favs = {}; }
  function favKey(it) { return (it.type === 'm3u' ? 'm:' + it.link : it.type + ':' + it.id); }
  function saveFavs() { try { localStorage.setItem('vp.favs.v1', JSON.stringify(favs)); } catch (e) {} }

  function menuItems() {
    var m = P.sections.map(function (s) { return { name: s.name, sec: s }; });
    m.push({ name: 'Cambia account', act: 'logout' });
    m.push({ name: 'Ricarica', act: 'reload' });
    return m;
  }

  function setCol(c) {
    col = c;
    ['col-menu', 'col-cats', 'col-items'].forEach(function (id, i) { $(id).classList.toggle('active', i === c); });
    var L = [lists.menu, lists.cats, lists.items][c];
    if (L) L.focusCur();
  }

  function startBrowse() {
    show('browse');
    hideToast();
    if (!lists.menu) {
      lists.menu = new List($('list-menu'), renderSimple);
      lists.cats = new List($('list-cats'), renderSimple);
      lists.items = new List($('list-items'), renderItem);
      lists.menu.colIndex = 0; lists.cats.colIndex = 1; lists.items.colIndex = 2;
    }
    $('account').innerHTML = P.accountText();
    var last = cfg.last || {};
    var mi = 0;
    P.sections.forEach(function (s, i) { if (s.id === last.sec) mi = i; });
    lists.menu.set(menuItems(), mi);
    openSection(mi, last.cat, last.item);
  }

  function section() { return P.sections[secIdx]; }

  function openSection(i, wantCat, wantItem) {
    secIdx = i;
    var sec = section();
    itemsStack = [];
    $('items-title').textContent = sec.itemsTitle;
    lists.cats.set([], 0, 'Caricamento…');
    lists.items.set([], 0, '');
    var seq = ++loadSeq;
    P.categories(sec.id).then(function (cats) {
      if (seq !== loadSeq) return;
      var favList = favItemsFor(sec.id);
      if (favList.length) cats = [{ id: '__fav', name: '★ Preferiti' }].concat(cats);
      cats = withBack(cats);
      var ci = cats.length > 1 ? 1 : 0;
      cats.forEach(function (c, j) { if (!c.back && c.id === wantCat) ci = j; });
      lists.cats.set(cats, ci, 'Nessuna categoria');
      setCol(wantCat ? 2 : 1);
      loadItems(wantItem);
    }, function (e) {
      if (seq !== loadSeq) return;
      lists.cats.set([], 0, 'Errore: ' + e.message);
    });
  }

  function favItemsFor(secId) {
    return Object.keys(favs).map(function (k) { return favs[k]; }).filter(function (it) {
      return secId === 'm3u' ? it.type === 'm3u' : it.type === secId;
    }).sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
  }

  function loadItems(wantItem) {
    clearTimeout(loadTimer);
    var cat = lists.cats.current();
    itemsStack = [];
    $('items-title').textContent = section().itemsTitle + (cat ? ' · ' + cat.name : '');
    if (!cat || cat.back) { lists.items.set([], 0, ''); return; }
    var seq = ++loadSeq;
    lists.items.set([], 0, 'Caricamento…');
    var pr = cat.id === '__fav' ? Promise.resolve(favItemsFor(section().id)) : P.items(section().id, cat.id);
    pr.then(function (items) {
      if (seq !== loadSeq) return;
      items.forEach(function (it) { it.fav = !!favs[favKey(it)]; });
      items = withBack(items);
      var ii = items.length > 1 ? 1 : 0;
      if (wantItem != null) items.forEach(function (it, j) { if (!it.back && String(it.id) === String(wantItem)) ii = j; });
      lists.items.set(items, ii, 'Nessun elemento in questa categoria');
    }, function (e) {
      if (seq !== loadSeq) return;
      lists.items.set([], 0, 'Errore: ' + e.message);
    });
  }
  function scheduleLoadItems() {
    clearTimeout(loadTimer);
    loadTimer = setTimeout(function () { loadItems(); }, 450);
  }

  function openItem() {
    var it = lists.items.current();
    if (!it) return;
    if (it.back) { browseKey(KEY.BACK[0]); return; }
    if (it.type === 'series') {
      var seq = ++loadSeq;
      itemsStack.push({ items: lists.items.items, idx: lists.items.idx, title: $('items-title').textContent });
      $('items-title').textContent = it.name;
      lists.items.set([], 0, 'Caricamento episodi…');
      P.episodes(it.id).then(function (eps) {
        if (seq !== loadSeq) return;
        lists.items.set(withBack(eps), eps.length ? 1 : 0, 'Nessun episodio');
      }, function (e) {
        if (seq !== loadSeq) return;
        lists.items.set([], 0, 'Errore: ' + e.message);
      });
      return;
    }
    var cat = lists.cats.current();
    cfg.last = { sec: section().id, cat: cat && cat.id, item: it.type === 'episode' ? null : it.id };
    saveCfg();
    playSrc = lists.items.items;
    var playable = playSrc.filter(function (x) { return !x.back; });
    play(playable, playable.indexOf(it));
  }
  var playSrc = null;

  function toggleFav() {
    var it = lists.items.current();
    if (!it || it.back || it.type === 'episode') return;
    var k = favKey(it);
    if (favs[k]) { delete favs[k]; it.fav = false; toast('Tolto dai preferiti'); }
    else {
      favs[k] = { type: it.type, id: it.id, name: it.name, logo: it.logo, ext: it.ext, link: it.link, num: it.num };
      it.fav = true; toast('Aggiunto ai preferiti');
    }
    saveFavs();
    lists.items.draw();
  }

  var toastTimer = null;
  function toast(t, ms) {
    var el = $('browse-msg');
    el.textContent = t; el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, ms || 2500);
  }
  function hideToast() { $('browse-msg').classList.add('hidden'); }

  function browseKey(k) {
    var L = [lists.menu, lists.cats, lists.items][col];
    if (is(k, 'UP') || is(k, 'DOWN') || is(k, 'CH_UP') || is(k, 'CH_DOWN') || is(k, 'PGUP') || is(k, 'PGDN')) {
      var step = (is(k, 'UP') || is(k, 'CH_UP')) ? -1 : (is(k, 'DOWN') || is(k, 'CH_DOWN')) ? 1 : is(k, 'PGUP') ? -L.rows() : L.rows();
      if (Math.abs(step) > 1) {
        // pagina intera, senza ricominciare da capo
        var n = Math.max(0, Math.min(L.idx + step, L.items.length - 1));
        if (n !== L.idx) { L.idx = n; L.draw(); } else return true;
      } else if (!L.move(step)) return true;
      if (col === 1) scheduleLoadItems();
      return true;
    }
    if (is(k, 'RIGHT')) {
      if (col === 0) { activateMenu(); return true; }
      if (col === 1) { clearTimeout(loadTimer); if (!lists.items.items.length && lists.cats.current()) loadItems(); setCol(2); return true; }
      return true;
    }
    if (is(k, 'LEFT')) { if (col > 0) setCol(col - 1); return true; }
    if (is(k, 'OK')) {
      if (col === 0) activateMenu();
      else if (col === 1) { var c1 = lists.cats.current(); if (c1 && c1.back) setCol(0); else { loadItems(); setCol(2); } }
      else openItem();
      return true;
    }
    if (is(k, 'RED') || is(k, 'INFO')) { if (col === 2) toggleFav(); return true; }
    if (is(k, 'BACK')) {
      if (col === 2 && itemsStack.length) {
        loadSeq++;
        var prev = itemsStack.pop();
        $('items-title').textContent = prev.title;
        lists.items.set(prev.items, prev.idx);
        return true;
      }
      if (col > 0) { setCol(col - 1); return true; }
      return false; // al livello più alto lasciamo fare alla TV
    }
    return false;
  }

  function activateMenu() {
    var m = lists.menu.current();
    if (!m) return;
    if (m.act === 'logout') { showLogin(''); return; }
    if (m.act === 'reload') { P.cache = {}; doLogin(false); return; }
    openSection(P.sections.indexOf(m.sec));
  }

  // ---------- PLAYER
  var v = $('video');
  var hls = null;
  var noHlsJs = false;
  var playList = [], playIdx = 0, playItem = null;
  var osdTimer = null, stallTimer = null, chTimer = null;

  function stopVideo() {
    clearTimeout(stallTimer);
    if (hls) { try { hls.destroy(); } catch (e) {} hls = null; }
    try { v.pause(); } catch (e) {}
    v.removeAttribute('src');
    try { v.load(); } catch (e) {}
  }

  function play(list, idx) {
    playList = list; playIdx = idx;
    show('player');
    startItem();
  }

  function startItem() {
    playItem = playList[playIdx];
    if (!playItem) return;
    $('player-msg').classList.add('hidden');
    showOsd(true);
    // cambio canale rapido: aspetta un attimo prima di caricare
    clearTimeout(chTimer);
    chTimer = setTimeout(function () { load(P.url(playItem)); }, 250);
    updateEpg();
  }

  function load(url) {
    stopVideo();
    $('spinner').classList.remove('hidden');
    var isHls = /\.m3u8(\?|$)/i.test(url);
    // Con pagina https e flusso http, solo il lettore nativo può caricarlo (hls.js verrebbe bloccato).
    // Se la TV dichiara HLS nativo (VIDAA: "maybe") si usa quello: è ciò che ha funzionato nelle prove.
    var native = '';
    try { native = v.canPlayType('application/vnd.apple.mpegurl'); } catch (e) {}
    var useHlsJs = isHls && !native && !noHlsJs && !isMixed(url) && window.Hls && Hls.isSupported();
    if (useHlsJs) {
      hls = new Hls({ enableWorker: true, lowLatencyMode: false, backBufferLength: 30 });
      hls.on(Hls.Events.ERROR, function (ev, d) {
        if (!d || !d.fatal) return;
        if (d.type === Hls.ErrorTypes.NETWORK_ERROR) {
          // hls.js può essere bloccato dal CORS del provider: riprova col lettore nativo
          if (!noHlsJs) { noHlsJs = true; load(url); noHlsJs = false; return; }
          playError('errore di rete sul flusso');
        }
        else if (d.type === Hls.ErrorTypes.MEDIA_ERROR) { try { hls.recoverMediaError(); } catch (e) { playError('errore video'); } }
        else playError('flusso non riproducibile');
      });
      hls.loadSource(url);
      hls.attachMedia(v);
    } else {
      v.src = url;
    }
    var pp = v.play();
    if (pp && pp.catch) pp.catch(function () {});
    clearTimeout(stallTimer);
    stallTimer = setTimeout(function () {
      if (v.readyState < 3) playError('il canale non risponde (20 s)');
    }, 20000);
  }

  function playError(msg) {
    clearTimeout(stallTimer);
    $('spinner').classList.add('hidden');
    var m = $('player-msg');
    m.innerHTML = esc(msg) + '<br><small>Su/Giù per un altro canale · Indietro per tornare alla lista</small>';
    m.classList.remove('hidden');
  }

  v.addEventListener('playing', function () {
    clearTimeout(stallTimer);
    $('spinner').classList.add('hidden');
    $('player-msg').classList.add('hidden');
  });
  v.addEventListener('waiting', function () { $('spinner').classList.remove('hidden'); });
  v.addEventListener('error', function () {
    if (hls || screen !== 'player' || !v.getAttribute('src')) return;
    var c = v.error ? v.error.code : 0;
    playError({ 1: 'riproduzione interrotta', 2: 'errore di rete', 3: 'errore di decodifica', 4: 'formato non supportato dalla TV' }[c] || 'errore di riproduzione');
  });
  v.addEventListener('timeupdate', function () { if (!$('osd').classList.contains('hidden')) drawTime(); });

  function isLive() { return playItem && (playItem.type === 'live' || playItem.type === 'm3u'); }

  function showOsd(auto) {
    var it = playItem;
    $('osd-name').textContent = (it.num != null && isLive() ? it.num + '  ' : '') + it.name;
    var arrows = document.body.classList.contains('arrows');
    $('osd-hint').textContent = isLive()
      ? (arrows ? 'Su/Giù o CH+/CH- cambia canale · OK torna alla lista' : 'CH+/CH- cambia canale · OK torna alla lista')
      : 'OK apre il menu (pausa, avanti, indietro, lista)';
    $('osd-bar').classList.toggle('hidden', isLive());
    drawTime();
    $('osd').classList.remove('hidden');
    clearTimeout(osdTimer);
    osdTimer = setTimeout(function () { $('osd').classList.add('hidden'); }, auto ? 6000 : 8000);
  }
  function drawTime() {
    var now = new Date();
    if (isLive()) { $('osd-time').textContent = hhmm(now); return; }
    var d = v.duration;
    $('osd-time').textContent = fmtDur(v.currentTime) + (isFinite(d) && d > 0 ? ' / ' + fmtDur(d) : '') + (v.paused ? '   ❚❚ in pausa' : '');
    $('osd-prog').style.width = (isFinite(d) && d > 0 ? Math.min(100, v.currentTime / d * 100) : 0) + '%';
  }
  function updateEpg() {
    var it = playItem;
    $('osd-epg').innerHTML = '';
    P.epg(it).then(function (list) {
      if (it !== playItem || !list || !list.length) return;
      var now = Date.now();
      var html = '';
      list.slice(0, 2).forEach(function (e, i) {
        var label = (i === 0 && e.start <= now) ? 'Ora' : 'Dopo';
        html += '<div><b>' + label + ' ' + hhmm(e.start) + '–' + hhmm(e.end) + '</b>  ' + esc(e.title) + '</div>';
      });
      $('osd-epg').innerHTML = html;
    });
  }

  function exitPlayer() {
    clearTimeout(chTimer);
    if (vodMenu) { vodMenu = null; drawMenu(); }
    stopVideo();
    $('spinner').classList.add('hidden');
    $('osd').classList.add('hidden');
    show('browse');
    if (playSrc === lists.items.items) { var j = playSrc.indexOf(playList[playIdx]); if (j >= 0) lists.items.idx = j; }
    lists.items.draw();
  }

  function seek(d) {
    if (isLive()) return;
    try { v.currentTime = Math.max(0, Math.min((v.duration || 1e9) - 1, v.currentTime + d)); } catch (e) {}
    showOsd(false);
  }

  // Menu del lettore per film/serie (si usa con CH+/CH- e OK)
  var vodMenu = null;
  function menuOptions() {
    return [v.paused ? '▶ Riprendi' : '❚❚ Pausa', '« Indietro 30 s', '» Avanti 30 s', '‹ Torna alla lista'];
  }
  function drawMenu() {
    var el = $('vodmenu');
    if (!vodMenu) { el.classList.add('hidden'); return; }
    el.innerHTML = menuOptions().map(function (t, i) {
      return '<span class="mi' + (i === vodMenu.idx ? ' cur' : '') + '" data-m="' + i + '">' + esc(t) + '</span>';
    }).join('');
    el.classList.remove('hidden');
    $('osd').classList.remove('hidden');
    clearTimeout(osdTimer);
  }
  function openMenu() { vodMenu = { idx: 0 }; drawTime(); drawMenu(); }
  function closeMenu() { vodMenu = null; drawMenu(); showOsd(false); }
  function menuSelect(i) {
    if (i === 0) { if (v.paused) v.play(); else v.pause(); closeMenu(); }
    else if (i === 1) { seek(-30); drawMenu(); }
    else if (i === 2) { seek(30); drawMenu(); }
    else { vodMenu = null; drawMenu(); exitPlayer(); }
  }
  $('vodmenu').addEventListener('click', function (ev) {
    var t = ev.target; if (!t.getAttribute || t.getAttribute('data-m') == null) return;
    if (!vodMenu) vodMenu = { idx: 0 };
    vodMenu.idx = Number(t.getAttribute('data-m')); menuSelect(vodMenu.idx);
  });

  function playerKey(k) {
    if (vodMenu) {
      if (is(k, 'UP') || is(k, 'CH_UP') || is(k, 'LEFT')) { vodMenu.idx = (vodMenu.idx + 3) % 4; drawMenu(); return true; }
      if (is(k, 'DOWN') || is(k, 'CH_DOWN') || is(k, 'RIGHT')) { vodMenu.idx = (vodMenu.idx + 1) % 4; drawMenu(); return true; }
      if (is(k, 'OK')) { menuSelect(vodMenu.idx); return true; }
      if (is(k, 'BACK')) { closeMenu(); return true; }
    }
    if (is(k, 'BACK') || is(k, 'STOP')) { exitPlayer(); return true; }
    // TV in diretta: OK torna alla lista dei canali
    if (isLive() && is(k, 'OK')) { exitPlayer(); return true; }
    if (!isLive() && is(k, 'OK')) { openMenu(); return true; }
    if (isLive() && (is(k, 'UP') || is(k, 'DOWN') || is(k, 'CH_UP') || is(k, 'CH_DOWN'))) {
      var d = (is(k, 'UP') || is(k, 'CH_UP')) ? -1 : 1;
      if (playList.length > 1) {
        playIdx = (playIdx + d + playList.length) % playList.length;
        if (cfg.last) { cfg.last.item = playList[playIdx].id; saveCfg(); }
        startItem();
      }
      return true;
    }
    if (is(k, 'LEFT') || is(k, 'RW')) { seek(-30); return true; }
    if (is(k, 'RIGHT') || is(k, 'FF')) { seek(30); return true; }
    if (is(k, 'OK') || is(k, 'INFO') || is(k, 'PLAYPAUSE') || is(k, 'PLAY') || is(k, 'PAUSE')) {
      if (!isLive() && !is(k, 'INFO') && (!is(k, 'OK') || !$('osd').classList.contains('hidden') || true)) {
        if (is(k, 'PLAY')) v.play(); else if (is(k, 'PAUSE')) v.pause(); else if (v.paused) v.play(); else v.pause();
      }
      if (isLive() && is(k, 'OK')) updateEpg();
      showOsd(false);
      return true;
    }
    if (is(k, 'UP') || is(k, 'DOWN')) { showOsd(false); return true; }
    return false;
  }

  // ---------------------------------------------------------------- puntatore del telecomando / mouse
  function bindPointer(colIndex, listName) {
    var el = $(['list-menu', 'list-cats', 'list-items'][colIndex]);
    el.addEventListener('click', function (ev) {
      var t = ev.target;
      while (t && t !== el && !(t.getAttribute && t.getAttribute('data-i'))) t = t.parentNode;
      if (!t || t === el || screen !== 'browse') return;
      var L = lists[listName];
      L.idx = Number(t.getAttribute('data-i'));
      setCol(colIndex);
      L.draw();
      browseKey(13);
    });
    // il browser ha spostato il fuoco da solo (navigazione con le frecce gestita dalla TV)
    el.addEventListener('focusin', function (ev) {
      var t = ev.target;
      if (!t || !t.getAttribute || t.getAttribute('data-i') == null || screen !== 'browse') return;
      var L = lists[listName];
      var i = Number(t.getAttribute('data-i'));
      if (i === L.idx && col === colIndex) return;
      var colChanged = col !== colIndex;
      if (colChanged) {
        col = colIndex;
        ['col-menu', 'col-cats', 'col-items'].forEach(function (id, j) { $(id).classList.toggle('active', j === colIndex); });
      }
      if (i !== L.idx || colChanged) {
        L.idx = i;
        var rows = L.rows();
        if (i === L.top && L.top > 0) L.top = i - 1;
        else if (i === L.top + rows - 1 && i < L.items.length - 1) L.top = i - rows + 2;
        L.draw();
        if (colIndex === 1 && !colChanged) scheduleLoadItems();
      }
    });
    el.addEventListener('wheel', function (ev) {
      if (screen !== 'browse') return;
      var L = lists[listName];
      var n = Math.max(0, Math.min(L.idx + (ev.deltaY > 0 ? 3 : -3), L.items.length - 1));
      if (n !== L.idx) { L.idx = n; L.draw(); }
      ev.preventDefault();
    }, { passive: false });
  }
  bindPointer(0, 'menu'); bindPointer(1, 'cats'); bindPointer(2, 'items');
  $('video').addEventListener('click', function () { if (screen === 'player') playerKey(13); });

  // ---------------------------------------------------------------- adatta allo schermo
  // L'app è disegnata a 1920x1080: se il browser della TV ha una finestra diversa la si scala.
  function fit() {
    var w = window.innerWidth || document.documentElement.clientWidth || 1920;
    var h = window.innerHeight || document.documentElement.clientHeight || 1080;
    var sc = Math.min(w / 1920, h / 1080);
    document.body.style.transform = sc === 1 ? '' : 'scale(' + sc + ')';
    window.scrollTo(0, 0);
    dbg();
  }
  var lastKey = '';
  function dbg() {
    var d = $('dbg');
    if (d) d.textContent = (window.innerWidth || '?') + 'x' + (window.innerHeight || '?') + (lastKey ? ' · tasto ' + lastKey : '') + (typeof PL !== 'undefined' && PL.last ? ' · ' + PL.last : '');
  }
  window.addEventListener('resize', fit);
  window.addEventListener('scroll', function () { if (window.scrollX || window.scrollY) window.scrollTo(0, 0); });
  fit();
  setTimeout(fit, 500);

  // ---------------------------------------------------------------- tastiera / telecomando
  document.addEventListener('keydown', function (e) {
    var k = e.keyCode || e.which;
    if (k >= 37 && k <= 40) arrowsWork();
    lastKey = String(k); dbg();
    var ae = document.activeElement;
    // Nei campi di testo il tasto Canc/Backspace serve a cancellare
    if (k === 8 && ae && ae.tagName === 'INPUT' && screen === 'login') return;
    var handled = false;
    // Nel browser VIDAA frecce e Indietro non arrivano alla pagina: si usano i numeri
    //   2 su · 8 giù · 4 sinistra · 6 destra · 5 OK · 0 indietro · 1/7 pagina su/giù · 9 preferito
    if (screen !== 'login' && !(ae && ae.tagName === 'INPUT')) {
      var NUM = { 50: 38, 56: 40, 52: 37, 54: 39, 53: 13, 48: 8, 49: 9001, 55: 9002, 57: 403,
                  98: 38, 104: 40, 100: 37, 102: 39, 101: 13, 96: 8, 97: 9001, 103: 9002, 105: 403 };
      if (NUM[k]) k = NUM[k];
    }
    if (screen === 'login') handled = loginKey(k, e);
    else if (screen === 'browse') handled = browseKey(k);
    else if (screen === 'player') handled = playerKey(k);
    if (!handled && is(k, 'BACK') && !(ae && ae.tagName === 'INPUT')) {
      // livello più alto: come chiede la guida VIDAA, Indietro chiude l'app
      handled = true;
      exitApp();
    }
    if (handled) {
      if (is(k, 'BACK')) lastBackKey = Date.now();
      e.preventDefault(); e.stopPropagation();
    }
  }, true);

  // ---------------------------------------------------------------- frecce tramite la "manina"
  // Nel browser VIDAA le frecce muovono il puntatore e non arrivano alla pagina. Con il
  // "Pointer Lock" del browser il puntatore sparisce e la pagina riceve solo i suoi spostamenti:
  // li trasformiamo in Su/Giù/Destra/Sinistra, e il clic (tasto OK) in OK.
  var PL = { on: false, ax: 0, ay: 0, step: 24, last: '' };
  try { var st = Number(localStorage.getItem('vp.plstep')); if (st > 0) PL.step = st; } catch (e) {}
  function plLocked() { return !!document.pointerLockElement || PL.fake; }
  function plRequest() {
    if (PL.off || plLocked() || screen === 'login') return;
    var el = document.body;
    try {
      var r = el.requestPointerLock && el.requestPointerLock();
      if (r && r.catch) r.catch(function (e) { PL.last = 'lock rifiutato'; dbg(); });
    } catch (e) { PL.last = 'lock errore'; dbg(); }
  }
  function plKey(k) {
    lastKey = 'manina→' + k; dbg();
    if (screen === 'browse') browseKey(k);
    else if (screen === 'player') playerKey(k);
  }
  document.addEventListener('pointerlockchange', function () {
    PL.on = !!document.pointerLockElement; PL.ax = PL.ay = 0;
    PL.last = PL.on ? 'frecce attive' : 'frecce spente'; dbg();
    if (PL.on) arrowsWork();
  });
  document.addEventListener('pointerlockerror', function () {
    PL.last = 'lock non supportato'; PL.off = true; dbg();
    try { localStorage.setItem('vp.nolock', '1'); } catch (e) {}
  });
  try { if (localStorage.getItem('vp.nolock') === '1') PL.off = true; } catch (e) {}
  document.addEventListener('mousemove', function (e) {
    if (!plLocked() || screen === 'login') return;
    PL.ax += e.movementX || 0; PL.ay += e.movementY || 0;
    var n = 0;
    while (Math.abs(PL.ay) >= PL.step && n < 3) { plKey(PL.ay > 0 ? 40 : 38); PL.ay += PL.ay > 0 ? -PL.step : PL.step; n++; }
    if (Math.abs(PL.ay) < PL.step / 2) {
      n = 0;
      while (Math.abs(PL.ax) >= PL.step * 1.5 && n < 2) { plKey(PL.ax > 0 ? 39 : 37); PL.ax += PL.ax > 0 ? -PL.step * 1.5 : PL.step * 1.5; n++; }
    }
    // gli spostamenti piccoli si "dimenticano" piano piano
    clearTimeout(PL.t); PL.t = setTimeout(function () { PL.ax = PL.ay = 0; }, 400);
  });
  document.addEventListener('click', function (e) {
    if (screen === 'login') return;
    if (plLocked()) {
      e.preventDefault(); e.stopPropagation();
      plKey(13);
      return;
    }
    // primo OK nella pagina: attiva le frecce (il clic sulla riga vale comunque)
    plRequest();
  }, true);

  // clic del mouse / puntatore del telecomando
  $('btn-login').addEventListener('click', function () { doLogin(true); });
  $('tab-xtream').addEventListener('click', function () { setMode('xtream'); loginFocusTo(0); });
  $('tab-m3u').addEventListener('click', function () { setMode('m3u'); loginFocusTo(1); });

  // ---------------------------------------------------------------- tasto Indietro del browser
  // Il tasto Indietro della TV fa "pagina precedente": teniamo una voce finta nella cronologia
  // e la usiamo come Indietro dentro l'app. Al livello più alto si esce davvero.
  var lastBackKey = 0;
  // Se arrivano le frecce (modalità app) mostriamo i comandi normali invece dei numeri
  var ARROW_HINT = 'Frecce per muoverti · OK apri · Indietro torna · Rosso: preferito';
  function arrowsWork() {
    if (document.body.classList.contains('arrows')) return;
    document.body.classList.add('arrows');
    var el = document.querySelector('.keys'); if (el) el.textContent = ARROW_HINT;
    try { localStorage.setItem('vp.arrows', '1'); } catch (e) {}
  }
  try { if (localStorage.getItem('vp.arrows') === '1') setTimeout(arrowsWork, 0); } catch (e) {}
  function exitApp() {
    try { if (typeof window.Hisense_Exit === 'function') { window.Hisense_Exit(); return; } } catch (e) {}
    try { window.close(); } catch (e) {}
    // nel browser normale window.close() non fa nulla: si torna alla pagina precedente
    setTimeout(function () { try { history.go(-2); } catch (e) {} }, 300);
  }
  function armBack() { try { history.pushState({ vp: 1 }, '', location.href); } catch (e) {} }
  window.addEventListener('popstate', function () {
    if (Date.now() - lastBackKey < 600) { armBack(); return; } // già gestito dal tasto
    var stay = true;
    if (screen === 'player') exitPlayer();
    else if (screen === 'browse') stay = browseKey(KEY.BACK[0]);
    else stay = false;
    if (stay) armBack();
    else history.back();
  });
  armBack();

  // ---------------------------------------------------------------- avvio
  if ((cfg.mode === 'xtream' && cfg.server && cfg.user) || (cfg.mode === 'm3u' && cfg.m3u)) {
    show('login');
    setMode(cfg.mode);
    loginMsg('Accesso in corso…', true);
    doLogin(false);
  } else {
    showLogin('');
  }

  // per i test
  window.__vp = { PL: PL, parseM3U: parseM3U, m3uAsXtream: m3uAsXtream, fixStreamUrl: fixStreamUrl, proxify: proxify, cfg: cfg };
})();
