'use strict';
/* Candidate and certified routes share the native grid, never the evidence gate. */
(function(root){
  const cjs=typeof module==='object'&&module.exports;
  const score=cjs?require('./counterfactual-pack7-score.js'):root.FirePack7Score;
  const wind=cjs?require('./counterfactual-pack7-wind.js'):root.FirePack7Wind;
  const rain=cjs?require('./counterfactual-pack7-rain.js'):root.FirePack7Rain;
  const cyclone=cjs?require('./counterfactual-pack7-cyclone.js'):root.FirePack7Cyclone;
  const weather=cjs?require('./counterfactual-pack7-weather.js'):root.FirePack7Weather;
  const live=cjs?require('./counterfactual-pack7-live.js'):root.FirePack7Live;
  const legacy=cjs?require('./counterfactual-engine.js'):root.FireCounterfactual;
  // Pack 5 frozen historical prior and the Pack 3 raw-reference FWI2025 fit.
  const BETA=Object.freeze([0,0,6.603204705032689e-6,-.00017378444609950175,-.000523632729042229]);
  const RAIN_BETA=rain.previewRawCoefficient.value;
  const INTERVENTION_STRENGTH=.55;
  const CONTEXT_VERSION=Object.freeze({
    checkpointSha256:'8a0818aae5534e3c33fa4100bebbc525b387d3a8e197caa9ce7bf998ef937947',
    normalizationSha256:'d7ed23ef515f41b069884a4001b25295db7159e4edef3a89191906d3e6ed31ca'});
  const CACHE_SCHEMA='fire-eye/scenario-preview-v1',MAX_BYTES=24*1024*1024;
  const finite=Number.isFinite, prob=x=>finite(x)&&x>=0&&x<=1;
  const clamp=x=>Math.max(0,Math.min(1,x));
  const missing=n=>new Float32Array(n).fill(NaN);
  const windowOf=input=>input.windows?.find(w=>w.leadHours===12);
  const locationOf=input=>new URL(input.location||'https://preview.invalid/');
  const exactGrid=g=>Number.isInteger(g?.width)&&Number.isInteger(g?.height)&&
    g.width>0&&g.height>0&&g.width*g.height<=2000000&&g.crs==='EPSG:5070'&&
    g.transform?.length===6&&g.transform.every(finite)&&
    g.transform[0]===5000&&g.transform[1]===0&&g.transform[3]===0&&g.transform[4]===-5000;
  const sameGrid=(g,h)=>g.width===h?.width&&g.height===h?.height&&h.transform?.length===6&&g.transform.every((x,i)=>h.transform[i]===x);
  const sameTime=(x,y)=>finite(Date.parse(x))&&Date.parse(x)===Date.parse(y);

  function decode(value,length,byteMask=false){
    const bytes=byteMask?length:length*4;
    if(typeof value!=='string'||value.length!==4*Math.ceil(bytes/3))throw Error('Invalid Preview field size');
    const s=atob(value);
    if(s.length!==bytes)throw Error('Invalid Preview field encoding');
    const u=Uint8Array.from(s,v=>v.charCodeAt(0));
    if(byteMask)return u;
    const d=new DataView(u.buffer);
    return Float32Array.from({length},(_,i)=>d.getFloat32(i*4,true));
  }
  function readCache(o,m,g){
    if(o?.schema!==CACHE_SCHEMA||o.publicOptIn!==true||o.releaseId!==m.release_id||!sameGrid(g,o.grid)||
       !Object.keys(CONTEXT_VERSION).every(k=>o[k]===CONTEXT_VERSION[k]))throw Error('Compatible, approved Preview inputs required');
    const n=g.width*g.height,f=o.arrays,fields={};
    for(const k of ['raw','published','weights','mask','u','v','fuel'])if(f?.[k]!==undefined)fields[k]=decode(f[k],n,k==='mask');
    let weatherFields={};
    if(o.hourly!==undefined){
      const q=o.hourly, count=q?.count;
      if(q?.version!==weather.version||!Number.isInteger(count)||count<1||count>n)throw Error('Invalid hourly input metadata');
      const cells=decode(q.cells,count), rows=decode(q.values,count*63), offsets=new Map();
      for(let j=0;j<count;j++){
        const i=cells[j];
        if(!Number.isInteger(i)||i<0||i>=n||offsets.has(i))throw Error('Invalid hourly cell index');
        offsets.set(i,j*63);
      }
      weatherFields={weatherVersion:q.version,weatherAt(i){
        const a=offsets.get(i);if(a===undefined)return null;
        const initial={moisturePct:rows[a],rainSumMm:rows[a+1],dryHours:rows[a+2]};
        const hourly=Array.from({length:12},(_,h)=>{
          const k=a+3+5*h,tempC=rows[k],rhPct=rows[k+1],uMs=rows[k+2],vMs=rows[k+3],rainMm=rows[k+4];
          return {tempC,rhPct,uMs,vMs,windMs:Math.hypot(uMs,vMs),rainMm};
        });
        return {initial,hourly};
      }};
    }
    return {...o,arrays:undefined,hourly:undefined,...fields,...weatherFields};
  }
  let pending=null;
  async function loadInputs(m,g){
    const h=m.scenario_preview;
    if(!/^[A-Za-z0-9_-]+$/.test(m.release_id)||h?.path!=='./pack7/'+m.release_id+'/preview.json'||
       !/^[a-f0-9]{64}$/.test(h.sha256||''))throw Error('Invalid Preview cache binding');
    const key=h.path+'#'+h.sha256;
    if(pending?.key!==key){
      const result=(async()=>{
        const r=await fetch(h.path,{redirect:'error'});if(!r.ok)throw Error('Preview inputs unavailable');
        const bytes=await r.arrayBuffer();
        if(bytes.byteLength>MAX_BYTES)throw Error('Preview input size exceeds the static cache limit');
        const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
        if(Array.from(digest,x=>x.toString(16).padStart(2,'0')).join('')!==h.sha256)throw Error('Preview input integrity check failed');
        return readCache(JSON.parse(new TextDecoder().decode(bytes)),m,g);
      })().catch(e=>{if(pending?.key===key)pending=null;throw e;});
      pending={key,result};
    }
    return pending.result;
  }

  function retained(input,reason) {
    const w=windowOf(input),b=w?.values, n=b?.length||0;
    const baseline=b||missing(0),scenario=missing(n),delta=missing(n);
    const summary={cells:0,publishedScore:NaN,scenarioScore:NaN,changeScore:NaN,publishedReference:NaN};
    return {available:false,certified:false,preview:true,label:'Preview',reason,
      windows:w?[{...w,publishedBaseline:baseline,baseline,scenario,delta,summary}]:[],
      score:{published:[baseline],scenario:[scenario],delta:[delta],available:false},
      footprint:{indices:[]},scoreSpan:0,span:0};
  }

  function bind(input) {
    const {grid:g,context:c,manifest:m}=input,w=windowOf(input),n=g?.width*g?.height;
    if(!exactGrid(g)||w?.values?.length!==n||!c||!sameGrid(g,c.grid)||c.leadHours!==12||
       Date.parse(c.targetTimeUtc)-Date.parse(c.issueTimeUtc)!==43200000||!sameTime(c.targetTimeUtc,w.targetTime))
      throw Error('Matching +12 h inputs required');
    const privateCase=c.privateLocalSample===true;
    let f,publication=c.publication;
    if(privateCase){
      const url=locationOf(input);
      if(!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||url.searchParams.get('research')!=='1'||
         c.verification?.sha256Checks!=='passed'||c.verification?.publicationBitwiseEqual!==true)
        throw Error('Verified local research sample required');
      const d=c.fields;
      f={raw:d?.rawBaseline,published:d?.publishedBaseline,weights:d?.publicationWeight,
        mask:d?.validMask,u:d?.uMs,v:d?.vMs};
      publication={...publication,formula:'logit_shift_cap_v1'};
    }else{
      const r=m?.runs?.find(r=>r.lead_hours===12);
      if(!r||!sameTime(c.issueTimeUtc,m.issue_time_utc)||!sameTime(c.targetTimeUtc,r.target_time_utc)||
         c.sourceId!==r.source_id||c.releaseId!==m.release_id||c.frame!=='hrrr-lcc-grid'||
         !Object.keys(CONTEXT_VERSION).every(k=>c[k]===CONTEXT_VERSION[k]))
        throw Error('Inputs belong to another forecast');
      f=c;
    }
    if(publication?.formula!=='logit_shift_cap_v1'||!finite(publication.shift)||publication.shift<0||
       !prob(publication.cap)||!['raw','published','weights','mask'].every(k=>f[k]?.length===n))
      throw Error('Raw baseline and publication inputs required');
    for(let i=0;i<n;i++){
      const ok=f.mask[i];
      if(ok!==0&&ok!==1)throw Error('Invalid model mask');
      if(!ok){
        if(finite(w.values[i])||finite(f.published[i]))throw Error('Model coverage differs from release');
        continue;
      }
      if(!prob(f.raw[i])||!prob(f.published[i])||!prob(f.weights[i])||!prob(w.values[i])||
         Math.abs(score.publication(f.raw[i],f.weights[i],publication.shift,publication.cap)-f.published[i])>1e-6||
         Math.abs(w.values[i]-f.published[i])>(privateCase?1e-7:(g.scale||0)/2+1e-6))
        throw Error('Model baseline differs from release');
    }
    return {...f,publication,privateCase,targetTime:c.targetTimeUtc,issueTime:c.issueTimeUtc};
  }

  const rawWind=(c,i,u,v)=>score.rawWindDelta(BETA,c.u[i],c.v[i],u,v);
  function changed(c,i,windDelta,rainDelta){
    const p0=c.raw[i],s0=c.published[i],weight=c.weights[i],{shift,cap}=c.publication;
    if(windDelta===0&&rainDelta===0)return s0;
    const pWind=clamp(p0+windDelta),q=Math.max(1e-6,Math.min(1-1e-6,pWind));
    const p=rainDelta===0?pWind:1/(1+Math.exp(-(Math.log(q/(1-q))+rainDelta)));
    return clamp(s0+score.publication(p,weight,shift,cap)-score.publication(p0,weight,shift,cap));
  }
  function bounds(g,points,padding){
    const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]),[, ,x0, , ,y0]=g.transform;
    const c=x=>Math.floor((x-x0)/5000),r=y=>Math.floor((y0-y)/5000);
    return [Math.max(0,c(Math.min(...xs)-padding)),Math.min(g.width-1,c(Math.max(...xs)+padding)),
      Math.max(0,r(Math.max(...ys)+padding)),Math.min(g.height-1,r(Math.min(...ys)-padding))];
  }
  const mx=lat=>Math.log(Math.tan((90+lat)*Math.PI/360));
  function painted(area,ll) {
    const [west,south,east,north]=area.bounds,[lon,lat]=ll;
    const col=Math.floor((lon-west)/(east-west)*area.width);
    const row=Math.floor((mx(north)-mx(lat))/(mx(north)-mx(south))*area.height);
    return row>=0&&row<area.height&&col>=0&&col<area.width&&area.mask[row*area.width+col]===1;
  }
  function areaCoverage(area,pr,x,y,center,radius) {
    let count=0;
    for(let a=-2;a<=2;a++)for(let b=-2;b<=2;b++){
      const q=[x+1000*a,y+1000*b];
      if(area?painted(area,pr.forward(q)):Math.hypot(q[0]-center[0],q[1]-center[1])<radius)count++;
    }
    return count;
  }
  function hourlyFor(c,i) {
    if(c.weatherVersion!==weather.version||typeof c.weatherAt!=='function')return null;
    const v=c.weatherAt(i);
    if(!v?.initial||!Array.isArray(v.hourly)||v.hourly.length!==12)return null;
    return v;
  }
  function windArrays(c,n) {
    if(c.u?.length!==n||c.v?.length!==n)throw Error('Aligned background wind required');
  }
  function weatherArrays(c,n) {
    if(c.privateCase||c.fuel?.length!==n||c.weatherVersion!==weather.version||typeof c.weatherAt!=='function')
      throw Error('Matching hourly weather and fuel required');
  }

  function publicRisk(input,e,fallback) {
    const {grid:g,windows}=input,w=windowOf(input);
    const baseline=w.values;
    let enabled=false,research=false;
    try{
      enabled=live.enabled(input.manifest,locationOf(input));
      research=locationOf(input).searchParams.get('research')==='1';
    }catch(error){return retained(input,error.message);}
    const strict=!!input.context||!!input.manifest?.scenario_preview||enabled||research;
    if(strict||!legacy?.run||typeof legacy.normalize!=='function'||!e||!['hurricane','high_wind','heavy_rain','prescribed_burn'].includes(e.type))
      return retained(input,fallback||'Strict scenario inputs unavailable');
    try{
      const project=typeof input.project==='function'?input.project:
        typeof input.projection?.forward==='function'?(x,y)=>input.projection.forward([x,y]):null;
      const exactBaseline=new globalThis.Float32Array(baseline);
      if(!(exactBaseline instanceof Float32Array))throw Error('Scenario window values must use the page Float32Array');
      const r=legacy.run({grid:g,windows:[{leadHours:12,targetTime:w.targetTime,values:exactBaseline}],
        event:legacy.normalize(e),project});
      const result=r.windows?.[0],published=r.score?.published?.[0],scenario=r.score?.scenario?.[0],delta=r.score?.delta?.[0];
      if(!result||!r.available||published?.length!==baseline.length||scenario?.length!==baseline.length||
         delta?.length!==baseline.length)throw Error(r.reason||'Scenario has no numerical footprint');
      for(let i=0;i<baseline.length;i++){
        if(!finite(baseline[i])){
          if(finite(scenario[i])||finite(delta[i]))throw Error('Scenario added values over forecast nodata');
          continue;
        }
        if(published[i]!==baseline[i]||!finite(scenario[i])||!finite(delta[i])||
           delta[i]!==Math.fround(scenario[i]-baseline[i])||scenario[i]<0||scenario[i]>1)
          throw Error('Illustrative result differs from the published baseline');
      }
      return {...r,available:true,certified:false,preview:false,illustrativeFallback:true,
        label:'Illustrative',reason:'Reference weather · illustrative event response',
        windows:[{...result,publishedBaseline:published}],
        score:{published:[published],scenario:[scenario],delta:[delta],available:true}};
    }catch(error){return retained(input,error.message||fallback||'Illustrative scenario unavailable');}
  }

  async function run(input) {
    const {grid:g,event:e,projection:pr,manifest:m}=input||{};
    const w=windowOf(input);
    if(!w||!w.values?.length||!exactGrid(g))return retained(input,'Native +12 h grid required');
    if(!e)return publicRisk(input,null);
    if(!pr)return publicRisk(input,e,'Projection required for the scenario');
    try{
      if(input.context?.privateLocalSample){
        const c=bind(input);
        if(!['high_wind','heavy_rain','hurricane'].includes(e.type))
          throw Error('This event has no certified private preview formula');
        return boundPreview(input,c,e,pr,m,g);
      }
      if(live.enabled(m,locationOf(input))){
        const cache=await live.load(m,locationOf(input));
        return live.fromCache(cache,m,g,e,pr);
      }
      if(!input.context&&!m?.scenario_preview)return publicRisk(input,e);
      if(input.context&&typeof input.context!=='object')throw Error('Malformed configured Preview context');
      if(!input.context)input={...input,context:await loadInputs(m,g)};
      if(typeof input.context.grid!=='object'||!input.context.publication||!input.context.mask||
         !input.context.raw||!input.context.published||!input.context.weights)
        throw Error('Malformed configured Preview context');
      if(e.type==='prescribed_burn')throw Error('Paired fuel results required');
      return boundPreview(input,bind(input),e,pr,m,g);
    }catch(error){return retained(input,error.message||'Scenario unavailable');}
  }

  function boundPreview(input,c,e,pr,m,g){
    try{
      if(!c||!exactGrid(g)||typeof pr?.forward!=='function')throw Error('Matching +12 h inputs required');
      const w=windowOf(input);
      if(!w||w.values?.length!==c.published?.length)throw Error('Matching +12 h inputs required');
      const n=c.published.length,scenario=Float32Array.from(c.published),delta=missing(n),indices=[];
      for(let i=0;i<n;i++)if(c.mask[i])delta[i]=0;
      function store(i,value) {
        scenario[i]=value;
        delta[i]=scenario[i]-c.published[i];
        if(finite(delta[i]))indices.push(i);
      }
      const [,,x0,,,y0]=g.transform;
      const inverseProjected=(x,y)=>pr.forward([x,y]);
      if(e.type==='high_wind'){
        windArrays(c,n);
        if(e.startH!==0||e.durationH<12)throw Error('Select a corridor starting at issue for at least 12 h');
        if(e.windMph>0){
          const points=live.resample(e.windPath?.map(p=>pr.inverse(p)));
          const edit=wind.corridorEdit({grid:{nx:g.width,ny:g.height,affine:g.transform},u:c.u,v:c.v,support:c.mask,
            pointsXY:points,inverseProjected,widthKm:e.radiusKm*2,targetSpeedMs:e.windMph*.44704,strength:INTERVENTION_STRENGTH});
          for(let j=0;j<edit.cells.length;j++){
            const i=edit.cells[j]; store(i,changed(c,i,rawWind(c,i,edit.du[j],edit.dv[j]),0));
          }
        }
      }else if(e.type==='heavy_rain'||e.type==='hurricane'){
        weatherArrays(c,n);
        const storm=e.type==='hurricane',center=pr.inverse(e.center),radius=e.radiusKm*1000;
        const track=storm?e.track?.map(([lon,lat,vmaxKt],j)=>{
          const [x,y]=pr.inverse([lon,lat]);
          return {hour:e.startH+j*e.durationH/(e.track.length-1),x,y,vmaxKt};
        }):null;
        if(storm){
          windArrays(c,n);
          if(!(track?.length>=2))throw Error('Storm track required');
        }
        const area=storm?null:e.area;
        const footprint=area?[[area.bounds[0],area.bounds[1]],[area.bounds[0],area.bounds[3]],
          [area.bounds[2],area.bounds[1]],[area.bounds[2],area.bounds[3]]].map(p=>pr.inverse(p)):[center];
        const [c0,c1,r0,r1]=bounds(g,storm?track.map(k=>[k.x,k.y]):footprint,storm?Math.max(500000,radius):area?10000:radius+5000);
        let eligible=0;
        for(let row=r0;row<=r1;row++)for(let col=c0;col<=c1;col++){
          const i=row*g.width+col,x=x0+5000*(col+.5),y=y0-5000*(row+.5);
          if(!c.mask[i])continue;
          let covered=0,forecast=null;
          if(storm){
            if(track.every((k,j)=>j===0||distanceToSegment(x,y,track[j-1],k)>Math.max(500000,radius)))continue;
          }else{
            covered=areaCoverage(area,pr,x,y,center,radius);
            if(!covered)continue;
          }
          forecast=hourlyFor(c,i);
          if(!forecast||!Object.hasOwn(rain.moistureOfExtinctionPct,c.fuel[i])){
            scenario[i]=NaN;delta[i]=NaN;continue;
          }
          eligible++;
          let windDelta=0,hourly=forecast.hourly,extra;
          if(storm){
            const forcing=cyclone.forcing({track,landfallHour:e.landfallHours??null,
              windPeakRadiusKm:Math.min(25,e.radiusKm/2),windSupportRadiusKm:e.radiusKm,
              windStrength:INTERVENTION_STRENGTH,landRain:cyclone.DEVELOPMENT_LAND_RAIN,
              x,y,inverseProjected,inputWind:{uMs:c.u[i],vMs:c.v[i]},hourly});
            windDelta=rawWind(c,i,forcing.inputEdit.du,forcing.inputEdit.dv);
            hourly=forcing.hourlyWind;extra=e.rainIn===0?new Array(12).fill(0):forcing.extraRainMm;
          }else extra=rain.drawnRain({depthMm:e.rainIn*25.4,startH:e.startH,durationH:e.durationH,coveredSubpoints:covered});
          const {deltaDamping}=rain.trajectories({fuelCode:c.fuel[i],initial:forecast.initial,hourly,extraRainMm:extra});
          store(i,changed(c,i,windDelta,RAIN_BETA*deltaDamping));
        }
        if(!eligible)throw Error('No supported fuel and weather cells in the scenario');
      }else return retained(input,'Select an available event');

      let before=0,after=0,span=0;
      for(const i of indices){before+=c.published[i];after+=scenario[i];span=Math.max(span,Math.abs(delta[i]));}
      const cells=indices.length,baseline=Float32Array.from(c.published);
      const summary={cells,areaKm2:25*cells,publishedReference:cells?before/cells:NaN,
        publishedScore:cells?before/cells:NaN,scenarioScore:cells?after/cells:NaN,changeScore:cells?(after-before)/cells:0};
      return {available:true,certified:false,preview:true,label:'Preview',issueTimeUtc:c.issueTime,
        windows:[{leadHours:12,targetTime:c.targetTime,publishedBaseline:baseline,baseline,scenario,delta,scoreSpan:span,summary}],
        score:{published:[baseline],scenario:[scenario],delta:[delta],available:true},footprint:{indices},scoreSpan:span,span:0};
    }catch(error){return retained(input,error.message||'Scenario unavailable');}
  }

  function distanceToSegment(x,y,a,b){
    const dx=b.x-a.x,dy=b.y-a.y;
    const length=dx*dx+dy*dy,t=length?clamp(((x-a.x)*dx+(y-a.y)*dy)/length):0;
    return Math.hypot(x-a.x-t*dx,y-a.y-t*dy);
  }
  const api={run,CONTEXT_VERSION};
  if(cjs)module.exports=api;else root.FireScenarioPreview=api;
})(typeof globalThis==='object'?globalThis:this);
