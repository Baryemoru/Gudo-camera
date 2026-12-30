// Composition engine: turns object detections into a composition template, guide lines,
// a target placement, a zoom suggestion and a Korean tip. All coordinates are 0..1 of the visible frame.
(function () {
  const KO = {
    person: '사람', cup: '컵', bowl: '그릇', 'wine glass': '와인잔', bottle: '병', fork: '포크', knife: '나이프',
    spoon: '숟가락', cake: '케이크', donut: '도넛', sandwich: '샌드위치', pizza: '피자', 'hot dog': '핫도그',
    banana: '바나나', apple: '사과', orange: '오렌지', broccoli: '브로콜리', carrot: '당근', chair: '의자',
    couch: '소파', 'potted plant': '화분', vase: '꽃병', book: '책', clock: '시계', laptop: '노트북',
    'cell phone': '휴대폰', keyboard: '키보드', mouse: '마우스', tv: 'TV', car: '자동차', bicycle: '자전거',
    motorcycle: '오토바이', bus: '버스', truck: '트럭', boat: '배', dog: '강아지', cat: '고양이', bird: '새',
    'teddy bear': '인형', handbag: '가방', backpack: '배낭', umbrella: '우산', bench: '벤치', 'dining table': '테이블',
    bed: '침대', 'traffic light': '신호등', 'stop sign': '표지판', horse: '말', sheep: '양', cow: '소',
    suitcase: '캐리어', 'sports ball': '공', kite: '연', skateboard: '스케이트보드', surfboard: '서핑보드',
    'tennis racket': '라켓', scissors: '가위', toothbrush: '칫솔', 'hair drier': '드라이기', remote: '리모컨',
    sink: '싱크대', refrigerator: '냉장고', oven: '오븐', microwave: '전자레인지', toaster: '토스터',
  };
  const COMPS = {
    thirds:   { en: 'Rule of Thirds',        ko: '3분할' },
    center:   { en: 'Center',                ko: '중앙' },
    triangle: { en: 'Triangle',              ko: '삼각' },
    diagDown: { en: 'Diagonal Down',         ko: '대각선(↘)' },
    diagUp:   { en: 'Diagonal Up',           ko: '대각선(↗)' },
    vanish:   { en: 'Center Vanishing Point', ko: '소실점' },
    horizon:  { en: 'Horizon Thirds',        ko: '수평선 3분할' },
  };
  const T = [1 / 3, 2 / 3];
  const center = b => [b.x + b.w / 2, b.y + b.h / 2];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const r1 = v => Math.round(v * 10) / 10;

  // Korean particles: 받침 decides 이/가, 을/를, 과/와
  const batchim = w => { const c = (w || '').charCodeAt(w.length - 1); return c >= 0xAC00 && c <= 0xD7A3 && (c - 0xAC00) % 28 !== 0; };
  const iga = w => w + (batchim(w) ? '이' : '가');
  const eulreul = w => w + (batchim(w) ? '을' : '를');
  const andList = ws => ws.length < 2 ? (ws[0] || '') : ws.slice(0, -2).map(w => w + ', ').join('') + ws[ws.length - 2] + (batchim(ws[ws.length - 2]) ? '과 ' : '와 ') + ws[ws.length - 1];

  const TABLETOP = new Set(['cup', 'bowl', 'wine glass', 'bottle', 'fork', 'knife', 'spoon', 'cake', 'donut', 'sandwich', 'pizza', 'hot dog', 'banana', 'apple', 'orange', 'broccoli', 'carrot', 'vase', 'book', 'cell phone', 'laptop', 'potted plant', 'clock', 'teddy bear']);
  const OUTDOOR = new Set(['car', 'bus', 'truck', 'motorcycle', 'bicycle', 'traffic light', 'stop sign', 'bench', 'boat', 'train', 'airplane']);
  function pickSubjects(dets) {
    let s = dets
      .map(d => ({ ...d, area: d.w * d.h, label: KO[d.cls] || d.cls }))
      .filter(d => d.score >= 0.4 && d.area > 0.004 && d.area < 0.6 && d.cls !== 'dining table');
    // a table shot through a window: cars/buses outside are background, not subjects
    if (s.some(d => TABLETOP.has(d.cls))) s = s.filter(d => !OUTDOOR.has(d.cls));
    return s.sort((a, b) => b.area * b.score - a.area * a.score).slice(0, 3);
  }

  function union(sub) {
    const x = Math.min(...sub.map(s => s.x)), y = Math.min(...sub.map(s => s.y));
    const X = Math.max(...sub.map(s => s.x + s.w)), Y = Math.max(...sub.map(s => s.y + s.h));
    return { x, y, w: X - x, h: Y - y };
  }

  // Suggest a digital zoom so the subjects fill the frame better, without cutting them off.
  function zoomFor(u, current) {
    const fill = Math.max(u.w, u.h);
    if (fill > 0.62) return null;
    const cx = u.x + u.w / 2, cy = u.y + u.h / 2;
    // largest zoom that keeps the union inside the frame when zooming about the frame centre
    const maxFit = Math.min(
      0.5 / Math.max(0.5 - u.x, u.x + u.w - 0.5, 0.001),
      0.5 / Math.max(0.5 - u.y, u.y + u.h - 0.5, 0.001)
    ) * 0.92;
    const want = Math.min(0.72 / fill, maxFit, 5 / current);
    if (want < 1.08) return null;
    return { zoom: r1(current * want), off: [cx - 0.5, cy - 0.5] };
  }

  function linesFor(comp, sub) {
    const L = [];
    if (comp === 'thirds' || comp === 'horizon') { T.forEach(t => { L.push([t, 0, t, 1]); L.push([0, t, 1, t]); }); }
    if (comp === 'center') { L.push([0.5, 0, 0.5, 1], [0, 0.5, 1, 0.5]); }
    if (comp === 'vanish') { L.push([0, 0, 1, 1], [1, 0, 0, 1], [0.5, 0, 0.5, 1], [0, 0.5, 1, 0.5]); }
    if (comp === 'diagDown') L.push([0, 0, 1, 1]);
    if (comp === 'diagUp') L.push([0, 1, 1, 0]);
    if (comp === 'triangle') {
      const top = sub.slice().sort((a, b) => a.y - b.y)[0];
      const apex = top ? [center(top)[0], Math.max(0.12, top.y + top.h * 0.1)] : [0.5, 0.2];
      L.push([0, 1, apex[0], apex[1]], [1, 1, apex[0], apex[1]]);
    }
    return L;
  }

  // Ideal points where subject centres should sit for a given composition.
  function targetsFor(comp, sub) {
    const pts = [];
    if (comp === 'center' || comp === 'vanish') return [[0.5, 0.5]];
    if (comp === 'thirds') {
      const c = center(sub[0]);
      let best = null;
      for (const x of T) for (const y of T) { const p = [x, y]; if (!best || dist(p, c) < dist(best, c)) best = p; }
      return [best];
    }
    if (comp === 'diagDown' || comp === 'diagUp') {
      const s = sub.slice(0, 2).sort((a, b) => center(a)[0] - center(b)[0]);
      return comp === 'diagDown' ? [[0.3, 0.3], [0.7, 0.7]].slice(0, s.length) : [[0.3, 0.7], [0.7, 0.3]].slice(0, s.length);
    }
    if (comp === 'triangle') return [[0.38, 0.38], [0.62, 0.55], [0.4, 0.7]].slice(0, sub.length);
    return pts;
  }

  function chooseComp(sub, scene) {
    if (!sub.length) return scene && scene.horizon != null && Math.abs(scene.horizon - 0.5) > 0.08 ? 'horizon' : 'vanish';
    if (sub.length === 1) {
      const c = center(sub[0]);
      return Math.abs(c[0] - 0.5) < 0.08 && sub[0].area > 0.12 ? 'center' : 'thirds';
    }
    if (sub.length === 2) {
      const [a, b] = sub.slice(0, 2).map(center).sort((p, q) => p[0] - q[0]);
      if (Math.abs(a[1] - b[1]) > 0.12) return a[1] < b[1] ? 'diagDown' : 'diagUp';
      return 'triangle';
    }
    return 'triangle';
  }

  // Rough horizon estimate from a small grayscale image: row with the strongest vertical gradient.
  function horizonFromPixels(img, w, h) {
    let best = -1, bestY = null;
    for (let y = Math.floor(h * 0.15); y < h * 0.85; y++) {
      let s = 0;
      for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, j = ((y + 1) * w + x) * 4; s += Math.abs((img[i] + img[i + 1] + img[i + 2]) - (img[j] + img[j + 1] + img[j + 2])); }
      if (s > best) { best = s; bestY = y / h; }
    }
    return bestY;
  }

  function analyze(dets, opts) {
    const o = Object.assign({ zoom: 1, lock: null, scene: null }, opts);
    const sub = pickSubjects(dets);
    const comp = o.lock || chooseComp(sub, o.scene);
    const lines = linesFor(comp, sub);
    const targets = sub.length ? targetsFor(comp, sub) : [];
    // alignment error: mean distance from each subject centre to its nearest target
    let err = 0;
    if (sub.length && targets.length) {
      err = sub.slice(0, targets.length).reduce((s, d) => s + Math.min(...targets.map(t => dist(t, center(d)))), 0) / Math.min(sub.length, targets.length);
    } else if (comp === 'horizon' && o.scene && o.scene.horizon != null) {
      err = Math.min(...T.map(t => Math.abs(t - o.scene.horizon)));
    }
    const u = sub.length ? union(sub) : null;
    const z = u ? zoomFor(u, o.zoom) : null;
    const aligned = err < 0.07 && !z;
    const score = Math.max(35, Math.min(98, Math.round(100 - err * 220 - (z ? 8 : 0))));
    return { sub, comp, name: COMPS[comp], lines, targets, err, zoom: z, aligned, score, tip: tipFor(comp, sub, err, z, o.scene), horizon: o.scene && o.scene.horizon != null ? o.scene.horizon : null };
  }

  function dirWord(dx, dy) {
    const h = Math.abs(dx) > 0.04 ? (dx > 0 ? '오른쪽' : '왼쪽') : '';
    const v = Math.abs(dy) > 0.04 ? (dy > 0 ? '아래' : '위') : '';
    return [h, v].filter(Boolean).join(' ');
  }

  function tipFor(comp, sub, err, z, scene) {
    const names = sub.map(s => s.label);
    const uniq = [...new Set(names)];
    const who = andList(uniq);
    const parts = [];
    if (z) parts.push(`화면을 조금 좁혀(${z.zoom}x) ${who ? who + '에' : '피사체에'} 집중하고`);
    if (comp === 'thirds' && sub[0]) {
      const c = center(sub[0]); const t = targetsFor('thirds', sub)[0];
      // moving the camera opposite to where the subject should go
      const d = dirWord(c[0] - t[0], c[1] - t[1]);
      parts.push(err < 0.07 ? `${iga(sub[0].label)} 3분할 교차점에 잘 놓였어요` : `카메라를 ${d || '살짝'} 쪽으로 옮겨 ${eulreul(sub[0].label)} 3분할 교차점에 두세요`);
    } else if (comp === 'center') parts.push(`${eulreul(who)} 화면 한가운데 두고 좌우 여백을 맞추세요`);
    else if (comp === 'triangle') parts.push(`${who ? iga(who) : '요소들이'} 삼각 구도를 이루게 하세요`);
    else if (comp === 'diagDown' || comp === 'diagUp') parts.push(`${eulreul(who)} 대각선 위에 나란히 놓아 시선이 흐르게 하세요`);
    else if (comp === 'vanish') parts.push('길·선이 모이는 지점을 화면 중앙 교차점에 맞추세요');
    else if (comp === 'horizon') parts.push(scene && scene.horizon < 0.5 ? '수평선을 위쪽 1/3 선에 맞추면 땅이 더 살아나요' : '수평선을 아래쪽 1/3 선에 맞추면 하늘이 더 넓어 보여요');
    return parts.join(', ') + '.';
  }

  window.Compose = { analyze, horizonFromPixels, COMPS, KO };
})();
