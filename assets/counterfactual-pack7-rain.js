'use strict';
/* Rain moisture bridge. Certification and Preview provenance are separate. */
(function (root) {
  const wx = typeof module === 'object' && module.exports ? require('./counterfactual-pack7-weather.js') : root.FirePack7Weather;
  const version = 'frozen-rain-rothermel-tl-v1';
  const moistureOfExtinctionPct = Object.freeze({
    181: 30, 182: 25, 183: 20, 184: 25, 185: 25,
    186: 25, 187: 25, 188: 35, 189: 35,
  });
  /*
   * Local pre-return research fit from data/experiments/pack7-public-rain/
   * fwi2025-rain-frozen.json (`raw.damping.raw_logit_per_unit_damping`).
   * It is a unit damping -> raw logit coefficient, not a published-score
   * coefficient or a validated intervention effect. The public readiness
   * report marks both score channels as not passing predictive gates.
   */
  const previewRawCoefficient = Object.freeze({
    value: -1.3677522966769216,
    unit: 'raw_logit_per_mean_damping_difference',
    confidence: 'research_candidate',
    artifactSchema: 'fire-eye/rain-frozen-v2',
    artifactSha256: '91f1d9dbe072fcca05b38f2e15dc9f6709ebe65fccb5cc06a63785cface94fa7',
    trajectoryVersion: 'cffdrs-ng-ed143d739c9a-pine-ffmc',
    passedIndependentPredictiveGate: false
  });
  function family(fuelCode) {
    if (!Number.isInteger(fuelCode) || !Object.hasOwn(moistureOfExtinctionPct, fuelCode)) {
      throw new RangeError('fuelCode must identify Scott-Burgan TL1 through TL9');
    }
    return fuelCode;
  }
  function damping(moisturePct, fuelCode) {
    return wx.rothermelDamping(moisturePct, moistureOfExtinctionPct[family(fuelCode)]);
  }
  function pairedHours({ fuelCode, initial, hourly, extraRainMm }) {
    family(fuelCode);
    if (!Array.isArray(hourly) || hourly.length !== 12 || extraRainMm?.length !== 12) throw new RangeError('Paired hourly rain and weather fields required.');
    if (!initial || typeof initial !== 'object') throw new RangeError('An actual initial moisture state is required.');
    let baselineState=initial,editedState=initial,baseline=[],edited=[];
    for(let i=0;i<12;i++){
      const extra=extraRainMm[i],w=hourly[i];
      if(!Number.isFinite(extra)||extra<0)throw new RangeError('An added rainfall depth must be nonnegative.');
      baselineState=wx.pineHour(baselineState,w);
      editedState=wx.pineHour(editedState,{...w,rainMm:w.rainMm+extra});
      baseline.push({...baselineState,damping:damping(baselineState.moisturePct,fuelCode)});
      edited.push({...editedState,damping:damping(editedState.moisturePct,fuelCode)});
    }
    const baselineDamping=baseline.reduce((a,x)=>a+x.damping,0)/12;
    const editedDamping=edited.reduce((a,x)=>a+x.damping,0)/12;
    // The fit is on g = mean(1 - eta), so delta g has the opposite sign to delta eta.
    return {baseline,edited,baselineDamping,editedDamping,deltaDamping:baselineDamping-editedDamping};
  }
  function rainLoad(fuelCode, trajectoryPct) {
    family(fuelCode);
    if (!Array.isArray(trajectoryPct) || trajectoryPct.length !== 12) {
      throw new RangeError('12-hour trajectory required');
    }
    let total = 0;
    for (let i = 0; i < trajectoryPct.length; i++) total += 1 - damping(trajectoryPct[i], fuelCode);
    return total / 12;
  }
  function drawnRain({ depthMm, startH, durationH, coveredSubpoints }) {
    if(!Number.isFinite(depthMm)||depthMm<0||!Number.isFinite(startH)||startH<0||
       !Number.isFinite(durationH)||durationH<=0||!Number.isInteger(coveredSubpoints)||
       coveredSubpoints<0||coveredSubpoints>25) throw new RangeError('Rain depth, timing and 5×5 subpoint coverage required.');
    const perHour=depthMm/durationH*(coveredSubpoints/25);
    return Array.from({length:12},(_,i)=>perHour*Math.max(0,Math.min(i+1,startH+durationH)-Math.max(i,startH)));
  }
  function trajectories({ fuelCode, initial, hourly, extraRainMm }) {
    family(fuelCode);
    if (!Array.isArray(hourly) || hourly.length !== 12 || extraRainMm?.length !== 12) throw new RangeError('Paired hourly rain and weather fields required.');
    if (!initial || typeof initial !== 'object') throw new RangeError('An actual initial moisture state is required.');
    const paired=pairedHours({fuelCode,initial,hourly,extraRainMm});
    paired.baseline=paired.baseline.map(x=>x.moisturePct);
    paired.edited=paired.edited.map(x=>x.moisturePct);
    return paired;
  }
  function calibratedRawDelta({certificate,coefficient,...forcing}) {
    if(certificate?.schema!=='fire-eye/rain-runtime-v1'||certificate.trajectoryVersion!==wx.version||
       certificate.predictivePass!==true||certificate.interventionSupport!==true||certificate.rawReferenceValidated!==true||
       !Number.isFinite(coefficient)||coefficient>0) {
      return {status:'unavailable',reason:'Compatible frozen raw-scale rain coefficient and independent observation support required.'};
    }
    if(!certificate.fuelCodes?.includes(forcing.fuelCode))return {status:'unavailable',reason:'Fuel class is outside the tested rain scope.'};
    if(forcing.extraRainMm?.every(x=>Number.isFinite(x)&&x>=0)&&
       forcing.hourly?.length===12&&Number.isFinite(certificate.maximumAddedRainMm)&&
       Array.from(forcing.extraRainMm).reduce((a,b)=>a+b,0)<=certificate.maximumAddedRainMm) {
      const {deltaDamping}=trajectories(forcing);
      return {status:'available',delta:deltaDamping===0?0:coefficient*deltaDamping};
    }
    return {status:'unavailable',reason:'The requested dose is outside the tested rain scope.'};
  }
  /* Existing compatibility entry point for an explicit gauge/certificate adapter. */
  function rawLogitDelta({certificate,...forcing}) {
    const coefficient=Number.isFinite(certificate?.theta)&&Number.isFinite(certificate?.gamma)&&certificate.gamma>0
      ?certificate.theta/certificate.gamma:NaN;
    return calibratedRawDelta({certificate,coefficient,...forcing});
  }
  const out = { version, moistureOfExtinctionPct, previewRawCoefficient, damping, rainLoad, drawnRain,
    pairedHours, trajectories, calibratedRawDelta, rawLogitDelta };
  if (typeof module === 'object' && module.exports) module.exports = out;
  else root.FirePack7Rain = out;
})(typeof globalThis === 'object' ? globalThis : this);
