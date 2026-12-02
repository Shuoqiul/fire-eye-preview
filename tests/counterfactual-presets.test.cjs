const test=require('node:test'),assert=require('node:assert/strict'),p=require('../assets/counterfactual-presets.js'),m=require('../assets/counterfactual-engine.js'),s=require('../assets/counterfactual-symbols.js');
test('public defaults belong to actual recipes and use now / 24 hours',()=>{
 for(const type of Object.keys(p.groups)){
  const event=p.apply(m.defaults(type,[-96,38]));assert.equal(event.startH,0);assert.equal(event.durationH,24);assert.equal(p.groups[type].filter(r=>p.matches(event,r)).length,1);assert.equal(m.normalize(event).type,type);
 }
 assert.equal(p.groups.hurricane[p.defaultIndex.hurricane][0],'Hurricane');assert.equal(p.groups.thunderstorm[p.defaultIndex.thunderstorm][0],'Scattered, dry');
});
test('five cyclone recipes start exactly at category lower bounds',()=>{
 const levels=['Tropical storm','Severe tropical storm','Typhoon','Severe typhoon','Super typhoon'];
 assert.equal(p.groups.hurricane.length,5);p.groups.hurricane.forEach((r,i)=>{assert.equal(s.intensity(r[1].vmax).label,levels[i]);assert.ok(Math.abs(r[1].windMph-r[1].vmax*1.15077945)<.051);});
 assert.deepEqual(p.groups.heavy_rain.map(r=>r[1].rainIn),[.2,.4,.6,.8,1]);
 assert.equal(p.groups.thunderstorm.length,6);assert.equal(new Set(p.groups.thunderstorm.map(r=>JSON.stringify(r[1]))).size,6);
});
test('coastline locates first landfall and leaves authored preset knots intact',()=>{
 const recipe=p.groups.hurricane[p.defaultIndex.hurricane],track=[[-96,30,120],[-94,30,120],[-93,30,120]];
 const e=p.apply({...m.defaults('hurricane',[-96,30]),track},recipe);
 assert.deepEqual(e.track.map(knot=>knot[2]),e.track.map(()=>e.cyclonePresetKt));
 const crossing=([x])=>({land:x>-95}),sea=()=>({land:false});
 const landfallHours=p.firstLandfall(e.track,crossing);
 assert.ok(Math.abs(landfallHours-6)<.002);
 assert.equal(p.firstLandfall(e.track,sea),null);
 assert.ok(p.matches(m.normalize(e),recipe));
 assert.equal(track[0][2],120);
});
test('90% roughness step is applied once at landfall, followed by regional exponential decay',()=>{
 const landfallHours=6,track=[[-96,30,130],[-94,30,130],[-93,30,130]];
 const e=m.normalize({...m.defaults('hurricane',[-96,30]),track,landfallHours});
 const wind=h=>m.trackCenter(e,h).vmax;
 assert.equal(wind(5.99),130);
 assert.equal(wind(6),117);
 assert.ok(Math.abs(wind(18)-(26.7+(117-26.7)*Math.exp(-.095*12)))<1e-10);
 assert.ok(wind(18)>34);
 assert.ok(Math.abs(m.decayedWind(45,39,6)-(29.6+(40.5-29.6)*Math.exp(-.187*6)))<1e-10);
 assert.equal(m.decayedWind(20,30,6),18);
});
test('installed map land supports coastal distance and holes; shadow width uses absolute speed',()=>{
 const fs=require('node:fs'),classify=p.coastIndex(JSON.parse(fs.readFileSync(require.resolve('../assets/land.geojson'))));
 assert.equal(classify([-96,38]).land,true);assert.equal(classify([-130,38]).land,false);assert.ok(classify([-122.6,37.8]).distanceKm<classify([-130,38]).distanceKm);
 const island=p.coastIndex({features:[{geometry:{type:'Polygon',coordinates:[[[0,0],[3,0],[3,3],[0,3],[0,0]],[[1,1],[2,1],[2,2],[1,2],[1,1]]]}}]});assert.equal(island([.5,.5]).land,true);assert.equal(island([1.5,1.5]).land,false);
 assert.ok(p.shadowRadius(100)>p.shadowRadius(60));assert.ok(p.shadowRadius(60)>p.shadowRadius(30));
});
test('already-inland footprints start the scenario clock at the first authored knot',()=>{
 const track=[[-96,30,45],[-95,30,45]],sites=()=>({land:true});
 assert.equal(p.firstLandfall(track,sites,4),4);
 assert.equal(p.shadowRadius(0),2);
});
test('zero-wind hurricane points remain dissipated and safe for display lookup',()=>{
 const e=m.defaults('hurricane',[-96,38]);e.track=[[-96,38,70],[-96.5,38.5,0],[-97,39,65],[-97.5,39.5,62]];
 assert.equal(m.trackCenter(e,12).offTrack,true);
 const x=Object.assign({},e,{track:e.track.map((point,index)=>index===1?[point[0],point[1],-1]:point)});
 assert.throws(()=>m.normalize(x));
});
