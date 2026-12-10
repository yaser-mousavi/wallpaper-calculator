import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useUi } from "../ui.js";
import NumberField from "../components/NumberField.jsx";
import { parseNumber } from "../utils.js";
import { buildMips, renderWall, autoMask, downscale, downscaleMask, flattenTexture, fitAspect, isConvexQuad } from "./engine.js";

const PROCESS_MAX = 1280;
const PREVIEW_SCALE = 0.4;
const VZ_LIMITS = { wallW: { min: 0.3, max: 30 }, wallH: { min: 1, max: 6 }, paperW: { min: 0.1, max: 2 } };

async function loadImageData(file, maxSide) {
  let src;
  try {
    src = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    src = await new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { resolve(img); setTimeout(() => URL.revokeObjectURL(url), 0); };
      img.onerror = () => reject(new Error("decode"));
      img.src = url;
    });
  }
  const sw = src.width || src.naturalWidth, sh = src.height || src.naturalHeight;
  const f = Math.min(1, maxSide / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * f)), h = Math.max(1, Math.round(sh * f));
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(src, 0, 0, w, h);
  if (src.close) src.close();
  const d = ctx.getImageData(0, 0, w, h);
  return { width: w, height: h, data: d.data };
}

function cropImage(img, l, r, t, b) {
  const x0 = Math.round((img.width * l) / 100), x1 = Math.round(img.width * (1 - r / 100));
  const y0 = Math.round((img.height * t) / 100), y1 = Math.round(img.height * (1 - b / 100));
  const w = Math.max(8, x1 - x0), h = Math.max(8, y1 - y0);
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = ((y0 + y) * img.width + (x0 + x)) * 4, d = (y * w + x) * 4;
    out[d] = img.data[s]; out[d + 1] = img.data[s + 1]; out[d + 2] = img.data[s + 2]; out[d + 3] = 255;
  }
  return { width: w, height: h, data: out };
}

function stamp(mask, w, h, cx, cy, r, paint) {
  const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(w - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(h - 1, Math.ceil(cy + r));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
    if (d > r) continue;
    const a = d < r * 0.7 ? 255 : 255 * (1 - (d - r * 0.7) / (r * 0.3)), i = y * w + x;
    mask[i] = paint ? Math.max(mask[i], a) : Math.min(mask[i], 255 - a);
  }
}

const defaultQuad = (w, h) => [{ x: w * 0.12, y: h * 0.1 }, { x: w * 0.88, y: h * 0.1 }, { x: w * 0.88, y: h * 0.9 }, { x: w * 0.12, y: h * 0.9 }];

function Slider({ label, value, onChange, min = 0, max = 100, suffix = "%" }) {
  return (
    <label className="slider">
      <span>{label} <b>{value}{suffix}</b></span>
      <input type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

export default function Visualizer({ hidden, wallOptions }) {
  const { t, fmt } = useUi();
  const v = t.vz;

  const [room, setRoom] = useState(null);
  const [paperRaw, setPaperRaw] = useState(null);
  const [quad, setQuad] = useState(null);
  const [tool, setTool] = useState("corners");
  const [maskVersion, setMaskVersion] = useState(0);
  const [interacting, setInteracting] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [wallW, setWallW] = useState("");
  const [wallH, setWallH] = useState("2.45");
  const [paperW, setPaperW] = useState("0.53");
  const [source, setSource] = useState("");
  const [crop, setCrop] = useState({ l: 0, r: 0, t: 0, b: 0 });
  const [tile, setTile] = useState("repeat");
  const [flatten, setFlatten] = useState(true);
  const [seams, setSeams] = useState(false);
  const [offX, setOffX] = useState(0);
  const [offY, setOffY] = useState(0);
  const [shading, setShading] = useState(80);
  const [lightMatch, setLightMatch] = useState(50);
  const [exposure, setExposure] = useState(100);
  const [brush, setBrush] = useState(4);
  const [sens, setSens] = useState(50);
  const [compare, setCompare] = useState(100);
  const [showMask, setShowMask] = useState(false);
  const [canUndo, setCanUndo] = useState(false);

  const resultRef = useRef(null), beforeRef = useRef(null), overlayRef = useRef(null);
  const maskRef = useRef(null), historyRef = useRef([]), dragRef = useRef(null), previewRef = useRef(null);
  const timerRef = useRef(0), tintRef = useRef(null), tokenRef = useRef(0);

  const pad = room ? Math.round(Math.max(room.width, room.height) * 0.1) : 0;
  const wallWm = parseNumber(wallW), wallHm = parseNumber(wallH), paperWm = parseNumber(paperW);
  const sizesOk = wallWm >= VZ_LIMITS.wallW.min && wallWm <= VZ_LIMITS.wallW.max && wallHm >= VZ_LIMITS.wallH.min && wallHm <= VZ_LIMITS.wallH.max && paperWm >= VZ_LIMITS.paperW.min && paperWm <= VZ_LIMITS.paperW.max;

  const texture = useMemo(() => {
    if (!paperRaw) return null;
    const cropped = cropImage(paperRaw, crop.l, crop.r, crop.t, crop.b);
    return buildMips(flatten ? flattenTexture(cropped) : cropped);
  }, [paperRaw, crop, flatten]);

  const bump = () => setMaskVersion((x) => x + 1);

  const onPickRoom = async (file) => {
    if (!file) return;
    setError(""); setBusy(v.loading);
    try {
      const img = await loadImageData(file, PROCESS_MAX);
      maskRef.current = new Uint8Array(img.width * img.height);
      historyRef.current = []; setCanUndo(false);
      previewRef.current = downscale(img, PREVIEW_SCALE);
      setRoom(img); setQuad(defaultQuad(img.width, img.height)); setTool("corners"); bump();
    } catch { setError(v.errorImage); }
    setBusy("");
  };
  const onPickPaper = async (file) => {
    if (!file) return;
    setError(""); setBusy(v.loading);
    try { setPaperRaw(await loadImageData(file, 1024)); setCrop({ l: 0, r: 0, t: 0, b: 0 }); } catch { setError(v.errorImage); }
    setBusy("");
  };

  const onPickSource = (id) => {
    setSource(id);
    const o = wallOptions.find((x) => x.id === id);
    if (!o) return;
    setWallW(String(o.widthCm / 100)); setWallH(String(o.heightCm / 100)); setPaperW(String(o.rollWidthCm / 100));
  };

  // اندازه‌ی بوم‌ها و عکس «قبل»
  useEffect(() => {
    if (!room || !resultRef.current) return;
    resultRef.current.width = room.width; resultRef.current.height = room.height;
    beforeRef.current.width = room.width; beforeRef.current.height = room.height;
    overlayRef.current.width = room.width + 2 * pad; overlayRef.current.height = room.height + 2 * pad;
    const id = new ImageData(new Uint8ClampedArray(room.data), room.width, room.height);
    beforeRef.current.getContext("2d").putImageData(id, 0, 0);
    resultRef.current.getContext("2d").putImageData(id, 0, 0);
  }, [room, pad]);

  // رندر (کم‌وضوح هنگام کشیدن، کامل بعد از رها کردن)
  useEffect(() => {
    if (!room || !texture || !quad || !sizesOk || !isConvexQuad(quad) || !resultRef.current) return undefined;
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      const token = ++tokenRef.current;
      const preview = interacting;
      const src = preview ? previewRef.current : room;
      const k = src.width / room.width;
      const q = quad.map((p) => ({ x: p.x * k, y: p.y * k }));
      const mk = preview ? downscaleMask(maskRef.current, room.width, room.height, src.width, src.height) : maskRef.current;
      setBusy(preview ? "" : v.rendering);
      window.setTimeout(() => {
        if (token !== tokenRef.current) return;
        const res = renderWall({
          room: src, quad: q, wallW: wallWm * 100, wallH: wallHm * 100, texture, tileWidthCm: paperWm * 100, tile,
          offsetX: (offX / 100) * paperWm * 100, offsetY: (offY / 100) * paperWm * 100 * texture.aspect, mask: mk,
          shading: shading / 100, exposure: exposure / 100, lightMatch: lightMatch / 100,
          seams: seams ? { rollWidthCm: paperWm * 100, startCm: (offX / 100) * paperWm * 100 } : null,
        }).image;
        const ctx = resultRef.current.getContext("2d");
        const id = new ImageData(res.data, res.width, res.height);
        if (preview) {
          const tmp = document.createElement("canvas"); tmp.width = res.width; tmp.height = res.height;
          tmp.getContext("2d").putImageData(id, 0, 0);
          ctx.drawImage(tmp, 0, 0, room.width, room.height);
        } else ctx.putImageData(id, 0, 0);
        setBusy("");
      }, 0);
    }, interacting ? 0 : 150);
    return () => { window.clearTimeout(timerRef.current); tokenRef.current++; };
  }, [room, texture, quad, sizesOk, wallWm, wallHm, paperWm, tile, offX, offY, shading, exposure, lightMatch, seams, interacting, maskVersion, v.rendering]);

  // رسم لایه‌ی کنترل (قاب دیوار، دستگیره‌ها، رنگ ماسک)
  useEffect(() => {
    if (!room || !overlayRef.current || !quad) return;
    const c = overlayRef.current, ctx = c.getContext("2d");
    ctx.clearRect(0, 0, c.width, c.height);
    if (tool !== "corners" || showMask) {
      if (!tintRef.current) tintRef.current = document.createElement("canvas");
      const tc = tintRef.current; tc.width = room.width; tc.height = room.height;
      const td = new ImageData(room.width, room.height), m = maskRef.current;
      for (let i = 0; i < m.length; i++) if (m[i] > 8) { td.data[i * 4] = 255; td.data[i * 4 + 1] = 40; td.data[i * 4 + 2] = 40; td.data[i * 4 + 3] = m[i] * 0.5; }
      tc.getContext("2d").putImageData(td, 0, 0);
      ctx.drawImage(tc, pad, pad);
    }
    const s = c.width / (c.getBoundingClientRect().width || c.width);
    ctx.lineJoin = "round";
    ctx.beginPath();
    quad.forEach((p, i) => (i ? ctx.lineTo(p.x + pad, p.y + pad) : ctx.moveTo(p.x + pad, p.y + pad)));
    ctx.closePath();
    ctx.lineWidth = 4 * s; ctx.strokeStyle = "rgba(0,0,0,.55)"; ctx.stroke();
    ctx.lineWidth = 2 * s; ctx.strokeStyle = isConvexQuad(quad) ? "#fff" : "#ff5a5a"; ctx.stroke();
    if (tool === "corners") quad.forEach((p) => {
      ctx.beginPath(); ctx.arc(p.x + pad, p.y + pad, 11 * s, 0, Math.PI * 2);
      ctx.fillStyle = "#fff"; ctx.fill(); ctx.lineWidth = 3 * s; ctx.strokeStyle = "#a9552f"; ctx.stroke();
    });
  }, [room, quad, tool, showMask, maskVersion, pad]);

  const toPoint = (e) => {
    const c = overlayRef.current, r = c.getBoundingClientRect(), s = c.width / r.width;
    return { x: (e.clientX - r.left) * s - pad, y: (e.clientY - r.top) * s - pad, s };
  };
  const pushHistory = () => {
    historyRef.current.push(maskRef.current.slice());
    if (historyRef.current.length > 12) historyRef.current.shift();
    setCanUndo(true);
  };
  const onDown = (e) => {
    if (!room) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const p = toPoint(e);
    if (tool === "corners") {
      let best = -1, bd = 34 * p.s;
      quad.forEach((q, i) => { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bd) { bd = d; best = i; } });
      if (best < 0) return;
      dragRef.current = { index: best };
    } else {
      pushHistory();
      const r = (brush / 100) * room.width;
      stamp(maskRef.current, room.width, room.height, p.x, p.y, r, tool === "paint");
      dragRef.current = { last: p, r }; bump();
    }
    setInteracting(true);
  };
  const onMove = (e) => {
    const d = dragRef.current;
    if (!d) return;
    const p = toPoint(e);
    if (d.index !== undefined) {
      const x = Math.min(room.width * 1.1, Math.max(-room.width * 0.1, p.x)), y = Math.min(room.height * 1.1, Math.max(-room.height * 0.1, p.y));
      const next = quad.map((q, i) => (i === d.index ? { x, y } : q));
      if (isConvexQuad(next)) setQuad(next);
    } else {
      const dist = Math.hypot(p.x - d.last.x, p.y - d.last.y), steps = Math.max(1, Math.ceil(dist / (d.r / 4)));
      for (let i = 1; i <= steps; i++) stamp(maskRef.current, room.width, room.height, d.last.x + ((p.x - d.last.x) * i) / steps, d.last.y + ((p.y - d.last.y) * i) / steps, d.r, tool === "paint");
      d.last = p; bump();
    }
  };
  const onUp = () => { dragRef.current = null; setInteracting(false); };

  const undo = () => {
    const prev = historyRef.current.pop();
    if (prev) { maskRef.current = prev; bump(); }
    setCanUndo(historyRef.current.length > 0);
  };
  const clearMask = () => { pushHistory(); maskRef.current = new Uint8Array(room.width * room.height); bump(); };
  const runAuto = () => {
    setBusy(v.detecting);
    window.setTimeout(() => { pushHistory(); maskRef.current = autoMask(room, quad, sens); setShowMask(true); bump(); setBusy(""); }, 20);
  };
  const fit = () => {
    if (!sizesOk) return;
    const f = fitAspect(quad, wallWm * 100, wallHm * 100);
    if (isConvexQuad(f)) setQuad(f);
  };

  const exportPng = async () => {
    const c = document.createElement("canvas"); c.width = room.width; c.height = room.height;
    c.getContext("2d").drawImage(resultRef.current, 0, 0);
    const blob = await new Promise((res) => c.toBlob(res, "image/png"));
    if (!blob) return;
    const file = new File([blob], "wallpaper-preview.png", { type: "image/png" });
    try {
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: t.title }); return; }
    } catch (e) { if (e?.name === "AbortError") return; }
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = "wallpaper-preview.png"; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const ready = room && texture;
  const stageStyle = room ? { aspectRatio: `${room.width + 2 * pad} / ${room.height + 2 * pad}` } : undefined;
  const inner = room ? { left: `${(pad / (room.width + 2 * pad)) * 100}%`, top: `${(pad / (room.height + 2 * pad)) * 100}%`, width: `${(room.width / (room.width + 2 * pad)) * 100}%`, height: `${(room.height / (room.height + 2 * pad)) * 100}%` } : {};

  return (
    <section className="vz" hidden={hidden}>
      <div className="card">
        <h2>{v.title}</h2>
        <p className="muted small">{v.intro}</p>
        <div className="grid2">
          <label className="file"><span>{v.pickRoom}</span><input type="file" accept="image/*" onChange={(e) => onPickRoom(e.target.files?.[0])} /></label>
          <label className="file"><span>{v.pickPaper}</span><input type="file" accept="image/*" onChange={(e) => onPickPaper(e.target.files?.[0])} /></label>
        </div>
        {error && <small className="err">{error}</small>}
        {busy && <small className="words" role="status">{busy}</small>}
      </div>

      <div className="card">
        <h2>{v.wall}</h2>
        {wallOptions.length > 0 && (
          <label className="field">
            <span>{v.fromCalc}</span>
            <select value={source} onChange={(e) => onPickSource(e.target.value)}>
              <option value="">{v.manual}</option>
              {wallOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
        )}
        <div className="grid3b">
          <NumberField label={v.wallW} value={wallW} onChange={setWallW} limit={VZ_LIMITS.wallW} example={t.exWidth} tip={t.meterTip} />
          <NumberField label={v.wallH} value={wallH} onChange={setWallH} limit={VZ_LIMITS.wallH} example={t.exHeight} tip={t.meterTip} />
          <NumberField label={v.paperW} value={paperW} onChange={setPaperW} limit={VZ_LIMITS.paperW} example={t.exRollW} tip={t.rollWidthTip} />
        </div>
        <small className="muted">{v.paperWHint}</small>
      </div>

      <div className="card">
        {!room && <p className="muted">{v.empty}</p>}
        <div className="vz-stage" style={stageStyle} hidden={!room} dir="ltr">
          <canvas ref={beforeRef} className="vz-canvas" style={inner} />
          <canvas ref={resultRef} className="vz-canvas" style={{ ...inner, clipPath: `inset(0 ${100 - compare}% 0 0)` }} />
          <canvas ref={overlayRef} className="vz-overlay" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} />
        </div>
        {room && (
          <>
            <div className="slider" dir="ltr">
              <span>{v.before} ⟷ {v.after}</span>
              <input type="range" min="0" max="100" value={compare} onChange={(e) => setCompare(Number(e.target.value))} aria-label={v.compare} />
            </div>
            <div className="toggle" role="group" aria-label={v.tools}>
              {[["corners", v.toolCorners], ["paint", v.toolPaint], ["erase", v.toolErase]].map(([k, label]) => (
                <button key={k} type="button" className={tool === k ? "on" : ""} onClick={() => setTool(k)}>{label}</button>
              ))}
            </div>
            {tool === "corners" && <small className="muted">{v.cornersHint}</small>}
            {tool !== "corners" && <Slider label={v.brush} value={brush} min={1} max={15} onChange={setBrush} />}
            <div className="actions">
              <button type="button" className="pill" onClick={runAuto} disabled={!sizesOk}>{v.auto}</button>
              <button type="button" className="pill" onClick={undo} disabled={!canUndo}>{v.undo}</button>
              <button type="button" className="pill danger" onClick={clearMask}>{v.clearMask}</button>
              <button type="button" className="pill" onClick={fit} disabled={!sizesOk}>{v.fit}</button>
            </div>
            <Slider label={v.sens} value={sens} onChange={setSens} />
            <label className="check"><input type="checkbox" checked={showMask} onChange={(e) => setShowMask(e.target.checked)} /> {v.showMask}</label>
          </>
        )}
        {room && !texture && <small className="err">{v.needPaper}</small>}
        {room && texture && !sizesOk && <small className="err">{v.needSizes}</small>}
      </div>

      <div className="card">
        <h2>{v.look}</h2>
        <Slider label={v.shading} value={shading} onChange={setShading} />
        <Slider label={v.lightMatch} value={lightMatch} onChange={setLightMatch} />
        <Slider label={v.exposure} value={exposure} min={60} max={140} onChange={setExposure} />
        <div className="toggle" role="group" aria-label={v.tile}>
          <button type="button" className={tile === "repeat" ? "on" : ""} onClick={() => setTile("repeat")}>{v.tileRepeat}</button>
          <button type="button" className={tile === "mirror" ? "on" : ""} onClick={() => setTile("mirror")}>{v.tileMirror}</button>
        </div>
        <Slider label={v.offX} value={offX} onChange={setOffX} />
        <Slider label={v.offY} value={offY} onChange={setOffY} />
        <label className="check"><input type="checkbox" checked={seams} onChange={(e) => setSeams(e.target.checked)} /> {v.seams}</label>
        <label className="check"><input type="checkbox" checked={flatten} onChange={(e) => setFlatten(e.target.checked)} /> {v.flatten}</label>
        <details className="advanced">
          <summary>{v.cropTitle}</summary>
          <p className="muted small">{v.cropHint}</p>
          <Slider label={v.cropL} value={crop.l} max={45} onChange={(x) => setCrop((c) => ({ ...c, l: x }))} />
          <Slider label={v.cropR} value={crop.r} max={45} onChange={(x) => setCrop((c) => ({ ...c, r: x }))} />
          <Slider label={v.cropT} value={crop.t} max={45} onChange={(x) => setCrop((c) => ({ ...c, t: x }))} />
          <Slider label={v.cropB} value={crop.b} max={45} onChange={(x) => setCrop((c) => ({ ...c, b: x }))} />
        </details>
      </div>

      {ready && (
        <div className="card">
          <button type="button" className="pill" onClick={exportPng}>{v.save}</button>
          <small className="muted">{v.disclaimer}</small>
        </div>
      )}
    </section>
  );
}
