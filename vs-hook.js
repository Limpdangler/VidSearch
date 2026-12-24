// Vid Search player helper.
// vs-hook version: 2026122401
//   (The app uses whichever copy has the highest version: the one built into the app, or
//   the one on the website. Raise this number every time the file changes.)
// The app adds this to every page and every box (iframe) inside it, before the
// page's own code runs. Inside the video player's boxes it finds the main video
// and lets Vid Search control it with standard video commands — it never touches
// the player's own buttons or ads. It also passes the player's fullscreen button on
// to Vid Search's fullscreen, so Skip intro and Up next stay on screen.
//
//   Vid Search -> helper:  { vsHookCmd: 'play' | 'pause' | 'seek' | 'state' | 'fsAck' | 'fsFallback'
//                                       | 'start' | 'lock' | 'unmute', t, token }
//   helper -> Vid Search:  { vsHook: 'state', pos, dur, paused, ended, muted, token }
//                          { vsHook: 'fullscreen', token }
//                          { vsHook: 'key', key, token }        (TV remote arrows pressed inside the player)
//                          { vsHook: 'dbltap', side, secs, token }  (double-tap: left -1 / middle 0 / right 1)
//                          { vsHook: 'tap', token }             (you touched the player)
//
// __TOKEN__ is replaced by the app with a random code each time it starts, so
// only Vid Search's own messages are obeyed.
(function () {
  'use strict';
  if (window.__vsHookInstalled) return;
  window.__vsHookInstalled = true;

  var TOKEN = '__TOKEN__';

  // In the Vid Search page itself: just announce that the helper is available.
  if (window === window.top) {
    try { window.VS_HOOK = { token: TOKEN, version: 1, build: 2026122401 }; } catch (e) {}   // build = the "vs-hook version" at the top
    return;
  }

  // ── Subtitles start off ─────────────────────────────────────
  // Every video starts with subtitles off, whatever the player remembers from last time:
  // its subtitle tracks are switched off and the boxes players draw subtitles in are
  // hidden. As soon as you open the player's subtitles / CC button (a tap on the phone,
  // or OK on it with the remote), the player is left to do as you choose for that video.
  var subsHeld = true;
  var SUBS_PLAIN = '.jw-captions,.jw-text-track-container,.vjs-text-track-display,.plyr__captions,' +
    '.art-subtitle,.shaka-text-container,.mejs__captions-layer,.dplayer-subtitle,.fluid_subtitles_container,' +
    'media-captions,[data-media-captions],.vds-captions,.vjs-text-track-cue';
  var SUBS_CSS = SUBS_PLAIN + '{visibility:hidden!important}' +
    // (separate rules: an older Android that doesn't understand one still uses the others)
    '[class*="subtitle" i]:not(button):not([role="button"]):not(:has(button,[role="button"],svg,input,select)){visibility:hidden!important}' +
    '[class*="caption" i]:not(button):not([role="button"]):not(:has(button,[role="button"],svg,input,select)){visibility:hidden!important}' +
    'video::cue{visibility:hidden!important}';
  function holdSubsStyle() {
    if (!subsHeld) return;
    var st = document.getElementById('vs-hook-subs');
    if (!st) { st = document.createElement('style'); st.id = 'vs-hook-subs'; st.textContent = SUBS_CSS; }
    var home = document.head || document.documentElement;
    if (home && !st.isConnected) home.appendChild(st);
  }
  var subsFlips = 0, subsFlipsAt = 0;
  function subsOff() {
    if (!subsHeld) return;
    holdSubsStyle();
    // (if a player keeps switching them back on straight away, stop arguing with it:
    //  the hidden subtitle boxes still keep them off screen)
    var now = Date.now();
    if (now - subsFlipsAt > 5000) { subsFlips = 0; subsFlipsAt = now; }
    if (subsFlips > 30) return;
    var vids = allVideos(document);
    for (var i = 0; i < vids.length; i++) {
      var tt = vids[i].textTracks;
      if (!tt) continue;
      for (var j = 0; j < tt.length; j++) {
        if ((tt[j].kind === 'subtitles' || tt[j].kind === 'captions') && tt[j].mode !== 'disabled') {
          try { tt[j].mode = 'disabled'; subsFlips++; } catch (e) {}
        }
      }
      if (!vids[i].__vsSubsWatch && tt && tt.addEventListener) {
        vids[i].__vsSubsWatch = true;
        tt.addEventListener('addtrack', function () { setTimeout(subsOff, 0); });
        tt.addEventListener('change', function () { setTimeout(subsOff, 0); });
      }
    }
  }
  function isSubsButton(el) {
    // the thing you pressed and the button it's part of (not the whole control bar)
    for (var n = el, d = 0; n && n.nodeType === 1 && d < 3; n = n.parentElement, d++) {
      var r = n.getBoundingClientRect();
      if (d > 0 && (r.width > 120 || r.height > 120)) break;
      var words = ((n.getAttribute('aria-label') || '') + ' ' + (n.getAttribute('title') || '') + ' ' +
                   (typeof n.className === 'string' ? n.className : '') + ' ' + (n.id || '') + ' ' +
                   (d === 0 && (n.textContent || '').length < 25 ? n.textContent : '')).toLowerCase();
      if (/caption|subtitle|\bcc\b|\bsubs?\b/.test(words)) return true;
    }
    return false;
  }
  function letSubsBe() {
    if (!subsHeld) return;
    subsHeld = false;
    try {
      var tracks = document.querySelectorAll('track');
      for (var i = 0; i < tracks.length; i++) if (tracks[i].__vsSrc) tracks[i].setAttribute('src', tracks[i].__vsSrc);
    } catch (e) {}
    var st = document.getElementById('vs-hook-subs');
    if (st) st.remove();
  }
  // 1. Forget what the player remembers. Players save "subtitles on, English" in their own
  //    storage and switch them back on every time. This runs before the player does, so it
  //    wipes that memory first and the player starts with its own default (normally off).
  var SUBS_MEMORY = /subtit|caption|textTrack|\bcc\b|(^|[^a-z])subs?([^a-z]|$)|sub_?lang|pljssub|cue/i;
  [function () { return window.localStorage; }, function () { return window.sessionStorage; }].forEach(function (get) {
    try {
      var store = get();
      for (var i = store.length - 1; i >= 0; i--) {
        var k = store.key(i);
        if (k && SUBS_MEMORY.test(k)) store.removeItem(k);
      }
    } catch (e) {}
  });
  try {
    document.cookie.split(';').forEach(function (c) {
      var name = c.split('=')[0].trim();
      if (name && SUBS_MEMORY.test(name)) document.cookie = name + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    });
  } catch (e) {}

  // 2. Don't let subtitle files load (until you ask for subtitles). A player can't show
  //    subtitles it never received, however it draws them. The player is handed an empty
  //    subtitle file instead, so it doesn't keep retrying or show an error.
  var SUBS_FILE = /\.(vtt|webvtt|srt|ass|ssa)(\?|#|$)|\/(subtitles?|subs|captions?)\/|[?&](format|type)=(vtt|srt)/i;
  var EMPTY_SUBS = 'WEBVTT\n\n';
  function subsFile(url) {
    try { return SUBS_FILE.test(String(url && url.url || url)); } catch (e) { return false; }
  }
  try {
    var realFetch = window.fetch;
    if (realFetch) {
      window.fetch = function (input) {
        if (subsHeld && subsFile(input)) {
          return Promise.resolve(new Response(EMPTY_SUBS, { status: 200, headers: { 'Content-Type': 'text/vtt' } }));
        }
        return realFetch.apply(this, arguments);
      };
      try { window.fetch.toString = function () { return realFetch.toString(); }; } catch (e) {}
    }
    var XO = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
      if (subsHeld && subsFile(url)) {
        // ask for an empty subtitle file instead (a tiny one made right here)
        arguments[1] = 'data:text/vtt;charset=utf-8,' + encodeURIComponent(EMPTY_SUBS);
      }
      return XO.apply(this, arguments);
    };
  } catch (e) {}
  // 3. Subtitle tracks written into the page: not switched on by default
  function untrack(root) {
    try {
      var tracks = (root.querySelectorAll ? root : document).querySelectorAll('track');
      for (var i = 0; i < tracks.length; i++) {
        var t = tracks[i];
        if (t.hasAttribute('default')) t.removeAttribute('default');
        if (subsFile(t.getAttribute('src') || '') && !t.__vsSrc) {
          t.__vsSrc = t.getAttribute('src');
          t.setAttribute('src', 'data:text/vtt;charset=utf-8,' + encodeURIComponent(EMPTY_SUBS));
        }
      }
    } catch (e) {}
  }
  try {
    new MutationObserver(function () { if (subsHeld) untrack(document); })
      .observe(document, { childList: true, subtree: true });
  } catch (e) {}

  holdSubsStyle();
  setInterval(subsOff, 1000);
  window.addEventListener('pointerdown', function (e) {
    if (subsHeld && e.isTrusted && isSubsButton(e.target)) letSubsBe();
  }, true);

  // ── Fullscreen: use Vid Search's instead of the player's ────
  // The player's own fullscreen only enlarges the video, which hides Vid Search's
  // Skip intro and Up next buttons. So when the player asks for fullscreen, ask Vid
  // Search instead. If Vid Search doesn't answer within a moment (an older version of
  // the site), or can't do it, the player gets its own fullscreen as normal.
  var fsWait = null;   // { el, original, args, resolve, timer }

  function fsOwn() {
    var w = fsWait;
    fsWait = null;
    if (!w) return;
    clearTimeout(w.timer);
    try {
      var r = w.original.apply(w.el, w.args);
      if (r && r.then) r.then(w.resolve, w.resolve); else w.resolve();
    } catch (e) { w.resolve(); }
  }

  function askVidSearch(el, original, args) {
    if (Date.now() < tapGuardUntil) return Promise.resolve();   // that was a double-tap to jump
    if (fsWait) { clearTimeout(fsWait.timer); fsWait.resolve(); }
    return new Promise(function (resolve) {
      fsWait = { el: el, original: original, args: args, resolve: resolve,
                 timer: setTimeout(fsOwn, 700) };
      try { window.top.postMessage({ vsHook: 'fullscreen', token: TOKEN }, '*'); } catch (e) { fsOwn(); }
    });
  }

  // Some players check whether built-in functions have been changed. Make the
  // replacements look exactly like the originals if they look.
  var disguise = typeof WeakMap === 'function' ? new WeakMap() : null;
  if (disguise) {
    try {
      var realToString = Function.prototype.toString;
      var fakeToString = function toString() {
        return realToString.call((disguise.get(this)) || this);
      };
      disguise.set(fakeToString, realToString);
      Function.prototype.toString = fakeToString;
    } catch (e) { disguise = null; }
  }

  function catchFullscreen(proto, name) {
    try {
      var original = proto && proto[name];
      if (typeof original !== 'function') return;
      var replacement = function () { return askVidSearch(this, original, arguments); };
      try { Object.defineProperty(replacement, 'name', { value: original.name }); } catch (e) {}
      if (disguise) disguise.set(replacement, original);
      proto[name] = replacement;
    } catch (e) {}
  }
  catchFullscreen(Element.prototype, 'requestFullscreen');
  catchFullscreen(Element.prototype, 'webkitRequestFullscreen');
  catchFullscreen(Element.prototype, 'webkitRequestFullScreen');
  if (window.HTMLVideoElement) {
    catchFullscreen(HTMLVideoElement.prototype, 'webkitEnterFullscreen');
    catchFullscreen(HTMLVideoElement.prototype, 'webkitEnterFullScreen');
  }

  // ── Pop-ups: refuse them quietly, inside the player ─────────
  // Players like vidsrc lay an invisible ad layer over the video after a few minutes,
  // so your next tap tries to open an ad. The app already blocks the ad, but just
  // trying to open a new window makes Android drop out of fullscreen. Refusing it here,
  // before it gets that far, keeps you in fullscreen. Nothing in a player needs one.
  // It hands back a pretend window rather than nothing: some players (VidRift) treat
  // "nothing" as a sign they've been locked down ("sandboxed") and refuse to play.
  function pretendWindow() {
    var w = {
      closed: false, opener: null, name: '', length: 0,
      close: function () { w.closed = true; },
      focus: function () {}, blur: function () {}, postMessage: function () {},
      moveTo: function () {}, resizeTo: function () {}, stop: function () {},
      location: { href: 'about:blank', assign: function () {}, replace: function () {}, reload: function () {} },
      document: { write: function () {}, writeln: function () {}, open: function () {}, close: function () {},
                  body: null, documentElement: null }
    };
    w.window = w; w.self = w; w.top = w; w.parent = w; w.frames = w;
    return w;
  }
  try {
    var noPopup = function open() { return pretendWindow(); };
    if (disguise) disguise.set(noPopup, window.open);
    window.open = noPopup;
  } catch (e) {}
  // Links that would open in a new window (or take over the whole page) do nothing
  window.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var t = (a.getAttribute('target') || '').toLowerCase();
    if (t && t !== '_self') e.preventDefault();
  }, true);
  // Tell Vid Search when you tap inside the player (so it can put you back into
  // fullscreen if something knocks you out of it)
  var lastTapSent = 0;
  window.addEventListener('pointerdown', function () {
    var now = Date.now();
    if (now - lastTapSent < 400) return;
    lastTapSent = now;
    try { window.top.postMessage({ vsHook: 'tap', token: TOKEN }, '*'); } catch (e) {}
  }, true);

  // ── Once the video is playing: lock the player down ─────────
  // Ad scripts sometimes drop an ad web page over the video, or send the player's box
  // off to an ad site. Once Vid Search says the video is playing, the player has
  // everything it needs, so from then on, in every box inside the player:
  //   - new boxes (iframes) are removed as soon as they appear
  //   - nothing can switch a box to a different website (by script or by a tap)
  // Before that, nothing is touched, so players can set themselves up normally.
  var lockedDown = false;

  // "example.co.uk" style: the last two parts of the name (three for .co.uk etc.)
  function siteOf(host) {
    host = (host || '').toLowerCase();
    var parts = host.split('.');
    if (parts.length <= 2) return host;
    var two = parts.slice(-2).join('.');
    if (/^(co|com|org|net|gov|ac|edu)\.[a-z]{2}$/.test(two)) return parts.slice(-3).join('.');
    return two;
  }
  function otherSite(url) {
    try {
      var u = new URL(url, location.href);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return true;
      return siteOf(u.hostname) !== siteOf(location.hostname);
    } catch (e) { return false; }
  }

  // ── The storeroom: ads hidden, not deleted ──
  // Deleting an ad can make its script put it straight back, over and over. Instead it's
  // left exactly where it is, at its normal size, but made fully see-through and
  // untouchable: its script finds it still there and leaves it alone, and you never see
  // it or press it by accident.
  var STORE_CSS = '[data-vs-stored],[data-vs-stored] *{opacity:0!important;pointer-events:none!important;' +
                  'animation:none!important;transition:none!important}';
  function storeAway(el) {
    if (!el || el.nodeType !== 1 || el.hasAttribute('data-vs-stored')) return;
    try {
      var root = el.getRootNode ? el.getRootNode() : document;
      var host = root && root.host ? root : document;
      var sheetHome = host === document ? (document.head || document.documentElement) : host;
      if (sheetHome && !(sheetHome.querySelector && sheetHome.querySelector(':scope > style[data-vs-store]'))) {
        var st = document.createElement('style');
        st.setAttribute('data-vs-store', '1');
        st.textContent = STORE_CSS;
        sheetHome.appendChild(st);
      }
    } catch (e) {}
    el.setAttribute('data-vs-stored', '1');
    el.setAttribute('aria-hidden', 'true');
    try {
      el.style.setProperty('opacity', '0', 'important');
      el.style.setProperty('pointer-events', 'none', 'important');
    } catch (e) {}
  }
  function stored(el) { return !!(el && el.closest && el.closest('[data-vs-stored]')); }

  function killFrame(f) {
    try { f.style.setProperty('display', 'none', 'important'); } catch (e) {}
    try { f.src = 'about:blank'; } catch (e) {}
    try { f.remove(); } catch (e) {}
  }
  function killFramesIn(node) {
    if (!node || node.nodeType !== 1) return;
    if (node.tagName === 'IFRAME' || node.tagName === 'FRAME' || node.tagName === 'OBJECT' || node.tagName === 'EMBED') { killFrame(node); return; }
    try {
      var list = node.querySelectorAll('iframe, frame, object, embed');
      for (var i = 0; i < list.length; i++) killFrame(list[i]);
    } catch (e) {}
  }

  function lockDown() {
    if (lockedDown) return;
    lockedDown = true;
    try {
      new MutationObserver(function (muts) {
        for (var i = 0; i < muts.length; i++) {
          var m = muts[i];
          if (m.type === 'attributes') { if (m.target.tagName === 'IFRAME') killFrame(m.target); continue; }
          for (var j = 0; j < m.addedNodes.length; j++) killFramesIn(m.addedNodes[j]);
        }
      }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
    } catch (e) {}
    // Boxes that were already there but hidden or tiny when the video started, then
    // suddenly grow over the player later on: that's an ad springing up. (The player's
    // own box is already big at that point, so it's never touched.)
    try {
      var bigAtStart = typeof WeakSet === 'function' ? new WeakSet() : null;
      var isBig = function (f) {
        var r = f.getBoundingClientRect();
        var vw = window.innerWidth || 1, vh = window.innerHeight || 1;
        if (r.width * r.height < vw * vh * 0.3) return false;
        var cs = getComputedStyle(f);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.1;
      };
      var boxes = document.querySelectorAll('iframe, frame');
      for (var k = 0; k < boxes.length; k++) if (bigAtStart && isBig(boxes[k])) bigAtStart.add(boxes[k]);
      if (bigAtStart) setInterval(function () {
        var list = document.querySelectorAll('iframe, frame');
        for (var q = 0; q < list.length; q++) {
          if (!bigAtStart.has(list[q]) && !stored(list[q]) && isBig(list[q])) storeAway(list[q]);
        }
      }, 700);
    } catch (e) {}
    // Script trying to move this box to another website
    try {
      if (window.navigation && navigation.addEventListener) {
        navigation.addEventListener('navigate', function (e) {
          if (!e.destination || e.hashChange) return;
          if (e.cancelable && otherSite(e.destination.url)) e.preventDefault();
        });
      }
    } catch (e) {}
  }
  // Taps on links to another website (once locked down)
  window.addEventListener('click', function (e) {
    if (!lockedDown) return;
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (a && otherSite(a.href)) e.preventDefault();
  }, true);

  // ── Fake "prove you're not a robot" / QR-code screens ────────
  // A common TV ad scam: a screen over the video saying "scan the QR code to prove
  // you're not a robot", with a countdown before you can close it. They're recognised
  // by their wording and removed as soon as they appear, whether they're drawn over the
  // player or sent in a box of their own. Real checks (Cloudflare's "Just a moment…",
  // Google and hCaptcha) are left alone, as players sometimes need to pass those.
  var BAIT = /not a robot|are you (a )?(robot|human)|prove (that )?you|verify (that )?you('| a)re|verify (you|yourself)\b|human verification|you('| a)re (a )?human|(scan|scanning) ((the|this|with|your|using|a) )*(qr|phone|camera|code)|qr[ -]?code/i;
  var REAL_CHECK_HOST = /(^|\.)(cloudflare\.com|google\.com|gstatic\.com|recaptcha\.net|hcaptcha\.com)$/i;
  var sweepTimer = null;
  // Gambling / "you've won" ad pages (treasure chests, prize wheels). These words can
  // turn up in real titles, so they only count in a box that's a page of its own with
  // no video and no other boxes in it — never in the player itself.
  var PRIZE = /try your luck|free spins|spin (the|to) win|spin the wheel|claim (your )?(prize|reward|bonus|gift)|you('| ha)ve (just )?won|you are (the |a )?(lucky )?winner|open (the|your) (chest|box|gift)/i;
  function prizePage() {
    if (!document.body || allVideos(document).length) return false;
    try { if (document.querySelector('iframe, frame')) return false; } catch (e) {}
    return PRIZE.test(document.body.innerText || document.body.textContent || '');
  }

  function realCheckPage() {
    return REAL_CHECK_HOST.test(location.hostname) || /just a moment|attention required/i.test(document.title || '');
  }
  // The outermost "floating" (fixed / absolute) box around the scam text, stopping
  // before anything that also holds the video or the player's own (big) box, so only the
  // scam goes, never the player. (Small boxes inside the scam itself don't stop it.)
  function holdsPlayer(n) {
    if (!n.querySelector) return false;
    if (n.querySelector('video') || /^video$/i.test(n.tagName)) return true;
    var W = window.innerWidth, H = window.innerHeight;
    var boxes = /^i?frame$/i.test(n.tagName) ? [n] : n.querySelectorAll('iframe, frame');
    for (var i = 0; i < boxes.length; i++) {
      var r = boxes[i].getBoundingClientRect();
      if (r.width * r.height >= W * H * 0.4) return true;
    }
    return false;
  }
  function overlayRoot(el) {
    var root = null;
    for (var n = el; n && n !== document.body && n !== document.documentElement;
         n = n.parentElement || (n.parentNode && n.parentNode.host)) {      // (also out of hidden sections)
      if (holdsPlayer(n)) break;
      try {
        var pos = getComputedStyle(n).position;
        if (pos === 'fixed' || pos === 'absolute') root = n;
      } catch (e) {}
    }
    return root;
  }
  // A QR code picture (scam screens want you to scan one with your phone)
  var QR = /(^|[^a-z])qr([^a-z]|$)|qrcode|qr-code|qrserver|create-qr/i;
  function qrPicture(el) {
    var what = (el.getAttribute('src') || '') + ' ' + (el.getAttribute('alt') || '') + ' ' +
               (el.id || '') + ' ' + (typeof el.className === 'string' ? el.className :
               (el.className && el.className.baseVal) || '');
    return QR.test(what);
  }
  var SCAN_TALK = /scan|phone|camera|robot|human|verif|captcha|prove|continue watching|close in|skip in|wait \d|\b\d{1,2}\s*(s|sec|seconds)\b/i;
  function squarish(el) {
    var r = el.getBoundingClientRect();
    if (r.width < 90 || r.width > 420) return false;
    var k = r.width / Math.max(1, r.height);
    return k > 0.85 && k < 1.18;
  }
  // Everywhere text and pictures can hide: the page and any hidden sections inside it
  function allRoots() {
    var roots = [document];
    findAll(document, '*', []).forEach(function (el) { if (el.shadowRoot) roots.push(el.shadowRoot); });
    return roots;
  }
  // Things marking a scam screen: its words, words in labels and picture descriptions,
  // and QR code pictures
  function baitMarks() {
    var marks = [];
    allRoots().forEach(function (root) {
      var start = root === document ? document.body : root;
      if (!start) return;
      var walker = document.createTreeWalker(start, NodeFilter.SHOW_TEXT, null), node;
      while ((node = walker.nextNode())) {
        if (!BAIT.test(node.data)) continue;
        var el = node.parentElement;
        if (el && !el.closest('script, style')) marks.push(el);
      }
      try {
        var tagged = root.querySelectorAll('[alt], [title], [aria-label], img, canvas, svg');
        for (var i = 0; i < tagged.length; i++) {
          var t = tagged[i];
          var words = (t.getAttribute('alt') || '') + ' ' + (t.getAttribute('title') || '') + ' ' + (t.getAttribute('aria-label') || '');
          if (BAIT.test(words) || (/^(img|canvas|svg)$/i.test(t.tagName) && qrPicture(t))) { marks.push(t); continue; }
          // A square picture (a QR code's shape) on a floating box that talks about
          // scanning, your phone, proving you're human, or counts down to a close button
          if (/^(img|canvas|svg)$/i.test(t.tagName) && squarish(t)) {
            var box = overlayRoot(t);
            if (box && SCAN_TALK.test(box.textContent || '')) marks.push(t);
          }
        }
      } catch (e) {}
    });
    return marks;
  }
  // After a scam box is removed, the dark see-through layer behind it (if it had one)
  // goes too, so it can't keep blocking the screen
  function removeBackdrops(parent) {
    if (!parent || !parent.children) return;
    var W = window.innerWidth, H = window.innerHeight;
    for (var i = parent.children.length - 1; i >= 0; i--) {
      var c = parent.children[i];
      try {
        var cs = getComputedStyle(c);
        if (cs.position !== 'fixed' && cs.position !== 'absolute') continue;
        if (c.querySelector('video, iframe') || /^(video|iframe)$/i.test(c.tagName) || stored(c)) continue;
        if ((c.textContent || '').trim().length > 20) continue;
        // a dimming layer: you can see it (see-through layers that catch taps aren't touched)
        var a = /rgba?\(([^)]+)\)/.exec(cs.backgroundColor || '');
        var alpha = a ? (a[1].split(',')[3] !== undefined ? parseFloat(a[1].split(',')[3]) : 1) : 0;
        if (alpha < 0.15 && (!cs.backdropFilter || cs.backdropFilter === 'none')) continue;
        var r = c.getBoundingClientRect();
        if (r.width * r.height >= W * H * 0.5) storeAway(c);
      } catch (e) {}
    }
  }
  function sweepBait() {
    sweepTimer = null;
    if (!document.body || realCheckPage()) return;
    if (window.top !== window && prizePage()) {
      try { document.body.innerHTML = ''; } catch (e) {}
      try { window.parent.postMessage({ vsHookAd: 'remove', token: TOKEN }, '*'); } catch (e) {}
      return;
    }
    var marks = baitMarks().filter(function (el) { return !stored(el); });
    if (!marks.length) return;
    var hidden = false, pageWide = false;
    for (var i = 0; i < marks.length; i++) {
      var el = marks[i];
      if (!el.isConnected || stored(el) || el.closest('video')) continue;
      var root = overlayRoot(el) || blockRoot(el);
      if (root) {
        var parent = root.parentNode;
        storeAway(root);
        hidden = true;
        removeBackdrops(parent);
      } else {
        pageWide = true;
      }
    }
    // The whole box is nothing but the scam screen (no video, no other boxes in it): ask
    // the box around it to put it in the storeroom
    if (pageWide && !hidden && !allVideos(document).length && !document.querySelector('iframe, frame')) {
      if (window.top !== window) {
        try { window.parent.postMessage({ vsHookAd: 'store', token: TOKEN }, '*'); } catch (e) {}
      }
    }
  }
  // When the scam isn't floating: the biggest part around it that still doesn't hold the
  // video or the player's own box
  function blockRoot(el) {
    var last = null;
    for (var n = el; n && n !== document.body && n !== document.documentElement;
         n = n.parentElement || (n.parentNode && n.parentNode.host)) {
      if (holdsPlayer(n)) break;
      last = n;
    }
    return last;
  }
  function sweepSoon() { if (!sweepTimer) sweepTimer = setTimeout(sweepBait, 400); }
  try {
    // (watch the document itself: at this early point the page's <html> may not exist yet)
    new MutationObserver(sweepSoon).observe(document, { childList: true, subtree: true, characterData: true });
  } catch (e) {}
  setInterval(sweepBait, 2000);

  // ── Find the main video ─────────────────────────────────────
  // Some players hide their video inside "shadow" sections, so look there too.
  function allVideos(root, out, deep) {
    out = out || [];
    try {
      var vids = root.querySelectorAll('video');
      for (var i = 0; i < vids.length; i++) out.push(vids[i]);
      if (deep) {
        var all = root.querySelectorAll('*');
        for (var j = 0; j < all.length; j++) {
          if (all[j].shadowRoot) allVideos(all[j].shadowRoot, out, true);
        }
      }
    } catch (e) {}
    // Only dig into hidden sections if nothing was found the normal way
    if (!deep && out.length === 0 && root === document) return allVideos(document, [], true);
    return out;
  }

  // The main video = the longest one (ads are short), then the biggest on screen
  function mainVideo() {
    var vids = allVideos(document);
    var best = null, bestScore = -1;
    for (var i = 0; i < vids.length; i++) {
      var v = vids[i];
      var d = videoLength(v);
      var r = v.getBoundingClientRect();
      var score = d * 100000 + r.width * r.height;
      if (score > bestScore) { best = v; bestScore = score; }
    }
    return best;
  }

  // Length of the video. Some streams say "unknown" (infinite): then use how far
  // you can jump to instead.
  function videoLength(v) {
    if (isFinite(v.duration) && v.duration > 0) return v.duration;
    try {
      var s = v.seekable;
      if (s && s.length) { var end = s.end(s.length - 1); if (isFinite(end)) return end; }
    } catch (e) {}
    return 0;
  }

  // ── Nothing may cover the video ─────────────────────────────
  // Ads don't always say what they are (a QR code can be one big picture with the words
  // drawn on it), so this goes by where things are instead: the box that holds the video
  // is the only box allowed over the player. Each box that holds the video tells the box
  // around it "the video's in here", all the way up. Then in each box:
  //   • any other box (a separate little window) lying over the video's box, and
  //   • any floating panel over the video that's mostly one big picture with few words
  //     and none of the player's own buttons
  // go in the storeroom (hidden, left in place, untouchable).
  var playerBoxes = typeof WeakSet === 'function' ? new WeakSet() : null;
  function videoHere() {
    var v = mainVideo();
    if (!v) return null;
    var r = v.getBoundingClientRect();
    return r.width > 50 && r.height > 50 ? v : null;
  }
  function tellParentVideoHere() {
    if (window.top === window) return;
    try { window.parent.postMessage({ vsHookPlayerHere: true, token: TOKEN }, '*'); } catch (e) {}
  }
  function overlapShare(a, b) {          // how much of b is covered by a (0 to 1)
    var w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    var h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    if (w <= 0 || h <= 0) return 0;
    return (w * h) / Math.max(1, b.width * b.height);
  }
  function playerRect() {
    var v = videoHere();
    if (v) return v.getBoundingClientRect();
    if (!playerBoxes) return null;
    var boxes = document.querySelectorAll('iframe, frame');
    for (var i = 0; i < boxes.length; i++) {
      if (playerBoxes.has(boxes[i]) && !stored(boxes[i])) {
        var r = boxes[i].getBoundingClientRect();
        if (r.width > 50 && r.height > 50) return r;
      }
    }
    return null;
  }
  function pictureAd(el, pr) {
    var r = el.getBoundingClientRect();
    if (overlapShare(r, pr) < 0.2) return false;                     // not really over the video
    if (stored(el) || el.querySelector('video')) return false;
    var cs = getComputedStyle(el);
    if (cs.position !== 'fixed' && cs.position !== 'absolute') return false;
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.1) return false;
    if ((el.textContent || '').trim().length > 150) return false;    // menus, lists, subtitles
    if (el.querySelectorAll('svg').length > 2) return false;         // the player's own buttons
    var media = el.querySelectorAll('img, canvas, picture, iframe');
    for (var i = 0; i < media.length; i++) {
      var m = media[i].getBoundingClientRect();
      if (m.width * m.height >= r.width * r.height * 0.25 && m.width >= 80 && m.height >= 80) {
        if (playerBoxes && playerBoxes.has(media[i])) return false;
        // and it's actually on top
        var hit = null;
        try { hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); } catch (e) {}
        return !!hit && (hit === el || el.contains(hit));
      }
    }
    return false;
  }
  function guardPlayer() {
    if (realCheckPage()) return;
    if (videoHere()) tellParentVideoHere();
    var pr = playerRect();
    if (!pr) return;
    // Other little windows lying over the video's box
    var boxes = document.querySelectorAll('iframe, frame');
    for (var i = 0; i < boxes.length; i++) {
      var f = boxes[i];
      if (stored(f) || (playerBoxes && playerBoxes.has(f))) continue;
      var r = f.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      var cs = getComputedStyle(f);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      if (overlapShare(r, pr) >= 0.15) storeAway(f);
    }
    // Floating picture panels over the video (in this box)
    if (videoHere()) {
      var floats = document.querySelectorAll('body div, body section, body aside, body a, body span');
      for (var k = 0; k < floats.length && k < 3000; k++) {
        try { if (pictureAd(floats[k], pr)) storeAway(floats[k]); } catch (e) {}
      }
    }
  }
  setInterval(guardPlayer, 1000);

  // ── Report to Vid Search ────────────────────────────────────
  var lastSent = 0;
  function report(force) {
    var v = mainVideo();
    if (!v) return;
    var now = Date.now();
    if (!force && now - lastSent < 1000) return;   // at most once a second while playing
    lastSent = now;
    try {
      window.top.postMessage({
        vsHook: 'state',
        token: TOKEN,
        pos: v.currentTime || 0,
        dur: videoLength(v),
        paused: !!v.paused,
        ended: !!v.ended,
        muted: !!v.muted || v.volume === 0
      }, '*');
    } catch (e) {}
  }

  var watched = typeof WeakSet === 'function' ? new WeakSet() : null;
  function watch(v) {
    if (!watched || watched.has(v)) return;
    watched.add(v);
    ['loadedmetadata', 'play', 'playing', 'pause', 'seeked', 'ended'].forEach(function (ev) {
      v.addEventListener(ev, function () { report(true); });
    });
    v.addEventListener('timeupdate', function () { report(false); });
  }

  // Say hello to Vid Search (so it can show "connected" / "no video found")
  var helloCount = -1;
  function hello(n) {
    if (n === helloCount) return;
    helloCount = n;
    try { window.top.postMessage({ vsHook: 'hello', token: TOKEN, videos: n }, '*'); } catch (e) {}
  }

  function scan() {
    var vids = allVideos(document);
    for (var i = 0; i < vids.length; i++) watch(vids[i]);
    hello(vids.length);
  }

  // Players often add their video later, so keep an eye out
  setInterval(scan, 1000);
  document.addEventListener('DOMContentLoaded', scan);

  // ── Hide the player's controls after Vid Search presses play ──
  // A paused player shows its controls. When Vid Search un-pauses it (e.g. from the
  // floating window, where you can't touch the video), the player never notices you've
  // "left", so its controls stay on top of the picture. Pretend the mouse moved and then
  // left the player, which is what normally makes them fade away.
  function fire(el, type, bubbles, x, y) {
    try {
      var Ctor = (type.indexOf('pointer') === 0 && window.PointerEvent) ? window.PointerEvent : window.MouseEvent;
      el.dispatchEvent(new Ctor(type, { bubbles: bubbles, cancelable: true, view: window, clientX: x, clientY: y }));
    } catch (e) {}
  }
  function hideControls() {
    if (menuOn) return;                 // you're using the player's buttons
    var v = mainVideo();
    if (!v || v.paused) return;
    var r = v.getBoundingClientRect();
    var x = r.left + r.width / 2, y = r.top + r.height / 2;
    fire(v, 'pointermove', true, x, y);
    fire(v, 'mousemove', true, x, y);
    setTimeout(function () {
      fire(v, 'pointerout', true, x, y);
      fire(v, 'mouseout', true, x, y);
      for (var el = v; el && el !== document.documentElement; el = el.parentElement) {
        fire(el, 'pointerleave', false, x, y);
        fire(el, 'mouseleave', false, x, y);
      }
    }, 200);
  }
  function hideControlsSoon() {
    setTimeout(hideControls, 600);
    setTimeout(hideControls, 3000);
  }

  // ── Press the start button on a cover screen ────────────────
  // Some players (vidsrc) open on a cover picture with a big play button, and only load
  // the video once it's pressed. When Vid Search wants the video to start by itself, press
  // it — once per box, and only if this box has no video of its own yet.
  var START_BUTTONS = '#pl_but, .pl_but, #play-button, .play-button, #playbtn, .playbtn, .play-btn, ' +
      '.btn-play, .vjs-big-play-button, .jw-display-icon-display, .plyr__control--overlaid, ' +
      '[aria-label="Play"], [title="Play"]';
  var startPressed = false;
  function pressIt(b) {
    var r = b.getBoundingClientRect();
    var x = r.left + r.width / 2, y = r.top + r.height / 2;
    fire(b, 'pointerdown', true, x, y);
    fire(b, 'mousedown', true, x, y);
    fire(b, 'pointerup', true, x, y);
    fire(b, 'mouseup', true, x, y);
    try { b.click(); } catch (e) {}
  }
  function pressStart() {
    if (startPressed || allVideos(document).length) return;
    var list;
    try { list = document.querySelectorAll(START_BUTTONS); } catch (e) { return; }
    for (var i = 0; i < list.length; i++) {
      var r = list[i].getBoundingClientRect();
      if (r.width < 20 || r.height < 20) continue;       // hidden or tiny: not it
      startPressed = true;
      pressIt(list[i]);
      return;
    }
    // Didn't recognise a button: press whatever's in the middle of the cover, which is
    // where the big play button goes. Only on a cover with a picture and no inner boxes.
    try {
      var w = innerWidth, h = innerHeight;
      if (w < 200 || h < 120 || document.querySelector('iframe')) return;
      var mid = document.elementFromPoint(w / 2, h / 2);
      if (!mid || mid === document.body || mid === document.documentElement) return;
      if (mid.closest && mid.closest('a[href]')) return;  // a link: could be an ad
      startPressed = true;
      pressIt(mid);
    } catch (e) {}
  }

  // ── TV remote: arrows go to Vid Search, not the player ─────
  // Web players use the up/down arrows for their own volume, so on a TV pressing up/down
  // after OK on the video changed the volume instead of moving around Vid Search. On a TV
  // (the app adds "VidSearchTV" to its name there), pass the arrows to Vid Search instead.
  var ON_TV = /VidSearchTV/.test(navigator.userAgent);
  var ARROWS = { ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1, Up: 1, Down: 1, Left: 1, Right: 1 };
  if (ON_TV) {
    window.addEventListener('keydown', function (e) {
      if (menuOn && (e.key === 'Enter' || e.key === ' ' || e.key === 'Select')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        try { window.top.postMessage({ vsHook: 'key', key: 'Enter', token: TOKEN }, '*'); } catch (err) {}
        return;
      }
      if (!ARROWS[e.key]) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      var key = e.key.indexOf('Arrow') === 0 ? e.key : 'Arrow' + e.key;
      try { window.top.postMessage({ vsHook: 'key', key: key, token: TOKEN }, '*'); } catch (err) {}
    }, true);
    window.addEventListener('keyup', function (e) {
      if (ARROWS[e.key]) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
  }

  // ── Double-tap the video ──
  // Tells Vid Search which third was double-tapped (left / middle / right); Vid Search
  // decides what that does (fullscreen, jump 10 seconds, pause / play). Like YouTube,
  // each extra quick tap on the left or right counts again. The
  // second tap is kept from the player, so it doesn't also count it as a double-click
  // (which many players use for fullscreen).
  var lastTap = { t: 0, side: 0 };
  var tapGuardUntil = 0;
  window.addEventListener('touchend', function (e) {
    if (menuOn) return;                                      // pressing the player's buttons
    if (e.touches && e.touches.length) return;               // still touching with another finger
    var t = e.changedTouches && e.changedTouches[0];
    if (!t || !allVideos(document).length) return;           // only where the video is
    var w = window.innerWidth || document.documentElement.clientWidth || 0;
    if (!w) return;
    var side = t.clientX < w / 3 ? -1 : (t.clientX > w * 2 / 3 ? 1 : 0);
    var now = Date.now();
    if (side === lastTap.side && now - lastTap.t < 350) {
      // Middle: a third tap starts afresh (so it doesn't pause and un-pause straight away)
      if (side === 0) lastTap = { t: 0, side: 9 }; else lastTap.t = now;
      tapGuardUntil = now + 600;
      e.preventDefault();
      e.stopImmediatePropagation();
      try { window.top.postMessage({ vsHook: 'dbltap', side: side, secs: side * 10, token: TOKEN }, '*'); } catch (err) {}
    } else {
      lastTap = { t: now, side: side };
    }
  }, { capture: true, passive: false });
  window.addEventListener('dblclick', function (e) {
    if (Date.now() < tapGuardUntil && !menuOn) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  // ── Obey Vid Search, and pass commands on to boxes inside this one ──
  // ── TV remote: use the player's own buttons (subtitles, settings, speed, quality) ──
  // Vid Search asks for this (▼ on the remote in fullscreen). The box with the video shows
  // the player's controls, puts a white frame round one of its buttons, and from then on
  // the arrows move the frame, OK presses the button, and Back finishes. Works on any
  // player, because it just looks for things on screen that can be pressed.
  var menuOn = false, menuCur = null, menuFrame = null, menuWake = null, menuReal = false, menuOpener = null;
  var CLICKY = 'button, [role="button"], [role^="menuitem"], [role="option"], [role="radio"], ' +
      '[role="checkbox"], [role="switch"], [role="tab"], a[href], input, select, li, label, ' +
      '[onclick], [tabindex]:not([tabindex="-1"])';

  function findAll(root, sel, out) {
    try {
      var list = root.querySelectorAll(sel);
      for (var i = 0; i < list.length; i++) out.push(list[i]);
      var every = root.querySelectorAll('*');
      for (var j = 0; j < every.length; j++) if (every[j].shadowRoot) findAll(every[j].shadowRoot, sel, out);
    } catch (e) {}
    return out;
  }
  function onScreen(el) {
    if (!el || !el.isConnected || el === menuFrame) return null;
    var r = el.getBoundingClientRect();
    var W = window.innerWidth, H = window.innerHeight;
    if (r.width < 6 || r.height < 6 || r.right <= 0 || r.bottom <= 0 || r.left >= W || r.top >= H) return null;
    if (r.width * r.height > W * H * 0.25) return null;        // the whole picture, not a button
    var cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || cs.pointerEvents === 'none') return null;
    // Actually on top (not hidden behind something else)
    var x = Math.min(W - 1, Math.max(0, r.left + r.width / 2));
    var y = Math.min(H - 1, Math.max(0, r.top + r.height / 2));
    var root = el.getRootNode ? el.getRootNode() : document;
    var hit = null;
    try { hit = (root.elementFromPoint ? root : document).elementFromPoint(x, y); } catch (e) {}
    if (!hit || !(hit === el || el.contains(hit) || hit.contains(el))) return null;
    return r;
  }
  // How see-through something really is (its own fading times every box it sits in)
  function seenAmount(el, memo) {
    var o = 1;
    for (var n = el; n && n.nodeType === 1; n = n.parentElement || (n.parentNode && n.parentNode.host)) {
      if (memo && memo.has(n)) { o *= memo.get(n); break; }
      var cs = getComputedStyle(n);
      if (cs.display === 'none' || cs.visibility === 'hidden') return 0;
      o *= Number(cs.opacity);
      if (o < 0.05) return 0;
    }
    if (memo) memo.set(el, o);
    return o;
  }
  // Everything showing right now (to spot what a press has just opened)
  function showingNow() {
    var all = findAll(document, 'body *', []), out = new Set(), memo = new Map();
    for (var i = 0; i < all.length && i < 6000; i++) {
      var r = all[i].getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && seenAmount(all[i], memo) > 0.05) out.add(all[i]);
    }
    return out;
  }
  // Something with words of its own in it (an option in a menu: "English", "1080p", "1.5x")
  function ownWords(el) {
    for (var c = el.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3 && /[a-z0-9]/i.test(c.textContent) && c.textContent.trim().length <= 40) return true;
    }
    return false;
  }
  var menuShown = null;     // what was showing before the last press, to spot new menus
  var menuExtra = [];       // menu options found by their words

  function rawPressables() {
    var found = findAll(document, CLICKY, []);
    var loose = findAll(document, 'body *', []);
    for (var i = 0; i < loose.length && i < 6000; i++) {
      var el = loose[i];
      try {
        if (el.ownerSVGElement) continue;                                  // a piece of an icon
        if (/^(script|style|video|audio|source|track|iframe|html|body)$/i.test(el.tagName)) continue;
        // An icon (picture) button: the small box round the icon. Many players' buttons are
        // just that, with nothing else to say they can be pressed.
        if (/^(svg|img|i)$/i.test(el.tagName)) {
          var box = el;
          for (var up1 = el.parentElement; up1 && up1 !== document.body; up1 = up1.parentElement) {
            var ur = up1.getBoundingClientRect();
            if (ur.width > 90 || ur.height > 90) break;
            box = up1;
          }
          found.push(box);
          continue;
        }
        // Anything with a pointing-hand mouse pointer (parts of one button don't count apart)
        if (getComputedStyle(el).cursor !== 'pointer') continue;
        var up = el.parentElement || (el.parentNode && el.parentNode.host);
        if (up && up !== document.body && getComputedStyle(up).cursor === 'pointer' && up.children.length < 2) continue;
        found.push(el);
      } catch (e) {}
    }
    for (var x = 0; x < menuExtra.length; x++) found.push(menuExtra[x]);
    var out = [];
    for (var k = 0; k < found.length; k++) {
      if (out.indexOf(found[k]) < 0 && onScreen(found[k])) out.push(found[k]);
    }
    // When one is inside another (a menu row with a button in it), keep the inner one
    return out.filter(function (a) {
      for (var n = 0; n < out.length; n++) if (out[n] !== a && a.contains(out[n])) return false;
      return true;
    });
  }

  // Buttons the remote already does better (◀ ▶ ⏯ ⏪ ⏩ and its own volume) are left out
  var REMOTE_DOES = /\b(play|pause|replay|volume|mute|unmute|sound|speaker|rewind|fast.?forward|forward|backward|seek|skip|next|previous|prev|\+ ?10|- ?10)\b/;
  var menuBase = null;      // the player's own bar, as it was when you pressed ▼

  // The progress bar (the line you drag to move through the video): found by its name
  // (progress, seek, timeline, slider…) or, failing that, as the long thin line near the
  // bottom. With the frame on it, ◀ ▶ move through the video, faster the longer you hold.
  var BAR_WORDS = /prog|seek|timeline|scrub|rail|slider|time.?bar|range/;
  function progressBar() {
    var W = window.innerWidth, H = window.innerHeight, best = null, bw = 0, named = false;
    var all = findAll(document, 'body *', []);
    for (var i = 0; i < all.length && i < 6000; i++) {
      var el = all[i];
      if (el.ownerSVGElement || /^(video|iframe|svg)$/i.test(el.tagName)) continue;
      var r = el.getBoundingClientRect();
      if (r.width < W * 0.3 || r.height < 2 || r.height > 30 || r.top < H * 0.5) continue;
      var isNamed = el.getAttribute('role') === 'slider' || (el.tagName === 'INPUT' && el.type === 'range') ||
                    BAR_WORDS.test(labelOf(el).replace(/\s+/g, ' ').slice(0, 200));
      if (!isNamed && named) continue;
      if (isNamed && !named) { named = true; best = null; bw = 0; }
      if (r.width > bw && onBar(el)) { bw = r.width; best = el; }
    }
    return best;
  }
  function onBar(el) {          // showing and on top, without the "not too big" rule
    var r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') return false;
    // Look at a few spots along it (other parts of the controls can overlap its edges)
    var ys = [r.top + r.height / 2, r.top + 1], xs = [0.25, 0.5, 0.75];
    for (var i = 0; i < ys.length; i++) {
      for (var j = 0; j < xs.length; j++) {
        var hit = null;
        try { hit = document.elementFromPoint(r.left + r.width * xs[j], ys[i]); } catch (e) {}
        if (hit && (hit === el || el.contains(hit) || hit.contains(el))) return true;
      }
    }
    return false;
  }
  var menuBar = null, menuFromBar = null, scrubAt = 0, scrubHeld = 0;
  var menuItems = null;     // the options of the menu that's open (the frame stays among them)
  function scrub(dir) {
    var v = mainVideo();
    if (!v || !isFinite(v.duration) || v.duration <= 0) return;
    var now = Date.now();
    if (now - scrubAt < 140) return;                     // holding the button: a steady pace
    if (now - scrubAt > 600) scrubHeld = now;            // a fresh press
    scrubAt = now;
    var step = now - scrubHeld < 2000 ? 30 : 90;         // held over 2 seconds: bigger steps
    var t = v.currentTime + (dir === 'right' ? step : -step);
    t = Math.max(0, Math.min(v.duration - 3, t));
    try { v.currentTime = t; } catch (e) {}
    try { window.top.postMessage({ vsHook: 'menu', state: 'scrub', pos: t, dur: v.duration, token: TOKEN }, '*'); } catch (e) {}
  }

  function pressables() {
    var all = rawPressables(), W = window.innerWidth, H = window.innerHeight;
    menuBar = progressBar();
    var list = all.filter(function (el) {
      if (menuBar && (el === menuBar || menuBar.contains(el) || el.contains(menuBar))) return false;
      if (REMOTE_DOES.test(labelOf(el))) return false;
      var inBar = menuBase && menuBase.indexOf(el) >= 0;
      if (!inBar) return true;                       // something a press opened (a menu): fine
      var r = el.getBoundingClientRect(), c = centre(r);
      if (r.width > r.height * 3 && r.width > W * 0.2) return false;          // the progress bar
      if (c.x > W * 0.3 && c.x < W * 0.7 && c.y > H * 0.25 && c.y < H * 0.75) return false;  // middle: play / skip
      return c.x >= W * 0.5;     // right-hand side: subtitles, settings, fullscreen, extra options
    });
    if (menuBar && !menuShownMenu()) list.push(menuBar);
    return list;
  }
  // Is one of the player's menus open? (then the progress bar is out of the way)
  function menuShownMenu() { return !!menuOpener; }
  function labelOf(el) {
    return ((el.getAttribute('aria-label') || '') + ' ' + (el.getAttribute('title') || '') + ' ' +
            (typeof el.className === 'string' ? el.className : '') + ' ' + (el.id || '') + ' ' +
            ((el.textContent || '').length < 30 ? el.textContent : '')).toLowerCase();
  }
  function wakeControls() {
    var v = mainVideo();
    if (!v) return;
    var r = v.getBoundingClientRect();
    var x = r.left + r.width / 2, y = r.top + r.height * 0.6;
    fire(v, 'pointermove', true, x, y);
    fire(v, 'mousemove', true, x, y);
    fire(v, 'pointerover', true, x, y);
    fire(v, 'mouseover', true, x, y);
    if (menuCur && menuCur.isConnected) {
      var c = menuCur.getBoundingClientRect();
      fire(menuCur, 'pointermove', true, c.left + c.width / 2, c.top + c.height / 2);
      fire(menuCur, 'mousemove', true, c.left + c.width / 2, c.top + c.height / 2);
    }
  }
  function drawFrame() {
    if (!menuOn || !menuCur) { if (menuFrame) menuFrame.style.display = 'none'; return; }
    if (!menuFrame) {
      menuFrame = document.createElement('div');
      menuFrame.setAttribute('style', 'position:fixed;pointer-events:none;z-index:2147483647;' +
        'border:3px solid #fff;border-radius:6px;box-shadow:0 0 0 2px rgba(0,0,0,.7),0 0 10px rgba(255,255,255,.6);' +
        'transition:all .12s;box-sizing:border-box');
    }
    if (!menuFrame.isConnected) (document.body || document.documentElement).appendChild(menuFrame);
    var r = menuCur.getBoundingClientRect();
    menuFrame.style.display = 'block';
    menuFrame.style.left = (r.left - 4) + 'px';
    menuFrame.style.top = (r.top - 4) + 'px';
    menuFrame.style.width = (r.width + 8) + 'px';
    menuFrame.style.height = (r.height + 8) + 'px';
  }
  function centre(r) { return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
  function nearestTo(list, r) {
    var c = centre(r), best = null, bd = Infinity;
    for (var i = 0; i < list.length; i++) {
      var o = centre(list[i].getBoundingClientRect());
      var d = Math.hypot(o.x - c.x, o.y - c.y);
      if (d < bd) { bd = d; best = list[i]; }
    }
    return best;
  }
  function firstPick(list) {
    var tests = [/caption|subtitle|\bcc\b|\bsubs?\b/, /setting|gear|quality|speed|cog/];
    for (var t = 0; t < tests.length; t++) {
      for (var i = 0; i < list.length; i++) if (tests[t].test(labelOf(list[i]))) return list[i];
    }
    // Otherwise the first one along the bottom bar (subtitles usually come first there)
    var low = -Infinity;
    for (var j = 0; j < list.length; j++) low = Math.max(low, list[j].getBoundingClientRect().bottom);
    var best = null, bl = Infinity;
    for (var k = 0; k < list.length; k++) {
      var r = list[k].getBoundingClientRect();
      if (r.bottom > low - 12 && r.left < bl) { bl = r.left; best = list[k]; }
    }
    return best;
  }
  function menuStep(dir) {
    if (menuCur && menuCur === menuBar && menuBar.isConnected && (dir === 'left' || dir === 'right')) {
      scrub(dir);
      drawFrame();
      return;
    }
    var list = pressables();
    if (!list.length) return;
    if (menuCur && menuCur === menuBar && dir === 'down') {
      // Back down to the button you came up from, or else the first one on the bottom bar
      var barTop = menuBar.getBoundingClientRect().top;
      var below = list.filter(function (el) { return el !== menuBar && el.getBoundingClientRect().top > barTop; });
      var back = menuFromBar && below.indexOf(menuFromBar) >= 0 ? menuFromBar : firstPick(below);
      if (back) { menuCur = back; drawFrame(); }
      return;
    }
    // A menu is open: move only among its options (and back to the button that opened it)
    if (menuItems) {
      var inMenu = menuItems.filter(function (el) { return list.indexOf(el) >= 0; });
      if (inMenu.length) {
        if (menuOpener && list.indexOf(menuOpener) >= 0) inMenu.push(menuOpener);
        list = inMenu;
      } else { menuItems = null; menuOpener = null; }       // it closed by itself
    }
    var was = menuCur;
    if (!menuCur || list.indexOf(menuCur) < 0) {
      menuCur = menuCur && menuCur.isConnected ? nearestTo(list, menuCur.getBoundingClientRect()) : firstPick(list);
      drawFrame();
      return;
    }
    var a = menuCur.getBoundingClientRect(), ac = centre(a);
    // The next one along the same line first (◀ ▶ = same row, ▲ ▼ = same column), nearest
    // first, so you go through them one at a time; only if there's none, the nearest anywhere
    var best = null, bestScore = Infinity, bestLine = false;
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (el === menuCur || el.contains(menuCur) || menuCur.contains(el)) continue;
      var b = el.getBoundingClientRect(), bc = centre(b);
      var along, across, line;
      if (dir === 'left' || dir === 'right') {
        along = dir === 'right' ? bc.x - ac.x : ac.x - bc.x;
        across = Math.abs(bc.y - ac.y);
        line = bc.y > a.top - 2 && bc.y < a.bottom + 2 || ac.y > b.top - 2 && ac.y < b.bottom + 2;
      } else {
        along = dir === 'down' ? bc.y - ac.y : ac.y - bc.y;
        across = Math.abs(bc.x - ac.x);
        line = bc.x > a.left - 2 && bc.x < a.right + 2 || ac.x > b.left - 2 && ac.x < b.right + 2;
      }
      if (along <= 2) continue;
      if (!line && (dir === 'left' || dir === 'right')) continue;   // ◀ ▶ stay on the same row
      var score = line ? along : along + across * 3;
      if ((line && !bestLine) || (line === bestLine && score < bestScore)) { bestScore = score; best = el; bestLine = line; }
    }
    if (best) {
      if (best === menuBar && was !== menuBar) menuFromBar = was;    // to come back to with ▼
      menuCur = best;
      drawFrame();
    }
  }
  function menuPress() {
    if (!menuCur || !menuCur.isConnected) { menuStep('down'); return; }
    if (isSubsButton(menuCur)) letSubsBe();     // you're choosing subtitles yourself
    if (menuCur === menuBar) return;      // OK on the progress bar: nothing (◀ ▶ move along it)
    var before = pressables(), pressed = menuCur, pr = pressed.getBoundingClientRect();
    menuShown = showingNow();
    // The player's own fullscreen button: we're already fullscreen, so it means "leave"
    if (/full.?screen|exit.?full|expand|maximi/.test(labelOf(pressed))) {
      try { window.top.postMessage({ vsHook: 'menu', state: 'fullscreen', token: TOKEN }, '*'); } catch (e) {}
      return;
    }
    if (menuReal) {
      // A real tap, as if you'd touched the screen there (the app does it): Vid Search
      // works out where on the screen that is
      try { window.parent.postMessage({ vsHook: 'tapUp', x: pr.left + pr.width / 2, y: pr.top + pr.height / 2, token: TOKEN }, '*'); } catch (e) {}
    } else {
      pressIt(pressed);
    }
    setTimeout(function () {
      if (!menuOn) return;
      wakeControls();
      // Options in whatever just opened, found by their words (menus often have nothing
      // else to show they can be pressed)
      var shown = showingNow();
      var added = [];
      shown.forEach(function (el) {
        if (menuShown && !menuShown.has(el) && ownWords(el) && !el.ownerSVGElement) added.push(el);
      });
      if (added.length) menuExtra = added;
      var now = pressables();
      // A menu just opened: jump into it (to the option that's ticked, if there is one)
      var fresh = now.filter(function (el) { return before.indexOf(el) < 0; });
      if (fresh.length) {
        menuOpener = pressed;                // to come back to when this menu closes
        menuItems = fresh;
        var ticked = fresh.filter(function (el) {
          for (var n = el, d = 0; n && d < 3; n = n.parentElement, d++) {
            if (n.getAttribute('aria-checked') === 'true' || n.getAttribute('aria-selected') === 'true' ||
                /\b(active|selected|checked|current|is-on)\b/.test(typeof n.className === 'string' ? n.className : '')) return true;
          }
          return false;
        });
        // otherwise the first one in the menu (top, then left)
        menuCur = ticked[0] || fresh.slice().sort(function (x, y) {
          var a = x.getBoundingClientRect(), b = y.getBoundingClientRect();
          return Math.abs(a.top - b.top) > 4 ? a.top - b.top : a.left - b.left;
        })[0];
      } else if (now.indexOf(pressed) < 0) {
        // You picked something and the menu closed: back to the button that opened it
        menuCur = menuOpener && now.indexOf(menuOpener) >= 0 ? menuOpener : (now.length ? nearestTo(now, pr) : null);
        menuOpener = null;
        menuItems = null;
      }
      drawFrame();
    }, menuReal ? 550 : 350);
  }
  function menuStart(real) {
    menuOn = true;
    menuReal = !!real;
    if (!allVideos(document).length) return;      // not the box with the video in it
    wakeControls();
    clearInterval(menuWake);
    menuWake = setInterval(function () { wakeControls(); drawFrame(); }, 1200);
    setTimeout(function () {
      if (!menuOn) return;
      wakeControls();
      menuBase = rawPressables();
      menuExtra = [];
      var list = pressables();
      menuCur = list.length ? firstPick(list) : null;
      drawFrame();
      try { window.top.postMessage({ vsHook: 'menu', state: list.length ? 'on' : 'none', token: TOKEN }, '*'); } catch (e) {}
    }, 300);
  }
  function menuEnd() {
    var was = menuOn && allVideos(document).length;
    menuOn = false;
    menuCur = null;
    menuOpener = null;
    menuBase = null;
    menuExtra = [];
    menuShown = null;
    menuBar = null;
    menuFromBar = null;
    menuItems = null;
    clearInterval(menuWake);
    drawFrame();
    if (was) hideControlsSoon();
  }

  // ── Floating window (picture-in-picture): just the video ──
  // While the app's floating window is open, the player's own buttons, bars and big play
  // button are hidden, so they can't get stuck on top of the picture. Anything holding
  // buttons, sliders or icons goes; the video (and whatever it sits in) and plain text —
  // like subtitles drawn by the player — stay.
  // (Separate rules, so an older Android that doesn't understand the first still does the rest.)
  var PIP_CSS =
    ':not(:has(video,iframe,frame)):has(button,[role="button"],[role="slider"],input,progress,svg){visibility:hidden!important}' +
    'button,[role="button"],[role="slider"],input,progress,svg{visibility:hidden!important}' +
    'video::-webkit-media-controls{display:none!important}';
  function pipLook(on) {
    var st = document.getElementById('vs-hook-pip');
    if (!on) { if (st) st.remove(); return; }
    if (!st) {
      st = document.createElement('style');
      st.id = 'vs-hook-pip';
      st.textContent = PIP_CSS;
    }
    if (!st.isConnected) (document.head || document.documentElement).appendChild(st);
  }

  // ── Phone: tap the empty middle of the picture to hide the controls ──
  // Every player shows its controls when you tap, but not all hide them again when you tap
  // the picture a second time. Here, a tap on an empty bit of the picture (not a button,
  // not the play button) while the controls are showing hides them straight away. The next
  // tap brings them back as usual. (Hidden the same way as in the floating window.)
  function quietLook(on) {
    var st = document.getElementById('vs-hook-quiet');
    if (!on) { if (st) st.remove(); return; }
    if (!st) { st = document.createElement('style'); st.id = 'vs-hook-quiet'; st.textContent = PIP_CSS; }
    if (!st.isConnected) (document.head || document.documentElement).appendChild(st);
    var v = mainVideo();
    if (v) v.addEventListener('pause', function () { quietLook(false); }, { once: true });   // paused: show them
  }
  function isControl(el) {
    var W = window.innerWidth, H = window.innerHeight;
    for (var n = el; n && n !== document.body && n.nodeType === 1; n = n.parentElement) {
      if (/^(video)$/i.test(n.tagName)) return false;
      var r = n.getBoundingClientRect();
      if (r.width * r.height > W * H * 0.25) return false;     // a layer over the whole picture
      if (n.matches && n.matches(CLICKY)) return true;
      if (/^(svg|img|i)$/i.test(n.tagName)) return true;
      try { if (getComputedStyle(n).cursor === 'pointer') return true; } catch (e) {}
    }
    return false;
  }
  function controlsShowing() {
    var list = rawPressables(), memo = new Map();
    for (var i = 0; i < list.length; i++) if (seenAmount(list[i], memo) > 0.3) return true;
    return false;
  }
  var quietTap = null;
  if (!ON_TV && window.top !== window) {
    window.addEventListener('pointerdown', function (e) {
      quietTap = null;
      if (!e.isTrusted || menuOn) return;
      if (document.getElementById('vs-hook-quiet')) { quietLook(false); return; }   // bring them back
      if (!allVideos(document).length || isControl(e.target)) return;
      quietTap = { x: e.clientX, y: e.clientY, t: Date.now(), showing: controlsShowing() };
    }, true);
    window.addEventListener('pointerup', function (e) {
      var t = quietTap;
      quietTap = null;
      if (!t || !t.showing || !e.isTrusted) return;
      if (Date.now() - t.t > 500 || Math.abs(e.clientX - t.x) > 12 || Math.abs(e.clientY - t.y) > 12) return;
      setTimeout(function () { quietLook(true); hideControls(); }, 80);
    }, true);
  }

  window.addEventListener('message', function (e) {
    var m = e.data;
    if (m && typeof m === 'object' && m.vsHookPlayerHere && m.token === TOKEN) {
      var fs2 = document.querySelectorAll('iframe, frame');
      for (var p2 = 0; p2 < fs2.length; p2++) {
        if (fs2[p2].contentWindow === e.source) {
          if (playerBoxes) playerBoxes.add(fs2[p2]);
          if (stored(fs2[p2])) {           // never keep the player itself hidden
            fs2[p2].removeAttribute('data-vs-stored');
            fs2[p2].style.removeProperty('opacity');
            fs2[p2].style.removeProperty('pointer-events');
          }
          tellParentVideoHere();
          break;
        }
      }
      return;
    }
    if (m && typeof m === 'object' && m.vsHook === 'tapUp' && m.token === TOKEN) {
      var fr = document.querySelectorAll('iframe, frame');
      for (var q = 0; q < fr.length; q++) {
        if (fr[q].contentWindow !== e.source) continue;
        var rr = fr[q].getBoundingClientRect();
        try {
          window.parent.postMessage({ vsHook: 'tapUp', token: TOKEN,
            x: rr.left + fr[q].clientLeft + m.x, y: rr.top + fr[q].clientTop + m.y }, '*');
        } catch (err) {}
        break;
      }
      return;
    }
    if (m && typeof m === 'object' && (m.vsHookAd === 'remove' || m.vsHookAd === 'store') && m.token === TOKEN) {
      var boxes = document.querySelectorAll('iframe, frame');
      for (var b = 0; b < boxes.length; b++) {
        if (boxes[b].contentWindow === e.source) {
          if (m.vsHookAd === 'store') storeAway(boxes[b]); else killFrame(boxes[b]);
          break;
        }
      }
      return;
    }
    if (typeof m === 'string') {
      if (m.indexOf('vsHookCmd') < 0) return;
      try { m = JSON.parse(m); } catch (err) { return; }
    }
    if (!m || typeof m !== 'object' || !m.vsHookCmd || m.token !== TOKEN) return;

    var fsCmd = m.vsHookCmd === 'fsAck' || m.vsHookCmd === 'fsFallback';
    if (m.vsHookCmd === 'fsAck' && fsWait) {          // Vid Search is handling it
      var w = fsWait;
      clearTimeout(w.timer);
      w.resolve();
      // keep it for a few seconds, in case Vid Search's fullscreen is refused
      w.timer = setTimeout(function () { if (fsWait === w) fsWait = null; }, 3000);
    } else if (m.vsHookCmd === 'fsFallback') {
      fsOwn();                                       // Vid Search couldn't: use the player's own
    }

    if (m.vsHookCmd === 'start') pressStart();
    if (m.vsHookCmd === 'lock') lockDown();
    if (m.vsHookCmd === 'pip') {
      pipLook(!!m.on);
      for (var g = 0; g < window.frames.length; g++) {
        try { window.frames[g].postMessage(m, '*'); } catch (err) {}
      }
      return;
    }
    if (/^menu/.test(m.vsHookCmd)) {
      if (m.vsHookCmd === 'menuStart') menuStart(m.realTap);
      else if (m.vsHookCmd === 'menuEnd') menuEnd();
      else if (menuOn && allVideos(document).length) {
        if (m.vsHookCmd === 'menuMove') { wakeControls(); menuStep(m.dir); }
        if (m.vsHookCmd === 'menuPress') { wakeControls(); menuPress(); }
      }
      for (var f = 0; f < window.frames.length; f++) {
        try { window.frames[f].postMessage(m, '*'); } catch (err) {}
      }
      return;
    }

    var v = (fsCmd || m.vsHookCmd === 'start' || m.vsHookCmd === 'lock') ? null : mainVideo();
    if (v) {
      try {
        if (m.vsHookCmd === 'play') {
          var p = v.play();
          if (p && p.catch) p.catch(function () {});
          hideControlsSoon();
        } else if (m.vsHookCmd === 'pause') {
          v.pause();
        } else if (m.vsHookCmd === 'unmute') {
          v.muted = false;                       // the player muted itself to start by itself
          if (v.volume === 0) v.volume = 1;
        } else if (m.vsHookCmd === 'seek' && isFinite(m.t)) {
          v.currentTime = Math.max(0, m.t);
          hideControlsSoon();
        }
      } catch (err) {}
      report(true);
    }

    // The video may be in a box inside this one: pass the command down
    for (var i = 0; i < window.frames.length; i++) {
      try { window.frames[i].postMessage(m, '*'); } catch (err) {}
    }
  });
})();
