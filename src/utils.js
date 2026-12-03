import { ROLLS } from "./calc.js";

export const KIND_KEYS = ["windowBelow", "windowAbove", "doorAbove", "wardrobeAbove", "other"];

export const LIMITS = {
  height: { min: 1, max: 20 },
  width: { min: 0.1, max: 50 },
  pieceWidth: { min: 0.1, max: 10 },
  pieceHeight: { min: 0.1, max: 5 },
  count: { min: 1, max: 20 },
  spare: { min: 0, max: 20 },
  rollWidth: { min: 0.3, max: 1.5 },
  rollLength: { min: 3, max: 30 },
};

export const toEnglishDigits = (s) =>
  String(s).replace(/[۰-۹]/g, (d) => "۰۱۲۳۴۵۶۷۸۹".indexOf(d)).replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d));

export const parseNumber = (s) => {
  const n = parseFloat(toEnglishDigits(s));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export const toCm = (v) => Math.round(parseNumber(v) * 1000) / 10;

export const cleanInput = (s, integer = false) => {
  let t = toEnglishDigits(s).replace(/[٫/،,]/g, ".");
  t = t.replace(integer ? /[^0-9]/g : /[^0-9.]/g, "");
  if (!integer) {
    const i = t.indexOf(".");
    if (i !== -1) t = t.slice(0, i + 1) + t.slice(i + 1).replace(/\./g, "");
  }
  return t;
};

export const inRange = (value, min, max) => {
  const n = parseNumber(value);
  return n >= min && n <= max;
};

export const newWall = (id, base = {}) => ({
  id,
  name: "",
  height: base.height || "",
  width: "",
  type: base.type || "plain",
  rollId: base.rollId || ROLLS[0].id,
  customWidth: base.customWidth || "",
  customLength: base.customLength || "",
});

export const newPiece = (id) => ({ id, kind: KIND_KEYS[0], width: "", height: "", count: "1", wallId: 0 });

export const defaultParts = () => [{ id: 1, name: "", walls: [newWall(2)], pieces: [] }];

const toB64 = (str) => {
  let bin = "";
  new TextEncoder().encode(str).forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromB64 = (b64) => {
  const bin = atob(b64.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};

const DEF_WALL = { name: "", height: "", width: "", type: "plain", rollId: ROLLS[0].id, customWidth: "", customLength: "" };
const DEF_PIECE = { kind: KIND_KEYS[0], width: "", height: "", count: "1" };
const omitDefaults = (obj, defaults) => {
  const out = {};
  for (const [k, v] of Object.entries(obj)) if (v !== defaults[k]) out[k] = v;
  return out;
};

export function compactState({ lang, parts, spare }) {
  return {
    ...(lang !== "fa" ? { lang } : {}),
    ...(spare ? { spare } : {}),
    parts: parts.map((p) => ({
      id: p.id,
      ...(p.name ? { name: p.name } : {}),
      walls: p.walls.map(({ id, ...rest }) => ({ id, ...omitDefaults(rest, DEF_WALL) })),
      ...(p.pieces.length ? { pieces: p.pieces.map(({ id, wallId, ...rest }) => ({ id, wallId, ...omitDefaults(rest, DEF_PIECE) })) } : {}),
    })),
  };
}

export const encodeState = (obj) => toB64(JSON.stringify(compactState(obj)));
export const decodeState = (b64) => JSON.parse(fromB64(b64));

const str = (v, max) => String(v ?? "").slice(0, max);
const num = (v, integer) => cleanInput(str(v, 8), integer);

export function sanitize(raw) {
  if (!raw || !Array.isArray(raw.parts) || !raw.parts.length || raw.parts.length > 20) return null;
  let next = 1;
  const parts = raw.parts.map((part) => {
    const wallIds = new Map();
    const walls = (Array.isArray(part?.walls) ? part.walls : []).slice(0, 20).map((w) => {
      const id = next++;
      wallIds.set(w?.id, id);
      return {
        id,
        name: str(w?.name, 30),
        height: num(w?.height),
        width: num(w?.width),
        type: w?.type === "pattern" ? "pattern" : "plain",
        rollId: w?.rollId === "custom" || ROLLS.some((r) => r.id === w?.rollId) ? w.rollId : ROLLS[0].id,
        customWidth: num(w?.customWidth),
        customLength: num(w?.customLength),
      };
    });
    if (!walls.length) walls.push(newWall(next++));
    const pieces = (Array.isArray(part?.pieces) ? part.pieces : []).slice(0, 40).map((p) => ({
      id: next++,
      kind: KIND_KEYS.includes(p?.kind) ? p.kind : KIND_KEYS[0],
      width: num(p?.width),
      height: num(p?.height),
      count: num(p?.count, true) || "1",
      wallId: wallIds.get(p?.wallId) ?? 0,
    }));
    return { id: next++, name: str(part?.name, 30), walls, pieces };
  });
  return { lang: raw.lang === "en" ? "en" : "fa", parts, spare: num(raw.spare, true), nextId: next };
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    /* fall through */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;top:0;left:0;opacity:0";
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
