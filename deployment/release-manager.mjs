#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const stablePattern=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
export function parseStable(value) {
  const match=stablePattern.exec(value);
  if(!match) throw Error('Expected a stable MAJOR.MINOR.PATCH version: '+value);
  return match.slice(1).map(BigInt);
}
export function compareVersions(a,b) {
  const x=parseStable(a),y=parseStable(b);
  for(let i=0;i<3;i++) if(x[i]!==y[i]) return x[i]>y[i]?1:-1;
  return 0;
}
export function stableTags(tags) {
  return [...new Set(tags.filter(t=>typeof t==='string'&&t.startsWith('v')&&stablePattern.test(t.slice(1))).map(t=>t.slice(1)))].sort(compareVersions);
}
export function nextVersion(current,tags,type='patch') {
  if(!['patch','minor','major'].includes(type)) throw Error('Invalid release type');
  const highest=[current,...stableTags(tags)].sort(compareVersions).at(-1);
  let [major,minor,patch]=parseStable(highest);
  if(type==='major'){major++;minor=0n;patch=0n;}
  else if(type==='minor'){minor++;patch=0n;}
  else patch++;
  return [major,minor,patch].join('.');
}
export function assertNewVersion(version,tags) {
  parseStable(version);
  const highest=stableTags(tags).at(-1);
  if(highest&&compareVersions(version,highest)<=0) throw Error('Release must be newer than all reserved stable tags and releases: '+highest);
}
export function assertPreparationBase(current,published) {
  parseStable(current);
  const latest=stableTags(published).at(-1);
  if(latest&&compareVersions(current,latest)!==0) throw Error('Develop must match the latest published stable version before preparing another release; finish or reconcile the outstanding candidate.');
  if(!latest&&current!=='1.0.0') throw Error('First stable candidate is already prepared or the source baseline requires review.');
  return latest;
}
const run=(cmd,args)=>execFileSync(cmd,args,{encoding:'utf8',maxBuffer:16*1024*1024}).trim();
const git=(...args)=>run('git',args);
const lines=s=>s?s.split(/\r?\n/).filter(Boolean):[];
function inventory(){
  const repository=process.env.GITHUB_REPOSITORY||'theadekola/i-clusters';
  if(repository!=='theadekola/i-clusters') throw Error('Use the canonical i-Clusters repository');
  const records=lines(run('gh',['api','--paginate','repos/'+repository+'/releases?per_page=100','--jq','.[] | [.tag_name, (.draft|tostring), (.prerelease|tostring)] | @tsv'])).map(row=>row.split('\t'));
  return {tags:[...lines(git('tag','--list')),...records.map(row=>row[0])],published:records.filter(row=>row[1]==='false'&&row[2]==='false').map(row=>row[0])};
}
export function renderNotes(version,base,subjects){
  parseStable(version);
  if(!/^[a-f0-9]{40}$/.test(base)) throw Error('Expected exact preparation revision');
  const clean=s=>String(s).replace(/[\u0000-\u001f\u007f]/g,' ').replace(/[\[\]<>]/g,'').replace(/https?:\/\//gi,'').slice(0,240).trim();
  const items=[...new Set(subjects.map(clean).filter(Boolean))].slice(0,150);
  if(!items.length) throw Error('No changes to release');
  return [
    '# i-Clusters v'+version,'','Stable software release. Developed by The Adekola Team.','',
    '## Changes','',...items.map(x=>'- '+x),'',
    'The list above is generated from source commit subjects. Review it for accuracy, remove implementation-only entries if appropriate, and describe any operator-visible changes before approving the release. The preparation source revision is '+base+'. The published tag and attached evidence identify the final release revision.','',
    '## Installation and updates','',
    'Use the [installation guide](../../README.md) for a dedicated Ubuntu VM or supported Debian container. Existing stable installations may review the available version in the update dialog and explicitly approve installation. Development installations follow their configured Git branch instead. Finish active provider operations before maintenance. Preserve controller encryption keys and keep a verified encrypted off-host backup.','',
    '## Validation and recovery','',
    'Publication requires successful automated application and installation checks, review of the recorded image and dependency scan results, and a human-reviewed acceptance record for the exact release revision. Review the attached evidence and [release policy](../release-policy.md) for the supported scope. Automated results do not replace validation of your own provider permissions, devices, backups, and recovery procedures. See the [security policy](../../SECURITY.md) for vulnerability reporting and operational responsibilities.',''
  ].join('\n');
}
export function rewriteVersion(file,version,lock=false){
  const data=JSON.parse(fs.readFileSync(file,'utf8'));
  if(lock&&!data.packages?.['']) throw Error('Missing lockfile root: '+file);
  data.version=version;
  if(lock)data.packages[''].version=version;
  const original=fs.readFileSync(file,'utf8');
  let output=JSON.stringify(data,null,2)+'\n';
  if(original.includes('\r\n'))output=output.replace(/\n/g,'\r\n');
  fs.writeFileSync(file,output);
}
function main(){
  const [operation,type='patch']=process.argv.slice(2);
  const root=git('rev-parse','--show-toplevel');process.chdir(root);
  const current=JSON.parse(fs.readFileSync('package.json','utf8')).version;
  const {tags,published}=inventory();
  if(operation==='verify'){assertNewVersion(current,tags);console.log(current);return;}
  if(!['plan','prepare'].includes(operation))throw Error('Usage: node deployment/release-manager.mjs plan|prepare [patch|minor|major], or verify');
  const latest=assertPreparationBase(current,published);
  const next=nextVersion(current,tags,type);
  if(operation==='plan'){console.log(next);return;}
  if(git('status','--porcelain'))throw Error('Use a clean checkout');
  const base=git('rev-parse',latest?'refs/tags/v'+latest+'^{commit}':'origin/stable');
  git('merge-base','--is-ancestor',base,'HEAD');
  const revision=git('rev-parse','HEAD');
  const subjects=lines(git('log','--no-merges','--format=%s',base+'..HEAD'));
  const notes=renderNotes(next,revision,subjects);
  const filename='docs/releases/v'+next+'.md';
  if(fs.existsSync(filename))throw Error('Release notes already exist');
  const manifests=['package.json','apps/api/package.json','apps/web/package.json'];
  const locks=['apps/api/package-lock.json','apps/web/package-lock.json'];
  for(const file of [...manifests,...locks]){
    const data=JSON.parse(fs.readFileSync(file,'utf8'));
    if(data.version!==current||locks.includes(file)&&data.packages?.['']?.version!==current)throw Error('Version mismatch: '+file);
  }
  const changelog=fs.readFileSync('CHANGELOG.md','utf8');
  if(!changelog.startsWith('# Changelog\n')||changelog.includes('## v'+next+'\n'))throw Error('Unexpected changelog state');
  for(const file of manifests)rewriteVersion(file,next);
  for(const file of locks)rewriteVersion(file,next,true);
  fs.writeFileSync(filename,notes,{flag:'wx'});
  fs.writeFileSync('CHANGELOG.md',changelog.replace('# Changelog\n','# Changelog\n\n## v'+next+'\n\nSee the [release notes](docs/releases/v'+next+'.md).\n'));
  console.log(next);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  try{main();}catch(error){console.error(error.message);process.exitCode=1;}
}
