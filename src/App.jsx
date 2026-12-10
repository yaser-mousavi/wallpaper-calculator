import { useEffect, useMemo, useRef, useState } from "react";
import { ROLLS, MAX_HEIGHT_CM, calculate } from "./calc.js";
import { T } from "./i18n.js";
import { UI } from "./ui.js";
import NumberField from "./components/NumberField.jsx";
import Result from "./components/Result.jsx";
import Visualizer from "./visualizer/Visualizer.jsx";
import {
  KIND_KEYS,
  LIMITS,
  parseNumber,
  toCm,
  inRange,
  newWall,
  newPiece,
  defaultParts,
  encodeState,
  decodeState,
  sanitize,
  copyText,
} from "./utils.js";

const STORAGE_KEY = "wallpaper-calc-v1";

function loadInitial() {
  try {
    const m = window.location.hash.match(/^#d=(.+)$/);
    if (m) {
      const fromLink = sanitize(decodeState(m[1]));
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      if (fromLink) return fromLink;
    }
  } catch {
    /* ignore */
  }
  try {
    const saved = sanitize(JSON.parse(localStorage.getItem(STORAGE_KEY)));
    if (saved) return saved;
  } catch {
    /* ignore */
  }
  return null;
}

let initialCache;
const loadInitialOnce = () => {
  if (initialCache === undefined) initialCache = loadInitial();
  return initialCache;
};

export default function App() {
  const [initial] = useState(loadInitialOnce);
  const [lang, setLang] = useState(initial?.lang ?? "fa");
  const [parts, setParts] = useState(initial?.parts ?? defaultParts());
  const [spare, setSpare] = useState(initial?.spare ?? "");
  const [view, setView] = useState("calc");
  const [notice, setNotice] = useState("");
  const idRef = useRef(initial?.nextId ?? 10);
  const nextKey = () => ++idRef.current;
  const t = T[lang];

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = t.dir;
  }, [lang, t.dir]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ lang, parts, spare }));
    } catch {
      /* ignore */
    }
  }, [lang, parts, spare]);

  const fmt = (n) => Number(n).toLocaleString(lang === "fa" ? "fa-IR" : "en-US", { maximumFractionDigits: 2 });
  const describe = (v) => {
    const total = Math.round(v * 100);
    const m = Math.floor(total / 100);
    const cm = total % 100;
    const join = t.and ? ` ${t.and} ` : " ";
    if (m > 0 && cm > 0) return `${fmt(m)} ${t.m}${join}${fmt(cm)} ${t.cm}`;
    if (m > 0) return `${fmt(m)} ${t.m}`;
    return `${fmt(cm)} ${t.cm}`;
  };
  const rollLabel = (roll) =>
    lang === "fa" ? `${fmt(roll.width)} سانت × ${fmt(roll.length / 100)} متر` : `${fmt(roll.width)} cm × ${fmt(roll.length / 100)} m`;
  const typeShort = (type) => (type === "plain" ? t.plain : t.pattern);
  const paperLabel = (roll, type) => `${typeShort(type)} ${rollLabel(roll)}`;

  const resolveRoll = (w) => {
    if (w.rollId !== "custom") return ROLLS.find((r) => r.id === w.rollId) || ROLLS[0];
    if (!inRange(w.customWidth, LIMITS.rollWidth.min, LIMITS.rollWidth.max)) return null;
    if (!inRange(w.customLength, LIMITS.rollLength.min, LIMITS.rollLength.max)) return null;
    const width = Math.round(toCm(w.customWidth));
    const length = Math.round(toCm(w.customLength));
    return { id: `custom-${width}-${length}`, width, length };
  };
  const isValidWall = (w) =>
    Boolean(resolveRoll(w)) && inRange(w.height, LIMITS.height.min, LIMITS.height.max) && inRange(w.width, LIMITS.width.min, LIMITS.width.max);
  const isValidPiece = (p) =>
    inRange(p.width, LIMITS.pieceWidth.min, LIMITS.pieceWidth.max) &&
    inRange(p.height, LIMITS.pieceHeight.min, LIMITS.pieceHeight.max) &&
    inRange(p.count, LIMITS.count.min, LIMITS.count.max);
  const ownerWall = (part, p) => part.walls.find((w) => w.id === p.wallId && isValidWall(w)) || part.walls.find(isValidWall);

  const partTitle = (index) => {
    const name = parts[index]?.name.trim();
    return `${t.area} ${fmt(index + 1)}${name ? ` · ${name}` : ""}`;
  };

  const spareCount = Math.min(LIMITS.spare.max, parseInt(spare, 10) || 0);
  const wallTitle = (pi, wi) => {
    const name = parts[pi]?.walls[wi]?.name.trim();
    return `${t.wall} ${fmt(wi + 1)}${name ? ` · ${name}` : ""}`;
  };

  const updatePart = (id, key, value) => setParts((l) => l.map((p) => (p.id === id ? { ...p, [key]: value } : p)));
  const updateWall = (partId, wallId, key, value) =>
    setParts((l) =>
      l.map((p) => (p.id === partId ? { ...p, walls: p.walls.map((w) => (w.id === wallId ? { ...w, [key]: value } : w)) } : p))
    );
  const addPart = () =>
    setParts((l) => {
      const last = l[l.length - 1]?.walls.slice(-1)[0];
      return [...l, { id: nextKey(), name: "", walls: [newWall(nextKey(), last)], pieces: [] }];
    });
  const addWall = (partId) =>
    setParts((l) =>
      l.map((p) => (p.id === partId ? { ...p, walls: [...p.walls, newWall(nextKey(), p.walls[p.walls.length - 1])] } : p))
    );
  const removeWall = (partId, wallId) =>
    setParts((l) => l.map((p) => (p.id === partId ? { ...p, walls: p.walls.filter((w) => w.id !== wallId) } : p)));
  const addPiece = (partId) =>
    setParts((l) => l.map((p) => (p.id === partId ? { ...p, pieces: [...p.pieces, newPiece(nextKey())] } : p)));
  const updatePiece = (partId, id, key, value) =>
    setParts((l) =>
      l.map((p) => (p.id === partId ? { ...p, pieces: p.pieces.map((x) => (x.id === id ? { ...x, [key]: value } : x)) } : p))
    );
  const removePiece = (partId, id) =>
    setParts((l) => l.map((p) => (p.id === partId ? { ...p, pieces: p.pieces.filter((x) => x.id !== id) } : p)));

  const result = useMemo(() => {
    const pieceInfo = [];
    const partsInput = parts
      .map((part, index) => {
        const walls = [];
        part.walls.forEach((w, wallIndex) => {
          const roll = resolveRoll(w);
          if (!roll || !isValidWall(w)) return;
          walls.push({
            id: w.id,
            wallIndex,
            heightCm: toCm(w.height),
            widthCm: toCm(w.width),
            roll,
            type: w.type,
            pieces: [],
          });
        });
        for (const p of part.pieces) {
          if (!isValidPiece(p)) continue;
          const owner = ownerWall(part, p);
          const target = owner && walls.find((x) => x.id === owner.id);
          if (!target) continue;
          const count = parseNumber(p.count);
          target.pieces.push({ widthCm: toCm(p.width), heightCm: toCm(p.height), count });
          pieceInfo.push({
            id: p.id,
            wallId: target.id,
            title: t.kinds[p.kind],
            dims: `${fmt(parseNumber(p.width))} × ${fmt(parseNumber(p.height))} ${t.m}${count > 1 ? ` ×${fmt(count)}` : ""}`,
          });
        }
        return { index, walls };
      })
      .filter((p) => p.walls.length);
    if (!partsInput.length) return null;
    return { ...calculate({ parts: partsInput }), pieceInfo };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parts, lang]);

  const wallOptions = useMemo(() => {
    const list = [];
    parts.forEach((part, pi) => part.walls.forEach((w, wi) => {
      const roll = resolveRoll(w);
      if (roll && isValidWall(w)) list.push({ id: `${part.id}-${w.id}`, label: `${partTitle(pi)} · ${wallTitle(pi, wi)}`, widthCm: toCm(w.width), heightCm: toCm(w.height), rollWidthCm: roll.width });
    }));
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parts, lang]);

  const issues = useMemo(() => {
    const list = [];
    if (!parts.some((p) => p.walls.some(isValidWall))) return list;
    parts.forEach((part, pi) => {
      part.walls.forEach((w, wi) => {
        if (!isValidWall(w)) list.push(t.incomplete(`${partTitle(pi)} · ${wallTitle(pi, wi)}`));
      });
      part.pieces.forEach((p, i) => {
        if (!isValidPiece(p) || !ownerWall(part, p)) list.push(t.incomplete(`${partTitle(pi)} · ${t.piece} ${fmt(i + 1)}`));
      });
    });
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parts, lang]);

  const summary = useMemo(() => {
    if (!result || result.tooHigh) return "";
    const lines = [];
    for (const pr of result.partResults) {
      lines.push(partTitle(pr.index));
      for (const w of pr.walls) {
        const extra = w.extraRolls > 0 ? ` (${t.incl(fmt(w.extraRolls))})` : "";
        lines.push(`  ${wallTitle(pr.index, w.wallIndex)} (${paperLabel(w.roll, w.type)}): ${fmt(w.totalRolls)} ${t.rollWord}${extra}`);
        for (const x of result.pieceInfo.filter((i) => i.wallId === w.id)) lines.push(`    - ${x.title}: ${x.dims}`);
      }
    }
    const totals = result.groupResults.map((g) => ({ ...g, totalRolls: g.totalRolls + spareCount }));
    if (totals.length > 1) {
      lines.push(`${t.totalByPaper}:`);
      totals.forEach((g) => lines.push(`${paperLabel(g.roll, g.type)}: ${fmt(g.totalRolls)} ${t.rollWord}`));
    } else {
      lines.push(`${fmt(totals[0].totalRolls)} ${t.rollWord}`);
    }
    if (spareCount > 0) lines.push(t.spareNote(fmt(spareCount)));
    return lines.join("\n");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, spareCount, lang]);

  const flash = (msg) => {
    setNotice(msg);
    setTimeout(() => setNotice(""), 2500);
  };
  const shareUrl = () => `${window.location.origin}${window.location.pathname}#d=${encodeState({ lang, parts, spare })}`;
  const onCopyLink = async () => flash((await copyText(shareUrl())) ? t.linkCopied : t.copyFailed);
  const onCopyText = async () => flash((await copyText(summary)) ? t.copied : t.copyFailed);
  const onShare = async () => {
    const url = shareUrl();
    try {
      if (navigator.share) {
        await navigator.share({ title: t.shareTitle, text: summary, url });
        return;
      }
    } catch (e) {
      if (e?.name === "AbortError") return;
    }
    flash((await copyText(url)) ? t.linkCopied : t.copyFailed);
  };
  const onClear = () => {
    if (!window.confirm(t.clearConfirm)) return;
    idRef.current = 10;
    setParts(defaultParts());
    setSpare("");
  };

  return (
    <UI.Provider value={{ t, fmt, describe, lang, paperLabel }}>
      <main className={`app ${lang}`} dir={t.dir} lang={lang}>
        <div className="topbar">
          <h1>{t.title}</h1>
          <div className="lang-switch" role="group" aria-label={t.lang}>
            <label>
              <input type="checkbox" checked={lang === "fa"} onChange={() => setLang("fa")} /> فارسی
            </label>
            <label>
              <input type="checkbox" checked={lang === "en"} onChange={() => setLang("en")} /> English
            </label>
          </div>
        </div>
        <div className="tabs toggle" role="tablist">
          <button type="button" role="tab" aria-selected={view === "calc"} className={view === "calc" ? "on" : ""} onClick={() => setView("calc")}>{t.tabCalc}</button>
          <button type="button" role="tab" aria-selected={view === "viz"} className={view === "viz" ? "on" : ""} onClick={() => setView("viz")}>{t.tabViz}</button>
        </div>
        <div className="calc-pane" hidden={view !== "calc"}>
        <p className="hint">{t.helpShort}</p>

        {parts.map((part, i) => {
          const validWalls = part.walls.map((w, wi) => ({ w, wi })).filter(({ w }) => isValidWall(w));
          return (
            <section className="card" key={part.id}>
              <div className="area-head">
                <strong>{t.area} {fmt(i + 1)}</strong>
                <input value={part.name} maxLength={30} placeholder={t.areaPlaceholder} onChange={(e) => updatePart(part.id, "name", e.target.value)} />
                {parts.length > 1 && (
                  <button type="button" className="x" aria-label={t.remove} onClick={() => setParts((l) => l.filter((x) => x.id !== part.id))}>×</button>
                )}
              </div>

              {part.walls.map((w, wi) => (
                <div className="wall" key={w.id}>
                  <div className="wall-head">
                    <b>{t.wall} {fmt(wi + 1)}</b>
                    <input className="name-input" value={w.name} maxLength={30} placeholder={t.wallNamePlaceholder} onChange={(e) => updateWall(part.id, w.id, "name", e.target.value)} />
                    {part.walls.length > 1 && (
                      <button type="button" className="x" aria-label={t.remove} onClick={() => removeWall(part.id, w.id)}>×</button>
                    )}
                  </div>
                  <div className="grid2">
                    <NumberField
                      label={t.height}
                      value={w.height}
                      onChange={(v) => updateWall(part.id, w.id, "height", v)}
                      limit={LIMITS.height}
                      example={t.exHeight}
                      tip={t.meterTip}
                      warnAbove={MAX_HEIGHT_CM / 100}
                      warnText={t.warnTall}
                    />
                    <NumberField label={t.width} value={w.width} onChange={(v) => updateWall(part.id, w.id, "width", v)} limit={LIMITS.width} example={t.exWidth} tip={t.meterTip} />
                  </div>
                  <div className="grid2">
                    <div className="toggle" role="group" aria-label={t.patternAria}>
                      <button type="button" className={w.type === "plain" ? "on" : ""} onClick={() => updateWall(part.id, w.id, "type", "plain")}>{t.plain}</button>
                      <button type="button" className={w.type === "pattern" ? "on" : ""} onClick={() => updateWall(part.id, w.id, "type", "pattern")}>{t.pattern}</button>
                    </div>
                    <select aria-label={t.rollSize} value={w.rollId} onChange={(e) => updateWall(part.id, w.id, "rollId", e.target.value)}>
                      {ROLLS.map((r) => (
                        <option key={r.id} value={r.id}>{rollLabel(r)}</option>
                      ))}
                      <option value="custom">{t.rollCustom}</option>
                    </select>
                  </div>
                  {w.rollId === "custom" && (
                    <div className="grid2">
                      <NumberField label={t.rollWidth} value={w.customWidth} onChange={(v) => updateWall(part.id, w.id, "customWidth", v)} limit={LIMITS.rollWidth} example={t.exRollW} tip={t.rollWidthTip} />
                      <NumberField label={t.rollLength} value={w.customLength} onChange={(v) => updateWall(part.id, w.id, "customLength", v)} limit={LIMITS.rollLength} example={t.exRollL} tip={t.rollLengthTip} />
                    </div>
                  )}
                </div>
              ))}
              <button type="button" className="add" onClick={() => addWall(part.id)}>{t.addWall}</button>

              <details className="trim" open={part.pieces.length > 0}>
                <summary>
                  {t.trimSummary}
                  {part.pieces.length > 0 && ` (${fmt(part.pieces.length)})`}
                </summary>
                <p className="muted small">{t.trimIntro}</p>
                {part.pieces.map((p, pi) => {
                  const owner = ownerWall(part, p);
                  return (
                    <div className="wall" key={p.id}>
                      <div className="wall-head">
                        <b>{t.piece} {fmt(pi + 1)}</b>
                        <button type="button" className="x" aria-label={t.remove} onClick={() => removePiece(part.id, p.id)}>×</button>
                      </div>
                      {validWalls.length === 0 ? (
                        <small className="err">{t.pieceNoWall}</small>
                      ) : (
                        <div className="grid2">
                          <label className="field">
                            <span>{t.pieceWhere}</span>
                            <select value={owner?.id ?? ""} onChange={(e) => updatePiece(part.id, p.id, "wallId", Number(e.target.value))}>
                              {validWalls.map(({ w, wi }) => (
                                <option key={w.id} value={w.id}>
                                  {wallTitle(i, wi)} ({paperLabel(resolveRoll(w), w.type)})
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="field">
                            <span>{t.pieceType}</span>
                            <select value={p.kind} onChange={(e) => updatePiece(part.id, p.id, "kind", e.target.value)}>
                              {KIND_KEYS.map((k) => (
                                <option key={k} value={k}>{t.kinds[k]}</option>
                              ))}
                            </select>
                          </label>
                        </div>
                      )}
                      <div className="grid3">
                        <NumberField label={t.pWidth} value={p.width} onChange={(v) => updatePiece(part.id, p.id, "width", v)} limit={LIMITS.pieceWidth} example={t.exPieceW} tip={t.meterTip} />
                        <NumberField label={t.pHeight} value={p.height} onChange={(v) => updatePiece(part.id, p.id, "height", v)} limit={LIMITS.pieceHeight} example={t.exPieceH} tip={t.meterTip} />
                        <NumberField label={t.pCount} value={p.count} onChange={(v) => updatePiece(part.id, p.id, "count", v)} limit={LIMITS.count} example={t.exCount} integer />
                      </div>
                    </div>
                  );
                })}
                <button type="button" className="add" onClick={() => addPiece(part.id)}>{t.addPiece}</button>
              </details>
            </section>
          );
        })}
        <button type="button" className="add wide" onClick={addPart}>{t.addArea}</button>

        <section className="card result" aria-live="polite">
          <h2>{t.resultTitle}</h2>
          <Result result={result} issues={issues} partTitle={partTitle} wallTitle={wallTitle} spare={spare} spareCount={spareCount} setSpare={setSpare} />
          <div className="actions">
            <button type="button" className="pill" onClick={onShare}>{t.share}</button>
            <button type="button" className="pill" onClick={onCopyLink}>{t.copyLink}</button>
            <button type="button" className="pill" onClick={onCopyText} disabled={!summary}>{t.copyText}</button>
            <button type="button" className="pill danger" onClick={onClear}>{t.clearAll}</button>
          </div>
          {notice && <small role="status" className="words">{notice}</small>}
        </section>

        <details className="card assumptions">
          <summary>{t.assumptionsTitle}</summary>
          <ul>
            {t.assumptions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </details>
        </div>
        <Visualizer hidden={view !== "viz"} wallOptions={wallOptions} />
      </main>
    </UI.Provider>
  );
}
