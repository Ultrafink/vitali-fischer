(() => {
  'use strict';

  const SITE = window.SITE || {};
  const $ = (s, r = document) => r.querySelector(s);
  const stage = $('#stage');
  const world = $('#world');

  const C = {
    cellW: SITE.cellWidth || 380,
    cellH: SITE.cellHeight || 460,
    empty: SITE.emptyCells ?? 0.1,
    minS: SITE.minScale ?? 0.5,
    maxS: SITE.maxScale ?? 1,
    drift: SITE.drift !== false,
    overlap: SITE.overlap ?? 0.35,
    repelR: SITE.repelRadius ?? 420,
    repelF: SITE.repelForce ?? 20,
    label: 22,
    friction: 0.93,
    zoomMin: 0.3,
    zoomMax: 2
  };

  /* ---------------- helpers ---------------- */
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const mod = (a, n) => ((a % n) + n) % n;
  const pad = (n, l = 2) => String(n).padStart(l, '0');

  function hash(i, j, k) {
    let h = Math.imul(i | 0, 374761393) ^ Math.imul(j | 0, 668265263) ^ Math.imul((k | 0) + 1, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }

  /* ---------------- placeholder images ---------------- */
  function placeholders(n = 14) {
    const pals = [
      ['#1d0f0a', '#c86a2b', '#f2c48d'], ['#0c0f1a', '#38507a', '#c9b8e8'],
      ['#160909', '#8c1f2a', '#f08a6c'], ['#0b130d', '#3f6b45', '#d8e3a4'],
      ['#120c06', '#a5772e', '#f6e0a8'], ['#0a0a0f', '#5a3f6e', '#f0a6c0'],
      ['#08121a', '#2b6f8a', '#a9e1e6']
    ];
    const ratios = [0.75, 1, 1.5, 0.8, 1.78, 0.56, 1.33];
    const out = [];
    const cv = document.createElement('canvas');
    const g = cv.getContext('2d');
    for (let i = 0; i < n; i++) {
      const ar = ratios[i % ratios.length];
      const W = 640, H = Math.round(W / ar);
      cv.width = W; cv.height = H;
      const [a, b, c] = pals[i % pals.length];
      g.fillStyle = a; g.fillRect(0, 0, W, H);
      for (let k = 0; k < 3; k++) {
        const x = W * hash(i, k, 7), y = H * hash(i, k, 8), r = Math.max(W, H) * (0.35 + hash(i, k, 9) * 0.5);
        const gr = g.createRadialGradient(x, y, 0, x, y, r);
        gr.addColorStop(0, k === 0 ? c : b);
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.globalAlpha = 0.85; g.fillStyle = gr; g.fillRect(0, 0, W, H);
      }
      g.globalAlpha = 1;
      const d = g.getImageData(0, 0, W, H), p = d.data;      // film grain
      for (let q = 0; q < p.length; q += 4) {
        const v = (Math.random() - 0.5) * 22;
        p[q] += v; p[q + 1] += v; p[q + 2] += v;
      }
      g.putImageData(d, 0, 0);
      out.push({ src: cv.toDataURL('image/jpeg', 0.82), title: 'untitled-' + pad(i + 1), aspect: ar });
    }
    return out;
  }

  /* ---------------- load image sizes ---------------- */
  function measure(list) {
    return Promise.all(list.map(it => {
      if (it.w && it.h) { it.aspect = it.w / it.h; return it; }
      if (it.aspect) return it;
      return new Promise(res => {
        const im = new Image();
        im.onload = () => { it.aspect = im.naturalWidth / im.naturalHeight || 1; res(it); };
        im.onerror = () => { console.warn('Image not found:', it.src); res(null); };
        im.src = it.thumb || it.src;
      });
    })).then(r => r.filter(Boolean));
  }

  /* ---------------- state ---------------- */
  let items = [], N = 0, perm = [], K = 1;
  let vw = innerWidth, vh = innerHeight;
  const cam = { x: 0, y: 0 };
  const vel = { x: 0, y: 0 };
  let zoom = 1, targetZoom = 1;
  let anchor = { x: vw / 2, y: vh / 2 };
  const live = new Map();
  let introUntil = 0;
  let lbOpen = false;

  /* ---------------- layout ---------------- */
  function cellInfo(i, j) {
    if (N > 3 && hash(i, j, 1) < C.empty) return null;
    const n = perm[mod(i + j * K, N)];
    const it = items[n];
    const s = C.minS + hash(i, j, 2) * (C.maxS - C.minS);
    const maxW = C.cellW * 0.82 * s;
    const maxH = C.cellH * 0.82 * s - C.label;
    let w = maxW, h = w / it.aspect;
    if (h > maxH) { h = maxH; w = h * it.aspect; }
    const colShift = mod(i, 2) * C.cellH * 0.45;            // staggered columns
    const x = i * C.cellW + (C.cellW - w) * hash(i, j, 3);
    let y = j * C.cellH + colShift + (C.cellH - h - C.label) * hash(i, j, 4);
    let xx = x, z = 1;
    if (hash(i, j, 6) < C.overlap) {                       // this card slides onto a neighbour
      const a = hash(i, j, 7) * Math.PI * 2;
      const r = 0.34 + hash(i, j, 8) * 0.2;
      xx += Math.cos(a) * C.cellW * r;
      y  += Math.sin(a) * C.cellH * r * 0.8;
      z = 2 + Math.floor(hash(i, j, 9) * 3);
    }
    return { x: xx, y, w, h, n, it, z, cx: xx + w / 2, cy: y + (h + C.label) / 2, lag: 0.3 + hash(i, j, 5) * 1.7 };
  }

  function makeCard(info, intro) {
    const el = document.createElement('div');
    el.className = 'card' + (intro ? ' intro' : '');
    el.dataset.n = info.n;
    el.style.zIndex = info.z;
    el.innerHTML =
      `<div class="inner" style="width:${info.w}px">` +
        `<div class="ph" style="height:${info.h}px"><img alt="" decoding="async" draggable="false"></div>` +
        `<div class="label"><span></span><span></span></div>` +
      `</div>`;
    const inner = el.firstChild;
    const img = $('img', el);
    const spans = el.querySelectorAll('.label span');
    spans[0].textContent = info.it.title || '';
    spans[1].textContent = pad(info.n + 1, 3);
    img.alt = info.it.title || '';
    img.onload = () => img.classList.add('ok');
    img.onerror = () => {                       // thumbnail missing -> use the original
      if (info.it.thumb && !img.dataset.fb) { img.dataset.fb = 1; img.src = info.it.src; }
    };
    img.src = info.it.thumb || info.it.src;
    if (intro) {
      const sx = (info.x + info.w / 2 - cam.x) * zoom, sy = (info.y + info.h / 2 - cam.y) * zoom;
      inner.style.setProperty('--d', (Math.hypot(sx, sy) / 1600).toFixed(3) + 's');
    }
    world.appendChild(el);
    return { el, info, ox: 0, oy: 0 };
  }

  function render() {
    const hw = vw / 2 / zoom, hh = vh / 2 / zoom;
    const i0 = Math.floor((cam.x - hw) / C.cellW) - 1, i1 = Math.floor((cam.x + hw) / C.cellW) + 1;
    const j0 = Math.floor((cam.y - hh) / C.cellH) - 2, j1 = Math.floor((cam.y + hh) / C.cellH) + 1;
    const intro = performance.now() < introUntil;
    // cursor position in world space (for the push-away effect)
    const rep = mouse.on && !lbOpen && !dragging && C.repelR > 0;
    const mwx = cam.x + (mouse.x - vw / 2) / zoom, mwy = cam.y + (mouse.y - vh / 2) / zoom;
    const R = C.repelR / zoom;
    const seen = new Set();

    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const key = i + ',' + j;
        let c = live.get(key);
        if (!c) {
          const info = cellInfo(i, j);
          if (!info) continue;
          // skip cells fully outside the view (with margin)
          if (info.x > cam.x + hw + 200 || info.x + info.w < cam.x - hw - 200 ||
              info.y > cam.y + hh + 200 || info.y + info.h < cam.y - hh - 200) continue;
          c = makeCard(info, intro);
          live.set(key, c);
        }
        seen.add(key);
        let tx = 0, ty = 0;
        if (C.drift) {
          tx = clamp(-vel.x * c.info.lag * 1.4, -45, 45);
          ty = clamp(-vel.y * c.info.lag * 1.4, -45, 45);
        }
        if (rep) {
          const dx = c.info.cx - mwx, dy = c.info.cy - mwy;
          const d = Math.hypot(dx, dy);
          if (d < R && d > 0.001) {
            let f = 1 - d / R; f = f * f * (3 - 2 * f);          // smoothstep falloff
            const push = f * C.repelF / zoom;
            tx += dx / d * push; ty += dy / d * push;
          }
        }
        c.ox += (tx - c.ox) * 0.06;               // lower = softer, calmer motion
        c.oy += (ty - c.oy) * 0.06;
        c.el.style.transform = `translate3d(${(c.info.x + c.ox).toFixed(2)}px,${(c.info.y + c.oy).toFixed(2)}px,0)`;
      }
    }
    for (const [key, c] of live) {
      if (!seen.has(key)) { c.el.remove(); live.delete(key); }
    }
    world.style.transform =
      `translate3d(${vw / 2}px,${vh / 2}px,0) scale(${zoom}) translate3d(${-cam.x}px,${-cam.y}px,0)`;
  }

  /* ---------------- zoom ---------------- */
  const zVal = $('#zVal');
  function applyZoom(nz, ax, ay) {
    const wx = cam.x + (ax - vw / 2) / zoom;
    const wy = cam.y + (ay - vh / 2) / zoom;
    zoom = nz;
    cam.x = wx - (ax - vw / 2) / zoom;
    cam.y = wy - (ay - vh / 2) / zoom;
    zVal.textContent = Math.round(zoom * 100) + '%';
  }
  function zoomTo(z, ax = vw / 2, ay = vh / 2) {
    targetZoom = clamp(z, C.zoomMin, C.zoomMax);
    anchor = { x: ax, y: ay };
  }
  $('#zIn').onclick = () => zoomTo(targetZoom * 1.3);
  $('#zOut').onclick = () => zoomTo(targetZoom / 1.3);
  zVal.onclick = () => zoomTo(1);

  /* ---------------- main loop ---------------- */
  let dragging = false;
  const mouse = { x: 0, y: 0, on: false };
  addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') { mouse.on = false; return; }
    mouse.x = e.clientX; mouse.y = e.clientY; mouse.on = true;
  });
  document.documentElement.addEventListener('mouseleave', () => { mouse.on = false; });
  function loop() {
    if (!dragging && !lbOpen) {
      cam.x += vel.x; cam.y += vel.y;
      vel.x *= C.friction; vel.y *= C.friction;
      if (Math.abs(vel.x) < 0.01) vel.x = 0;
      if (Math.abs(vel.y) < 0.01) vel.y = 0;
    }
    if (Math.abs(targetZoom - zoom) > 0.0005) applyZoom(zoom + (targetZoom - zoom) * 0.18, anchor.x, anchor.y);
    render();
    requestAnimationFrame(loop);
  }

  /* ---------------- pointer: drag / pinch / click ---------------- */
  const pointers = new Map();
  let moved = 0, last = null, downCard = null, pinch = null;

  const pdist = () => { const [a, b] = [...pointers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  const pmid = () => { const [a, b] = [...pointers.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };

  stage.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    stage.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      dragging = true; moved = 0;
      vel.x = vel.y = 0;
      last = { x: e.clientX, y: e.clientY, t: performance.now() };
      downCard = e.target.closest('.card');
      stage.classList.add('dragging');
    } else if (pointers.size === 2) {
      pinch = { d: pdist(), z: zoom };
      moved = 99;
    }
  });

  stage.addEventListener('pointermove', e => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size === 2) {
      const m = pmid();
      const nz = clamp(pinch.z * pdist() / pinch.d, C.zoomMin, C.zoomMax);
      applyZoom(nz, m.x, m.y); targetZoom = nz;
      return;
    }
    if (!dragging) return;
    const dx = e.clientX - last.x, dy = e.clientY - last.y;
    moved += Math.abs(dx) + Math.abs(dy);
    cam.x -= dx / zoom; cam.y -= dy / zoom;
    vel.x = vel.x * 0.4 + (-dx / zoom) * 0.6;
    vel.y = vel.y * 0.4 + (-dy / zoom) * 0.6;
    last = { x: e.clientX, y: e.clientY, t: performance.now() };
  });

  function endPointer(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 1) {                       // pinch -> continue as drag
      const p = [...pointers.values()][0];
      last = { x: p.x, y: p.y, t: performance.now() };
      return;
    }
    if (pointers.size === 0) {
      dragging = false;
      stage.classList.remove('dragging');
      if (performance.now() - last.t > 90) vel.x = vel.y = 0;   // held still before release
      if (e.type === 'pointerup' && moved < 6 && downCard) openLightbox(downCard);
      downCard = null;
    }
  }
  stage.addEventListener('pointerup', endPointer);
  stage.addEventListener('pointercancel', endPointer);

  /* ---------------- wheel / trackpad ---------------- */
  stage.addEventListener('wheel', e => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      zoomTo(targetZoom * Math.exp(-e.deltaY * 0.008), e.clientX, e.clientY);
      return;
    }
    let dx = e.deltaX, dy = e.deltaY;
    if (e.deltaMode === 1) { dx *= 32; dy *= 32; }
    if (e.shiftKey && !dx) { dx = dy; dy = 0; }
    cam.x += dx / zoom * 0.6; cam.y += dy / zoom * 0.6;
    vel.x += dx / zoom * 0.05; vel.y += dy / zoom * 0.05;
  }, { passive: false });

  /* ---------------- lightbox ---------------- */
  const lb = $('#lb');
  const lbImg = $('img', lb);
  const lbT = $('.meta .t', lb), lbI = $('.meta .i', lb);
  let lbN = -1, hiddenImg = null, lbTimer = 0;

  function fitRect(aspect) {
    const padX = vw < 700 ? 14 : 90, padY = vw < 700 ? 90 : 70;
    const mw = vw - padX * 2, mh = vh - padY * 2;
    let w = mw, h = w / aspect;
    if (h > mh) { h = mh; w = h * aspect; }
    return { left: (vw - w) / 2, top: (vh - h) / 2, width: w, height: h };
  }
  function setRect(r) {
    lbImg.style.left = r.left + 'px'; lbImg.style.top = r.top + 'px';
    lbImg.style.width = r.width + 'px'; lbImg.style.height = r.height + 'px';
  }
  function meta() {
    lbT.textContent = items[lbN].title || '';
    lbI.textContent = pad(lbN + 1, 3) + ' / ' + pad(N, 3);
  }
  function restoreHidden() {
    if (hiddenImg) { hiddenImg.style.visibility = ''; hiddenImg = null; }
  }

  function openLightbox(card) {
    clearTimeout(lbTimer);
    restoreHidden();
    lbN = +card.dataset.n;
    const im = $('img', card);
    const r = im.getBoundingClientRect();
    vel.x = vel.y = 0;
    lbImg.style.transition = 'none';
    lbImg.style.opacity = '1';
    lbImg.src = im.src;                                   // instant: thumbnail already loaded
    if (items[lbN].thumb) {                               // then swap in full resolution
      const full = new Image();
      const n = lbN;
      full.onload = () => { if (lbOpen && lbN === n) lbImg.src = full.src; };
      full.src = items[lbN].src;
    }
    setRect(r);
    lbImg.style.borderRadius = (10 * zoom) + 'px';
    lbImg.classList.add('show');
    hiddenImg = im; im.style.visibility = 'hidden';
    void lbImg.offsetWidth;
    lbImg.style.transition = '';
    setRect(fitRect(items[lbN].aspect));
    lbImg.style.borderRadius = '4px';
    lb.classList.add('open');
    lb.setAttribute('aria-hidden', 'false');
    lbOpen = true;
    meta();
  }

  function findCardFor(n) {
    let best = null, bd = Infinity;
    for (const c of live.values()) {
      if (c.info.n !== n) continue;
      const r = c.el.getBoundingClientRect();
      if (r.right < 0 || r.left > vw || r.bottom < 0 || r.top > vh) continue;
      const d = Math.hypot(r.left + r.width / 2 - vw / 2, r.top + r.height / 2 - vh / 2);
      if (d < bd) { bd = d; best = c.el; }
    }
    return best;
  }

  function closeLightbox() {
    if (!lbOpen) return;
    lbOpen = false;
    lb.classList.remove('open');
    lb.setAttribute('aria-hidden', 'true');
    const card = findCardFor(lbN);
    if (card) {
      const im = $('img', card);
      if (hiddenImg !== im) { restoreHidden(); hiddenImg = im; im.style.visibility = 'hidden'; }
      setRect(im.getBoundingClientRect());
      lbImg.style.borderRadius = (10 * zoom) + 'px';
    } else {
      restoreHidden();
      lbImg.style.opacity = '0';
    }
    lbTimer = setTimeout(() => { lbImg.classList.remove('show'); restoreHidden(); }, 650);
  }

  function step(d) {
    if (!lbOpen) return;
    restoreHidden();
    lbN = mod(lbN + d, N);
    meta();
    const n = lbN;
    lbImg.style.opacity = '0';
    const im = new Image();
    im.onload = () => {
      if (n !== lbN) return;
      setTimeout(() => {
        lbImg.style.transition = 'opacity .3s ease';
        lbImg.src = im.src;
        setRect(fitRect(items[n].aspect));
        void lbImg.offsetWidth;
        lbImg.style.transition = '';
        lbImg.style.opacity = '1';
      }, 160);
    };
    im.src = items[n].src;
  }

  $('.bg', lb).onclick = closeLightbox;
  $('.close', lb).onclick = closeLightbox;
  lbImg.onclick = closeLightbox;
  $('.prev', lb).onclick = () => step(-1);
  $('.next', lb).onclick = () => step(1);

  // swipe in lightbox (touch)
  let sw = null;
  lb.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse') sw = { x: e.clientX, y: e.clientY }; });
  lb.addEventListener('pointerup', e => {
    if (!sw) return;
    const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
    else if (dy > 80) closeLightbox();
    sw = null;
  });

  /* ---------------- header pop-ups ---------------- */
  const pops = [...document.querySelectorAll('.pop')];
  function closePops(except) {
    let any = false;
    for (const p of pops) {
      if (p === except || !p.classList.contains('open')) continue;
      p.classList.remove('open');
      $('.pop-btn', p).setAttribute('aria-expanded', 'false');
      any = true;
    }
    return any;
  }
  for (const p of pops) {
    $('.pop-btn', p).addEventListener('click', () => {
      const open = !p.classList.contains('open');
      closePops(p);
      p.classList.toggle('open', open);
      $('.pop-btn', p).setAttribute('aria-expanded', String(open));
    });
  }
  document.addEventListener('pointerdown', e => { if (!e.target.closest('.pop')) closePops(); });

  /* ---------------- keyboard ---------------- */
  addEventListener('keydown', e => {
    if (e.key === 'Escape' && closePops()) return;
    if (lbOpen) {
      if (e.key === 'Escape') closeLightbox();
      else if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'ArrowLeft') step(-1);
      return;
    }
    const k = 9 / zoom;
    if (e.key === 'ArrowRight') vel.x += k;
    else if (e.key === 'ArrowLeft') vel.x -= k;
    else if (e.key === 'ArrowDown') vel.y += k;
    else if (e.key === 'ArrowUp') vel.y -= k;
    else if (e.key === '+' || e.key === '=') zoomTo(targetZoom * 1.3);
    else if (e.key === '-' || e.key === '_') zoomTo(targetZoom / 1.3);
    else if (e.key === '0') zoomTo(1);
    else return;
    e.preventDefault();
  });

  addEventListener('resize', () => {
    vw = innerWidth; vh = innerHeight;
    if (lbOpen) setRect(fitRect(items[lbN].aspect));
  });

  /* ---------------- intro ---------------- */
  const intro = $('#intro');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const INTRO_MIN = reduced ? 300 : 2700;     // ms the intro animation needs
  const INTRO_MAX = 6000;                     // never wait longer than this
  const t0 = performance.now();
  let progress = 0, ready = false, skip = false, finished = false;

  { // split the name into letters for the rise animation
    const el = $('.i-name', intro);
    const txt = el.textContent;
    el.textContent = '';
    [...txt].forEach((ch, k) => {
      const sp = document.createElement('span');
      sp.textContent = ch;
      sp.style.setProperty('--k', k);
      el.appendChild(sp);
    });
  }
  const setBar = p => $('.i-bar i', intro).style.setProperty('--p', p.toFixed(3));
  intro.addEventListener('click', () => { skip = true; tryFinish(); });

  function preload(list) {                    // warm up the first thumbnails
    const take = list.slice(0, 30);
    if (!take.length) { progress = 1; setBar(1); return Promise.resolve(); }
    let done = 0;
    return Promise.all(take.map(it => new Promise(res => {
      const im = new Image();
      im.onload = im.onerror = () => { done++; progress = done / take.length; setBar(progress); res(); };
      im.src = it.thumb || it.src;
    })));
  }

  function tryFinish() {
    if (finished || !ready) return;
    const t = performance.now() - t0;
    if (!skip && t < INTRO_MIN) { setTimeout(tryFinish, INTRO_MIN - t); return; }
    finished = true;

    // gallery starts behind the intro
    introUntil = performance.now() + 400;
    requestAnimationFrame(loop);

    // fly the intro logo into the header logo
    const logo = $('.i-logo', intro);
    const target = $('.top .brand img');
    const a = logo.getBoundingClientRect(), b = target.getBoundingClientRect();
    const dx = (b.left + b.width / 2) - (a.left + a.width / 2);
    const dy = (b.top + b.height / 2) - (a.top + a.height / 2);
    const sc = b.width / a.width;
    intro.classList.add('leave');
    requestAnimationFrame(() => {
      logo.style.transform = `translate(${dx}px, ${dy}px) scale(${sc})`;
    });
    setTimeout(() => document.body.classList.remove('is-intro'), 650);
    setTimeout(() => intro.remove(), 1150);
  }
  setTimeout(() => { skip = true; tryFinish(); }, INTRO_MAX);

  /* ---------------- start ---------------- */
  const raw = (window.IMAGES || []).filter(x => x && x.src);
  const TITLES = window.TITLES || {};
  const named = raw.map(x => {
    const file = x.src.split('/').pop();
    if (Object.prototype.hasOwnProperty.call(TITLES, file)) {
      if (TITLES[file] === null) return null;               // hidden (e.g. duplicate)
      return { ...x, title: TITLES[file] };
    }
    return { ...x };
  }).filter(Boolean);
  const source = named.length ? named : placeholders();

  measure(source).then(list => {
    items = list.length ? list : placeholders();
    N = items.length;
    perm = items.map((_, i) => i);
    for (let i = N - 1; i > 0; i--) {                 // stable shuffle
      const j = Math.floor(hash(i, 3, 11) * (i + 1));
      [perm[i], perm[j]] = [perm[j], perm[i]];
    }
    K = N > 4 ? Math.max(2, Math.round(N * 0.38)) : 1;

    if (SITE.title) document.title = SITE.title;
    $('#hudHint').textContent = SITE.hint || '';
    cam.x = C.cellW / 2; cam.y = C.cellH / 2;
    if (vw < 700) {                                   // phones: start zoomed out
      zoom = targetZoom = clamp(SITE.mobileZoom ?? 0.5, C.zoomMin, C.zoomMax);
      zVal.textContent = Math.round(zoom * 100) + '%';
    }

    return preload(items);
  }).then(() => { ready = true; tryFinish(); });
})();
