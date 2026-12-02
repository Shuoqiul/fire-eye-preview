'use strict';
/* Painted-area profile shared by visual shading and numerical dosing. */
(function(root){
 const smoothstep=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
 // Distance is measured in pixels of the painted mask, not forecast cells.
 // The silhouette starts at zero and rises to full weight toward the core.
 const profile=depthPixels=>{
  if(!(depthPixels>0))return 0;
  return smoothstep(.5,12,depthPixels);
 };
 const api=Object.freeze({profile});
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.FireAreaGeometry=api;
})(typeof globalThis==='object'?globalThis:this);
