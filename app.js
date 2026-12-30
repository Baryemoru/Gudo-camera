(function () {
  const $ = id => document.getElementById(id);
  const video = $('video'), still = $('still'), overlay = $('overlay'), frame = $('frame');
  const octx = overlay.getContext('2d');
  const work = document.createElement('canvas'); const wctx = work.getContext('2d', { willReadFrequently: true });

  const S = {
    stream: null, track: null, facing: 'environment', hwZoom: null,
    zoom: 1, ratio: '4:3', guide: true, grid: false, filter: 'Original', timer: 0, level: false, tilt: 0,
    pitch: null, hasOrient: false, useSensor: true, sensorState: 'unknown', wasAligned: false,
    mode: 'camera', model: null, busy: false, last: null, lock: null, chipDismissed: null,
    opt: { boxes: true, lines: true, advice: true, auto: true, guideVec: true },
  };
  const RATIOS = { '4:3': [3, 4, ''], '1:1': [1, 1, 'r11'], '16:9': [9, 16, 'r169'] };
  const FILTERS = {
    Original: 'none', Warm: 'sepia(.25) saturate(1.2) brightness(1.03)', Cool: 'hue-rotate(-12deg) saturate(1.05) brightness(1.02)',
    Mono: 'grayscale(1) contrast(1.1)', Film: 'contrast(.92) saturate(.85) sepia(.15) brightness(1.05)', Vivid: 'saturate(1.45) contrast(1.08)',
  };
  const ZOOMS = [0.5, 1, 2, 5];
  const ZOOM_MIN = 0.5, ZOOM_MAX = 5; // digital bounds; a camera's hardware zoom range may extend them

  // ---------- camera ----------
  async function startCamera() {
    stopCamera();
    try {
      if (S.mode === 'photo') return;
      S.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: S.facing, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
      video.onloadedmetadata = () => { if (S.mode === 'camera' && S.stream) { renderZooms(); applyZoom(S.zoom); } };
      video.srcObject = S.stream; await video.play().catch(() => {});
      S.track = S.stream.getVideoTracks()[0];
      const cap = S.track.getCapabilities ? S.track.getCapabilities() : {};
      S.hwZoom = cap.zoom ? { min: cap.zoom.min, max: cap.zoom.max } : null;
      S.torch = !!cap.torch;
      $('empty').hidden = true; S.mode = 'camera'; still.hidden = true; video.hidden = false;
    } catch (e) {
      if (S.mode === 'camera') $('empty').hidden = false;
    }
    renderZooms(); applyZoom(S.zoom);
  }
  function stopCamera() { if (S.stream) S.stream.getTracks().forEach(t => t.stop()); S.stream = null; S.track = null; }

  // ---------- zoom (free 0.1x steps) ----------
  const r1 = z => Math.round(z * 10) / 10;
  const fmtZ = z => { const v = r1(z); return (Number.isInteger(v) ? String(v) : v.toFixed(1)) + 'x'; };
  // the source area shown by object-fit: cover with no zoom, for the current ratio
  function coverSize(sw, sh) { const [rw, rh] = RATIOS[S.ratio]; const fa = rw / rh; return sw / sh > fa ? { w: sh * fa, h: sh } : { w: sw, h: sw / fa }; }
  // hardware zoom range when the camera has one, otherwise the digital range.
  // digital zoom-out can reveal at most the whole source frame, and never goes below 0.5x
  function zoomBounds() {
    if (S.hwZoom && S.mode === 'camera') return { min: r1(S.hwZoom.min), max: r1(S.hwZoom.max) };
    const [, sw, sh] = source();
    let min = ZOOM_MIN;
    if (sw && sh) {
      const c = coverSize(sw, sh);
      const room = Math.max(sw / c.w, sh / c.h); // >= 1
      min = Math.max(ZOOM_MIN, Math.ceil((1 / room) * 10 - 1e-6) / 10);
    }
    return { min, max: ZOOM_MAX };
  }
  function clampZoom(z) { const b = zoomBounds(); return r1(Math.max(b.min, Math.min(b.max, z))); }
  // zoom: hardware when the camera supports it, otherwise a centre crop
  function digitalZoom() { return S.hwZoom && S.mode === 'camera' ? 1 : S.zoom; }
  function applyVisualZoom() {
    const dz = digitalZoom();
    const wide = dz < 1 ? (100 / dz) : 100; // zooming out widens the video box; cover crops it back to the frame
    const sc = dz > 1 ? dz : 1;
    [video, still].forEach(el => {
      const mirror = S.facing === 'user' && el === video ? ' scaleX(-1)' : '';
      el.style.width = wide + '%';
      el.style.transform = `translateX(-50%) scale(${sc})${mirror}`;
    });
  }
  function applyZoom(z) {
    S.zoom = clampZoom(z);
    if (S.hwZoom && S.mode === 'camera' && S.track) {
      try {
        const p = S.track.applyConstraints({ advanced: [{ zoom: S.zoom }] });
        if (p && p.catch) p.catch(() => { if (S.hwZoom) { S.hwZoom = null; renderZooms(); applyZoom(S.zoom); } });
      } catch (e) { S.hwZoom = null; renderZooms(); }
    }
    applyVisualZoom();
    syncZoomUi();
  }
  function syncZoomUi() {
    const z = S.zoom, b = zoomBounds();
    const ro = $('zoomReadout'); ro.textContent = fmtZ(z);
    ro.classList.toggle('live', !ZOOMS.some(v => Math.abs(v - z) < 0.05));
    const range = $('zoomRange');
    const t = b.max > b.min ? (z - b.min) / (b.max - b.min) : 0;
    range.querySelector('.zfill').style.width = (t * 100) + '%';
    range.querySelector('.zthumb').style.left = (t * 100) + '%';
    range.setAttribute('aria-valuemin', b.min); range.setAttribute('aria-valuemax', b.max);
    range.setAttribute('aria-valuenow', z); range.setAttribute('aria-valuetext', fmtZ(z));
    [...$('zooms').children].forEach(btn => btn.classList.toggle('on', Math.abs(Number(btn.dataset.z) - z) < 0.05));
  }
  function renderZooms() {
    const box = $('zooms'); box.innerHTML = '';
    const b = zoomBounds();
    ZOOMS.filter(z => z >= b.min - 0.01 && z <= b.max + 0.01).forEach(z => {
      const btn = document.createElement('button');
      btn.dataset.z = z; btn.textContent = fmtZ(z);
      btn.onclick = () => { applyZoom(z); kick(); };
      box.appendChild(btn);
    });
    syncZoomUi();
  }

  // the part of the source that is visible in the frame (object-fit: cover + digital zoom)
  function source() { return S.mode === 'camera' ? [video, video.videoWidth, video.videoHeight] : [still, still.naturalWidth, still.naturalHeight]; }
  function visibleRect() {
    const [, sw, sh] = source(); const [rw, rh] = RATIOS[S.ratio]; const fa = rw / rh;
    let cw, ch; if (sw / sh > fa) { ch = sh; cw = sh * fa; } else { cw = sw; ch = sw / fa; }
    const dz = digitalZoom(); cw /= dz; ch /= dz;
    return { x: (sw - cw) / 2, y: (sh - ch) / 2, w: cw, h: ch };
  }

  // ---------- analysis ----------
  async function loadModel() {
    try { S.model = await cocoSsd.load({ base: 'lite_mobilenet_v2', modelUrl: 'vendor/model/model.json' }); }
    catch (e) { toast('AI 모델을 불러오지 못했어요 (인터넷 연결 확인)', 4000); }
  }
  async function analyzeNow() {
    if (S.busy || !S.guide) return;
    const [src, sw] = source(); if (!sw) return;
    S.busy = true; $('status').hidden = !!S.last;
    try {
      const r = visibleRect(); const W = 480, H = Math.round(W * r.h / r.w);
      work.width = W; work.height = H;
      wctx.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, W, H);
      let dets = [];
      if (S.model) dets = (await S.model.detect(work, 10, 0.35)).map(d => ({ cls: d.class, score: d.score, x: d.bbox[0] / W, y: d.bbox[1] / H, w: d.bbox[2] / W, h: d.bbox[3] / H }));
      const small = document.createElement('canvas'); small.width = 64; small.height = 64;
      small.getContext('2d').drawImage(work, 0, 0, 64, 64);
      const px = small.getContext('2d').getImageData(0, 0, 64, 64).data;
      const scene = { horizon: Compose.horizonFromPixels(px, 64, 64) };
      S.last = Compose.analyze(dets, { zoom: S.zoom, lock: S.lock, scene });
      S.lastAt = Date.now();
      updateUi();
    } finally { S.busy = false; $('status').hidden = true; }
  }
  let kickT = null;
  function kick() { S.last = S.last && { ...S.last, stale: true }; clearTimeout(kickT); kickT = setTimeout(analyzeNow, 250); }
  setInterval(() => { if (S.opt.auto && S.mode === 'camera' && !document.hidden) analyzeNow(); }, 900);

  function updateUi() {
    const a = S.last; const g = S.guide && a;
    $('advice').hidden = !(g && S.opt.advice);
    if (g) $('advice').querySelector('p').textContent = a.tip;
    const chip = $('zoomChip');
    const showChip = g && a.zoom && S.chipDismissed !== a.zoom.zoom;
    chip.hidden = !showChip; $('zooms').hidden = !!showChip;
    if (showChip) chip.querySelector('b').textContent = a.zoom.zoom + 'x';
    $('toolBadge').hidden = !(g && a.zoom);
    // celebrate the moment the shot locks in (false -> true only), not on every analysis tick
    const aligned = !!(g && a.aligned && ((a.sub && a.sub.length) || a.comp === 'horizon'));
    if (aligned && !S.wasAligned) {
      toast('좋아요! 지금 찍어 보세요', 1800);
      if (typeof navigator.vibrate === 'function') { try { navigator.vibrate(25); } catch (e) {} }
    }
    S.wasAligned = aligned;
    $('btnGuide').classList.toggle('on', S.guide); $('btnGuide').classList.toggle('off', !S.guide);
    $('legend').style.visibility = g ? 'visible' : 'hidden';
    updateSensorUi();
  }

  // ---------- drawing ----------
  let drawnDz = null;
  function draw(tms) {
    const t = typeof tms === 'number' ? tms : performance.now();
    const dzNow = digitalZoom();
    if (dzNow !== drawnDz) { drawnDz = dzNow; applyVisualZoom(); } // keep the zoomed picture in step with S.zoom
    const dpr = window.devicePixelRatio || 1; const W = frame.clientWidth, H = frame.clientHeight;
    if (overlay.width !== W * dpr || overlay.height !== H * dpr) { overlay.width = W * dpr; overlay.height = H * dpr; }
    octx.setTransform(dpr, 0, 0, dpr, 0, 0); octx.clearRect(0, 0, W, H);
    if (S.grid) drawLines(octx, W, H, [[1 / 3, 0, 1 / 3, 1], [2 / 3, 0, 2 / 3, 1], [0, 1 / 3, 1, 1 / 3], [0, 2 / 3, 1, 2 / 3]], 'rgba(255,255,255,.45)', 1);
    if (S.level) drawLevel(W, H);
    const a = S.last;
    if (S.guide) {
      if (a) {
        if (S.opt.lines) drawLines(octx, W, H, a.lines, '#ff8a2a', 2);
        if (S.opt.boxes) drawBoxes(octx, W, H, a.sub, a.aligned);
        if (S.opt.guideVec) drawAngleGuide(W, H, a, t);
        else a.targets.forEach(tg => { octx.strokeStyle = GOLD; octx.lineWidth = 1.5; cross(octx, tg[0] * W, tg[1] * H, 7); });
        if (a.aligned) brackets(W, H, GREEN);
      }
      if (S.opt.guideVec && S.useSensor && S.hasOrient) {
        if (!S.level) drawRollGuide(W, H, t);
        drawPitchGauge(W, H, a, t);
      }
    }
    requestAnimationFrame(draw);
  }
  function drawLines(c, W, H, lines, color, w) {
    c.strokeStyle = color; c.lineWidth = w; c.beginPath();
    lines.forEach(([x1, y1, x2, y2]) => { c.moveTo(x1 * W, y1 * H); c.lineTo(x2 * W, y2 * H); }); c.stroke();
  }
  function drawBoxes(c, W, H, sub, ok) {
    c.font = '600 12px -apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif';
    sub.forEach(s => {
      const x = s.x * W, y = s.y * H, w = s.w * W, h = s.h * H;
      c.strokeStyle = ok ? '#2fd36b' : '#ffc83a'; c.lineWidth = 2; c.setLineDash([]); round(c, x, y, w, h, 6); c.stroke();
      const tw = c.measureText(s.label).width + 10;
      c.fillStyle = ok ? '#2fd36b' : '#ffc83a'; round(c, x + 4, y + 4, tw, 18, 4); c.fill();
      c.fillStyle = '#111'; c.fillText(s.label, x + 9, y + 17);
    });
  }
  function round(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
  function cross(c, x, y, r) { c.beginPath(); c.moveTo(x - r, y); c.lineTo(x + r, y); c.moveTo(x, y - r); c.lineTo(x, y + r); c.stroke(); }
  function brackets(W, H, color) {
    const m = 0.12, L = 26; octx.strokeStyle = color; octx.lineWidth = 3; octx.beginPath();
    [[m, m, 1, 1], [1 - m, m, -1, 1], [m, 1 - m, 1, -1], [1 - m, 1 - m, -1, -1]].forEach(([x, y, sx, sy]) => {
      const px = x * W, py = y * H; octx.moveTo(px, py + sy * L); octx.lineTo(px, py); octx.lineTo(px + sx * L, py);
    }); octx.stroke();
  }
  function drawLevel(W, H) {
    const ang = S.tilt * Math.PI / 180, ok = Math.abs(S.tilt) < 1.5;
    octx.save(); octx.translate(W / 2, H / 2); octx.rotate(ang);
    octx.strokeStyle = ok ? '#2fd36b' : '#fff'; octx.lineWidth = 2;
    octx.beginPath(); octx.moveTo(-W * 0.2, 0); octx.lineTo(-20, 0); octx.moveTo(20, 0); octx.lineTo(W * 0.2, 0); octx.stroke();
    octx.restore();
  }

  // ---------- angle guide (추천 각도 유인) ----------
  const FOOD = new Set(['cup', 'bowl', 'wine glass', 'bottle', 'cake', 'donut', 'sandwich', 'pizza', 'hot dog', 'fork', 'knife', 'spoon']);
  const GFONT = '-apple-system,"Apple SD Gothic Neo","Noto Sans CJK KR","Malgun Gothic",sans-serif';
  const GOLD = '#ffc83a', GREEN = '#2fd36b';

  // Camera pitch (elevation of the phone, beta): 0 = flat facing up (camera straight down), 90 = upright (camera level).
  function pitchTarget(a) {
    if (!a || !a.sub || !a.sub.length) return { lo: 85, hi: 95, label: '수평' };
    const c = a.sub[0].cls;
    if (c === 'person') return { lo: 80, hi: 100, label: '인물' };
    if (FOOD.has(c)) return { lo: 45, hi: 65, label: '음식' };
    return { lo: 60, hi: 100, label: '일반' };
  }
  function mainTarget(a) {
    if (!a || !a.sub || !a.sub.length || !a.targets || !a.targets.length) return null;
    const s = a.sub[0], cx = s.x + s.w / 2, cy = s.y + s.h / 2;
    let best = a.targets[0], bd = Infinity;
    a.targets.forEach(t => { const d = Math.hypot(t[0] - cx, t[1] - cy); if (d < bd) { bd = d; best = t; } });
    return { t: best, cx, cy };
  }
  // direction the CAMERA has to move: (cx - tx, cy - ty) in frame fractions, same sign convention as tipFor
  function dirWord(dx, dy, mag) {
    let h = '', v = '';
    for (const th of [0.05, 0.02]) {
      h = Math.abs(dx) >= th ? (dx > 0 ? '오른쪽' : '왼쪽') : '';
      v = Math.abs(dy) >= th ? (dy > 0 ? '아래' : '위') : '';
      if (h || v) break;
    }
    if (h && v) return `${h} ${v}로` + (mag > 0.2 ? '' : ' 살짝');
    if (h) return `${h}으로` + (Math.abs(dx) > 0.16 ? '' : ' 살짝');
    if (v) return `${v}로` + (Math.abs(dy) > 0.16 ? '' : ' 살짝');
    return '';
  }
  function pill(c, cx, cy, text, color, o) {
    o = o || {};
    const size = o.size || 12.5, padX = o.padX || 11, ph = o.h || 25, W = o.W || 9999;
    c.save();
    c.font = '700 ' + size + 'px ' + GFONT;
    const tw = c.measureText(text).width, pw = tw + padX * 2;
    const x = Math.max(6, Math.min(W - pw - 6, cx - pw / 2));
    const y = cy - ph / 2;
    c.fillStyle = 'rgba(10,10,12,.74)';
    round(c, x, y, pw, ph, ph / 2); c.fill();
    if (o.stroke) { c.strokeStyle = o.stroke; c.lineWidth = 1.4; round(c, x, y, pw, ph, ph / 2); c.stroke(); }
    c.fillStyle = color || '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(text, x + pw / 2, y + ph / 2 + 0.5);
    c.restore();
    return { x, y, w: pw, h: ph };
  }
  function chevron(c, x, y, ang, size, color) {
    c.save(); c.translate(x, y); c.rotate(ang);
    c.lineCap = 'round'; c.lineJoin = 'round';
    c.strokeStyle = 'rgba(0,0,0,.55)'; c.lineWidth = size * 0.32 + 3.5;
    c.beginPath(); c.moveTo(-size * 0.36, -size * 0.62); c.lineTo(size * 0.45, 0); c.lineTo(-size * 0.36, size * 0.62); c.stroke();
    c.strokeStyle = color; c.lineWidth = size * 0.32;
    c.beginPath(); c.moveTo(-size * 0.36, -size * 0.62); c.lineTo(size * 0.45, 0); c.lineTo(-size * 0.36, size * 0.62); c.stroke();
    c.restore();
  }
  function edgeHit(W, H, ux, uy, ins) {
    const cx = W / 2, cy = H / 2;
    const tx = ux > 1e-6 ? (W - ins.r - cx) / ux : ux < -1e-6 ? (ins.l - cx) / ux : Infinity;
    const ty = uy > 1e-6 ? (H - ins.b - cy) / uy : uy < -1e-6 ? (ins.t - cy) / uy : Infinity;
    const k = Math.min(tx, ty);
    return [cx + ux * k, cy + uy * k];
  }
  function lockBadge(x, y) {
    octx.save(); octx.fillStyle = GREEN;
    octx.beginPath(); octx.arc(x, y, 10, 0, Math.PI * 2); octx.fill();
    octx.strokeStyle = '#06210f'; octx.lineWidth = 2.4; octx.lineCap = 'round'; octx.lineJoin = 'round';
    octx.beginPath(); octx.moveTo(x - 4.2, y + 0.4); octx.lineTo(x - 1.2, y + 3.4); octx.lineTo(x + 4.4, y - 3.2); octx.stroke();
    octx.restore();
  }
  // bouncing edge chevron pointing in the camera-move direction (px, py in pixels) + label pill inside the frame
  function drawDirArrow(W, H, px, py, label, col, t) {
    const m = Math.hypot(px, py); if (m < 1e-6) return;
    const ux = px / m, uy = py / m;
    const ins = { l: 30, r: 36, t: 60, b: 112 };
    const e = edgeHit(W, H, ux, uy, ins);
    const bob = (Math.sin(t / 200) + 1) / 2;
    chevron(octx, e[0] + ux * bob * 5, e[1] + uy * bob * 5, Math.atan2(uy, ux), 20, col);
    octx.save(); octx.font = '700 12.5px ' + GFONT;
    const pw = octx.measureText(label).width + 22; octx.restore();
    let pcx;
    if (Math.abs(ux) < 0.3) {
      const rgt = e[0] + 16 + pw / 2;
      pcx = rgt + pw / 2 <= W - 4 ? rgt : e[0] - 16 - pw / 2;
    } else pcx = e[0] > W / 2 ? e[0] - 16 - pw / 2 : e[0] + 16 + pw / 2;
    pill(octx, pcx, e[1], label, col, { W, stroke: col === GREEN ? 'rgba(47,211,107,.7)' : 'rgba(255,200,58,.55)' });
  }
  function drawHorizonGuide(W, H, a, posOk, t) {
    const T3 = [1 / 3, 2 / 3];
    const tt = Math.abs(a.horizon - T3[0]) <= Math.abs(a.horizon - T3[1]) ? T3[0] : T3[1];
    const hy = a.horizon * H, ty = tt * H, cx = W * 0.5;
    const col = posOk ? GREEN : GOLD;
    octx.save();
    // the horizon as the camera sees it now
    octx.strokeStyle = posOk ? GREEN : 'rgba(255,255,255,.92)';
    octx.lineWidth = 1.6; octx.setLineDash([7, 5]); octx.globalAlpha = .95;
    octx.beginPath(); octx.moveTo(10, hy); octx.lineTo(W - 26, hy); octx.stroke();
    octx.setLineDash([]);
    octx.font = '600 10.5px ' + GFONT; octx.textAlign = 'left'; octx.textBaseline = 'middle';
    const tw = octx.measureText('수평선').width + 12;
    octx.fillStyle = 'rgba(10,10,12,.66)'; round(octx, 10, hy - 23, tw, 17, 8); octx.fill();
    octx.fillStyle = posOk ? GREEN : '#fff'; octx.fillText('수평선', 16, hy - 14);
    // the third line the horizon should sit on (pulsing gold until it gets there)
    const pulse = (Math.sin(t / 220) + 1) / 2;
    octx.strokeStyle = col; octx.globalAlpha = posOk ? .95 : .55 + pulse * .45;
    octx.lineWidth = 2.4;
    octx.beginPath(); octx.moveTo(0, ty); octx.lineTo(W, ty); octx.stroke();
    octx.globalAlpha = 1;
    // pull line from the horizon up/down to the third line
    const vy = ty - hy;
    if (!posOk && Math.abs(vy) > 8) {
      octx.strokeStyle = col; octx.lineWidth = 1.8; octx.setLineDash([2, 7]); octx.lineCap = 'round';
      octx.lineDashOffset = -(t / 40) % 9;
      octx.beginPath(); octx.moveTo(cx, hy + Math.sign(vy) * 5); octx.lineTo(cx, ty - Math.sign(vy) * 5); octx.stroke();
      octx.setLineDash([]);
      [hy, ty].forEach(yy => { octx.beginPath(); octx.moveTo(cx - 8, yy); octx.lineTo(cx + 8, yy); octx.stroke(); });
      const k = (t % 1000) / 1000;
      octx.fillStyle = '#fff'; octx.beginPath(); octx.arc(cx, hy + vy * k, 3.4, 0, Math.PI * 2); octx.fill();
      octx.strokeStyle = col; octx.lineWidth = 1.5; octx.beginPath(); octx.arc(cx, hy + vy * k, 5.5, 0, Math.PI * 2); octx.stroke();
    }
    // target ring sitting on the third line
    const r = 15 + (posOk ? 0 : Math.sin(t / 190) * 2.5);
    octx.strokeStyle = col; octx.lineWidth = 2.4;
    octx.beginPath(); octx.arc(cx, ty, r, 0, Math.PI * 2); octx.stroke();
    if (!posOk) {
      const ph = (t % 1500) / 1500;
      octx.globalAlpha = (1 - ph) * .55; octx.lineWidth = 2;
      octx.beginPath(); octx.arc(cx, ty, 17 + ph * 20, 0, Math.PI * 2); octx.stroke(); octx.globalAlpha = 1;
    }
    octx.restore();
    if (posOk) lockBadge(cx + r * 0.72, ty - r * 0.72);
  }
  function drawAngleGuide(W, H, a, t) {
    const hasContent = (a.sub && a.sub.length) || (a.comp === 'horizon' && a.horizon != null);
    const posOk = a.err < 0.07 && hasContent;
    const col = posOk ? GREEN : GOLD;
    const nt = mainTarget(a);
    const prim = nt ? nt.t : null;

    if (a.comp === 'horizon' && a.horizon != null) drawHorizonGuide(W, H, a, posOk, t);

    // target rings
    const rings = a.targets.length ? a.targets : (a.comp === 'vanish' && !a.sub.length ? [[0.5, 0.5]] : []);
    rings.forEach(tg => {
      const isP = tg === prim || (a.comp === 'vanish' && !a.sub.length);
      const x = tg[0] * W, y = tg[1] * H;
      const base = isP ? 21 : 13;
      const r = base + (isP && !posOk ? Math.sin(t / 190) * 2.5 : 0);
      octx.save();
      octx.strokeStyle = col;
      if (isP && !posOk) { // soft outward ripple
        const ph = (t % 1500) / 1500;
        octx.globalAlpha = (1 - ph) * 0.6; octx.lineWidth = 2;
        octx.beginPath(); octx.arc(x, y, base + 2 + ph * 20, 0, Math.PI * 2); octx.stroke();
      }
      octx.globalAlpha = isP ? 0.22 : 0.14; octx.lineWidth = isP ? 7 : 5;
      octx.beginPath(); octx.arc(x, y, r, 0, Math.PI * 2); octx.stroke();
      octx.globalAlpha = 1; octx.lineWidth = isP ? 2.6 : 1.8;
      octx.beginPath(); octx.arc(x, y, r, 0, Math.PI * 2); octx.stroke();
      octx.fillStyle = col;
      octx.beginPath(); octx.arc(x, y, isP ? 2.6 : 2, 0, Math.PI * 2); octx.fill();
      octx.globalAlpha = .85; octx.lineWidth = 1.8; octx.lineCap = 'round';
      for (let k = 0; k < 4; k++) {
        const an = k * Math.PI / 2, c = Math.cos(an), s = Math.sin(an);
        octx.beginPath(); octx.moveTo(x + c * (r + 3), y + s * (r + 3)); octx.lineTo(x + c * (r + 8), y + s * (r + 8)); octx.stroke();
      }
      octx.restore();
      if (isP && posOk) lockBadge(x + r * 0.72, y - r * 0.72);
    });

    // dotted guide line: subject centre -> target ring, with a dot travelling toward the ring
    if (nt && !posOk) {
      const sx = nt.cx * W, sy = nt.cy * H, tx = nt.t[0] * W, ty = nt.t[1] * H;
      const vx = tx - sx, vy = ty - sy, len = Math.hypot(vx, vy);
      if (len > 30) {
        const ux = vx / len, uy = vy / len;
        octx.save();
        octx.strokeStyle = col; octx.lineWidth = 1.7; octx.setLineDash([1.5, 7]); octx.lineCap = 'round';
        octx.lineDashOffset = -(t / 40) % 8.5; octx.globalAlpha = .95;
        octx.beginPath(); octx.moveTo(sx + ux * 14, sy + uy * 14); octx.lineTo(tx - ux * 15, ty - uy * 15); octx.stroke();
        octx.setLineDash([]);
        const k = (t % 1000) / 1000;
        octx.fillStyle = '#fff'; octx.beginPath(); octx.arc(sx + vx * k, sy + vy * k, 3.2, 0, Math.PI * 2); octx.fill();
        octx.strokeStyle = col; octx.lineWidth = 1.5; octx.beginPath(); octx.arc(sx + vx * k, sy + vy * k, 5.4, 0, Math.PI * 2); octx.stroke();
        // subject "ball" the ring pulls in
        octx.fillStyle = 'rgba(10,10,12,.5)'; octx.beginPath(); octx.arc(sx, sy, 7.5, 0, Math.PI * 2); octx.fill();
        octx.strokeStyle = '#fff'; octx.lineWidth = 2.2; octx.beginPath(); octx.arc(sx, sy, 7.5, 0, Math.PI * 2); octx.stroke();
        octx.restore();
      }
    }

    // edge arrow + Korean label telling which way to move the camera
    if (nt) {
      if (!posOk) {
        const dx = nt.cx - nt.t[0], dy = nt.cy - nt.t[1];
        const w = dirWord(dx, dy, Math.hypot(dx, dy));
        let label = w;
        if (a.zoom) label += (label ? ' · ' : '') + a.zoom.zoom + 'x 줌';
        if (w) drawDirArrow(W, H, dx * W, dy * H, label, col, t);
        else if (a.zoom) pill(octx, nt.t[0] * W, Math.min(H - 30, nt.t[1] * H + 42), a.zoom.zoom + 'x 줌', col, { W });
      }
      // when the position is locked but a zoom is still suggested, the existing zoom chip below the frame shows it
    } else if (a.comp === 'horizon' && a.horizon != null && !posOk) {
      const T3 = [1 / 3, 2 / 3];
      const tt = Math.abs(a.horizon - T3[0]) <= Math.abs(a.horizon - T3[1]) ? T3[0] : T3[1];
      const dy = a.horizon - tt;
      const w = dirWord(0, dy, Math.abs(dy));
      if (w) drawDirArrow(W, H, 0, dy * H, '수평선 ' + w, col, t);
    }
  }
  // subtle roll guidance: tilted bar snaps onto a thin green horizon line when |tilt| < 2°
  function drawRollGuide(W, H, t) {
    const tilt = S.tilt || 0, ok = Math.abs(tilt) < 2, cx = W / 2, cy = H * 0.5;
    const col = ok ? GREEN : 'rgba(255,255,255,.95)';
    octx.save();
    octx.strokeStyle = 'rgba(47,211,107,.5)'; octx.lineWidth = 1.2;
    octx.beginPath(); octx.moveTo(cx - W * 0.21, cy); octx.lineTo(cx - 24, cy); octx.moveTo(cx + 24, cy); octx.lineTo(cx + W * 0.21, cy); octx.stroke();
    octx.translate(cx, cy); octx.rotate(tilt * Math.PI / 180);
    octx.lineCap = 'round';
    octx.strokeStyle = 'rgba(0,0,0,.45)'; octx.lineWidth = 5.2;
    octx.beginPath(); octx.moveTo(-W * 0.15, 0); octx.lineTo(-14, 0); octx.moveTo(14, 0); octx.lineTo(W * 0.15, 0); octx.stroke();
    octx.strokeStyle = col; octx.lineWidth = 2.6;
    octx.beginPath(); octx.moveTo(-W * 0.15, 0); octx.lineTo(-14, 0); octx.moveTo(14, 0); octx.lineTo(W * 0.15, 0); octx.stroke();
    octx.restore();
    if (!ok) {
      const txt = '↺ 왼쪽으로 살짝 · 수평 ' + Math.round(Math.abs(tilt)) + '°';
      pill(octx, cx, cy - 34, tilt > 0 ? txt : txt.replace('↺ 왼쪽', '↻ 오른쪽'), '#fff', { W, size: 11.5, h: 23 });
    }
  }
  // thin vertical pitch gauge on the right edge: recommended band + current phone angle dot
  function drawPitchGauge(W, H, a, t) {
    if (S.pitch == null) return;
    const tg = pitchTarget(a);
    const pitch = Math.max(0, Math.min(180, S.pitch));
    const P_MIN = 0, P_MAX = 130;
    const x = W - 15, bw = 5, top = H * 0.17, bot = H * 0.71; // stays above the advice box (#advice bottom:128px)
    const yOf = v => bot - (Math.max(P_MIN, Math.min(P_MAX, v)) - P_MIN) / (P_MAX - P_MIN) * (bot - top);
    const inBand = pitch >= tg.lo && pitch <= tg.hi;
    const col = inBand ? GREEN : GOLD;
    octx.save();
    octx.fillStyle = 'rgba(0,0,0,.35)';
    round(octx, x - bw / 2 - 4, top - 10, bw + 8, bot - top + 20, 8); octx.fill();
    octx.fillStyle = 'rgba(255,255,255,.22)';
    round(octx, x - bw / 2, top, bw, bot - top, bw / 2); octx.fill();
    const y1 = yOf(tg.hi), y2 = yOf(tg.lo);
    octx.fillStyle = inBand ? 'rgba(47,211,107,.62)' : 'rgba(47,211,107,.42)';
    round(octx, x - bw / 2 - 4, y1, bw + 8, Math.max(6, y2 - y1), 5); octx.fill();
    octx.strokeStyle = 'rgba(47,211,107,.95)'; octx.lineWidth = 1.2;
    octx.beginPath(); octx.moveTo(x - bw / 2 - 4, y1); octx.lineTo(x + bw / 2 + 4, y1); octx.moveTo(x - bw / 2 - 4, y2); octx.lineTo(x + bw / 2 + 4, y2); octx.stroke();
    const py = yOf(pitch);
    octx.fillStyle = col; octx.strokeStyle = 'rgba(0,0,0,.6)'; octx.lineWidth = 1.6;
    octx.beginPath(); octx.arc(x, py, 6.5, 0, Math.PI * 2); octx.fill(); octx.stroke();
    if (!inBand) {
      const up = pitch < tg.lo;
      const bob = (Math.sin(t / 200) + 1) / 2 * 3;
      const ya = Math.max(top - 4, Math.min(bot + 4, up ? py - 15 - bob : py + 15 + bob));
      octx.fillStyle = col; octx.strokeStyle = 'rgba(0,0,0,.5)'; octx.lineWidth = 1.2;
      octx.beginPath();
      if (up) { octx.moveTo(x, ya - 5); octx.lineTo(x - 5.5, ya + 4); octx.lineTo(x + 5.5, ya + 4); }
      else { octx.moveTo(x, ya + 5); octx.lineTo(x - 5.5, ya - 4); octx.lineTo(x + 5.5, ya - 4); }
      octx.closePath(); octx.fill(); octx.stroke();
    }
    octx.font = '600 10.5px ' + GFONT; octx.textAlign = 'right'; octx.textBaseline = 'middle';
    octx.fillStyle = inBand ? GREEN : 'rgba(255,255,255,.88)';
    octx.fillText(tg.label + ' ' + tg.lo + '–' + tg.hi + '°', x - 10, top - 4);
    octx.font = '700 11px ' + GFONT;
    octx.fillStyle = 'rgba(255,255,255,.92)';
    octx.fillText(Math.round(pitch) + '°', x - 10, py + 0.5);
    octx.restore();
  }

  // ---------- capture / result ----------
  async function shoot() {
    const [src, sw] = source(); if (!sw) return toast('카메라나 사진이 없어요');
    if (S.timer && S.mode === 'camera') for (let i = S.timer; i > 0; i--) { toast(String(i), 900); await new Promise(r => setTimeout(r, 1000)); }
    if (S.mode === 'camera') await analyzeNow();
    const r = visibleRect(); const W = Math.min(2048, Math.round(r.w)), H = Math.round(W * r.h / r.w);
    const base = document.createElement('canvas'); base.width = W; base.height = H;
    const bc = base.getContext('2d'); bc.filter = FILTERS[S.filter];
    if (S.mode === 'camera' && S.facing === 'user') { bc.translate(W, 0); bc.scale(-1, 1); }
    bc.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, W, H);
    showResult(base, S.last);
  }
  let R = null;
  function showResult(base, a) {
    R = { base, a, lines: true };
    renderResult();
    $('mCam').textContent = cameraName(); $('mComp').textContent = a ? a.name.en : '-'; $('mFilter').textContent = S.filter;
    $('mScore').textContent = a ? a.score + '점' : '-';
    $('mReview').textContent = a ? review(a) : 'AI 분석 없이 촬영했어요.';
    $('result').hidden = false;
  }
  function renderResult() {
    const c = $('resultCanvas'), { base, a } = R; c.width = base.width; c.height = base.height;
    const x = c.getContext('2d'); x.drawImage(base, 0, 0);
    if (a && R.lines) {
      const lw = Math.max(2, base.width / 300);
      drawLines(x, c.width, c.height, a.lines, '#ff8a2a', lw);
      x.strokeStyle = '#ffc83a'; x.lineWidth = lw; x.setLineDash([lw * 5, lw * 3]);
      a.sub.forEach(s => { round(x, s.x * c.width, s.y * c.height, s.w * c.width, s.h * c.height, lw * 4); x.stroke(); });
      x.setLineDash([]);
    }
    $('rLines').textContent = R.lines ? '구도 선 끄기' : '구도 선 켜기';
  }
  function review(a) {
    if (a.score >= 88) return `${a.name.ko} 구도가 아주 잘 맞았어요. ` + (a.zoom ? '' : '그대로 올려도 좋아요.');
    if (a.score >= 70) return `${a.name.ko} 구도에 거의 맞았어요. ${a.tip}`;
    return `${a.name.ko} 구도로 다시 찍어보면 좋아요. ${a.tip}`;
  }
  function cameraName() {
    const ua = navigator.userAgent;
    if (/iPhone/.test(ua)) return 'iPhone'; if (/iPad/.test(ua)) return 'iPad';
    const m = ua.match(/Android [\d.]+; ([^;)]+)/); if (m) return m[1].replace(/Build.*/, '').trim();
    return S.mode === 'camera' ? 'Camera' : 'Photo';
  }
  function saveResult() {
    // export the clean capture (R.base, filter applied) — preview guide lines/boxes are never baked into the saved file
    const c = R && R.base ? R.base : $('resultCanvas');
    c.toBlob(async blob => {
      const name = `gudo_${new Date().toISOString().replace(/[:.]/g, '-')}.jpg`;
      const file = new File([blob], name, { type: 'image/jpeg' });
      if (navigator.canShare && navigator.canShare({ files: [file] }) && /Mobi/.test(navigator.userAgent)) { try { await navigator.share({ files: [file] }); } catch {} }
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); }
      addToGallery(c);
      toast('저장했어요');
    }, 'image/jpeg', 0.92);
  }
  function addToGallery(c) {
    const t = document.createElement('canvas'); const w = 360; t.width = w; t.height = Math.round(w * c.height / c.width);
    t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
    const list = JSON.parse(localStorage.getItem('gudo_gallery') || '[]');
    list.unshift({ img: t.toDataURL('image/jpeg', 0.7), comp: R.a ? R.a.name.ko : '-', score: R.a ? R.a.score : null, review: $('mReview').textContent, at: Date.now() });
    try { localStorage.setItem('gudo_gallery', JSON.stringify(list.slice(0, 24))); } catch { localStorage.setItem('gudo_gallery', JSON.stringify(list.slice(0, 8))); }
  }
  function openGallery() {
    const list = JSON.parse(localStorage.getItem('gudo_gallery') || '[]'); const box = $('gList'); box.innerHTML = '';
    if (!list.length) box.innerHTML = '<div class="none">저장한 사진이 아직 없어요.<br>촬영 후 저장하면 AI 리뷰가 여기에 모여요.</div>';
    list.forEach(it => {
      const d = document.createElement('div'); d.className = 'card';
      d.innerHTML = `<img src="${it.img}"><div><b>${it.score ?? '-'}점</b> · ${it.comp}<br><span></span></div>`;
      d.querySelector('span').textContent = it.review; box.appendChild(d);
    });
    $('gallery').hidden = false;
  }

  // ---------- photo import ----------
  function pickPhoto() { $('file').click(); }
  $('file').onchange = e => {
    const f = e.target.files[0]; if (!f) return;
    stopCamera(); S.mode = 'photo'; S.hwZoom = null; S.last = null;
    still.onload = () => { $('empty').hidden = true; still.hidden = false; video.hidden = true; renderZooms(); applyZoom(1); analyzeNow(); };
    still.src = URL.createObjectURL(f); e.target.value = '';
  };

  // ---------- misc ui ----------
  let toastT; function toast(msg, ms = 1800) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, ms); }
  function sheet(id, on) { document.querySelectorAll('.sheet').forEach(s => s.hidden = true); if (on) $(id).hidden = false; }
  document.querySelectorAll('.sheet .close').forEach(b => b.onclick = () => sheet(null));

  $('btnRatio').onclick = () => {
    const keys = Object.keys(RATIOS); S.ratio = keys[(keys.indexOf(S.ratio) + 1) % keys.length];
    frame.className = RATIOS[S.ratio][2]; $('btnRatio').textContent = S.ratio;
    renderZooms(); applyZoom(S.zoom); kick();
  };
  $('btnTorch').onclick = () => {
    if (!S.track || !S.torch) return toast('이 기기에서는 플래시를 켤 수 없어요');
    S.torchOn = !S.torchOn; S.track.applyConstraints({ advanced: [{ torch: S.torchOn }] }).catch(() => {});
    $('btnTorch').classList.toggle('on', S.torchOn);
  };
  $('btnMore').onclick = pickPhoto; $('btnPick2').onclick = pickPhoto; $('toolPick').onclick = () => { sheet(null); pickPhoto(); };
  $('btnGrid').onclick = () => { S.grid = !S.grid; $('btnGrid').classList.toggle('on', S.grid); };
  $('btnGuide').onclick = () => { S.guide = !S.guide; if (S.guide) analyzeNow(); updateUi(); };
  $('btnGuideOpt').onclick = () => { updateSensorUi(); sheet('sheetGuide', true); };
  $('btnTools').onclick = () => sheet('sheetTools', true);
  $('tabFilter').onclick = () => sheet('sheetFilter', true);
  $('tabReview').onclick = openGallery; $('gClose').onclick = () => $('gallery').hidden = true;
  $('shutter').onclick = shoot;
  $('zoomChip').onclick = e => { if (e.target.id === 'zoomChipX') { S.chipDismissed = S.last && S.last.zoom && S.last.zoom.zoom; updateUi(); return; } if (S.last && S.last.zoom) { applyZoom(S.last.zoom.zoom); kick(); } };

  // free zoom controls: drag the slider, −/+ nudges, keyboard, and two-finger pinch on the frame
  const zr = $('zoomRange'), dock = $('zoomDock');
  let zDrag = null;
  function zoomFromX(clientX) {
    const rect = zr.getBoundingClientRect(), b = zoomBounds();
    const t = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    applyZoom(r1(b.min + t * (b.max - b.min)));
  }
  zr.addEventListener('pointerdown', e => {
    e.preventDefault(); zDrag = e.pointerId; try { zr.setPointerCapture(e.pointerId); } catch {}
    dock.classList.add('zooming'); zoomFromX(e.clientX);
  });
  zr.addEventListener('pointermove', e => { if (zDrag === e.pointerId) { e.preventDefault(); zoomFromX(e.clientX); } });
  const endZDrag = e => { if (zDrag !== e.pointerId) return; zDrag = null; dock.classList.remove('zooming'); kick(); };
  zr.addEventListener('pointerup', endZDrag); zr.addEventListener('pointercancel', endZDrag);
  zr.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); applyZoom(S.zoom - 0.1); kick(); }
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); applyZoom(S.zoom + 0.1); kick(); }
  });
  $('zoomMinus').onclick = () => { applyZoom(S.zoom - 0.1); kick(); };
  $('zoomPlus').onclick = () => { applyZoom(S.zoom + 0.1); kick(); };

  let pinch = null;
  const touchDist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  frame.addEventListener('touchstart', e => {
    if (e.touches.length === 2 && !(e.target.closest && e.target.closest('#zoomDock'))) {
      pinch = { d: touchDist(e.touches), z0: S.zoom }; dock.classList.add('zooming');
    }
  }, { passive: true });
  frame.addEventListener('touchmove', e => {
    if (!pinch || e.touches.length < 2) return;
    if (e.cancelable) e.preventDefault();
    const d = touchDist(e.touches);
    if (pinch.d > 0) applyZoom(r1(pinch.z0 * d / pinch.d));
  }, { passive: false });
  const endPinch = e => { if (pinch && e.touches.length < 2) { pinch = null; dock.classList.remove('zooming'); kick(); } };
  frame.addEventListener('touchend', endPinch); frame.addEventListener('touchcancel', endPinch);
  ['gesturestart', 'gesturechange'].forEach(ev => frame.addEventListener(ev, e => e.preventDefault(), { passive: false }));

  $('rClose').onclick = () => $('result').hidden = true;
  $('rSave').onclick = saveResult;
  $('rLines').onclick = () => { R.lines = !R.lines; renderResult(); };
  ['Boxes', 'Lines', 'Advice', 'Auto'].forEach(k => $('opt' + k).onchange = e => { S.opt[k.toLowerCase()] = e.target.checked; updateUi(); });
  const cc = $('compChips');
  [['자동', null], ...Object.entries(Compose.COMPS).map(([k, v]) => [v.ko, k])].forEach(([label, key]) => {
    const b = document.createElement('button'); b.textContent = label; b.classList.toggle('on', key === null);
    b.onclick = () => { S.lock = key; [...cc.children].forEach(x => x.classList.toggle('on', x === b)); kick(); };
    cc.appendChild(b);
  });
  const fc = $('filterChips');
  Object.keys(FILTERS).forEach(k => {
    const b = document.createElement('button'); b.textContent = k; b.classList.toggle('on', k === S.filter);
    b.onclick = () => { S.filter = k; [...fc.children].forEach(x => x.classList.toggle('on', x === b)); video.style.filter = still.style.filter = FILTERS[k]; };
    fc.appendChild(b);
  });
  $('toolTimer').onclick = () => { S.timer = { 0: 3, 3: 10, 10: 0 }[S.timer]; $('timerVal').textContent = S.timer ? S.timer + '초' : '끔'; };
  $('toolFlip').onclick = () => { S.facing = S.facing === 'environment' ? 'user' : 'environment'; sheet(null); S.zoom = 1; startCamera(); };
  // ---------- orientation sensors (roll = gamma, pitch = beta) ----------
  let sensorWatchT = null;
  function watchSensor() {
    clearTimeout(sensorWatchT);
    sensorWatchT = setTimeout(() => { if (!S.hasOrient) { S.sensorState = 'unsupported'; updateSensorUi(); } }, 1500);
  }
  // Ask for orientation permission (iOS 13+ needs a user gesture; call this straight from the click handler)
  function requestSensor() {
    const DOE = window.DeviceOrientationEvent;
    if (typeof DOE === 'undefined') { S.sensorState = 'unsupported'; updateSensorUi(); return Promise.resolve(false); }
    if (typeof DOE.requestPermission === 'function' && !S.hasOrient) {
      let p; try { p = DOE.requestPermission(); } catch (e) { S.sensorState = 'denied'; updateSensorUi(); return Promise.resolve(false); }
      return Promise.resolve(p).then(r => {
        if (r !== 'granted') { S.sensorState = 'denied'; updateSensorUi(); return false; }
        S.sensorState = 'granted'; S.useSensor = true; watchSensor(); updateSensorUi(); return true;
      }).catch(() => { S.sensorState = 'denied'; updateSensorUi(); return false; });
    }
    S.sensorState = S.hasOrient ? 'granted' : 'unknown';
    S.useSensor = true; watchSensor(); updateSensorUi(); return Promise.resolve(true);
  }
  function updateSensorUi() {
    const DOE = window.DeviceOrientationEvent;
    const needsTap = typeof DOE !== 'undefined' && typeof DOE.requestPermission === 'function' && !S.hasOrient && S.sensorState !== 'denied' && S.sensorState !== 'unsupported';
    const mini = $('btnSensorMini');
    if (mini) mini.hidden = !(needsTap && S.guide && S.opt.guideVec && S.mode === 'camera');
    const sv = $('sensorVal');
    if (sv) {
      const on = S.hasOrient && S.useSensor;
      sv.textContent = on ? '켜짐' : S.sensorState === 'denied' ? '권한 거절' : S.sensorState === 'unsupported' ? '센서 없음' : '꺼짐';
    }
    const bs = $('btnSensor');
    if (bs) bs.classList.toggle('on', !!(S.hasOrient && S.useSensor && S.opt.guideVec));
  }
  $('toolLevel').onclick = async () => {
    if (!S.level) {
      const ok = await requestSensor();
      if (!ok && S.sensorState === 'denied') { sheet(null); toast('각도 센서 권한이 필요해요'); return; }
      S.level = true;
    } else S.level = false;
    sheet(null); toast(S.level ? '수평계 켬' : '수평계 끔'); updateSensorUi();
  };
  $('btnSensor').onclick = async () => {
    if (S.hasOrient && S.useSensor) { S.useSensor = false; toast('각도 센서 꺼짐'); updateSensorUi(); return; }
    if (S.hasOrient) { S.useSensor = true; toast('각도 센서 켬'); updateSensorUi(); return; }
    const ok = await requestSensor();
    if (ok) toast('각도 센서 켬');
    else if (S.sensorState === 'denied') toast('각도 센서 권한이 거절됐어요');
    else if (S.sensorState === 'unsupported') toast('이 기기에서는 각도 센서를 쓸 수 없어요');
  };
  $('btnSensorMini').onclick = async () => {
    const ok = await requestSensor();
    if (ok) toast('각도 센서 켬');
    else if (S.sensorState === 'denied') toast('각도 센서 권한이 거절됐어요');
  };
  $('optGuideVec').onchange = e => { S.opt.guideVec = e.target.checked; updateUi(); };
  window.addEventListener('deviceorientation', e => {
    if (e.beta == null && e.gamma == null) return;
    const o = (screen.orientation && screen.orientation.angle) || 0;
    const beta = e.beta || 0, gamma = e.gamma || 0;
    if (o === 0) { S.tilt = gamma; S.pitch = Math.abs(beta); }
    else if (o === 180) { S.tilt = -gamma; S.pitch = 180 - Math.abs(beta); }
    else if (o === 90) { S.tilt = -beta; S.pitch = Math.abs(gamma); }
    else { S.tilt = beta; S.pitch = 180 - Math.abs(gamma); }
    if (!S.hasOrient) { S.hasOrient = true; clearTimeout(sensorWatchT); if (S.sensorState !== 'granted') S.sensorState = 'granted'; updateSensorUi(); }
  });

  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  window.__gudo = { S, analyzeNow, shoot, applyZoom, zoomBounds, updateUi, requestSensor };
  requestAnimationFrame(draw);
  loadModel().then(() => analyzeNow());
  if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) startCamera(); else $('empty').hidden = false;
})();
