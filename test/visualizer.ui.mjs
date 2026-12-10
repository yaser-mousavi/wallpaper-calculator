import { build } from "esbuild";
import fs from "fs";
import os from "os";
import path from "path";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { JSDOM } = require(process.env.JSDOM_PATH || "jsdom");
const outfile = path.join(os.tmpdir(), "wc-viz-ui-bundle.js");
await build({
  stdin: { contents: `import { createRoot } from "react-dom/client"; import { act } from "react"; import App from "./src/App.jsx"; window.__act = act; window.__mount = (el) => { globalThis.IS_REACT_ACT_ENVIRONMENT = true; const r = createRoot(el); act(() => r.render(<App />)); return r; };`, resolveDir: process.cwd(), loader: "jsx" },
  bundle: true, platform: "browser", format: "iife", outfile, jsx: "automatic", define: { "process.env.NODE_ENV": '"development"' }, logLevel: "error",
});

const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: "http://localhost/", runScripts: "outside-only", pretendToBeVisual: true });
const w = dom.window;
const errors = [];
w.console.error = (...a) => errors.push(String(a[0]).slice(0, 140));
w.confirm = () => true;

// ---- شبیه‌ساز canvas و عکس ----
w.ImageData = class { constructor(a, b, c) { if (a instanceof w.Uint8ClampedArray) { this.data = a; this.width = b; this.height = c; } else { this.width = a; this.height = b; this.data = new w.Uint8ClampedArray(a * b * 4); } } };
w.HTMLCanvasElement.prototype.getContext = function () {
  const self = this; self._calls = self._calls || {};
  return new Proxy({}, {
    get(_, p) {
      if (p === "getImageData") return (x, y, ww, hh) => { const d = new w.Uint8ClampedArray(ww * hh * 4); for (let i = 0; i < ww * hh; i++) { d[i * 4] = 200; d[i * 4 + 1] = 195 - ((i % ww) / ww) * 40; d[i * 4 + 2] = 185; d[i * 4 + 3] = 255; } return { data: d, width: ww, height: hh }; };
      if (p === "createImageData") return (ww, hh) => new w.ImageData(ww, hh);
      if (p === "canvas") return self;
      return (...a) => { self._calls[p] = (self._calls[p] || 0) + 1; };
    },
    set() { return true; },
  });
};
w.HTMLCanvasElement.prototype.toBlob = function (cb) { cb(new w.Blob(["png"], { type: "image/png" })); };
w.createImageBitmap = async (file) => ({ width: file.name.startsWith("room") ? 800 : 300, height: file.name.startsWith("room") ? 1000 : 300, close() {} });
let urls = 0; w.URL.createObjectURL = () => { urls++; return "blob:x"; }; w.URL.revokeObjectURL = () => {};
w.Element.prototype.getBoundingClientRect = function () { const c = this.width && this.height ? this : null; return c ? { left: 0, top: 0, width: c.width / 2, height: c.height / 2, right: c.width / 2, bottom: c.height / 2 } : { left: 0, top: 0, width: 400, height: 400, right: 400, bottom: 400 }; };

w.MessageChannel = MessageChannel;
w.eval(fs.readFileSync(outfile, "utf8"));
const el = w.document.getElementById("root"), act = w.__act;
w.__mount(el);

const doc = w.document;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const results = []; const ok = (c, n, e = "") => { results.push([c, n, e]); console.log(c ? "PASS" : "FAIL", n, c ? "" : e); };
const setInput = (input, v) => { const set = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, "value").set; act(() => { set.call(input, v); input.dispatchEvent(new w.Event("input", { bubbles: true })); }); };
const click = (b) => act(() => { b.dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
const byText = (sel, text) => [...doc.querySelectorAll(sel)].find((b) => b.textContent.includes(text));
const pointer = (target, type, x, y) => { const ev = new w.MouseEvent(type, { bubbles: true, clientX: x, clientY: y }); Object.defineProperty(ev, "pointerId", { value: 1 }); act(() => { target.dispatchEvent(ev); }); };
const upload = async (input, name) => { Object.defineProperty(input, "files", { value: [new w.File(["x"], name, { type: "image/jpeg" })], configurable: true }); await act(async () => { input.dispatchEvent(new w.Event("change", { bubbles: true })); await wait(30); }); };

// ۰) ماشین‌حساب: یک دیوار معتبر وارد کن تا گزینه «اندازه از ماشین‌حساب» ساخته شود
const hIn = [...doc.querySelectorAll('.wall input')].find((i) => i.placeholder === "مثلاً ۲.۴۵"), wIn = [...doc.querySelectorAll('.wall input')].find((i) => i.placeholder === "مثلاً ۵.۳");
setInput(hIn, "2.45"); setInput(wIn, "1.4");

// ۱) رفتن به تب
click(byText(".tabs button", "دیدن روی دیوار"));
ok(!doc.querySelector(".vz").hidden && doc.querySelector(".calc-pane").hidden, "تب «دیدن روی دیوار» باز می‌شود و ماشین‌حساب مخفی می‌شود");
const select = doc.querySelector(".vz select");
ok(select && select.options.length === 2, "گزینه «اندازه از ماشین‌حساب» ساخته شد", String(select?.options.length));

// ۲) آپلود عکس‌ها
const files = doc.querySelectorAll('.vz input[type="file"]');
await upload(files[0], "room.jpg");
ok(!doc.querySelector(".vz-stage").hidden, "بعد از انتخاب عکس دیوار، صحنه نمایش داده می‌شود");
ok(/عکس کاغذ دیواری رو هم/.test(doc.querySelector(".vz").textContent), "قبل از عکس کاغذ، پیام لازم نمایش داده می‌شود");
await upload(files[1], "paper.jpg");

// ۳) اندازه از ماشین‌حساب
const sel = doc.querySelector(".vz select");
act(() => { const set = Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, "value").set; set.call(sel, sel.options[1].value); sel.dispatchEvent(new w.Event("change", { bubbles: true })); });
const vzInputs = () => [...doc.querySelectorAll('.vz input[inputmode="decimal"]')];
ok(vzInputs()[0].value === "1.4" && vzInputs()[1].value === "2.45" && vzInputs()[2].value === "0.53", "اندازه دیوار و عرض رول از ماشین‌حساب پر می‌شود", vzInputs().map((i) => i.value).join());

// ۴) رندر
const result = doc.querySelectorAll(".vz-canvas")[1];
await act(async () => { await wait(500); });
ok((result._calls.putImageData || 0) >= 2, "پیش‌نمایش رندر می‌شود (putImageData روی بوم نتیجه)", JSON.stringify(result._calls));

// ۵) کشیدن گوشه
const overlay = doc.querySelector(".vz-overlay");
const before = result._calls.putImageData;
pointer(overlay, "pointerdown", 88, 100); pointer(overlay, "pointermove", 70, 70); pointer(overlay, "pointerup", 70, 70);
await act(async () => { await wait(400); });
ok(result._calls.putImageData > before, "بعد از جابه‌جا کردن گوشه، دوباره رندر کامل می‌شود");

// ۶) قلم، برگشت، پاک کردن
click(byText(".vz .toggle button", "حفظ وسیله"));
const undoBtn = byText(".vz .pill", "برگشت");
ok(undoBtn.disabled, "قبل از هر کشیدنی «برگشت» غیرفعال است");
pointer(overlay, "pointerdown", 200, 300); pointer(overlay, "pointermove", 220, 320); pointer(overlay, "pointerup", 220, 320);
ok(!byText(".vz .pill", "برگشت").disabled, "بعد از یک خط قلم «برگشت» فعال می‌شود");
click(byText(".vz .pill", "برگشت"));
ok(byText(".vz .pill", "برگشت").disabled, "بعد از برگشت دوباره غیرفعال می‌شود");
click(byText(".vz .toggle button", "پاک‌کن")); pointer(overlay, "pointerdown", 200, 300); pointer(overlay, "pointerup", 200, 300);

// ۷) تشخیص خودکار و تطبیق نسبت
click(byText(".vz .pill", "تشخیص خودکار"));
await act(async () => { await wait(1500); });
ok(doc.querySelector('.vz .check input[type="checkbox"]').checked, "بعد از تشخیص خودکار، قسمت‌های حفظ‌شده نمایش داده می‌شوند");
click(byText(".vz .pill", "تطبیق نسبت"));

// ۸) اسلایدرها و گزینه‌ها
const ranges = [...doc.querySelectorAll('.vz input[type="range"]')];
ok(ranges.length >= 9, "اسلایدرها ساخته شده‌اند", String(ranges.length));
for (const r of ranges.slice(0, 6)) setInput(r, String(Math.round((Number(r.min) + Number(r.max)) / 2)));
click(byText(".vz .toggle button", "آینه‌ای")); click(byText(".vz .toggle button", "تکرار"));
for (const c of doc.querySelectorAll('.vz .check input[type="checkbox"]')) act(() => { c.dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
await act(async () => { await wait(500); });

// ۹) خروجی
click(byText(".vz .pill", "ذخیره یا اشتراک‌گذاری"));
await act(async () => { await wait(50); });
ok(urls >= 1, "دکمه ذخیره فایل می‌سازد");

// ۱۰) زبان انگلیسی
click([...doc.querySelectorAll(".lang-switch input")][1]);
ok(/Preview on wall/.test(doc.querySelector(".tabs").textContent) && /See the paper/.test(doc.querySelector(".vz").textContent), "ترجمه انگلیسی تب نمایش");
ok(errors.length === 0, "هیچ خطا یا هشدار React نیامد", errors.slice(0, 3).join(" | "));

const failed = results.filter((r) => !r[0]).length;
console.log(failed ? `\n${failed} FAILED` : "\nALL VISUALIZER UI TESTS PASSED");
process.exit(failed ? 1 : 0);
