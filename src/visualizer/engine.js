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
// Use a shorter repeat only when the overlapping content matches far
// better than unrelated shifts. Preserve the physical scale of the photo.
function repeatLength(data, size, lines, step, stride) {
  if (size < 128 || lines < 64) return size;
  const scores = [];
  let best = Infinity, length = size;
  for (let shift = Math.ceil(size * 0.3); shift < size * 0.8; shift++) {
    let error = 0;
    for (let u = 0; u < 20; u++) for (let v = 0; v < 24; v++) {
      const i = Math.floor((u + (v * 0.618) % 1) * (size - shift) / 20) * step
        + Math.floor((v + (u * 0.618) % 1) * lines / 24) * stride;
      const j = i + shift * step;
      for (let c = 0; c < 3; c++) error += Math.abs(data[i + c] - data[j + c]);
    }
    scores.push(error);
    if (error < best || (error === best && size % shift === 0)) { length = shift; best = error; }
  }
  const typical = median(scores);
  if (typical <= 1440 * 5 || best >= typical * 0.35 || size % length === 0) return size;
  // Validate off the sampling grid to avoid aliasing on fine stripes.
  let check = 0, count = 0;
  for (let x = 0; x < size - length; x += 3) for (let y = 0; y < lines; y += 5) {
    const i = x * step + y * stride;
    for (let c = 0; c < 3; c++) check += Math.abs(data[i + c] - data[i + c + length * step]);
    count += 3;
  }
  return check / count < typical / 1440 * 0.4 ? length : size;
}

export function buildMips(img, maxSide = 1024) {
  let w = repeatLength(img.data, img.width, img.height, 4, 4 * img.width);
  let h = repeatLength(img.data, img.height, img.width, 4 * img.width, 4);
  const repeatX = w / img.width, repeatY = h / img.height;
  let cur = new Float32Array(w * h * 3);
  for (let i = 0, j = 0; i < w * h; i++, j += 3) {
    const offset = (Math.floor(i / w) * img.width + i % w) * 4;
    for (let c = 0; c < 3; c++) cur[j + c] = SRGB_TO_LIN[img.data[offset + c]];
  }
  const halve = (src, sw, sh) => {
    const nw = Math.max(1, sw >> 1), nh = Math.max(1, sh >> 1), dst = new Float32Array(nw * nh * 3);
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
      // Odd levels must include their final row and column. Integrate the
      // source footprint instead of shifting the repeat at each level.
      const left = x * sw / nw, right = (x + 1) * sw / nw;
      const top = y * sh / nh, bottom = (y + 1) * sh / nh;
      const at = (y * nw + x) * 3;
      for (let j = Math.floor(top); j < bottom; j++) for (let i = Math.floor(left); i < right; i++) {
        const area = (Math.min(i + 1, right) - Math.max(i, left)) * (Math.min(j + 1, bottom) - Math.max(j, top));
        const weight = area / ((right - left) * (bottom - top));
        for (let c = 0; c < 3; c++) dst[at + c] += src[(j * sw + i) * 3 + c] * weight;
      }
    }
    return { w: nw, h: nh, data: dst };
  };
  while (Math.max(w, h) > maxSide) { const r = halve(cur, w, h); cur = r.data; w = r.w; h = r.h; }
  const levels = [{ w, h, data: cur }];
  while (levels[levels.length - 1].w > 1 || levels[levels.length - 1].h > 1) {
    const l = levels[levels.length - 1];
    levels.push(halve(l.data, l.w, l.h));
  }
  return { levels, aspect: img.height / img.width, repeatX, repeatY };
}

function sampleLevel(level, tx, ty, out) {
  const { w, h, data } = level;
  const fx = tx - 0.5, fy = ty - 0.5;
  let x0 = Math.floor(fx), y0 = Math.floor(fy);
  const ax = fx - x0, ay = fy - y0;
  let x1 = x0 + 1, y1 = y0 + 1;
  x0 = ((x0 % w) + w) % w; x1 = ((x1 % w) + w) % w; y0 = ((y0 % h) + h) % h; y1 = ((y1 % h) + h) % h;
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

function colorDistance(data, a, b) {
  const i = a * 4, j = b * 4;
  return Math.max(Math.abs(data[i] - data[j]), Math.abs(data[i + 1] - data[j + 1]), Math.abs(data[i + 2] - data[j + 2]));
}

// Follow wall-colored overshoot inward from each exposed mask edge. Stop at
// the first distinct object, even on thin legs. Without evidence of an edge
// leave the selection intact. Always read the original mask so different
// directions cannot progressively erode an object or change undo history.
export function refineMask(room, mask, detected = null) {
  const { width: w, height: h, data } = room;
  const result = mask.slice();
  const reach = Math.max(3, Math.round(Math.max(w, h) * 0.022));
  const trace = (start, step, available) => {
    const wall = start - step;
    if (colorDistance(data, wall, start) > 18) return;
    const limit = Math.min(available, reach);
    for (let d = 1, i = start + step; d <= limit && mask[i]; d++, i += step) {
      const contrast = colorDistance(data, wall, i);
      const jump = colorDistance(data, i - step, i);
      // A blurred edge may span two pixels. Keep the stronger side of
      // the transition and avoid jumping over a one-pixel feature.
      const next = i + step;
      const split = d < limit && mask[next] && jump >= 12 &&
        colorDistance(data, i - step, next) >= 38 &&
        colorDistance(data, wall, next) > contrast + 12;
      if ((contrast >= 32 && jump >= 21) || split) {
        const end = split && colorDistance(data, i, next) > jump ? d + 1 : d;
        for (let k = 0; k < end; k++) {
          const index = start + k * step;
          if (detected?.[index]) break;
          result[index] = 0;
        }
        return;
      }
      if (jump > 20 || contrast > 64) return;
    }
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!mask[i] || detected?.[i]) continue;
    // A diagonal can reach the object where both straight rays pass
    // through the excess selection around a corner.
    const left = x, right = w - x - 1, up = y, down = h - y - 1;
    const west = left && !mask[i - 1], east = right && !mask[i + 1];
    const north = up && !mask[i - w], south = down && !mask[i + w];
    if (west) trace(i, 1, right);
    if (east) trace(i, -1, left);
    if (north) trace(i, w, down);
    if (south) trace(i, -w, up);
    if (!result[i]) continue;
    if ((west || north) && left && up && !mask[i - w - 1]) trace(i, w + 1, Math.min(right, down));
    if ((east || north) && right && up && !mask[i - w + 1]) trace(i, w - 1, Math.min(left, down));
    if ((west || south) && left && down && !mask[i + w - 1]) trace(i, 1 - w, Math.min(right, up));
    if ((east || south) && right && down && !mask[i + w + 1]) trace(i, -w - 1, Math.min(left, up));
  }
  return result;
}

// ---------- رندر اصلی ----------
export function renderWall(o) {
  const { room, quad, wallW, wallH, texture, tileWidthCm, mask = null, shading = 0.8, exposure = 1, lightMatch = 0, seams = null } = o;
  const { width: w, height: h, data } = room;
  const inv = imageToPlane(quad, wallW, wallH);
  const out = new Uint8ClampedArray(data);
  if (!inv) return { image: { width: w, height: h, data: out }, covered: 0 };

  const { mult, tint } = shadingMultiplier(room, inv, wallW, wallH, mask, shading);
  const tm = tint.map((t) => Math.max(0.2, t) ** lightMatch);
  const tn = 0.2126 * tm[0] + 0.7152 * tm[1] + 0.0722 * tm[2];
  const tr = tm[0] / tn, tg = tm[1] / tn, tb = tm[2] / tn;
  const lv = texture.levels, t0 = lv[0];
  const tileW = tileWidthCm * (texture.repeatX ?? 1);
  const tileH = tileWidthCm * texture.aspect * (texture.repeatY ?? 1);
  const texPerCm = t0.w / tileW;
  const rgb = new Float32Array(3), rgb2 = new Float32Array(3);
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

    const i = y * w + x, p = i * 4;
    if (cover > 0.5) covered++;
    if (mask?.[i] === 255) continue;
    const s = u / tileW - Math.floor(u / tileW);
    const t = v / tileH - Math.floor(v / tileH);

    const lod = Math.max(0, Math.log2(pixCm * texPerCm));
    const li = Math.min(lv.length - 1, Math.floor(lod)), fl = lod - li;
    const L = lv[li];
    sampleLevel(L, s * L.w, t * L.h, rgb);
    if (fl > 0.02 && li + 1 < lv.length) {
      const L2 = lv[li + 1];
      sampleLevel(L2, s * L2.w, t * L2.h, rgb2);
      rgb[0] += (rgb2[0] - rgb[0]) * fl; rgb[1] += (rgb2[1] - rgb[1]) * fl; rgb[2] += (rgb2[2] - rgb[2]) * fl;
    }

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
  }
  return { image: { width: w, height: h, data: out }, covered };
}

// ---------- تشخیص خودکار وسایل جلوی دیوار ----------
// Repeated print can break a wall into hundreds of disconnected regions.
// Look for texture with the wall's chroma across many upper-wall patches.
// A single busy object or a set of vertical grooves is insufficient evidence.
function recoverPatternedWall({ w, h, data, gradients, inside, area, top, bottom, main, wall, steps, queue,
  regions, label, background }) {
  const size = 16, cols = Math.ceil(w / size), rows = Math.ceil(h / size);
  const patches = new Uint8Array(cols * rows), similar = new Uint8Array(w * h);
  const red = main.r - main.g, blue = main.b - main.g;
  const dark = main.g * 0.27, middle = (top + bottom) / 2;
  let textured = 0, dense = 0;
  for (let by = 0; by < rows; by++) for (let bx = 0; bx < cols; bx++) {
    let count = 0, matches = 0, edges = 0, horizontal = 0, vertical = 0;
    const right = Math.min(w, (bx + 1) * size), end = Math.min(h, (by + 1) * size);
    for (let y = by * size; y < end; y++) for (let x = bx * size; x < right; x++) {
      const i = y * w + x;
      if (!inside[i]) continue;
      count++;
      const g = data[4 * i + 1];
      if (g < dark || Math.abs(data[4 * i] - g - red) > 9 || Math.abs(data[4 * i + 2] - g - blue) > 9) continue;
      similar[i] = 1;
      matches++;
      if (gradients[i] <= 15) continue;
      edges++;
      if (colorDistance(data, i - 1, i + 1) > 15) horizontal++;
      if (colorDistance(data, i - w, i + w) > 15) vertical++;
    }
    if (count < size * size / 4 || matches < count * 0.86) continue;
    patches[by * cols + bx] = 1;
    if (by * size > top + 0.55 * (bottom - top) || edges < count * 0.09 ||
        Math.min(horizontal, vertical) < count * 0.035) continue;
    textured++;
    if (edges > count * 0.44) dense++;
  }
  if (textured < Math.max(6, area * 0.1 / (size * size))) return;

  // Sparse motifs have weaker edges than switches and frames. Dense print
  // under a spotlight can have very strong edges even on a flat surface.
  const densePrint = dense > textured * 0.1;
  function nearCorner(i) {
    let hits = 0;
    for (const step of steps) {
      for (let j = i + step, k = 1; k <= 12 && inside[j]; k++, j += step) {
        if (gradients[j] > 48) { hits++; break; }
      }
      if (hits >= 2) return true;
    }
    return false;
  }

  // A large smooth panel inside the print can be a chair or a door in
  // the same color. Do not reconnect it just because the hue matches.
  const panels = new Uint8Array(background.length);
  for (const region of regions) {
    if (background[region.id]) continue;
    // Print fades away from the light. Let a patch with compatible
    // brightness and texture reconnect through the same color checks.
    const sameSurface = Math.abs(region.g - main.g) < Math.max(16, 0.25 * main.g) &&
      Math.abs(region.texture - main.texture) < 1.8;
    if (!sameSurface) panels[region.id] = 1;
  }
  const allowed = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    if (!inside[i]) continue;
    const g = data[4 * i + 1];
    if (g < dark || panels[label[i]]) continue;
    if (!wall[i]) {
      if (!similar[i] || (densePrint && g < main.g * 0.82)) continue;
      const bx = Math.floor(x / size), cell = Math.floor(y / size) * cols + bx;
      if (!(patches[cell] || patches[cell - cols] || patches[cell + cols] ||
          (bx && patches[cell - 1]) || (bx + 1 < cols && patches[cell + 1]))) continue;
      if (!densePrint && (gradients[i] > 49 || nearCorner(i))) continue;
    }
    // A dark bezel can merge with the wall through a soft cast shadow.
    // Use relative contrast near black and reject a shift in shadow color.
    if (densePrint && g < main.g * 0.85) {
      if (gradients[i] > 0.25 * g + 2 || data[4 * i] - g > red + 6) continue;
      if (g < main.g * 0.66 && Math.abs(data[4 * i + 2] - g - blue) > 4) continue;
    }
    allowed[i] = 1;
  }

  // Start only on previously identified wall. Seal narrow leaks, flood
  // the connected print, then restore the one-pixel rim at object edges.
  const open = new Uint8Array(w * h);
  let head = 0, end = 0;
  for (let i = 0; i < open.length; i++) {
    if (!allowed[i]) continue;
    let solid = true;
    for (const step of steps) if (inside[i + step] && !allowed[i + step]) { solid = false; break; }
    if (!solid) continue;
    open[i] = 1;
    if (wall[i] && i < w * middle && data[4 * i + 1] > main.g * 0.83) queue[end++] = i;
  }
  if (end < area * 0.02) return;
  wall.fill(0);
  for (let j = 0; j < end; j++) wall[queue[j]] = 1;
  while (head < end) {
    const i = queue[head++];
    for (const step of steps) {
      const k = i + step;
      if (!open[k] || wall[k]) continue;
      wall[k] = 1;
      queue[end++] = k;
    }
  }
  const interior = end;
  for (let j = 0; j < interior; j++) for (const step of steps) {
    const k = queue[j] + step;
    if (!allowed[k] || wall[k]) continue;
    wall[k] = 1;
    queue[end++] = k;
  }

  // Finish within smooth shadows without crossing an object outline.
  head = 0;
  for (let pass = 0; pass < 5; pass++) {
    const stop = end;
    while (head < stop) {
      const i = queue[head++];
      for (const step of steps) {
        const k = i + step;
        if (wall[k] || !similar[k] || panels[label[k]] || data[4 * k + 1] < main.g * 0.38 ||
            colorDistance(data, i, k) > 7) continue;
        wall[k] = 1;
        queue[end++] = k;
      }
    }
  }
}

// A large, connected area of gradual color change is a better reference
// than mean color when a door or piece of furniture fills much of the quad.
// Work on a bounded grid and keep the original illumination model as a
// fallback for sparse edges and scenes without a clear background.
function connectedWall(room, quad, precision) {
  const scale = Math.min(1, 768 / Math.max(room.width, room.height));
  const { width: w, height: h, data } = downscale(room, scale);
  const inv = imageToPlane(quad, 1, 1);
  if (!inv || w < 8 || h < 8) return null;
  const n = w * h, sx = room.width / w, sy = room.height / h;
  const inside = new Uint8Array(n), blocked = new Uint8Array(n);
  const gradients = new Uint8Array(n);
  let red = 0, green = 0, blue = 0;
  let area = 0, edges = 0, top = h, bottom = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    if (!insideWall(inv, (x + 0.5) * sx, (y + 0.5) * sy, 1, 1, 0.004)) continue;
    const i = y * w + x;
    inside[i] = 1;
    area++;
    top = Math.min(top, y);
    bottom = y;
    const gradient = Math.max(colorDistance(data, i - 1, i + 1), colorDistance(data, i - w, i + w));
    if (gradient > 15) edges++;
    gradients[i] = gradient;
    if (gradient < 6) {
      red += data[4 * i]; green += data[4 * i + 1]; blue += data[4 * i + 2];
    }
  }
  if (area < 1024 || edges < area * 0.035) return null;
  // Saturated walls can cast strongly colored shadows. Estimate chroma
  // from smooth areas, so a colorful object cannot relax its own boundary.
  const chroma = (Math.max(red, green, blue) - Math.min(red, green, blue)) / Math.max(1, red + green + blue);
  const limit = 11 + 9 * (1 - precision) + Math.max(0, Math.min(7, (chroma - 0.08) * 400));
  for (let i = w + 1; i < n - w - 1; i++) {
    if (gradients[i] <= limit) continue;
    // Seal single-pixel gaps in soft boundaries before flood filling.
    blocked[i] = blocked[i - 1] = blocked[i + 1] = blocked[i - w] = blocked[i + w] = 1;
  }

  const label = new Int32Array(n), queue = new Int32Array(n), steps = [-1, 1, -w, w];
  const regions = [];
  let main = null, id = 0;
  for (let i = 0; i < n; i++) {
    if (!inside[i] || blocked[i] || label[i]) continue;
    let count = 1, r = 0, g = 0, b = 0, texture = 0, left = w, right = 0;
    queue[0] = i;
    label[i] = ++id;
    for (let k = 0; k < count; k++) {
      const j = queue[k], x = j % w;
      left = Math.min(left, x);
      right = Math.max(right, x);
      texture += gradients[j];
      r += data[4 * j]; g += data[4 * j + 1]; b += data[4 * j + 2];
      for (const next of steps) {
        const z = j + next;
        if (!inside[z] || label[z] || blocked[z] || colorDistance(data, j, z) >= limit + 3) continue;
        queue[count++] = z;
        label[z] = id;
      }
    }
    if (count < area * 0.01) continue;
    const region = { id, count, left, right, y: Math.floor(i / w), texture: texture / count,
      r: r / count, g: g / count, b: b / count };
    regions.push(region);
    if (!main || count > main.count) main = region;
  }
  if (!main || main.count < area * 0.12 || main.y > top + 0.45 * (bottom - top)) return null;

  // A column can split the wall. Accept a second upper section with similar
  // chromaticity, even when it receives more light than the main section.
  const background = new Uint8Array(id + 1);
  background[main.id] = 1;
  for (const region of regions) {
    const dr = region.r - main.r, dg = region.g - main.g, db = region.b - main.b;
    // A gap between foreground objects may be disconnected from the upper
    // wall. Require a close match in both texture and all three channels.
    if (main.texture > 2 && Math.abs(region.texture - main.texture) < 1 &&
        Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db)) < 7) background[region.id] = 1;
    if (region.count < main.count * 0.12 || region.y > top + (bottom - top) * 0.25) continue;
    if (region.right > main.left + w * 0.06 && region.left < main.right - w * 0.06) continue;
    if (Math.max(dr, dg, db) - Math.min(dr, dg, db) < 13 && Math.abs(dg) < 55) background[region.id] = 1;
  }

  // Grow back to each real boundary, then discard isolated specks.
  const wall = blocked;
  wall.fill(0);
  let head = 0, count = 0;
  for (let i = 0; i < n; i++) if (background[label[i]]) {
    wall[i] = 1;
    queue[count++] = i;
  }
  for (let pass = 0; pass < 6; pass++) {
    const end = count;
    for (; head < end; head++) {
      const j = queue[head];
      for (const step of steps) {
        const k = j + step;
        if (!inside[k] || wall[k] || colorDistance(data, j, k) >= (pass < 3 ? 13 : 10)) continue;
        wall[k] = 1;
        queue[count++] = k;
      }
    }
  }
  // A gradual transition can connect a dark fabric to a similarly dark
  // wall. Reject large color shifts even if no individual step was sharp.
  // The added floor prevents noise near black from dominating the ratios.
  const sum = main.r + main.g + main.b + 48;
  const redRatio = (main.r + 16) / sum, greenRatio = (main.g + 16) / sum;
  const colorLimit = 0.155 - 0.06 * precision;
  for (let i = 0; i < n; i++) {
    if (!wall[i]) continue;
    const r = data[4 * i] + 16, g = data[4 * i + 1] + 16, b = data[4 * i + 2] + 16;
    const dr = r / (r + g + b) - redRatio, dg = g / (r + g + b) - greenRatio;
    if (Math.max(Math.abs(dr), Math.abs(dg), Math.abs(dr + dg)) > colorLimit) wall[i] = 0;
  }
  recoverPatternedWall({ w, h, data, gradients, inside, area, top, bottom, main, wall, steps, queue,
    regions, label, background });
  const mask = new Uint8Array(n);
  const minSize = Math.max(12, n * 0.00023);
  for (let i = 0; i < n; i++) {
    if (!inside[i] || wall[i]) continue;
    queue[0] = i;
    inside[i] = 0;
    count = 1;
    for (let k = 0; k < count; k++) {
      const j = queue[k];
      for (const step of steps) {
        const z = j + step;
        if (!inside[z] || wall[z]) continue;
        queue[count++] = z;
        inside[z] = 0;
      }
    }
    if (count >= minSize) for (let k = 0; k < count; k++) mask[queue[k]] = 255;
  }
  // The gradient stencil omits a one-pixel rim. Extend the nearest
  // classification so furniture touching the image edge stays protected.
  for (let i = w; i < n - w; i += w) {
    mask[i] = mask[i + 1];
    mask[i + w - 1] = mask[i + w - 2];
  }
  mask.copyWithin(0, w, 2 * w);
  mask.copyWithin(n - w, n - 2 * w, n - w);
  const full = downscaleMask(mask, w, h, room.width, room.height);
  return alignBoundary(room, full, Math.ceil(2 / scale));
}

// Snap coarse boundaries to the strongest nearby transition in the original.
// Search only a few pixels inward to limit erosion of thin objects.
// This pass runs before applying any manual edits. Treat a mixed wall/object pixel as part of the wall
// when most of its color still comes from the wall.
function alignBoundary({ width: w, height: h, data }, mask, reach) {
  const aligned = mask.slice();
  function trace(i, step, available) {
    const wall = i - step;
    let peak = colorDistance(data, wall, i), cut = 0;
    for (let d = 1; d <= Math.min(available, reach); d++) {
      const j = i + step * d;
      if (!mask[j]) break;
      const jump = colorDistance(data, j - step, j);
      if (jump > peak && jump >= 20 && colorDistance(data, wall, j) >= 32) {
        peak = jump;
        cut = d;
      }
      if (colorDistance(data, wall, j) > 48) break;
    }
    for (let d = 0; d < cut; d++) {
      const j = i + step * d;
      if (colorDistance(data, wall, j) > Math.min(24, peak * 0.8)) break;
      aligned[j] = 0;
    }
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!mask[i]) continue;
    if (x && !mask[i - 1]) trace(i, 1, w - x - 1);
    if (x < w - 1 && !mask[i + 1]) trace(i, -1, x);
    if (y && !mask[i - w]) trace(i, w, h - y - 1);
    if (y < h - 1 && !mask[i + w]) trace(i, -w, y);
  }
  return aligned;
}

// The slider can reuse the same bounded-grid detection for its live and
// final render. A null result requests the illumination-based fallback.
export function detectConnected(room, quad, sensitivity) {
  const mask = connectedWall(room, quad, Math.max(0, Math.min(1, sensitivity / 100)));
  if (mask) protectColumns(mask, room, quad);
  return mask;
}

export function autoMask(roomFull, quadFull, sensitivity = 50) {
  const connected = detectConnected(roomFull, quadFull, sensitivity);
  if (connected) return connected;
  const precision = Math.max(0, Math.min(1, sensitivity / 100));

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
  const extra = Math.max(0, 2 * precision - 1);
  // Estimate illumination on a smaller grid. Normalized RGB changes less
  // under shadows than brightness alone. Exclude outliers from the wall model.
  const R = Math.max(6, Math.round(Math.max(w, h) * 0.06));
  const medianOf = (arr) => {
    const samples = [];
    for (let i = 0; i < n; i += 5) if (inside[i]) samples.push(arr[i]);
    return median(samples);
  };
  const gY = medianOf(Y), gr = medianOf(cr), gg = medianOf(cg);
  if (!gY) return new Uint8Array(roomFull.width * roomFull.height);
  // Raise the threshold for ambiguous shadows instead of interpreting
  // every extra brightness variation as foreground at high precision.
  const neutral = Math.max(gr, gg, 1 - gr - gg) - Math.min(gr, gg, 1 - gr - gg);
  const shadowWeight = Math.max(0, Math.min(1, (0.095 - neutral) / 0.03));
  const g = 0.94 + 0.12 * Math.min(0.5, precision) + extra * 0.45 * shadowWeight;
  const score = (lum, red, green, bgY, bgr, bgg) => {
    const lr = Math.log(lum / bgY);
    const dr = red - bgr, dg = green - bgg;
    const chroma = Math.sqrt(dr * dr + dg * dg + (dr + dg) ** 2);
    // In dim regions require less color contrast if brightness also changes.
    const colorLimit = 0.064 - 0.018 * Math.min(1, Math.abs(lr) / 0.55);
    return Math.max(-lr / 0.65, lr / 0.84, chroma / colorLimit) / g;
  };
  // A single brightness reference is only reliable on evenly lit walls.
  const uniformLight = medianOf(Y.map((y) => Math.abs(y - gY))) < gY * 0.1;
  const valid = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (inside[i] && score(Y[i], cr[i], cg[i], gY, gr, gg) < 1) valid[i] = 1;
  }
  const average = (arr) => {
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) if (valid[i]) a[i] = arr[i];
    return blur(a, w, h, R);
  };
  const bY = average(Y), br = average(cr), bg = average(cg);
  const weight = blur(Float32Array.from(valid), w, h, R);
  for (let i = 0; i < n; i++) {
    if (weight[i] > 0.02) {
      bY[i] /= weight[i]; br[i] /= weight[i]; bg[i] /= weight[i];
    } else {
      bY[i] = gY; br[i] = gr; bg[i] = gg;
    }
  }

  // Classify original pixels instead of enlarging and dilating the mask.
  // This keeps bright wall pixels out of the outline on dark wallpaper.
  const { width, height, data: pixels } = roomFull;
  const m = new Uint8Array(width * height);
  const evidence = new Uint8Array(m.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = Math.floor((y + 0.5) * h / height) * w + Math.floor((x + 0.5) * w / width);
    if (!inside[i]) continue;
    const j = y * width + x;
    const r = pixels[4 * j] + 1, green = pixels[4 * j + 1] + 1, b = pixels[4 * j + 2] + 1;
    const sum = r + green + b, lum = 0.299 * r + 0.587 * green + 0.114 * b;
    const confidence = score(lum, r / sum, green / sum, bY[i], br[i], bg[i]);
    if (confidence >= 1) m[j] = 255;
    // An enclosed patch can dominate its own local average. Check it
    // against the wall as a whole before treating it as an opening.
    const global = uniformLight || extra ? score(lum, r / sum, green / sum, gY, gr, gg) : 0;
    if (confidence >= 0.45 || (uniformLight && global >= 0.45)) evidence[j] = 1;
    if (extra) {
      // A sharp cast shadow can form a rectangle too. A small color
      // change supports an object even when the light change is modest.
      const colorShift = Math.abs(r / sum - gr) + Math.abs(green / sum - gg);
      const strength = Math.max(confidence, global) * g;
      if (strength >= 1.02 - extra * 0.18 - Math.min(0.18, 4 * colorShift)) evidence[j] = 2;
    }
  }
  if (extra) recoverDetails(m, roomFull, evidence, extra);
  cleanRegions(m, roomFull, evidence);
  recoverFurniture(m, roomFull, quadFull, g);
  protectColumns(m, roomFull, quadFull);
  return m;
}

// Restore lower-contrast objects only where a sharp boundary surrounds
// them on both axes. Gradual lighting changes do not form such a boundary.
function recoverDetails(mask, { width: w, height: h, data }, evidence, precision) {
  const edges = new Int8Array(mask.length);
  const radius = Math.max(1, Math.round(Math.max(w, h) / 800));
  const minContrast = 78 - 36 * precision;
  const scan = (length, lines, stride, lineStep, vertical) => {
    for (let line = 0; line < lines; line++) {
      const start = line * lineStep;
      let first = -1, sign = 0;
      for (let j = radius; j < length - radius; j++) {
        const i = start + j * stride;
        const a = (i - radius * stride) * 4, b = (i + radius * stride) * 4;
        const delta = (data[b] - data[a] + data[b + 1] - data[a + 1] + data[b + 2] - data[a + 2]) / 3;
        if (Math.abs(delta) < minContrast) continue;
        const direction = Math.sign(delta);
        if (sign === -direction && j - first < length * 0.35) {
          for (let k = first; k <= j; k++) {
            const index = start + k * stride;
            if (evidence[index] !== 2) continue;
            if (!vertical) edges[index] = sign;
            else if (edges[index] === sign) mask[index] = 255;
          }
        }
        sign = direction;
        first = j;
      }
    }
  };
  scan(w, h, 1, w, false);
  scan(h, w, w, 1, true);
}

// A fluted column produces alternating edges along the same slope for
// much of the photo. Vote across rows, so a picture or furniture in front
// of it can interrupt the grooves without breaking the column in two.
function protectColumns(mask, { width: w, height: h, data }, quad) {
  const inv = imageToPlane(quad, 1, 1);
  if (!inv || Math.min(w, h) < 96) return;
  const samples = 48, gap = Math.max(1, Math.round(Math.max(w, h) / 400));
  const votes = new Int16Array(w), candidates = [];
  const maxTilt = Math.round(h * 0.13);
  for (let tilt = -maxTilt; tilt <= maxTilt; tilt += gap) {
    votes.fill(0);
    for (let row = 0; row < samples; row++) {
      // Stagger the sample within each band. Equally spaced samples can
      // repeatedly hit the same phase of a print and invent a column.
      const y = Math.floor((row + (row * 0.618034 + 0.5) % 1) * h / samples);
      const shift = Math.round((y / h - 0.5) * tilt);
      for (let x = Math.max(0, -shift); x < Math.min(w, w - gap - shift); x++) {
        const i = (y * w + x + shift) * 4 + 1;
        const contrast = data[i + 4 * gap] - data[i];
        if (Math.abs(contrast) > 28) votes[x] += Math.sign(contrast);
      }
    }

    const run = [];
    const finish = () => {
      if (run.length >= 6 && run[run.length - 1] - run[0] < w * 0.16) {
        const score = run.reduce((sum, x) => sum + Math.abs(votes[x]), 0);
        candidates.push({ left: run[0], right: run[run.length - 1], tilt, score });
      }
      run.length = 0;
    };
    for (let x = 0; x < w; x++) {
      if (Math.abs(votes[x]) < samples * 0.39) continue;
      if (run.length && x - run[run.length - 1] > Math.max(4, w * 0.012)) finish();
      const last = run[run.length - 1];
      if (!run.length || votes[last] * votes[x] < 0) run.push(x);
      else if (Math.abs(votes[last]) < Math.abs(votes[x])) run[run.length - 1] = x;
    }
    finish();
  }

  // Keep the strongest orientation for each band. If the band is at the
  // edge, the slim return beyond it belongs to the adjacent wall plane.
  const occupied = new Uint8Array(w);
  for (const { left, right, tilt } of candidates.sort((a, b) => b.score - a.score)) {
    if (occupied.subarray(left, right + 1).some(Boolean)) continue;
    occupied.fill(1, left, right + 1);
    for (let y = 0; y < h; y++) {
      const shift = Math.round((y / h - 0.5) * tilt);
      const start = left < w * 0.08 ? 0 : Math.max(0, left + shift - 2 * gap);
      const end = right > w * 0.92 ? w : Math.min(w, right + shift + 3 * gap);
      for (let x = start; x < end; x++) {
        if (insideWall(inv, x + 0.5, y + 0.5, 1, 1, 0.002)) mask[y * w + x] = 255;
      }
    }
  }
}

// A pale chair can look like the wall except for a thin dark rim. Require a
// long rim, a sustained shift in color below it and two distinct side edges.
// Work on original pixels so a narrow seam survives the preview downsampling.
function recoverFurniture(mask, { width: w, height: h, data }, quad, threshold) {
  const inv = imageToPlane(quad, 1, 1);
  if (!inv || w < 64 || h < 64) return;
  const radius = Math.max(2, Math.round(Math.min(w, h) / 120));
  const step = Math.max(3, Math.round(h * 0.025));
  const green = i => data[i * 4 + 1];
  const warmth = i => {
    const p = i * 4;
    return (data[p] - data[p + 2]) / (data[p] + data[p + 1] + data[p + 2] + 3);
  };
  const top = new Int32Array(w);
  // Keep the rim test conservative even when the main detector is sensitive.
  const limit = Math.max(1, threshold);
  for (let x = 0; x < w; x++) {
    for (let y = Math.floor(h / 4); y < h - 5 * step; y++) {
      const i = y * w + x;
      if (green(i - radius * w) - green(i) < 24 * limit || green(i + radius * w) - green(i) < 11 * limit) continue;
      if (!insideWall(inv, x, y, 1, 1, 0.08)) continue;
      const wall = (warmth(i - step * w) + warmth(i - 2 * step * w)) / 2;
      if (Math.abs(wall) > 0.11) continue;
      let votes = 0;
      for (let d = 1; d <= 5; d++) {
        const shift = Math.abs(warmth(i + d * step * w) - wall);
        if (shift > 0.02 * limit && shift < 0.09) votes++;
      }
      if (votes >= 3) { top[x] = y; break; }
    }
  }

  const stride = Math.max(3, Math.round(step * 0.55));
  const offset = Math.max(1, Math.round(radius / 3));
  // Average over several rows so isolated marks cannot steer the boundary.
  function sideEdge(center, y, reach) {
    const rows = Math.min(h - y, stride);
    let best = 12, edge = -1;
    for (let x = Math.max(offset, center - reach); x <= Math.min(w - 1 - offset, center + reach); x++) {
      let total = 0;
      for (let j = y; j < y + rows; j++) {
        const i = j * w + x;
        total += Math.min(50, Math.abs(green(i - offset) - green(i + offset)));
      }
      const strength = total / rows / (1 + 0.5 * Math.abs(center - x) / reach);
      if (strength > best) { best = strength; edge = x; }
    }
    return edge;
  }

  // Cushions or armrests may protrude past the back. Require repeated edges
  // and at least some foreground evidence to extend beyond the tracked side.
  function outerEdge(start, y, direction) {
    let edge = start, count = 0, selected = 0;
    for (let x = start; x >= offset && x < w - offset && Math.abs(x - start) < w * 0.105; x += direction) {
      const i = y * w + x;
      if (mask[i]) selected++;
      const detail = y < h - 1 && mask[i] && Math.abs(green(i + w) - green(i - w)) > 12;
      if (detail || Math.abs(green(i + offset) - green(i - offset)) > 24) {
        count++;
        if (selected && count >= 2 && count * 32 > Math.abs(x - start)) edge = x;
      }
    }
    return edge;
  }

  function fillBack(a, b) {
    const base = Math.min(top[a], top[b]), lower = Math.max(top[a], top[b]);
    let known = 0, wall = 0;
    for (let x = a; x <= b; x++) {
      wall += warmth((base - 2 * step) * w + x);
      for (let k = 1; k <= 5; k++) if (mask[(top[a] + k * step) * w + x]) known++;
    }
    if (known > (b - a + 1) * 2.5) return;
    wall /= b - a + 1;
    let left = sideEdge(a, top[a] + radius, 8 * radius);
    let right = sideEdge(b, top[b] + radius, 8 * radius);
    if (left < 0 || right < 0 || right - left < (b - a) * 0.7) return;

    const starts = new Int32Array(h), stops = new Int32Array(h);
    let end = h;
    for (let y = base - radius; y < h; y++) {
      // Stop when the wall reappears below the object.
      if (y >= lower + 4 * step) {
        let similar = 0;
        for (let x = a; x <= b; x += 4) {
          const i = y * w + x;
          if (!mask[i] && Math.abs(warmth(i) - wall) < 0.015) similar++;
        }
        if (similar * 4 > (b - a + 1) * 0.65) { end = y; break; }
      }
      if (y >= lower + radius && (y - base) % stride === 0) {
        const l = sideEdge(left, y, radius), r = sideEdge(right, y, radius);
        if (l >= 0) left = l;
        if (r >= 0) right = r;
      }
      starts[y] = y > base + 5 * step ? outerEdge(left, y, -1) : left;
      stops[y] = y > base + 5 * step ? outerEdge(right, y, 1) : right;
    }

    // Bridge short breaks only when the silhouette continues on both sides.
    for (let y = base - radius; y < end; y++) {
      let from = starts[y], to = stops[y];
      if (y > base + 5 * step) {
        let leftAbove = from, leftBelow = from, rightAbove = to, rightBelow = to;
        for (let d = 1; d <= 1.5 * step; d++) {
          leftAbove = Math.min(leftAbove, starts[y - d]);
          rightAbove = Math.max(rightAbove, stops[y - d]);
          if (y + d >= end) continue;
          leftBelow = Math.min(leftBelow, starts[y + d]);
          rightBelow = Math.max(rightBelow, stops[y + d]);
        }
        from = Math.max(leftAbove, leftBelow);
        to = Math.min(rightAbove, rightBelow);
      }
      for (let x = from; x <= to; x++) {
        const expected = top[a] + (top[b] - top[a]) * (x - a) / (b - a);
        const rim = Math.abs(top[x] - expected) < 2 * radius ? top[x] : Math.round(expected);
        if (y >= rim && insideWall(inv, x + 0.5, y + 0.5, 1, 1, 0.002)) mask[y * w + x] = 255;
      }
    }
  }

  let first = -1, last = -1, count = 0;
  for (let x = 0; x <= w; x++) {
    if (first >= 0 && (x === w || x - last > radius * 4)) {
      if (count > w * 0.06 && count > (last - first + 1) * 0.55) fillBack(first, last);
      first = -1; count = 0;
    }
    if (!top[x] || (first >= 0 && Math.abs(top[x] - top[last]) > radius * 2)) continue;
    if (first < 0) first = x;
    last = x; count++;
  }
}

// Retain enclosed details in pictures and textured furniture. Large openings
// and gaps that look like the surrounding wall must still receive the paper.
function cleanRegions(mask, { width: w, height: h, data }, evidence) {
  const n = mask.length, minSize = Math.max(20, Math.round(n * 0.00015));
  const seen = new Uint8Array(n), queue = new Int32Array(n);
  for (const value of [255, 0]) {
    seen.fill(0);
    for (let seed = 0; seed < n; seed++) {
      if (mask[seed] !== value || seen[seed]) continue;
      let count = 1, support = 0, border = false, edges = 0;
      queue[0] = seed;
      seen[seed] = 1;
      for (let head = 0; head < count; head++) {
        const i = queue[head], x = i % w;
        if (!x || x === w - 1 || i < w || i >= n - w) border = true;
        if (evidence[i]) support++;
        if (value && x && x < w - 1 && i >= w && i < n - w &&
            (colorDistance(data, i - 1, i + 1) > 18 || colorDistance(data, i - w, i + w) > 18)) edges++;
        if (x && mask[i - 1] === value && !seen[i - 1]) { seen[i - 1] = 1; queue[count++] = i - 1; }
        if (x < w - 1 && mask[i + 1] === value && !seen[i + 1]) { seen[i + 1] = 1; queue[count++] = i + 1; }
        if (i >= w && mask[i - w] === value && !seen[i - w]) { seen[i - w] = 1; queue[count++] = i - w; }
        if (i < n - w && mask[i + w] === value && !seen[i + w]) { seen[i + w] = 1; queue[count++] = i + w; }
      }
      const remove = value && (count < minSize || (!border && edges < Math.sqrt(count) * 0.35));
      const fill = !value && !border && count <= n * 0.015 && (count < minSize || support > count * 0.65);
      if (remove || fill) for (let j = 0; j < count; j++) mask[queue[j]] = 255 - value;
    }
  }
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

// An approximate scale based on the mean lengths of opposing edges.
export function estimateWall([a, b, c, d]) {
  const length = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
  const ratio = (length(a, b) + length(c, d)) / Math.max(1, length(a, d) + length(b, c));
  return { wallW: 245 * ratio, wallH: 245, tileWidthCm: 53 };
}

// Distance to the whole segment keeps fast strokes continuous. Only the
// outer pixel is anti-aliased, regardless of the brush diameter.
export function brushStroke(mask, w, h, from, to, radius, erase, marks = null) {
  const dx = to.x - from.x, dy = to.y - from.y, len2 = dx * dx + dy * dy;
  const r = radius + 0.5;
  const left = Math.max(0, Math.floor(Math.min(from.x, to.x) - r));
  const top = Math.max(0, Math.floor(Math.min(from.y, to.y) - r));
  const right = Math.min(w, Math.ceil(Math.max(from.x, to.x) + r));
  const bottom = Math.min(h, Math.ceil(Math.max(from.y, to.y) + r));
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
    const u = x + 0.5 - from.x, v = y + 0.5 - from.y;
    const t = len2 ? Math.min(1, Math.max(0, (u * dx + v * dy) / len2)) : 0;
    const distance = Math.hypot(u - t * dx, v - t * dy);
    if (distance >= r) continue;
    const a = Math.round(255 * Math.min(1, r - distance)), i = y * w + x;
    // Record explicit user choices, including strokes on an already selected area.
    if (marks && a >= 128) marks[i] = erase ? 1 : 2;
    mask[i] = erase ? Math.min(mask[i], 255 - a) : Math.max(mask[i], a);
  }
  return { left, top, right, bottom };
}

export function applyManualMarks(detected, marks) {
  if (!marks) return detected;
  const combined = detected.slice();
  for (let i = 0; i < combined.length; i++) {
    if (marks[i]) combined[i] = marks[i] === 2 ? 255 : 0;
  }
  return combined;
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
