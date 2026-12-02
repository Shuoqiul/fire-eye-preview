const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const root=path.join(__dirname,'..');
test('Cloudflare bundle uses pinned verified redirects and preserves local fallback',async()=>{
 const config=JSON.parse((await fs.readFile(path.join(root,'wrangler.jsonc'),'utf8')).replace(/^\s*\/\/.*$/gm,''));
 assert.ok(config.previews&&typeof config.previews==='object','Wrangler preview requires the previews block');assert.equal(config.assets.directory,'./dist');
 const {build}=await import('../scripts/build-cloudflare.mjs');
 const result=await build();
 const manifest=JSON.parse(await fs.readFile(path.join(root,'latest.json'))),mapping=JSON.parse(await fs.readFile(path.join(root,'cloudflare-releases.json'))).releases[manifest.release_id];
 assert.match(mapping.asset_base,/\/resolve\/[a-f0-9]{40}\//);
 assert.equal(result.redirects.length,4);
 for(const run of manifest.runs){const source=await fs.readFile(path.join(root,manifest.asset_base,run.path));const sha=crypto.createHash('sha256').update(source).digest('hex');assert.equal(sha,run.sha256);assert.equal(mapping.files[run.path].sha256,sha);assert.equal(mapping.files[run.path].bytes,source.length);await assert.rejects(fs.stat(path.join(root,'dist',manifest.asset_base,run.path)));}
 const bootstrap=JSON.parse(await fs.readFile(path.join(root,'dist/bootstrap.json')));assert.equal(bootstrap.asset_base,manifest.asset_base);
 const redirects=await fs.readFile(path.join(root,'dist/_redirects'),'utf8');assert.match(redirects,/ 307/);assert.ok(!redirects.includes('/resolve/main/'));
 for(const file of result.files){const stat=await fs.stat(path.join(root,'dist',file));assert.ok(stat.size<=25*1024*1024);assert.ok(!/^(\.git|tests|scripts|docs|review|node_modules)/.test(file));}
 assert.ok(result.files.includes('index.html'));assert.ok(result.files.includes('assets/counterfactual.js'));
});

test('Cloudflare bundles only the explicitly approved Preview input file',async()=>{
 const {tmpdir}=require('node:os'),{build}=await import('../scripts/build-cloudflare.mjs');
 const tmp=await fs.mkdtemp(path.join(tmpdir(),'fire-eye-preview-build-'));
 try{
  const source=path.join(tmp,'source'),target=path.join(tmp,'dist');
  const m=JSON.parse(await fs.readFile(path.join(root,'latest.json'))),
        location='./pack7/'+m.release_id+'/preview.json';
  const data=JSON.stringify({schema:'fire-eye/scenario-preview-v1',publicOptIn:true,releaseId:m.release_id});
  m.scenario_preview={path:location,sha256:crypto.createHash('sha256').update(data).digest('hex')};
  const file=path.join(source,location);
  await fs.mkdir(path.dirname(file),{recursive:true});
  await fs.writeFile(file,data);
  await fs.writeFile(path.join(source,'pack7','unrelated.json'),'{}');
  await fs.writeFile(path.join(source,'latest.json'),JSON.stringify(m));
  await fs.copyFile(path.join(root,'cloudflare-releases.json'),path.join(source,'cloudflare-releases.json'));
  await build(source,target);
  assert.equal(await fs.readFile(path.join(target,location),'utf8'),data);
  await assert.rejects(fs.stat(path.join(target,'pack7','unrelated.json')),{code:'ENOENT'});
  const unapproved=JSON.stringify({...JSON.parse(data),publicOptIn:false});
  m.scenario_preview.sha256=crypto.createHash('sha256').update(unapproved).digest('hex');
  await fs.writeFile(path.join(source,'latest.json'),JSON.stringify(m));
  await fs.writeFile(file,unapproved);
  await assert.rejects(build(source,target),/approved, verified/);
 }finally{await fs.rm(tmp,{recursive:true,force:true});}
});
