import { useEffect, useMemo, useRef, useState } from "react";
import { useUi } from "../ui.js";
import { buildMips, renderWall, autoMask, detectConnected, refineMask, downscale, downscaleMask, flattenTexture, estimateWall, brushStroke, applyManualMarks, isConvexQuad } from "./engine.js";

const PROCESS_MAX = 1280;
const PREVIEW_SCALE = 0.4;
const FULL_VIEW = { zoom: 1, x: 0, y: 0 };

async function loadImageData(file, maxSide) {
  let src;
  try {
    src = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    src = await new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { resolve(img); setTimeout(() => URL.revokeObjectURL(url), 0); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("decode")); };
      img.src = url;
    });
  }
  const sw = src.width || src.naturalWidth, sh = src.height || src.naturalHeight;
  const f = Math.min(1, maxSide / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * f)), h = Math.max(1, Math.round(sh * f));
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  try { ctx.drawImage(src, 0, 0, w, h); }
  finally { src.close?.(); }
  const d = ctx.getImageData(0, 0, w, h);
  return { width: w, height: h, data: d.data };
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

export default function Visualizer({ hidden }) {
  const { t } = useUi();
  const v = t.vz;

  const [room, setRoom] = useState(null);
  const [paperRaw, setPaperRaw] = useState(null);
  const [quad, setQuad] = useState(null);
  const [tool, setTool] = useState("corners");
  const [maskVersion, setMaskVersion] = useState(0);
  const [interacting, setInteracting] = useState(false);
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState("");
  const uploads = useRef(new Map());
  const [loading, setLoading] = useState(false);
  const liveResult = useRef(null);
  const [error, setError] = useState("");
  const [erase, setErase] = useState(false);
  const [pan, setPan] = useState(false);
  const [view, setView] = useState(FULL_VIEW);
  const editing = tool === "objects";
  const stageRef = useRef(null), cursorRef = useRef(null), pointers = useRef(new Map());
  const [flatten, setFlatten] = useState(true);
  const [seams, setSeams] = useState(false);
  const [shading, setShading] = useState(80);
  const [lightMatch, setLightMatch] = useState(50);
  const [exposure, setExposure] = useState(100);
  const [brush, setBrush] = useState(24);
  const [sens, setSens] = useState(50);
  const [detection, setDetection] = useState(null);
  const [liveMask, setLiveMask] = useState(null);
  const marksRef = useRef(null);
  const previewFrame = useRef(null), latestDetection = useRef(null);
  const [compare, setCompare] = useState(100);
  const [showMask, setShowMask] = useState(false);
  const [canUndo, setCanUndo] = useState(false);

  const resultRef = useRef(null), beforeRef = useRef(null), overlayRef = useRef(null);
  const detectedRef = useRef(null);
  const maskRef = useRef(null), historyRef = useRef([]), dragRef = useRef(null), previewRef = useRef(null);
  const timerRef = useRef(0), tokenRef = useRef(0);

  const pad = room ? Math.round(Math.max(room.width, room.height) * 0.1) : 0;
  const texture = useMemo(() => paperRaw && buildMips(flatten ? flattenTexture(paperRaw) : paperRaw), [paperRaw, flatten]);

  const bump = () => setMaskVersion((x) => x + 1);

  const pickImage = async (input, kind) => {
    const file = input.files?.[0];
    if (!file) return;
    input.value = "";
    // The two inputs can decode concurrently. Only the most recent file
    // from each input owns its result, error and loading state.
    const request = Symbol();
    uploads.current.set(kind, request);
    setError(""); setLoading(true);
    try {
      const img = await loadImageData(file, kind === "room" ? PROCESS_MAX : 1024);
      if (uploads.current.get(kind) !== request) return;
      if (kind === "paper") { setPaperRaw(img); return; }
      latestDetection.current = null;
      liveResult.current = null;
      setDetection(null); setLiveMask(null); marksRef.current = null;
      detectedRef.current = null;
      maskRef.current = new Uint8Array(img.width * img.height);
      historyRef.current = []; setCanUndo(false);
      previewRef.current = downscale(img, PREVIEW_SCALE);
      setView(FULL_VIEW); setPan(false); setErase(false); setShowMask(false); setCompare(100);
      pointers.current.clear(); dragRef.current = null; setInteracting(false);
      setRoom(img); setQuad(defaultQuad(img.width, img.height)); setTool("corners"); bump();
    } catch {
      if (uploads.current.get(kind) === request) setError(v.errorImage);
    } finally {
      if (uploads.current.get(kind) === request) uploads.current.delete(kind);
      setLoading(uploads.current.size > 0);
    }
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
    if (editing) {
      setBusy((status) => status === v.rendering ? "" : status);
      return;
    }
    if (!room || !texture || !quad || !isConvexQuad(quad) || !resultRef.current) return undefined;
    setPending(true);
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      const token = ++tokenRef.current;
      const preview = interacting || !!liveMask;
      const src = preview ? previewRef.current : room;
      const q = quad.map((p) => ({ x: p.x * src.width / room.width, y: p.y * src.height / room.height }));
      // Only brush overrun needs edge refinement. The automatic selection
      // already follows individual pixels and must retain fine details.
      const raw = liveMask || maskRef.current;
      const selection = (liveMask || raw === detectedRef.current) ? raw : refineMask(room, raw, detectedRef.current);
      const mk = preview ? downscaleMask(selection, room.width, room.height, src.width, src.height) : selection;
      setBusy(preview ? "" : v.rendering);
      window.setTimeout(() => {
        if (token !== tokenRef.current) return;
        const wall = estimateWall(quad);
        const res = renderWall({
          room: src, quad: q, ...wall, texture, mask: mk,
          shading: shading / 100, exposure: exposure / 100, lightMatch: lightMatch / 100,
          seams: seams ? { rollWidthCm: wall.tileWidthCm, startCm: 0 } : null,
        }).image;
        const ctx = resultRef.current.getContext("2d");
        const id = new ImageData(res.data, res.width, res.height);
        if (preview) {
          const tmp = document.createElement("canvas"); tmp.width = res.width; tmp.height = res.height;
          tmp.getContext("2d").putImageData(id, 0, 0);
          ctx.drawImage(tmp, 0, 0, room.width, room.height);
        } else ctx.putImageData(id, 0, 0);
        setPending(preview); setBusy("");
      }, 0);
    }, interacting || liveMask ? 0 : 100);
    return () => { window.clearTimeout(timerRef.current); tokenRef.current++; };
  }, [room, texture, quad, shading, exposure, lightMatch, seams, interacting, liveMask, editing, maskVersion, v.rendering]);

  // Update just the edited rectangle while the pointer moves.
  const drawMask = ({ left, top, right, bottom }) => {
    const w = right - left, h = bottom - top;
    if (w <= 0 || h <= 0) return;
    const tint = new ImageData(w, h);
    const selection = liveMask || maskRef.current;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      tint.data[i] = tint.data[i + 1] = tint.data[i + 2] = 255;
      tint.data[i + 3] = selection[(top + y) * room.width + left + x] * 0.24;
    }
    overlayRef.current.getContext("2d").putImageData(tint, pad + left, pad + top);
  };

  useEffect(() => {
    if (!room || !overlayRef.current || !quad) return;
    const c = overlayRef.current, ctx = c.getContext("2d");
    ctx.clearRect(0, 0, c.width, c.height);
    if (editing || showMask) drawMask({ left: 0, top: 0, right: room.width, bottom: room.height });
    if (editing) return;
    const s = c.width / (c.getBoundingClientRect().width || c.width);
    ctx.lineJoin = "round";
    ctx.beginPath();
    quad.forEach((p, i) => (i ? ctx.lineTo(p.x + pad, p.y + pad) : ctx.moveTo(p.x + pad, p.y + pad)));
    ctx.closePath();
    ctx.lineWidth = 4 * s; ctx.strokeStyle = "rgba(0,0,0,.55)"; ctx.stroke();
    ctx.lineWidth = 2 * s; ctx.strokeStyle = isConvexQuad(quad) ? "#fff" : "#ff5a5a"; ctx.stroke();
    quad.forEach((p) => {
      ctx.beginPath(); ctx.arc(p.x + pad, p.y + pad, 11 * s, 0, Math.PI * 2);
      ctx.fillStyle = "#fff"; ctx.fill(); ctx.lineWidth = 3 * s; ctx.strokeStyle = "#a9552f"; ctx.stroke();
    });
  }, [room, quad, tool, showMask, liveMask, maskVersion, pad, hidden]);

  const toPoint = (e) => {
    const c = overlayRef.current, r = c.getBoundingClientRect(), s = c.width / r.width;
    return { x: (e.clientX - r.left) * s - pad, y: (e.clientY - r.top) * s - pad, s };
  };
  const pushHistory = (snapshot = maskRef.current.slice(), corners = quad) => {
    historyRef.current.push({ mask: snapshot, detected: detectedRef.current, marks: marksRef.current, sens, quad: corners });
    if (historyRef.current.length > 12) historyRef.current.shift();
    setCanUndo(true);
  };
  // Translation is a fraction of the viewport, so resizing keeps the same focus.
  const changeView = (start, scale, from = { x: 0, y: 0 }, to = from) => {
    const zoom = Math.max(1, Math.min(8, scale)), limit = (zoom - 1) / 2;
    const axis = (key) => Math.max(-limit, Math.min(limit, to[key] - (from[key] - start[key]) * zoom / start.zoom));
    setView({ zoom, x: axis("x"), y: axis("y") });
    if (zoom === 1) setPan(false);
  };
  const gesture = () => {
    const [a, b = a] = pointers.current.values();
    const rect = stageRef.current.getBoundingClientRect();
    return {
      x: ((a.x + b.x) / 2 - rect.left) / rect.width - 0.5,
      y: ((a.y + b.y) / 2 - rect.top) / rect.height - 0.5,
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
    };
  };
  const hideCursor = () => { if (cursorRef.current) cursorRef.current.hidden = true; };
  const showCursor = (e) => {
    const cursor = cursorRef.current;
    if (!cursor || pan || pointers.current.size > 1) return;
    const rect = stageRef.current.getBoundingClientRect();
    cursor.hidden = false;
    cursor.style.left = (e.clientX - rect.left) + "px";
    cursor.style.top = (e.clientY - rect.top) + "px";
  };
  const stroke = (d, p) => {
    drawMask(brushStroke(maskRef.current, room.width, room.height, d.last, p, d.r, erase, d.marks));
    d.last = p;
  };
  const onDown = (e) => {
    if (!room || e.button !== 0 || pointers.current.size >= 2) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const p = toPoint(e);
    if (!editing) {
      if (dragRef.current) return;
      let best = -1, bd = 34 * p.s;
      quad.forEach((q, i) => { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bd) { bd = d; best = i; } });
      if (best < 0) return;
      if (detection) finishDetection(detection);
      dragRef.current = { index: best, id: e.pointerId, original: quad };
      setInteracting(true);
      return;
    }
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2 || pan || e.shiftKey) {
      // The first touch of a pinch must leave neither a dot nor an undo entry.
      if (dragRef.current?.snapshot) {
        maskRef.current = dragRef.current.snapshot;
        bump();
      }
      hideCursor();
      dragRef.current = { start: gesture(), view };
      return;
    }
    showCursor(e);
    if (maskRef.current === detectedRef.current) maskRef.current = maskRef.current.slice();
    const marks = marksRef.current?.slice() || new Uint8Array(maskRef.current.length);
    const d = { snapshot: maskRef.current.slice(), marks, last: p, r: Math.max(0.75, brush * p.s / 2) };
    dragRef.current = d;
    stroke(d, p);
  };
  const onMove = (e) => {
    const d = dragRef.current;
    if (editing && !d?.start) showCursor(e);
    if (!d) return;
    if (d.index !== undefined) {
      if (e.pointerId !== d.id) return;
      const p = toPoint(e);
      const x = Math.min(room.width * 1.1, Math.max(-room.width * 0.1, p.x)), y = Math.min(room.height * 1.1, Math.max(-room.height * 0.1, p.y));
      const next = quad.map((q, i) => (i === d.index ? { x, y } : q));
      if (isConvexQuad(next)) { d.next = next; setQuad(next); }
      return;
    }
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (d.start) {
      const now = gesture();
      changeView(d.view, d.view.zoom * now.distance / d.start.distance, d.start, now);
    } else stroke(d, toPoint(e));
  };
  const onUp = (e) => {
    const d = dragRef.current;
    if (editing && !pointers.current.delete(e.pointerId)) return;
    if (!editing && d?.id !== e.pointerId) return;
    if (d?.next) {
      if (e.type !== "pointerup") setQuad(d.original);
      else if (detectedRef.current) {
        pushHistory(maskRef.current.slice(), d.original);
        finishDetection({ room, quad: d.next, value: sens });
      }
    }
    if (d?.snapshot) {
      if (e.type === "pointerup") {
        stroke(d, toPoint(e));
        pushHistory(d.snapshot);
        marksRef.current = d.marks;
      } else maskRef.current = d.snapshot;
      bump();
    }
    hideCursor();
    dragRef.current = null;
    setInteracting(false);
  };
  const switchTool = (next, useEraser = false) => {
    if (detection) finishDetection(detection);
    pointers.current.clear(); dragRef.current = null; setInteracting(false);
    setTool(next); setErase(useEraser); setPan(false); setView(FULL_VIEW);
    setShowMask(false); setCompare(100);
  };

  const correctDetection = (useEraser) => {
    switchTool("objects", useEraser);
    // Bring the photo back into reach when the controls are below a tall image.
    window.requestAnimationFrame(() => stageRef.current?.scrollIntoView?.({ block: "nearest" }));
  };

  const undo = () => {
    const prev = historyRef.current.pop();
    if (prev) {
      setDetection(null); setLiveMask(null); setSens(prev.sens);
      if (prev.detected) setQuad(prev.quad);
      maskRef.current = prev.mask; detectedRef.current = prev.detected;
      marksRef.current = prev.marks; bump();
    }
    setCanUndo(historyRef.current.length > 0);
  };
  const clearMask = () => {
    pushHistory(); setDetection(null); setLiveMask(null);
    detectedRef.current = null; marksRef.current = null;
    maskRef.current = new Uint8Array(room.width * room.height); bump();
  };

  const requestDetection = (value, live) => {
    // One undo entry per continuous slider adjustment.
    if (!detection) pushHistory();
    if (!live || !detectedRef.current) setShowMask(true);
    setSens(value);
    setDetection({ value, live, room, quad });
  };
  const finishDetection = (request) => {
    const { room, quad, value } = request;
    const cached = liveResult.current;
    const detected = cached?.request === request ? cached.mask : autoMask(room, quad, value);
    liveResult.current = null;
    latestDetection.current = null;
    detectedRef.current = detected;
    maskRef.current = applyManualMarks(detected, marksRef.current);
    setLiveMask(null); setDetection(null); bump();
  };
  useEffect(() => {
    latestDetection.current = detection;
    if (!detection) { liveResult.current = null; return; }
    // Keep one frame scheduled even when input events arrive faster than
    // the display refreshes. Only the full-resolution pass waits for idle.
    if (detection.live && previewFrame.current === null) {
      previewFrame.current = window.requestAnimationFrame(() => {
        previewFrame.current = null;
        const request = latestDetection.current;
        if (!request?.live) return;
        const { value, room, quad } = request;
        const mask = detectConnected(room, quad, value);
        if (mask) {
          liveResult.current = { request, mask };
          setLiveMask(applyManualMarks(mask, marksRef.current));
          return;
        }
        const small = previewRef.current;
        const corners = quad.map(({ x, y }) => ({ x: x * small.width / room.width, y: y * small.height / room.height }));
        const preview = autoMask(small, corners, value);
        const full = downscaleMask(preview, small.width, small.height, room.width, room.height);
        setLiveMask(applyManualMarks(full, marksRef.current));
      });
    }
    const timer = window.setTimeout(() => finishDetection(detection), detection.live ? 200 : 20);
    return () => window.clearTimeout(timer);
  }, [detection]);
  useEffect(() => () => {
    window.cancelAnimationFrame(previewFrame.current);
    previewFrame.current = null;
  }, []);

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
          <label className="file"><span>{v.pickRoom}</span><input type="file" accept="image/*" onChange={(e) => pickImage(e.target, "room")} /></label>
          <label className="file"><span>{v.pickPaper}</span><input type="file" accept="image/*" onChange={(e) => pickImage(e.target, "paper")} /></label>
        </div>
        {error && <small className="err">{error}</small>}
        {(loading || busy || (detection && !detection.live)) && <small className="words" role="status">{loading ? v.loading : detection ? v.detecting : busy}</small>}
      </div>

      <div className="card">
        {!room && <p className="muted">{v.empty}</p>}
        {room && (
          <div className="toggle" role="group" aria-label={v.tools}>
            {[["corners", v.toolCorners], ["objects", v.toolPaint]].map(([k, label]) => (
              <button key={k} type="button" className={tool === k ? "on" : ""} aria-pressed={tool === k} onClick={() => switchTool(k)}>{label}</button>
            ))}
          </div>
        )}
        <div ref={stageRef} className="vz-stage" style={stageStyle} hidden={!room} dir="ltr">
          <div className="vz-plane" style={{ transform: "translate(" + view.x * 100 + "%," + view.y * 100 + "%) scale(" + view.zoom + ")" }}>
            <canvas ref={beforeRef} className="vz-canvas" style={inner} />
            <canvas ref={resultRef} className="vz-canvas" style={{ ...inner, visibility: editing ? "hidden" : "visible", clipPath: "inset(0 " + (100 - compare) + "% 0 0)" }} />
            <canvas ref={overlayRef} className="vz-overlay" style={{ cursor: pan ? "grab" : undefined }}
              onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
              onLostPointerCapture={onUp} onPointerLeave={hideCursor} />
          </div>
          {editing && !pan && <span ref={cursorRef} className="vz-cursor" hidden style={{ width: brush, height: brush, borderColor: "white", borderStyle: erase ? "dashed" : "solid" }} />}
        </div>
        {room && (
          <>
            {editing ? (
              <>
                <div className="vz-zoom" dir="ltr">
                  <button type="button" aria-label={v.zoomOut} disabled={view.zoom <= 1} onClick={() => changeView(view, view.zoom / 1.5)}>−</button>
                  <button type="button" aria-label={v.resetZoom} onClick={() => changeView(view, 1)}>{Math.round(view.zoom * 100)}%</button>
                  <button type="button" aria-label={v.zoomIn} disabled={view.zoom >= 8} onClick={() => changeView(view, view.zoom * 1.5)}>+</button>
                  {view.zoom > 1 && <button type="button" aria-pressed={pan} onClick={() => setPan(!pan)}>{v.pan}</button>}
                </div>
                <div className="vz-brush">
                  <label className="check"><input type="checkbox" checked={erase} onChange={(e) => { setErase(e.target.checked); setPan(false); }} /> {v.toolErase}</label>
                  <Slider label={v.brush} value={brush} min={2} max={90} suffix="px" onChange={setBrush} />
                </div>
                <small className="muted">
                  {!pan && detectedRef.current && <strong>{erase ? v.removeSelection : v.addSelection} · </strong>}
                  {pan ? v.pan : erase ? v.eraseHint : v.paintHint}
                </small>
              </>
            ) : (
              <>
                <small className="muted">{v.cornersHint}</small>
                {texture && <div className="slider" dir="ltr">
                  <span>{v.before} ⟷ {v.after}</span>
                  <input type="range" min="0" max="100" value={compare} onChange={(e) => setCompare(Number(e.target.value))} aria-label={v.compare} />
                </div>}
              </>
            )}
            <div className="actions">
              {editing
                ? <button type="button" className="pill" onClick={() => switchTool("corners")}>{v.done}</button>
                : <button type="button" className="pill" onClick={() => requestDetection(sens, false)} disabled={!!detection}>{v.auto}</button>}
              <button type="button" className="pill" onClick={undo} disabled={!canUndo}>{v.undo}</button>
              <button type="button" className="pill danger" onClick={clearMask}>{v.clearMask}</button>
            </div>
            {!editing && <>
              <Slider label={v.sens} value={sens} onChange={(value) => requestDetection(value, true)} />
              {detectedRef.current && (
                <div role="group" aria-label={v.correctDetection}>
                  <h3>{v.correctDetection}</h3>
                  <div className="grid2">
                    <button type="button" className="pill" onClick={() => correctDetection(false)}>＋ {v.addSelection}</button>
                    <button type="button" className="pill" onClick={() => correctDetection(true)}>− {v.removeSelection}</button>
                  </div>
                </div>
              )}
              <label className="check"><input type="checkbox" checked={showMask} onChange={(e) => setShowMask(e.target.checked)} /> {v.showMask}</label>
            </>}
          </>
        )}
        {room && !texture && <small className="err">{v.needPaper}</small>}
      </div>

      {ready && !editing && <div className="card">
        <h2>{v.look}</h2>
        <Slider label={v.shading} value={shading} onChange={setShading} />
        <Slider label={v.lightMatch} value={lightMatch} onChange={setLightMatch} />
        <Slider label={v.exposure} value={exposure} min={60} max={140} onChange={setExposure} />
        <label className="check"><input type="checkbox" checked={seams} onChange={(e) => setSeams(e.target.checked)} /> {v.seams}</label>
        <label className="check"><input type="checkbox" checked={flatten} onChange={(e) => setFlatten(e.target.checked)} /> {v.flatten}</label>
      </div>}

      {ready && !editing && (
        <div className="card">
          <button type="button" className="pill" disabled={loading || pending || !!busy || !!detection} onClick={exportPng}>{v.save}</button>
          <small className="muted">{v.disclaimer}</small>
        </div>
      )}
    </section>
  );
}
