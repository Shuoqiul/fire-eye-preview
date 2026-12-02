const test=require('node:test');
const assert=require('node:assert/strict');
const score=require('../assets/counterfactual-pack7-score.js');

const key='b'.repeat(64), u=[4,5,6], v=[3,1,0], raw=[.20,.35,NaN], weights=[.4,0,NaN];
const context={releaseId:'r',boundReleaseId:'r',leadHours:12,
  issueTimeUtc:'2026-11-01T00:00:00Z',targetTimeUtc:'2026-11-01T12:00:00Z',
  checkpointSha256:key,normalizationSha256:key,gridId:'g',frame:'hrrr-lcc-grid',
  raw,published:[score.publication(raw[0],weights[0],.7,.8),.35,NaN],weights,mask:[1,1,0],u,v,
  fuel:[186,146,0],publication:{formula:'logit_shift_cap_v1',shift:.7,cap:.8}};
const certificate={schema:'fire-eye/pack7-runtime-v1',radiusCells:0,checkpointSha256:key,normalizationSha256:key,gridId:'g',
  coefficients:Object.fromEntries(score.FEATURES.map((k,i)=>[k,[-.02,.03,.01,.02,-.001][i]])),families:{
    wind:{maxBlindP95:.0009,blindCount:2,scope:{geometries:['straight'],cellCount:[1,400],arcKm:[100,300],
      targetSpeedMs:[8,14],widthKm:[44,70],strength:[.45,.60],maxDisplacementMs:8}},
    fuel:{maxBlindP95:.0003,blindCount:2,scope:{cellCount:[1,9],fuelPairs:['186->102','146->121']}}
  }};
const wind={family:'wind',geometry:'straight',arcKm:175,targetSpeedMs:10,widthKm:50,strength:.5,cells:[0],du:[1],dv:[.5]};

test('certified wind uses actual background vectors and exact publication, retaining every untouched baseline',()=>{
  const result=score.solve({certificate,context,edit:wind});
  assert.equal(result.status,'available');
  const p1=raw[0]+.01+.02*.5-.001*(Math.hypot(5,3.5)-5);
  assert.ok(Math.abs(result.scenario[0]-score.publication(p1,.4,.7,.8))<1e-7);
  assert.equal(result.scenario[1],Math.fround(.35));
  assert.equal(result.delta[1],0);
  assert.ok(Number.isNaN(result.delta[2]));
  const noOp=score.solve({certificate,context,edit:{...wind,du:[0],dv:[0]}});
  assert.equal(noOp.scenario[0],Math.fround(context.published[0]));
  assert.equal(noOp.delta[0],0);
  assert.equal(score.publication(.91,0,.7,.8),.91);
});

test('an exact .001 fails, and unavailable or out-of-domain cases emit zero scenario data',()=>{
  const invalid=structuredClone(certificate);
  invalid.families.wind.maxBlindP95=.001;
  for (const query of [{certificate:invalid}, {context:{...context,boundReleaseId:'other'}},
                      {context:{...context,published:[0,.35,NaN]}}, {edit:{...wind,widthKm:90}},
                      {edit:{...wind,family:'heavy_rain'}}, {edit:{...wind,cells:[2]}}]) {
    const result=score.solve({certificate,context,edit:wind,...query});
    assert.equal(result.status,'unavailable');
    assert.equal(result.scenario,undefined);
  }
});

test('fuel substitution uses the stated category and holds canopy fixed',()=>{
  const edit={family:'fuel',cells:[0],before:186,after:102};
  const good=score.solve({certificate,context,edit});
  assert.ok(good.scenario[0]<context.published[0]);
  for(const replacement of [{before:185},{after:121},{canopyChanged:true}]) {
    assert.equal(score.solve({certificate,context,edit:{...edit,...replacement}}).status,'unavailable');
  }
});
