import assert from "node:assert/strict";
import { buildMips, renderWall, autoMask, isConvexQuad, planeToImage, imageToPlane, downscale, flattenTexture, estimateWall, brushStroke, refineMask } from "../src/visualizer/engine.js";

const problems = [];
const check = (cond, name, info = "") => { if (!cond) problems.push(`${name} ${info}`); else console.log("PASS", name); };

const solidImg = (w, h, [r, g, b]) => { const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) { d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; d[i * 4 + 3] = 255; } return { width: w, height: h, data: d }; };
const checker = (cells, cellPx, a = [20, 20, 20], b = [240, 240, 240]) => {
  const s = cells * cellPx, d = new Uint8ClampedArray(s * s * 4);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) { const c = ((x / cellPx | 0) + (y / cellPx | 0)) % 2 ? a : b; const i = (y * s + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255; }
  return { width: s, height: s, data: d };
};
const lum = (img, x, y) => { const i = (y * img.width + x) * 4; return 0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2]; };
const FRONT = (w, h) => [{ x: w * 0.1, y: h * 0.1 }, { x: w * 0.9, y: h * 0.1 }, { x: w * 0.9, y: h * 0.9 }, { x: w * 0.1, y: h * 0.9 }];

// ===== ۱) هندسه: با دوربین پین‌هول واقعی (مستقل از خود هموگرافی) =====
{
  const Wc = 400, Hc = 245, yaw = (40 * Math.PI) / 180, f = 900, cx = 600, cy = 400, camDist = 600;
  // دیوار روی صفحه z=0 مختصات (X,Y)؛ دوربین بعد از چرخش و فاصله
  const project = (X, Y) => {
    const x0 = X - Wc / 2, y0 = Y - Hc / 2, z0 = 0;
    const xr = x0 * Math.cos(yaw) + z0 * Math.sin(yaw), zr = -x0 * Math.sin(yaw) + z0 * Math.cos(yaw) + camDist;
    return { x: cx + (f * xr) / zr, y: cy - (f * y0) / zr + 0 };
  };
  const quad = [project(0, Hc), project(Wc, Hc), project(Wc, 0), project(0, 0)];
  // نقطه (u,v) با v از بالا: v=0 ← Y=Hc
  const toImg = planeToImage(quad, Wc, Hc);
  const map = (u, v) => { const d = toImg[6] * u + toImg[7] * v + 1; return { x: (toImg[0] * u + toImg[1] * v + toImg[2]) / d, y: (toImg[3] * u + toImg[4] * v + toImg[5]) / d }; };
  let worst = 0;
  for (let u = 0; u <= Wc; u += 25) for (let v = 0; v <= Hc; v += 20) { const t = project(u, Hc - v), m = map(u, v); worst = Math.max(worst, Math.hypot(t.x - m.x, t.y - m.y)); }
  check(worst < 1e-6, "هموگرافی با دوربین پین‌هول واقعی یکی است", `بدترین خطا ${worst}px`);
  const back = imageToPlane(quad, Wc, Hc);
  const p = map(123, 77), d = back[6] * p.x + back[7] * p.y + 1;
  check(Math.abs((back[0] * p.x + back[1] * p.y + back[2]) / d - 123) < 1e-6, "هموگرافی معکوس");

  // رندر: لبه‌های خانه‌های شطرنجی باید روی موقعیت واقعی بیفتند
  const room = solidImg(1200, 800, [180, 170, 160]);
  const tex = buildMips(checker(8, 32), 1024);
  const r = renderWall({ room, quad, wallW: Wc, wallH: Hc, texture: tex, tileWidthCm: 64, shading: 0 });
  // خانه ۸ سانتی؛ لبه‌های عمودی در u = ۸k روی خط v=۱۲۰ باید همان‌جایی باشند که project می‌گوید
  const vRow = 120, rowPts = []; for (let u = 8; u < Wc; u += 8) rowPts.push({ u, ...map(u, vRow) });
  const yRow = Math.round(map(200, vRow).y);
  let errSum = 0, errN = 0;
  const img = r.image; let last = null;
  const found = [];
  for (let x = 1; x < 1199; x++) { const l = lum(img, x, yRow) > 128; if (last !== null && l !== last) found.push(x); last = l; }
  for (const e of found) { let best = 1e9; for (const q of rowPts) best = Math.min(best, Math.abs(q.x - e)); errSum += best; errN++; }
  check(errN > 10 && errSum / errN < 1.0, "لبه‌های کاغذ روی پرسپکتیو واقعی می‌افتند", `میانگین خطا ${(errSum / errN).toFixed(2)}px روی ${errN} لبه`);
}

// ===== ۲) مقیاس واقعی: عرض رول ۵۳ سانت =====
{
  const room = solidImg(1000, 600, [200, 200, 200]), q = FRONT(1000, 600);      // ۸۰۰px برای ۴۰۰cm
  const stripe = (() => { const w = 106, h = 20, d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, v = x < 53 ? 30 : 230; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; } return { width: w, height: h, data: d }; })();
  const r = renderWall({ room, quad: q, wallW: 400, wallH: 245, texture: buildMips(stripe), tileWidthCm: 106, shading: 0 }).image;
  const y = 300, edges = []; let last = null;
  for (let x = 110; x < 890; x++) { const l = lum(r, x, y) > 128; if (last !== null && l !== last) edges.push(x); last = l; }
  const gaps = edges.slice(1).map((e, i) => e - edges[i]);
  const avg = gaps.reduce((s, g) => s + g, 0) / gaps.length;
  check(Math.abs(avg - 106) < 1.5, "یک نوار ۵۳ سانتی دقیقاً ۱۰۶ پیکسل (۲ پیکسل برای هر سانت)", `میانگین ${avg.toFixed(1)}`);
}

// ===== ۳) نور: رنگ دیوار قدیمی نباید رنگ کاغذ را عوض کند =====
{
  const paper = buildMips(solidImg(64, 64, [190, 170, 120]));
  const means = [];
  for (const wall of [[55, 58, 70], [150, 150, 150], [238, 235, 228]]) {
    const room = solidImg(800, 600, wall), q = FRONT(800, 600);
    const r = renderWall({ room, quad: q, wallW: 300, wallH: 200, texture: paper, tileWidthCm: 53, shading: 0.8 }).image;
    let s = [0, 0, 0], n = 0; for (let y = 100; y < 500; y += 5) for (let x = 100; x < 700; x += 5) { const i = (y * 800 + x) * 4; s[0] += r.data[i]; s[1] += r.data[i + 1]; s[2] += r.data[i + 2]; n++; }
    means.push(s.map((v) => v / n));
  }
  const spread = [0, 1, 2].map((c) => Math.max(...means.map((m) => m[c])) - Math.min(...means.map((m) => m[c])));
  check(Math.max(...spread) <= 2, "رنگ کاغذ روی دیوار تیره/متوسط/روشن یکی است", `اختلاف کانال‌ها ${spread.map((v) => v.toFixed(1)).join(",")} (در موتور قبلی ~۳۰)`);
  check(Math.abs(means[1][0] - 190) <= 2 && Math.abs(means[1][1] - 170) <= 2, "رنگ کاغذ همان رنگ واقعی کاغذ است", means[1].map((v) => v.toFixed(0)).join(","));
}

// ===== ۴) بافت دیوار قدیمی روی کاغذ نو نشت نکند، اما سایه نور بماند =====
{
  const room = solidImg(800, 600, [200, 200, 200]);
  for (let y = 0; y < 600; y++) for (let x = 0; x < 800; x++) { const i = (y * 800 + x) * 4; const stripes = (x % 12 < 5) ? -40 : 0; const grad = -80 * (x / 800); for (let c = 0; c < 3; c++) room.data[i + c] = Math.max(0, 200 + stripes + grad); }
  const paper = buildMips(solidImg(64, 64, [230, 230, 230]));
  const r = renderWall({ room, quad: FRONT(800, 600), wallW: 300, wallH: 200, texture: paper, tileWidthCm: 53, shading: 0.8 }).image;
  const rowStd = (img, y, x0, x1) => { let s = 0, s2 = 0, n = 0; for (let x = x0; x < x1; x++) { const l = lum(img, x, y); s += l; s2 += l * l; n++; } const m = s / n; return Math.sqrt(Math.max(0, s2 / n - m * m)); };
  const left = lum(r, 150, 300), right = lum(r, 650, 300);
  check(rowStd(r, 300, 200, 260) < 2.5, "راه‌راه ریز دیوار قدیمی روی کاغذ نو نشت نمی‌کند", `std=${rowStd(r, 300, 200, 260).toFixed(2)} (روی خود دیوار ${rowStd(room, 300, 200, 260).toFixed(1)})`);
  check(left - right > 8, "سایه ملایم نور (چپ روشن‌تر از راست) حفظ می‌شود", `چپ ${left.toFixed(0)} راست ${right.toFixed(0)}`);
}

// ===== ۵) ماسک: وسایل دقیقاً دست‌نخورده؛ بیرون دیوار هم =====
{
  const room = solidImg(800, 600, [210, 205, 195]);
  for (let y = 250; y < 400; y++) for (let x = 300; x < 500; x++) { const i = (y * 800 + x) * 4; room.data[i] = 20; room.data[i + 1] = 40; room.data[i + 2] = 90; }
  const mask = new Uint8Array(800 * 600); for (let y = 250; y < 400; y++) for (let x = 300; x < 500; x++) mask[y * 800 + x] = 255;
  const q = FRONT(800, 600);
  const r = renderWall({ room, quad: q, wallW: 300, wallH: 200, texture: buildMips(checker(8, 20)), tileWidthCm: 53, mask, shading: 0.8 }).image;
  let maxIn = 0, changedOut = 0, nOut = 0;
  for (let y = 0; y < 600; y++) for (let x = 0; x < 800; x++) {
    const i = (y * 800 + x) * 4, inMask = mask[y * 800 + x] === 255, outsideWall = x < 78 || x > 722 || y < 58 || y > 542;
    const diff = Math.max(Math.abs(r.data[i] - room.data[i]), Math.abs(r.data[i + 1] - room.data[i + 1]), Math.abs(r.data[i + 2] - room.data[i + 2]));
    if (inMask) maxIn = Math.max(maxIn, diff); else if (outsideWall) { nOut++; if (diff > 0) changedOut++; }
  }
  check(maxIn === 0, "داخل ماسک دقیقاً همان پیکسل‌های اصلی است", `بیشترین تفاوت ${maxIn}`);
  check(changedOut === 0, "بیرون دیوار دست‌نخورده است", `${changedOut}/${nOut}`);
}

// ===== ۶) بدون درز روی کاغذ یکدست (موتور قبلی خطوط قطری داشت) =====
{
  const room = solidImg(800, 600, [200, 200, 200]);
  const q = [{ x: 80, y: 60 }, { x: 740, y: 90 }, { x: 690, y: 520 }, { x: 110, y: 480 }];
  const r = renderWall({ room, quad: q, wallW: 300, wallH: 200, texture: buildMips(solidImg(32, 32, [200, 120, 60])), tileWidthCm: 53, shading: 0 }).image;
  let maxDev = 0, n = 0;
  for (let y = 120; y < 440; y++) for (let x = 140; x < 680; x++) { const i = (y * 800 + x) * 4; maxDev = Math.max(maxDev, Math.abs(r.data[i] - 200), Math.abs(r.data[i + 1] - 120), Math.abs(r.data[i + 2] - 60)); n++; }
  check(maxDev <= 1, "کاغذ یکدست بدون هیچ خط درز یا لکه", `بیشترین انحراف ${maxDev}`);
}

// ===== ۷) دیوار بزرگ‌تر از کادر (گوشه‌ها بیرون عکس) =====
{
  const room = solidImg(800, 600, [200, 200, 200]);
  const q = [{ x: -200, y: -150 }, { x: 1000, y: -150 }, { x: 1000, y: 700 }, { x: -200, y: 700 }];
  const res = renderWall({ room, quad: q, wallW: 400, wallH: 300, texture: buildMips(checker(8, 20)), tileWidthCm: 53, shading: 0.8 });
  check(res.covered / (800 * 600) > 0.99, "وقتی گوشه‌ها بیرون عکس‌اند، کل کادر پوشیده می‌شود", `${(100 * res.covered / 480000).toFixed(1)}%`);
}

// ===== ۸) چهارگوش نامعتبر =====
check(isConvexQuad(FRONT(100, 100)), "چهارگوش محدب پذیرفته می‌شود");
check(!isConvexQuad([{ x: 0, y: 0 }, { x: 100, y: 100 }, { x: 100, y: 0 }, { x: 0, y: 100 }]), "چهارگوش متقاطع (گوشه‌ها جابه‌جا) رد می‌شود");
check(!isConvexQuad([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 10 }, { x: 0, y: 100 }]), "چهارگوش مقعر رد می‌شود");

// ===== ۹) تشخیص خودکار وسایل: وسیله بله، سایه و براقی دیوار نه =====
{
  const room = solidImg(800, 600, [205, 200, 190]);
  for (let y = 0; y < 600; y++) for (let x = 0; x < 800; x++) { const i = (y * 800 + x) * 4, g = -30 * (x / 800) + ((x * 7 + y * 13) % 9) - 4; for (let c = 0; c < 3; c++) room.data[i + c] = Math.max(0, 205 + g - (c === 2 ? 15 : 0)); }
  const patch = (x0, y0, x1, y1, fn) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * 800 + x) * 4; const c = fn(room.data[i], room.data[i + 1], room.data[i + 2]); room.data[i] = c[0]; room.data[i + 1] = c[1]; room.data[i + 2] = c[2]; } };
  patch(150, 250, 330, 520, () => [25, 35, 80]);                    // کاپشن تیره آبی
  patch(560, 120, 700, 220, (r, g, b) => [r * 0.62, g * 0.62, b * 0.62]);   // سایه روی دیوار
  patch(300, 80, 420, 150, (r, g, b) => [Math.min(255, r * 1.3), Math.min(255, g * 1.3), Math.min(255, b * 1.3)]); // براقی
  patch(600, 400, 603, 403, () => [0, 0, 0]);                       // ذره ریز
  const mask = autoMask(room, FRONT(800, 600), 50);
  const frac = (x0, y0, x1, y1) => { let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { s += mask[y * 800 + x] > 128 ? 1 : 0; n++; } return s / n; };
  check(frac(160, 260, 320, 510) > 0.97, "کاپشن تیره کامل تشخیص داده می‌شود", `${(100 * frac(160, 260, 320, 510)).toFixed(0)}%`);
  check(frac(565, 125, 695, 215) < 0.05, "سایه روی دیوار وسیله حساب نمی‌شود", `${(100 * frac(565, 125, 695, 215)).toFixed(0)}%`);
  check(frac(305, 85, 415, 145) < 0.05, "براقیِ دیوار وسیله حساب نمی‌شود", `${(100 * frac(305, 85, 415, 145)).toFixed(0)}%`);
  check(frac(100, 70, 140, 240) + frac(450, 300, 740, 520) < 0.03, "دیوار خالی اشتباهاً ماسک نمی‌شود");
  check(frac(595, 395, 608, 408) < 0.2, "ذره ریز حذف می‌شود");
}

// جسمی که از لبه‌ی چهارگوش رد می‌شود نباید یک خط نازک کاغذ روی خودش بگیرد
{
  const room = solidImg(800, 600, [210, 205, 195]);
  for (let y = 200; y < 500; y++) for (let x = 20; x < 120; x++) { const i = (y * 800 + x) * 4; room.data[i] = 15; room.data[i + 1] = 25; room.data[i + 2] = 70; }
  const q = FRONT(800, 600);                         // لبه چپ دیوار x=80 از وسط کاپشن رد می‌شود
  const mask = autoMask(room, q, 50);
  const r = renderWall({ room, quad: q, wallW: 300, wallH: 200, texture: buildMips(checker(8, 20)), tileWidthCm: 53, mask, shading: 0.8 }).image;
  let maxDiff = 0; for (let y = 230; y < 470; y++) for (let x = 60; x < 100; x++) { const i = (y * 800 + x) * 4; maxDiff = Math.max(maxDiff, Math.abs(r.data[i] - room.data[i]), Math.abs(r.data[i + 1] - room.data[i + 1]), Math.abs(r.data[i + 2] - room.data[i + 2])); }
  check(maxDiff <= 2, "روی جسمی که از لبه چهارگوش رد می‌شود خط نازک کاغذ نمی‌افتد", `بیشترین تفاوت ${maxDiff}`);
}

// ===== ۹b) صاف کردن نور عکس کاغذ: خط درز کاشی‌کاری از بین می‌رود =====
{
  const w = 128, tex = solidImg(w, w, [200, 190, 170]);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, g = 0.55 + 0.9 * (x / w), pat = (x % 16 < 8) ? 0.9 : 1.1; for (let c = 0; c < 3; c++) tex.data[i + c] = Math.min(255, tex.data[i + c] * g * pat); }
  const jump = (t) => { const room = solidImg(800, 300, [200, 200, 200]); const r = renderWall({ room, quad: [{ x: 0, y: 0 }, { x: 800, y: 0 }, { x: 800, y: 300 }, { x: 0, y: 300 }], wallW: 106, wallH: 40, texture: buildMips(t), tileWidthCm: 53, shading: 0 }).image; const avg = (x0, x1) => { let s = 0; for (let x = x0; x < x1; x++) s += lum(r, x, 150); return s / (x1 - x0); }; return Math.abs(avg(350, 400) - avg(400, 450)); };
  const before = jump(tex), after = jump(flattenTexture(tex));
  check(after < before * 0.5 && after < 25, "جهش روشنایی در مرز کاشی‌ها بعد از صاف کردن کم می‌شود", `قبل ${before.toFixed(0)} → بعد ${after.toFixed(0)}`);
  const flat = flattenTexture(tex); let hi = 0, lo = 0; for (let y = 0; y < w; y++) { hi = Math.max(hi, Math.abs(lum(flat, 8, y) - lum(flat, 0, y))); lo = Math.max(lo, 1); }
  check(Math.abs(lum(flat, 8, 5) - lum(flat, 0, 5)) > 12, "الگوی کاغذ (خطوط ریز) پس از صاف کردن حفظ می‌شود", `${Math.abs(lum(flat, 8, 5) - lum(flat, 0, 5)).toFixed(0)}`);
}

// گرادیان «رنگ» (مثلاً پایین عکس صورتی‌تر) هم باید صاف شود
{
  const w = 96, tex = solidImg(w, w, [180, 180, 190]);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, t = y / w; tex.data[i] = 180 + 30 * t; tex.data[i + 1] = 180 - 10 * t; tex.data[i + 2] = 190 - 25 * t; if ((x + y) % 14 < 5) { tex.data[i] -= 25; tex.data[i + 1] -= 25; tex.data[i + 2] -= 25; } }
  const flat = flattenTexture(tex);
  const rowAvg = (img, y0, y1) => { const s = [0, 0, 0]; let n = 0; for (let y = y0; y < y1; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; s[0] += img.data[i]; s[1] += img.data[i + 1]; s[2] += img.data[i + 2]; n++; } return s.map((v) => v / n); };
  const spread = (img) => { const a = rowAvg(img, 0, 12), b = rowAvg(img, w - 12, w); return Math.max(...a.map((v, c) => Math.abs(v - b[c]))); };
  check(spread(flat) < 4 && spread(tex) > 20, "گرادیان رنگ عکس کاغذ هم صاف می‌شود", `قبل ${spread(tex).toFixed(0)} → بعد ${spread(flat).toFixed(1)}`);
}

// ===== ۹c) هماهنگی رنگ نور اتاق =====
{
  const room = solidImg(800, 600, [230, 190, 140]);                  // اتاق با نور گرم
  const paper = buildMips(solidImg(32, 32, [170, 170, 170]));
  const run = (lm) => renderWall({ room, quad: FRONT(800, 600), wallW: 300, wallH: 200, texture: paper, tileWidthCm: 53, shading: 0, lightMatch: lm }).image;
  const a = run(0), b = run(0.6), i = (300 * 800 + 400) * 4;
  check(Math.abs(a.data[i] - a.data[i + 2]) <= 1, "بدون هماهنگی نور، کاغذ خاکستری خاکستری می‌ماند");
  check(b.data[i] - b.data[i + 2] > 15, "با هماهنگی نور، کاغذ به رنگ گرم اتاق می‌رود", `R-B = ${b.data[i] - b.data[i + 2]}`);
  const ya = 0.2126 * a.data[i] + 0.7152 * a.data[i + 1] + 0.0722 * a.data[i + 2], yb = 0.2126 * b.data[i] + 0.7152 * b.data[i + 1] + 0.0722 * b.data[i + 2];
  check(Math.abs(ya - yb) / ya < 0.06, "هماهنگی رنگ روشنایی کاغذ را عوض نمی‌کند", `${ya.toFixed(0)} ← ${yb.toFixed(0)}`);
}

{
  const quad = FRONT(800, 400);
  const wall = estimateWall(quad);
  assert.equal(wall.wallW / wall.wallH, 2);
  assert.deepEqual(quad, FRONT(800, 400));

  const m = new Uint8Array(100 * 100);
  const a = { x: 4.5, y: 4.5 }, b = { x: 95.5, y: 95.5 };
  brushStroke(m, 100, 100, a, b, 2, false);
  for (let i = 4; i <= 95; i++) assert.equal(m[i * 101], 255);
  brushStroke(m, 100, 100, a, b, 1, true);
  assert.equal(m[5050], 0);
  assert.ok(m[5052] > 0);
  assert.equal(m[5054], 0);
}

{
  const w = 1000, h = 480, room = solidImg(w, h, [230, 230, 230]);
  for (let y = 80; y < 400; y++) for (let x = 450; x < 820; x++) {
    const object = x >= 561 && x < 683 && y >= 151 && y < 305;
    room.data.set(object ? [104, 92, 83] : [144, 144, 144], (y * w + x) * 4);
  }
  const quad = FRONT(w, h), mask = autoMask(room, quad);
  const result = renderWall({ room, quad, ...estimateWall(quad), mask, shading: 0,
    texture: buildMips(solidImg(16, 16, [15, 20, 25])) }).image;
  for (let y = 151; y < 305; y++) {
    for (const x of [561, 600, 682]) assert.equal(mask[y * w + x], 255, "object in shadow");
    for (const x of [500, 559, 560, 683, 684, 750]) {
      assert.equal(mask[y * w + x], 0, "wall in shadow");
      assert.ok(lum(result, x, y) < 22, "no bright fringe");
    }
  }
}

{
  const w = 100, room = solidImg(w, w, [240, 240, 240]), quad = FRONT(w, w);
  const mask = new Uint8Array(w * w);
  for (let y = 30; y < 70; y++) {
    mask.fill(255, y * w + 28, y * w + 72);
    for (let x = 30; x < 70; x++) room.data.set([55, 55, 55], (y * w + x) * 4);
  }
  const image = renderWall({ room, quad, ...estimateWall(quad), mask: refineMask(room, mask), shading: 0,
    texture: buildMips(solidImg(16, 16, [15, 20, 25])) }).image;
  for (const x of [28, 29, 70, 71]) assert.ok(lum(image, x, 50) < 22, "manual fringe");
  for (const x of [30, 69]) assert.ok(Math.abs(lum(image, x, 50) - 55) <= 1, "object edge");
}

// Wide, uneven brush overlap on a dim wall with reflected light.
{
  const w = 1280, h = 160, room = solidImg(w, h, [136, 128, 117]);
  const mask = new Uint8Array(w * h);
  for (let y = 10; y < 145; y++) {
    mask.fill(255, y * w + 445, y * w + 807);
    mask.fill(255, y * w + 950, y * w + 985);
    for (let x = 464; x < 788; x++) {
      if (y >= 30 && y < 125) room.data.set([12, 24, 55], (y * w + x) * 4);
      else if (y < 30) {
        const fall = Math.round((y - 10) * 1.4);
        room.data.set([136 - fall, 128 - fall, 117 - fall], (y * w + x) * 4);
      }
    }
    room.data.set([23, 18, 13], (y * w + 967) * 4);
  }
  const original = mask.slice();
  const clean = refineMask(room, mask);
  assert.deepEqual(mask, original, "preserve brush selections for undo");
  for (let y = 10; y < 145; y++) {
    assert.equal(clean[y * w + 967], 255, "one-pixel stand remains");
    assert.equal(clean[y * w + 966], 0);
    assert.equal(clean[y * w + 968], 0);
  }
  for (const x of [445, 463, 788, 806]) {
    for (const y of [10, 29, 125, 144]) assert.equal(clean[y * w + x], 0, "corner " + x + "," + y);
  }
  for (const x of [464, 600, 787]) {
    assert.equal(clean[29 * w + x], 0);
    assert.equal(clean[30 * w + x], 255);
    assert.equal(clean[124 * w + x], 255);
    assert.equal(clean[125 * w + x], 0);
  }
  const image = renderWall({ room, quad: FRONT(w, h), ...estimateWall(FRONT(w, h)),
    mask: clean, shading: 0, texture: buildMips(solidImg(16, 16, [40, 35, 29])) }).image;
  for (let y = 17; y < 30; y++) assert.equal(image.data[(y * w + 600) * 4], 40, "paper reaches TV");
  assert.equal(image.data[(30 * w + 600) * 4], 12, "first row of TV stays intact");
  assert.deepEqual(refineMask(solidImg(w, h, [135, 130, 120]), mask), mask, "no edge, no trimming");
}

// A framed print with a low-contrast patch and an actual opening.
{
  const w = 400, h = 300;
  const room = solidImg(w, h, [160, 160, 160]);
  for (let y = 70; y < 150; y++) for (let x = 70; x < 200; x++) {
    const patch = y >= 90 && y < 120 && x >= 90 && x < 120;
    const opening = y >= 90 && y < 120 && x >= 150 && x < 180;
    const gray = opening ? 160 : patch ? 107 : 25;
    room.data.set([gray, gray, gray], (y * w + x) * 4);
  }
  const detected = autoMask(room, FRONT(w, h));
  assert.equal(detected[100 * w + 100], 255, "preserve print details");
  assert.equal(detected[100 * w + 160], 0, "wall visible through an opening");
  const mixed = detected.slice();
  mixed[100 * w + 75] = 0;
  assert.deepEqual(refineMask(room, mixed, detected), mixed, "honor eraser and automatic details");
}

// A cropped repeat must tile at its original scale, including odd mip sizes.
{
  const img = solidImg(251, 105, [0, 0, 0]);
  for (let y = 0; y < 105; y++) for (let x = 0; x < 251; x++) {
    const v = ((x % 151) * 47 + y * 73) % 251;
    img.data.fill(v, (y * 251 + x) * 4, (y * 251 + x) * 4 + 3);
  }
  const tex = buildMips(img);
  assert.equal(tex.repeatX, 151 / 251);
  assert.equal(tex.aspect, 105 / 251);
  const stripe = solidImg(5, 3, [0, 0, 0]);
  stripe.data[14 * 4] = 255;
  assert.ok(Math.abs(buildMips(stripe).levels.at(-1).data[0] - 1 / 15) < 1e-6);
}

// A light door with a contrasting frame and interior details is a single
// foreground region, even where the interior has the same color as the wall.
{
  const room = solidImg(600, 400, [176, 171, 167]);
  for (let y = 110; y < 370; y++) for (let x = 365; x < 509; x++) {
    const border = x < 372 || x >= 502 || y < 117;
    const v = border ? 210 : y > 270 ? (x * 19 + y * 41) % 255 : 176;
    room.data.fill(v, (y * 600 + x) * 4, (y * 600 + x) * 4 + 3);
  }
  const quad = FRONT(600, 400);
  const mask = autoMask(room, quad, 100);
  assert.equal(mask[150 * 600 + 418], 255);
  assert.equal(mask[150 * 600 + 355], 0);
  const rendered = renderWall({ room, quad, mask, ...estimateWall(quad), texture: buildMips(checker(8, 24)) });
  for (let i = 0; i < mask.length; i++) if (mask[i] === 255) {
    for (let c = 0; c < 4; c++) assert.equal(rendered.image.data[4 * i + c], room.data[4 * i + c]);
  }
}

// The same ink covers sparse motifs and a dense reflective print.
// Dark frames and pale furniture have the same tint as the wall.
for (const dense of [false, true]) {
  const w = 640, h = 400, room = solidImg(w, h, [105, 100, 94]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const motif = dense
      ? x > 300 && (Math.floor(x / 4) + Math.floor(y / 4)) % 2 === 0
      : Math.hypot(x % 32 - 16, y % 32 - 16) < 9;
    let v = 90 + Math.floor(25 * x / w) + (motif ? (dense ? 85 : 31) : 0);
    if (x >= 162 && x < 232 && y >= 82 && y < 158) v = 24;
    if (x >= 345 && x < 530 && y >= 253) v = 163;
    room.data.set([v + 5, v, v - 6, 255], (y * w + x) * 4);
  }
  for (const sensitivity of [50, 100]) {
    const mask = autoMask(room, FRONT(w, h), sensitivity);
    let remaining = 0;
    for (let y = 65; y < 223; y++) for (let x = 320; x < 550; x++) {
      if (mask[y * w + x]) remaining++;
    }
    assert.ok(remaining < 100, "printed wall classified as an object");
    assert.equal(mask[120 * w + 190], 255, "keep contrasting frame");
    assert.equal(mask[300 * w + 440], 255, "keep pale furniture");
  }
}

// ===== ۱۰) سرعت (Node) =====
{
  const room = solidImg(1200, 1600, [200, 195, 185]), q = FRONT(1200, 1600), tex = buildMips(checker(8, 64));
  const t0 = Date.now(); renderWall({ room, quad: q, wallW: 300, wallH: 245, texture: tex, tileWidthCm: 53, shading: 0.8 }); const full = Date.now() - t0;
  const small = downscale(room, 0.4), q2 = FRONT(small.width, small.height);
  const t1 = Date.now(); renderWall({ room: small, quad: q2, wallW: 300, wallH: 245, texture: tex, tileWidthCm: 53, shading: 0.8 }); const prev = Date.now() - t1;
  console.log(`زمان رندر در Node: کامل ۱۲۰۰×۱۶۰۰ = ${full}ms، پیش‌نمایش ۴۰٪ = ${prev}ms`);
}

if (problems.length) { console.log("\nPROBLEMS:"); problems.forEach((p) => console.log(" -", p)); process.exitCode = 1; } else console.log("\nALL VISUALIZER TESTS PASSED");
