'use strict';
/* Fire Eye integration: published native grids, one normalized event, scoped map tools. */
(() => {
  const model=window.FireCounterfactual, $=id=>document.getElementById(id);
  const events={hurricane:'Hurricane',high_wind:'High wind',heavy_rain:'Heavy rain',prescribed_burn:'Prescribed burn'};
  const presets=FirePresets.groups;
  const rgb=c=>'rgb('+(Array.isArray(c)?c:[parseInt(c.slice(1,3),16),parseInt(c.slice(3,5),16),parseInt(c.slice(5,7),16)]).map(Math.round).join(', ')+')';
  const OCCUPANCY_RAMP=[[0,[37,87,43]],[.03,[37,87,43]],[.05,[47,113,54]],[.08,[111,150,65]],[.15,[183,187,62]],[.25,[224,180,51]],[.4,[221,112,45]],[.6,[169,47,43]],[1,[169,47,43]]];
  const compareDisplay=window.FireCompareDisplay;
  const state={open:false,event:null,result:null,view:'scenario',mode:'everyone',windowIndex:0,status:'idle'};
  let panel,output,status,token=0,grid,features=[],geoKey='',saved,drag=null,drawing=null,suppressClick=false,brush=null,animation=0,icons=[],windArrows=[],windFieldCache=null,coast=null,coastReady=null,motionTextures=[],motionStart=0,motionCanvas=null,motionPixels=null,motionContext=null,windGeometryKey='',windGeometryTime=0;
  let tooltip=null,activeCell=null,pinnedCell=null,resultIndex=null,touchStart=null,stormSymbols=[];
  const S=()=>window.fireEyePreview;
  const fc=features=>({type:'FeatureCollection',features});
  const feature=(geometry,kind,properties={})=>({type:'Feature',geometry,properties:{kind,...properties}});
  const line=(coordinates,kind)=>feature({type:'LineString',coordinates},kind);
  const score=x=>Number.isFinite(x)?x.toFixed(4):'—';
  const signed=x=>Number.isFinite(x)?(x>0?'+':'')+x.toFixed(4):'—';
  const date=x=>new Date(x).toLocaleString('en-GB',{timeZone:'UTC',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})+' UTC';
  const node=(tag,text='',cls='')=>{const n=document.createElement(tag);n.textContent=text;n.className=cls;return n;};
  const button=(text,action,cls='cf-secondary')=>{const n=node('button',text,cls);n.type='button';n.onclick=action;return n;};
  let researchContext=null,researchRequest=null;
  function message(text,kind=''){state.status=text;if(status){status.textContent=text;status.dataset.kind=kind;}}
  function sampleMatches(manifest=S().manifest){
    return !!researchContext&&researchContext.windows?.[0]?.values?.length&&
      String(researchContext.issueTimeUtc||'')===String(manifest?.issue_time_utc||'');
  }
  function sampleLabelText(){
    if(!researchContext)return 'Reference weather';
    return 'Research preview · '+new Date(researchContext.issueTimeUtc).toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric'});
  }
  function clearCell(){activeCell=null;pinnedCell=null;clearTooltip();if(state.result&&$('cf-cell-readout'))inspectLocation();}
  function clearTooltip(){tooltip?.remove();tooltip=null;}
  function dismissHover(){if(!pinnedCell)clearCell();}
  function setReadout(text){const out=$('cf-cell-readout');if(out)out.textContent=text;}
  function cellRecord(index,source={}){
    const r=state.result,w=r?.windows?.[state.windowIndex],published=r?.score?.published?.[state.windowIndex]?.[index]??w?.publishedBaseline?.[index];
    const scenario=r?.score?.scenario?.[state.windowIndex]?.[index],delta=r?.score?.delta?.[state.windowIndex]?.[index];
    return {...source,index,baseline:Number.isFinite(published)?published:null,scenario:Number.isFinite(scenario)?scenario:null,delta:Number.isFinite(delta)?delta:null};
  }
  function cellLabel(cell,unavailable=false){
    const baseline=score(cell.baseline),scenario=unavailable?'—':score(cell.scenario),change=!unavailable&&Number.isFinite(cell.delta)?signed(cell.delta):'—';
    return `Baseline ${baseline} · Change ${change} · Scenario ${scenario}`;
  }
  function showTooltip(cell,point,pinned=false){
    if(!cell||!point||!state.open||!state.result)return clearTooltip();
    clearTooltip();activeCell=cell;pinnedCell=pinned?cell:null;
    tooltip=node('div','','map-cell-tooltip panel');tooltip.id='cf-map-tooltip';tooltip.classList.toggle('pinned',pinned);tooltip.setAttribute('role','status');
    if(pinned){const close=button('×',()=>{clearCell();setReadout('Hover or tap a 5 km cell');},'icon-button');tooltip.append(close);}
    const label=cellLabel(cell,state.result?.available===false);
    tooltip.append(node('strong',label,pinned?'map-cell-values pinned':'map-cell-values'));
    const map=S().map,box=map.getContainer().getBoundingClientRect(),panelBox=panel?.hidden?null:panel.getBoundingClientRect();
    tooltip.style.left=Math.max(6,Math.min(box.width-178,point.x+10))+'px';tooltip.style.top=Math.max(6,Math.min(box.height-68,point.y-58))+'px';
    map.getContainer().append(tooltip);
    const shown=tooltip.getBoundingClientRect(),dialog=panel?.hidden?null:panel.getBoundingClientRect();
    if(dialog&&shown.left<dialog.right&&shown.right>dialog.left&&shown.top<dialog.bottom&&shown.bottom>dialog.top){const lift=dialog.left-shown.right-8;tooltip.style.left=Math.max(6,parseFloat(tooltip.style.left)+lift)+'px';}
    setReadout(label);
  }
  function exactCell(point){
    if(!state.result||!grid||!point?.every(Number.isFinite))return null;
    const xy=proj4('EPSG:4326',grid.proj4).forward(point),t=grid.transform,det=t[0]*t[4]-t[1]*t[3];
    if(!Number.isFinite(det)||det===0)return null;
    const dx=xy[0]-t[2],dy=xy[1]-t[5],col=Math.floor((t[4]*dx-t[1]*dy)/det),row=Math.floor((-t[3]*dx+t[0]*dy)/det);
    if(col<0||row<0||col>=grid.width||row>=grid.height)return null;
    const i=row*grid.width+col,w=state.result.windows[state.windowIndex],published=state.result.score?.published?.[state.windowIndex]?.[i]??w.publishedBaseline?.[i];if(!Number.isFinite(published))return null;
    return cellRecord(i);
  }
  function normalized(value){if(!Object.hasOwn(events,value?.type))throw Error('Choose an available event');return model.normalize(value);}
  async function loadCoast(){
    coastReady||=fetch('assets/land.geojson').then(r=>{if(!r.ok)throw Error('Coastline unavailable');return r.json();}).then(data=>{coast=FirePresets.coastIndex(data);}).catch(()=>{coastReady=null;});
    await coastReady;
  }
  function defaults(type,center){
    const map=S()?.map,c=map?.getCenter(),view=center||(()=>{if(type==='hurricane'&&map){const r=map.getContainer().getBoundingClientRect();const q=map.unproject([innerWidth>640?(Math.min(700,r.width*.5)+r.width)/2:r.width/2,innerWidth>640?r.height/2:r.height*.78]);return[q.lng,q.lat];}return[c?.lng||-96,c?.lat||38];})(),e=model.defaults(type,view);
    if(type==='hurricane'&&window.FireDrawing){e.track=FireDrawing.coastalTrack(view,map?.getZoom()||4);e.center=e.track[0].slice(0,2);}
    if(['heavy_rain','prescribed_burn'].includes(type))e.area=defaultArea(e);
    if(type==='high_wind')e.radiusKm=50;
    return FirePresets.apply(e);
  }
  function defaultArea(e){const radius=e.radiusKm,nw=move(e.center,315,radius*1.8),se=move(e.center,135,radius*1.8),width=80,height=80,mask=[];for(let y=0;y<height;y++)for(let x=0;x<width;x++)mask.push(Math.hypot(x-39.5,y-39.5)<28?1:0);return {width,height,bounds:[nw[0],se[1],se[0],nw[1]],mask};}

  function invalidate(text='Parameters updated. Run to refresh the comparison.') {
    token++;state.result=null;features=[];geoKey='';resultIndex=null;clearCell();if(output)output.hidden=true;
    if($('cf-run'))$('cf-run').disabled=false;
    S()?.map?.getSource('cf-result')?.setData(fc([]));message(text);
    if(S()?.map)paintResultTexture(S().map);paint();
  }
  function publicEvent(value){
    if(state.mode!=='everyone')return value;
    const next={...value,startH:0,durationH:24};
    if(next.type==='high_wind')next.radiusKm=Math.max(10,Math.min(100,next.radiusKm));
    if(next.type==='hurricane'&&next.track){
      next.cyclonePresetKt??=next.track[0][2];
      // Public routes span one +12 h window; duration keeps the legacy 24 h.
      next.publicTrackClock=12/(next.track.length-1);
      next.track=next.track.map(([lon,lat])=>[lon,lat,next.cyclonePresetKt]);
    }
    return next;
  }
  function setEvent(value){state.event=normalized(publicEvent(value));invalidate();if(state.open){controls();geometry();}}
  function change(patch){try{setEvent({...state.event,...patch});}catch(e){message(e.message,'error');controls();}}
  function build() {
    if(panel)return;
    panel=node('aside','','panel cf-panel');panel.id='cf-panel';panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','false');panel.setAttribute('aria-labelledby','cf-title');
    const head=node('header','','cf-head'),title=node('div');const heading=node('h2','What-if');heading.id='cf-title';title.append(heading);
    const close=button('×',closePredictor,'icon-button');close.id='cf-close';close.setAttribute('aria-label','Close What-if');head.append(title,close);panel.append(head);
    const body=node('div','','cf-body');
    const sampleNote=node('p','Reference weather','cf-hint');sampleNote.id='cf-sample-note';
    const sampleInput=node('input');sampleInput.type='file';sampleInput.accept='.json';sampleInput.id='cf-research-import';sampleInput.onchange=async()=>{try{const f=sampleInput.files[0];if(!f)return;if(f.size>40000000)throw Error('Use a prepared sample below 40 MB.');loadResearch(JSON.parse(await f.text()));}catch(e){message(e.message,'error');}finally{sampleInput.value='';}};const sampleLabel=node('label','Load research sample','cf-hint');sampleLabel.append(sampleInput);
    const modes=node('div','','cf-modes');for(const mode of ['everyone','expert']){const b=button(mode==='everyone'?'Everyone · presets':'Expert · numbers',()=>setMode(mode),'cf-mode');b.dataset.mode=mode;modes.append(b);}body.append(modes);
    const section=node('section','','cf-section');section.append(node('h3','1 · Choose an event','cf-step-title'));const choices=node('div','','cf-event-grid');
    for(const [type,label] of Object.entries(events)){const b=button(label,()=>{brush?.close();drawing=null;setEvent(defaults(type));startBrush();},'cf-event-btn');b.dataset.event=type;choices.append(b);}section.append(choices);body.append(section);
    const fields=node('section','','cf-section');fields.id='cf-fields';body.append(fields);
    const draw=button('',startBrush,'cf-draw-action');draw.id='cf-draw-event';
    const drawIcon=node('span','','cf-draw-icon');drawIcon.setAttribute('aria-hidden','true');
    drawIcon.innerHTML='<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m3 9 8-3 10 3 8-3v18l-8 3-10-3-8 3Z" opacity=".5"/><path d="M11 6v10m10 4v7" opacity=".5"/><path d="m11 22 2-6 10-10a2.8 2.8 0 0 1 4 4L17 20Z" fill="currentColor" fill-opacity=".12"/><path d="m21 8 4 4m-14 10 6-2-4-4"/></svg>';
    draw.append(drawIcon,node('strong','Draw event on map'));body.append(draw);

    const run=button('Run scenario',()=>execute().catch(e=>message(e.message,'error')),'cf-run');run.id='cf-run';body.append(run);
    status=node('p','','cf-status');status.id='cf-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');body.append(status);
    const files=node('details','','cf-section');files.append(node('summary','Research sample'),sampleNote,sampleLabel);
    const transfer=node('div','','cf-transfer'),exp=button('Export event',()=>{const blob=new Blob([JSON.stringify({version:1,event:state.event},null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=node('a');a.href=url;a.download='fire-eye-counterfactual.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
    const imp=node('input');imp.type='file';imp.accept='.json,application/json';imp.id='cf-import';imp.onchange=async()=>{try{const file=imp.files[0];if(!file)return;if(file.size>100000)throw Error('Use an event JSON smaller than 100 kB.');const data=JSON.parse(await file.text());setEvent(data.event||data);message('Event imported. Run to compare.');}catch(e){message(e.message,'error');}finally{imp.value='';}};
    const label=node('label','Import event JSON','cf-hint');label.append(imp);transfer.append(exp,label);files.append(transfer);body.append(files);panel.append(body);
    output=node('section','','cf-results');output.id='cf-results';output.hidden=true;output.setAttribute('aria-live','polite');panel.append(output);document.body.append(panel);
  }
  function numeric(box,label,key,min,max,step=1,factor=1) {
    const wrap=node('label','','cf-field');wrap.append(node('span',label));const input=node('input');input.type='number';input.min=min;input.max=max;input.step=step;input.value=state.event[key]*factor;input.id='cf-'+key;input.onchange=()=>{const value=Number(input.value)/factor;change({[key]:value});};wrap.append(input);box.append(wrap);
  }
  function windWidthControl(box,e){
    const wrap=node('label','','cf-field cf-width-control'),input=node('input'),value=node('output',(e.radiusKm*2).toFixed(0)+' km');
    input.type='range';input.min=20;input.max=200;input.step=10;input.value=e.radiusKm*2;input.id='cf-radiusKm';
    input.oninput=()=>{state.event=normalized({...state.event,radiusKm:Number(input.value)/2});value.textContent=input.value+' km';invalidate();geometry();};
    input.onwheel=ev=>{ev.preventDefault();input.value=Math.max(20,Math.min(200,Number(input.value)+(ev.deltaY<0?10:-10)));input.oninput();};
    wrap.append(node('span','Corridor width · km'),input,value);box.append(wrap);
  }
  function controls() {
    if(!state.open)return;const e=state.event,box=$('cf-fields'),thunder=e.type==='thunderstorm';box.replaceChildren(node('h3','2 · Set conditions','cf-step-title'));
    document.querySelectorAll('.cf-event-btn').forEach(b=>b.hidden=b.dataset.event==='thunderstorm');
    document.querySelectorAll('.cf-mode').forEach(b=>{const on=b.dataset.mode===state.mode;b.classList.toggle('selected',on);b.setAttribute('aria-pressed',on);});
    document.querySelectorAll('.cf-event-btn').forEach(b=>{const on=b.dataset.event===e.type;b.classList.toggle('selected',on);b.setAttribute('aria-pressed',on);});
    if(state.mode==='expert')box.append(node('p',`${e.center[1].toFixed(3)}°, ${e.center[0].toFixed(3)}°`,'cf-hint'));
    if(state.mode==='everyone') {
      const group=node('div','','cf-presets');for(const [label,drivers] of presets[e.type]){const on=FirePresets.matches(e,[label,drivers]);const b=button(label,()=>{change(FirePresets.apply(e,[label,drivers]));},'cf-preset');b.setAttribute('aria-pressed',on);b.dataset.preset=label;const detail=Object.entries(drivers).filter(([k])=>k!=='vmax').map(([k,v])=>k==='windMph'?v+' mph':k==='rainIn'?v+' in':k==='coverage'?Math.round(v*100)+'% coverage':k==='ageYears'?v+' years':k==='treatedFraction'?Math.round(v*100)+'% treated':v?'dry':'wet').join(' · ');b.append(node('small',detail));group.append(b);}box.append(group);
    }
    const fields=node('div','','cf-expert-fields');
    if(state.mode==='everyone'&&e.type==='high_wind')windWidthControl(fields,e);
    if(state.mode==='expert'&&!thunder) {
      numeric(fields,'Start · h from issue','startH',0,120);numeric(fields,'Duration · h','durationH',1,120);
      if(e.type==='high_wind')numeric(fields,'Corridor width · km','radiusKm',20,200,10,2);
      if(e.type==='high_wind'){numeric(fields,'Sustained wind · mph','windMph',0,250,.1);numeric(fields,'Wind from · °','windFromDeg',0,360,1);}
      if(e.type==='heavy_rain')numeric(fields,'Total rain · in','rainIn',0,50,.2);
      if(e.type==='hurricane'){const l=node('label','','cf-field'),v=node('input');v.type='checkbox';v.checked=e.rainIn>0;v.onchange=()=>change({rainIn:v.checked?1:0});l.append(node('span','Include R-CLIPER rainfall'),v);fields.append(l);}
      if(e.type==='prescribed_burn'){numeric(fields,'Treated fraction · %','treatedFraction',0,100,1,100);numeric(fields,'Years since treatment','ageYears',0,100,.1);}
    }
    if(e.area&&!thunder){
      const motion=e.motion||FireMotion.defaults(),wrap=node('label','','cf-field cf-width-control'),input=node('input'),value=node('output',String(motion.speed));
      input.type='range';input.min=0;input.max=100;input.step=1;input.value=motion.speed;input.id='cf-motion-speed';
      input.oninput=()=>{state.event.motion=FireMotion.normalize({speed:Number(input.value)});value.textContent=input.value;motionStart=performance.now();};
      input.onwheel=ev=>{ev.preventDefault();input.value=Math.max(0,Math.min(100,Number(input.value)+(ev.deltaY<0?1:-1)));input.oninput();};
      wrap.append(node('span','Contour motion · activity'),input,value);fields.append(wrap);
    }
    if(!thunder)box.append(fields);

    if(e.type==='hurricane'&&state.mode==='expert') {
      const track=node('details','','cf-track-editor');track.open=state.mode==='expert';track.append(node('summary','Track · 12-hour positions · wind in kt'));
      const table=node('table'),header=node('tr');for(const name of ['Point','Lon','Lat','Vmax',''])header.append(node('th',name));table.append(header);
      e.track.forEach((p,i)=>{const row=node('tr');row.append(node('th',String(i+1)));p.forEach((v,k)=>{const td=node('td'),inp=node('input');inp.type='number';inp.step=k===2?1:.01;inp.value=k===2?Number(v.toFixed(1)):v;inp.setAttribute('aria-label',`Track point ${i+1} ${['longitude','latitude','wind'][k]}`);inp.onchange=()=>{const t=e.track.map(p=>[...p]);t[i][k]=Number(inp.value);change({track:t,...(!i&&k===2?{cyclonePresetKt:undefined}:{})});};td.append(inp);row.append(td);});const td=node('td'),remove=button('×',()=>change({track:e.track.filter((_,j)=>j!==i)}),'cf-remove');remove.disabled=e.track.length<=2;remove.setAttribute('aria-label','Remove track point '+(i+1));td.append(remove);row.append(td);table.append(row);});track.append(table,button('Add track point',()=>{const a=e.track.at(-2),b=e.track.at(-1);change({track:[...e.track,[2*b[0]-a[0],2*b[1]-a[1],b[2]]]});}));
      if(state.mode==='expert'){const land=node('label','','cf-field');land.append(node('span','Landfall · h from issue (optional)'));const inp=node('input');inp.type='number';inp.min=0;inp.max=120;inp.value=e.landfallHours??'';inp.onchange=()=>change({landfallHours:inp.value===''?undefined:Number(inp.value)});land.append(inp);track.append(land);}box.append(track);
    }
    if(e.type==='hurricane'){
      const legend=node('div','','cf-intensity-legend');legend.setAttribute('aria-label','CMA cyclone intensity');for(const kt of [25,40,55,70,90,110]){const info=FireWeatherSymbols.intensity(kt),item=node('span',info.label);item.style.setProperty('--storm-color',info.color);legend.append(item);}box.append(legend);
    }

  }
  const move=(p,b,d)=>{const lat=d/110.57*Math.cos(b*Math.PI/180),lon=d/(111.32*Math.cos(p[1]*Math.PI/180))*Math.sin(b*Math.PI/180);return[p[0]+lon,p[1]+lat];};
  function trackStep(e){return e.publicTrackClock??12;}
  function shadow(e) {
    const origin=e.validHours||0,step=trackStep(e),points=[];
    for(let i=0;i<e.track.length-1;i++)for(let k=0;k<8;k++){
      const a=e.track[i],b=e.track[i+1],t=k/8,c=model.trackCenter(e,origin+step*(i+t));
      points.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,c.vmax]);
    }
    points.push([...e.track.at(-1).slice(0,2),model.trackCenter(e,origin+step*(e.track.length-1)).vmax]);
    const radii=points.map(p=>FirePresets.shadowRadius(p[2])),parts=points.map((p,i)=>[model.ring(p.slice(0,2),radii[i],24)]);
    for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i],bearing=Math.atan2((b[0]-a[0])*Math.cos(a[1]*Math.PI/180),b[1]-a[1])*180/Math.PI,ring=[move(a,bearing+90,radii[i-1]),move(b,bearing+90,radii[i]),move(b,bearing-90,radii[i]),move(a,bearing-90,radii[i-1])];ring.push(ring[0]);parts.push([ring]);}
    return {type:'MultiPolygon',coordinates:polygonClipping.union(...parts)};
  }
  function startBrush(){
    if(!state.open)return;brush?.close();
    brush=new FireBrush({map:S().map,onStatus:text=>{message(text);setBrushMode(brush?.active);},onClose:()=>setBrushMode(false),onConfirm:result=>{
      setBrushMode(false);
      if(result.kind==='area'){
        const b=result.area.bounds;change({area:result.area,center:[(b[0]+b[2])/2,(b[1]+b[3])/2]});
      } else {
        const path=result.guide,center=path[Math.floor(path.length/2)],patch={center};
        if(state.event.type==='hurricane'){
          const points=path.map(p=>{const q=S().map.project(p);return[q.x,q.y];});
          patch.track=FireDrawing.sample(points,6).map((p,i)=>{const q=S().map.unproject(p);return[q.lng,q.lat,state.event.track[Math.min(i,state.event.track.length-1)][2]];});patch.center=patch.track[0].slice(0,2);
        }else{patch.windPath=path;const a=path[0],b=path.at(-1);patch.windFromDeg=(Math.atan2((b[0]-a[0])*Math.cos(center[1]*Math.PI/180),b[1]-a[1])*180/Math.PI+540)%360;}
        change(patch);
      }
      message('Drawing confirmed. Run to calculate the scenario.');
    }});
    brush.open(['hurricane','high_wind'].includes(state.event.type)?'path':'area');setBrushMode(true);
  }
  function brushEscape(e){if(e.key==='Escape'&&brush&&!brush.active)resetBrushMode();}
  function setBrushMode(active){document.body.classList.toggle('cf-brush-active',!!active);}
  function resetBrushMode(){setBrushMode(false);}
  const landfallByEvent=new WeakMap();
  function effectiveEvent(e){
    const m=S()?.manifest,q=new URLSearchParams(location.search);
    const ordinaryEveryone=state.mode==='everyone'&&!researchContext&&!m?.scenario_preview&&!m?.pack7&&
      q.get('research')!=='1'&&q.get('pack7')!=='1';
    if(e.publicTrackClock==null||!ordinaryEveryone){
      if(e.publicTrackClock==null)return e;
      const next={...e};delete next.publicTrackClock;return next;
    }
    if(e.type!=='hurricane'||!coast||e.landfallHours!=null)return e;
    if(!landfallByEvent.has(e))landfallByEvent.set(e,FirePresets.firstLandfall(e.track,coast,e.validHours||0,trackStep(e)));
    const landfallHours=landfallByEvent.get(e);
    return landfallHours===null?e:{...e,landfallHours};
  }
  function trackLead(e,index){return (e.validHours||0)+trackStep(e)*index;}
  function clearWindCanvas(){
    windArrows=[];windFieldCache=null;windGeometryKey='';
    const canvas=$('cf-wind-animation');if(!canvas)return;
    canvas.hidden=true;
    const ctx=canvas.getContext('2d');ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,canvas.width,canvas.height);
  }
  function updateIcons(e){
    const points=e.type==='hurricane'?e.track:[];
    while(icons.length>points.length)icons.pop().remove();
    points.forEach((p,i)=>{
      if(!icons[i]){const element=node('div','','cf-cyclone-marker');element.innerHTML=FireWeatherSymbols.cycloneSvg('currentColor');element.style.pointerEvents='none';icons[i]=new maplibregl.Marker({element,anchor:'center'}).setLngLat(p.slice(0,2)).addTo(S().map);}
      const info=p[2]===0?{label:'Dissipated',color:'#7a7d80'}:FireWeatherSymbols.intensity(p[2]);icons[i].getElement().style.color=info.color;icons[i].getElement().title=info.label+' · '+p[2].toFixed(1)+' kt';icons[i].setLngLat(p.slice(0,2));
    });
  }
  function areaTextures(e){
    const a=e.area,padding=Math.ceil(Math.min(a.width,a.height)*.3)+4,width=a.width+padding*2,height=a.height+padding*2,mask=new Uint8Array(width*height);
    for(let y=0;y<a.height;y++)mask.set(a.mask.slice(y*a.width,(y+1)*a.width),(y+padding)*width+padding);
    const inside=FireDrawing.distanceField(mask,width,height),outside=FireDrawing.distanceField(Uint8Array.from(mask,v=>v?0:1),width,height,false),max=inside.reduce((m,v)=>Math.max(m,v),1),intensity=FireDrawing.shadeIntensity(e);
    const frames=Array.from({length:FireMotion.frameCount},(_,key)=>{
      const image=motionContext.createImageData(width,height);
      for(let i=0;i<mask.length;i++){
        const signed=mask[i]?inside[i]-.5:.5-outside[i],x=i%width-width/2,y=Math.floor(i/width)-height/2;
        const edge=FireMotion.contour(signed,x,y,key,max),fold=FireMotion.interiorContour(signed,x,y,key,max,Math.min(1,max*.035));
        const depth=signed>=max-.5?signed+.5:edge+fold-signed+.5;
        if(depth>.5)image.data.set(FireArea.pixel(e.type,depth,intensity,mask[i]===1),i*4);
      }
      return image;
    });
    const b=a.bounds,merc=lat=>(1-Math.log(Math.tan(Math.PI/4+lat*Math.PI/360))/Math.PI)/2,lat=y=>(Math.atan(Math.exp(Math.PI*(1-2*y)))*2-Math.PI/2)*180/Math.PI,dy=(merc(b[1])-merc(b[3]))*padding/a.height,north=lat(merc(b[3])-dy),south=lat(merc(b[1])+dy),dx=(b[2]-b[0])*padding/a.width;
    return {frames,coordinates:[[b[0]-dx,north],[b[2]+dx,north],[b[2]+dx,south],[b[0]-dx,south]]};
  }
  function refreshWind(){
    if(!state.open||state.event.type!=='high_wind')return;
    try{refreshWindInner();}catch(error){message('Wind field unavailable: '+error.message,'error');console.error('WIND_REFRESH',error);}
  }
  function windCameraKey(map){const box=map.getContainer(),center=map.getCenter();return JSON.stringify([center.lng,center.lat,map.getZoom(),map.getBearing(),map.getPitch(),box.clientWidth,box.clientHeight]);}
  function windGlyphLength(mph){const anchors=[[20,18],[27,27],[45,39],[58,50]];if(mph<=anchors[0][0])return anchors[0][1];for(let i=1;i<anchors.length;i++)if(mph<=anchors[i][0])return anchors[i-1][1]+(mph-anchors[i-1][0])/(anchors[i][0]-anchors[i-1][0])*(anchors[i][1]-anchors[i-1][1]);return anchors.at(-1)[1];}
  function windGuide(e){return e.windPath||[move(e.center,e.windFromDeg,150),move(e.center,(e.windFromDeg+180)%360,150)];}
  function refreshWindInner(){
    const map=S().map,e=state.event,box=map.getContainer(),guide=windGuide(e),eventKey=JSON.stringify([guide,e.center,e.windFromDeg,e.radiusKm,e.windMph]);
    if(e.type!=='high_wind'||!state.open){clearWindCanvas();return;}
    $('cf-wind-animation').hidden=false;
    const anchor=guide[Math.floor(guide.length/2)],scale=40075016.686*Math.cos(anchor[1]*Math.PI/180),anchorMerc=maplibregl.MercatorCoordinate.fromLngLat(anchor),world=p=>{const M=maplibregl.MercatorCoordinate.fromLngLat(p);return[(M.x-anchorMerc.x)*scale,(M.y-anchorMerc.y)*scale]},toScreen=p=>map.project(new maplibregl.MercatorCoordinate(anchorMerc.x+p[0]/scale,anchorMerc.y+p[1]/scale).toLngLat());
    if(e.windMph===0){windFieldCache={eventKey,field:null};windArrows=[];windGeometryKey=windCameraKey(map);return;}
    if(windFieldCache?.eventKey!==eventKey)windFieldCache={eventKey,field:FireDrawing.createWorldWindField(guide.map(world),e.radiusKm*2000,e.windMph)};
    if(!windFieldCache.field)return;
    const field=windFieldCache.field,arrows=[],halfWidth=e.radiusKm*1000;
    const pitch=Math.max(36,windGlyphLength(e.windMph)+16),origin=map.project(anchor),halfSteps=Math.ceil((pitch-12)/2/3),phaseShiftX=((origin.x%pitch)+pitch)%pitch,phaseShiftY=((origin.y%pitch)+pitch)%pitch;
    for(let row=0;row*pitch+phaseShiftY<=box.clientHeight;row++)for(let column=0;column*pitch+phaseShiftX<=box.clientWidth;column++){
      const sx=column*pitch+phaseShiftX+(row%2?pitch/2:0),y=row*pitch+phaseShiftY,xy=map.unproject([sx,y]),seedSample=world(xy),seedHit=field.sample(seedSample[0],seedSample[1],halfWidth);
      if(!seedHit)continue;
      const trace=(sign)=>{let previous=null,current=[sx,y],points=[];for(let step=1;step<=halfSteps;step++){const p=world(map.unproject(current)),probe=field.sample(p[0],p[1],halfWidth);if(!probe)break;const projected=toScreen([p[0]+probe.heading[0]*100,p[1]+probe.heading[1]*100]),unit=toScreen(p),delta=[projected.x-unit.x,projected.y-unit.y],norm=Math.hypot(...delta);if(norm<1e-6)break;const direction=[delta[0]/norm,delta[1]/norm];if(previous&&direction[0]*previous[0]+direction[1]*previous[1]<.28)break;previous=direction;const next=[current[0]+sign*3*direction[0],current[1]+sign*3*direction[1]];if(!field.sample(...world(map.unproject(next)),halfWidth))break;current=next;points.push(current);}return points;};
      const back=trace(-1).reverse(),front=trace(1),vertices=[...back,[sx,y],...front];if(vertices.length<4)continue;
      const length=vertices.slice(1).reduce((sum,p,i)=>sum+Math.hypot(p[0]-vertices[i][0],p[1]-vertices[i][1]),0);if(length<10)continue;
      const points=vertices.map(([x,y])=>map.unproject([x,y]).toArray()),index=((row*7+column*11+100000)%16)/16;
      arrows.push({id:'grid-'+column+'-'+row,points,phase:index,lane:[sx,y],station:[sx,y]});
    }
    windGeometryKey=windCameraKey(map);windArrows=arrows;
  }
  function geometry() {
    if(!state.open)return;const map=S().map,e=effectiveEvent(state.event),f=[];
    if(e.type==='high_wind')refreshWind();
    else clearWindCanvas();
    const iconEvent=e.type==='hurricane'?{...e,track:e.track.map(([x,y],i)=>[x,y,model.trackCenter(e,trackLead(e,i)).vmax])}:e;
    updateIcons(iconEvent);
    if(e.type==='hurricane')f.push(feature(shadow(e),'shadow'),line(e.track.map(p=>p.slice(0,2)),'track'));
    if(e.area){
      if(!motionCanvas){motionCanvas=document.createElement('canvas');motionContext=motionCanvas.getContext('2d');}
      const {frames,coordinates}=areaTextures(e),first=frames[0];motionTextures=frames;motionStart=performance.now();
      motionCanvas.width=first.width;motionCanvas.height=first.height;
      motionPixels=motionContext.createImageData(first.width,first.height);motionContext.putImageData(first,0,0);
      if(map.getSource('cf-area'))map.getSource('cf-area').setCoordinates(coordinates);
      else{map.addSource('cf-area',{type:'canvas',canvas:motionCanvas,animate:true,coordinates});map.addLayer({id:'cf-area-fill',type:'raster',source:'cf-area',paint:{'raster-opacity':1,'raster-fade-duration':0,'raster-resampling':'linear'}},'cf-event-line');}
      map.setLayoutProperty('cf-area-fill','visibility','visible');
    }else if(map.getLayer('cf-area-fill'))map.setLayoutProperty('cf-area-fill','visibility','none');
    updateStormSymbols(e);
    const handles=e.type==='hurricane'?e.track:e.area?[e.center]:e.polygon||[e.center];handles.forEach((p,index)=>f.push(feature({type:'Point',coordinates:p.slice(0,2)},'handle',{index})));
    map.getSource('cf-event').setData(fc(f));paint();
  }
  function installLayers(){const map=S().map;if(map.getSource('cf-event')&&map.getSource('cf-result')&&map.getLayer('cf-result-fill'))return;if(!map.getSource('cf-event'))map.addSource('cf-event',{type:'geojson',data:fc([])});if(!map.getSource('cf-result'))map.addSource('cf-result',{type:'geojson',data:fc([])});
    if(!map.getLayer('cf-result-fill'))map.addLayer({id:'cf-result-fill',type:'fill',source:'cf-result',paint:{'fill-color':['interpolate',['linear'],['get','scenario'],...OCCUPANCY_RAMP.flatMap(([v,c])=>[v,rgb(c)])],'fill-opacity':0,'fill-antialias':false}});
    if(!map.getLayer('cf-event-fill'))map.addLayer({id:'cf-event-fill',type:'fill',source:'cf-event',filter:['==',['geometry-type'],'Polygon'],paint:{'fill-color':'#78629f','fill-opacity':.12}});
    if(!map.getLayer('cf-event-line'))map.addLayer({id:'cf-event-line',type:'line',source:'cf-event',filter:['!=',['get','kind'],'handle'],paint:{'line-color':['match',['get','kind'],'lightning','#a67500','wind-guide','#426c62','#78629f'],'line-width':1.8}});
    if(!map.getLayer('cf-event-handles'))map.addLayer({id:'cf-event-handles',type:'circle',source:'cf-event',filter:['==',['get','kind'],'handle'],paint:{'circle-color':'#ffffff','circle-radius':7,'circle-opacity':.25,'circle-stroke-width':1,'circle-stroke-color':'#194d3f'}});
  }
  function updateStormSymbols(e){
    stormSymbols.forEach(s=>s.marker.remove());stormSymbols=[];
  }
  function motionFrame(time){
    if(!state.event.area||!motionTextures.length||!S().map.getSource('cf-area')||state.result?.available)return;
    const reduced=matchMedia('(prefers-reduced-motion:reduce)').matches,frame=FireMotion.frame(state.event.motion||FireMotion.defaults(),reduced?0:Math.max(0,time-motionStart));
    const a=motionTextures[frame.key],b=motionTextures[frame.next];
    FireMotion.blendPixels(a.data,b.data,frame.mix,motionPixels.data);motionContext.putImageData(motionPixels,0,0);
  }
  function drawWindCurve(ctx,points,frame){
    const arcs=[0];for(let i=1;i<points.length;i++)arcs.push(arcs.at(-1)+Math.hypot(points[i][0]-points[i-1][0],points[i][1]-points[i-1][1]));
    const total=arcs.at(-1);if(!total)return;
    const first=frame.start*total,last=Math.max(first,frame.end*total),start=first,end=last,trace=[];
    if(end-start<.75)return;
    for(let i=1;i<points.length;i++){
      const lo=Math.max(start,arcs[i-1]),hi=Math.min(end,arcs[i]),span=arcs[i]-arcs[i-1];if(hi<=lo||!span)continue;
      const at=v=>[points[i-1][0]+(points[i][0]-points[i-1][0])*(v-arcs[i-1])/span,points[i-1][1]+(points[i][1]-points[i-1][1])*(v-arcs[i-1])/span];
      if(!trace.length)trace.push(at(lo));trace.push(at(hi));
    }
    if(trace.length<2)return;
    const q=trace.at(-1),prior=trace[Math.max(0,trace.length-4)],angle=Math.atan2(q[1]-prior[1],q[0]-prior[0]),visible=Math.min(50,Math.max(18,last-start)),wing=Math.min(5,Math.max(3,visible*.10));
    const head=angle;
    // The shaft grows with speed and both its open strokes meet at one tapered
    // head, keeping the small station glyph legible without heavy solid bodies.
    ctx.beginPath();ctx.moveTo(...trace[0]);for(const p of trace.slice(1))ctx.lineTo(...p);ctx.moveTo(q[0]-wing*Math.cos(angle-.42),q[1]-wing*Math.sin(angle-.42));ctx.lineTo(...q);ctx.lineTo(q[0]-wing*Math.cos(angle+.42),q[1]-wing*Math.sin(angle+.42));ctx.stroke();
  }
  function animate(time){
    if(!state.open)return;
    const windMap=S().map;
    if(state.event.type==='high_wind'&&time-windGeometryTime>=125){
      windGeometryTime=time;const key=windCameraKey(windMap);
      if(windFieldCache?.eventKey!==JSON.stringify([windGuide(state.event),state.event.center,state.event.windFromDeg,state.event.radiusKm,state.event.windMph])||key!==windGeometryKey)refreshWind();
    }
    motionFrame(time);const map=S().map,canvas=$('cf-wind-animation');if(canvas){if(!canvas.hidden){const dpr=Math.min(devicePixelRatio,2),rect=map.getContainer().getBoundingClientRect();if(canvas.width!==Math.round(rect.width*dpr)||canvas.height!==Math.round(rect.height*dpr)){canvas.width=Math.round(rect.width*dpr);canvas.height=Math.round(rect.height*dpr);}const ctx=canvas.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,rect.width,rect.height);const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
      ctx.lineCap='round';ctx.lineJoin='round';ctx.strokeStyle='#174c40';ctx.globalAlpha=.82;ctx.lineWidth=1.35;
      for(const arrow of windArrows){
        const frame=reduced?{visible:true,start:0,end:1}:FireDrawing.windFrame(time,arrow.phase);if(!frame.visible)continue;
        drawWindCurve(ctx,arrow.points.map(p=>{const q=map.project(p);return[q.x,q.y]}),frame);
      }
      ctx.globalAlpha=1;
    }}animation=requestAnimationFrame(animate);
  }
  function paint() {
    if(!state.open)return;const map=S().map,r=state.result;
    S().setRiskDisplay(saved.opacity,saved.visible&&(!r||!researchContext||sampleMatches()));
    const showArea=state.event.area&&!r&&!$('cf-run')?.disabled;
    if(map.getLayer('cf-area-fill'))map.setLayoutProperty('cf-area-fill','visibility',showArea?'visible':'none');
    for(const symbol of stormSymbols)symbol.marker.getElement().style.visibility=showArea?'visible':'hidden';
    if(!map.getLayer('cf-result-fill'))return;
    // Scenario uses native-cell geometry over the released forecast.
    // Compare keeps the same cell geometries for inspection, with a feathered visual layer.
    const scenario=r&&state.view==='scenario';
    map.setLayoutProperty('cf-result-fill','visibility',r&&(scenario||state.view==='change')?'visible':'none');
    map.setPaintProperty('cf-result-fill','fill-opacity',scenario&&saved.visible?['*',saved.opacity,
      ['interpolate',['linear'],['get','scenario'],0,.10,.03,.14,.05,.23,.08,.35,.15,.49,.25,.62,.4,.72,1,.82]]:0);
    if(map.getLayer('cf-result-raster'))map.setLayoutProperty('cf-result-raster','visibility',r&&state.view==='change'?'visible':'none');
  }
  function resultTexture(cells){
    const visible=cells.filter(f=>Number.isFinite(Number(f.properties.delta))&&f.properties.delta!==0);
    if(!visible.length)return null;
    const polygons=visible.map(f=>f.geometry.coordinates[0].map(p=>maplibregl.MercatorCoordinate.fromLngLat(p)));
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    for(const ring of polygons)for(const p of ring){minX=Math.min(minX,p.x);minY=Math.min(minY,p.y);maxX=Math.max(maxX,p.x);maxY=Math.max(maxY,p.y);}
    const first=polygons[0],unit=Math.max(Math.hypot(first[1].x-first[0].x,first[1].y-first[0].y),Math.hypot(first[3].x-first[0].x,first[3].y-first[0].y));
    if(!(unit>0))return null;
    const scale=Math.min(5/unit,1400/Math.max(maxX-minX,maxY-minY)),sigma=Math.max(1.2,scale*unit*.8),pad=Math.ceil(sigma*5);
    const source=document.createElement('canvas');source.width=Math.ceil((maxX-minX)*scale)+2*pad;source.height=Math.ceil((maxY-minY)*scale)+2*pad;
    const ctx=source.getContext('2d');
    for(let i=0;i<visible.length;i++){
      const delta=visible[i].properties.delta;
      ctx.globalAlpha=compareDisplay.alpha(delta);
      ctx.fillStyle=rgb(compareDisplay.colour(delta));
      ctx.beginPath();polygons[i].forEach((p,j)=>ctx[j?'lineTo':'moveTo']((p.x-minX)*scale+pad,(p.y-minY)*scale+pad));ctx.closePath();ctx.fill();
    }
    const canvas=document.createElement('canvas');canvas.width=source.width;canvas.height=source.height;
    const out=canvas.getContext('2d');out.filter='blur('+sigma+'px)';out.drawImage(source,0,0);
    const west=minX-pad/scale,north=minY-pad/scale,east=west+canvas.width/scale,south=north+canvas.height/scale;
    return {url:canvas.toDataURL(),coordinates:[[west,north],[east,north],[east,south],[west,south]].map(([x,y])=>new maplibregl.MercatorCoordinate(x,y).toLngLat().toArray())};
  }
  function paintResultTexture(map){
    const show=features.length&&state.view==='change';
    if(!show){if(map.getLayer('cf-result-raster'))map.removeLayer('cf-result-raster');if(map.getSource('cf-result-image'))map.removeSource('cf-result-image');return;}
    const raster=resultTexture(features);
    if(!raster){if(map.getLayer('cf-result-raster'))map.removeLayer('cf-result-raster');if(map.getSource('cf-result-image'))map.removeSource('cf-result-image');return;}
    const source=map.getSource('cf-result-image');
    if(source)source.updateImage(raster);
    else {
      map.addSource('cf-result-image',{type:'image',...raster});
      map.addLayer({id:'cf-result-raster',type:'raster',source:'cf-result-image',paint:{'raster-opacity':.94,'raster-fade-duration':0,'raster-resampling':'linear'}},'cf-result-fill');
    }
    map.setLayoutProperty('cf-result-raster','visibility','visible');
  }
  function appendResultViews(){
    const bar=node('div','','cf-viewbar');
    for(const [key,label] of [['baseline','Baseline'],['scenario','Scenario'],['change','Compare']]){
      const b=button(label,()=>setView(key),'cf-view');b.id='cf-view-'+key;
      b.setAttribute('aria-label',label);
      b.classList.toggle('selected',state.view===key);
      b.setAttribute('aria-pressed',state.view===key);
      bar.append(b);
    }
    output.append(bar);
  }
  function appendLegend(){
    const change=state.view==='change',legend=node('div','','cf-legend'),bar=node('div','','cf-legend-bar '+(change?'change':'seq'));
    legend.append(node('p',change?'Score change · blue lower / red higher':state.view==='baseline'?'Baseline score':'Scenario score'));
    if(change){const background=[];
      for(const [value,color] of compareDisplay.COLORS)background.push(`${rgb(color)} ${(value/compareDisplay.SCALE.extent+1)*50}%`);
      bar.style.background=`linear-gradient(90deg,${background.join(',')})`;
    }else bar.style.background='linear-gradient(90deg,'+OCCUPANCY_RAMP.map(([,c])=>rgb(c)).filter((color,index,all)=>index===0||color!==all[index-1]).join(',')+')';
    legend.append(bar);
    const ticks=node('div','','cf-legend-ticks');
    const tickValues=change?[-.1,0,.1]:[0,.25,.6,1];
    for(const v of tickValues)ticks.append(node('span',change?(v>0?'+':'')+v.toFixed(4):v.toFixed(2)));
    if(change){ticks.style.display='grid';ticks.style.gridTemplateColumns='1fr 1fr 1fr';ticks.textAlign='center';}
    legend.append(ticks);
    return legend;
  }
  function drawResult(){if(!state.result||!state.open)return;const w=state.result.windows[state.windowIndex],key=w.leadHours+':'+state.view;if(key!==geoKey){features=[];const project=proj4(grid.proj4,'EPSG:4326'),t=grid.transform;
      const indices=state.result.footprint?.indices||[];
      for(const i of indices){const b=state.result.score?.published?.[state.windowIndex]?.[i]??w.publishedBaseline?.[i],s=state.result.score?.scenario?.[state.windowIndex]?.[i],d=state.result.score?.delta?.[state.windowIndex]?.[i];if(state.view==='scenario'&&(!Number.isFinite(b)||!Number.isFinite(s)||d===0))continue;const row=Math.floor(i/grid.width),col=i%grid.width;const ring=[[col,row],[col+1,row],[col+1,row+1],[col,row+1],[col,row]].map(([x,y])=>project.forward([t[0]*x+t[1]*y+t[2],t[3]*x+t[4]*y+t[5]]));features.push(feature({type:'Polygon',coordinates:[ring]},state.view==='baseline'?'baseline-cell':state.view==='change'?'compare-cell':'scenario-cell',{index:i,baseline:b,scenario:s,delta:d,publishedReference:w.publishedBaseline?.[i],nativeBaseline:w.baseline?.[i],nativeScenario:w.scenario?.[i],reference:state.view==='change'?d:state.view==='baseline'?b:s}));}
      resultIndex=new Map(features.map(cell=>[cell.properties.index,cell]));
      geoKey=key;S().map.getSource('cf-result').setData(fc(features));}
    paintResultTexture(S().map);paint();}
  function renderResult(){if(!state.result)return;const r=state.result;if(!r.score?.published?.[0])r.score={published:r.windows.map(w=>w.publishedBaseline),scenario:r.windows.map(w=>w.scenario),delta:r.windows.map(w=>w.delta)};output.hidden=false;clearCell();const heading=node('div','','cf-result-head');heading.append(node('h3','3 · Results'));if(r.illustrativeFallback===true)heading.append(node('span','Illustrative','pill cf-illustrative'));output.replaceChildren(heading);if(!state.result.available){const notice=node('p','Scores unavailable','cf-result-note');notice.id='cf-unavailable-reason';output.append(notice);}
    if(state.view==='published'&&!state.result.available){state.view='baseline';}
    appendResultViews();if(state.view==='published'){const w=state.result.windows[state.windowIndex],reference=node('section','','cf-retained-reference');reference.append(node('p',`${date(w.targetTime)} · Mean score ${score(w.summary.publishedReference)}`,'cf-result-note'));output.append(reference);paint();return;}
    output.append(appendLegend());
    if(state.result.available&&state.result.windows.length>1){
      const stats=node('div','','cf-stats');
      state.result.windows.forEach((w,i)=>{
        const b=button(' ',()=>setWindow(i),'cf-stat');
        b.setAttribute('aria-pressed',i===state.windowIndex);
        b.append(node('span','+'+w.leadHours+'h','cf-stat-lead'),node('strong',state.view==='change'?signed(w.summary?.changeScore):score(state.view==='baseline'?w.summary?.publishedScore:w.summary?.scenarioScore),'cf-stat-value'));
        stats.append(b);
      });
      output.append(stats);
    }
    const w=state.result.windows[state.windowIndex],isBaseline=state.view==='baseline',burn=state.event.type==='prescribed_burn';
    output.append(node('p','Ends '+date(w.targetTime),'cf-result-note'));
    if(!isBaseline&&state.result.certified)output.append(node('p',burn?'Fuel substitution · '+state.result.edit.before+' → '+state.result.edit.after:'Certified score','cf-result-note'));
    else if(!isBaseline&&state.result.unavailable)output.append(node('p','Scores unavailable','cf-result-note'));
    else if(!isBaseline&&state.result.illustrativeFallback!==true){const note=node('p',state.result.preview?'Preview · unvalidated':'Illustrative','cf-result-limits');note.dataset.mode=state.result.preview?'preview':'illustrative';note.id='cf-result-limits';output.append(note);}
    const readout=node('p','Hover or tap a 5 km cell','cf-cell-readout');readout.id='cf-cell-readout';readout.setAttribute('aria-live','polite');output.append(readout);inspectLocation();
  }
  async function execute(){if(!state.open)throw Error('Open What-if first.');brush?.close();installLayers();const m=S().manifest,e=normalized(effectiveEvent(state.event)),id=++token;state.result=null;output.hidden=true;features=[];geoKey='';resultIndex=null;clearCell();S().map.getSource('cf-result').setData(fc([]));$('cf-run').disabled=true;paint();message('Running scenario');
    try{
      let descriptor,windows=[];
      if(researchContext){descriptor=structuredClone(researchContext.grid);windows=researchContext.windows.map(w=>({...w,values:new Float32Array(w.values)}));}
      else{const run=m.runs.find(r=>r.lead_hours===12);if(!run?.overview)throw Error('+12 h forecast unavailable.');const loaded=await S().gridFor(m,run);if(id!==token||!state.open)return null;if(!loaded)throw Error('+12 h grid unavailable.');descriptor=loaded.grid;const values=new Float32Array(descriptor.width*descriptor.height);for(let i=0;i<values.length;i++){const raw=loaded.view.getUint16(i*2,true);if(raw!==descriptor.nodata&&raw>1000)throw Error('Published grid contains an invalid score.');values[i]=raw===descriptor.nodata?NaN:raw*descriptor.scale;}windows.push({leadHours:run.lead_hours,targetTime:run.target_time_utc,values});}
      if(!windows.length)throw Error('No numeric forecast window.');
      descriptor={...descriptor,crs:descriptor.crs||'EPSG:5070'};
      const pr=proj4(descriptor.proj4||'+proj=aea +lat_0=23 +lon_0=-96 +lat_1=29.5 +lat_2=45.5 +x_0=0 +y_0=0 +datum=NAD83 +units=m +no_defs','EPSG:4326');
      if(id!==token||!state.open||S().manifest!==m)return null;
      const input={grid:descriptor,windows,event:e,context:researchContext,project:(x,y)=>pr.forward([x,y]),projection:pr,manifest:m,location:location.href};
      if(!window.FireScenarioPreview?.run)throw Error('Preview bridge unavailable.');
      let result;try{result=await window.FireScenarioPreview.run(input);}catch(error){window.FireScenarioPreviewFailure=error.message;state.bridgeError=error.message;console.info('Scenario preview',error.message);}
      if(!result)result={available:false,reason:'Scores unavailable',...(!researchContext?{missingPhysicalFields:true}:{}),windows:windows.map(w=>({...w,publishedBaseline:new Float32Array(w.values),baseline:new Float32Array(w.values),scenario:new Float32Array(w.values).fill(NaN),delta:new Float32Array(w.values).fill(NaN)})),footprint:{indices:[]},scoreSpan:0,span:0};
      if(id!==token||!state.open||S().manifest!==m)return null;
      grid=descriptor;state.result=result;state.release=m.release_id;let index=result.windows.findIndex(w=>w.leadHours===S().active.run.lead_hours);if(index<0)index=0;state.windowIndex=index;state.view=result.available?'scenario':'baseline';if(!researchContext&&S().active.run.lead_hours!==result.windows[index].leadHours)await S().select(result.windows[index].leadHours);if(id!==token||!state.open)return null;installLayers();S().map.getSource('cf-result').setData(fc([]));renderResult();drawResult();panel.scrollTop=Math.max(0,(output.offsetTop||0)-70);message(result.available?(result.scoreSpan>0?'Scenario ready':'No score change in this window'):'',result.available?'success':'');return result;
    }catch(e){if(id===token){state.result=null;output.hidden=true;paint();message(e.message,'error');}return null;}finally{if(id===token&&$('cf-run')){$('cf-run').disabled=false;paint();}}
  }
  function frameEvent(){
    const e=state.event;if(!e||!state.open)return;
    const pts=e.track?e.track.map(p=>p.slice(0,2)):e.polygon||[move(e.center,225,e.radiusKm*1.5),move(e.center,45,e.radiusKm*1.5)];
    const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]),mobile=innerWidth<=640;
    const pad=mapCanvasPadding();
    S().map.fitBounds([[Math.min(...xs),Math.min(...ys)],[Math.max(...xs),Math.max(...ys)]],{padding:pad,maxZoom:5.5,duration:0});
  }
  function setMode(mode){if(!['everyone','expert'].includes(mode))return;state.mode=mode;if(mode==='expert'&&state.event&&'publicTrackClock' in state.event){const next=structuredClone(state.event);delete next.publicTrackClock;state.event=normalized(next);invalidate();}if(mode==='everyone'&&state.event)setEvent(state.event);else {controls();geometry();}}
  function setView(view){if(!['baseline','scenario','change','published'].includes(view))return;if(state.result?.available===false&&view!=='baseline')view='baseline';state.view=view;if(state.result){renderResult();drawResult();inspectLocation();}else paint();}
  async function setWindow(i){if(!state.result)return;state.windowIndex=Math.max(0,Math.min(state.result.windows.length-1,i));if(!researchContext)await S().select(state.result.windows[state.windowIndex].leadHours);if(state.open&&state.result){renderResult();drawResult();inspectLocation();}}
  function forecastChanged(){if(!state.open)return;if(state.result&&state.release===S().manifest.release_id){const i=state.result.windows.findIndex(w=>w.leadHours===S().active.run.lead_hours);if(i>=0){state.windowIndex=i;renderResult();drawResult();return;}}invalidate('Published forecast changed. Run to update the comparison.');}
  function renderedLeadChanged(){if(!state.open||!state.result)return;const lead=S().active?.run?.lead_hours,index=state.result.windows.findIndex(w=>w.leadHours===lead);if(index<0||index===state.windowIndex)return;state.windowIndex=index;renderResult();drawResult();}
  function click(e){
    if(brush?.active||e.originalEvent?._cfBrush)return;if(!state.open)return saved.click?.(e);if(suppressClick){suppressClick=false;return;}const p=[e.lngLat.lng,e.lngLat.lat];
    if(drawing){drawing.push(p);geometry();controls();return;}
    if(state.result&&drag===null){
      const cell=exactCell(p);if(cell&&(e.point||e.lngLat)){const point=e.point||S().map.project([e.lngLat.lng,e.lngLat.lat]);showTooltip(cell,point,true);return;}
      clearCell();return;
    }
    const dx=p[0]-state.event.center[0],dy=p[1]-state.event.center[1],patch={center:p};if(state.event.area){const b=state.event.area.bounds;patch.area={...state.event.area,bounds:[b[0]+dx,b[1]+dy,b[2]+dx,b[3]+dy]};}
    if(state.event.windPath)patch.windPath=state.event.windPath.map(q=>[q[0]+dx,q[1]+dy]);if(state.event.track)patch.track=state.event.track.map(q=>[q[0]+dx,q[1]+dy,q[2]]);if(state.event.polygon)patch.polygon=state.event.polygon.map(q=>[q[0]+dx,q[1]+dy]);change(patch);
  }
  function inspect(e){
    if(drag!==null||!state.result||!e.point)return;
    const r=S().map.getContainer().getBoundingClientRect();
    if(e.point.x<0||e.point.y<0||e.point.x>=r.width||e.point.y>=r.height){clearCell();return;}
    const cell=exactCell([e.lngLat.lng,e.lngLat.lat]);if(!cell){if(!pinnedCell)clearCell();return;}
    if(pinnedCell&&cell.index===pinnedCell.index)return;
    showTooltip(cell,e.point,false);
  }
  function inspectLocation(){
    const readout=$('cf-cell-readout');if(!readout||!state.result||!state.event)return;
    setReadout('Hover or tap a 5 km cell');
  }
  function down(e){
    if(brush?.active)return;const map=S().map,point=e.point||e.points?.[0];if(!point)return;
    if(e.type==='touchstart')touchStart={lat:e.lngLat.lat,lng:e.lngLat.lng,x:point.x,y:point.y,at:performance.now()};
    const handle=map.queryRenderedFeatures(point,{layers:['cf-event-handles']})[0],shape=map.queryRenderedFeatures(point,{layers:['cf-event-fill','cf-event-line']})[0];
    if(handle)drag={index:Number(handle.properties.index)};
    else if(shape&&state.event.type==='hurricane')drag={whole:true,start:[e.lngLat.lng,e.lngLat.lat],event:structuredClone(state.event)};
    else return;map.dragPan.disable();e.preventDefault();
  }
  function moveHandle(e){
    if(brush?.active)return;
    if(e.type==='touchmove'&&touchStart&&e.point&&Math.hypot(e.point.x-touchStart.x,e.point.y-touchStart.y)>8)touchStart=null;
    if(drag===null){if(e.type!=='touchmove')inspect(e);return;}
    const p=[e.lngLat.lng,e.lngLat.lat],next=structuredClone(drag.whole?drag.event:state.event);
    if(drag.whole){const dx=p[0]-drag.start[0],dy=p[1]-drag.start[1];next.track=next.track.map(q=>[q[0]+dx,q[1]+dy,q[2]]);next.center=[next.center[0]+dx,next.center[1]+dy];}
    else if(next.track){next.track[drag.index]=[...p,next.track[drag.index][2]];if(drag.index===0)next.center=[...p];}
    else{const dx=p[0]-next.center[0],dy=p[1]-next.center[1];next.center=p;if(next.area){const b=next.area.bounds;next.area.bounds=[b[0]+dx,b[1]+dy,b[2]+dx,b[3]+dy];}if(next.windPath)next.windPath=next.windPath.map(q=>[q[0]+dx,q[1]+dy]);}
    try{state.event=normalized(publicEvent(next));invalidate('Event moved. Run to update.');geometry();}catch{}
  }
  function up(e){
    if(e?.type==='touchend'){
      const start=touchStart;touchStart=null;
      if(!drag&&start&&performance.now()-start.at<650){
        const coordinates=[start.lng,start.lat],point=S().map.project(coordinates),cell=exactCell(coordinates);
        if(cell)showTooltip(cell,point,true);else clearCell();
      }
    }else dismissHover();
    if(drag!==null){drag=null;suppressClick=true;setTimeout(()=>suppressClick=false,200);if(saved.pan)S().map.dragPan.enable();controls();}
  }
  function cancelTouch(){touchStart=null;clearCell();}
  function key(e){if(e.key==='Escape'){if(brush?.active)return;if(drawing){drawing=null;geometry();controls();}else closePredictor();}}
  function mapCanvasPadding(){
    const panelBox=panel?.getBoundingClientRect(),mapBox=S().map.getContainer().getBoundingClientRect(),mobile=innerWidth<=640;
    const panelRight=panelBox?panelBox.right-mapBox.left:0;
    const blockerBottom=innerHeight<=500&&panelBox?.bottom>mapBox.top?Math.max(0,panelBox.bottom-mapBox.top):0;
    return {top:mobile?mapBox.top>0?0:54:88,bottom:Math.max(60,blockerBottom),left:Math.min(Math.max(28,Math.ceil(panelRight+12)),Math.max(28,Math.round(mapBox.width-96))),right:78};
  }
  async function open(){if(state.open)return true;if(!S()?.ready){$('counterfactual-open').textContent='Forecast loading';return false;}
    const s=S(),map=s.map,sidebar=$('sidebar'),menu=$('menu-toggle'),peek=$('sidebar-peek'),adaptive=$('resolution-auto-status');
    const sidebarState={collapsed:sidebar.classList.contains('collapsed'),bodyCollapsed:document.body.classList.contains('sidebar-hidden'),hidden:sidebar.hidden,peekHidden:peek.hidden,expanded:menu.getAttribute('aria-expanded'),adaptive:adaptive?.hidden,platformOpen:window.fireEyePlatform?.sidebarOpen};
    s.sidebarOpen=!sidebarState.collapsed;
    const previous={opacity:s.riskOpacity,visible:s.riskVisible,click:s.onMapClick,inspection:!$('inspection').hidden,selected:s.selected,pan:map.dragPan.isEnabled(),padding:{...map.getPadding()},mapH:map.getContainer().clientHeight,sidebar:sidebarState};await loadCoast();if(state.open)return true;build();
    state.event||=defaults('high_wind',s.selected||[-120,38]);state.open=true;saved=previous;s.nativeRiskOnly=true;window.fireEyeAdaptiveResolution?.display?.();
    document.body.classList.add('counterfactual-active');sidebar.classList.add('collapsed');sidebar.inert=true;sidebar.setAttribute('aria-hidden','true');document.body.classList.add('sidebar-hidden');menu.setAttribute('aria-expanded','false');peek.hidden=true;if(adaptive)adaptive.hidden=true;
    panel.hidden=false;if($('cf-sample-note'))$('cf-sample-note').textContent=sampleLabelText();$('inspection').hidden=true;s.onMapClick=click;$('counterfactual-open').setAttribute('aria-expanded','true');$('counterfactual-open').classList.add('active');installLayers();const windCanvas=node('canvas','','cf-wind-animation');windCanvas.id='cf-wind-animation';map.getContainer().append(windCanvas);animation=requestAnimationFrame(animate);map.on('zoomend',geometry);map.on('moveend',geometry);map.on('style.load',restoreLayers);controls();geometry();state.result=null;output.hidden=true;map.getContainer().addEventListener('pointerleave',dismissHover);window.addEventListener('blur',clearCell);window.addEventListener('resize',handleResize);map.getContainer().addEventListener('touchcancel',cancelTouch);message(researchContext?'Research preview':'Reference weather');void autoResearch();
    requestAnimationFrame(()=>{if(state.open)matchPanelToSidebar();});
    map.on('mousedown',down);map.on('mousemove',moveHandle);map.on('mouseup',up);map.on('touchstart',down);map.on('touchmove',moveHandle);map.on('touchend',up);map.on('idle',renderedLeadChanged);window.addEventListener('mouseup',up);window.addEventListener('keydown',key);window.addEventListener('fire-eye:forecast-changed',forecastChanged);map.getContainer().addEventListener('mouseleave',dismissHover);document.addEventListener('keydown',brushEscape);handleResize();$('cf-close').focus();return true;
  }
  function fitViewport(){
    const r=panel.getBoundingClientRect(),vx=visualViewport?.offsetLeft||0,vy=visualViewport?.offsetTop||0;
    const width=Math.min(r.width,Math.max(180,(visualViewport?.width||innerWidth)-r.left-vx-4));
    const height=Math.min(r.height,Math.max(220,(visualViewport?.height||innerHeight)-r.top-vy-4));
    if(width<r.width-.1||height<r.height-.1){
      panel.style.width=width+'px';panel.style.height=height+'px';
      const head=panel.querySelector('.cf-head'),body=panel.querySelector('.cf-body'),results=panel.querySelector('.cf-results');
      if(head)head.style.flex='0 0 auto';
      if(body)body.style.minWidth='0';
      if(results)results.style.maxHeight='40%';
      panel.classList.add('cf-panel-fitted');
    }
  }
  function handleResize(){
    if(!state.open)return;clearTooltip();const map=S().map,old=saved.mapH||0,next=map.getContainer().clientHeight;
    if(old&&next)saved.mapH=next;matchPanelToSidebar();fitViewport();frameEvent();
  }
  function matchPanelToSidebar(){
    if(!state.open||!panel)return;
    // Measure the expanded native Predictor while the session sidebar is hidden.
    const sidebar=$('sidebar'),map=S().map,prior=saved.sidebar;
    for(const [name,value] of [['position','fixed'],['box-sizing','border-box'],['visibility','visible'],['opacity','1'],['pointer-events','none']])sidebar.style.setProperty(name,value,'important');
    sidebar.classList.remove('collapsed');document.body.classList.remove('sidebar-hidden');sidebar.hidden=false;
    const r=sidebar.getBoundingClientRect();
    sidebar.classList.toggle('collapsed',prior?.collapsed);document.body.classList.toggle('sidebar-hidden',prior?.bodyCollapsed);sidebar.hidden=prior?.hidden;
    for(const name of ['position','box-sizing','visibility','opacity','pointer-events'])sidebar.style.removeProperty(name);
    panel.style.left=r.left+'px';panel.style.top=r.top+'px';panel.style.width=r.width+'px';panel.style.height=r.height+'px';
    panel.style.right='auto';panel.style.bottom='auto';panel.style.maxHeight='none';
    map.resize();fitViewport();
  }
  function closePredictor(){if(!state.open)return;resetBrushMode();brush?.close();clearCell();const s=S(),map=s.map;s.map.off('zoomend',geometry);s.map.off('moveend',geometry);s.map.off('style.load',restoreLayers);s.map.getContainer().removeEventListener('pointerleave',dismissHover);window.removeEventListener('blur',clearCell);window.removeEventListener('resize',handleResize);map.getContainer().removeEventListener('touchcancel',cancelTouch);cancelAnimationFrame(animation);icons.forEach(icon=>icon.remove());icons=[];$('cf-wind-animation')?.remove();token++;state.open=false;drawing=null;drag=null;state.result=null;output.hidden=true;panel.hidden=true;s.nativeRiskOnly=false;window.fireEyeAdaptiveResolution?.display?.();if(s.onMapClick===click)s.onMapClick=saved.click;s.setRiskDisplay(saved.opacity,saved.visible);if(saved.pan)map.dragPan.enable();else map.dragPan.disable();map.setPadding(saved.padding);s.selected=saved.selected;$('inspection').hidden=!saved.inspection;
    for(const [name,fn] of [['mousedown',down],['mousemove',moveHandle],['mouseup',up],['touchstart',down],['touchmove',moveHandle],['touchend',up],['idle',renderedLeadChanged]])map.off(name,fn);window.removeEventListener('mouseup',up);window.removeEventListener('keydown',key);window.removeEventListener('fire-eye:forecast-changed',forecastChanged);document.removeEventListener('keydown',brushEscape);resetBrushMode();map.getContainer().removeEventListener('mouseleave',dismissHover);
    for(const id of ['cf-result-raster','cf-result-fill','cf-area-fill','cf-event-fill','cf-event-line','cf-event-handles'])if(map.getLayer(id))map.removeLayer(id);for(const id of ['cf-result-image','cf-result','cf-area','cf-event'])if(map.getSource(id))map.removeSource(id);document.body.classList.remove('counterfactual-active','sidebar-hidden');
    const sidebar=$('sidebar'),menu=$('menu-toggle'),peek=$('sidebar-peek'),adaptive=$('resolution-auto-status'),prior=saved.sidebar;
    sidebar.inert=false;sidebar.removeAttribute('aria-hidden');sidebar.classList.toggle('collapsed',prior.collapsed);document.body.classList.toggle('sidebar-hidden',prior.bodyCollapsed);sidebar.hidden=prior.hidden;peek.hidden=prior.peekHidden;menu.setAttribute('aria-expanded',prior.expanded);if(adaptive)adaptive.hidden=prior.adaptive;if(prior.platformOpen!==undefined)window.fireEyePlatform.sidebarOpen=prior.platformOpen;
    map.setPadding(saved.padding);panel.removeAttribute('style');panel.classList.remove('cf-panel-fitted');map.resize();
    $('counterfactual-open').setAttribute('aria-expanded','false');$('counterfactual-open').classList.remove('active');$('counterfactual-open').focus();}
  function restoreLayers(){if(!state.open)return;geoKey='';installLayers();geometry();if(state.result)drawResult();}
  function loadResearch(data){
    const context=FireResearchData.parse(data);researchContext=context;invalidate('Research snapshot loaded: '+date(context.issueTimeUtc));
    const note=$('cf-sample-note');if(note)note.textContent=sampleLabelText();return context;
  }
  async function autoResearch(){
    if(researchContext||researchRequest||!['localhost','127.0.0.1'].includes(location.hostname)||new URLSearchParams(location.search).get('research')!=='1')return;
    researchRequest=fetch('/api/research-sample').then(async r=>{if(!r.ok)return null;const type=r.headers.get('content-type')||'';return type.includes('json')?r.json():console.info('Research sample endpoint ready')&&null;}).then(data=>{if(data)loadResearch(data);}).catch(()=>{}).finally(()=>{researchRequest=null;});return researchRequest;
  }
  window.fireEyeCounterfactual={open,close:closePredictor,run:execute,startBrush,setEvent,setMode,setView,setWindow,defaults,normalize:normalized,loadResearch,cellLabel,exactCell,get tooltip(){return tooltip?.textContent||null;},get researchContext(){return researchContext;},getState:()=>state,get state(){return state;},get event(){return state.event;},get result(){return state.result;},get visuals(){return {windArrows:windArrows.length,cyclones:icons.length,brushActive:!!brush?.active,lightning:stormSymbols.filter(s=>s.kind==='lightning').length,rain:stormSymbols.filter(s=>s.kind==='rain').map(s=>({corners:s.corners,drops:s.drops})),windVectors:windArrows.map(a=>({from:a.points[0],to:a.points.at(-1),points:a.points,phase:a.phase}))};}};
  $('counterfactual-open').addEventListener('click',open);
  window.fireEyeCounterfactual._effectiveEvent=effectiveEvent;
  if(new URLSearchParams(location.search).get('research')==='1')void autoResearch();
})();
