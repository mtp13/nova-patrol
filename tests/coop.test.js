const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  generateRoomCode,
  normalizeRoomCode,
  rockShapeFromSeed,
} = require("../game.js");

describe("co-op room codes", () => {
  it("generates 4-character codes without confusing characters", () => {
    for (let i = 0; i < 20; i++) {
      const code = generateRoomCode();
      assert.match(code, /^[A-Z2-9]{4}$/);
      assert.doesNotMatch(code, /[01IO]/);
    }
  });

  it("normalizes valid codes and rejects invalid ones", () => {
    assert.equal(normalizeRoomCode(" k7xp "), "K7XP");
    assert.equal(normalizeRoomCode("ab-23"), "AB23");
    assert.equal(normalizeRoomCode("abc"), null);
    assert.equal(normalizeRoomCode("ABCDE"), null);
    assert.equal(normalizeRoomCode("A0B1"), null);
  });
});

describe("deterministic rock shapes", () => {
  it("produces identical polygons for the same seed", () => {
    const a = rockShapeFromSeed(10, 42);
    const b = rockShapeFromSeed(10, 42);
    const c = rockShapeFromSeed(10, 43);
    assert.deepEqual(a, b);
    assert.notDeepEqual(a, c);
  });
});
