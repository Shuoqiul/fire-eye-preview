'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const proj4=require('../assets/proj4.js');
const preview=require('../assets/counterfactual-preview-formulas.js');
const legacy=require('../assets/counterfactual-engine.js');
const weather=require('../assets/counterfactual-pack7-weather.js');
const ALBERS='+proj=aea +lat_0=23 +lon_0=-96 +lat_1=29.5 +lat_2=45.5 +x_0=0 +y_0=0 +datum=NAD83 +units=m +no_defs';
function fixture(){
  const g={width:100,height:100,transform:[5000,0,-250000,0,-5000,1250000],crs:'EPSG:5070',proj4:ALBERS};
  const n=g.height*g.width,a=v=>new Float32Array(n).fill(v),projection=proj4(ALBERS,'EPSG:4326');
  const issueTimeUtc='2026-11-01T00:00Z',targetTimeUtc='2026-11-01T12:00Z';
  const context={grid:g,leadHours:12,issueTimeUtc,targetTimeUtc,sourceId:'fixture',releaseId:'r',
    frame:'hrrr-lcc-grid',...preview.CONTEXT_VERSION,mask:new Uint8Array(n).fill(1),raw:a(.25),published:a(.25),weights:a(0),
    publication:{formula:'logit_shift_cap_v1',cap:1,shift:0},u:a(4),v:a(2),fuel:a(186),
    weatherVersion:weather.version,weatherAt:()=>({initial:{moisturePct:8,rainSumMm:0,dryHours:0},
      hourly:Array.from({length:12},()=>({tempC:24,rhPct:35,rainMm:0,windMs:Math.hypot(4,2),uMs:4,vMs:2}))})};
  const run={lead_hours:12,target_time_utc:targetTimeUtc,source_id:'fixture'};
  const i={grid:g,projection,manifest:{release_id:'r',issue_time_utc:issueTimeUtc,runs:[run]},
    windows:[{leadHours:12,targetTime:targetTimeUtc,values:context.published}],context};
  return {i,p:(x,y)=>projection.forward([x,y])};
}
test('actual-coordinate corridor uses preview math on a native grid and preserves outside cells',async()=>{
  const {i,p}=fixture(),e={type:'high_wind',startH:0,durationH:24,radiusKm:25,windMph:25,
    windPath:[p(-60000,1100000),p(60000,1100000)]};
  const r=await preview.run({...i,event:e});
  assert.equal(r.available,true,r.reason);assert.equal(r.certified,false);assert.ok(r.footprint.indices.length>100);
  assert.notEqual(r.scoreSpan,0);
  assert.equal(r.score.published[0][0],.25);assert.equal(r.score.scenario[0][0],.25);
  assert.equal(r.score.delta[0][0],0);
  const unavailable=await preview.run({...i,event:e,context:{...i.context,sourceId:'mismatch'}});
  assert.equal(unavailable.available,false);
  assert.equal(unavailable.score.published[0][0],.25);
  assert.ok(Number.isNaN(unavailable.score.scenario[0][0]));
});
test('rain updates the covered native cells, leaves the surroundings, and masks missing weather',async()=>{
  const {i,p}=fixture(),center=p(0,1100000);
  const missingCell=3050, normal=i.context.weatherAt;
  const r=await preview.run({...i,event:{type:'heavy_rain',startH:0,durationH:24,radiusKm:12,rainIn:1,center},
    context:{...i.context,weatherAt:index=>index===missingCell?null:normal()}});
  assert.equal(r.available,true,r.reason);assert.ok(r.footprint.indices.length>2);assert.ok(r.score.delta[0].some(v=>v<0));
  assert.equal(r.score.delta[0][0],0);assert.ok(Number.isNaN(r.score.delta[0][missingCell]));
});
test('moving cyclone computes native joint candidate and fuel holds without paired preview inputs',async()=>{
  const {i,p}=fixture();
  const e={type:'hurricane',startH:0,durationH:24,radiusKm:90,rainIn:1,center:p(0,1100000),
    track:[p(0,1100000).concat(85),p(25000,1200000).concat(80)],landfallHours:3};
  const r=await preview.run({...i,event:e});
  assert.ok(r.available&&r.preview&&!r.certified,r.reason);
  assert.ok(r.footprint.indices.length>100 && r.score.delta[0].some(v=>v!==0));
  const parked=await preview.run({...i,event:{type:'prescribed_burn'}});
  assert.equal(parked.available,false);assert.match(parked.reason,/fuel results/);
});
test('verified private preview precedes an ambient public pack7 cache flag',async()=>{
  const fs=require('node:fs'),path=require('node:path'),data=require('../assets/counterfactual-data.js');
  const sample=JSON.parse(fs.readFileSync(path.join(__dirname,'..','..','data','prepared','fire-eye-oct27.json')));
  const context=data.parse(sample),projection=proj4(context.grid.proj4,'EPSG:4326'),center=projection.forward([-120,38]);
  const event={...legacy.defaults('high_wind',center),startH:0,durationH:24,windPath:[[-121,38],[-119,38]]};
  const input={grid:{...context.grid,crs:'EPSG:5070'},windows:context.windows,
    event,context,projection,manifest:{release_id:'private',runs:[]}};
  const loopback=await preview.run({...input,location:'http://127.0.0.1:5199/?research=1'});
  assert.equal(loopback.available,true,loopback.reason);
  assert.equal(loopback.preview,true);assert.equal(loopback.illustrativeFallback,undefined);
  assert.ok(loopback.scoreSpan>0);
  for(const location of ['http://127.0.0.1:5199/','https://example.com/?pack7=1']){
    const held=await preview.run({...input,location});
    assert.equal(held.available,false);
    assert.match(held.reason,/Verified local research sample/);
  }
});
test('baseline survives missing public fields and held-back certificate routes',async()=>{
  const {i}=fixture(),e={type:'heavy_rain'};
  for(const input of [{...i,context:{}},{...i,context:null,location:'https://example.invalid/?pack7=1'}]){
    const r=await preview.run({...input,event:e});
    assert.equal(r.available,false);assert.equal(r.score.published[0][0],.25);
    assert.ok(Number.isNaN(r.score.delta[0][0]));
  }
});
test('ordinary published foreground gets a labelled numerical legacy scenario for all public events',async()=>{
  const {i,p}=fixture(),center=p(0,1100000);
  for(const type of ['high_wind','heavy_rain','prescribed_burn','hurricane']){
    const e={...legacy.defaults(type,center),startH:0,durationH:24};
    if(type==='high_wind')delete e.windPath;
    const r=await preview.run({...i,context:null,event:e,project:null});
    assert.equal(r.available,true,type+': '+r.reason);
    assert.equal(r.certified,false);assert.equal(r.preview,false);
    assert.equal(r.illustrativeFallback,true);assert.equal(r.label,'Illustrative');
    assert.equal(r.windows.length,1);assert.equal(r.windows[0].leadHours,12);
    assert.ok(r.footprint.indices.length>0,type+' selects a footprint');
    assert.ok(r.score.delta[0].some(v=>v!==0),type+' has a numerical change');
    assertNoop(r,i.windows[0].values);
    for(let j=0;j<i.windows[0].values.length;j++){
      if(Number.isNaN(i.windows[0].values[j])){
        assert.ok(Number.isNaN(r.score.scenario[0][j]));
        assert.ok(Number.isNaN(r.score.delta[0][j]));
      }else assert.ok(Number.isFinite(r.score.scenario[0][j]),type+' numeric cell '+j);
    }
  }
  const noopEntries=[
    {type:'high_wind',windMph:0},
    {type:'heavy_rain',startH:24}
  ];
  for(const patch of noopEntries){
    const r=await preview.run({...i,context:null,event:{...legacy.defaults(patch.type,center),...patch},
      project:null});
    assert.equal(r.available,true,patch.type+': '+r.reason);
    assert.equal(r.illustrativeFallback,true);
    assertNoop(r,i.windows[0].values);
    assert.ok(r.score.delta[0].every(value=>value===0||Number.isNaN(value)));
  }
  const held=await preview.run({...i,context:null,event:{...legacy.defaults('thunderstorm',center),startH:0,durationH:24},project:null});
  assert.equal(held.available,false);
  assertNoop(held,i.windows[0].values);
  const noResearchContext=await preview.run({...i,context:null,project:null,
    location:'https://example.com/?research=1',event:legacy.defaults('thunderstorm',center)});
  assert.equal(noResearchContext.available,false);
  assertNoop(noResearchContext,i.windows[0].values);
  const noResearchWind=await preview.run({...i,context:null,project:null,
    location:'https://example.com/?research=1',event:legacy.defaults('high_wind',center)});
  assert.equal(noResearchWind.available,false);
  assert.match(noResearchWind.reason,/research|Strict/);
  assertNoop(noResearchWind,i.windows[0].values);
  const privateMismatch=await preview.run({...i,context:{privateLocalSample:true},
    project:null,event:legacy.defaults('high_wind',center)});
  assert.equal(privateMismatch.available,false);
  assertNoop(privateMismatch,i.windows[0].values);
  const privateMismatchPack7=await preview.run({...i,context:{privateLocalSample:true},
    project:null,location:'https://example.com/?pack7=1',event:legacy.defaults('high_wind',center)});
  assert.equal(privateMismatchPack7.available,false);
  assert.match(privateMismatchPack7.reason,/Matching \+12 h/);
});
test('actual bundled +12 h values drive the public fallback without inventing a cache',async()=>{
  const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
  const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'..','latest.json')));
  const run=manifest.runs.find(r=>r.lead_hours===12);
  const g=run.overview.grid,n=g.width*g.height;
  const bytes=fs.readFileSync(path.join(__dirname,'..',manifest.asset_base,run.overview.values.path));
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),run.overview.values.sha256);
  const values=new Float32Array(n);
  for(let i=0;i<n;i++){const raw=bytes.readUInt16LE(i*2);values[i]=raw===g.nodata?NaN:raw*g.scale;}
  const projection=proj4(g.proj4,'EPSG:4326');
  const event={...legacy.defaults('high_wind',[-120,38]),startH:0,durationH:24};
  const input={grid:g,projection,manifest,location:'https://example.com/',event,
    windows:[{leadHours:12,targetTime:run.target_time_utc,values}]};
  const r=await preview.run(input);
  assert.equal(r.available,true,r.reason);assert.equal(r.illustrativeFallback,true);
  assertNoop(r,values);
  let changed=0,numeric=0;
  for(let i=0;i<n;i++)if(Number.isFinite(values[i])){numeric++;if(r.score.delta[0][i])changed++;}
  assert.ok(numeric>100000);assert.ok(changed>0);
});
function assertNoop(result,values){
  assert.equal(result.score.published[0].length,values.length);
  for(let i=0;i<values.length;i++)assert.ok(Object.is(result.score.published[0][i],values[i]));
}
test('approved same-issue preview files load sparse hourly weather and withhold data with the wrong digest',async t=>{
  const {i,p}=fixture(),{weatherAt,...c}=i.context, e={type:'heavy_rain',startH:0,durationH:24,radiusKm:12,rainIn:1,center:p(0,1100000)};
  const keys=['raw','published','weights','mask','u','v','fuel'];
  const encoded=a=>Buffer.from(a.buffer).toString('base64');
  const {initial,hourly}=weatherAt(3050);
  const row=[initial.moisturePct,initial.rainSumMm,initial.dryHours,...hourly.flatMap(w=>[w.tempC,w.rhPct,w.uMs,w.vMs,w.rainMm])];
  const body=JSON.stringify({schema:'fire-eye/scenario-preview-v1',publicOptIn:true,
    ...Object.fromEntries(Object.entries(c).filter(([k])=>!keys.includes(k))),
    arrays:Object.fromEntries(keys.map(k=>[k,encoded(c[k])])),
    hourly:{version:weather.version,count:1,cells:encoded(Float32Array.of(3050)),values:encoded(Float32Array.from(row))}});
  const sha256=createHash('sha256').update(body).digest('hex'),path='./pack7/r/preview.json';
  t.mock.method(globalThis,'fetch',async url=>{assert.equal(url,path);return new Response(body);});
  const run=sha=>preview.run({...i,event:e,context:null,manifest:{...i.manifest,scenario_preview:{path,sha256:sha}}});
  const good=await run(sha256);
  assert.equal(good.available,true,good.reason);
  assert.deepEqual(good.footprint.indices,[3050]);assert.ok(good.score.delta[0][3050]<0);
  const bad=await run('0'.repeat(64));
  assert.equal(bad.available,false);assert.match(bad.reason,/integrity/);
  assert.equal(bad.score.published[0][3050],.25);
  for(const [context,binding] of [[null,{path:'other',sha256:'bad'}],
    [{oops:true},{path,sha256}],[{oops:true},{path,sha256:'bad'}]]) {
    const malformed=await preview.run({...i,event:e,context,
      manifest:{...i.manifest,scenario_preview:binding}});
    assert.equal(malformed.available,false);
    assert.equal(malformed.preview,true);
    assert.equal(malformed.score.published[0][3050],.25);
    assert.ok(Number.isNaN(malformed.score.delta[0][3050]));
  }
});
