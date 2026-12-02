'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const rain = require('../assets/counterfactual-pack7-rain.js');
const weather = require('../assets/counterfactual-pack7-weather.js');

test('a drawn rainfall depth is conserved within its actual time and area support', () => {
  const q={depthMm:25,startH:10.5,durationH:2,coveredSubpoints:20};
  assert.deepEqual(rain.drawnRain(q),[0,0,0,0,0,0,0,0,0,0,5,10]);
  const whole=rain.drawnRain({...q,startH:4,coveredSubpoints:25});
  assert.equal(whole.reduce((a,b)=>a+b,0),25);
  assert.equal(rain.drawnRain({...q,coveredSubpoints:0}).some(x=>x!==0),false);
});

test('Rothermel damping follows the prescribed cubic and TL1-TL9 extinction moisture', () => {
  for (const [code, mx] of Object.entries(rain.moistureOfExtinctionPct)) {
    for (const ratio of [0, .2, .5, 1, 2]) {
      const r = Math.min(1, ratio);
      const expected = 1 - 2.59 * r + 5.11 * r ** 2 - 3.52 * r ** 3;
      assert.equal(rain.damping(ratio * mx, Number(code)), expected);
    }
  }
  assert.throws(() => rain.damping(10, 180), RangeError);
  assert.throws(() => rain.damping(10, 190), RangeError);
});

test('rain load is the hourly mean and dry rain leaves the pinned trajectory unchanged', () => {
  const state = { moisturePct: 20, rainSumMm: 0, dryHours: 0 };
  const hours = Array.from({ length: 12 }, (_, i) => ({
    tempC: 18 + i, rhPct: 40 + i, windMs: 2, rainMm: 0,
  }));
  const paired = weather.pairedRainFeatures(state, hours, Array(12).fill(0));
  assert.deepEqual(paired, { logDose: 0, meanWetnessPct: 0, finalWetnessPct: 0 });
  const trajectory = Array.from({ length: 12 }, () => 25);
  assert.ok(Math.abs(rain.rainLoad(182, trajectory)-1)<1e-12);
});
test('official hourly replay and the raw-scale ratio yield an exact zero edit and a negative rain change', () => {
  const rain=require('../assets/counterfactual-pack7-rain.js');
  const wx=require('../assets/counterfactual-pack7-weather.js');
  const forcing={fuelCode:186,initial:{moisturePct:12,rainSumMm:0,dryHours:0},
    hourly:Array.from({length:12},()=>({tempC:23,rhPct:40,windMs:3,rainMm:0})),
    extraRainMm:Array(12).fill(0)};
  const certificate={schema:'fire-eye/rain-runtime-v1',trajectoryVersion:wx.version,predictivePass:true,
    interventionSupport:true,rawReferenceValidated:true,theta:-.8,gamma:.4,fuelCodes:[186],maximumAddedRainMm:12};
  assert.deepEqual(rain.rawLogitDelta({certificate,...forcing}),{status:'available',delta:0});
  forcing.extraRainMm[1]=6;
  const expected=-2*rain.trajectories(forcing).deltaDamping;
  assert.ok(expected<0);
  assert.equal(rain.rawLogitDelta({certificate,...forcing}).delta,expected);
  assert.equal(rain.rawLogitDelta({certificate:{...certificate,trajectoryVersion:'legacy'},...forcing}).status,'unavailable');
  assert.equal(rain.rawLogitDelta({certificate:{...certificate,interventionSupport:false},...forcing}).status,'unavailable');
});
