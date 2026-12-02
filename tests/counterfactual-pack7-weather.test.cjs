const test = require('node:test');
const assert = require('node:assert/strict');
const wx = require('../assets/counterfactual-pack7-weather.js');

test('rain changes paired hourly moisture, recovering after a pulse', () => {
  const state = { moisturePct: 15, rainSumMm: 0, dryHours: 0 };
  const hours = Array.from({ length: 12 }, () => ({ tempC: 26, rhPct: 35, windMs: 3, rainMm: 0 }));
  assert.deepEqual(wx.pairedRainFeatures(state, hours, Array(12).fill(0)),
    { logDose: 0, meanWetnessPct: 0, finalWetnessPct: 0 });
  const early = wx.pairedRainFeatures(state, hours, [5, ...Array(11).fill(0)]);
  const late = wx.pairedRainFeatures(state, hours, [...Array(11).fill(0), 5]);
  assert.equal(early.logDose, late.logDose);
  assert.ok(early.meanWetnessPct > 0);
  assert.ok(late.finalWetnessPct > early.finalWetnessPct);
  assert.throws(() => wx.pairedRainFeatures(state, hours, [5]), RangeError);
});

test('cyclone rain integrates to the specified storm volume, including flat profiles', () => {
  for (const gamma of [0, 1e-7, 0.01, 0.07]) {
    const volume = 1.2e9, elapsed = 6, decay = 0.12;
    const extent = 500, dr = 0.05;
    let sum = 0;
    for (let i = 0; i < extent / dr; i++) {
      const r = (i + .5) * dr;
      sum += wx.cycloneLandRainRate(r, elapsed, volume, decay, gamma) * 2 * Math.PI * r * dr * 1000;
    }
    assert.ok(Math.abs(sum / (volume * Math.exp(-decay * elapsed)) - 1) < 2e-6);
    assert.equal(wx.cycloneLandRainRate(501, elapsed, volume, decay, gamma), 0);
  }
});
