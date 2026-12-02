'use strict';
/* Conditional wind/rain engine. A joint score has its own evidence contract. */
(function (root) {
  const node=typeof module==='object'&&module.exports;
  const weather=node?require('./counterfactual-pack7-weather.js'):root.FirePack7Weather;
  const wind=node?require('./counterfactual-pack7-wind.js'):root.FirePack7Wind;
  const methods=node?require('./counterfactual-methods.js'):root.FireMethods;
  const score=node?require('./counterfactual-pack7-score.js'):root.FirePack7Score;
  const KNOT=.5144444444444445, VERSION='pack7-cyclone-conditional-v1';
  const DEVELOPMENT_LAND_RAIN=Object.freeze({decayPerH:.15,radialPerKm:.012});
  const clip=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
  const mix=(a,b,z)=>a+(b-a)*z;
  const smooth=z=>{z=clip(z,0,1);return z*z*(3-2*z);};
  const finite=Number.isFinite;
  function need(v,why){if(!v)throw new RangeError(why);}
  function inlandMaximumKt(vAtLandfall,t) {
    need(finite(vAtLandfall)&&vAtLandfall>=35&&vAtLandfall<=150&&finite(t)&&t>=0,'Landfall maximum must be 35–150 kt and elapsed hours nonnegative.');
    return 26.7+(.9*vAtLandfall-26.7)*Math.exp(-.095*t);
  }
  function stationaryWind(x,y,u0,v0,vortex,inverseProjected) {
    const [a,b]=[x-vortex.x,y-vortex.y], km=Math.hypot(a,b)/1000;
    const {peakRadiusKm:r, supportRadiusKm:R, peakTargetMs:v, strength}=vortex;
    need([x,y,u0,v0,a,b,r,R,v,strength].every(finite)&&r>0&&R>r&&v>=0&&strength>=0&&strength<=1,'Finite compact rotating wind parameters required.');
    if (km===0||km>=R||strength===0) return {u:u0,v:v0,du:0,dv:0};
    const [tu,tv]=wind.vectorInHrrr(x,y,-b/(1000*km),a/(1000*km),inverseProjected);
    const peak=v*Math.min(km/r,r/km);
    const w=strength*(1-(km/R)**2)**2;
    const du=w*(peak*tu-u0),dv=w*(peak*tv-v0);
    return {u:u0+du,v:v0+dv,du,dv};
  }
  function rcliperVolume(vmaxKt, radiusKm=500) {
    const p=methods.rcliperParameters(vmaxKt),r=p.rmKm,e=p.reKm;
    need(radiusKm>=r,'Rain radius must include the R-CLIPER core.');
    const b=radiusKm-r, wall=Math.exp(-b/e);
    const inner=p.t0InDay*r*r/2+(p.tmInDay-p.t0InDay)*r*r/3;
    const outer=p.tmInDay*e*((e+r)-(e+r+b)*wall);
    return 2*Math.PI*(inner+outer)*25.4/24*1000;
  }
  function center(track,t) {
    if(t<track[0].hour||t>=track.at(-1).hour) return null;
    const i=track.findIndex(k=>k.hour>t), a=track[i-1],b=track[i], w=(t-a.hour)/(b.hour-a.hour);
    return {x:mix(a.x,b.x,w),y:mix(a.y,b.y,w),vmaxKt:mix(a.vmaxKt,b.vmaxKt,w)};
  }
  function forcing({track,landfallHour=null,windPeakRadiusKm,windSupportRadiusKm,windStrength=1,
          landRain, issueFrameHour=0, x,y, inverseProjected, inputWind, hourly}) {
    need(Array.isArray(track)&&track.length>=2&&track.every((k,i)=>[k.hour,k.x,k.y,k.vmaxKt].every(finite)&&
         k.vmaxKt>=35&&k.vmaxKt<=150&&(!i||track[i-1].hour<k.hour)),'A time-ordered projected storm track with 35–150 kt intensities is required.');
    need(finite(windPeakRadiusKm)&&finite(windSupportRadiusKm)&&windPeakRadiusKm>0&&windSupportRadiusKm>windPeakRadiusKm&&
      finite(windStrength)&&windStrength>=0&&windStrength<=1,'Finite ordered wind radii and a strength in [0,1] are required.');
    need(hourly?.length===12&&hourly.every(a=>finite(a.uMs)&&finite(a.vMs)&&finite(a.rainMm)&&a.rainMm>=0)&&
      typeof inverseProjected==='function'&&[inputWind?.uMs,inputWind?.vMs,x,y,issueFrameHour].every(finite),'Matching +12 h hourly background and model-input wind are required.');
    if(landfallHour!==null) need(finite(landfallHour)&&center(track,landfallHour)&&landRain&&
      finite(landRain.decayPerH)&&landRain.decayPerH>=0&&finite(landRain.radialPerKm)&&landRain.radialPerKm>=0,
      'A first-landfall clock and constrained inland-rain parameters are required.');
    const lc=landfallHour===null?null:center(track,landfallHour);
    const landVolume=lc?rcliperVolume(lc.vmaxKt):0;
    const windAt=(t,b)=>{
      const c=center(track,t);
      if(!c)return {u:b.uMs,v:b.vMs,du:0,dv:0};
      const max=lc&&t>=landfallHour?inlandMaximumKt(lc.vmaxKt,t-landfallHour):c.vmaxKt;
      return stationaryWind(x,y,b.uMs,b.vMs,{...c,peakRadiusKm:windPeakRadiusKm,
        supportRadiusKm:windSupportRadiusKm,peakTargetMs:max*KNOT,strength:windStrength},inverseProjected);
    };
    const rainfall=(t)=>{
      const c=center(track,t);
      if(!c)return 0;
      const d=Math.hypot(x-c.x,y-c.y)/1000;
      if(d>500)return 0;
      if(!lc||t<landfallHour)return methods.rcliperRainRate(c.vmaxKt,d);
      const age=t-landfallHour;
      // The transition avoids applying the fully contracted radial shape at time zero.
      const rc=methods.rcliperRainRate(lc.vmaxKt,d)*Math.exp(-landRain.decayPerH*age);
      const inland=weather.cycloneLandRainRate(d,age,landVolume,landRain.decayPerH,landRain.radialPerKm);
      return mix(rc,inland,smooth(age/3));
    };
    const windHour=[],rainExtra=[];
    for(let i=0;i<12;i++) {
      let u=0,v=0,rain=0;
      for(let j=0;j<4;j++) {
        const t=i+(j+.5)/4,w=windAt(t,hourly[i]);u+=w.u/4;v+=w.v/4;rain+=rainfall(t)/4;
      }
      windHour.push({...hourly[i],uMs:u,vMs:v,windMs:Math.hypot(u,v)});rainExtra.push(rain);
    }
    return {version:VERSION, inputEdit:windAt(issueFrameHour,inputWind), hourlyWind:windHour, extraRainMm:rainExtra};
  }
  function jointScore({p0,s0,weight,shift,cap,windRawDelta,rainRawLogitDelta,evidence}) {
    const no=(reason)=>({status:'unavailable',reason});
    if(evidence?.schema!=='fire-eye/cyclone-joint-evidence-v1'||evidence.windScore!==true||
      evidence.trajectoryWeather!==true||evidence.rainScore!==true||evidence.jointObservations!==true) {
      return no('Held-out trajectories, wind and rain scores, and joint observations required.');
    }
    if(![p0,s0,weight,cap].every(x=>finite(x)&&x>=0&&x<=1)||!finite(shift)||shift<0||
      !finite(windRawDelta)||!finite(rainRawLogitDelta)||Math.abs(score.publication(p0,weight,shift,cap)-s0)>1e-6) {
      return no('Contemporaneous original and published baseline required.');
    }
    if(windRawDelta===0&&rainRawLogitDelta===0)return {status:'available',score:s0,delta:0};
    const pWind=clip(p0+windRawDelta,0,1);
    const p=rainRawLogitDelta===0?pWind:clip(pWind,1e-6,1-1e-6);
    const pJoint=rainRawLogitDelta===0?p:1/(1+Math.exp(-Math.log(p/(1-p))-rainRawLogitDelta));
    const s=clip(s0+score.publication(pJoint,weight,shift,cap)-score.publication(p0,weight,shift,cap),0,1);
    return {status:'available',score:s,delta:s-s0};
  }
  const api={VERSION,DEVELOPMENT_LAND_RAIN,inlandMaximumKt,stationaryWind,rcliperVolume,forcing,jointScore};
  if(node)module.exports=api;
  else root.FirePack7Cyclone=api;
})(typeof globalThis==='object'?globalThis:this);
