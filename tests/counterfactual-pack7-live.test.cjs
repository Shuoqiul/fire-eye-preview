const test=require('node:test');
const assert=require('node:assert/strict');
const proj4=require('../assets/proj4.js');
const live=require('../assets/counterfactual-pack7-live.js');
const score=require('../assets/counterfactual-pack7-score.js');

function fixture(){
  const h='a'.repeat(64),n=10000,p=.2,w=.4,shift=.7,cap=.8;
  const manifest={release_id:'fixture',issue_time_utc:'2026-11-01T00:00Z',
    runs:[{lead_hours:12,target_time_utc:'2026-11-01T12:00Z',source_id:'fixture-source'}]};
  const grid={width:100,height:100,transform:[5000,0,-250000,0,-5000,1250000],crs:'EPSG:5070'};
  const project=proj4('+proj=aea +lat_0=23 +lon_0=-96 +lat_1=29.5 +lat_2=45.5 +x_0=0 +y_0=0 +datum=NAD83 +units=m +no_defs','EPSG:4326');
  const values=(x,Type=Float32Array)=>Buffer.from(new Type(n).fill(x).buffer).toString('base64');
  const publication={formula:'logit_shift_cap_v1',shift,cap};
  const cert={schema:'fire-eye/pack7-runtime-v1',radiusCells:0,checkpointSha256:h,normalizationSha256:h,gridId:h,
    blindReportSha256:h,coefficients:Object.fromEntries(score.FEATURES.map((k,i)=>[k,[-.02,.03,.01,.02,-.001][i]])),families:{
    wind:{maxBlindP95:.0007,blindCount:3,scope:{geometries:['straight'],cellCount:[1,1000],arcKm:[100,300],
      targetSpeedMs:[8,20],widthKm:[40,70],strength:[.55,.55],maxDisplacementMs:20}},
    fuel:{maxBlindP95:.0007,blindCount:3,scope:{cellCount:[1,9],fuelPairs:['186->102','146->121']}}}};
  const cache={schema:live.SCHEMA,publicOptIn:true,releaseId:manifest.release_id,sourceId:manifest.runs[0].source_id,
    issueTimeUtc:manifest.issue_time_utc,targetTimeUtc:manifest.runs[0].target_time_utc,grid,
    checkpointSha256:h,normalizationSha256:h,gridId:h,frame:'hrrr-lcc-grid',publication,certificate:cert,
    arrays:{raw:values(p),published:values(score.publication(p,w,shift,cap)),weights:values(w),mask:values(1,Uint8Array),
      u:values(4),v:values(2),fuel:values(186)}};
  const wind={type:'high_wind',startH:0,durationH:24,radiusKm:25,windMph:25,
    windPath:[[-60000,1100000],[60000,1100000]].map(z=>project.forward(z))};
  const fuel={type:'prescribed_burn',startH:0,center:project.forward([2500,1097500])};
  return {cache,manifest,grid,project,wind,fuel};
}

test('drawn wind and exact fuel cell both render native scores and preserve unchanged cells',()=>{
  const f=fixture(),run=e=>live.fromCache(f.cache,f.manifest,f.grid,e,f.project);
  const windy=run(f.wind);
  assert.ok(windy.certified&&windy.footprint.indices.length>100);
  assert.equal(windy.edit.geometry,'straight');
  assert.equal(windy.windows[0].leadHours,12);
  assert.equal(windy.score.delta[0][0],0);
  assert.ok(windy.score.delta[0].some(x=>x>0));
  const burned=run(f.fuel),[cell]=burned.footprint.indices;
  assert.equal(cell,3050);
  assert.ok(burned.score.scenario[0][cell]<burned.score.published[0][cell]);
  assert.equal(burned.score.scenario[0][cell+1],burned.score.published[0][cell+1]);
});

test('only opt-in and same-source, native, strictly passing evidence reach the scenario',()=>{
  const f=fixture(),run=(event=f.fuel,manifest=f.manifest,grid=f.grid)=>live.fromCache(f.cache,manifest,grid,event,f.project);
  assert.equal(live.enabled(f.manifest,'https://example.com'),false);
  assert.equal(live.enabled(f.manifest,'https://example.com/?pack7=1'),true);
  assert.throws(()=>run({type:'heavy_rain'}),/no certified/);
  assert.throws(()=>run(f.fuel,{...f.manifest,release_id:'wrong'}),/Same issue/);
  assert.throws(()=>run(f.fuel,f.manifest,{...f.grid,transform:[5000,0,0,0,-5000,1250000]}),/native 5 km/);
  f.cache.certificate.families.fuel.maxBlindP95=.001;
  assert.throws(()=>run(),/blind score/);
});
