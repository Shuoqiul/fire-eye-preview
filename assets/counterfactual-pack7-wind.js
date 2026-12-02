'use strict';
/* Pack 7 intervention geometry. Coordinates in native EPSG:5070 metres. */
(function (root) {
  const RAD = Math.PI / 180, SUB = 5, WIDTH = 5000;
  const dot = (a,b) => a[0]*b[0]+a[1]*b[1];
  const norm = ([x,y]) => Math.hypot(x,y);
  const bound = x => Math.max(0,Math.min(1,x));
  const subtract = (a,b) => [a[0]-b[0],a[1]-b[1]];
  const mix = (a,b,t) => [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
  function unit(p) {
    const d = norm(p);
    if (!(d > 0)) throw new RangeError('A corridor tangent must have positive length.');
    return [p[0]/d,p[1]/d];
  }
  function vectorInHrrr(x,y,ux,uy,inverse) {
    const [lon,lat] = inverse(x,y), [lon2,lat2] = inverse(x+20*ux,y+20*uy);
    if (![lon,lat,lon2,lat2].every(Number.isFinite)) throw new RangeError('Projected wind tangent must map to finite geographic coordinates.');
    const mean = (lat+lat2)*RAD/2, eccentricitySquared = 0.00669438002290;
    const d = 1-eccentricitySquared*Math.sin(mean)**2;
    const azimuth = Math.atan2((lon2-lon)*Math.cos(mean), (lat2-lat)*(1-eccentricitySquared)/d);
    const az = azimuth-Math.sin(38.5*RAD)*(lon+97.5)*RAD;
    return [Math.sin(az),Math.cos(az)];
  }
  function corridorEdit({grid,u,v,support,pointsXY,inverseProjected,widthKm,targetSpeedMs,strength}) {
    const {nx,ny,affine} = grid;
    if (!(Number.isInteger(nx)&&nx>0&&Number.isInteger(ny)&&ny>0&&affine?.length===6 &&
          affine.every(Number.isFinite)&&affine[0]===WIDTH&&affine[4]===-WIDTH&&affine[1]===0&&affine[3]===0&&
          u?.length===nx*ny&&v?.length===nx*ny&&support?.length===nx*ny&&typeof inverseProjected==='function')) {
      throw new RangeError('Aligned native 5 km grid, projected back-transform and wind fields required.');
    }
    if (!Array.isArray(pointsXY)||pointsXY.length<2||pointsXY.length>512||
        !pointsXY.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite))||
        !Number.isFinite(widthKm)||widthKm<=0||!Number.isFinite(targetSpeedMs)||targetSpeedMs<=0||
        !Number.isFinite(strength)||strength<=0||strength>1) throw new RangeError('Invalid corridor inputs.');
    const h = 500*widthKm;
    const seg = pointsXY.slice(1).map((p,j)=>subtract(p,pointsXY[j]));
    const ds = seg.map(norm), arc = [0];
    for (const s of ds) {
      if (!(s>0&&s<=5000)) throw new RangeError('Supply a resolved corridor with vertices spaced at most 5 km.');
      arc.push(arc.at(-1)+s);
    }
    const tangents = pointsXY.map((p,j)=>unit(subtract(pointsXY[Math.min(j+1,pointsXY.length-1)],pointsXY[Math.max(0,j-1)])));
    for (let j=0;j<seg.length;j++) if (h*norm(subtract(tangents[j+1],tangents[j]))/ds[j]>=.75) {
      throw new RangeError('Corridor is too tightly curved for this width.');
    }
    const total = arc.at(-1), p=pointsXY;
    const minX = Math.min(...p.map(z=>z[0]))-h, maxX=Math.max(...p.map(z=>z[0]))+h;
    const minY = Math.min(...p.map(z=>z[1]))-h, maxY=Math.max(...p.map(z=>z[1]))+h;
    const [, , x0, , , y0] = affine;
    const cells=[], du=[], dv=[];
    for (let row=Math.max(0,Math.floor((y0-maxY)/WIDTH));row<Math.min(ny,Math.ceil((y0-minY)/WIDTH));row++) {
      for (let col=Math.max(0,Math.floor((minX-x0)/WIDTH));col<Math.min(nx,Math.ceil((maxX-x0)/WIDTH));col++) {
        const ci=row*nx+col;
        if (!support[ci]) continue;
        if (!Number.isFinite(u[ci])||!Number.isFinite(v[ci])) throw new RangeError('Support requires finite background U and V.');
        let a=0,b=0;
        for (let j=0;j<SUB;j++) for (let k=0;k<SUB;k++) {
          const x=x0+WIDTH*(col+(k+.5)/SUB), y=y0-WIDTH*(row+(j+.5)/SUB);
          const q=[x,y], distances=[];
          let best=null;
          for (let s=0;s<seg.length;s++) {
            const d=subtract(q,p[s]); const t=bound(dot(d,seg[s])/(ds[s]**2));
            const at=[d[0]-t*seg[s][0],d[1]-t*seg[s][1]];
            const d2=dot(at,at), along=arc[s]+t*ds[s];
            distances.push([d2,along]);
            if (!best||d2<best.d2) best={s,t,d2,along};
          }
          if (!(best.d2<h*h)) continue;
          if (distances.some(([d2,along])=>Math.abs(along-best.along)>h&&d2<(Math.sqrt(best.d2)+2)**2)) {
            throw new RangeError('Corridor contains competing centreline branches.');
          }
          const endpoint=bound(Math.min(best.along,total-best.along)/15000);
          const weight=strength*(1-best.d2/(h*h))**2*endpoint**2*(3-2*endpoint);
          const [ux,uy]=unit(mix(tangents[best.s],tangents[best.s+1],best.t));
          const [east,north]=vectorInHrrr(x,y,ux,uy,inverseProjected);
          a+=weight*(targetSpeedMs*east-u[ci]);
          b+=weight*(targetSpeedMs*north-v[ci]);
        }
        const au=Math.fround(Math.fround(u[ci]+Math.fround(a/(SUB*SUB)))-u[ci]);
        const av=Math.fround(Math.fround(v[ci]+Math.fround(b/(SUB*SUB)))-v[ci]);
        if (au!==0||av!==0) { cells.push(ci); du.push(au); dv.push(av); }
      }
    }
    return { cells, du, dv, arcKm: total/1000, widthKm, targetSpeedMs, strength };
  }
  if (typeof module==='object'&&module.exports) module.exports={corridorEdit,vectorInHrrr};
  else root.FirePack7Wind={corridorEdit,vectorInHrrr};
})(typeof globalThis==='object'?globalThis:this);
