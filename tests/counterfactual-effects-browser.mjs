import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const { chromium } = await import(process.env.CF_PLAYWRIGHT_MODULE || '../../cf-app/node_modules/playwright/index.mjs');
const port = process.env.CF_PORT || 5591, url = 'http://127.0.0.1:' + port + '/';
const server = spawn(process.execPath, ['scripts/serve-research.mjs'], {
  cwd: fileURLToPath(new URL('..', import.meta.url)), env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'inherit']
});
const route = [[-128.1,33.1],[-126.9,34.65],[-125.25,36.12],[-123.7,37.75],[-122.2,39.02],[-119.9,39.44]];
const sample = 233599;
let browser;

async function open(viewport, reducedMotion = 'no-preference', mobile = false) {
  const page = await browser.newPage({ viewport, reducedMotion, isMobile:mobile, hasTouch:mobile });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
  await page.goto(url);
  await page.waitForFunction(() => window.fireEyePreview?.ready && window.FireWhatIfEffects);
  if(await page.locator('#sidebar.collapsed').count())await page.locator('#menu-toggle').click();
  await center(page,[-83.7,35.4],5.2);
  const entry = page.getByRole('button', { name: 'What-if ...?', exact: true });
  assert.equal(await entry.count(), 1);
  await entry.click();
  await page.getByRole('button', { name: 'Simulate event scenario' }).waitFor();
  const opened=await page.evaluate(async()=>{
    window.dispatchEvent(new Event('resize'));
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    return fireEyePreview.map.getCenter().toArray();
  });
  assert.ok(Math.hypot(opened[0]+83.7,opened[1]-35.4)<1e-6,JSON.stringify(opened));
  await page.locator('#cf-cyclone-legend').waitFor({state:'hidden'});
  // Keep browser/map timing native. Anchor the effect clock for reproducible frame inspection.
  await page.evaluate(() => {
    const draw = FireWhatIfEffects.prototype.draw;
    FireWhatIfEffects.prototype.draw = function(now, options) {
      const knob = this.source?.motion?.speed;
      const scale = this.event?.type === 'hurricane' || knob == null ? 1 : .47 + knob/80;
      const ctx=this.ctx,stroke=ctx.stroke,arc=ctx.arc,marks={rain:0,puffs:0};
      ctx.stroke=function(...args){if(['#126da9','#61e4ff'].includes(ctx.strokeStyle))marks.rain++;return stroke.apply(this,args);};
      ctx.arc=function(...args){marks.puffs++;return arc.apply(this,args);};
      try{draw.call(this, window.weatherTestTime == null ? now : this.started + window.weatherTestTime*1000/scale, options);}
      finally{ctx.stroke=stroke;ctx.arc=arc;}
      if(!this.preference.matches)window.weatherMarks=marks;
    };
  });
  return { page, errors };
}
async function frame(page, time, name) {
  const stats = await page.evaluate(async time => {
    window.weatherTestTime = time;
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const canvas = document.querySelector('#cf-weather-effects'), ctx = canvas.getContext('2d');
    const data = ctx.getImageData(0,0,canvas.width,canvas.height).data;
    let count=0, blue=0, flame=0, burnEnergy=0, outline=0, bright=0, minX=canvas.width, maxX=0, sumX=0, hash=5381;
    for(let i=0;i<data.length;i+=4){
      const [r,g,b,a] = [data[i],data[i+1],data[i+2],data[i+3]];
      if(a<14)continue;
      const x=i/4%canvas.width;
      count++;sumX+=x;minX=Math.min(minX,x);maxX=Math.max(maxX,x);
      if(b>140&&g>107&&r<130)blue++;
      if(r>208&&g>90&&a>88&&b<128)flame++;
      if(r>175&&r>g+20&&b<125)burnEnergy+=a;
      if(r>=87&&r<=132&&g<56&&b<64&&a>120)outline++;
      if(a>35&&r>150&&g>181&&b>194)bright++;
      hash=(Math.imul(31,hash)+i*(r+g+b+a))>>>0;
    }
    return {kind:canvas.dataset.effect,count,blue,flame,burnEnergy,outline,bright,hash,cx:sumX/count,minX,maxX,hidden:canvas.hidden,marks:window.weatherMarks};
  },time);
  if (process.env.CF_SHOTS && name) await page.screenshot({ path: join(process.env.CF_SHOTS, name+'.png') });
  return stats;
}

async function expectFootprintMean(page){
  const values=await page.evaluate(()=>{
    const {result,windowIndex}=fireEyeCounterfactual.state,series=result.score;
    const b=series.published[windowIndex],s=series.scenario[windowIndex],d=series.delta[windowIndex];
    const ids=Array.from(result.footprint.indices).filter(i=>[b[i],s[i],d[i]].every(Number.isFinite));
    return [b,s,d].map((a,j)=>{
      if(!ids.length)return '—';
      const v=ids.reduce((sum,i)=>sum+a[i],0)/ids.length;
      return (j===2&&v>0?'+':'')+v.toFixed(4);
    });
  });
  assert.deepEqual(await page.locator('#cf-footprint-mean dd').allTextContents(),values);
  return values;
}
async function center(page, center, zoom) {
  await page.evaluate(({center,zoom}) => fireEyePreview.map.jumpTo({center,zoom,bearing:0,pitch:0,padding:{left:0,right:0,top:0,bottom:0}}), {center,zoom});
}
async function expectCycloneLegend(page){
  const legend=page.locator('#map #cf-cyclone-legend');
  await legend.waitFor();
  const layout=await legend.evaluate(el=>{
    const arrow=el.querySelector('.cf-intensity-arrow'),label=[...arrow.children];
    const positions=label.map(item=>item.getBoundingClientRect());
    const b=el.getBoundingClientRect(),d=document.querySelector('#cf-panel').getBoundingClientRect();
    return {labels:label.map(item=>item.textContent),bottomSpace:innerHeight-b.bottom,
      row:positions.every((p,i)=>p.y===positions[0].y&&p.width>0&&(!i||p.x>positions[i-1].x)),
      overlaps:b.left<d.right&&b.right>d.left&&b.top<d.bottom&&b.bottom>d.top,
      clipped:getComputedStyle(arrow).clipPath.startsWith('polygon(')};
  });
  assert.deepEqual(layout.labels,['TD','TS','Cat 1','Cat 2','Cat 3','Cat 4','Cat 5']);
  assert.ok(layout.row&&layout.clipped&&!layout.overlaps&&layout.bottomSpace>=0&&layout.bottomSpace<60,JSON.stringify(layout));
}
async function expectBlankHurricane(page){
  await page.locator('#cf-cyclone-legend').waitFor({state:'hidden'});
  const draft=await page.evaluate(()=>{
    const map=fireEyePreview.map,source=map.getStyle().sources['cf-event'];
    return {track:fireEyeCounterfactual.event.track,features:source.data.features.length,run:document.querySelector('#cf-run').disabled};
  });
  assert.deepEqual(draft,{track:[],features:0,run:true});
}
async function paint(page,type){
  await page.locator('[data-event="'+type+'"]').click();
  const drawing=page.locator('.cf-brush-canvas');
  await drawing.waitFor();
  await page.locator('#cf-weather-effects').waitFor({state:'hidden'});
  await center(page,[-90,35],5.1);
  await page.locator('input[aria-label="Brush size"]').fill('67');
  const points=[[818,430],[890,475],[973,463],[1043,499],[1143,444]];
  await page.mouse.move(...points[0]);await page.mouse.down();
  for(const p of points.slice(1))await page.mouse.move(...p,{steps:8});
  await page.mouse.up();
  await page.getByRole('button',{name:'Eraser',exact:true}).click();
  await page.locator('input[aria-label="Eraser size"]').fill('23');
  await page.mouse.click(973,463);
  await page.getByRole('button',{name:'Confirm',exact:true}).click();
  await drawing.waitFor({state:'detached'});
  await page.locator('#cf-weather-effects').waitFor();
}

try {
  await Promise.race([once(server.stdout,'data'),once(server,'exit').then(([code])=>{throw Error('Preview server exited: '+code);})]);
  browser = await chromium.launch({headless:true,...(process.env.CF_CHROMIUM?{executablePath:process.env.CF_CHROMIUM}:{}),
    args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  if(!process.env.CF_MOBILE_ONLY){
    const { page, errors } = await open({width:1440,height:900});
    await paint(page,'heavy_rain');
    const rainA=await frame(page,.42,'rain-early'),rainB=await frame(page,1.1,'rain-late');
    assert.equal(rainA.kind,'heavy_rain');
    assert.ok(rainA.blue>1000 && rainA.hash!==rainB.hash && Math.abs(rainA.cx-rainB.cx)<18, JSON.stringify({rainA,rainB}));
    const rates=[];
    for(const inches of ['0.2','0.4','0.6','0.8','1.0']){
      await page.locator('[data-preset="'+inches+' in"]').click();
      rates.push((await frame(page,1,'rain-'+inches)).marks.rain);
    }
    assert.ok(rates[0]>0 && rates.every((n,i)=>i===0||n>rates[i-1]),JSON.stringify(rates));
    assert.ok(rates[0]<.4*rates[3] && rates[4]>1.15*rates[3],JSON.stringify(rates));
    console.log('Visible rain drops and ground splashes at 0.2–1.0 in:',rates);
    await page.getByRole('button',{name:'Simulate event scenario'}).click();
    await page.locator('.cf-illustrative').waitFor();
    await expectFootprintMean(page);
    assert.deepEqual(await page.locator('.cf-viewbar button').allTextContents(),['Reference','What-if','Difference']);
    assert.equal(await page.locator('#cf-view-scenario').getAttribute('aria-pressed'),'true');
    const rainResult=await frame(page,1.3,'rain-result');
    assert.ok(rainResult.hidden&&rainResult.count===0);
    await page.locator('#cf-view-baseline').click();
    await page.locator('#cf-weather-effects').waitFor({state:'hidden'});
    await page.locator('#cf-view-change').click();
    await page.locator('#cf-weather-effects').waitFor({state:'hidden'});
    await page.mouse.move(904,487);
    const label=await page.locator('#cf-map-tooltip .map-cell-values').textContent({timeout:10000});
    assert.match(label,/^Reference \d\.\d{4} · What-if \d\.\d{4} · Difference [+-]?\d\.\d{4}$/);

    await paint(page,'prescribed_burn');
    const burnInitial=await frame(page,.07,'burn-start'),burnNear=await frame(page,1.45,'burn-centre'),
      burnFar=await frame(page,4.85,'burn-spread'),burnRest=await frame(page,7.13,'burn-end'),
      burnRepeat=await frame(page,8.65);
    assert.equal(burnNear.kind,'prescribed_burn');
    assert.ok(burnInitial.outline>300&&burnRest.outline===burnInitial.outline&&burnRest.flame===0,JSON.stringify({burnInitial,burnRest}));
    assert.ok(burnNear.flame>500&&burnFar.flame>500&&burnFar.hash!==burnNear.hash&&burnRepeat.flame>500,JSON.stringify({burnNear,burnFar,burnRepeat}));
    // The eraser hole remains clear while the inside front travels.
    const hole=await page.evaluate(()=>{
      const c=document.querySelector('#cf-weather-effects'),r=c.getBoundingClientRect(),d=devicePixelRatio;
      return c.getContext('2d').getImageData(Math.round((973-r.left)*d),Math.round((463-r.top)*d),1,1).data[3];
    });
    assert.equal(hole,0);
    const intensity=[];
    for(const preset of ['Light treatment','Older treatment','Recent treatment']){
      await page.locator('[data-preset="'+preset+'"]').click();
      intensity.push((await frame(page,4.85,'burn-'+preset.split(' ')[0])).burnEnergy);
    }
    assert.ok(intensity[0]>0&&intensity[0]<.68*intensity[2]&&intensity[0]<intensity[1]&&intensity[1]<intensity[2],JSON.stringify(intensity));
    await page.getByRole('button',{name:'Simulate event scenario'}).click();
    await page.locator('.cf-illustrative').waitFor();
    const burnResult=await frame(page,3,'burn-result');
    assert.ok(burnResult.hidden&&burnResult.count===0);
    for(const view of ['change','baseline']){
      await page.locator('#cf-view-'+view).click();
      await page.locator('#cf-weather-effects').waitFor({state:'hidden'});
    }

    await page.locator('[data-event="hurricane"]').click();
    await page.locator('.cf-brush-canvas').waitFor();
    await expectBlankHurricane(page);
    await page.locator('#cf-weather-effects').waitFor({state:'hidden'});
    await page.getByRole('button',{name:'Cancel',exact:true}).click();
    await expectBlankHurricane(page);
    assert.equal(await page.evaluate(()=>fireEyeCounterfactual.run()),null);
    await page.locator('[data-preset="Super typhoon"]').click();
    await expectBlankHurricane(page);
    await page.locator('#cf-draw-event').click();
    const drawPath=async points=>{
      await page.mouse.move(...points[0]);await page.mouse.down();
      for(const point of points.slice(1))await page.mouse.move(...point,{steps:8});
      await page.mouse.up();
    };
    const confirm=page.getByRole('button',{name:'Confirm',exact:true});
    await drawPath([[820,488],[925,428],[1050,388]]);
    assert.ok(await confirm.isEnabled());
    await page.getByRole('button',{name:'Redraw',exact:true}).click();
    assert.ok(await confirm.isDisabled());
    await expectBlankHurricane(page);
    await drawPath([[829,484],[964,434],[1105,479]]);
    await confirm.click();
    await expectCycloneLegend(page);
    const confirmed=await page.evaluate(()=>fireEyeCounterfactual.event.track);
    assert.equal(confirmed.length,6);assert.ok(confirmed.every(p=>p[2]>95));
    assert.ok(await page.locator('#cf-run').isEnabled());
    await page.locator('#cf-draw-event').click();
    await page.locator('#cf-cyclone-legend').waitFor({state:'hidden'});
    assert.ok(await page.locator('#cf-run').isDisabled());
    assert.equal(await page.evaluate(()=>fireEyePreview.map.getLayoutProperty('cf-event-line','visibility')),'none');
    await page.getByRole('button',{name:'Cancel',exact:true}).click();
    await expectCycloneLegend(page);
    assert.deepEqual(await page.evaluate(()=>fireEyeCounterfactual.event.track),confirmed);
    await page.evaluate(points=>{
      const api=fireEyeCounterfactual,e=api.event;
      const base=FirePresets.apply(e);
      api.setEvent({...base,center:points[0],track:points.map(p=>[...p,base.cyclonePresetKt])});
    },route);
    await center(page,[-135,36.4],5);
    const stormA=await frame(page,3.02,'cyclone-offshore'),stormB=await frame(page,7.1,'cyclone-coast');
    assert.equal(stormA.kind,'hurricane');
    assert.ok(stormA.bright>100&&stormB.bright>100&&stormB.cx>stormA.cx+35&&stormA.hash!==stormB.hash,JSON.stringify({stormA,stormB}));
    assert.ok(stormA.marks.puffs>350&&stormB.marks.puffs>350&&stormA.marks.puffs!==stormB.marks.puffs,JSON.stringify([stormA.marks,stormB.marks]));
    assert.equal(await page.locator('.cf-cyclone-marker').count(),0);
    const colors=await page.locator('.cf-intensity-class').evaluateAll(swatches=>swatches.map(s=>s.style.getPropertyValue('--storm-color')));
    assert.deepEqual(colors,['#5dbaff','#01faf4','#ffffcd','#fee775','#ffc140','#ff8f21','#ff6060']);
    const dragTrack=async(a,b,dx,dy)=>{
      const point=await page.evaluate(([a,b])=>{
        const m=fireEyePreview.map,p=m.project(a),q=m.project(b),box=m.getContainer().getBoundingClientRect();
        return {x:box.left+(p.x+q.x)/2,y:box.top+(p.y+q.y)/2};
      },[a,b]);
      await page.mouse.move(point.x,point.y);await page.mouse.down();await page.mouse.move(point.x+dx,point.y+dy,{steps:4});await page.mouse.up();
      return page.evaluate(()=>fireEyeCounterfactual.event.track.map(p=>p.slice(0,2)));
    };
    const changedDot=await dragTrack(route[0],route[0],-11,9);
    assert.notDeepEqual(changedDot[0],route[0]);assert.deepEqual(changedDot.slice(1),route.slice(1));
    const changedRoute=await dragTrack(route[1],route[2],13,8);
    assert.ok(changedRoute.every((p,i)=>Math.abs(changedRoute[0][0]-changedDot[0][0]-(p[0]-changedDot[i][0]))<1e-9&&Math.abs(p[0]-changedDot[i][0])>.01));
    await page.evaluate(points=>{
      const api=fireEyeCounterfactual,e=api.event;
      api.setEvent({...e,center:points[0],track:points.map(p=>[...p,e.track[0][2]])});
    },route);
    const scores=[];
    for(const preset of ['Tropical storm','Severe tropical storm','Hurricane','Severe typhoon','Super typhoon']){
      await page.locator('[data-preset="'+preset+'"]').click();
      await page.getByRole('button',{name:'Simulate event scenario'}).click();
      await page.locator('.cf-illustrative').waitFor({timeout:30000});
      await expectFootprintMean(page);
      const row=await page.evaluate(async i=>{
        const r=fireEyeCounterfactual.result,{published:[b],scenario:[s],delta:[d]}=r.score;
        const m=fireEyePreview.manifest,run=m.runs.find(w=>w.lead_hours===12),grid=await fireEyePreview.gridFor(m,run);
        const mask=new Set(r.footprint.indices);let invalid=0;
        for(let k=0;k<b.length;k++){
          const raw=grid.view.getUint16(k*2,true);
          if(!Object.is(b[k],raw===grid.grid.nodata?NaN:Math.fround(raw*grid.grid.scale)))invalid++;
          if(Number.isFinite(b[k])){
            if(d[k]!==Math.fround(s[k]-b[k])||!mask.has(k)&&d[k]!==0)invalid++;
          }else if(!Number.isNaN(d[k])||!Number.isNaN(s[k]))invalid++;
        }
        return {reference:b[i],whatIf:s[i],difference:d[i],invalid};
      },sample);
      assert.equal(row.invalid,0);
      assert.equal(row.reference.toFixed(4),'0.1860');
      scores.push(row.whatIf.toFixed(4));
    }
    assert.equal(new Set(scores).size,5,JSON.stringify(scores));
    console.log('Five presets at Sacramento native cell:',scores);
    // A coastal route and a single viewport exercise the public path
    // that previously looked unchanged even when the cell array changed.
    await center(page,[-126,38],5.1);
    await page.evaluate(()=>{
      const api=fireEyeCounterfactual;api.setEvent(api.defaults('hurricane'));
    });
    const presetSummaries=[];
    let oldWhatIf;
    for(const preset of ['Tropical storm','Super typhoon']){
      await page.locator('[data-preset="'+preset+'"]').click();
      await page.getByRole('button',{name:'Simulate event scenario'}).click();
      await page.locator('.cf-illustrative').waitFor({timeout:30000});
      presetSummaries.push(await expectFootprintMean(page));
      const vectors=await page.evaluate(()=>{
        const r=fireEyeCounterfactual.result;
        window.previousCyclone??=r.score.scenario[0];
        let n=0;
        for(const i of r.footprint.indices)if(Math.abs(window.previousCyclone[i]-r.score.scenario[0][i])>=.001)n++;
        return {n,footprint:r.footprint.indices.length,vmax:fireEyeCounterfactual.event.track[0][2]};
      });
      if(oldWhatIf){assert.ok(vectors.n>1000&&vectors.vmax>2*oldWhatIf.vmax,JSON.stringify(vectors));}
      else oldWhatIf=vectors;
      if(process.env.CF_SHOTS)await page.screenshot({path:join(process.env.CF_SHOTS,'default-'+preset.split(' ')[0]+'.png')});
    }
    assert.equal(presetSummaries[0][0],presetSummaries[1][0]);
    assert.notEqual(presetSummaries[0][1],presetSummaries[1][1]);
    console.log('Coastal route fixture, Reference / What-if / Difference:',presetSummaries);
    await page.evaluate(()=>{
      const api=fireEyeCounterfactual,e=api.event,track=[[-139,35,e.track[0][2]],[-137,36,e.track[0][2]]];
      api.setEvent({...e,center:track[0].slice(0,2),track});
    });
    await page.getByRole('button',{name:'Simulate event scenario'}).click();
    await page.getByText('Outside forecast coverage',{exact:true}).waitFor();
    assert.deepEqual(await expectFootprintMean(page),['—','—','—']);
    await page.locator('[data-event="high_wind"]').click();
    await page.getByRole('button',{name:'Cancel',exact:true}).click();
    await page.locator('#cf-cyclone-legend').waitFor({state:'hidden'});
    assert.ok((await frame(page,2)).hidden);
    await page.locator('#cf-close').click();
    assert.equal(await page.locator('#cf-weather-effects').count(),0);
    assert.deepEqual(errors,[]);
    console.log('Desktop paint/erase, rain loop, spreading burn, cyclone travel, viewport hover and cleanup passed.');
    await page.close();
  }

  for(const viewport of [{width:390,height:844},{width:844,height:390}]){
    const {page:mobile,errors}=await open(viewport,'reduce',true);
    await mobile.locator('[data-event="heavy_rain"]').click();
    await mobile.getByRole('button',{name:'Cancel',exact:true}).click();
    await mobile.evaluate(()=>{
      const api=fireEyeCounterfactual;
      api.setEvent(api.defaults('heavy_rain',[-90,35]));
    });
    await center(mobile,[-90,35],6);
    await mobile.locator('#cf-weather-effects').waitFor();
    const {hash:before,...a}=await frame(mobile,1),{hash:after,...b}=await frame(mobile,4);
    assert.ok(a.blue>100);
    assert.deepEqual(a,b,'Reduced motion keeps the rain coverage and particles in place');
    if(process.env.CF_SHOTS)await mobile.screenshot({path:join(process.env.CF_SHOTS,'mobile-'+viewport.width+'.png')});
    const p=await mobile.locator('#cf-panel').boundingBox();
    assert.ok(p.x>=0&&p.y>=0&&p.x+p.width<=viewport.width+.5&&p.y+p.height<=viewport.height+.5,JSON.stringify(p));
    assert.ok(await mobile.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await mobile.getByRole('button',{name:'Simulate event scenario'}).click();
    await mobile.locator('#cf-view-scenario[aria-pressed="true"]').waitFor();
    await mobile.locator('#cf-weather-effects').waitFor({state:'hidden'});
    await mobile.locator('[data-event="hurricane"]').click();
    await mobile.locator('.cf-brush-canvas').waitFor();
    await expectBlankHurricane(mobile);
    await mobile.getByRole('button',{name:'Cancel',exact:true}).click();
    await expectBlankHurricane(mobile);
    await mobile.evaluate(()=>{
      const api=fireEyeCounterfactual;
      api.setEvent(api.defaults('hurricane',[-89,31]));
    });
    await expectCycloneLegend(mobile);
    if(process.env.CF_SHOTS)await mobile.screenshot({path:join(process.env.CF_SHOTS,'mobile-legend-'+viewport.width+'.png')});
    assert.deepEqual(errors,[]);
    console.log(viewport.width+'×'+viewport.height+': reduced motion, drawer and result passed.');
    await mobile.close();
  }
} finally {
  await browser?.close();
  server.kill();
}
