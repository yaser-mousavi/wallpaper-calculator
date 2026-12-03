import assert from "node:assert/strict";
import { ROLLS, calculate, pack, allowanceFor, stripsPerRoll } from "../src/calc.js";
import { sanitize, encodeState, decodeState, cleanInput, parseNumber, toEnglishDigits, toCm } from "../src/utils.js";

let seed = 20261203;
const rnd = () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (arr) => arr[ri(0, arr.length - 1)];

const bugs = [];
const check = (cond, name, info = "") => { if (!cond && bugs.length < 40) bugs.push(`${name} ${info}`); };

// ---------- مرجع مستقل (حساب با عدد صحیح میلی‌متر، از روی حرف‌های خودت) ----------
const refAllowanceMm = (type, hMm) => {
  const t = type === "plain" ? [50, 100, 200] : [150, 200, 300];
  if (hMm <= 3000) return t[0];
  if (hMm <= 4000) return t[1];
  if (hMm <= 5000) return t[2];
  return null;
};
function refWall({ hMm, wMm, rollWmm, rollLmm, type }) {
  const a = refAllowanceMm(type, hMm);
  if (a === null) return { tooHigh: true };
  const cut = hMm + a;
  if (cut > rollLmm) return { tooHigh: true };
  const perRoll = Math.floor(rollLmm / cut);
  const strips = Math.ceil(wMm / rollWmm);
  return { perRoll, strips, rolls: Math.ceil(strips / perRoll) };
}
const wallFromMm = (hMm, wMm, roll, type, pieces = []) => ({
  id: 1, wallIndex: 0, heightCm: hMm / 10, widthCm: wMm / 10, roll, type, pieces,
});
const randRoll = () => (rnd() < 0.7 ? pick(ROLLS) : { id: "c", width: ri(30, 150), length: ri(300, 3000) });

// ===== A) جدول آستانه‌هایی که خودت گفتی =====
const r53 = ROLLS[0];
const strips = (h, type, roll = r53) => stripsPerRoll(roll, h, allowanceFor(type, h));
check(strips(245, "plain") === 4, "ساده ۲.۴۵ باید ۴ نوار");
check(strips(246, "plain") === 3 && strips(250, "plain") === 3, "ساده ۲.۵۰ (با ۵ سانت نصاب = ۲.۵۵) باید ۳ نوار");
check(strips(300, "plain") === 3, "ساده ۳.۰۰ باید ۳ نوار");
check(strips(235, "pattern") === 4 && strips(236, "pattern") === 3, "طرح‌دار آستانه ۲.۳۵");
check(allowanceFor("plain", 300) === 5 && allowanceFor("plain", 301) === 10 && allowanceFor("plain", 400) === 10 && allowanceFor("plain", 401) === 20, "پله‌های اضافه برش ساده");
check(allowanceFor("pattern", 300) === 15 && allowanceFor("pattern", 301) === 20 && allowanceFor("pattern", 401) === 30, "پله‌های اضافه برش طرح‌دار");
check(allowanceFor("plain", 500) === 20 && allowanceFor("plain", 500.1) === null, "سقف ۵ متر");

// ===== B) مقایسه با مرجع روی ۲۰۰ هزار ورودی تصادفی =====
let compared = 0;
for (let i = 0; i < 200000; i++) {
  const roll = randRoll();
  const type = pick(["plain", "pattern"]);
  const hMm = ri(1000, 5200);
  const wMm = ri(100, 50000);
  const ref = refWall({ hMm, wMm, rollWmm: roll.width * 10, rollLmm: roll.length * 10, type });
  const got = calculate({ parts: [{ index: 0, walls: [wallFromMm(hMm, wMm, roll, type)] }] });
  if (ref.tooHigh) { check(got.tooHigh === true, "باید tooHigh بدهد", JSON.stringify({ hMm, wMm, roll, type })); continue; }
  const w = got.partResults?.[0]?.walls?.[0];
  check(w && w.rolls === ref.rolls && w.perRoll === ref.perRoll && w.strips === ref.strips, "اختلاف با مرجع", JSON.stringify({ hMm, wMm, roll, type, ref, got: w && [w.perRoll, w.strips, w.rolls] }));
  compared++;
}

// ===== B2) جاروکردن: دقیقاً مثل تایپ کاربر (رشته متری → toCm → محاسبه) =====
// این بخش باگ خطای اعشاری (۲.۴۵×۱۰۰ = ۲۴۵.۰۰۰۰۰۰۰۰۰۰۰۰۰۳) را می‌گیرد
const sweepWall = (hStr, wStr, roll, type) => {
  const got = calculate({ parts: [{ index: 0, walls: [{ id: 1, wallIndex: 0, heightCm: toCm(hStr), widthCm: toCm(wStr), roll, type, pieces: [] }] }] });
  const ref = refWall({ hMm: Math.round(Number(hStr) * 1000), wMm: Math.round(Number(wStr) * 1000), rollWmm: roll.width * 10, rollLmm: roll.length * 10, type });
  return { got, ref };
};
let swept = 0;
for (const roll of ROLLS) for (const type of ["plain", "pattern"]) {
  for (let h = 100; h <= 500; h++) {              // ۱.۰۰ تا ۵.۰۰ قدم ۱ سانت
    for (const w of ["5.3", "10.6", "0.53", "1.06", "7", "3.71"]) {
      const hStr = (h / 100).toFixed(2), { got, ref } = sweepWall(hStr, w, roll, type); swept++;
      if (ref.tooHigh) { check(got.tooHigh === true, "جاروب: باید tooHigh", `${hStr} ${w}`); continue; }
      const x = got.partResults[0].walls[0];
      check(x.perRoll === ref.perRoll && x.strips === ref.strips && x.rolls === ref.rolls, "جاروب ارتفاع: اختلاف با مرجع", `h=${hStr} w=${w} ${roll.width}x${roll.length} ${type} got ${[x.perRoll, x.strips, x.rolls]} ref ${[ref.perRoll, ref.strips, ref.rolls]}`);
    }
  }
  for (let k = 1; k <= 94; k++) for (const delta of [-0.01, 0, 0.01]) { // عرض‌های مضرب عرض رول و یک سانت کمتر/بیشتر
    const wStr = ((k * roll.width) / 100 + delta).toFixed(2);
    if (Number(wStr) < 0.1 || Number(wStr) > 50) continue;
    const { got, ref } = sweepWall("2.45", wStr, roll, type); swept++;
    if (ref.tooHigh) continue;
    const x = got.partResults[0].walls[0];
    check(x.strips === ref.strips && x.rolls === ref.rolls, "جاروب عرض: اختلاف با مرجع", `w=${wStr} ${roll.width} got ${[x.strips, x.rolls]} ref ${[ref.strips, ref.rolls]}`);
  }
}

// ===== C) ویژگی‌ها =====
for (let i = 0; i < 20000; i++) {
  const roll = randRoll();
  const type = pick(["plain", "pattern"]);
  const h = ri(1000, 5000) / 10;
  const w1 = ri(100, 20000) / 10;
  const w2 = w1 + ri(1, 3000) / 10;
  const tot = (hh, ww, pieces = []) => calculate({ parts: [{ index: 0, walls: [wallFromMm(hh * 10, ww * 10, roll, type, pieces)] }] });
  const a = tot(h, w1), b = tot(h, w2);
  if (a.tooHigh || b.tooHigh) continue;
  check(a.totalRolls <= b.totalRolls, "رول با بزرگ شدن عرض کم شد", JSON.stringify({ roll, type, h, w1, w2 }));
  const h2 = Math.min(500, h + ri(1, 300) / 10);
  const c = tot(h2, w1);
  if (!c.tooHigh) check(a.totalRolls <= c.totalRolls, "رول با بلندتر شدن دیوار کم شد", JSON.stringify({ roll, type, h, h2, w1 }));
  // خورده‌کاری هیچ‌وقت رول را کم نمی‌کند
  const pieces = Array.from({ length: ri(1, 4) }, () => ({ widthCm: ri(10, 300), heightCm: ri(10, 150), count: ri(1, 3) }));
  const d = tot(h, w1, pieces);
  if (!d.tooHigh) check(d.totalRolls >= a.totalRolls, "خورده‌کاری رول را کم کرد", JSON.stringify({ roll, type, h, w1, pieces }));
}

// دیوارها مستقل‌اند: جمع دو دیوار = مجموع تک‌تکشان و ترتیب مهم نیست
for (let i = 0; i < 10000; i++) {
  const mk = (id) => { const roll = randRoll(); const type = pick(["plain", "pattern"]); return { ...wallFromMm(ri(1500, 4500), ri(500, 20000), roll, type), id, wallIndex: id - 1 }; };
  const A = mk(1), B = mk(2);
  const both = calculate({ parts: [{ index: 0, walls: [A, B] }] });
  const swapped = calculate({ parts: [{ index: 0, walls: [B, A] }] });
  const sa = calculate({ parts: [{ index: 0, walls: [A] }] }), sb = calculate({ parts: [{ index: 0, walls: [B] }] });
  if (both.tooHigh || sa.tooHigh || sb.tooHigh) continue;
  check(both.totalRolls === sa.totalRolls + sb.totalRolls, "جمع دیوارها مستقل نیست");
  check(both.totalRolls === swapped.totalRolls, "ترتیب دیوارها روی جمع اثر دارد");
  const sumGroups = both.groupResults.reduce((s, g) => s + g.totalRolls, 0);
  check(sumGroups === both.totalRolls, "جمع به تفکیک کاغذ با جمع کل نمی‌خواند");
}

// ===== D) بسته‌بندی تکه‌ها =====
for (let i = 0; i < 30000; i++) {
  const L = ri(300, 1000);
  const n = ri(0, 25);
  const lens = Array.from({ length: n }, () => ri(10, L));
  const bins = Array.from({ length: ri(0, 6) }, () => ri(0, L));
  const before = bins.reduce((s, x) => s + x, 0);
  const opened = pack(lens, bins, L);
  check(bins.every((b) => b >= -1e-6), "بسته‌بندی بیش از ظرفیت پر کرد", JSON.stringify({ lens, L }));
  const total = lens.reduce((s, x) => s + x, 0);
  const lower = Math.max(0, Math.ceil((total - before) / L));
  check(opened >= lower, "تعداد رول کمتر از کران پایین فیزیکی", JSON.stringify({ lens, before, L, opened, lower }));
  check(opened <= lens.length, "رول بیشتر از تعداد تکه‌ها باز شد");
}
for (let i = 0; i < 5000; i++) { // طول‌های برابر باید بهینه باشند
  const L = ri(300, 1000), len = ri(20, L), n = ri(1, 30);
  const opened = pack(Array(n).fill(len), [], L);
  check(opened === Math.ceil(n / Math.floor(L / len)), "بسته‌بندی طول‌های برابر بهینه نیست", JSON.stringify({ L, len, n, opened }));
}

// نسخه ساده و کند (هر تکه جدا) باید دقیقاً همان تعداد رول را بدهد
function packSlow(lengths, bins, rollLength) {
  let opened = 0;
  for (const len of [...lengths].sort((a, b) => b - a)) {
    let best = -1;
    for (let i = 0; i < bins.length; i++) if (bins[i] + 1e-6 >= len && (best === -1 || bins[i] < bins[best])) best = i;
    if (best === -1) { bins.push(rollLength); opened++; best = bins.length - 1; }
    bins[best] -= len;
  }
  return opened;
}
for (let i = 0; i < 30000; i++) {
  const L = ri(300, 1000);
  const lens = Array.from({ length: ri(0, 30) }, () => (rnd() < 0.5 ? pick([45, 50, 105, 255]) : ri(10, L)));
  const bins = Array.from({ length: ri(0, 6) }, () => ri(0, L));
  const b1 = [...bins], b2 = [...bins];
  const fast = pack(lens, b1, L), slow = packSlow(lens, b2, L);
  check(fast === slow, "pack سریع با نسخه ساده فرق دارد", JSON.stringify({ lens, bins, L, fast, slow }));
  check([...b1].sort((a, b) => a - b).join() === [...b2].sort((a, b) => a - b).join(), "باقیمانده‌ها فرق دارند", JSON.stringify({ lens, bins, L }));
}

// ===== E) لبه‌ها =====
const edge = (h, w, roll = r53, type = "plain") => calculate({ parts: [{ index: 0, walls: [wallFromMm(h, w, roll, type)] }] });
check(edge(5000, 1000).partResults[0].walls[0].perRoll === 1, "ارتفاع ۵ متر دقیقاً باید جواب بدهد");
check(edge(5001, 1000).tooHigh === true, "۵.۰۰۱ باید tooHigh باشد");
check(edge(2450, 5300).partResults[0].walls[0].strips === 10, "عرض ۵.۳ دقیقاً ۱۰ نوار");
check(edge(2450, 5310).partResults[0].walls[0].strips === 11, "عرض ۵.۳۱ باید ۱۱ نوار");
check(edge(2450, 100).partResults[0].walls[0].strips === 1, "عرض ۱۰ سانت یک نوار");
check(edge(2450, 50000).partResults[0].walls[0].strips === 95, "عرض ۵۰ متر = ۹۵ نوار", String(edge(2450, 50000).partResults[0].walls[0].strips));
check(edge(3000, 1000, { id: "c", width: 30, length: 300 }).tooHigh === true, "رول ۳ متری با دیوار ۳ متر نمی‌شود");
check(edge(2450, 1000, { id: "c", width: 30, length: 300 }).partResults[0].walls[0].perRoll === 1, "رول ۳ متری با ۲.۴۵ یک نوار");
check(edge(2450, 5300, ROLLS[2]).partResults[0].walls[0].perRoll === 2, "رول ۷ متری با ۲.۴۵ دو نوار");

// ===== F) تبدیل ورودی کاربر =====
const same = ["2.45", "۲.۴۵", "٢.٤٥", "2,45", "۲٫۴۵", "2/45", "2.45abc", " 2.45 "].map((x) => parseNumber(cleanInput(x)));
check(new Set(same).size === 1 && same[0] === 2.45, "نوشتن‌های مختلف ۲.۴۵ یکی نیستند", JSON.stringify(same));
check(cleanInput("1.2.3") === "1.23", "چند نقطه", cleanInput("1.2.3"));
check(cleanInput("-2.45") === "2.45", "علامت منفی حذف می‌شود (خروجی: " + cleanInput("-2.45") + ")");
check(cleanInput("1e5") === "15", "e", cleanInput("1e5"));
check(parseNumber("") === 0 && parseNumber(".") === 0 && parseNumber("0") === 0, "ورودی خالی/صفر");
check(toEnglishDigits("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩") === "01234567890123456789", "تبدیل ارقام");

// ===== G) وضعیت ذخیره‌شده و لینک: هرچی بیاید نباید بترکد =====
const junk = () => pick([null, undefined, 0, 1, "x", [], {}, { parts: [] }, { parts: "x" }, { parts: [null] }, { parts: [{}] }, { parts: [{ walls: "x", pieces: 5 }] },
  { parts: [{ walls: [null, 1, "a", { height: {}, width: [], rollId: {} }], pieces: [null, { wallId: "zz", count: {} }] }], spare: {}, lang: 5 },
  { parts: Array(50).fill({ walls: Array(50).fill({}) }) }]);
for (let i = 0; i < 5000; i++) {
  try {
    const s = sanitize(junk());
    if (s) {
      check(s.parts.length >= 1 && s.parts.every((p) => p.walls.length >= 1), "sanitize حالت نامعتبر برگرداند");
      const ids = new Set(); let dup = false;
      s.parts.forEach((p) => { [p.id, ...p.walls.map((w) => w.id), ...p.pieces.map((x) => x.id)].forEach((id) => { if (ids.has(id)) dup = true; ids.add(id); }); });
      check(!dup, "شناسه تکراری بعد از sanitize");
      check(JSON.stringify(sanitize(JSON.parse(JSON.stringify(s)))?.parts.length) === JSON.stringify(s.parts.length), "sanitize ناپایدار است");
    }
  } catch (e) { check(false, "sanitize exception", String(e)); }
}
for (const bad of ["", "!!!", "abc", "e30", "bnVsbA", "W10", "eyJwYXJ0cyI6WzEsMl19"]) {
  try { sanitize(decodeState(bad)); } catch { /* مجاز: loadInitial این را می‌گیرد */ }
}
// اندازه لینک برای یک خانه معمولی و برای بدترین حالت
const house = { lang: "fa", spare: "2", parts: Array.from({ length: 4 }, (_, p) => ({ id: p * 10 + 1, name: "اتاق " + p, walls: Array.from({ length: 3 }, (_, w) => ({ id: p * 10 + 2 + w, name: "دیوار " + w, height: "2.45", width: "5.3", type: "plain", rollId: "53x10", customWidth: "", customLength: "" })), pieces: [{ id: p * 10 + 9, kind: "doorAbove", width: "0.9", height: "0.45", count: "2", wallId: p * 10 + 2 }] })) };
const urlLen = encodeState(house).length;
// لینک فشرده باید همان وضعیت را برگرداند (روی ۳۰۰۰ حالت تصادفی)
const rs = (n) => (rnd() < 0.5 ? "" : String(ri(1, 9999) / 100).slice(0, n));
for (let i = 0; i < 3000; i++) {
  let id = 1;
  const parts = Array.from({ length: ri(1, 4) }, () => {
    const walls = Array.from({ length: ri(1, 4) }, () => ({ id: id++, name: rnd() < 0.5 ? "" : "د" + ri(1, 99), height: rs(5), width: rs(5), type: pick(["plain", "pattern"]), rollId: pick(["53x10", "70x10", "70x7", "100x10", "custom"]), customWidth: rs(4), customLength: rs(4) }));
    const pieces = Array.from({ length: ri(0, 3) }, () => ({ id: id++, kind: pick(["windowBelow", "windowAbove", "doorAbove", "wardrobeAbove", "other"]), width: rs(4), height: rs(4), count: String(ri(1, 20)), wallId: pick(walls).id }));
    return { id: id++, name: rnd() < 0.5 ? "" : "اتاق " + ri(1, 9), walls, pieces };
  });
  const state = { lang: pick(["fa", "en"]), spare: rnd() < 0.5 ? "" : String(ri(1, 20)), parts };
  const direct = sanitize(JSON.parse(JSON.stringify(state)));
  const viaLink = sanitize(decodeState(encodeState(state)));
  check(JSON.stringify(direct) === JSON.stringify(viaLink), "لینک فشرده وضعیت را عوض کرد", JSON.stringify(state).slice(0, 200));
}
check(urlLen < 3500, "لینک یک خانه معمولی خیلی بلند است", String(urlLen));
const worst = { lang: "fa", spare: "20", parts: Array.from({ length: 20 }, (_, p) => ({ id: p, name: "ا".repeat(30), walls: Array.from({ length: 20 }, (_, w) => ({ id: 100 + p * 20 + w, name: "ب".repeat(30), height: "20", width: "50", type: "pattern", rollId: "custom", customWidth: "1.5", customLength: "30" })), pieces: Array.from({ length: 40 }, (_, k) => ({ id: 1000 + p * 40 + k, kind: "other", width: "10", height: "5", count: "20", wallId: 100 + p * 20 })) })) };
const worstLen = encodeState(worst).length;

// ===== H) کارایی =====
const t0 = Date.now();
const bigWalls = Array.from({ length: 20 }, (_, w) => ({ id: w + 1, wallIndex: w, heightCm: 500, widthCm: 5000, roll: { id: "c", width: 30, length: 3000 }, type: "plain", pieces: Array.from({ length: 40 }, () => ({ widthCm: 1000, heightCm: 500, count: 20 })) }));
const heavy = calculate({ parts: Array.from({ length: 20 }, (_, p) => ({ index: p, walls: bigWalls })) });
const ms = Date.now() - t0;
check(ms < 1500, "حالت سنگین کند است", ms + "ms");

console.log(`compared ${compared} random walls and ${swept} typed-number cases against the reference`);
console.log(`share link: normal house ${urlLen} chars, worst case ${worstLen} chars; heavy calc ${ms} ms (${heavy.totalRolls} rolls)`);
if (bugs.length) { console.log(`\n${bugs.length} PROBLEM(S):`); bugs.forEach((b) => console.log(" -", b)); process.exitCode = 1; } else console.log("ALL FUZZ CHECKS PASSED");
