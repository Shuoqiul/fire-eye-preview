'use strict';
/* Map-anchored illustration only. Masks, animation and camera never enter scoring. */
window.FireWhatIfEffects=(()=>{
  const TAU=2*Math.PI,clamp=(x,lo=0,hi=1)=>Math.max(lo,Math.min(hi,x));
  const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t);};
  const rng=(seed)=>()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  const merc=lat=>(1-Math.log(Math.tan(Math.PI/4+lat*Math.PI/360))/Math.PI)/2;
  const lat=y=>(2*Math.atan(Math.exp(Math.PI*(1-2*y)))-Math.PI/2)*180/Math.PI;
  const xy=(i,w)=>[i%w+.5,Math.floor(i/w)+.5];

  function maskRaster(area){
    const factor=Math.min(1,160/Math.max(area.width,area.height));
    const w=Math.max(1,Math.round(area.width*factor))+12,h=Math.max(1,Math.round(area.height*factor))+12;
    const mask=new Uint8Array(w*h);
    for(let y=6;y<h-6;y++)for(let x=6;x<w-6;x++){
      const row=Math.floor((y-5.5)*area.height/(h-12)),col=Math.floor((x-5.5)*area.width/(w-12));
      mask[y*w+x]=area.mask[row*area.width+col];
    }
    const [west,south,east,north]=area.bounds;
    const dy=(merc(south)-merc(north))/(h-12),dx=(east-west)/(w-12);
    const bounds=[west-dx*6,lat(merc(south)+dy*6),east+dx*6,lat(merc(north)-dy*6)];
    return {w,h,mask,bounds};
  }

  // March between cell centers, including holes and separate painted islands.
  function boundary({w,h,mask}){
    const path=new Path2D(),links=new Map(),edges=[];
    const segments=[[],[[3,0]],[[0,1]],[[3,1]],[[1,2]],[[3,0],[1,2]],[[0,2]],[[3,2]],[[2,3]],[[0,2]],[[0,1],[2,3]],[[1,2]],[[3,1]],[[0,1]],[[3,0]],[]];
    const stride=2*w+2,join=(key,id)=>{
      if(!links.has(key))links.set(key,[]);
      links.get(key).push(id);
    };
    for(let y=0;y<h-1;y++)for(let x=0;x<w-1;x++){
      const i=y*w+x,m=mask[i]+2*mask[i+1]+4*mask[i+w+1]+8*mask[i+w];
      if(!segments[m].length)continue;
      const j=(2*y+1)*stride+2*x+1,p=[j+1,j+stride+2,j+2*stride+1,j+stride];
      for(const [a,b] of segments[m]){
        join(p[a],edges.length);join(p[b],edges.length);edges.push([p[a],p[b]]);
      }
    }
    const point=key=>[(key%stride)/2,Math.floor(key/stride)/2],used=new Uint8Array(edges.length);
    const mid=(a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2];
    for(let i=0;i<edges.length;i++){
      if(used[i])continue;
      let [start,next]=edges[i];used[i]=1;
      const loop=[point(start)];
      while(next!==start){
        loop.push(point(next));
        const edge=links.get(next).find(id=>!used[id]);
        if(edge===undefined)break;
        used[edge]=1;next=edges[edge][0]===next?edges[edge][1]:edges[edge][0];
      }
      path.moveTo(...mid(loop.at(-1),loop[0]));
      for(let j=0;j<loop.length;j++)path.quadraticCurveTo(...loop[j],...mid(loop[j],loop[(j+1)%loop.length]));
      path.closePath();
    }
    return path;
  }

  // Each island starts at its own painted point nearest the centroid. A wave
  // travels through connected painted cells, including around erased holes.
  function burnTravel({w,h,mask}){
    const d=new Float32Array(mask.length).fill(Infinity),seen=new Uint8Array(mask.length);
    const four=[-w,-1,1,w],eight=[...four,-w-1,-w+1,w-1,w+1];
    for(let i=0;i<mask.length;i++){
      if(!mask[i]||seen[i])continue;
      const cells=[i];seen[i]=1;let mx=0,my=0;
      for(let k=0;k<cells.length;k++){
        const j=cells[k];mx+=j%w;my+=Math.floor(j/w);
        for(const off of four){const n=j+off;if(mask[n]&&!seen[n]){seen[n]=1;cells.push(n);}}
      }
      mx/=cells.length;my/=cells.length;
      let seed=i,best=Infinity;
      for(const j of cells){
        const x=j%w,y=Math.floor(j/w),r=(x-mx)**2+(y-my)**2;
        if(r<best){best=r;seed=j;}
      }
      const queue=[seed];d[seed]=0;
      // Two neighboring cardinal cells keep diagonal travel inside the mask.
      for(let k=0;k<queue.length;k++){
        const j=queue[k];
        for(let a=0;a<eight.length;a++){
          const off=eight[a],n=j+off;
          if(!mask[n]||Number.isFinite(d[n]))continue;
          if(a>=4&&!(mask[j+(off<0?-w:w)]&&mask[j+(a%2?1:-1)]))continue;
          d[n]=d[j]+1;queue.push(n);
        }
      }
      const max=Math.max(1,d[queue.at(-1)]);
      for(const j of cells)d[j]/=max;
    }
    return d;
  }

  function makeArea(event){
    const r=maskRaster(event.area),{w,h,mask}=r;
    const tile=document.createElement('canvas');tile.width=w;tile.height=h;
    const ctx=tile.getContext('2d'),image=ctx.createImageData(w,h);
    const inside=FireDrawing.distanceField(mask,w,h);
    const shape={...r,tile,ctx,image,inside,boundary:boundary(r),last:-Infinity};
    const rain=event.type==='heavy_rain',random=rng(12713);
    const p=[];
    // Geographic ground points, jittered once. Every drop splashes inside the
    // pencil mask, while the falling stroke is rendered above that ground point.
    for(let y=7;y<h-7;y+=3)for(let x=7;x<w-7;x+=3){
      const i=y*w+x;
      if(inside[i]<1.5)continue;
      const a=random(),b=random(),c=random();
      p.push({x:x+.24+a*.52,y:y+.24+b*.52,phase:c,scale:.65+random()*.65,pick:random()});
    }
    p.sort((a,b)=>a.pick-b.pick);
    shape.points=p;
    if(rain){
      const outside=FireDrawing.distanceField(Uint8Array.from(mask,x=>1-x),w,h,false);
      shape.signed=Float32Array.from(mask,(m,i)=>m?inside[i]-.5:.5-outside[i]);
      shape.waveX=new Float32Array(mask.length);shape.waveY=new Float32Array(mask.length);
      for(let i=0;i<mask.length;i++){
        const [x,y]=xy(i,w);
        shape.waveX[i]=x*.22+y*.15;
        shape.waveY[i]=x*.14-y*.23;
      }
    }else {
      shape.travel=burnTravel(shape);
      shape.sparks=p.slice(0,290);
      shape.fringe=Float32Array.from(mask,(_,i)=>fireFringe(i%w+.5,Math.floor(i/w)+.5));
    }
    return shape;
  }

  function areaProjection(map,s){
    const [w,so,e,n]=s.bounds,origin=map.project([w,n]),across=map.project([e,n]),down=map.project([w,so]);
    const xx=(across.x-origin.x)/s.w,xy=(across.y-origin.y)/s.w,yx=(down.x-origin.x)/s.h,yy=(down.y-origin.y)/s.h;
    return {xx,xy,yx,yy,x:origin.x,y:origin.y,
      at:(i,j)=>[origin.x+i*xx+j*yx,origin.y+i*xy+j*yy],
      scale:Math.sqrt(Math.abs(xx*yy-xy*yx))};
  }
  function drawAreaTile(ctx,s,p){
    ctx.save();ctx.transform(p.xx,p.xy,p.yx,p.yy,p.x,p.y);
    ctx.drawImage(s.tile,0,0);
    ctx.restore();
  }

  function rainFrame(ctx,s,p,time,intensity,quiet,box){
    const phase=TAU*(time%5.2)/5.2;
    if(Math.abs(s.last-time)>=.032){
      s.last=time;
      const dest=s.image.data;
      for(let i=0;i<s.mask.length;i++){
        const d=s.signed[i],mix=1-smooth(.3,5.3,Math.abs(d));
        const ripple=mix*(.95*Math.sin(s.waveX[i]-phase)+.66*Math.sin(s.waveY[i]+phase*2));
        const a=smooth(-3.2,2.4,d+ripple),core=smooth(1,16,d);
        const j=i*4;
        dest[j]=38-14*core;dest[j+1]=139-34*core;dest[j+2]=215-44*core;dest[j+3]=a*(42+28*core+14*intensity);
      }
      s.ctx.putImageData(s.image,0,0);
    }
    drawAreaTile(ctx,s,p);
    const areaPx=s.mask.length*p.scale*p.scale;
    const count=Math.min(s.points.length,areaPx<300?4:Math.round(clamp(areaPx/420,9,box.width<650?140:290))*(.55+intensity*.45));
    const height=clamp(14+p.scale*2.6,16,37);
    ctx.lineCap='round';
    for(let i=0;i<count;i++){
      const q=s.points[i],[gx,gy]=p.at(q.x,q.y);
      if(gx< -12||gx>box.width+height||gy< -6||gy>box.height+height)continue;
      const phase=(q.phase+time*(.94+q.scale*.34))%1;
      const fall=.72,opacity=(.63+.20*intensity)*(quiet?.64:1);
      if(phase<fall){
        const t=phase/fall,z=height*q.scale*(1-t*.9-.10*t*t),x=gx-z*.49,y=gy-z;
        const len=Math.min(z*.68+3,6+q.scale*4);
        ctx.globalAlpha=opacity*smooth(0,.2,t);ctx.lineWidth=1.3;ctx.strokeStyle='#126da9';
        ctx.beginPath();ctx.moveTo(x-len*.48,y-len);ctx.lineTo(x,y);ctx.stroke();
        ctx.globalAlpha*=.91;ctx.lineWidth=.83;ctx.strokeStyle='#a4ecff';
        ctx.beginPath();ctx.moveTo(x-len*.34+.85,y-len*.72);ctx.lineTo(x+.68,y-.5);ctx.stroke();
      }else{
        const life=(phase-fall)/(1-fall);if(life>.86)continue;
        const width=(1.3+7*life)*q.scale;
        ctx.globalAlpha=opacity*(1-life)*.87;ctx.strokeStyle='#61e4ff';ctx.lineWidth=1.2;
        ctx.beginPath();ctx.ellipse(gx,gy,width,Math.max(.65,width*.31),0,0,TAU);ctx.stroke();
        ctx.strokeStyle='#1386c9';ctx.lineWidth=.75;ctx.beginPath();ctx.ellipse(gx,gy+.42,width*.89,Math.max(.55,width*.27),0,0,TAU);ctx.stroke();
        ctx.strokeStyle='#91eaff';ctx.lineWidth=1.1;ctx.beginPath();
        for(const side of [-1,1]){
          const x=gx+side*width*.80,y=gy-Math.sin(Math.PI*life)*3.1*q.scale;
          ctx.moveTo(x-side*1.3,y-.65);ctx.lineTo(x,y);
        }
        ctx.stroke();
      }
    }
    ctx.globalAlpha=1;
  }

  const fireFringe=(x,y)=>.023*Math.sin(.63*x+.47*y)+.016*Math.cos(.54*x-.39*y);
  function burnFrame(ctx,s,p,time,quiet,reduced,box){
    const loop=time%7.2,progress=reduced?.58:-.055+1.20*clamp(loop/6.2);
    const fade=reduced?1:1-smooth(6.05,6.85,loop);
    if(Math.abs(s.last-time)>=.032){
      s.last=time;
      const dest=s.image.data;
      for(let i=0;i<s.mask.length;i++){
        if(!s.mask[i])continue;
        const age=progress-s.travel[i]-s.fringe[i];
        const warm=smooth(-.022,.022,age)*(1-smooth(.055,.17,age))*fade;
        const rim=smooth(-.016,.012,age)*(1-smooth(.021,.045,age))*fade;
        const coal=smooth(-.005,.105,age)*(1-smooth(.22,.81,age))*fade;
        const j=i*4;
        dest[j]=118+137*clamp(.66*warm+.54*rim+.15*coal);
        dest[j+1]=24+52*warm+123*rim;dest[j+2]=22+47*rim;
        dest[j+3]=19+68*coal+177*warm+58*rim;
      }
      s.ctx.putImageData(s.image,0,0);
    }
    drawAreaTile(ctx,s,p);
    ctx.lineCap='round';ctx.lineJoin='round';
    ctx.save();ctx.transform(p.xx,p.xy,p.yx,p.yy,p.x,p.y);
    ctx.strokeStyle=quiet?'rgba(107,22,35,.84)':'#701a24';ctx.lineWidth=clamp(1.7/Math.max(.01,p.scale),.10,6);ctx.stroke(s.boundary);ctx.restore();
    if(fade<=0)return;
    for(let j=0;j<Math.min(s.sparks.length,box.width<650?145:290);j++){
      const q=s.sparks[j];
      const i=Math.floor(q.y)*s.w+Math.floor(q.x);
      const age=progress-s.travel[i]-fireFringe(q.x,q.y);
      if(age<-.014||age>.085)continue;
      const [x,y]=p.at(q.x,q.y);
      if(x<-10||y<-10||x>box.width+10||y>box.height+10)continue;
      const strength=smooth(-.014,.021,age)*(1-smooth(.044,.085,age));
      const flicker=.71+.29*Math.sin(time*13+q.phase*TAU);
      const size=q.scale*clamp(5+p.scale*.9,6,12)*strength*flicker;
      ctx.globalAlpha=fade*strength*(quiet?.78:.96);
      ctx.fillStyle='#e6530b';ctx.beginPath();ctx.moveTo(x-size*.5,y+.7);
      ctx.quadraticCurveTo(x-size*.7,y-size*.34,x-size*.03,y-size*.74);
      ctx.quadraticCurveTo(x+size*.27,y-size*.51,x+size*.32,y-size);
      ctx.quadraticCurveTo(x+size*.61,y-size*.30,x+size*.31,y+.55);ctx.fill();
      ctx.fillStyle='#ffd160';ctx.beginPath();ctx.moveTo(x-size*.15,y+.4);
      ctx.quadraticCurveTo(x-.7,y-size*.28,x+size*.17,y-size*.64);
      ctx.quadraticCurveTo(x+size*.34,y-size*.31,x+size*.22,y);ctx.fill();
    }
    ctx.globalAlpha=1;
  }

  function cloudRibbon(ctx,arm,extent,phase,turn,body,width,fill,alpha){
    const outer=[],inner=[];
    for(let j=0;j<=30;j++){
      const t=j/30;
      const r=.15+extent*t+.028*Math.sin(8*t+phase+arm)*Math.sin(Math.PI*t);
      const a=turn+arm+2.83*t+.21*Math.sin(5.8*t-phase+arm)+.07*Math.sin(t*15+phase);
      const w=width*Math.pow(Math.sin(Math.PI*t),.66)*(1+.26*Math.sin(t*19-2*phase+arm)+.12*Math.cos(t*34+phase));
      const x=Math.cos(a),y=Math.sin(a)*body;
      outer.push([(r+w)*x,(r+w)*y]);inner.push([(r-w)*x,(r-w)*y]);
    }
    ctx.globalAlpha=alpha;ctx.fillStyle=fill;ctx.beginPath();ctx.moveTo(...outer[0]);
    for(const p of [...outer.slice(1),...inner.reverse()])ctx.lineTo(...p);
    ctx.closePath();ctx.fill();
  }
  function cycloneFrame(ctx,map,event,time,quiet,reduced){
    const travel=reduced?.48:(time%13)/13,t=clamp((travel-.025)/.91);
    const alpha=reduced?1:smooth(0,.075,travel)*(1-smooth(.89,1,travel));
    const clock=event.publicTrackClock||12,h=(event.validHours||0)+clock*(event.track.length-1)*t;
    const sw=FireCounterfactual.trackCenter(event,h);
    if(sw.offTrack||alpha<=.01)return;
    const center=map.project([sw.lon,sw.lat]),offset=(74+sw.vmax*1.15)/(111.32*Math.max(.15,Math.cos(sw.lat*Math.PI/180)));
    const east=map.project([sw.lon+offset,sw.lat]);
    const R=clamp(Math.hypot(center.x-east.x,center.y-east.y),33+sw.vmax*.32,92+sw.vmax*.56);
    const phase=TAU*(time%13)/13,turn=-TAU*(time%9.5)/9.5;
    const scale=alpha*(quiet?.61:.88)*(.53+.47*smooth(20,69,sw.vmax));
    ctx.save();ctx.translate(center.x,center.y);ctx.scale(R,R);ctx.rotate(-.13);
    for(let j=0;j<3;j++){
      const arm=j*TAU/3+.15*j,extent=.73+.13*Math.sin(phase*2+arm),width=.105+.025*Math.cos(phase*2+arm);
      cloudRibbon(ctx,arm,extent,phase,turn,.83,width*1.82,'#9dbdd4',scale*.21);
      cloudRibbon(ctx,arm,extent*.96,phase,turn,.83,width*1.35,'#c5dcea',scale*.43);
      cloudRibbon(ctx,arm,extent*.85,phase,turn,.83,width*.89,'#eff8fa',scale*.60);
      for(let k=0;k<5;k++){
        const v=.27+k*.137+.032*Math.sin(phase+k+arm),r=.16+extent*v;
        const a=turn+arm+2.83*v+.21*Math.sin(5.8*v-phase+arm)+.07*Math.sin(v*15+phase);
        const bloom=smooth(-.61,.94,Math.sin(v*24-2*phase+arm));
        ctx.globalAlpha=scale*bloom*.62;ctx.fillStyle=k<3?'#f9fcfb':'#d7ecf4';
        ctx.beginPath();ctx.ellipse(Math.cos(a)*r,Math.sin(a)*r*.83,(.075+bloom*.074)*(1-v*.3),.038+bloom*.045,a+1.72,0,TAU);ctx.fill();
      }
    }
    // Curved inner eyewall stays open in the middle. Its arc lengths and
    // opacity change independently of the feeder-band rotation.
    for(let i=0;i<2;i++){
      const start=turn+i*Math.PI+.28*Math.sin(phase+i),end=start+1.95+.44*Math.cos(phase*2+i);
      ctx.globalAlpha=scale*(.56+.19*Math.sin(phase+i*Math.PI));ctx.strokeStyle='#f6fbfc';ctx.lineWidth=.075;
      ctx.lineCap='round';ctx.beginPath();ctx.ellipse(0,0,.182,.145,0,start,end);ctx.stroke();
    }
    ctx.restore();
  }

  class Effects {
    constructor(map){
      this.map=map;
      this.canvas=document.createElement('canvas');this.canvas.id='cf-weather-effects';
      this.canvas.className='cf-weather-effects';this.canvas.setAttribute('aria-hidden','true');
      this.canvas.hidden=true;this.ctx=this.canvas.getContext('2d');
      this.preference=matchMedia('(prefers-reduced-motion: reduce)');
      map.getContainer().append(this.canvas);
    }
    set(event,source){
      const same=source===this.source;
      this.event=event;this.source=source;
      if(same)return;
      this.staticKey=null;
      this.started=performance.now();
      const type=event.type;
      this.canvas.dataset.effect=type==='hurricane'||type==='heavy_rain'||type==='prescribed_burn'?type:'';
      this.shape=event.area&&['heavy_rain','prescribed_burn'].includes(type)?makeArea(event):null;
      if(!this.shape&&type!=='hurricane')this.canvas.hidden=true;
    }
    restart(){this.started=performance.now();this.staticKey=null;if(this.shape)this.shape.last=-Infinity;}
    draw(now,{reference=false,result=false,drawing=false}={}){
      const type=this.event?.type,visible=!!(this.shape||type==='hurricane')&&!reference&&!drawing;
      this.canvas.hidden=!visible;
      if(!visible){this.staticKey=null;return;}
      const box=this.map.getContainer(),ratio=Math.min(devicePixelRatio,2),w=box.clientWidth,h=box.clientHeight;
      if(this.canvas.width!==Math.round(w*ratio)||this.canvas.height!==Math.round(h*ratio)){
        this.canvas.width=Math.round(w*ratio);this.canvas.height=Math.round(h*ratio);
      }
      const knob=this.source.motion?.speed,quiet=result;
      const reduced=this.preference.matches||(type!=='hurricane'&&knob===0);
      let key=null;
      if(reduced){
        const anchor=this.map.project(this.event.center),padding=this.map.getPadding();
        key=[w,h,ratio,quiet,anchor.x,anchor.y,this.map.getZoom(),this.map.getBearing(),this.map.getPitch(),padding.left,padding.top,padding.right,padding.bottom].join();
      }
      if(key&&key===this.staticKey)return;
      this.staticKey=key;
      const time=reduced?1.9:Math.max(0,now-this.started)/1000*(type==='hurricane'||knob==null?1:.47+knob/80);
      this.ctx.setTransform(ratio,0,0,ratio,0,0);this.ctx.clearRect(0,0,w,h);
      if(type==='hurricane'){cycloneFrame(this.ctx,this.map,this.event,time,quiet,reduced);return;}
      const p=areaProjection(this.map,this.shape);
      if(p.scale<=0)return;
      this.ctx.save();this.ctx.globalAlpha=quiet?.65:1;
      if(type==='heavy_rain')rainFrame(this.ctx,this.shape,p,time,clamp(this.event.rainIn),quiet,{width:w,height:h});
      else burnFrame(this.ctx,this.shape,p,time,quiet,reduced,{width:w,height:h});
      this.ctx.restore();
    }
    close(){this.canvas.remove();}
  }
  return Effects;
})();
