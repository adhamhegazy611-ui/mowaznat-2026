// قراءة سطوح Civil 3D (AECC_TIN_SURFACE) من بيانات الـ DWG الخام (dwgread -O JSON)
// بيطلّع نقط السطح بمناسيبها، ولو السطح «سطح فرق» (Volume Surface) بيحسب الردم والحفر.
const Delaunator = require('./delaunator');

function bytesFromHex(h) { const n = h.length >> 1, b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = parseInt(h.substr(i * 2, 2), 16); return b; }
function shifted(b, s) { if (!s) return b; const o = new Uint8Array(b.length - 1); for (let i = 0; i < o.length; i++) o[i] = ((b[i] << s) | (b[i + 1] >> (8 - s))) & 255; return o; }
const plaus = (v) => isFinite(v) && Math.abs(v) > 1e4 && Math.abs(v) < 1e8;

// النقط متخزنة كسجلات (x, y, z, flags) كل واحدة 4 أرقام double
function decodePoints(hex) {
  const raw = bytesFromHex(hex); let best = null;
  for (let s = 0; s < 8; s++) {
    const b = shifted(raw, s), dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    for (let a = 0; a < 8; a++) {
      const n = Math.floor((b.length - a) / 8); if (n < 16) continue;
      const d = new Float64Array(n); for (let i = 0; i < n; i++) d[i] = dv.getFloat64(a + 8 * i, true);
      let c = 0; for (let i = 0; i + 4 < n; i++) if (plaus(d[i]) && plaus(d[i + 1]) && plaus(d[i + 4])) c++;
      if (!best || c > best.c) best = { c, d };
    }
  }
  if (!best || best.c < 10) return null;
  const d = best.d, n = d.length;
  // أطول تتابع بخطوة 4
  let bs = -1, be = -1, cs = -1, prev = -10;
  for (let i = 0; i + 4 < n; i++) {
    if (plaus(d[i]) && plaus(d[i + 1]) && plaus(d[i + 4])) {
      if (i - prev === 4) { /* continue run */ } else cs = i;
      prev = i; if (i - cs > be - bs) { bs = cs; be = i; }
    }
  }
  let st = bs, en = be + 4;
  const near = (i, j) => isFinite(d[i]) && isFinite(d[i + 1]) && Math.abs(d[i] - d[j]) < 5000 && Math.abs(d[i + 1] - d[j + 1]) < 5000;
  while (st - 4 >= 0 && near(st - 4, st)) st -= 4;
  while (en + 5 < n && near(en + 4, en)) en += 4;
  const pts = [];
  for (let i = st; i <= en; i += 4) if (isFinite(d[i + 2])) pts.push([d[i], d[i + 1], d[i + 2]]);
  return pts;
}

// حجم الجزء الموجب من دالة خطية على مثلث (ردم) — والسالب بنفس الدالة على -z
function posVol(A, z1, z2, z3) {
  const z = [z1, z2, z3].sort((p, q) => p - q); const [a, b, c] = z, tot = A * (a + b + c) / 3;
  if (a >= 0) return tot;
  if (b >= 0) return tot - A * a * a * a / ((a - b) * (a - c)) / 3;
  if (c > 0) return A * c * c * c / ((c - a) * (c - b)) / 3;
  return 0;
}

function volumeOf(pts, maxEdge = 30) {
  const ox = pts[0][0], oy = pts[0][1];
  const seen = new Set(), P = [];
  for (const p of pts) { const k = Math.round(p[0] * 1e4) + ',' + Math.round(p[1] * 1e4); if (seen.has(k)) continue; seen.add(k); P.push(p); }
  const co = new Float64Array(P.length * 2); P.forEach((p, i) => { co[2 * i] = p[0] - ox; co[2 * i + 1] = p[1] - oy; });
  const dl = new Delaunator(co), t = dl.triangles;
  let area = 0, fill = 0, cut = 0; const keep = [];
  for (let i = 0; i < t.length; i += 3) {
    const a = P[t[i]], b = P[t[i + 1]], c = P[t[i + 2]];
    const L = Math.max(Math.hypot(a[0] - b[0], a[1] - b[1]), Math.hypot(b[0] - c[0], b[1] - c[1]), Math.hypot(c[0] - a[0], c[1] - a[1]));
    if (L > maxEdge) continue;
    const A = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
    area += A; fill += posVol(A, a[2], b[2], c[2]); cut += posVol(A, -a[2], -b[2], -c[2]);
    keep.push(t[i], t[i + 1], t[i + 2]);
  }
  return { area, fill, cut, P, tris: keep };
}

// json: ناتج dwgread -O JSON (نص)
// اسم السطح زي ما هو في Civil (Prospector): نص UTF-16 قبل الـ Description في آخر بيانات السطح
function tinName(hex) {
  try {
    const nb = Math.min(hex.length >> 1, 6000), b = Buffer.from(hex.slice(hex.length - nb * 2), 'hex'), N = b.length * 8;
    const rd = (bit, n) => { let v = 0; for (let i = 0; i < n; i++) { const B = bit + i; v = v * 2 + ((b[B >> 3] >> (7 - (B & 7))) & 1); } return v; };
    const c16 = (bit) => rd(bit + 8, 8) * 256 + rd(bit, 8), ok = (c) => (c >= 32 && c < 127) || (c >= 0x600 && c <= 0x6ff);
    const all = [];
    for (let p = 0; p < N - 26; p++) {
      if (rd(p, 2) !== 1) continue; const L = rd(p + 2, 8), st = p + 10; // طول النص (bitshort)
      if (L < 1 || st + L * 16 > N) continue;
      let t = '', good = true; for (let k = 0; k < L; k++) { const c = c16(st + k * 16); if (!ok(c)) { good = false; break; } t += String.fromCharCode(c); }
      if (good && /[A-Za-z0-9\u0621-\u064a]/.test(t)) all.push({ a: p, e: st + L * 16, t });
    }
    const junk = (t) => /[\\:@]|\.(xml|txt|csv)$/i.test(t) || /- Datum$/.test(t);
    const d = all.filter((x) => x.t === 'Description').pop();
    if (d) { const n = all.filter((x) => x.e === d.a && !junk(x.t)).pop(); if (n) return n.t.trim(); }
    const top = all.filter((x) => !junk(x.t) && x.t.length >= 2 && !all.some((y) => y !== x && y.a < x.a && y.e >= x.e));
    const last = top.pop(); return last ? last.t.trim() : null;
  } catch (e) { return null; }
}
function surfaces(src) {
  // src: ناتج scanDwgJson أو JSON كامل من dwgread
  let list;
  if (src && src.tins) list = src.tins.map((o) => ({ handle: o.handle, layer: null, bits: o.bits }));
  else { const J = typeof src === 'string' ? JSON.parse(src) : src; const cls = {}; (J.CLASSES || []).forEach((c) => { cls[c.number] = c.dxfname; });
    list = (J.OBJECTS || []).filter((o) => o.entity === 'UNKNOWN_ENT' && /TIN_SURFACE|VOLUME_SURFACE/i.test(cls[o.type] || '') && o.unknown_bits).map((o) => ({ handle: Array.isArray(o.handle) ? o.handle[2] : o.handle, layer: Array.isArray(o.layer) ? o.layer[2] : null, bits: o.unknown_bits })); }
  const out = [];
  for (const o of list) {
    let t = null; try { t = decodeTin(o.bits); } catch (e) { t = null; }
    if (t && t.T && t.T.length) {
      // المثلثات الظاهرة بس (اللي Civil حاسبها) — نفس أرقام Volume Dashboard
      const used = new Set(); t.T.forEach((tr) => tr.forEach((i) => used.add(i)));
      const zs = [...used].map((i) => t.V[i][2]).sort((a, b) => a - b), med = zs[zs.length >> 1];
      const s = { handle: o.handle, layer: o.layer, name: tinName(o.bits), points: used.size, zmin: zs[0], zmax: zs[zs.length - 1], tin: t, exact: true };
      s.volume = Math.abs(med) < 15 && zs[0] < 0 && zs[zs.length - 1] > 0 && zs.filter((z) => Math.abs(z) < 30).length > zs.length * 0.9;
      const v = tinVolume(t); s.area = v.area;
      if (s.volume) Object.assign(s, { fill: v.fill, cut: v.cut, _v: { P: t.V, tris: flat3(t.T) } });
      out.push(s); continue;
    }
    // احتياطي: النقط بس (الطريقة القديمة)
    const pts = decodePoints(o.bits); if (!pts || pts.length < 10) continue;
    const zs = pts.map((p) => p[2]).sort((a, b) => a - b), med = zs[zs.length >> 1];
    const s = { handle: o.handle, layer: o.layer, name: tinName(o.bits), points: pts.length, zmin: zs[0], zmax: zs[zs.length - 1] };
    const small = pts.filter((p) => Math.abs(p[2]) < 30);
    s.volume = Math.abs(med) < 15 && small.length > pts.length * 0.9 && zs[0] < 0 && zs[zs.length - 1] > 0;
    if (s.volume) { const v = volumeOf(small); Object.assign(s, { area: v.area, fill: v.fill, cut: v.cut, points: v.P.length, _v: v }); }
    out.push(s);
  }
  return out;
}



const flat3 = (T) => { const o = new Int32Array(T.length * 3); for (let i = 0; i < T.length; i++) { o[3 * i] = T[i][0]; o[3 * i + 1] = T[i][1]; o[3 * i + 2] = T[i][2]; } return o; };
// ===== قراءة مثلثات سطح Civil 3D بالظبط (النقط + المثلثات + المخفي منها) =====
function decodeTin(hex) {
  const n8 = hex.length >> 1, raw = new Uint8Array(n8); for (let i = 0; i < n8; i++) raw[i] = parseInt(hex.substr(i * 2, 2), 16);
  const plaus = (v) => isFinite(v) && Math.abs(v) > 1e3 && Math.abs(v) < 1e8;
  // bit-level reader
  const byteAt = (bp) => { const i = bp >> 3, s = bp & 7; return s ? ((raw[i] << s) | (raw[i + 1] >> (8 - s))) & 255 : raw[i]; };
  const tmp = new DataView(new ArrayBuffer(8));
  const f64 = (bp) => { for (let k = 0; k < 8; k++) tmp.setUint8(k, byteAt(bp + 8 * k)); return tmp.getFloat64(0, true); };
  const i32 = (bp) => { for (let k = 0; k < 4; k++) tmp.setUint8(k, byteAt(bp + 8 * k)); return tmp.getInt32(0, true); };
  const NB = n8 * 8 - 64;
  // 1) find vertex block: records of 32 bytes (x,y,z,int,int); search best bit offset in first part
  let best = null;
  for (let s = 0; s < 8; s++) for (let a = 0; a < 32; a++) {
    // quick scan: count plausible x,y at stride 32 bytes starting at byte a
    let c = 0, first = -1, run = 0, bestRun = 0, bestFirst = -1;
    for (let bp = a * 8 + s; bp + 256 < NB && c < 400000; bp += 256) {
      if (plaus(f64(bp)) && plaus(f64(bp + 64))) { if (run === 0) first = bp; run++; if (run > bestRun) { bestRun = run; bestFirst = first; } } else run = 0;
      c++; if (c > 2000 && bestRun < 10) break;
    }
    if (!best || bestRun > best.n) best = { n: bestRun, bp: bestFirst };
  }
  if (!best || best.n < 3) return null;
  const V = []; for (let i = 0, bp = best.bp; i < best.n; i++, bp += 256) V.push([f64(bp), f64(bp + 64), f64(bp + 128)]);
  // the run may stop one short if the last record is partial (x,y,z only) — include it if x,y plausible
  { const bp = best.bp + best.n * 256; if (plaus(f64(bp)) && plaus(f64(bp + 64))) V.push([f64(bp), f64(bp + 64), f64(bp + 128)]); }
  const NV = V.length, vend = best.bp + NV * 256;
  // 2) find triangle block: count then records of 8 int32 (v1 v2 v3 n1 n2 n3 flag -1)
  const okRec = (bp, C) => { const v1 = i32(bp), v2 = i32(bp + 32), v3 = i32(bp + 64), e = i32(bp + 224); if (e !== -1) return false; if (v1 < 0 || v2 < 0 || v3 < 0 || v1 >= NV || v2 >= NV || v3 >= NV) return false; for (let k = 3; k < 6; k++) { const nb = i32(bp + 32 * k); if (nb < -1 || nb >= C) return false; } return true; };
  let tb = -1, C = 0;
  for (let bp = vend - 512; bp < vend + 4096 && tb < 0; bp++) { const c = i32(bp); if (c < 1 || c > 50e6) continue; let ok = true; for (let k = 0; k < 20 && ok; k++) ok = okRec(bp + 32 + k * 256, c); if (ok) { tb = bp + 32; C = c; } }
  if (tb < 0) return { V, T: null };
  const T = []; let hid = 0;
  for (let i = 0; i < C; i++) { const bp = tb + i * 256; if (bp + 256 > NB) break; const f = i32(bp + 192); if (f & 1) { hid++; continue; } T.push([i32(bp), i32(bp + 32), i32(bp + 64)]); }
  return { V, T, C, hid };
}
function posVol2(A, z1, z2, z3) { const z = [z1, z2, z3].sort((p, q) => p - q); const [a, b, c] = z, tot = A * (a + b + c) / 3; if (a >= 0) return tot; if (b >= 0) return tot - A * a * a * a / ((a - b) * (a - c)) / 3; if (c > 0) return A * c * c * c / ((c - a) * (c - b)) / 3; return 0; }
function tinVolume(t) { let area = 0, fill = 0, cut = 0; for (const [i, j, k] of t.T) { const a = t.V[i], b = t.V[j], c = t.V[k]; const A = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2; area += A; fill += posVol2(A, a[2], b[2], c[2]); cut += posVol2(A, -a[2], -b[2], -c[2]); } return { area, fill, cut }; }

// ===== حجم Surface to Surface بالظبط: تقاطع مثلثات السطحين =====
function planes(t) { return t.T.map(([i, j, k]) => { const a = t.V[i], b = t.V[j], c = t.V[k]; const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]; const nz = ux * vy - uy * vx; if (Math.abs(nz) < 1e-12) return null; const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz; // z = a.z - (nx (x-ax) + ny (y-ay))/nz
    return { p: [a, b, c], ax: a[0], ay: a[1], az: a[2], gx: -nx / nz, gy: -ny / nz, z0: Math.min(a[2], b[2], c[2]), z1: Math.max(a[2], b[2], c[2]), x0: Math.min(a[0], b[0], c[0]), x1: Math.max(a[0], b[0], c[0]), y0: Math.min(a[1], b[1], c[1]), y1: Math.max(a[1], b[1], c[1]) }; }).filter(Boolean); }
const zAt = (P, x, y) => { const z = P.az + P.gx * (x - P.ax) + P.gy * (y - P.ay); return Math.min(P.z1, Math.max(P.z0, z)); };
function clip(poly, a, b) { // keep left side of edge a->b (CCW triangles)
  const out = []; const side = (p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length], sp = side(p), sq = side(q);
    if (sp >= 0) out.push(p); if ((sp >= 0) !== (sq >= 0)) { const t = sp / (sp - sq); out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]); } }
  return out; }
const ccw = (p) => { const [a, b, c] = p; return ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) > 0 ? p : [a, c, b]; };
const polyArea = (P) => { let s = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; s += p[0] * q[1] - q[0] * p[1]; } return s / 2; };
function integ(poly, d) { // ∫d (linear) over polygon = area * d(centroid)
  if (poly.length < 3) return 0; const A = polyArea(poly); if (Math.abs(A) < 1e-12) return 0;
  let cx = 0, cy = 0; for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length], f = p[0] * q[1] - q[0] * p[1]; cx += (p[0] + q[0]) * f; cy += (p[1] + q[1]) * f; }
  cx /= 6 * A; cy /= 6 * A; return Math.abs(A) * d(cx, cy); }
function halfPos(poly, d) { const out = []; for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length], dp = d(p[0], p[1]), dq = d(q[0], q[1]); if (dp >= 0) out.push(p); if ((dp >= 0) !== (dq >= 0)) { const t = dp / (dp - dq); out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]); } } return out; }
function s2s(A0, B0) {
  // local coordinates (precision) — shift both surfaces by the same origin
  const ox = A0.V[0][0], oy = A0.V[0][1], sh = (t) => ({ T: t.T, V: t.V.map((v) => [v[0] - ox, v[1] - oy, v[2]]) });
  const A = sh(A0), B = sh(B0);
  const PA = planes(A), PB = planes(B);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; PA.forEach((p) => { x0 = Math.min(x0, p.x0); y0 = Math.min(y0, p.y0); x1 = Math.max(x1, p.x1); y1 = Math.max(y1, p.y1); });
  const cs = Math.max(1, Math.sqrt((x1 - x0) * (y1 - y0) / Math.max(1, PA.length)) * 2), G = new Map(), key = (i, j) => i * 1e6 + j;
  PA.forEach((p, n) => { for (let i = Math.floor((p.x0 - x0) / cs); i <= Math.floor((p.x1 - x0) / cs); i++) for (let j = Math.floor((p.y0 - y0) / cs); j <= Math.floor((p.y1 - y0) / cs); j++) { const k = key(i, j); let a = G.get(k); if (!a) G.set(k, a = []); a.push(n); } });
  let area = 0, fill = 0, cut = 0, fillA = 0, cutA = 0; const seen = new Int32Array(PA.length).fill(-1);
  PB.forEach((pb, nb) => {
    const tb = ccw(pb.p.map((v) => [v[0], v[1]]));
    for (let i = Math.floor((pb.x0 - x0) / cs); i <= Math.floor((pb.x1 - x0) / cs); i++) for (let j = Math.floor((pb.y0 - y0) / cs); j <= Math.floor((pb.y1 - y0) / cs); j++) {
      const a = G.get(key(i, j)); if (!a) continue;
      for (const na of a) { if (seen[na] === nb) continue; seen[na] = nb; const pa = PA[na]; if (pa.x1 < pb.x0 || pa.x0 > pb.x1 || pa.y1 < pb.y0 || pa.y0 > pb.y1) continue;
        const ta = ccw(pa.p.map((v) => [v[0], v[1]])); let poly = tb; for (let e = 0; e < 3 && poly.length; e++) poly = clip(poly, ta[e], ta[(e + 1) % 3]);
        if (poly.length < 3) continue; const ar = Math.abs(polyArea(poly)); if (ar < 1e-9) continue; area += ar;
        const d = (x, y) => zAt(pb, x, y) - zAt(pa, x, y), nd = (x, y) => -d(x, y);
        const hp = halfPos(poly, d), hn = halfPos(poly, nd);
        fill += integ(hp, d); cut += integ(hn, nd);
        const ap = halfPos(poly, (x, y) => d(x, y) - 0.005), an = halfPos(poly, (x, y) => nd(x, y) - 0.005); // المسطح بس اللي فيه فرق فعلي (> 5 مم)
        if (ap.length >= 3) fillA += Math.abs(polyArea(ap)); if (an.length >= 3) cutA += Math.abs(polyArea(an)); }
    }
  });
  return { area, fill, cut, fillA, cutA }; // fillA/cutA: المسطح (في المسقط) اللي فيه ردم / حفر
}

// قراءة خفيفة لناتج dwgread -O JSON من غير JSON.parse للملف كله (اللوح الكبيرة ممكن تبقى مئات الميجا)
function scanDwgJson(text) {
  const out = { classes: {}, tins: [], counts: {}, sls: [] };
  const ci = text.indexOf('"CLASSES": ['), oi = text.indexOf('"OBJECTS": [');
  if (ci >= 0 && oi > ci) { try { const seg = text.slice(ci + 11, text.lastIndexOf(']', oi) + 1).replace(/(-?)\b(nan|inf)\b/gi, 'null'); JSON.parse(seg).forEach((c) => { out.classes[c.number] = c.dxfname; }); } catch (e) { /* */ } }
  const re = /"entity": "UNKNOWN_ENT",\s*"index": \d+,\s*"type": (\d+),\s*"handle": \[\d+,\d+,(\d+)\]/g; let m;
  while ((m = re.exec(text))) {
    const ty = +m[1], dn = out.classes[ty] || ''; if (/^AEC/.test(dn)) out.counts[dn] = (out.counts[dn] || 0) + 1;
    if (dn === 'AECC_SAMPLE_LINE') { const nx = text.indexOf('"entity":', m.index + 20), seg = text.slice(m.index, nx < 0 ? m.index + 65536 : nx), pm = /"preview": "([0-9A-F]+)"/.exec(seg); if (pm) out.sls.push({ handle: +m[2], pv: pm[1] }); continue; }
    if (!/TIN_SURFACE|VOLUME_SURFACE/i.test(dn)) continue;
    const ub = text.indexOf('"unknown_bits": "', m.index), nx = text.indexOf('"entity":', m.index + 20);
    if (ub < 0 || (nx >= 0 && ub > nx)) continue;
    const e = text.indexOf('"', ub + 17); out.tins.push({ handle: +m[2], cls: dn, bits: text.slice(ub + 17, e) }); re.lastIndex = e;
  }
  return out;
}

// نفس scanDwgJson بس على stdout بتاع dwgread مباشرة (من غير ما الـ JSON يتكتب على الديسك — في اللوح الكبيرة بيوصل لـ 900 ميجا)
function scanDwgStream(stream) {
  return new Promise((resolve, reject) => {
    const out = { classes: {}, tins: [], counts: {}, sls: [] };
    const K = Buffer.from('"entity": "UNKNOWN_ENT"'), UB = Buffer.from('"unknown_bits": "'), EN = Buffer.from('"entity":'), OB = Buffer.from('"OBJECTS": [');
    let phase = 0, buf = Buffer.alloc(0), cap = null; // cap = {handle, cls, parts: []}
    const head = [];
    const step = () => {
      for (;;) {
        if (cap) { const q = buf.indexOf(34); if (q < 0) { cap.parts.push(buf); buf = Buffer.alloc(0); return; } cap.parts.push(buf.subarray(0, q)); out.tins.push({ handle: cap.handle, cls: cap.cls, bits: Buffer.concat(cap.parts).toString('latin1') }); cap = null; buf = buf.subarray(q + 1); continue; }
        const p = buf.indexOf(K); if (p < 0) { buf = buf.subarray(Math.max(0, buf.length - K.length)); return; }
        if (buf.length < p + 220) { buf = buf.subarray(p); return; }
        const m = /"type": (\d+),\s*"handle": \[\d+,\d+,(\d+)\]/.exec(buf.subarray(p, p + 220).toString('latin1'));
        if (!m) { buf = buf.subarray(p + K.length); continue; }
        const dn = out.classes[+m[1]] || ''; if (/^AEC/.test(dn)) out.counts[dn] = (out.counts[dn] || 0) + 1;
        if (dn === 'AECC_SAMPLE_LINE') { // خط المقطع: الإطار بتاعه في الـ preview (proxy graphics) — صغير
          const nx = buf.indexOf(EN, p + K.length); if (nx < 0 && buf.length - p < 1 << 16) { buf = buf.subarray(p); return; }
          const seg = buf.subarray(p, nx < 0 ? Math.min(buf.length, p + (1 << 16)) : nx).toString('latin1'), pm = /"preview": "([0-9A-F]+)"/.exec(seg);
          if (pm) out.sls.push({ handle: +m[2], pv: pm[1] });
          buf = buf.subarray(p + K.length); continue;
        }
        if (!/TIN_SURFACE|VOLUME_SURFACE/i.test(dn)) { buf = buf.subarray(p + K.length); continue; }
        const ub = buf.indexOf(UB, p + K.length), nx = buf.indexOf(EN, p + K.length);
        if (nx >= 0 && (ub < 0 || ub > nx)) { buf = buf.subarray(nx); continue; }
        if (ub < 0) { buf = buf.subarray(p); return; } // لسه البيانات مكملتش
        cap = { handle: +m[2], cls: dn, parts: [] }; buf = buf.subarray(ub + UB.length);
      }
    };
    stream.on('data', (ch) => {
      if (phase === 0) {
        head.push(ch); const all = Buffer.concat(head); const oi = all.indexOf(OB); if (oi < 0) { if (all.length > 64 << 20) { head.length = 0; head.push(all.subarray(all.length - 1 << 20)); } else { head.length = 0; head.push(all); } return; }
        const ci = all.indexOf('"CLASSES": [');
        if (ci >= 0 && ci < oi) {
          const cs = all.subarray(ci + 11, all.lastIndexOf(']', oi) + 1).toString('latin1');
          try { JSON.parse(cs.replace(/(-?)\b(nan|inf)\b/gi, 'null')).forEach((c) => { out.classes[c.number] = c.dxfname; }); } catch (e) {
            // احتياطي: لو الـ JSON فيه حروف غريبة، نطلع رقم واسم كل كلاس بالـ regex
            const re = /"number":\s*(\d+)[\s\S]*?"dxfname":\s*"([^"]*)"/g; let m; while ((m = re.exec(cs))) out.classes[+m[1]] = m[2];
          }
        }
        phase = 1; head.length = 0; buf = all.subarray(oi); step(); return;
      }
      buf = buf.length ? Buffer.concat([buf, ch]) : ch; step();
    });
    stream.on('end', () => resolve(out));
    stream.on('error', reject);
  });
}


// ===== طريقة المقاطع (Average End Area) زي جدول كميات Civil: خطوط المقاطع (Sample Lines) من اللوحة =====
// كل خط مقطع: إطاره (bounding box) متخزن في الـ preview، والخط نفسه قطر الإطار العمودي على المحور
function slBox(hex) {
  const b = Buffer.from(hex, 'hex'); if (b.length < 16) return null; const n = b.readInt32LE(4); let i = 8;
  for (let k = 0; k < n && i + 8 <= b.length; k++) {
    const sz = b.readInt32LE(i), t = b.readInt32LE(i + 4); if (sz < 8) break;
    if (t === 6) { const c = b.readInt32LE(i + 8); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let j = 0; j < c; j++) { const o = i + 12 + 24 * j; if (o + 16 > b.length) break; const x = b.readDoubleLE(o), y = b.readDoubleLE(o + 8); if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (isFinite(x0) && x1 - x0 + y1 - y0 > 1) return { x0, y0, x1, y1 }; }
    i += sz;
  }
  return null;
}
function sampleLines(sls) {
  const L = (sls || []).map((o) => { const r = slBox(o.pv); return r && { h: o.handle, ...r, cx: (r.x0 + r.x1) / 2, cy: (r.y0 + r.y1) / 2 }; }).filter(Boolean).sort((a, b) => a.h - b.h);
  const ds = []; for (let i = 1; i < L.length; i++) ds.push(Math.hypot(L[i].cx - L[i - 1].cx, L[i].cy - L[i - 1].cy));
  const med = ds.length ? ds.slice().sort((a, b) => a - b)[ds.length >> 1] : 0, brk = Math.max(5 * med, 50);
  L.forEach((l, i) => {
    const a = L[i > 0 && ds[i - 1] < brk ? i - 1 : i], b = L[i < L.length - 1 && ds[i] < brk ? i + 1 : i], dx = b.cx - a.cx, dy = b.cy - a.cy;
    const c = (v) => Math.abs(v[0] * dx + v[1] * dy) / (Math.hypot(v[0], v[1]) || 1);
    l.P = c([l.x1 - l.x0, l.y1 - l.y0]) <= c([l.x1 - l.x0, l.y0 - l.y1]) ? [[l.x0, l.y0], [l.x1, l.y1]] : [[l.x0, l.y1], [l.x1, l.y0]];
    l.d = i > 0 && ds[i - 1] < brk ? ds[i - 1] : 0; // المسافة من المقطع اللي قبله (0 = بداية مجموعة جديدة)
  });
  return L;
}
function tinLookup(tin) {
  if (tin._zl) return tin._zl; const { V, T } = tin, G = new Map(), c = 10, key = (i, j) => i * 1e7 + j;
  T.forEach((t, n) => { const a = V[t[0]], b = V[t[1]], d = V[t[2]];
    for (let i = Math.floor(Math.min(a[0], b[0], d[0]) / c); i <= Math.floor(Math.max(a[0], b[0], d[0]) / c); i++) for (let j = Math.floor(Math.min(a[1], b[1], d[1]) / c); j <= Math.floor(Math.max(a[1], b[1], d[1]) / c); j++) { const k = key(i, j); let q = G.get(k); if (!q) G.set(k, q = []); q.push(n); } });
  return (tin._zl = (x, y) => { const q = G.get(key(Math.floor(x / c), Math.floor(y / c))); if (!q) return null;
    for (const n of q) { const t = T[n], a = V[t[0]], b = V[t[1]], d = V[t[2]], det = (b[1] - d[1]) * (a[0] - d[0]) + (d[0] - b[0]) * (a[1] - d[1]); if (!det) continue;
      const l1 = ((b[1] - d[1]) * (x - d[0]) + (d[0] - b[0]) * (y - d[1])) / det, l2 = ((d[1] - a[1]) * (x - d[0]) + (a[0] - d[0]) * (y - d[1])) / det, l3 = 1 - l1 - l2;
      if (l1 >= -1e-9 && l2 >= -1e-9 && l3 >= -1e-9) return l1 * a[2] + l2 * b[2] + l3 * d[2]; }
    return null; });
}
// حجم بين سطحين بالمقاطع: مساحة (B−A) الموجبة/السالبة في كل مقطع × متوسط المسافة
function aeaVolume(A, B, L) {
  const za = tinLookup(A), zb = tinLookup(B); let fill = 0, cut = 0, used = 0, pf = 0, pc = 0;
  for (const l of L) {
    const [p, q] = l.P, len = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.min(8000, Math.max(50, Math.ceil(len / 0.05))); let f = 0, c = 0;
    for (let k = 0; k < n; k++) { const t = (k + 0.5) / n, x = p[0] + t * (q[0] - p[0]), y = p[1] + t * (q[1] - p[1]), a = za(x, y); if (a == null) continue; const b = zb(x, y); if (b == null) continue; const d = b - a; if (d > 0) f += d; else c -= d; }
    f *= len / n; c *= len / n; if (f + c > 0) used++;
    if (l.d) { fill += (f + pf) / 2 * l.d; cut += (c + pc) / 2 * l.d; }
    pf = f; pc = c;
  }
  return { fill, cut, used };
}

// منسوب سطح عند نقط معيّنة بس (من غير فهرس للسطح كله — أخف في اللوح الكبيرة)
function zAtPoints(tin, pts, c = 10) {
  const out = new Array(pts.length).fill(null), M = new Map(), key = (i, j) => i * 1e7 + j;
  pts.forEach((q, n) => { const k = key(Math.floor(q[0] / c), Math.floor(q[1] / c)); const a = M.get(k); if (a) a.push(n); else M.set(k, [n]); });
  const { V, T } = tin;
  for (const t of T) { const a = V[t[0]], b = V[t[1]], d = V[t[2]];
    const i0 = Math.floor(Math.min(a[0], b[0], d[0]) / c), i1 = Math.floor(Math.max(a[0], b[0], d[0]) / c), j0 = Math.floor(Math.min(a[1], b[1], d[1]) / c), j1 = Math.floor(Math.max(a[1], b[1], d[1]) / c);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 400) continue;
    const det = (b[1] - d[1]) * (a[0] - d[0]) + (d[0] - b[0]) * (a[1] - d[1]); if (!det) continue;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const L = M.get(key(i, j)); if (!L) continue;
      for (const n of L) { if (out[n] != null) continue; const x = pts[n][0], y = pts[n][1];
        const l1 = ((b[1] - d[1]) * (x - d[0]) + (d[0] - b[0]) * (y - d[1])) / det, l2 = ((d[1] - a[1]) * (x - d[0]) + (a[0] - d[0]) * (y - d[1])) / det, l3 = 1 - l1 - l2;
        if (l1 >= -1e-9 && l2 >= -1e-9 && l3 >= -1e-9) out[n] = l1 * a[2] + l2 * b[2] + l3 * d[2]; } } }
  return out;
}
// سطح الفرق في Civil معمول بين أنهي سطحين؟ بنجرب كل سطحين: منسوب سطح الفرق لازم = (المقارنة − الأساس) في كل نقطة
// النتيجة: الأساس (Base = الأرض الطبيعية/الحالية) والمقارنة (Comparison = التصميم) بالظبط زي ما المصمم عاملهم
function volumeLinks(ss) {
  const T = ss.filter((s) => !s.volume && s.tin && s.tin.T && s.tin.T.length), links = [];
  if (T.length < 2) return links;
  for (const v of ss.filter((s) => s.volume)) {
    let P; if (v.tin && v.tin.T) { const u = new Set(); v.tin.T.forEach((t) => t.forEach((i) => u.add(i))); P = [...u].map((i) => v.tin.V[i]); } else P = (v._v && v._v.P) || [];
    if (P.length < 20) continue; const st = Math.max(1, Math.floor(P.length / 400)), pts = P.filter((_, k) => k % st === 0);
    const Z = new Map(); T.forEach((A) => { try { Z.set(A, zAtPoints(A.tin, pts)); } catch (e) { /* */ } });
    const ok = [];
    for (const A of T) for (const B of T) { if (A === B || !Z.has(A) || !Z.has(B)) continue; const za = Z.get(A), zb = Z.get(B), r = [];
      pts.forEach((q, n) => { if (za[n] != null && zb[n] != null) r.push(Math.abs(q[2] - (zb[n] - za[n]))); });
      if (r.length < 0.6 * pts.length) continue; r.sort((x, y) => x - y);
      if (r[r.length >> 1] < 0.01 && r[Math.floor(r.length * 0.9)] < 0.05) ok.push({ A, B, cov: r.length / pts.length }); }
    if (!ok.length) continue;
    ok.sort((x, y) => (y.cov - x.cov > 0.02 ? 1 : x.cov - y.cov > 0.02 ? -1 : (x.A.area + x.B.area) - (y.A.area + y.B.area)));
    // لو أكتر من أساس بيدي نفس الرقم (سطحين متطابقين في المكان ده، زي NGL و NGL بعد إزالة المخلفات) — الاتنين أرض
    const bases = [...new Set(ok.filter((o) => o.B === ok[0].B && ok[0].cov - o.cov <= 0.02).map((o) => o.A))].sort((x, y) => y.area - x.area);
    links.push({ vol: v, base: bases[0], bases, comp: ok[0].B });
  }
  return links;
}
// مجموعات للحصر: كل سطح فرق = مجموعة «surface» فيها الردم والحفر + شبكة ألوان للعرض
function surfaceGroups(src, origin) {
  const ss = surfaces(src), out = [], vols = ss.filter((s) => s.volume && s.exact), other = ss.length - vols.length; // سطح الفرق التقريبي (ماتقراش بالمثلثات الأصلية) مابيظهرش خالص
  const R = (q) => Math.round(q * 100) / 100;
  let links = []; try { links = volumeLinks(ss); } catch (e) { links = []; }
  const NG = new Set(links.flatMap((l) => l.bases.map((b) => b.handle))), lnk = (v) => links.find((l) => l.vol === v);
  let O = origin && isFinite(origin[0]) ? origin : null;
  // شبكة ألوان للعرض من المثلثات
  const grid = (P, t, d) => {
    const used = new Set(Array.from(t)); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    used.forEach((i) => { const p = P[i]; if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; });
    if (!O) O = [x0, y0]; const ox = O[0], oy = O[1];
    const cs = Math.max((x1 - x0), (y1 - y0)) / 160 || 1, nx = Math.ceil((x1 - x0) / cs) + 1, ny = Math.ceil((y1 - y0) / cs) + 1;
    const sw = new Float64Array(nx * ny), sz = new Float64Array(nx * ny);
    for (let i = 0; i < t.length; i += 3) {
      const a = P[t[i]], b = P[t[i + 1]], c = P[t[i + 2]];
      const A = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
      const k = Math.floor(((a[1] + b[1] + c[1]) / 3 - y0) / cs) * nx + Math.floor(((a[0] + b[0] + c[0]) / 3 - x0) / cs);
      sw[k] += A; sz[k] += A * (d ? d(a, b, c) : (a[2] + b[2] + c[2]) / 3);
    }
    const z = Array.from(sw, (w, k) => (w > 0 ? Math.round(sz[k] / w * 100) : null));
    return { ext: [R(x0 - ox), R(y0 - oy), R(x1 - ox), R(y1 - oy)], geom: [{ t: 'g', x0: R(x0 - ox), y0: R(y0 - oy), cs: +cs.toFixed(3), nx, ny, z }] };
  };
  vols.forEach((s, idx) => {
    const g = grid(s._v.P, s._v.tris), L = lnk(s);
    out.push({ ...(L ? { baseName: L.base.name || null, compName: L.comp.name || null, link: L.bases.map((b) => b.name || 'سطح').join(' أو ') + ' ← ' + (L.comp.name || 'سطح') } : {}),
      key: 'S|' + s.handle, kind: 'surface', layer: s.name ? 'سطح الفرق «' + s.name + '»' : vols.length > 1 ? 'سطح الفرق ' + (idx + 1) : 'سطح الفرق', name: s.name || null, handle: s.handle, color: 0, hex: '#f5b301', exact: !!s.exact,
      n: s.points, tris: s._v.tris.length / 3, area: +s.area.toFixed(3), fill: +s.fill.toFixed(3), cut: +s.cut.toFixed(3), length: 0, paint: 0,
      zmin: +s.zmin.toFixed(3), zmax: +s.zmax.toFixed(3), maxEdge: s.exact ? 0 : 30, items: [], ext: g.ext, geom: g.geom,
    });
  });
  // Surface to Surface: كل سطحين متداخلين (الأكبر = الأرض الطبيعية، الأصغر = التصميم)
  const tins = ss.filter((s) => !s.volume && s.exact && s.tin && s.tin.T.length).sort((a, b) => b.area - a.area);
  const pairs = [];
  for (let i = 0; i < tins.length; i++) for (let j = i + 1; j < tins.length; j++) {
    let A = tins[i], B = tins[j]; if (pairs.length >= 15) continue;
    // الأرض الطبيعية معروفة من سطوح الفرق اللي في اللوحة (الـ Base بتاعها) — مش لازم تكون أكبر سطح
    if (NG.has(B.handle) && !NG.has(A.handle)) [A, B] = [B, A]; // كل سطحين متداخلين (أرض طبيعية/حد طبقة/تصميم/قبل وبعد) if (A.zmax < B.zmin - 50 || B.zmax < A.zmin - 50) continue;
    let r; try { r = s2s(A.tin, B.tin); } catch (e) { continue; }
    if (r.area < 0.02 * B.area || r.area < 50 || r.fill + r.cut < 1) continue;
    pairs.push({ A, B, r, ia: tins.indexOf(A) + 1, ib: tins.indexOf(B) + 1 });
  }
  const lab = (s, n) => (s.name ? '«' + s.name + '»' : 'سطح ' + n) + ' (منسوب ' + s.zmin.toFixed(1) + '–' + s.zmax.toFixed(1) + '، ' + Math.round(s.area).toLocaleString('en') + ' م²)';
  // لو اللوحة فيها خطوط مقاطع: الكمية بطريقة المقاطع زي جدول Civil (والحجم المضبوط بين السطحين بيفضل للمقارنة)
  const SL = src && src.sls && src.sls.length >= 2 ? sampleLines(src.sls) : [];
  if (SL.length >= 2) pairs.forEach((pp) => { try { const v = aeaVolume(pp.A.tin, pp.B.tin, SL); if (v.used >= 2) pp.r = { ...pp.r, tinFill: pp.r.fill, tinCut: pp.r.cut, fill: v.fill, cut: v.cut, aea: v.used }; } catch (e) { /* */ } });
  pairs.forEach(({ A, B, r, ia, ib }) => {
    const BT = B.tin, t = flat3(BT.T);
    const g = grid(BT.V, t), L = links.find((l) => l.bases.includes(A) && l.comp === B);
    out.push({ ...(L ? { volName: L.vol.name || null, volExact: !!L.vol.exact } : {}), ...(NG.has(A.handle) ? { ngl: true } : {}),
      key: 'SS|' + A.handle + '|' + B.handle, kind: 'surface', src: 's2s', layer: A.name && B.name ? '«' + A.name + '» ← «' + B.name + '»' : 'سطح ' + ia + ' ← سطح ' + ib, baseName: A.name || null, compName: B.name || null, baseArea: +A.area.toFixed(3), compArea: +B.area.toFixed(3), base: lab(A, ia), comp: lab(B, ib), handle: B.handle, color: 0, hex: '#22c55e', exact: true,
      n: B.points, tris: BT.T.length, area: +r.area.toFixed(3), fill: +r.fill.toFixed(3), cut: +r.cut.toFixed(3), fillA: +(r.fillA || 0).toFixed(3), cutA: +(r.cutA || 0).toFixed(3), length: 0, paint: 0, ...(r.aea ? { aea: r.aea, tinFill: +r.tinFill.toFixed(3), tinCut: +r.tinCut.toFixed(3) } : {}),
      zmin: +B.zmin.toFixed(3), zmax: +B.zmax.toFixed(3), items: [], ext: g.ext, geom: g.geom,
    });
  });
  // كل سطح لوحده بمسطحه (زي سطح «مسطح التطهير») — بيانات بس، مش بيدخل في حفر/ردم
  tins.forEach((S0, i) => {
    const g = grid(S0.tin.V, flat3(S0.tin.T));
    out.push({ ...(NG.has(S0.handle) ? { ngl: true } : {}), key: 'ST|' + S0.handle, kind: 'surface', src: 'tin', layer: S0.name ? 'سطح «' + S0.name + '»' : 'سطح ' + (i + 1), name: S0.name || null, handle: S0.handle,
      n: S0.points, tris: S0.tin.T.length, area: +S0.area.toFixed(3), fill: 0, cut: 0, length: 0, paint: 0, zmin: +S0.zmin.toFixed(3), zmax: +S0.zmax.toFixed(3), items: [], ext: g.ext, geom: g.geom });
  });
  return { groups: out, other, tins: tins.length };
}

// عدد عناصر Civil 3D حسب النوع (محاور، كوريدور، قطاعات، سطوح ...)
function civilCounts(J) {
  if (J && J.counts) return J.counts;
  const cls = {}; (J.CLASSES || []).forEach((c) => { cls[c.number] = c.dxfname; });
  const n = {}; for (const o of J.OBJECTS || []) { const k = cls[o.type]; if (o.entity === 'UNKNOWN_ENT' && k && /^AEC/.test(k)) n[k] = (n[k] || 0) + 1; }
  return n;
}

module.exports = { volumeLinks, zAtPoints, civilCounts, surfaces, surfaceGroups, decodePoints, volumeOf, decodeTin, tinVolume, s2s, scanDwgJson, scanDwgStream, tinName, tinLookup };
