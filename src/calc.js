export const ROLLS = [
  { id: "53x10", width: 53, length: 1000 },
  { id: "70x10", width: 70, length: 1000 },
  { id: "70x7", width: 70, length: 700 },
  { id: "100x10", width: 100, length: 1000 },
];

export const MAX_HEIGHT_CM = 500;

const TIERS = {
  plain: [
    { upToCm: 300, cm: 5 },
    { upToCm: 400, cm: 10 },
    { upToCm: 500, cm: 20 },
  ],
  pattern: [
    { upToCm: 300, cm: 15 },
    { upToCm: 400, cm: 20 },
    { upToCm: 500, cm: 30 },
  ],
};

export function allowanceFor(type, heightCm) {
  const tier = TIERS[type].find((t) => heightCm <= t.upToCm);
  return tier ? tier.cm : null;
}

export function stripsPerRoll(roll, heightCm, allowanceCm) {
  return Math.floor(roll.length / (heightCm + allowanceCm) + 1e-9);
}

export function pack(lengths, bins, rollLength) {
  const EPS = 1e-6;
  const counts = new Map();
  for (const len of lengths) counts.set(len, (counts.get(len) || 0) + 1);

  let opened = 0;
  for (const len of [...counts.keys()].sort((a, b) => b - a)) {
    let left = counts.get(len);
    while (left > 0) {
      let best = -1;
      for (let i = 0; i < bins.length; i++) {
        if (bins[i] + EPS >= len && (best === -1 || bins[i] < bins[best])) best = i;
      }
      if (best !== -1) {
        const fit = Math.min(left, Math.floor((bins[best] + EPS) / len));
        bins[best] -= fit * len;
        left -= fit;
        continue;
      }
      const perRoll = Math.floor((rollLength + EPS) / len);
      if (perRoll < 1) {
        bins.push(rollLength);
        opened++;
        bins[bins.length - 1] -= len;
        left--;
        continue;
      }
      const fullRolls = Math.floor(left / perRoll);
      const rest = left - fullRolls * perRoll;
      for (let i = 0; i < fullRolls; i++) bins.push(rollLength - perRoll * len);
      if (rest > 0) bins.push(rollLength - rest * len);
      opened += fullRolls + (rest > 0 ? 1 : 0);
      left = 0;
    }
  }
  return opened;
}

export function calculate({ parts }) {
  const partResults = [];
  const totals = new Map();

  for (const part of parts) {
    const walls = [];
    for (const w of part.walls) {
      const allowance = allowanceFor(w.type, w.heightCm);
      const bad = { tooHigh: true, index: part.index, wallIndex: w.wallIndex };
      if (allowance === null) return bad;
      const cut = w.heightCm + allowance;
      if (cut > w.roll.length) return bad;

      const strips = Math.ceil(w.widthCm / w.roll.width - 1e-9);
      const bins = [];
      const rolls = pack(Array(strips).fill(cut), bins, w.roll.length);

      const pieceLengths = [];
      for (const p of w.pieces || []) {
        const pieceAllowance = allowanceFor(w.type, p.heightCm);
        if (pieceAllowance === null) return bad;
        const length = p.heightCm + pieceAllowance;
        if (length > w.roll.length) return bad;
        const n = Math.ceil(p.widthCm / w.roll.width - 1e-9) * p.count;
        for (let i = 0; i < n; i++) pieceLengths.push(length);
      }
      const extraRolls = pack(pieceLengths, bins, w.roll.length);

      const key = `${w.roll.id}|${w.type}`;
      const total = totals.get(key) || { key, roll: w.roll, type: w.type, totalRolls: 0 };
      total.totalRolls += rolls + extraRolls;
      totals.set(key, total);

      walls.push({
        id: w.id,
        wallIndex: w.wallIndex,
        roll: w.roll,
        type: w.type,
        strips,
        perRoll: Math.floor(w.roll.length / cut + 1e-9),
        allowance,
        rolls,
        extraRolls,
        totalRolls: rolls + extraRolls,
        pieceStrips: pieceLengths.length,
      });
    }
    partResults.push({ index: part.index, walls });
  }

  const groupResults = [...totals.values()];
  return {
    partResults,
    groupResults,
    totalRolls: groupResults.reduce((sum, g) => sum + g.totalRolls, 0),
  };
}
