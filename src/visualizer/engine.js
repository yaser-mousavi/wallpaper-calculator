// موتور نمایش کاغذ دیواری روی دیوار: همه‌چیز روی آرایه‌های ساده (بدون DOM) تا قابل تست باشد.
// تصویر = { width, height, data: Uint8ClampedArray RGBA }

const SRGB_TO_LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LIN[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
const LUT_N = 4096;
const LIN_TO_SRGB = new Uint8ClampedArray(LUT_N + 1);
for (let i = 0; i <= LUT_N; i++) {
  const c = i / LUT_N;
  LIN_TO_SRGB[i] = Math.round((c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055) * 255);
}
const toSrgb8 = (lin) => LIN_TO_SRGB[lin <= 0 ? 0 : lin >= 1 ? LUT_N : (lin * LUT_N + 0.5) | 0];

// ---------- هندسه ----------
function solveHomography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i], { x: X, y: Y } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -X * x, -X * y]); b.push(X);
    A.push([0, 0, 0, x, y, 1, -Y * x, -Y * y]); b.push(Y);
  }
  const n = 8;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    if (Math.abs(A[p][i]) < 1e-12) return null;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) {
      const f = A[r][i] / A[i][i];
      for (let c = i; c < n; c++) A[r][c] -= f * A[i][c];
      b[r] -= f * b[i];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c];
    x[i] = s / A[i][i];
  }
  return x;
}

export const planeRect = (W, H) => [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
// تبدیل «پیکسل عکس ← سانتی‌متر روی دیوار»
export const imageToPlane = (quad, W, H) => solveHomography(quad, planeRect(W, H));
export const planeToImage = (quad, W, H) => solveHomography(planeRect(W, H), quad);

export function isConvexQuad(q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-6) return false;
    const s = cross > 0 ? 1 : -1;
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
}

// ---------- بافت (کاغذ دیواری): هرم میپ در فضای خطی ----------
export function buildMips(img, maxSide = 1024) {
  let { width: w, height: h } = img;
  let cur = new Float32Array(w * h * 3);
  for (let i = 0, j = 0; i < w * h; i++, j += 3) {
    cur[j] = SRGB_TO_LIN[img.data[i * 4]]; cur[j + 1] = SRGB_TO_LIN[img.data[i * 4 + 1]]; cur[j + 2] = SRGB_TO_LIN[img.data[i * 4 + 2]];
  }
  const halve = (src, sw, sh) => {
    const nw = Math.max(1, sw >> 1), nh = Math.max(1, sh >> 1), dst = new Float32Array(nw * nh * 3);
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
      const x0 = Math.min(sw - 1, 2 * x), x1 = Math.min(sw - 1, 2 * x + 1), y0 = Math.min(sh - 1, 2 * y), y1 = Math.min(sh - 1, 2 * y + 1);
      for (let c = 0; c < 3; c++)
        dst[(y * nw + x) * 3 + c] = (src[(y0 * sw + x0) * 3 + c] + src[(y0 * sw + x1) * 3 + c] + src[(y1 * sw + x0) * 3 + c] + src[(y1 * sw + x1) * 3 + c]) / 4;
    }
    return { w: nw, h: nh, data: dst };
  };
  while (Math.max(w, h) > maxSide) { const r = halve(cur, w, h); cur = r.data; w = r.w; h = r.h; }
  const levels = [{ w, h, data: cur }];
  while (levels[levels.length - 1].w > 1 || levels[levels.length - 1].h > 1) {
    const l = levels[levels.length - 1];
    levels.push(halve(l.data, l.w, l.h));
  }
  return { levels, aspect: h / w };
}

function sampleLevel(level, tx, ty, wrap, out) {
  const { w, h, data } = level;
  const fx = tx - 0.5, fy = ty - 0.5;
  let x0 = Math.floor(fx), y0 = Math.floor(fy);
  const ax = fx - x0, ay = fy - y0;
  let x1 = x0 + 1, y1 = y0 + 1;
  if (wrap) { x0 = ((x0 % w) + w) % w; x1 = ((x1 % w) + w) % w; y0 = ((y0 % h) + h) % h; y1 = ((y1 % h) + h) % h; }
  else { x0 = x0 < 0 ? 0 : x0 >= w ? w - 1 : x0; x1 = x1 < 0 ? 0 : x1 >= w ? w - 1 : x1; y0 = y0 < 0 ? 0 : y0 >= h ? h - 1 : y0; y1 = y1 < 0 ? 0 : y1 >= h ? h - 1 : y1; }
  const i00 = (y0 * w + x0) * 3, i10 = (y0 * w + x1) * 3, i01 = (y1 * w + x0) * 3, i11 = (y1 * w + x1) * 3;
  const w00 = (1 - ax) * (1 - ay), w10 = ax * (1 - ay), w01 = (1 - ax) * ay, w11 = ax * ay;
  out[0] = data[i00] * w00 + data[i10] * w10 + data[i01] * w01 + data[i11] * w11;
  out[1] = data[i00 + 1] * w00 + data[i10 + 1] * w10 + data[i01 + 1] * w01 + data[i11 + 1] * w11;
  out[2] = data[i00 + 2] * w00 + data[i10 + 2] * w10 + data[i01 + 2] * w01 + data[i11 + 2] * w11;
}

// ---------- محو کردن سریع ----------
function boxBlurPass(src, dst, w, h, r, horizontal) {
  const inv = 1 / (2 * r + 1);
  const len = horizontal ? w : h, lines = horizontal ? h : w, stride = horizontal ? 1 : w, lineStride = horizontal ? w : 1;
  for (let l = 0; l < lines; l++) {
    const base = l * lineStride;
    let sum = 0;
    for (let k = 0; k <= r && k < len; k++) sum += src[base + k * stride];
    for (let k = 0; k < len; k++) {
      dst[base + k * stride] = sum * inv;
      const add = k + r + 1, sub = k - r;
      if (add < len) sum += src[base + add * stride];
      if (sub >= 0) sum -= src[base + sub * stride];
    }
  }
}
export function blur(arr, w, h, r, passes = 3) {
  let a = arr, b = new Float32Array(arr.length);
  for (let p = 0; p < passes; p++) {
    boxBlurPass(a, b, w, h, r, true);
    boxBlurPass(b, a, w, h, r, false);
  }
  return a;
}

const median = (values) => { values.sort((a, b) => a - b); return values.length ? values[values.length >> 1] : 0; };

// جاروب نقاط داخل دیوار (u,v بر حسب سانتی‌متر)
function insideWall(inv, x, y, W, H, margin = 0) {
  const d = inv[6] * x + inv[7] * y + 1;
  if (d <= 0) return false;
  const u = (inv[0] * x + inv[1] * y + inv[2]) / d, v = (inv[3] * x + inv[4] * y + inv[5]) / d;
  const mu = margin * W, mv = margin * H;
  return u >= -mu && u <= W + mu && v >= -mv && v <= H + mv;
}

// ---------- نور و سایه: نسبت روشنایی محو‌شده‌ی دیوار به میانه‌ی آن (رنگ دیوار قدیمی بی‌اثر می‌شود) ----------
export function shadingMultiplier(room, inv, W, H, mask, strength) {
  const { width: w, height: h, data } = room, n = w * h;
  const Yv = new Float32Array(n), V = new Float32Array(n);
  let sr = 0, sg = 0, sb = 0, cnt = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!insideWall(inv, x + 0.5, y + 0.5, W, H) || (mask && mask[i] >= 128)) continue;
    const lr = SRGB_TO_LIN[data[i * 4]], lg = SRGB_TO_LIN[data[i * 4 + 1]], lb = SRGB_TO_LIN[data[i * 4 + 2]];
    Yv[i] = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
    V[i] = 1; sr += lr; sg += lg; sb += lb; cnt++;
  }
  const meanY = cnt ? (0.2126 * sr + 0.7152 * sg + 0.0722 * sb) / cnt : 0.5;
  const tint = cnt && meanY > 1e-4 ? [sr / cnt / meanY, sg / cnt / meanY, sb / cnt / meanY] : [1, 1, 1];
  const r = Math.max(6, Math.round(Math.max(w, h) * 0.03));
  const Yb = blur(Yv.slice(), w, h, r), Vb = blur(V.slice(), w, h, r);
  const samples = [];
  for (let i = 0; i < n; i += 7) if (Vb[i] > 0.05 && V[i]) samples.push(Yb[i] / Vb[i]);
  const med = median(samples) || 0.5;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = Vb[i] > 0.02 ? Yb[i] / Vb[i] : med;
    const ratio = Math.min(2, Math.max(0.35, s / med));
    out[i] = Math.min(1.35, Math.max(0.4, ratio ** strength));
  }
  return { mult: out, wallLuminance: med, tint };
}

// ---------- رندر اصلی ----------
export function renderWall(o) {
  const { room, quad, wallW, wallH, texture, tileWidthCm, tile = "repeat", offsetX = 0, offsetY = 0, mask = null, shading = 0.8, exposure = 1, lightMatch = 0, seams = null } = o;
  const { width: w, height: h, data } = room;
  const inv = imageToPlane(quad, wallW, wallH);
  const out = new Uint8ClampedArray(data);
  if (!inv) return { image: { width: w, height: h, data: out }, covered: 0 };

  const { mult, tint } = shadingMultiplier(room, inv, wallW, wallH, mask, shading);
  const tm = tint.map((t) => Math.max(0.2, t) ** lightMatch);
  const tn = 0.2126 * tm[0] + 0.7152 * tm[1] + 0.0722 * tm[2];
  const tr = tm[0] / tn, tg = tm[1] / tn, tb = tm[2] / tn;
  const lv = texture.levels, t0 = lv[0];
  const tileH = tileWidthCm * texture.aspect;
  const texPerCm = t0.w / tileWidthCm;
  const rgb = new Float32Array(3), rgb2 = new Float32Array(3);
  const mirror = tile === "mirror";
  let covered = 0;

  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const xc = x + 0.5, yc = y + 0.5;
    const d = inv[6] * xc + inv[7] * yc + 1;
    if (d <= 0) continue;
    const u = (inv[0] * xc + inv[1] * yc + inv[2]) / d, v = (inv[3] * xc + inv[4] * yc + inv[5]) / d;
    const dudx = (inv[0] - u * inv[6]) / d, dudy = (inv[1] - u * inv[7]) / d, dvdx = (inv[3] - v * inv[6]) / d, dvdy = (inv[4] - v * inv[7]) / d;
    const pixCm = Math.max(Math.abs(dudx), Math.abs(dudy), Math.abs(dvdx), Math.abs(dvdy), 1e-6);
    const edge = Math.min(u, wallW - u, v, wallH - v);
    const a = edge / pixCm + 0.5;
    if (a <= 0) continue;
    const cover = a >= 1 ? 1 : a;

    let s = (u - offsetX) / tileWidthCm, t = (v - offsetY) / tileH;
    if (mirror) {
      s = ((s % 2) + 2) % 2; if (s > 1) s = 2 - s;
      t = ((t % 2) + 2) % 2; if (t > 1) t = 2 - t;
    } else { s -= Math.floor(s); t -= Math.floor(t); }

    const lod = Math.max(0, Math.log2(pixCm * texPerCm));
    const li = Math.min(lv.length - 1, Math.floor(lod)), fl = lod - li;
    const L = lv[li];
    sampleLevel(L, s * L.w, t * L.h, !mirror, rgb);
    if (fl > 0.02 && li + 1 < lv.length) {
      const L2 = lv[li + 1];
      sampleLevel(L2, s * L2.w, t * L2.h, !mirror, rgb2);
      rgb[0] += (rgb2[0] - rgb[0]) * fl; rgb[1] += (rgb2[1] - rgb[1]) * fl; rgb[2] += (rgb2[2] - rgb[2]) * fl;
    }

    const i = y * w + x, p = i * 4;
    const k = mult[i] * exposure;
    let pr = rgb[0] * k * tr, pg = rgb[1] * k * tg, pb = rgb[2] * k * tb;

    if (seams && seams.rollWidthCm > 0) {
      const f = (((u - seams.startCm) / seams.rollWidthCm) % 1 + 1) % 1;
      const dist = Math.min(f, 1 - f) * seams.rollWidthCm;
      const line = Math.max(0, 1 - dist / (1.1 * pixCm)) * 0.22;
      pr *= 1 - line; pg *= 1 - line; pb *= 1 - line;
    }

    const protect = mask ? mask[i] / 255 : 0;
    const or = SRGB_TO_LIN[data[p]], og = SRGB_TO_LIN[data[p + 1]], ob = SRGB_TO_LIN[data[p + 2]];
    const m = cover * (1 - protect);
    out[p] = toSrgb8(or + (pr - or) * m);
    out[p + 1] = toSrgb8(og + (pg - og) * m);
    out[p + 2] = toSrgb8(ob + (pb - ob) * m);
    if (cover > 0.5) covered++;
  }
  return { image: { width: w, height: h, data: out }, covered };
}

// ---------- تشخیص خودکار وسایل جلوی دیوار ----------
// فقط چیزهایی که «خیلی تیره‌تر» یا «رنگشان فرق دارد» وسیله حساب می‌شوند؛ سایه و براقیِ خود دیوار نه.
export function autoMask(roomFull, quadFull, sensitivity = 50) {
  const f = Math.min(1, 640 / Math.max(roomFull.width, roomFull.height));
  const room = f < 1 ? downscale(roomFull, f) : roomFull;
  const quad = quadFull.map((p) => ({ x: p.x * (room.width / roomFull.width), y: p.y * (room.height / roomFull.height) }));
  const { width: w, height: h, data } = room, n = w * h;
  const inv = imageToPlane(quad, 1, 1);
  const inside = new Uint8Array(n);
  if (inv) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (insideWall(inv, x + 0.5, y + 0.5, 1, 1, 0.01)) inside[y * w + x] = 1;

  const Y = new Float32Array(n), cr = new Float32Array(n), cg = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = data[i * 4] + 1, g = data[i * 4 + 1] + 1, b = data[i * 4 + 2] + 1, sum = r + g + b;
    Y[i] = 0.299 * r + 0.587 * g + 0.114 * b; cr[i] = r / sum; cg[i] = g / sum;
  }
  const g = 1.6 - 1.2 * (sensitivity / 100);
  const Ld = 0.8 * g, Lb = 1.0 * g, Cc = 0.06 * g;

  const R = Math.max(6, Math.round(Math.max(w, h) * 0.06));
  const medianOf = (arr) => { const v = []; for (let i = 0; i < n; i += 3) if (inside[i]) v.push(arr[i]); return median(v); };
  const gY = medianOf(Y), gr = medianOf(cr), gg = medianOf(cg);
  const score = (bgY, bgr, bgg, i) => {
    const lr = Math.log(Y[i] / bgY);
    const dc = Math.hypot(cr[i] - bgr, cg[i] - bgg);
    return Math.max(-lr / Ld, lr / Lb, dc / Cc);
  };
  const globalScore = new Float32Array(n);
  for (let i = 0; i < n; i++) if (inside[i]) globalScore[i] = score(gY, gr, gg, i);
  let valid = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (inside[i] && globalScore[i] < 1.4) valid[i] = 1;

  const local = (valid) => {
    const mk = (arr) => { const a = new Float32Array(n); for (let i = 0; i < n; i++) if (valid[i]) a[i] = arr[i]; return blur(a, w, h, R); };
    const bY = mk(Y), br = mk(cr), bg = mk(cg), V = blur(Float32Array.from(valid), w, h, R);
    const sc = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (!inside[i]) continue;
      sc[i] = V[i] > 0.02 ? score(bY[i] / V[i], br[i] / V[i], bg[i] / V[i], i) : globalScore[i];
    }
    return sc;
  };
  let sc = local(valid);
  for (let i = 0; i < n; i++) if (valid[i] && sc[i] >= 1) valid[i] = 0;
  sc = local(valid);

  const m = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (inside[i] && sc[i] >= 1) m[i] = 1;

  const minSize = Math.max(20, Math.round(n * 0.0004));
  const seen = new Uint8Array(n), stack = new Int32Array(n);
  for (let s0 = 0; s0 < n; s0++) {
    if (!m[s0] || seen[s0]) continue;
    let top = 0; stack[top++] = s0; seen[s0] = 1;
    const comp = [];
    while (top) {
      const i = stack[--top]; comp.push(i);
      const x = i % w, y = (i / w) | 0;
      if (x > 0 && m[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; stack[top++] = i - 1; }
      if (x < w - 1 && m[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; stack[top++] = i + 1; }
      if (y > 0 && m[i - w] && !seen[i - w]) { seen[i - w] = 1; stack[top++] = i - w; }
      if (y < h - 1 && m[i + w] && !seen[i + w]) { seen[i + w] = 1; stack[top++] = i + w; }
    }
    if (comp.length < minSize) for (const i of comp) m[i] = 0;
  }
  const grown = blur(Float32Array.from(m), w, h, 2, 2);
  const small = new Uint8Array(n);
  for (let i = 0; i < n; i++) small[i] = inside[i] ? Math.round(Math.min(1, grown[i] * 2.4) * 255) : 0;
  return f < 1 ? upscaleMask(small, w, h, roomFull.width, roomFull.height) : small;
}

export function upscaleMask(mask, w, h, nw, nh) {
  const out = new Uint8Array(nw * nh);
  for (let y = 0; y < nh; y++) {
    const fy = Math.min(h - 1.001, Math.max(0, (y + 0.5) * h / nh - 0.5)), y0 = Math.floor(fy), ay = fy - y0;
    for (let x = 0; x < nw; x++) {
      const fx = Math.min(w - 1.001, Math.max(0, (x + 0.5) * w / nw - 0.5)), x0 = Math.floor(fx), ax = fx - x0;
      out[y * nw + x] = mask[y0 * w + x0] * (1 - ax) * (1 - ay) + mask[y0 * w + x0 + 1] * ax * (1 - ay) + mask[(y0 + 1) * w + x0] * (1 - ax) * ay + mask[(y0 + 1) * w + x0 + 1] * ax * ay;
    }
  }
  return out;
}

// ---------- صاف کردن نور و رنگِ عکس کاغذ (گرادیان و وینیت باعث خط درز در کاشی‌کاری می‌شوند) ----------
// برای هر کانال رنگ یک سطح درجه‌ی دو روی لگاریتم برازش و تقسیم می‌شود؛ الگوی ریز دست‌نخورده می‌ماند.
export function flattenTexture(img, amount = 1) {
  const { width: w, height: h, data } = img;
  const sw = Math.min(48, w), sh = Math.min(48, h);
  const low = [0, 1, 2].map(() => new Float64Array(sw * sh)), cnt = new Float64Array(sw * sh);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const j = Math.min(sh - 1, (y * sh / h) | 0) * sw + Math.min(sw - 1, (x * sw / w) | 0), i = (y * w + x) * 4;
    low[0][j] += data[i]; low[1][j] += data[i + 1]; low[2][j] += data[i + 2]; cnt[j]++;
  }
  const basis = (x, y) => [1, x, y, x * x, y * y, x * y];
  const A = Array.from({ length: 6 }, () => new Array(6).fill(0)), B = [0, 1, 2].map(() => new Array(6).fill(0));
  for (let j = 0; j < sw * sh; j++) {
    const x = ((j % sw) + 0.5) / sw - 0.5, y = (((j / sw) | 0) + 0.5) / sh - 0.5, f = basis(x, y), c = Math.max(1, cnt[j]);
    for (let r = 0; r < 6; r++) {
      for (let q = 0; q < 6; q++) A[r][q] += f[r] * f[q];
      for (let ch = 0; ch < 3; ch++) B[ch][r] += f[r] * Math.log(Math.max(1, low[ch][j] / c));
    }
  }
  // حذف گاوس با سه ستون سمت راست
  const M = A.map((row, r) => [...row, B[0][r], B[1][r], B[2][r]]);
  for (let i = 0; i < 6; i++) {
    let p = i; for (let r = i + 1; r < 6; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]];
    if (Math.abs(M[i][i]) < 1e-12) return img;
    for (let r = i + 1; r < 6; r++) { const f = M[r][i] / M[i][i]; for (let c = i; c < 9; c++) M[r][c] -= f * M[i][c]; }
  }
  const K = [0, 1, 2].map(() => new Array(6).fill(0));
  for (let ch = 0; ch < 3; ch++) for (let i = 5; i >= 0; i--) { let sum = M[i][6 + ch]; for (let c = i + 1; c < 6; c++) sum -= M[i][c] * K[ch][c]; K[ch][i] = sum / M[i][i]; }
  const out = new Uint8ClampedArray(data);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const f = basis((x + 0.5) / w - 0.5, (y + 0.5) / h - 0.5), i = (y * w + x) * 4;
    for (let ch = 0; ch < 3; ch++) {
      const k = K[ch], trend = k[1] * f[1] + k[2] * f[2] + k[3] * f[3] + k[4] * f[4] + k[5] * f[5];
      out[i + ch] = data[i + ch] * Math.min(2, Math.max(0.5, Math.exp(-trend))) ** amount;
    }
  }
  return { width: w, height: h, data: out };
}

// ---------- هماهنگ کردن نسبت چهارگوش با اندازه واقعی دیوار (دو گوشه‌ی بالا را بالا/پایین می‌برد) ----------
export function fitAspect(quad, W, H) {
  const [tl, tr, br, bl] = quad;
  const widthPx = (Math.hypot(tr.x - tl.x, tr.y - tl.y) + Math.hypot(br.x - bl.x, br.y - bl.y)) / 2;
  const targetH = (widthPx * H) / W;
  const move = (top, bottom) => {
    const dx = top.x - bottom.x, dy = top.y - bottom.y, len = Math.hypot(dx, dy) || 1;
    return { x: bottom.x + (dx / len) * targetH, y: bottom.y + (dy / len) * targetH };
  };
  return [move(tl, bl), move(tr, br), br, bl];
}

// ---------- ابزارهای تصویر ----------
export function downscale(img, factor) {
  if (factor >= 1) return img;
  const nw = Math.max(1, Math.round(img.width * factor)), nh = Math.max(1, Math.round(img.height * factor));
  const out = new Uint8ClampedArray(nw * nh * 4);
  for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
    const x0 = Math.floor(x / factor), x1 = Math.min(img.width, Math.max(x0 + 1, Math.floor((x + 1) / factor)));
    const y0 = Math.floor(y / factor), y1 = Math.min(img.height, Math.max(y0 + 1, Math.floor((y + 1) / factor)));
    let r = 0, g = 0, b = 0, c = 0;
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { const p = (yy * img.width + xx) * 4; r += img.data[p]; g += img.data[p + 1]; b += img.data[p + 2]; c++; }
    const o = (y * nw + x) * 4; out[o] = r / c; out[o + 1] = g / c; out[o + 2] = b / c; out[o + 3] = 255;
  }
  return { width: nw, height: nh, data: out };
}
export function downscaleMask(mask, w, h, nw, nh) {
  const out = new Uint8Array(nw * nh);
  for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) out[y * nw + x] = mask[Math.min(h - 1, Math.floor((y + 0.5) * h / nh)) * w + Math.min(w - 1, Math.floor((x + 0.5) * w / nw))];
  return out;
}
