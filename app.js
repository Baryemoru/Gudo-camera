(function () {
  const $ = id => document.getElementById(id);
  const video = $('video'), still = $('still'), overlay = $('overlay'), frame = $('frame');
  const octx = overlay.getContext('2d');
  const work = document.createElement('canvas'); const wctx = work.getContext('2d', { willReadFrequently: true });

  const S = {
    stream: null, track: null, facing: 'environment', hwZoom: null,
    zoom: 1, ratio: '4:3', guide: true, grid: false, filter: 'Original', timer: 0, level: false, tilt: 0,
    mode: 'camera', model: null, busy: false, last: null, lock: null, chipDismissed: null,
    opt: { boxes: true, lines: true, advice: true, auto: true },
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
    if (g && a.aligned) toast('맞았어요 · 촬영 버튼을 눌러주세요', 1500);
    $('btnGuide').classList.toggle('on', S.guide); $('btnGuide').classList.toggle('off', !S.guide);
    $('legend').style.visibility = g ? 'visible' : 'hidden';
  }

  // ---------- drawing ----------
  let drawnDz = null;
  function draw() {
    const dzNow = digitalZoom();
    if (dzNow !== drawnDz) { drawnDz = dzNow; applyVisualZoom(); } // keep the zoomed picture in step with S.zoom
    const dpr = window.devicePixelRatio || 1; const W = frame.clientWidth, H = frame.clientHeight;
    if (overlay.width !== W * dpr || overlay.height !== H * dpr) { overlay.width = W * dpr; overlay.height = H * dpr; }
    octx.setTransform(dpr, 0, 0, dpr, 0, 0); octx.clearRect(0, 0, W, H);
    if (S.grid) drawLines(octx, W, H, [[1 / 3, 0, 1 / 3, 1], [2 / 3, 0, 2 / 3, 1], [0, 1 / 3, 1, 1 / 3], [0, 2 / 3, 1, 2 / 3]], 'rgba(255,255,255,.45)', 1);
    if (S.level) drawLevel(W, H);
    const a = S.last;
    if (S.guide && a) {
      if (S.opt.lines) drawLines(octx, W, H, a.lines, '#ff8a2a', 2);
      if (S.opt.boxes) drawBoxes(octx, W, H, a.sub, a.aligned);
      a.targets.forEach(t => { octx.strokeStyle = '#ffc83a'; octx.lineWidth = 1.5; cross(octx, t[0] * W, t[1] * H, 7); });
      if (a.aligned) brackets(W, H, '#2fd36b');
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
    const c = $('resultCanvas');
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
  $('btnGuideOpt').onclick = () => sheet('sheetGuide', true);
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
  $('toolLevel').onclick = async () => {
    if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) { try { await DeviceOrientationEvent.requestPermission(); } catch {} }
    S.level = !S.level; sheet(null); toast(S.level ? '수평계 켬' : '수평계 끔');
  };
  window.addEventListener('deviceorientation', e => {
    const o = (screen.orientation && screen.orientation.angle) || 0;
    S.tilt = o === 0 ? (e.gamma || 0) : (e.beta || 0) * (o === 90 ? -1 : 1);
  });

  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  window.__gudo = { S, analyzeNow, shoot, applyZoom, zoomBounds };
  requestAnimationFrame(draw);
  loadModel().then(() => analyzeNow());
  if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) startCamera(); else $('empty').hidden = false;
})();
