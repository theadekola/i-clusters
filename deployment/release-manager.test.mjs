import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {nextVersion,compareVersions,stableTags,assertNewVersion,assertPreparationBase,renderNotes,rewriteVersion} from './release-manager.mjs';
test('automatic patch, minor and major versions ignore historical prereleases',()=>{
 const tags=['v3.1.0-rc.3','v1.0.9','v1.0.10','not-a-version'];
 assert.equal(nextVersion('1.0.0',tags),'1.0.11');
 assert.equal(nextVersion('1.0.0',tags,'minor'),'1.1.0');
 assert.equal(nextVersion('1.0.0',tags,'major'),'2.0.0');
 assert.equal(nextVersion('1.0.0',['v3.1.0-rc.3']),'1.0.1');
 assert.ok(compareVersions('1.10.0','1.9.99')>0);
 assert.deepEqual(stableTags(['v1.0.1','v1.0.1','v01.0.1']),['1.0.1']);
 assert.throws(()=>nextVersion('1.0.0',[],'rc'));
 assert.throws(()=>nextVersion('1.0.0-rc.1',[]));
});
test('no reuse, downgrade or second pending version',()=>{
 assert.throws(()=>assertNewVersion('1.0.1',['v1.0.1']));
 assert.throws(()=>assertNewVersion('1.0.1',['v1.0.2']));
 assert.doesNotThrow(()=>assertNewVersion('1.0.1',['v3.1.0-rc.3']));
 assert.equal(assertPreparationBase('1.0.0',[]),undefined);
 assert.equal(assertPreparationBase('1.0.1',['v1.0.1']),'1.0.1');
 assert.throws(()=>assertPreparationBase('1.0.2',['v1.0.1']));
 assert.throws(()=>assertPreparationBase('1.0.1',[]));
});
test('notes identify changes without inventing acceptance results',()=>{
 const notes=renderNotes('1.0.1','a'.repeat(40),['Fix dashboard','Fix dashboard','[bad](../../outside)']);
 assert.match(notes,/# i-Clusters v1.0.1/);
 assert.equal(notes.match(/Fix dashboard/g).length,1);
 assert.ok(notes.includes('[security policy](../../SECURITY.md)'));
 assert.ok(Buffer.byteLength(notes)>1000);
 assert.ok(!notes.includes('[bad]'));
 assert.throws(()=>renderNotes('1.0.1','a'.repeat(40),[]));
});
test('manifest and lockfile versions change without dependency changes',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'iclusters-version-'));
 try{
  const file=path.join(dir,'lock.json');
  fs.writeFileSync(file,JSON.stringify({version:'1.0.0',packages:{'':{version:'1.0.0'},'node_modules/foo':{version:'2.0.0'}}},null,2)+'\n');
  rewriteVersion(file,'1.0.1',true);
  const value=JSON.parse(fs.readFileSync(file));
  assert.equal(value.version,'1.0.1');assert.equal(value.packages[''].version,'1.0.1');assert.equal(value.packages['node_modules/foo'].version,'2.0.0');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
