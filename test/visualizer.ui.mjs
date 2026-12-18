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
      if (p === "getImageData") return (x, y, ww, hh) => { const d = new w.Uint8ClampedArray(ww * hh * 4); for (let i = 0; i < ww * hh; i++) { d[i * 4] = 200; d[i * 4 + 1] = 195 - ((i % ww) / ww) * 40; d[i * 4 + 2] = 185; d[i * 4 + 3] = 255;
        const x = i % ww, y = Math.floor(i / ww);
        if (x >= 430 && x < 550 && y >= 300 && y < 450) d.fill(110, i * 4, i * 4 + 3); } return { data: d, width: ww, height: hh }; };
      if (p === "putImageData" && self.classList.contains("vz-overlay")) return (img) => {
        self._selection = img;
        self._updates = (self._updates || 0) + 1;
      };
      if (p === "createImageData") return (ww, hh) => new w.ImageData(ww, hh);
      if (p === "canvas") return self;
      return (...a) => { self._calls[p] = (self._calls[p] || 0) + 1; };
    },
    set() { return true; },
  });
};
w.HTMLCanvasElement.prototype.toBlob = function (cb) { cb(new w.Blob(["png"], { type: "image/png" })); };
w.createImageBitmap = async (file) => ({ width: file.name.startsWith("room") ? 800 : 300, height: file.name.startsWith("room") ? 1000 : 300, close() {} });
let downloaded;
w.HTMLAnchorElement.prototype.click = function () { downloaded = this.download; };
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
const pointer = (target, type, x, y, id = 1) => { const ev = new w.MouseEvent(type, { bubbles: true, clientX: x, clientY: y }); Object.defineProperty(ev, "pointerId", { value: id }); act(() => { target.dispatchEvent(ev); }); };
const upload = async (input, name) => { Object.defineProperty(input, "files", { value: [new w.File(["x"], name, { type: "image/jpeg" })], configurable: true }); await act(async () => { input.dispatchEvent(new w.Event("change", { bubbles: true })); await wait(30); }); };

// ۱) رفتن به تب
click(byText(".tabs button", "دیدن روی دیوار"));
ok(!doc.querySelector(".vz").hidden && doc.querySelector(".calc-pane").hidden, "تب «دیدن روی دیوار» باز می‌شود و ماشین‌حساب مخفی می‌شود");
ok(!doc.querySelector(".vz select, .vz input[inputmode=decimal]"), "پیش‌نمایش به اندازه‌های ماشین‌حساب نیاز ندارد");

// ۲) آپلود عکس‌ها
const files = doc.querySelectorAll('.vz input[type="file"]');
// Complete the obsolete request last. It must not replace the new photo.
const decode = w.createImageBitmap;
let finishOld;
w.createImageBitmap = (file) => file.name === "old.jpg"
  ? new Promise((resolve) => { finishOld = resolve; })
  : decode(file);
await upload(files[0], "old.jpg");
await upload(files[0], "room.jpg");
await act(async () => { finishOld({ width: 500, height: 300, close() {} }); await wait(30); });
ok(doc.querySelector(".vz-canvas").width === 800, "بارگذاری دیرتر عکس قبلی، انتخاب جدید را عوض نمی‌کند");
ok(!doc.querySelector(".vz-stage").hidden, "بعد از انتخاب عکس دیوار، صحنه نمایش داده می‌شود");
ok(/عکس کاغذ دیواری رو هم/.test(doc.querySelector(".vz").textContent), "قبل از عکس کاغذ، پیام لازم نمایش داده می‌شود");
await upload(files[1], "paper.jpg");

// ۴) رندر
const result = doc.querySelectorAll(".vz-canvas")[1];
await act(async () => { await wait(500); });
ok((result._calls.putImageData || 0) >= 2, "پیش‌نمایش رندر می‌شود (putImageData روی بوم نتیجه)", JSON.stringify(result._calls));

// ۵) کشیدن گوشه
const overlay = doc.querySelector(".vz-overlay");
const before = result._calls.putImageData;
pointer(overlay, "pointerdown", 98, 100); pointer(overlay, "pointermove", 70, 70); pointer(overlay, "pointerup", 70, 70);
await act(async () => { await wait(400); });
ok(result._calls.putImageData > before, "بعد از جابه‌جا کردن گوشه، دوباره رندر کامل می‌شود");

// ۶) قلم، برگشت، پاک کردن
click(byText(".vz .toggle button", "جداسازی دستی"));
const undoBtn = byText(".vz .pill", "برگشت");
ok(undoBtn.disabled, "قبل از هر کشیدنی «برگشت» غیرفعال است");
pointer(overlay, "pointerdown", 200, 300); pointer(overlay, "pointermove", 220, 320); pointer(overlay, "pointerup", 220, 320);
ok(!byText(".vz .pill", "برگشت").disabled, "بعد از یک خط قلم «برگشت» فعال می‌شود");
const selectedPixel = (x, y) => Array.from(overlay._selection.data.slice((y * 800 + x) * 4, (y * 800 + x) * 4 + 4));
ok(selectedPixel(300, 500).join() === "255,255,255,61", "انتخاب دستی با سفید کم‌رنگ مشخص می‌شود");
click(byText(".vz .pill", "برگشت"));
ok(byText(".vz .pill", "برگشت").disabled, "بعد از برگشت دوباره غیرفعال می‌شود");
const eraser = doc.querySelector(".vz-brush input[type=checkbox]");
ok(!eraser.checked && result.style.visibility === "hidden", "قلم روی عکس اصلی با حفظ وسیله شروع می‌کند");
pointer(overlay, "pointerdown", 150, 200);
pointer(overlay, "pointerdown", 250, 200, 2);
pointer(overlay, "pointermove", 350, 200, 2);
pointer(overlay, "pointerup", 350, 200, 2);
pointer(overlay, "pointerup", 150, 200);
const zoom = () => doc.querySelector(".vz-zoom").textContent;
ok(zoom().includes("200%") && undoBtn.disabled, "زوم دو انگشتی بدون ثبت خط");
click(doc.querySelector('[aria-label="نمای کامل"]'));
click(doc.querySelector('[aria-label="بزرگ‌نمایی"]'));
ok(zoom().includes("150%"), "بزرگ‌نمایی با دکمه");
click(byText(".vz-zoom button", "جابه‌جایی"));
pointer(overlay, "pointerdown", 100, 100);
pointer(overlay, "pointermove", 130, 120);
pointer(overlay, "pointerup", 130, 120);
const transform = doc.querySelector(".vz-plane").style.transform;
const offset = Number.parseFloat(transform.split("(")[1]);
ok(undoBtn.disabled && Math.abs(offset - 7.5) < 0.001, "جابه‌جایی بدون قلم", transform);
click(eraser);
ok(eraser.checked, "انتخاب پاک‌کن با یک تیک");
pointer(overlay, "pointerdown", 200, 300); pointer(overlay, "pointerup", 200, 300);
click(eraser);
pointer(overlay, "pointerdown", 150, 200); pointer(overlay, "pointerup", 150, 200);
click(byText(".vz .pill", "دیدن نتیجه"));
ok(result.style.visibility === "visible" && !doc.querySelector(".vz-brush"), "برگشت به پیش‌نمایش");

click(byText(".vz .pill", "تشخیص خودکار"));
await act(async () => { await wait(600); });
ok(doc.querySelector('.vz .check input[type="checkbox"]').checked, "بعد از تشخیص خودکار، قسمت‌های حفظ‌شده نمایش داده می‌شوند");
ok(!/تطبیق نسبت|آینه‌ای|برش عکس|جابه‌جایی افقی|جابه‌جایی عمودی|اندازه واقعی/.test(doc.querySelector(".vz").textContent), "حذف تنظیمات اضافی");
const ranges = [...doc.querySelectorAll('.vz input[type="range"]')];
ok(ranges.length === 5, "فقط مقایسه، حساسیت و سه تنظیم ظاهر باقی مانده");
const sensitivity = ranges[1];
const updates = overlay._updates;
setInput(sensitivity, "90");
await act(async () => { await wait(60); });
ok(overlay._updates > updates && selectedPixel(480, 360)[3] > 0, "نمایش زنده حساسیت بدون کلیک مجدد");
setInput(sensitivity, "20");
setInput(sensitivity, "95");
await act(async () => { await wait(350); });
ok(selectedPixel(480, 360)[3] > 0 && selectedPixel(200, 300)[3] === 61, "آخرین حساسیت و حفظ انتخاب دستی");
// Move the entire left edge to exclude the object.
pointer(overlay, "pointerdown", 70, 70);
pointer(overlay, "pointermove", 350, 70);
pointer(overlay, "pointerup", 350, 70);
pointer(overlay, "pointerdown", 98, 500);
pointer(overlay, "pointermove", 350, 500);
pointer(overlay, "pointerup", 350, 500);
await act(async () => { await wait(350); });
ok(selectedPixel(480, 360)[3] === 0 && selectedPixel(200, 300)[3] === 61, "تشخیص دوباره با کادر جدید و حفظ قلم");
click(undoBtn);
click(undoBtn);
ok(selectedPixel(480, 360)[3] > 0, "برگشت از تغییر کادر و تشخیص");
setInput(sensitivity, "5");
await act(async () => { await wait(350); });
ok(selectedPixel(480, 360)[3] === 0, "کم کردن حساسیت انتخاب خودکار را تغییر می‌دهد");
click(undoBtn);
ok(sensitivity.value === "95" && selectedPixel(480, 360)[3] > 0, "برگشت به حساسیت قبلی");
click(byText(".vz .toggle button", "جداسازی دستی"));
click(doc.querySelector(".vz-brush input[type=checkbox]"));
pointer(overlay, "pointerdown", 290, 230); pointer(overlay, "pointerup", 290, 230);
click(byText(".vz .pill", "دیدن نتیجه"));
click(doc.querySelector(".vz .check input[type=checkbox]"));
setInput(sensitivity, "99");
await act(async () => { await wait(350); });
ok(selectedPixel(480, 360)[3] === 0 && selectedPixel(520, 360)[3] > 0, "پاک‌کن دستی با تغییر حساسیت حفظ می‌شود");
setInput(sensitivity, "90");
click(byText(".vz .pill", "پاک کردن همه"));
await act(async () => { await wait(300); });
ok(selectedPixel(480, 360)[3] === 0 && selectedPixel(200, 300)[3] === 0, "تشخیص قبلی بعد از پاک کردن برنمی‌گردد");
for (const r of ranges) setInput(r, String(Math.round((Number(r.min) + Number(r.max)) / 2)));
for (const c of doc.querySelectorAll('.vz .check input[type="checkbox"]')) click(c);
const save = byText(".vz .pill", "ذخیره یا اشتراک‌گذاری");
ok(save.disabled, "تا آماده شدن تصویر نهایی ذخیره غیرفعال است");
for (let i = 0; i < 30 && save.disabled; i++) await act(async () => { await wait(50); });
ok(!save.disabled, "ذخیره بعد از رندر کامل فعال می‌شود");

// ۹) خروجی
click(save);
await act(async () => { await wait(50); });
ok(urls >= 1 && downloaded === "wallpaper-preview.png", "دکمه ذخیره فایل می‌سازد");

// ۱۰) زبان انگلیسی
click([...doc.querySelectorAll(".lang-switch input")][1]);
ok(/Preview on wall/.test(doc.querySelector(".tabs").textContent) && /See the paper/.test(doc.querySelector(".vz").textContent), "ترجمه انگلیسی تب نمایش");
ok(errors.length === 0, "هیچ خطا یا هشدار React نیامد", errors.slice(0, 3).join(" | "));

const failed = results.filter((r) => !r[0]).length;
console.log(failed ? `\n${failed} FAILED` : "\nALL VISUALIZER UI TESTS PASSED");
process.exit(failed ? 1 : 0);
