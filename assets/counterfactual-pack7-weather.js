'use strict';
/* Research kernels for one-hour weather; scores are calibrated separately. */
(function (root) {
  const version = 'cffdrs-ng-ed143d739c9a-pine-ffmc';
  function min(v, limit, name) {
    if (!Number.isFinite(v) || v < limit) throw new RangeError(name);
    return v;
  }
  function between(v, low, high, name) {
    min(v, low, name);
    if (v > high) throw new RangeError(name);
    return v;
  }
  // Decimal comparison with ties to even, as in the pinned Python code.
  function roundTenth(x) {
    const four = x * 4;
    if (Number.isSafeInteger(four) && four % 2 === 1) return (four * 5 + (four % 4 === 1 ? -1 : 1)) / 20;
    return Number(x.toFixed(1));
  }
  function pineHour(state, weather) {
    const rain = min(weather.rainMm, 0, 'rainMm');
    const rh = between(weather.rhPct, 0, 100, 'rhPct');
    const temp = between(weather.tempC, -60, 65, 'tempC');
    const speed = min(weather.windMs, 0, 'windMs') * 3.6;
    const prev = between(state.moisturePct, 0, 250, 'moisturePct');
    let rainSum = min(state.rainSumMm, 0, 'rainSumMm');
    const dryHours = roundTenth(rain) > 0 || rainSum === 0 ? 0 : min(state.dryHours, 0, 'dryHours') + 1;
    if (dryHours >= 5) rainSum = 0;
    const water = roundTenth(rainSum + rain) <= 0.5 ? 0 : roundTenth(rainSum) > 0.5 ? rain : rainSum + rain - 0.5;
    const wetted = water <= 0 ? prev : Math.min(250, prev +
      42.5 * water * Math.exp(-100 / (251 - prev)) * -Math.expm1(-6.93 / water) +
      0.0015 * Math.max(0, prev - 150) ** 2 * Math.sqrt(water));
    const thermal = 0.18 * (21.1 - temp) * -Math.expm1(-0.115 * rh);
    const adsorption = 0.618 * rh ** 0.753 + 10 * Math.exp((rh - 100) / 10) + thermal;
    const evaporation = 0.942 * rh ** 0.679 + 11 * Math.exp((rh - 100) / 10) + thermal;
    let moisturePct = wetted;
    if (wetted < adsorption || wetted > evaporation) {
      const drying = wetted >= adsorption;
      const equilibrium = drying ? evaporation : adsorption;
      const h = drying ? rh / 100 : 1 - rh / 100;
      const k = 0.1158 * Math.exp(0.0365 * temp) *
        (0.424 * (1 - h ** 1.7) + 0.0694 * Math.sqrt(speed) * (1 - h ** 8));
      moisturePct = equilibrium + (wetted - equilibrium) * 10 ** (-k);
    }
    return { moisturePct, rainSumMm: rainSum + rain, dryHours: dryHours >= 5 ? 0 : dryHours };
  }
  /*
   * Exact one-step input to the pinned hourly FFMC recursion. The native fuel
   * categories use their Scott–Burgan TL1–TL9 moisture-of-extinction values.
   */
  function rothermelDamping(moisturePct, moistureOfExtinctionPct) {
    between(moisturePct, 0, Infinity, 'moisturePct');
    min(moistureOfExtinctionPct, Number.EPSILON, 'moistureOfExtinctionPct');
    const ratio = Math.min(1, moisturePct / moistureOfExtinctionPct);
    return 1 - 2.59 * ratio + 5.11 * ratio ** 2 - 3.52 * ratio ** 3;
  }
  function pairedRainFeatures(initial, hourly, extraRainMm) {
    if (!Array.isArray(hourly) || hourly.length !== 12 || extraRainMm.length !== hourly.length) throw new RangeError('12 hourly weather and rain values required');
    let original = initial;
    let edited = initial;
    let added = 0;
    let sum = 0;
    for (let i = 0; i < hourly.length; i++) {
      const delta = min(extraRainMm[i], 0, 'extraRainMm');
      added += delta;
      original = pineHour(original, hourly[i]);
      edited = pineHour(edited, { ...hourly[i], rainMm: hourly[i].rainMm + delta });
      sum += edited.moisturePct - original.moisturePct;
    }
    return { logDose: Math.log1p(added), meanWetnessPct: sum / hourly.length, finalWetnessPct: edited.moisturePct - original.moisturePct };
  }
  // Volume-normalized radial exponential after landfall. Units: km, hours,
  // m³/h input storm volume rate, and mm/h output per grid centre.
  function cycloneLandRainRate(radiusKm, elapsedH, volumeRate0M3H, decayPerH, radialPerKm, extentKm = 500) {
    min(radiusKm, 0, 'radiusKm');
    min(elapsedH, 0, 'elapsedH');
    min(volumeRate0M3H, 0, 'volumeRate0M3H');
    min(decayPerH, 0, 'decayPerH');
    min(radialPerKm, 0, 'radialPerKm');
    if (!(min(extentKm, 0, 'extentKm') > 0)) throw new RangeError('positive extentKm required');
    if (radiusKm > extentKm || volumeRate0M3H === 0) return 0;
    const x = radialPerKm * extentKm;
    const radialArea = x < 1e-3 ? Math.PI * extentKm ** 2 * (1 - 2 * x / 3 + x ** 2 / 4 - x ** 3 / 15) :
      2 * Math.PI * (-Math.expm1(-x) - x * Math.exp(-x)) / (radialPerKm ** 2);
    return volumeRate0M3H / (1000 * radialArea) * Math.exp(-decayPerH * elapsedH - radialPerKm * radiusKm);
  }
  const out = { version, pineHour, rothermelDamping, pairedRainFeatures, cycloneLandRainRate };
  if (typeof module === 'object' && module.exports) module.exports = out;
  else root.FirePack7Weather = out;
})(typeof globalThis === 'object' ? globalThis : this);
