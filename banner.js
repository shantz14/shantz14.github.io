// Home page banner: a pencil sketch drawn procedurally as SVG strokes (seeded, so it's the same
// every load), coloured from the theme's ink, and "sketched in" left to right on first paint.
//
// Scenes (pick one with <div class="banner" data-scene="...">):
//   peaks    the San Francisco Peaks over a ponderosa tree line, Lowell Observatory on Mars Hill,
//            and a dinghy on the lake (default)
//   seattle  the Seattle skyline and Space Needle over Elliott Bay, Mount Rainier behind
//   hailmary an interstellar ship (an original design in the spirit of Project Hail Mary) between
//            a star and a planet, with a glowing Petrova line arcing from one to the other
(() => {
  const host = document.querySelector('.banner');
  if (!host) return;

  const W = 720, H = 200;
  const NS = 'http://www.w3.org/2000/svg';

  // Seeded PRNG (mulberry32) so the drawing is stable between loads.
  let seed = 1414;
  const rand = () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const jit = (n) => (rand() - 0.5) * 2 * n;
  const f = (n) => n.toFixed(1);

  const strokes = []; // { d, cls, x } — x orders the sketch-in animation

  // A slightly bowed, hand-drawn line, optionally doubled like a re-traced pencil stroke.
  function line(x1, y1, x2, y2, cls, passes = 1, wobble = 1) {
    for (let p = 0; p < passes; p++) {
      const mx = (x1 + x2) / 2 + jit(wobble * 1.5), my = (y1 + y2) / 2 + jit(wobble * 1.5);
      strokes.push({
        d: `M${f(x1 + jit(wobble))} ${f(y1 + jit(wobble))} Q${f(mx)} ${f(my)} ${f(x2 + jit(wobble))} ${f(y2 + jit(wobble))}`,
        cls, x: Math.min(x1, x2),
      });
    }
  }

  // A wobbly polyline through points, drawn `passes` times with fresh jitter each time.
  function path(points, cls, passes = 2, wobble = 1.2) {
    for (let p = 0; p < passes; p++) {
      let d = '';
      points.forEach(([x, y], i) => { d += `${i ? 'L' : 'M'}${f(x + jit(wobble))} ${f(y + jit(wobble))}`; });
      strokes.push({ d, cls, x: points[0][0] });
    }
  }

  // Sample a ridge from control points, with small-scale roughness along it.
  function ridge(ctrl, step, rough) {
    const pts = [];
    for (let i = 0; i < ctrl.length - 1; i++) {
      const [x1, y1] = ctrl[i], [x2, y2] = ctrl[i + 1];
      const n = Math.max(1, Math.round((x2 - x1) / step));
      for (let k = 0; k < n; k++) {
        const t = k / n;
        const e = t * t * (3 - 2 * t); // ease between control points so peaks read as rounded
        pts.push([x1 + (x2 - x1) * t, y1 + (y2 - y1) * e + jit(rough)]);
      }
    }
    pts.push(ctrl[ctrl.length - 1]);
    return pts;
  }
  const yAt = (pts, x) => {
    for (let i = 1; i < pts.length; i++) {
      if (pts[i][0] >= x) {
        const [x1, y1] = pts[i - 1], [x2, y2] = pts[i];
        return y1 + (y2 - y1) * ((x - x1) / (x2 - x1 || 1));
      }
    }
    return pts[pts.length - 1][1];
  };

  function peaks() {
    const far = ridge([[0, 112], [90, 98], [170, 106], [250, 90], [330, 100], [420, 86], [520, 96], [610, 84], [720, 98]], 9, 1.4);
    // The left end rises into a small hill (Mars Hill) for the observatory.
    const peaks = ridge([
      [0, 128], [56, 118], [92, 104], [114, 100], [136, 104], [168, 120], [210, 104], [280, 110], [340, 82], [385, 90],
      [430, 58], [468, 40], [492, 54], [528, 46], [575, 74], [630, 92], [690, 104], [720, 110],
    ], 7, 1.8);

    // Things in front of other strokes: the observatory on the hill and the dinghy on the lake.
    // Strokes passing behind their outlines are cut there.
    const ox = 114, or = 12;                                       // observatory centre and dome radius
    const ogl = yAt(peaks, ox - or), ogr = yAt(peaks, ox + or);    // ground under each wall
    const ospring = Math.min(ogl, ogr) - 10;                       // where the dome meets the drum
    const domeShape = [[ox - or - 2, Math.max(ogl, ogr) + 1], [ox - or - 2, ospring]];
    for (let a = 180; a <= 360; a += 15) {
      const t = a * Math.PI / 180;
      domeShape.push([ox + Math.cos(t) * (or + 2), ospring + Math.sin(t) * (or + 2)]);
    }
    domeShape.push([ox + or + 2, Math.max(ogl, ogr) + 1]);
    const bx = 196, by = 178;
    const boatShape = [
      [bx - 3, by - 49], [bx + 1, by - 49], [bx + 22, by - 10], [bx + 26, by - 7], [bx + 17, by + 4],
      [bx - 19, by + 4], [bx - 27, by - 6], [bx - 20, by - 8], [bx - 6, by - 43],
    ];
    const inPoly = (poly, x, y) => {
      let inside = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i], [xj, yj] = poly[j];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      }
      return inside;
    };
    const covers = [[domeShape, ox - or - 6, ox + or + 6], [boatShape, bx - 30, bx + 30]];
    const hidden = (x, y) => covers.some(([poly]) => inPoly(poly, x, y));
    // Draw a polyline, leaving out the parts behind a cover. Visible runs keep the original
    // vertices, plus a cut point where a segment passes behind a cover's edge.
    const clipped = (points, cls, passes, wobble) => {
      if (!points.some(([x]) => covers.some(([, lo, hi]) => x > lo && x < hi))) return path(points, cls, passes, wobble);
      const runs = [];
      let run = [];
      const end = () => { if (run.length > 1) runs.push(run); run = []; };
      for (let i = 0; i < points.length; i++) {
        const [x2, y2] = points[i];
        if (i === 0) { if (!hidden(x2, y2)) run.push([x2, y2]); continue; }
        const [x1, y1] = points[i - 1];
        let was = hidden(x1, y1);
        for (let k = 1; k <= 24; k++) {
          const t = k / 24, x = x1 + (x2 - x1) * t, y = y1 + (y2 - y1) * t, hid = hidden(x, y);
          if (hid !== was) { if (hid) { run.push([x, y]); end(); } else run.push([x, y]); }
          was = hid;
        }
        if (!was) run.push([x2, y2]);
      }
      end();
      for (const r of runs) path(r, cls, passes, wobble);
    };

    // ── Far range: faint, low ──
    clipped(far, 's3', 1, 0.8);

    // ── The peaks ──
    path(peaks, 's1', 2, 1);

    // ── Lowell Observatory: a domed drum on the hill, shutter open, telescope out ──
    line(ox - or, ogl, ox - or, ospring, 's1', 2, 0.3);            // drum walls
    line(ox + or, ogr, ox + or, ospring, 's1', 2, 0.3);
    line(ox - or - 1.5, ospring, ox + or + 1.5, ospring, 's1', 2, 0.3); // eave
    for (let p = 0; p < 2; p++) {                                   // dome
      const arc = [];
      for (let a = 180; a <= 360; a += 10) {
        const t = a * Math.PI / 180;
        arc.push([ox + Math.cos(t) * or, ospring + Math.sin(t) * or]);
      }
      path(arc, 's1', 1, 0.3);
    }
    const domeTop = (x) => ospring - Math.sqrt(Math.max(0, or * or - (x - ox) ** 2));
    const sl = ox - 5, sr = ox - 1;                                 // shutter slit
    line(sl, domeTop(sl) + 0.5, sl, ospring - 0.5, 's1', 1, 0.2);
    line(sr, domeTop(sr) + 0.5, sr, ospring - 0.5, 's1', 1, 0.2);
    for (let y = domeTop(sr) + 2; y < ospring - 1; y += 1.6) line(sl, y, sr, y, 's2', 1, 0.15);
    line(ox - 3, ospring - 6, ox - 11, ospring - 19, 's1', 2, 0.2);  // telescope
    line(ox - 12.5, ospring - 20.5, ox - 9.5, ospring - 18, 's1', 1, 0.1);
    for (let x = ox + 3; x < ox + or - 1; x += 2.2) {               // shading on the dome's right side
      line(x, domeTop(x) + 1.5, x - 1.5, ospring - 1, 's3', 1, 0.2);
    }
    for (let x = ox + 4; x < ox + or; x += 2.4) {                   // and the drum's
      line(x, ospring + 1.5, x, yAt(peaks, x) - 0.5, 's3', 1, 0.2);
    }
    const dg = yAt(peaks, ox - 5);                                  // door
    path([[ox - 7, dg], [ox - 7, dg - 6], [ox - 3, dg - 6], [ox - 3, dg]], 's2', 1, 0.2);

    // Shading: hatch the slopes that fall away to the right, denser near the ridge.
    for (let x = 4; x < W; x += 3.2) {
      const y = yAt(peaks, x), slope = yAt(peaks, x + 6) - y;
      if (slope < 0.6 || rand() < 0.15) continue;
      const len = 6 + Math.min(slope, 6) * 3.2 + rand() * 10;
      line(x, y + 2, x - len * 0.45, y + 2 + len, 's2', 1, 0.6);
    }
    // A few snow/gully lines on the high peaks.
    for (let i = 0; i < 9; i++) {
      const x = 420 + rand() * 130, y = yAt(peaks, x);
      line(x, y + 3, x + jit(4), y + 14 + rand() * 18, 's3', 1, 0.8);
    }

    // ── Ponderosa tree line ──
    const shore = 152;
    const trees = [];
    for (let x = -6; x < W + 10; x += 7 + rand() * 13) {
      trees.push({ x, h: 16 + rand() * 30 + (rand() < 0.2 ? 14 : 0) });
    }
    // Ground line under the trees.
    clipped(ridge([[0, shore], [240, shore - 2], [480, shore + 1], [720, shore - 1]], 12, 0.8), 's2', 1, 0.6);
    for (const t of trees) {
      const base = shore + jit(1.5), top = base - t.h, w = t.h * 0.32;
      clipped([[t.x, base], [t.x, top]], 's1', 1, 0.4); // trunk
      // Foliage: a zigzag scribble narrowing to the tip.
      const start = base - t.h * 0.22, pts = [];
      const rows = Math.max(4, Math.round(t.h / 3.2));
      for (let i = 0; i <= rows; i++) {
        const k = i / rows, y = start - (start - top) * k, half = w * (1 - k) * (0.8 + rand() * 0.4);
        pts.push([t.x + (i % 2 ? half : -half), y]);
      }
      clipped(pts, 's1', 1, 0.5);
    }

    // ── Lake ──
    for (let i = 0; i < 34; i++) {
      const y = shore + 6 + Math.pow(rand(), 1.6) * 40, x = rand() * W, len = 10 + rand() * 50;
      line(x, y, x + len, y + jit(0.6), y < shore + 14 ? 's2' : 's3', 1, 0.4);
    }

    // ── Dinghy ──
    path([[bx - 24, by - 5], [bx - 18, by + 3], [bx + 16, by + 3], [bx + 24, by - 6]], 's1', 2, 0.4); // hull
    line(bx - 26, by - 5, bx + 25, by - 6, 's1', 2, 0.3);                                            // gunwale
    line(bx - 2, by - 6, bx - 2, by - 48, 's1', 2, 0.3);                                             // mast
    path([[bx, by - 46], [bx + 20, by - 10], [bx, by - 9]], 's1', 2, 0.4);                           // mainsail
    path([[bx - 4, by - 42], [bx - 18, by - 9], [bx - 4, by - 8]], 's2', 1, 0.4);                    // jib
    for (let i = 0; i < 4; i++) line(bx - 4 + i * 3, by - 34 + i * 7, bx + 8 + i * 2, by - 31 + i * 6, 's3', 1, 0.3); // sail shading
    for (let i = 0; i < 5; i++) {                                                                    // reflection
      const y = by + 7 + i * 3.4, half = 22 - i * 3;
      line(bx - half + jit(3), y, bx + half + jit(3), y, 's3', 1, 0.5);
    }

    // ── Sky: clouds and birds ──
    for (const [cx, cy, cw] of [[250, 34, 70], [600, 22, 56]]) {
      path([[cx, cy + 6], [cx + cw * 0.2, cy], [cx + cw * 0.45, cy + 2], [cx + cw * 0.65, cy - 3], [cx + cw, cy + 6]], 's3', 1, 0.6);
      line(cx - 6, cy + 7, cx + cw + 8, cy + 7, 's3', 1, 0.5);
    }
    for (const [x, y, s] of [[300, 54, 5], [314, 48, 4], [326, 57, 3.5]]) {
      path([[x - s, y - s * 0.5], [x, y], [x + s, y - s * 0.6]], 's1', 1, 0.2);
    }
  }

  // Draw only the parts of a polyline not hidden behind `covered(x, y)`, as separate runs.
  function pathBehind(points, covered, cls, passes, wobble) {
    let run = [];
    const flush = () => { if (run.length > 1) path(run, cls, passes, wobble); run = []; };
    for (const pt of points) {
      if (covered(pt[0], pt[1])) flush();
      else run.push(pt);
    }
    flush();
  }

  function seattle() {
    const shore = 150;

    // Buildings: [left x, width, top y, roof]. Back row first (lighter), then the front row.
    const back = [
      [214, 18, 104, 'flat'], [246, 22, 92, 'flat'], [300, 20, 86, 'flat'], [334, 16, 98, 'flat'],
      [404, 22, 80, 'flat'], [446, 18, 96, 'flat'], [478, 24, 108, 'flat'],
    ];
    const front = [
      [196, 16, 120, 'flat'], [228, 14, 112, 'pyramid'],                 // Smith Tower-ish
      [258, 24, 74, 'crown'], [288, 18, 96, 'flat'], [312, 26, 62, 'slant'],
      [344, 30, 40, 'stepped'],                                          // Columbia Center
      [380, 22, 70, 'curve'], [408, 20, 90, 'flat'], [432, 26, 66, 'slant'],
      [464, 18, 102, 'flat'], [488, 22, 116, 'flat'], [516, 16, 126, 'flat'],
    ];
    const rects = [...back, ...front];
    const covered = (x, y) => rects.some(([bx, bw, top]) => x > bx - 1 && x < bx + bw + 1 && y > top - 2)
      || (x > 138 && x < 166 && y > 60); // the Needle

    // ── Mount Rainier, faint behind the city ──
    const rainier = ridge([[400, 132], [470, 104], [520, 76], [552, 50], [572, 44], [590, 52],
      [620, 78], [670, 108], [720, 124]], 6, 1.2);
    pathBehind(rainier, covered, 's2', 2, 0.8);
    for (let x = 530; x < 660; x += 3.4) {                       // glacier shading on the east face
      const y = yAt(rainier, x);
      if (x < 578 || covered(x, y + 6) || rand() < 0.2) continue;
      line(x, y + 2, x - 6, y + 10 + rand() * 12, 's3', 1, 0.5);
    }
    for (let i = 0; i < 6; i++) {                                // snow line
      const x = 540 + rand() * 70, y = yAt(rainier, x) + 10 + rand() * 6;
      line(x, y, x + 6 + rand() * 8, y + jit(2), 's3', 1, 0.4);
    }
    // Low hills on either side of the bay.
    pathBehind(ridge([[0, 136], [60, 128], [130, 134], [190, 140]], 8, 0.8), covered, 's3', 1, 0.6);
    pathBehind(ridge([[560, 140], [620, 134], [680, 138], [720, 134]], 8, 0.8), covered, 's3', 1, 0.6);

    // ── Buildings ──
    function building([x, w, top, roof], cls) {
      const r = x + w;
      line(x, shore, x, top, cls, 1, 0.4);
      line(r, shore, r, top, cls, 1, 0.4);
      switch (roof) {
        case 'pyramid': path([[x, top], [x + w / 2, top - 16], [r, top]], cls, 1, 0.3); line(x + w / 2, top - 16, x + w / 2, top - 22, cls, 1, 0.2); break;
        case 'slant': line(x, top + 8, r, top, cls, 1, 0.3); break;
        case 'curve': path([[x, top + 4], [x + w * 0.3, top], [x + w * 0.7, top], [r, top + 4]], cls, 1, 0.3); break;
        case 'crown': line(x, top, r, top, cls, 1, 0.3); line(x + w * 0.25, top, x + w * 0.25, top - 6, cls, 1, 0.2); line(x + w * 0.75, top, x + w * 0.75, top - 6, cls, 1, 0.2); line(x + w * 0.25, top - 6, x + w * 0.75, top - 6, cls, 1, 0.2); break;
        case 'stepped':
          path([[x, top + 14], [x + 4, top + 14], [x + 4, top + 6], [x + 9, top + 6], [x + 9, top],
            [r - 9, top], [r - 9, top + 6], [r - 4, top + 6], [r - 4, top + 14], [r, top + 14]], cls, 1, 0.3);
          line(x + w / 2, top, x + w / 2, top - 7, cls, 1, 0.2);
          break;
        default: line(x, top, r, top, cls, 1, 0.3);
      }
      // Window rows or mullions, then hatching down the shaded right side.
      const floors = cls === 's1' && rand() < 0.6;
      if (floors) {
        for (let y = top + 10; y < shore - 4; y += 5 + rand() * 2) {
          if (rand() < 0.75) line(x + 3, y, r - 3 - w * 0.3, y, 's3', 1, 0.3);
        }
      } else {
        for (let xx = x + 4; xx < r - w * 0.3; xx += 4) {
          if (rand() < 0.6) line(xx, top + 10 + rand() * 6, xx, shore - 6 - rand() * 10, 's3', 1, 0.3);
        }
      }
      for (let y = top + 6; y < shore - 2; y += 3) {
        line(r - w * 0.28, y + 3, r - 1, y, cls === 's1' ? 's2' : 's3', 1, 0.2);
      }
    }
    back.forEach((b) => building(b, 's2'));
    front.forEach((b) => building(b, 's1'));

    // ── Space Needle ──
    const nx = 152;
    line(nx - 11, shore, nx - 3, 96, 's1', 2, 0.3);      // legs pinch to the waist
    line(nx + 11, shore, nx + 3, 96, 's1', 2, 0.3);
    line(nx - 3, 96, nx - 6, 72, 's1', 2, 0.3);           // and flare to the saucer
    line(nx + 3, 96, nx + 6, 72, 's1', 2, 0.3);
    line(nx - 8, 122, nx + 8, 122, 's2', 1, 0.3);         // landing ring
    path([[nx - 20, 70], [nx - 13, 73], [nx + 13, 73], [nx + 20, 70]], 's1', 2, 0.3); // saucer underside
    line(nx - 21, 69, nx + 21, 69, 's1', 2, 0.3);         // halo
    path([[nx - 16, 69], [nx - 12, 63], [nx + 12, 63], [nx + 16, 69]], 's1', 2, 0.3); // top house
    path([[nx - 8, 63], [nx - 3, 58], [nx + 3, 58], [nx + 8, 63]], 's1', 1, 0.3);
    line(nx, 58, nx, 30, 's1', 2, 0.2);                   // spire
    for (let i = 0; i < 6; i++) line(nx - 15 + i * 6, 64, nx - 13 + i * 6, 69, 's3', 1, 0.2);

    // ── Waterfront: pier line and the Great Wheel ──
    path(ridge([[0, shore], [180, shore], [560, shore], [720, shore]], 14, 0.5), 's2', 1, 0.4);
    const wx = 552, wy = 128, wr = 17;
    for (let p = 0; p < 2; p++) {
      let d = '';
      for (let a = 0; a <= 362; a += 12) {
        const t = (a + p * 30) * Math.PI / 180;
        d += `${a ? 'L' : 'M'}${f(wx + Math.cos(t) * (wr + jit(0.5)))} ${f(wy + Math.sin(t) * (wr + jit(0.5)))}`;
      }
      strokes.push({ d, cls: 's1', x: wx - wr });
    }
    for (let i = 0; i < 12; i++) {
      const t = i / 12 * Math.PI * 2;
      line(wx, wy, wx + Math.cos(t) * wr, wy + Math.sin(t) * wr, 's3', 1, 0.2);
      if (i % 2 === 0) line(wx + Math.cos(t) * wr - 2, wy + Math.sin(t) * wr, wx + Math.cos(t) * wr + 2, wy + Math.sin(t) * wr + 3, 's2', 1, 0.2);
    }
    line(wx - 8, shore, wx, wy, 's1', 1, 0.3);
    line(wx + 8, shore, wx, wy, 's1', 1, 0.3);

    // ── Elliott Bay ──
    for (let i = 0; i < 40; i++) {
      const y = shore + 5 + Math.pow(rand(), 1.5) * 44, x = rand() * W, len = 8 + rand() * 46;
      line(x, y, x + len, y + jit(0.5), y < shore + 12 ? 's2' : 's3', 1, 0.4);
    }
    // Reflections of the towers, broken vertical strokes.
    for (const [x, w] of front) {
      for (let k = 0; k < 3; k++) {
        const xx = x + w * (0.2 + rand() * 0.6), y = shore + 4 + rand() * 6;
        line(xx, y, xx + jit(1), y + 6 + rand() * 12, 's3', 1, 0.4);
      }
    }

    // Ferry crossing the bay.
    const fx = 300, fy = 180;
    path([[fx - 38, fy - 4], [fx - 32, fy + 3], [fx + 32, fy + 3], [fx + 40, fy - 4]], 's1', 2, 0.3);
    line(fx - 40, fy - 4, fx + 41, fy - 4, 's1', 1, 0.3);
    path([[fx - 26, fy - 4], [fx - 24, fy - 11], [fx + 22, fy - 11], [fx + 26, fy - 4]], 's1', 1, 0.3);
    path([[fx - 14, fy - 11], [fx - 12, fy - 16], [fx + 10, fy - 16], [fx + 12, fy - 11]], 's2', 1, 0.3);
    line(fx - 2, fy - 16, fx - 2, fy - 21, 's1', 1, 0.2);
    for (let i = 0; i < 8; i++) line(fx - 20 + i * 5, fy - 8, fx - 17 + i * 5, fy - 8, 's2', 1, 0.2);
    for (let i = 0; i < 4; i++) line(fx + 44 + i * 9, fy + 1 + jit(1), fx + 52 + i * 12, fy + 1 + jit(1), 's3', 1, 0.4); // wake

    // ── Sky: rain clouds and gulls ──
    for (const [cx, cy, cw] of [[30, 30, 90], [360, 16, 80], [610, 20, 90]]) {
      path([[cx, cy + 8], [cx + cw * 0.15, cy + 1], [cx + cw * 0.35, cy + 3], [cx + cw * 0.5, cy - 4],
        [cx + cw * 0.72, cy], [cx + cw * 0.88, cy - 1], [cx + cw, cy + 8]], 's3', 1, 0.6);
      line(cx - 6, cy + 9, cx + cw + 8, cy + 9, 's3', 1, 0.5);
    }
    for (const [x, y, sz] of [[86, 64, 4.5], [100, 56, 3.5], [210, 44, 4], [650, 72, 3.5]]) {
      path([[x - sz, y - sz * 0.4], [x - sz * 0.3, y - sz * 0.2], [x, y], [x + sz * 0.3, y - sz * 0.2], [x + sz, y - sz * 0.5]], 's1', 1, 0.2);
    }
  }


  function hailmary() {
    // ── Star field ── dots are zero-length round-capped strokes.
    const dot = (x, y, cls) => strokes.push({ d: `M${f(x)} ${f(y)}l0.01 0`, cls, x });
    for (let i = 0; i < 110; i++) {
      const x = rand() * W, y = rand() * H;
      if (Math.hypot(x - 660, y - 190) < 104) continue; // not on the planet
      dot(x, y, rand() < 0.2 ? 's1 dot' : 's3 dot');
    }
    for (const [x, y] of [[180, 30], [430, 22], [520, 160], [250, 176], [690, 36]]) { // bright stars
      line(x - 4, y, x + 4, y, 's2', 1, 0.1);
      line(x, y - 4, x, y + 4, 's2', 1, 0.1);
    }

    // ── The star, left ──
    const sx = 58, sy = 74;
    for (const [r, cls] of [[13, 's1'], [17, 's3']]) {
      for (let p = 0; p < 2; p++) {
        let d = '';
        for (let a = 0; a <= 364; a += 12) {
          const t = (a + p * 25) * Math.PI / 180, rr = r + jit(0.7);
          d += `${a ? 'L' : 'M'}${f(sx + Math.cos(t) * rr)} ${f(sy + Math.sin(t) * rr)}`;
        }
        strokes.push({ d, cls, x: sx - r });
      }
    }
    for (let i = 0; i < 16; i++) {
      const t = i / 16 * Math.PI * 2 + jit(0.08), r1 = 21, r2 = 26 + rand() * (i % 2 ? 6 : 14);
      line(sx + Math.cos(t) * r1, sy + Math.sin(t) * r1, sx + Math.cos(t) * r2, sy + Math.sin(t) * r2, 's2', 1, 0.2);
    }

    // ── The planet, right, lit from the star's side ──
    const px = 660, py = 190, pr = 96;
    for (let p = 0; p < 2; p++) {
      let d = '';
      for (let a = 180; a <= 360; a += 6) {
        const t = (a + p * 3) * Math.PI / 180, rr = pr + jit(0.8);
        d += `${a > 180 ? 'L' : 'M'}${f(px + Math.cos(t) * rr)} ${f(py + Math.sin(t) * rr)}`;
      }
      strokes.push({ d, cls: 's1', x: px - pr });
    }
    for (let k = 1; k <= 5; k++) {                       // cloud bands
      const yy = py - pr + k * 15, half = Math.sqrt(Math.max(0, pr * pr - (yy - py) ** 2)) - 6;
      if (half > 4) path([[px - half, yy + jit(2)], [px - half * 0.3, yy - 3 + jit(2)], [px + half * 0.4, yy + jit(2)], [px + half, yy - 2]], 's3', 1, 0.6);
    }
    for (let x = px - pr * 0.15; x < W; x += 3) {         // night-side hatching away from the star
      const top = py - Math.sqrt(Math.max(0, pr * pr - (x - px) ** 2));
      if (top >= H) continue;
      line(x, top + 3, x + 8, top + 14 + rand() * 16, 's2', 1, 0.3);
    }

    // ── Petrova line: a glowing arc from the star to the planet ──
    const arc = (t, off) => {
      const x0 = sx + 20, y0 = sy + 6, x1 = px - pr * 0.8, y1 = py - pr * 0.55;
      const cx = 330, cy = 172 + off;               // sag below the ship
      const u = 1 - t;
      return [u * u * x0 + 2 * u * t * cx + t * t * x1, u * u * y0 + 2 * u * t * cy + t * t * y1];
    };
    for (const [off, cls, passes] of [[0, 's1', 2], [-3, 's2', 1], [3, 's2', 1], [-7, 's3', 1], [7, 's3', 1]]) {
      const pts = [];
      for (let t = 0; t <= 1.0001; t += 0.025) pts.push(arc(t, off * (1 - Math.abs(0.5 - t))));
      path(pts, cls, passes, 0.6);
    }
    for (let i = 0; i < 70; i++) {                       // stippled glow
      const t = rand(), [x, y] = arc(t, 0);
      dot(x + jit(6), y + jit(5), 's2 dot');
    }

    // ── The ship, drawn in its own frame then rotated into place ──
    // An original design in the spirit of the book: a bundle of long fuel/crew modules, an engine
    // cluster at the stern, and big lattice radiator panels.
    const ox = 316, oy = 90, ang = -0.2, k = 1.15, ca = Math.cos(ang) * k, sa = Math.sin(ang) * k;
    const T = ([x, y]) => [ox + x * ca - y * sa, oy + x * sa + y * ca];
    const sp = (pts, cls, passes = 1, w = 0.3) => path(pts.map(T), cls, passes, w);
    const sl = (a, b, cls, passes = 1, w = 0.3) => { const [x1, y1] = T(a), [x2, y2] = T(b); line(x1, y1, x2, y2, cls, passes, w); };

    // Radiator panels first, so the hull reads as in front of them. Each is a skewed lattice.
    const panel = (x0, y0, len, width, dir) => {
      const skew = 0.35, P = (u, v) => [x0 + u + v * skew * dir, y0 + v * dir];
      sp([P(0, 0), P(width, 0), P(width, len), P(0, len), P(0, 0)], 's1', 1, 0.3);
      for (let v = 6; v < len; v += 6) sp([P(0, v), P(width, v)], 's2', 1, 0.15);
      for (let u = width / 3; u < width - 1; u += width / 3) sp([P(u, 0), P(u, len)], 's3', 1, 0.15);
      for (let v = 3; v < len; v += 6) sp([P(1.5, v), P(width - 1.5, v + 2)], 's3', 1, 0.1);
      sl(P(width / 2, -10), P(width / 2, 0), 's1', 1, 0.2); // boom back to the hull
    };
    panel(-34, -24, 40, 22, -1);
    panel(-30, 24, 46, 22, 1);

    // Three long modules, side by side, with banded rings and rounded bows.
    const tube = (x1, x2, y, r) => {
      sl([x1, y - r], [x2, y - r], 's1', 2); sl([x1, y + r], [x2, y + r], 's1', 2);
      sp([[x2, y - r], [x2 + r * 0.6, y - r * 0.6], [x2 + r * 0.9, y], [x2 + r * 0.6, y + r * 0.6], [x2, y + r]], 's1', 2);
      sp([[x1, y - r], [x1 - r * 0.3, y], [x1, y + r]], 's2', 1);
      for (let x = x1 + 14 + rand() * 8; x < x2 - 6; x += 22 + rand() * 10) {         // rings
        sl([x, y - r - 0.6], [x, y + r + 0.6], 's1', 1, 0.15);
        sl([x + 2.2, y - r - 0.6], [x + 2.2, y + r + 0.6], 's2', 1, 0.15);
      }
      for (let x = x1 + 2; x < x2 - 1; x += 2.6) sl([x, y + r * 0.3], [x + 2, y + r], 's3', 1, 0.12); // underside shade
    };
    tube(-44, 54, -11, 5.5);
    tube(-56, 40, 0, 4.5);
    tube(-48, 62, 11, 5.5);
    // Struts tying the bundle together.
    for (const x of [-30, 6, 34]) { sl([x, -5.5], [x, -4.5], 's2'); sl([x, 4.5], [x, 5.5], 's2'); }

    // Stern: modules taper into a shared engine block with three drive bells.
    sp([[-44, -16.5], [-60, -9], [-66, -9]], 's1', 1); sp([[-48, 16.5], [-60, 9], [-66, 9]], 's1', 1);
    sp([[-66, -9], [-72, -7], [-72, 7], [-66, 9]], 's1', 2);
    for (const y of [-5, 0, 5]) sp([[-72, y - 1.6], [-79, y - 3], [-79, y + 3], [-72, y + 1.6]], 's1', 1, 0.2);
    for (let i = 0; i < 10; i++) {                                           // drive plume
      const y = jit(6), len = 26 + rand() * 46;
      sl([-82, y * 0.5], [-82 - len, y * 1.8], i % 3 ? 's3' : 's2', 1, 0.6);
    }
  }

  const SCENES = { seattle, peaks, hailmary };
  (SCENES[host.dataset.scene] || peaks)();

  // ── Render ──
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid slice');
  svg.innerHTML = `<defs><filter id="pencil" x="-2%" y="-2%" width="104%" height="104%">
      <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="7" result="n"/>
      <feDisplacementMap in="SourceGraphic" in2="n" scale="1.6"/>
    </filter></defs>`;
  const g = document.createElementNS(NS, 'g');
  g.setAttribute('filter', 'url(#pencil)');
  for (const s of strokes) {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', s.d);
    p.setAttribute('class', s.cls);
    p.setAttribute('pathLength', '1');
    p.style.setProperty('--d', (s.x / W * 1.4 + rand() * 0.15).toFixed(2) + 's');
    g.append(p);
  }
  svg.append(g);
  host.append(svg);
})();
