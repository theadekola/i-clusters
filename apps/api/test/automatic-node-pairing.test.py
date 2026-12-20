import importlib.util,pathlib,tempfile,json,hashlib,zlib,base64,types,stat
path=pathlib.Path(__file__).resolve().parents[1]/'src/agent-assets/pair-node-ssh.py'
spec=importlib.util.spec_from_file_location('pairing_bootstrap',path);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
module.os.geteuid=lambda:0
source=b'VERSION=9\nprint("fixture")\n'
payload={'mode':'install','node':'node01','url':'https://controller.test:6002','ca':'','id':'node-id','token':'secret-node-token','kind':'proxmox','source':base64.b64encode(zlib.compress(source)).decode(),'revision':hashlib.sha256(source).hexdigest()}
def test(root,body=payload,fail=False):
 calls=[]
 def run(command,**kwargs):
  calls.append(command);return types.SimpleNamespace(returncode=1 if fail and command[1:]==['enable','--now','iclusters-node-agent.service'] else 0)
 def check(url,context): assert context.check_hostname and context.verify_mode==2
 return module.execute(body,root=root,run=run,hostname=lambda:'node01',which=lambda c:'/usr/bin/'+c,check_url=check),calls
with tempfile.TemporaryDirectory() as temp:
 root=pathlib.Path(temp)
 try: test(root,{**payload,'node':'wrong'})
 except RuntimeError as e: assert str(e)=='wrong-node'
 else: raise AssertionError('wrong node accepted')
 assert not (root/'etc').exists()
 result,calls=test(root,{**payload,'mode':'probe'});assert result['ready'] and not (root/'etc').exists()
 result,calls=test(root);assert result['installed'];config=root/'etc/iclusters-node-agent.json';assert json.loads(config.read_text())['token']=='secret-node-token';assert stat.S_IMODE(config.stat().st_mode)==0o600;assert (root/'usr/local/sbin/iclusters-node-agent.py').read_bytes()==source
 assert all(c[0]=='systemctl' for c in calls)
 try: test(root)
 except RuntimeError as e: assert str(e)=='already-installed'
 else: raise AssertionError('overwrote existing connector')
with tempfile.TemporaryDirectory() as temp:
 root=pathlib.Path(temp)
 try: test(root,fail=True)
 except RuntimeError as e: assert str(e)=='service-failed'
 else: raise AssertionError('failed service accepted')
 assert not (root/'etc/iclusters-node-agent.json').exists();assert not (root/'usr/local/sbin/iclusters-node-agent.py').exists()
print('Remote bootstrap fixture passed')
with tempfile.TemporaryDirectory() as temp:
 root=pathlib.Path(temp);dmi=root/'sys/class/dmi/id';dmi.mkdir(parents=True);(dmi/'product_uuid').write_text('guest-uuid')
 docker={**payload,'kind':'docker','node':'node01:qemu/100','identity':{'uuid':'guest-uuid'}}
 result,calls=test(root,docker);assert result['installed'];assert any(c[0]=='docker' for c in calls);assert json.loads((root/'etc/iclusters-node-agent.json').read_text())['kind']=='docker'
with tempfile.TemporaryDirectory() as temp:
 try:test(pathlib.Path(temp),{**payload,'kind':'docker','identity':{'uuid':'wrong'}})
 except RuntimeError as e:assert str(e)=='wrong-guest'
 else:raise AssertionError('Wrong Docker guest accepted')

import io
for prefix in ['', 'sudo-password\n']:
    assert module.read_payload(io.StringIO(prefix+'ICLUSTERS_PAIRING_V1\n'+json.dumps({'mode':'probe'})))=={'mode':'probe'}
try: module.read_payload(io.StringIO('bad\nnot-a-marker\n{}'))
except RuntimeError as e: assert str(e)=='invalid-payload'
else: raise AssertionError('Invalid framing accepted')

with tempfile.TemporaryDirectory() as temp:
 root=pathlib.Path(temp)
 dmi=root/'sys/class/dmi/id';dmi.mkdir(parents=True);(dmi/'product_uuid').write_text('guest-uuid')
 guest={**payload,'mode':'probe','kind':'docker','identity':{'uuid':'guest-uuid'}}
 def timeout(*args,**kwargs): raise module.subprocess.TimeoutExpired('docker info',20)
 for expected,available,run in [
     ('docker-unsupported',False,lambda *args,**kwargs: (_ for _ in ()).throw(AssertionError('ran a missing CLI'))),
     ('docker-start',True,lambda *args,**kwargs: types.SimpleNamespace(returncode=1)),
     ('docker-unavailable',True,timeout)]:
  try: module.execute(guest,root=root,which=lambda command:available or command=='systemctl',run=run)
  except RuntimeError as error: assert str(error)==expected
  else: raise AssertionError('Ineligible guest passed Docker preflight')
  assert not (root/'etc').exists()

with tempfile.TemporaryDirectory() as temp:
 root=pathlib.Path(temp)
 (root/'etc').mkdir()
 (root/'etc/os-release').write_text('ID=ubuntu\n')
 calls=[]
 def run(command,**kwargs):
  calls.append(command)
  return types.SimpleNamespace(returncode=0)
 external={**payload,'node':'standalone:lab.example','kind':'docker','identity':{'standalone':True},'installDocker':True}
 options=dict(root=root,run=run,which=lambda name:name!='docker',check_url=lambda *_:None,hostname=lambda:'lab')
 assert module.execute({**external,'mode':'probe'},**options)['ready'] and not calls
 assert module.execute(external,**options)['installed']
 assert ['apt-get','install','--no-remove','-y','docker.io'] in calls
 assert calls.index(['systemctl','start','docker'])<calls.index(['docker','info'])

with tempfile.TemporaryDirectory() as temp:
 root=pathlib.Path(temp)
 test(root)
 unit=root/'etc/systemd/system/iclusters-node-agent.service'
 unit.unlink()
 assert test(root,{**payload,'resume':True})[0]['installed'] and unit.exists()
 try: test(root,{**payload,'resume':True,'token':'unrelated'})
 except RuntimeError as error: assert str(error)=='already-installed'
 else: raise AssertionError('accepted unrelated connector credentials')

with tempfile.TemporaryDirectory() as temp:
 root=pathlib.Path(temp)
 standalone={**payload,'mode':'probe','kind':'docker','node':'standalone:lab','identity':{'standalone':True}}
 for tools,reason in [({'python3'},'systemd-required'),({'python3','systemctl','apt-get'},'docker-missing')]:
  (root/'etc').mkdir(exist_ok=True)
  (root/'etc/os-release').write_text('ID=debian\n')
  try: module.execute(standalone,root=root,which=tools.__contains__)
  except RuntimeError as error: assert str(error)==reason
  else: raise AssertionError('missing Docker prerequisite was accepted')

# Only a complete, identified old installation can be retired, and only with
# the matching inspection digest. Simulated systemd failures restore the old files.
for name in ('iclusters-node-agent','homecloud-node-agent'):
 with tempfile.TemporaryDirectory() as temp:
  root=pathlib.Path(temp)
  test(root,{**payload,'url':'https://old-controller.test:6002'})
  current='iclusters-node-agent'
  if name!=current:
   for directory,extension in [('etc','.json'),('usr/local/sbin','.py'),('etc/systemd/system','.service')]:
    old=root/directory/(current+extension);new=root/directory/(name+extension);old.rename(new)
    if extension=='.service':new.write_text(new.read_text().replace(current,name))
  oldfiles=[root/'etc'/(name+'.json'),root/'usr/local/sbin'/(name+'.py'),root/'etc/systemd/system'/(name+'.service')]
  original=[p.read_bytes() for p in oldfiles]
  probe,calls=test(root,{**payload,'mode':'probe'})
  assert probe['existing']['controller']=='https://old-controller.test:6002' and not calls
  assert 'secret-node-token' not in json.dumps(probe)
  try: test(root)
  except RuntimeError as e: assert str(e)=='already-installed'
  else: raise AssertionError('unapproved replacement')
  for digest in ('0'*64,probe['existing']['digest']):
   try: test(root,{**payload,'replaceDigest':digest},fail=True)
   except RuntimeError as e: assert str(e)==('replacement-changed' if digest=='0'*64 else 'service-failed')
   else: raise AssertionError('replacement failure not surfaced')
   assert [p.read_bytes() for p in oldfiles]==original
  result,calls=test(root,{**payload,'replaceDigest':probe['existing']['digest']})
  assert result['installed'] and ['systemctl','disable','--now',name+'.service'] in calls
  assert all(c[0]=='systemctl' for c in calls)
  config=root/'etc/iclusters-node-agent.json'
  assert json.loads(config.read_text())['url']==payload['url']
  backups=list((root/'var/backups').glob('iclusters-retired-connector-*'))
  assert backups and all(stat.S_IMODE(b.stat().st_mode)==0o700 for b in backups)
  assert all((b/(name+'.json')).read_bytes()==original[0] for b in backups)
with tempfile.TemporaryDirectory() as temp:
 root=pathlib.Path(temp);test(root)
 config=root/'etc/iclusters-node-agent.json';config.unlink();config.symlink_to('/etc/passwd')
 try:test(root,{**payload,'mode':'probe'})
 except RuntimeError as e:assert str(e)=='already-installed'
 else:raise AssertionError('unsafe connector path accepted')
