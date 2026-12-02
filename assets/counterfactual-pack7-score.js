'use strict';
/* Native-grid score adapter for a verified, cached FireWx +12 h context. */
(function (root) {
  const FEATURES = ['fuel_one_cell_186_to_102','fuel_one_cell_146_to_121',
    'wind_delta_u_ms','wind_delta_v_ms','wind_delta_speed_ms'];
  const limit = 1e-3;
  const clip = (p,low,high) => Math.max(low,Math.min(high,p));
  const probability = p => Number.isFinite(p)&&p>=0&&p<=1;
  function publication(p,weight,shift,cap) {
    if (shift*weight===0) return p;
    const c=clip(p,1e-6,1-1e-6);
    return Math.min(cap,1/(1+Math.exp(-Math.log(c/(1-c))-shift*weight)));
  }
  function rawWindDelta(beta,u,v,du,dv) {
    const old = Math.hypot(u,v), next = Math.hypot(u+du,v+dv);
    return beta[2]*du+beta[3]*dv+beta[4]*(next-old);
  }
  function solve({certificate,context,edit}) {
    const unavailable=(reason)=>({ status:'unavailable',reason });
    const family=edit?.family, c=certificate?.families?.[family];
    if (certificate?.schema!=='fire-eye/pack7-runtime-v1' ||
        !c || !(Number.isFinite(c.maxBlindP95)&&c.maxBlindP95>=0&&c.maxBlindP95<limit) ||
        !Number.isInteger(c.blindCount)||c.blindCount<2||!c.scope) return unavailable('Independent blind score evidence required.');
    if (!['wind','fuel','cyclone_wind'].includes(family) ||
        context?.leadHours!==12 || context.releaseId!==context.boundReleaseId || !context.releaseId ||
        context.checkpointSha256!==certificate.checkpointSha256 ||
        context.normalizationSha256!==certificate.normalizationSha256 ||
        context.gridId!==certificate.gridId || !context.gridId ||
        !/^[\da-f]{64}$/.test(context.checkpointSha256) ||
        !/^[\da-f]{64}$/.test(context.normalizationSha256) ||
        Date.parse(context.targetTimeUtc)-Date.parse(context.issueTimeUtc)!==43200000 ||
        context.frame!=='hrrr-lcc-grid' ||
        context.publication?.formula!=='logit_shift_cap_v1') return unavailable('Matching native grid, serving version and +12 h release bindings required.');
    const coeff=certificate.coefficients, beta=FEATURES.map(k=>coeff?.[k]);
    if (beta.some(v=>!Number.isFinite(v))||certificate.radiusCells!==0) return unavailable('Compatible finite frozen coefficients required.');
    const {raw,published,weights,mask,u,v,fuel}=context;
    const n=published?.length;
    if (!Number.isSafeInteger(n)||n<1||[raw,weights,mask].some(x=>x?.length!==n)) return unavailable('Cached raw and published grids, publication weights and model mask required.');
    const {shift,cap}=context.publication;
    if (!Number.isFinite(shift)||shift<0||!probability(cap)) return unavailable('Matching publication parameters required.');
    const cells=edit.cells, count=cells?.length;
    if (!Number.isSafeInteger(count)||count<1) return unavailable('An eligible physical edit is required.');
    const scenario=Float32Array.from(published), delta=new Float32Array(n).fill(NaN), seen=new Set();
    for(let i=0;i<n;i++) if(mask[i]) {
      if(!probability(raw[i])||!probability(weights[i])||!probability(published[i])||
         Math.abs(publication(raw[i],weights[i],shift,cap)-published[i])>1e-6) {
        return unavailable('Cached raw and published baselines differ.');
      }
      delta[i]=0;
    } else if (Number.isFinite(published[i])) return unavailable('Publication mask differs from cached support.');
    const between=(v,span)=>Number.isFinite(v)&&span?.length===2&&span[0]<=v&&v<=span[1];
    if (!between(count,c.scope.cellCount)) return unavailable('Edit footprint is outside blind-supported size.');
    let fuelEffect;
    if (family==='fuel') {
      if (fuel?.length!==n || edit.canopyChanged || !Array.isArray(c.scope.fuelPairs)) return unavailable('An explicit fixed-canopy fuel substitution is required.');
      const idx = edit.before===186&&edit.after===102 ? 0 : edit.before===146&&edit.after===121 ? 1 : -1;
      if (idx<0 || !c.scope.fuelPairs.includes(`${edit.before}->${edit.after}`)) return unavailable('Fuel transition is outside blind support.');
      fuelEffect=beta[idx];
    } else {
      if (u?.length!==n||v?.length!==n||edit.du?.length!==count||edit.dv?.length!==count) return unavailable('Aligned model U/V and resolved vector edits required.');
      if (!c.scope.geometries?.includes(edit.geometry)) return unavailable('Edit geometry is outside blind support.');
      if (family==='wind'&&(!between(edit.arcKm,c.scope.arcKm)||!between(edit.targetSpeedMs,c.scope.targetSpeedMs)||
          !between(edit.widthKm,c.scope.widthKm)||!between(edit.strength,c.scope.strength))) return unavailable('Corridor parameters are outside blind support.');
      if (family==='cyclone_wind'&&(!between(edit.supportRadiusKm,c.scope.supportRadiusKm)||
          !between(edit.peakRadiusKm,c.scope.peakRadiusKm)||!between(edit.peakTargetMs,c.scope.peakTargetMs)||
          !between(edit.strength,c.scope.strength))) return unavailable('Vortex parameters are outside blind support.');
    }
    for(let j=0;j<count;j++) {
      const i=cells[j];
      if(!Number.isInteger(i)||i<0||i>=n||!mask[i]||seen.has(i)) return unavailable('Edit support differs from the native model mask.');
      seen.add(i);
      let dp;
      if(family==='fuel') {
        if(fuel[i]!==edit.before) return unavailable('Fuel substitution differs from the cached before state.');
        dp=fuelEffect;
      } else {
        const a=edit.du[j],b=edit.dv[j];
        if (![u[i],v[i],a,b].every(Number.isFinite)||
            !(Number.isFinite(c.scope.maxDisplacementMs)&&Math.hypot(a,b)<=c.scope.maxDisplacementMs+1e-6)) {
          return unavailable('Vector perturbation is outside blind support.');
        }
        dp=rawWindDelta(beta,u[i],v[i],a,b);
      }
      if (!Number.isFinite(dp)) return unavailable('Corrected raw score must be finite.');
      if(dp===0) continue;
      const p=raw[i], w=weights[i];
      const change=publication(clip(p+dp,0,1),w,shift,cap)-publication(p,w,shift,cap);
      scenario[i]=clip(published[i]+change,0,1);
      delta[i]=scenario[i]-published[i];
    }
    return {status:'available',scenario,delta};
  }
  const api={FEATURES,solve,publication,rawWindDelta};
  if (typeof module==='object'&&module.exports) module.exports=api;
  else root.FirePack7Score=api;
})(typeof globalThis==='object'?globalThis:this);
