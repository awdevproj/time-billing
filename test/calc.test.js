// Run with: npm test
const test = require("node:test");
const assert = require("node:assert/strict");
const { calcDay } = require("../src/calc.js");

const none = { start: "", end: "" };
const window = (start, end) => ({ start, end });
// Hourly rate 100, OB supplement 50 per hour, no bonuses.
const settings = (obSchema) => ({
  timlon: 100, obTillagg: 50, bonus: {},
  obSchema: { vardag: none, lordag: none, sondag: none, ...obSchema },
});
const shift = (start, end, extra = {}) => ({ start, end, rast: 0, obOn: true, obFull: false, bonuses: {}, ...extra });
const check = (c, { workMin, obMin }) => {
  assert.equal(c.workMin, workMin, "arbetade minuter");
  assert.equal(c.obMin, obMin, "OB-minuter");
  assert.equal(c.basePay, (workMin / 60) * 100, "grundlön");
  assert.equal(c.obPay, (obMin / 60) * 50, "OB-tillägg");
};

// 2026-01-05 is a Monday, 2026-01-06 Tuesday, 2026-01-09 Friday.

test("pass 20:00-02:00: båda dygnens OB-fönster täcker 00:00-02:00, varje minut räknas en gång", () => {
  // Fredagens fönster 22:00-03:00 och lördagens 00:00-08:00 överlappar 00:00-02:00.
  const s = settings({ vardag: window("22:00", "03:00"), lordag: window("00:00", "08:00") });
  check(calcDay(shift("20:00", "02:00"), s, "2026-01-09"), { workMin: 360, obMin: 240 });
});

test("pass 00:30-04:00: fönstret 22:00-06:00 startade dygnet innan och ger OB", () => {
  const s = settings({ vardag: window("22:00", "06:00") });
  check(calcDay(shift("00:30", "04:00"), s, "2026-01-06"), { workMin: 210, obMin: 210 });
});

test("pass efter midnatt använder föregående dygns veckodag", () => {
  // Söndagens fönster 20:00-04:00 gäller måndag 01:00-03:00. Måndagens eget fönster är tomt.
  const s = settings({ sondag: window("20:00", "04:00") });
  check(calcDay(shift("01:00", "03:00"), s, "2026-01-05"), { workMin: 120, obMin: 120 });
  // Ett fönster som slutar 04:00 täcker inte ett pass som börjar 04:00.
  check(calcDay(shift("04:00", "06:00"), s, "2026-01-05"), { workMin: 120, obMin: 0 });
});

test("vanligt dagpass utan OB", () => {
  const s = settings({ vardag: window("22:00", "06:00") });
  check(calcDay(shift("08:00", "16:00"), s, "2026-01-06"), { workMin: 480, obMin: 0 });
  // Med OB avstängt för passet blir det 0 även mitt i fönstret.
  check(calcDay(shift("23:00", "03:00", { obOn: false }), s, "2026-01-06"), { workMin: 240, obMin: 0 });
  // Utan inställda OB-tider blir det 0.
  check(calcDay(shift("08:00", "16:00"), settings({}), "2026-01-06"), { workMin: 480, obMin: 0 });
});

test("pass med rast som korsar midnatt: rasten dras först från tid utan OB", () => {
  const s = settings({ vardag: window("22:00", "06:00") });
  // 20:00-02:00: två timmar utan OB (20-22) och fyra med OB (22-02).
  check(calcDay(shift("20:00", "02:00", { rast: 60 }), s, "2026-01-05"), { workMin: 300, obMin: 240 });
  // Rast på 150 minuter: 120 dras från tiden utan OB och 30 från OB.
  check(calcDay(shift("20:00", "02:00", { rast: 150 }), s, "2026-01-05"), { workMin: 210, obMin: 210 });
});

test("helt dygn och heldags-OB", () => {
  const s = settings({ vardag: window("00:00", "00:00") });
  check(calcDay(shift("22:00", "02:00"), s, "2026-01-06"), { workMin: 240, obMin: 240 });
  check(calcDay(shift("10:00", "12:00", { obFull: true }), settings({}), "2026-01-06"), { workMin: 120, obMin: 120 });
});

test("OB-minuter kan aldrig överstiga passets längd", () => {
  const s = settings({ vardag: window("00:00", "00:00"), lordag: window("00:00", "00:00"), sondag: window("00:00", "00:00") });
  for (const date of ["2026-01-05", "2026-01-09", "2026-01-10", "2026-01-11"]) {
    const c = calcDay(shift("20:00", "08:00"), s, date);
    assert.equal(c.obMin, 720, date);
  }
});
