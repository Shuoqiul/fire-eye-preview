'use strict';
/* Same-release browser binding for the accepted wind/fuel score families. */
(function(root){
  const cjs=typeof module==='object'&&module.exports;
  const score=cjs?require('./counterfactual-pack7-score.js'):root.FirePack7Score;
  const wind=cjs?require('./counterfactual-pack7-wind.js'):root.FirePack7Wind;
  const SCHEMA='fire-eye/pack7-cache-v2', KEY=/^[a-f0-9]{64}$/;
  const NAMES=['raw','published','weights','mask','u','v','fuel'];
  const need=(q,m)=>{if(!q)throw Error(m);};
  const copyField=(value,n,bytes)=>{
    need(typeof value==='string'&&value.length===4*Math.ceil(n*bytes/3),'Invalid public cache array length.');
    const b=cjs?Buffer.from(value,'base64'):Uint8Array.from(atob(value),c=>c.charCodeAt(0));
    need(b.length===n*bytes,'Invalid public cache array bytes.');
    const d=new DataView(b.buffer,b.byteOffset,b.byteLength);
    return bytes===1?Uint8Array.from(b):Float32Array.from({length:n},(_,i)=>d.getFloat32(4*i,true));
  };
  function context(cache,m,descriptor){
    const g=cache?.grid,cert=cache?.certificate;
    const endpoint=m.runs?.find(x=>x.lead_hours===12);
    need(cache?.schema===SCHEMA&&cache.publicOptIn===true&&cache.releaseId===m.release_id&&
      cache.sourceId===endpoint?.source_id&&Date.parse(cache.issueTimeUtc)===Date.parse(m.issue_time_utc)&&
      Number.isFinite(Date.parse(cache.targetTimeUtc))&&Date.parse(cache.targetTimeUtc)===Date.parse(endpoint?.target_time_utc)&&
      Date.parse(cache.targetTimeUtc)-Date.parse(cache.issueTimeUtc)===43200000,'Same issue, source and +12 h published release required.');
    need(g?.width===descriptor?.width&&g?.height===descriptor?.height&&Number.isInteger(g?.width)&&g.width>0&&
      Number.isInteger(g?.height)&&g.height>0&&g.width*g.height<=2000000&&
      g.crs==='EPSG:5070'&&g.transform?.length===6&&g.transform.every((v,i)=>Number.isFinite(v)&&v===descriptor.transform[i])&&
      g.transform[0]===5000&&g.transform[1]===0&&g.transform[3]===0&&g.transform[4]===-5000,'Same native 5 km Albers grid required.');
    need(KEY.test(cache.checkpointSha256||'')&&KEY.test(cache.normalizationSha256||'')&&KEY.test(cache.gridId||'')&&
      cache.frame==='hrrr-lcc-grid'&&cert?.schema==='fire-eye/pack7-runtime-v1'&&
      cert.checkpointSha256===cache.checkpointSha256&&cert.normalizationSha256===cache.normalizationSha256&&
      cert.gridId===cache.gridId&&KEY.test(cert.blindReportSha256||''),'Matching frozen checkpoint, grid and blind report required.');
    need(cache.arrays&&Object.keys(cache.arrays).every(k=>NAMES.includes(k)), 'Only public scoring fields belong in the cache.');
    const n=g.width*g.height, fields={};
    for(const k of NAMES)if(cache.arrays[k]!==undefined)fields[k]=copyField(cache.arrays[k],n,k==='mask'?1:4);
    need(['raw','published','weights','mask'].every(k=>fields[k]?.length===n)&&fields.mask.some(x=>x===1)&&
      fields.mask.every(x=>x===0||x===1),'A complete native model mask and baselines are required.');
    return {context:{...fields,releaseId:cache.releaseId,boundReleaseId:cache.releaseId,checkpointSha256:cache.checkpointSha256,
      normalizationSha256:cache.normalizationSha256,gridId:cache.gridId,leadHours:12,frame:cache.frame,
      issueTimeUtc:cache.issueTimeUtc,targetTimeUtc:cache.targetTimeUtc,publication:cache.publication},cert};
  }
  function resample(path){
    need(path?.length>=2&&path.length<=512,'A drawn corridor is required.');
    const pts=[path[0]];
    let carried=0;
    for(let i=1;i<path.length;i++){
      let [x,y]=path[i-1]; const [u,v]=path[i];
      let d=Math.hypot(u-x,v-y);
      need(Number.isFinite(d)&&d<3000000,'Finite projected wind path required.');
      while(carried+d>=2500){
        const z=(2500-carried)/d;
        x+=(u-x)*z;y+=(v-y)*z;pts.push([x,y]);
        need(pts.length<512,'Corridor is longer than the tested route.');
        d=Math.hypot(u-x,v-y);carried=0;
      }
      carried+=d;
    }
    if(Math.hypot(pts.at(-1)[0]-path.at(-1)[0],pts.at(-1)[1]-path.at(-1)[1])>10)pts.push(path.at(-1));
    need(pts.length>=2,'The corridor has no resolved length.');return pts;
  }
  function geometry(points){
    const angles=[];
    for(let j=1;j<points.length;j++)angles.push(Math.atan2(points[j][1]-points[j-1][1],points[j][0]-points[j-1][0]));
    const turn=angles.slice(1).map((a,i)=>Math.atan2(Math.sin(a-angles[i]),Math.cos(a-angles[i])));
    if(turn.reduce((n,a)=>n+Math.abs(a),0)<.08)return 'straight';
    const sign=turn.filter(a=>Math.abs(a)>.003).map(Math.sign);
    const changes=sign.slice(1).filter((s,i)=>s!==sign[i]).length;
    return changes>1?'compound':changes===1?'s-bend':'gentle-arc';
  }
  function editOf(event,g,c,cert,projection){
    if(event.type==='high_wind'){
      const s=cert.families?.wind?.scope;
      need(s&&event.startH===0&&event.durationH>=12&&c.u&&c.v,'Certified issue-frame wind and matching duration required.');
      const path=resample(event.windPath?.map(p=>projection.inverse(p)));
      const strength=(s.strength[0]+s.strength[1])/2;
      const physical=wind.corridorEdit({grid:{nx:g.width,ny:g.height,affine:g.transform},u:c.u,v:c.v,
        support:Uint8Array.from(c.mask,(x,i)=>x&&Number.isFinite(c.u[i])&&Number.isFinite(c.v[i])?1:0),
        pointsXY:path,inverseProjected:(x,y)=>projection.forward([x,y]),widthKm:event.radiusKm*2,
        targetSpeedMs:event.windMph*.44704,strength});
      return {family:'wind',geometry:geometry(path),...physical};
    }
    if(event.type==='prescribed_burn'){
      need(cert.families?.fuel&&c.fuel&&event.startH===0,'Certified fixed-canopy fuel cache required.');
      const [x,y]=projection.inverse(event.center);
      const col=Math.floor((x-g.transform[2])/5000),row=Math.floor((g.transform[5]-y)/5000);
      need(col>=0&&col<g.width&&row>=0&&row<g.height,'Choose a native cell in the certified forecast.');
      const cell=row*g.width+col,before=c.fuel[cell];
      const after=before===186?102:before===146?121:undefined;
      need(c.mask[cell]&&after!==undefined,'This cell has no validated fuel substitution.');
      return {family:'fuel',cells:[cell],before,after,canopyChanged:false};
    }
    throw Error('This event has no certified Fire-Eye score for the selected forecast.');
  }
  function fromCache(cache,m,grid,event,projection){
    const {context:c,cert}=context(cache,m,grid);
    const edit=editOf(event,grid,c,cert,projection);
    const solved=score.solve({certificate:cert,context:c,edit});
    if(solved.status!=='available')throw Error(solved.reason);
    let baseline=0,scenario=0,max=0;
    for(const i of edit.cells){baseline+=c.published[i];scenario+=solved.scenario[i];max=Math.max(max,Math.abs(solved.delta[i]));}
    const n=edit.cells.length;
    const width=c.published.length, empty=new Float32Array(width).fill(NaN);
    const summary={cells:n,areaKm2:25*n,publishedScore:baseline/n,scenarioScore:scenario/n,changeScore:(scenario-baseline)/n,
      publishedReference:baseline/n,baseline:NaN,scenario:NaN};
    const windows=[{leadHours:12,targetTime:c.targetTimeUtc,publishedBaseline:c.published,
      baseline:empty,scenario:empty,delta:solved.delta,scoreSpan:max,summary}];
    return {windows,scoreSpan:max,span:0,available:true,certified:true,edit,footprint:{indices:edit.cells},
      score:{published:[c.published],scenario:[solved.scenario],delta:[solved.delta],available:true}};
  }
  function enabled(m, location){
    return !!m?.pack7||new URL(String(location)).searchParams.get('pack7')==='1';
  }
  const cacheLoads=new Map();
  async function load(m,location){
    if(!enabled(m,location))return null;
    const h=m.pack7 || await (async()=>{const r=await fetch('./pack7/staging-manifest.json');need(r.ok,'No cached certified +12 h release is available.');return r.json();})();
    need(typeof h.path==='string'&&/^\.\/pack7\/[A-Za-z0-9._-]+\/cache\.json$/.test(h.path)&&
      h.path.includes('/'+m.release_id+'/')&&KEY.test(h.sha256||''),'Valid cache digest for the active release required.');
    const key=h.path+'#'+h.sha256;
    if(!cacheLoads.has(key))cacheLoads.set(key,(async()=>{
      const r=await fetch(h.path);need(r.ok,'Certified release cache unavailable.');
      const array=await r.arrayBuffer();need(array.byteLength<=24*1024*1024,'Certified cache size exceeds the published limit.');
      const digest=await crypto.subtle.digest('SHA-256',array);
      need(Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('')===h.sha256,'Certified cache checksum differs.');
      return JSON.parse(new TextDecoder().decode(array));
    })().catch(e=>{cacheLoads.delete(key);throw e;}));
    return cacheLoads.get(key);
  }
  const out={SCHEMA,context,enabled,load,fromCache,resample,geometry};
  if(cjs)module.exports=out;else root.FirePack7Live=out;
})(typeof globalThis==='object'?globalThis:this);
