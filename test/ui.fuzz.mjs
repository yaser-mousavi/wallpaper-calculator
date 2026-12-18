import { build } from "esbuild";
import fs from "fs";
import os from "os";
import path from "path";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { JSDOM } = require(process.env.JSDOM_PATH || "jsdom");

const root = process.cwd();
const outfile = path.join(os.tmpdir(), "wc-ui-fuzz-bundle.js");
await build({
  stdin: {
    contents: `import { createRoot } from "react-dom/client"; import { act, StrictMode } from "react"; import App from "./src/App.jsx";
      window.__act = act;
      window.__mount = (el, strict) => { globalThis.IS_REACT_ACT_ENVIRONMENT = true; const r = createRoot(el); act(() => r.render(strict ? <StrictMode><App /></StrictMode> : <App />)); return r; };`,
    resolveDir: root, loader: "jsx",
  },
  bundle: true, platform: "browser", format: "iife", outfile, jsx: "automatic",
  define: { "process.env.NODE_ENV": '"development"' }, logLevel: "error",
});
const code = fs.readFileSync(outfile, "utf8");

let seed = Number(process.env.SEED || 20261203);
const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (arr) => arr[ri(0, arr.length - 1)];

const problems = new Map();
const report = (kind, info = "") => { const k = kind; if (!problems.has(k)) problems.set(k, { n: 0, info }); problems.get(k).n++; };

function makeWindow(url = "http://localhost/") {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url, runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  w.TextEncoder ??= TextEncoder;
  w.TextDecoder ??= TextDecoder;
  w.confirm = () => true;
  w.eval(code);
  w.__errors = [];
  const orig = w.console.error;
  w.console.error = (...a) => { w.__errors.push(String(a[0]).slice(0, 160)); };
  return w;
}

// ---------- مرجع مستقل از روی وضعیت ذخیره‌شده ----------
const num = (s) => { const n = Number(String(s)); return Number.isFinite(n) && n > 0 ? n : 0; };
const inR = (s, a, b) => { const n = num(s); return n >= a && n <= b; };
const ROLLS = { "53x10": [530, 10000], "70x10": [700, 10000], "70x7": [700, 7000], "100x10": [1000, 10000] };
const allow = (type, h) => { const t = type === "plain" ? [50, 100, 200] : [150, 200, 300]; return h <= 3000 ? t[0] : h <= 4000 ? t[1] : h <= 5000 ? t[2] : null; };
function oracle(state) {
  const out = { walls: [], tooHigh: false, papers: new Set(), pieces: 0 };
  for (const part of state.parts) {
    const validIds = new Set();
    for (const w of part.walls) {
      let roll;
      if (w.rollId === "custom") {
        if (!inR(w.customWidth, 0.3, 1.5) || !inR(w.customLength, 3, 30)) continue;
        roll = [Math.round(num(w.customWidth) * 1000), Math.round(num(w.customLength) * 1000)];
      } else roll = ROLLS[w.rollId];
      if (!inR(w.height, 1, 20) || !inR(w.width, 0.1, 50)) continue;
      const hMm = Math.round(num(w.height) * 1000), wMm = Math.round(num(w.width) * 1000);
      const a = allow(w.type, hMm);
      if (a === null || hMm + a > roll[1]) { out.tooHigh = true; continue; }
      const strips = Math.ceil(wMm / roll[0]);
      const per = Math.floor(roll[1] / (hMm + a));
      out.walls.push({ rolls: Math.ceil(strips / per), name: w.name.trim() });
      out.papers.add(`${roll[0]}x${roll[1]}|${w.type}`);
      validIds.add(w.id);
    }
    for (const p of part.pieces) if (inR(p.width, 0.1, 10) && inR(p.height, 0.1, 5) && inR(p.count, 1, 20) && validIds.size) out.pieces++;
  }
  return out;
}

const faDigits = (s) => s.replace(/[۰-۹]/g, (d) => "۰۱۲۳۴۵۶۷۸۹".indexOf(d)).replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/[٬,]/g, "");
const firstInt = (s) => { const m = faDigits(s).match(/\d+/); return m ? Number(m[0]) : NaN; };

const VALUES = ["", "2.45", "2,45", "۲.۴۵", "٢٫٤٥", "0", ".", "5.", "99999999", "abc", "1e5", "-3", "٠.٥", "2.455", "5.3", "10.6", "50", "51", "0.09", "0.1", "20", "20.01", "4.99", "5", "5.01", "1.2.3", "0.53", "0.68", "10.05", "3", "7", " 2.45 ", "٣.٠٥", "1", "2.5", "2.3", "2.35"];
const NAMES = ["", "اتاق دختر", "x".repeat(50), "<b>x</b>", "a'\"b", "😀 تخت", "   ", "دیوار تخت"];

function runSequence(w, strict, steps) {
  w.localStorage.clear();
  w.document.body.innerHTML = '<div id="root"></div>';
  const el = w.document.getElementById("root");
  const act = w.__act;
  const doc = w.document;
  const reactRoot = w.__mount(el, strict);

  const setInput = (input, v) => {
    const setter = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, "value").set;
    act(() => { setter.call(input, v); input.dispatchEvent(new w.Event("input", { bubbles: true })); });
  };
  const setSelect = (sel, v) => {
    const setter = Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, "value").set;
    act(() => { setter.call(sel, v); sel.dispatchEvent(new w.Event("change", { bubbles: true })); });
  };
  const click = (b) => act(() => { b.dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  const q = (s) => [...doc.querySelectorAll(s)];

  for (let i = 0; i < steps; i++) {
    const op = ri(1, 100);
    let desc = "";
    try {
      if (op <= 38) {
        const ins = q('input[inputmode]');
        if (ins.length) { const input = pick(ins); const v = pick(VALUES); setInput(input, v); desc = `type ${JSON.stringify(v)}`; }
      } else if (op <= 44) {
        const ins = q(".area-head input, .name-input");
        if (ins.length) setInput(pick(ins), pick(NAMES));
      } else if (op <= 54) {
        const bs = q("button.add").filter((b) => /دیوار دیگه|Another wall|بخش|area/i.test(b.textContent)); if (bs.length) click(pick(bs));
      } else if (op <= 60) {
        const bs = q("button.add").filter((b) => /قسمت|piece/i.test(b.textContent)); if (bs.length) click(pick(bs));
      } else if (op <= 68) {
        const bs = q("button.x"); if (bs.length) click(pick(bs));
      } else if (op <= 78) {
        const bs = q(".toggle button"); if (bs.length) click(pick(bs));
      } else if (op <= 88) {
        const ss = q("select"); if (ss.length) { const s = pick(ss); setSelect(s, pick([...s.options]).value); }
      } else if (op <= 92) {
        const sp = q(".spare input")[0]; if (sp) setInput(sp, pick(["", "0", "1", "2", "3", "20", "21", "99"]));
      } else if (op <= 95) {
        const ls = q(".lang-switch input"); if (ls.length) click(pick(ls));
      } else if (op <= 97) {
        const bs = q("button.pill"); if (bs.length) click(pick(bs.filter((b) => !/پاک|Clear/.test(b.textContent)))) ;
      } else if (op === 98) {
        const bs = q("button.pill.danger"); if (bs.length) click(bs[0]);
      }
    } catch (e) { report("exception در رابط", `${desc} → ${String(e).slice(0, 120)}`); return reactRoot; }

    const text = el.textContent;
    for (const bad of ["NaN", "undefined", "Infinity", "[object", "null"]) if (text.includes(bad)) report(`متن «${bad}» روی صفحه`, text.slice(Math.max(0, text.indexOf(bad) - 40), text.indexOf(bad) + 40));

    // ---- مقایسه با مرجع از روی وضعیت ذخیره‌شده ----
    let state; try { state = JSON.parse(w.localStorage.getItem("wallpaper-calc-v1") || "null"); } catch { report("localStorage خراب نوشته شد"); }
    if (!state) continue;
    const exp = oracle(state);
    const result = el.querySelector(".result");
    const rt = result.textContent;
    if (exp.tooHigh) {
      if (!/نصاب|installer/.test(rt)) report("ارتفاع زیاد ولی پیام نصاب نیامد", rt.slice(0, 100));
      continue;
    }
    if (!exp.walls.length) {
      if (el.querySelectorAll(".res-walls li").length) report("دیوار معتبر نیست ولی نتیجه نشان داده شد");
      continue;
    }
    const rows = [...result.querySelectorAll(".res-part")];
    const multi = exp.papers.size > 1;
    const wallRows = (multi ? rows.slice(0, -1) : rows).flatMap((r) => [...r.querySelectorAll(".res-walls li .line b")]);
    if (wallRows.length !== exp.walls.length) report("تعداد ردیف دیوارها با دیوارهای معتبر نمی‌خواند", `${wallRows.length} vs ${exp.walls.length}`);
    const shown = wallRows.map((b) => firstInt(b.textContent));
    const baseSum = exp.walls.reduce((s, x) => s + x.rolls, 0);
    const shownSum = shown.reduce((s, x) => s + x, 0);
    if (exp.pieces === 0 && shownSum !== baseSum) report("جمع رول دیوارها با مرجع فرق دارد", `app ${shownSum} vs ref ${baseSum}`);
    if (shownSum < baseSum) report("رول کمتر از حداقل لازم", `app ${shownSum} vs ref ${baseSum}`);
    const spare = Math.min(20, parseInt(state.spare, 10) || 0);
    const grand = multi ? [...rows.at(-1).querySelectorAll(".line b")].reduce((s, b) => s + firstInt(b.textContent), 0) : firstInt(result.querySelector(".big")?.textContent || "");
    if (grand !== shownSum + spare * exp.papers.size) report("جمع کل با جمع دیوارها + یدکی نمی‌خواند", `grand ${grand}, walls ${shownSum}, spare ${spare}×${exp.papers.size}`);
    // اسم دیوار در نتیجه
    exp.walls.forEach((x) => { if (x.name && !rt.includes(x.name.slice(0, 30))) report("اسم دیوار در نتیجه نیامد", x.name); });
  }
  return reactRoot;
}

// ===== ۱) توالی‌های تصادفی =====
const w = makeWindow();
const RUNS = Number(process.env.RUNS || 120), STEPS = Number(process.env.STEPS || 45);
for (let r = 0; r < RUNS; r++) {
  const rootNode = runSequence(w, r % 5 === 0, STEPS);
  w.__act(() => rootNode.unmount());
}
for (const msg of new Set(w.__errors)) report("هشدار/خطای React", msg);

// ===== ۲) حالت‌های خاص بارگذاری =====
const scenario = (name, fn) => { try { fn(); } catch (e) { report(`سناریو «${name}» شکست خورد`, String(e).slice(0, 160)); } };
scenario("localStorage خراب", () => {
  const w2 = makeWindow(); w2.localStorage.setItem("wallpaper-calc-v1", "{not json"); const el = w2.document.getElementById("root"); w2.__mount(el, false);
  if (!el.querySelector("h1")) throw new Error("صفحه بالا نیامد");
});
scenario("بازیابی ذخیره خودکار بعد از رفرش", () => {
  const w2 = makeWindow();
  w2.localStorage.setItem("wallpaper-calc-v1", JSON.stringify({ lang: "en", spare: "2", parts: [{ id: 1, name: "Room", walls: [{ id: 2, name: "Bed wall", height: "2.45", width: "5.3", type: "plain", rollId: "53x10", customWidth: "", customLength: "" }], pieces: [] }] }));
  const el = w2.document.getElementById("root"); w2.__mount(el, false);
  const vals = [...el.querySelectorAll("input[inputmode]")].slice(0, 2).map((i) => i.value).join();
  if (vals !== "2.45,5.3") report("ذخیره خودکار برنگشت", vals);
  if (el.querySelector("h1").textContent !== "Wallpaper Calculator") report("زبان ذخیره‌شده برنگشت");
  if (!/Bed wall/.test(el.querySelector(".result").textContent)) report("اسم دیوار ذخیره‌شده برنگشت");
  if (!/5/.test(el.querySelector(".big")?.textContent || "")) report("جمع با یدکی بعد از بازیابی درست نیست", el.querySelector(".big")?.textContent);
});
scenario("hash خراب", () => {
  for (const h of ["#d=!!!", "#d=", "#d=e30", "#d=" + "A".repeat(5000)]) {
    const w2 = makeWindow("http://localhost/" + h); const el = w2.document.getElementById("root"); w2.__mount(el, false);
    if (!el.querySelector("h1")) throw new Error("hash " + h.slice(0, 10));
  }
});
scenario("لینک اشتراک‌گذاری → باز کردن در پنجره جدید", () => {
  const a = makeWindow(); const elA = a.document.getElementById("root"); a.__mount(elA, false);
  const ins = [...elA.querySelectorAll("input[inputmode]")];
  const setter = Object.getOwnPropertyDescriptor(a.HTMLInputElement.prototype, "value").set;
  ins[0].focus();
  a.__act(() => { setter.call(ins[0], "2.45"); ins[0].dispatchEvent(new a.Event("input", { bubbles: true })); });
  a.__act(() => { setter.call(ins[1], "5.3"); ins[1].dispatchEvent(new a.Event("input", { bubbles: true })); });
  const saved = JSON.parse(a.localStorage.getItem("wallpaper-calc-v1"));
  return import("../src/utils.js").then(({ encodeState }) => {
    const b = makeWindow("http://localhost/#d=" + encodeState(saved));
    const elB = b.document.getElementById("root"); b.__mount(elB, false);
    const vals = [...elB.querySelectorAll("input[inputmode]")].slice(0, 2).map((i) => i.value);
    if (vals.join() !== "2.45,5.3") report("لینک اشتراک‌گذاری وضعیت را برنگرداند", vals.join());
    if (b.location.hash) report("بعد از باز کردن لینک، hash پاک نشد");
    // StrictMode: مقداردهی اولیه دو بار اجرا می‌شود
    const c = makeWindow("http://localhost/#d=" + encodeState(saved));
    const elC = c.document.getElementById("root"); c.__mount(elC, true);
    const vc = [...elC.querySelectorAll("input[inputmode]")].slice(0, 2).map((i) => i.value);
    if (vc.join() !== "2.45,5.3") report("در StrictMode لینک اشتراک‌گذاری گم می‌شود", vc.join());
  }).catch((e) => report("سناریوی لینک exception", String(e)));
});

await new Promise((r) => setTimeout(r, 300));
console.log(`ran ${RUNS} sequences × ${STEPS} steps`);
if (problems.size) {
  console.log(`\n${problems.size} KIND(S) OF PROBLEM:`);
  for (const [k, v] of problems) console.log(` - ${k} (×${v.n})  e.g. ${v.info}`);
  process.exitCode = 1;
} else console.log("ALL UI FUZZ CHECKS PASSED");
