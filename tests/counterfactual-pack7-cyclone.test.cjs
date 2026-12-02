const test=require('node:test');
const assert=require('node:assert/strict');
const proj4=require('../assets/proj4.js');
const wx=require('../assets/counterfactual-pack7-weather.js');
const science=require('../assets/counterfactual-methods.js');
const tc=require('../assets/counterfactual-pack7-cyclone.js');
const proj=proj4('+proj=aea +lat_0=23 +lon_0=-96 +lat_1=29.5 +lat_2=45.5 +ellps=GRS80 +x_0=0 +y_0=0 +units=m','EPSG:4326');
const inverseProjected=(x,y)=>proj.forward([x,y]);

test('inland decay and compact vortex preserve background wind outside the edit',()=>{
  assert.equal(tc.inlandMaximumKt(100,0),90);
  assert.ok(tc.inlandMaximumKt(100,12)<tc.inlandMaximumKt(100,1));
  const vortex={x:0,y:1e6,peakRadiusKm:25,supportRadiusKm:150,peakTargetMs:30,strength:.7};
  assert.deepEqual(tc.stationaryWind(180000,1e6,5,0,vortex,inverseProjected),{u:5,v:0,du:0,dv:0});
  assert.ok(tc.stationaryWind(25000,1e6,0,0,vortex,inverseProjected).dv>10);
  assert.ok(tc.stationaryWind(-25000,1e6,0,0,vortex,inverseProjected).dv< -10);
});

test('pre/post landfall rainfall shares a volume anchor and track moves only during exposure',()=>{
  const peak=95, dr=.05;
  let rc=0,lc=0;
  const volume=tc.rcliperVolume(peak);
  for(let r=dr/2;r<500;r+=dr) {
    rc+=2*Math.PI*r*dr*1000*science.rcliperRainRate(peak,r);
    lc+=2*Math.PI*r*dr*1000*wx.cycloneLandRainRate(r,0,volume,.08,.01);
  }
  assert.ok(Math.abs(rc/volume-1)<1e-6);
  assert.ok(Math.abs(lc/volume-1)<1e-6);
  const hourly=Array.from({length:12},()=>({uMs:3,vMs:2,rainMm:1,tempC:20,rhPct:45}));
  const opt={x:25000,y:1e6,track:[{hour:1,x:0,y:1e6,vmaxKt:95},{hour:10,x:40000,y:1020000,vmaxKt:95}],
    landfallHour:2,landRain:{decayPerH:.08,radialPerKm:.01},windPeakRadiusKm:25,windSupportRadiusKm:150,
    inverseProjected,inputWind:hourly[0],hourly};
  const a=tc.forcing(opt);
  assert.equal(a.inputEdit.du,0);
  assert.equal(a.extraRainMm[0],0);
  assert.equal(a.extraRainMm[11],0);
  assert.ok(a.extraRainMm[4]>0);
  assert.equal(a.hourlyWind[11].rainMm,1);
  assert.notEqual(tc.forcing({...opt,issueFrameHour:1}).inputEdit.du,0);
});

test('wind-only stress evidence never enables a combined fire score',()=>{
  const x={p0:.2,s0:.2,weight:0,shift:.9,cap:.3,windRawDelta:.03,rainRawLogitDelta:-.3};
  const gate={schema:'fire-eye/cyclone-joint-evidence-v1',windScore:true,trajectoryWeather:true,rainScore:true,jointObservations:true};
  for(const k of ['windScore','trajectoryWeather','rainScore','jointObservations']) {
    assert.equal(tc.jointScore({...x,evidence:{...gate,[k]:false}}).status,'unavailable');
  }
  const joint=tc.jointScore({...x,evidence:gate});
  assert.ok(joint.score<.23);
  assert.equal(tc.jointScore({...x,windRawDelta:0,rainRawLogitDelta:0,evidence:gate}).score,.2);
  assert.ok(Math.abs(tc.jointScore({...x,rainRawLogitDelta:0,evidence:gate}).score-.23)<1e-12);
});
