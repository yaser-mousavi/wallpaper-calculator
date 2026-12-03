import assert from "node:assert/strict";
import { ROLLS, allowanceFor, stripsPerRoll, pack, calculate } from "./calc.js";

const [r53, r70] = ROLLS;
const wall = (heightCm, widthCm, pieces = [], roll = r53, type = "plain", id = 1, wallIndex = 0) => ({ id, wallIndex, heightCm, widthCm, roll, type, pieces });
const piece = (widthCm, heightCm, count = 1) => ({ widthCm, heightCm, count });
const part = (index, ...walls) => ({ index, walls });

assert.equal(allowanceFor("plain", 300), 5);
assert.equal(allowanceFor("plain", 301), 10);
assert.equal(allowanceFor("plain", 501), null);
assert.equal(allowanceFor("pattern", 450), 30);
assert.equal(stripsPerRoll(r53, 245, 5), 4);
assert.equal(stripsPerRoll(r53, 250, 5), 3);

const a = calculate({ parts: [part(0, wall(230, 500))] });
const aw = a.partResults[0].walls[0];
assert.deepEqual([aw.strips, aw.perRoll, aw.rolls, a.totalRolls], [10, 4, 3, 3]);

const sep = calculate({ parts: [part(0, wall(245, 300, [], r53, "plain", 1, 0), wall(245, 300, [], r53, "plain", 2, 1))] });
assert.equal(sep.partResults[0].walls.length, 2);
assert.deepEqual(sep.partResults[0].walls.map((w) => w.rolls), [2, 2]);
assert.equal(sep.groupResults.length, 1);
assert.equal(sep.totalRolls, 4);

const mixed = calculate({
  parts: [part(0, wall(245, 300, [], r53, "plain", 1, 0), wall(230, 200, [], r70, "pattern", 2, 1))],
});
assert.deepEqual(mixed.partResults[0].walls.map((w) => [w.type, w.rolls]), [["plain", 2], ["pattern", 1]]);
assert.equal(mixed.groupResults.length, 2);

const b = calculate({ parts: [part(0, wall(225, 600, [piece(120, 100)]))] });
const bw = b.partResults[0].walls[0];
assert.deepEqual([bw.rolls, bw.extraRolls, bw.totalRolls, b.totalRolls], [3, 1, 4, 4]);

const c = calculate({ parts: [part(0, wall(260, 1400, [piece(100, 95, 2)]))] });
assert.deepEqual([c.partResults[0].walls[0].perRoll, c.partResults[0].walls[0].rolls, c.partResults[0].walls[0].extraRolls], [3, 9, 0]);

const d = calculate({
  parts: [part(0, wall(245, 1400, [piece(120, 100, 2), piece(120, 40, 2), piece(90, 45, 2), piece(160, 45, 1)]))],
});
assert.deepEqual([d.partResults[0].walls[0].rolls, d.partResults[0].walls[0].extraRolls], [7, 2]);

const own = calculate({
  parts: [part(0, wall(260, 400, [], r53, "plain", 1, 0), wall(245, 424, [piece(100, 95, 2)], r53, "plain", 2, 1))],
});
assert.equal(own.partResults[0].walls[0].extraRolls, 0);
assert.equal(own.partResults[0].walls[1].extraRolls, 1);

const bad = calculate({ parts: [part(2, wall(245, 300), wall(501, 500, [], r53, "plain", 3, 1))] });
assert.deepEqual([bad.tooHigh, bad.index, bad.wallIndex], [true, 2, 1]);
assert.equal(calculate({ parts: [part(0, wall(500, 500))] }).partResults[0].walls[0].perRoll, 1);

assert.equal(pack([100, 100], [205], 1000), 0);
assert.equal(pack([100, 100, 100], [205], 1000), 1);

const fl = calculate({ parts: [part(0, wall(2.45 * 100, 5.3 * 100))] });
assert.deepEqual([fl.partResults[0].walls[0].perRoll, fl.partResults[0].walls[0].strips, fl.totalRolls], [4, 10, 3]);

console.log("calc tests passed");
