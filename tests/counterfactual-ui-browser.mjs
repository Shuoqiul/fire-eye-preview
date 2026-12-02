import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';

const {chromium}=await import(process.env.CF_PLAYWRIGHT_MODULE||'../../cf-app/node_modules/playwright/index.mjs');
const port=process.env.CF_PORT||'5199';
const base='http://127.0.0.1:'+port+'/';
const cwd=fileURLToPath(new URL('..',import.meta.url));
const server=spawn(process.execPath,['scripts/serve-research.mjs'],{cwd,env:{...process.env,PORT:port},stdio:['ignore','pipe','inherit']});
let browser;
const valuesAt=({ll,mode})=>{
  const api=fireEyeCounterfactual,s=fireEyePreview;
  const grid=mode==='research'?api.researchContext.grid:s.active.run.overview.grid;
  const q=proj4(grid.proj4,'EPSG:4326').inverse(ll),t=grid.transform;
  const col=Math.floor((q[0]-t[2])/t[0]),row=Math.floor((t[5]-q[1])/(-t[4]));
  if(col<0||col>=grid.width||row<0||row>=grid.height)return null;
  const index=row*grid.width+col,v=api.result.score;
  const value=[v.published[0][index],v.delta[0][index],v.scenario[0][index]];
  return Number.isFinite(value[0])?{index,value}:null;
};
const displayed=([b,d,s])=>{
  const score=x=>Number.isFinite(x)?x.toFixed(4):'—';
  return 'Reference '+score(b)+' · What-if '+score(s)+' · Difference '+(d>0?'+':'')+score(d);
};

async function open(viewport,touch=false,query=''){
  const page=await browser.newPage({viewport,isMobile:touch,hasTouch:touch,reducedMotion:'reduce'}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>route.request().url().startsWith(base)?route.continue():route.abort());
  await page.goto(base+query);
  await page.waitForFunction(()=>window.fireEyePreview?.ready&&window.FireScenarioPreview&&window.fireEyeCounterfactual,null,{timeout:30000});
  await page.evaluate(()=>fireEyeCounterfactual.open());
  assert.equal(await page.locator('[data-event="thunderstorm"]').count(),0);
  assert.equal(await page.locator('#fire-summary:visible').count(),0);
  return {page,errors};
}

async function hover(page,coordinates){
  await page.evaluate(center=>fireEyePreview.map.jumpTo({center,zoom:6,padding:{left:730,right:0,top:0,bottom:0}}),coordinates);
  const point=await page.evaluate(coordinates=>{
    const map=fireEyePreview.map,q=map.project(coordinates),r=map.getCanvasContainer().getBoundingClientRect();
    window.qaHover=null;
    map.once('mousemove',e=>{window.qaHover=e.lngLat.toArray();});
    return {x:q.x+r.left,y:q.y+r.top};
  },coordinates);
  await page.mouse.move(point.x,point.y);
  await page.waitForFunction(()=>window.qaHover&&document.querySelector('#cf-map-tooltip'),null,{timeout:7000});
  const ll=await page.evaluate(()=>window.qaHover),actual=await page.evaluate(valuesAt,{ll,mode:'research'});
  assert.ok(actual);
  const label=await page.locator('#cf-map-tooltip .map-cell-values').textContent();
  assert.equal(label,displayed(actual.value));
  return actual;
}

try{
  await Promise.race([once(server.stdout,'data'),once(server,'exit').then(([c])=>{throw Error('Preview server exited: '+c);})]);
  browser=await chromium.launch({headless:true,...(process.env.CF_CHROMIUM?{executablePath:process.env.CF_CHROMIUM}:{}),
    args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  if(process.env.CF_RESEARCH_SAMPLE==='1'){
    const {page,errors}=await open({width:1400,height:920},false,'?research=1');
    await page.waitForFunction(()=>fireEyeCounterfactual.researchContext,null,{timeout:25000});
    const real=await page.evaluate(async()=>{
      const api=fireEyeCounterfactual,center=[-87,33];
      api.setMode('expert');
      api.setEvent({...api.defaults('high_wind',center),windPath:[[-87.8,33],[-86.2,33]],radiusKm:22,windMph:28,startH:0,durationH:24});
      const r=await api.run();
      if(!r?.available)throw Error(r?.reason||api.state.status);
      const inside=r.footprint.indices.find(i=>r.score.delta[0][i]!==0);
      const g=api.researchContext.grid,t=g.transform,pr=proj4(g.proj4,'EPSG:4326');
      const ll=i=>pr.forward([t[2]+(i%g.width+.5)*t[0],t[5]+(Math.floor(i/g.width)+.5)*t[4]]);
      const outside=r.score.published[0].findIndex((s,i)=>Number.isFinite(s)&&r.score.delta[0][i]===0&&i%g.width>300);
      return {inside,outside,insideLL:ll(inside),outsideLL:ll(outside),certified:r.certified,cells:r.footprint.indices.length};
    });
    assert.equal(real.certified,false);assert.ok(real.cells>100);
    const inside=await hover(page,real.insideLL);assert.equal(inside.index,real.inside);assert.notEqual(inside.value[1],0);
    await page.evaluate(()=>fireEyeCounterfactual.setView('change'));
    const outside=await hover(page,real.outsideLL);assert.equal(outside.value[1],0);assert.equal(outside.value[0],outside.value[2]);
    assert.deepEqual(errors,[]);
    console.log('Retained forecast:',real.cells,'edited cells; desktop inside and outside readouts verified');
    await page.close();
  }

  for(const [width,height] of [[320,667],[375,812],[390,844],[844,390]]){
    const {page,errors}=await open({width,height},true);
    await page.locator('[data-event="heavy_rain"]').click();
    const layout=await page.evaluate(()=>{
      const drawer=document.querySelector('#cf-panel'),r=drawer.getBoundingClientRect();
      let exposed=0;
      for(let y=100;y<innerHeight-28;y+=16)for(let x=24;x<innerWidth-12;x+=20)
        if(document.elementFromPoint(x,y)?.matches('#map canvas.cf-brush-canvas'))exposed++;
      return {overflow:document.documentElement.scrollWidth>innerWidth,box:[r.left,r.top,r.right,r.bottom],
        drawing:fireEyeCounterfactual.visuals.brushActive,exposed};
    });
    assert.ok(layout.drawing);assert.equal(layout.overflow,false);
    assert.ok(layout.box[0]>=0&&layout.box[1]>=0&&layout.box[2]<=width+.5&&layout.box[3]<=height+.5,JSON.stringify(layout));
    assert.ok(layout.exposed>6,'Drawable map area at '+width+'×'+height);
    const result=await page.evaluate(async()=>{
      const api=fireEyeCounterfactual;
      api.setEvent({...api.defaults('heavy_rain',[-87,33]),area:undefined,radiusKm:55,rainIn:1});
      const r=await api.run();
      return {available:r?.available,illustrative:r?.illustrativeFallback,
        changed:r?.score?.delta?.[0].some(x=>Number.isFinite(x)&&x!==0)};
    });
    assert.deepEqual(result,{available:true,illustrative:true,changed:true});
    assert.equal(await page.locator('.cf-illustrative').textContent(),'Illustrative');
    await page.evaluate(()=>fireEyePreview.map.jumpTo({center:[-90,35],zoom:6,padding:{left:0,right:0,top:0,bottom:0}}));
    await page.waitForFunction(()=>fireEyePreview.map.loaded(),null,{timeout:16000}).catch(()=>{});
    const point=await page.evaluate(({source})=>{
      const read=(0,eval)('('+source+')'),m=fireEyePreview.map,r=m.getCanvas().getBoundingClientRect();
      window.qaTouches=[];
      for(const name of ['touchstart','touchend','click'])m.on(name,e=>qaTouches.push({name,ll:e.lngLat?.toArray()}));
      for(let y=r.bottom-40;y>=r.top+70;y-=14)for(let x=r.left+38;x<=r.right-28;x+=18){
        if(!document.elementFromPoint(x,y)?.matches('#map canvas.maplibregl-canvas'))continue;
        const ll=m.unproject([x-r.left,y-r.top]).toArray(),value=read({ll});
        if(value)return {x,y,value};
      }
      return null;
    },{source:String(valuesAt)});
    if(!point)console.error(await page.evaluate(()=>{
      const m=fireEyePreview.map,canvas=m.getCanvas().getBoundingClientRect(),drawer=document.querySelector('#cf-panel').getBoundingClientRect();
      const hits=[100,200,300,400,500,600].filter(y=>y<innerHeight).map(y=>[y,...[12,70,160].map(x=>document.elementFromPoint(x,y)?.outerHTML.slice(0,75))]);
      return {canvas:canvas.toJSON(),drawer:drawer.toJSON(),center:m.getCenter().toArray(),hits,
        area:fireEyeCounterfactual.result.score.published[0].reduce((n,x)=>n+Number.isFinite(x),0)};
    }));
    assert.ok(point,'Inspectable grid point at '+width+'×'+height);
    await page.touchscreen.tap(point.x,point.y);
    let readout;
    try{
      readout=await page.locator('#cf-map-tooltip .map-cell-values').textContent({timeout:6000});
    }catch(e){console.error({width,height,point,touches:await page.evaluate(()=>window.qaTouches)});throw e;}
    const tapLL=await page.evaluate(()=>qaTouches.find(e=>e.name==='touchstart')?.ll);
    assert.ok(tapLL);
    const actual=await page.evaluate(valuesAt,{ll:tapLL});assert.ok(actual);
    assert.equal(readout,displayed(actual.value));
    assert.deepEqual(errors,[]);
    console.log(width+'×'+height+': drawing area and tap readout verified');
    await page.close();
  }
}finally{
  await browser?.close();server.kill();
}
