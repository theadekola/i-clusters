"""Fixed SSH bootstrap, scoped to one verified Proxmox node. Input is never shell text."""
import re
import urllib.error
import ast,base64,fcntl,hashlib,hmac,json,os,pathlib,shutil,socket,ssl,subprocess,sys,tempfile,urllib.request,urllib.parse,zlib

def connector_installations(root):
    return [
        (name, [root/f'etc/{name}.json',root/f'usr/local/sbin/{name}.py',root/f'etc/systemd/system/{name}.service'])
        for name in ('iclusters-node-agent','homecloud-node-agent')
    ]

def inspect_existing(root):
    existing=[(name,files) for name,files in connector_installations(root) if any(p.exists() or p.is_symlink() for p in files)]
    if not existing: return None
    if len(existing)!=1: raise RuntimeError('already-installed')
    name,files=existing[0]
    if any(p.is_symlink() or not p.is_file() or p.resolve()!=p.absolute() or p.stat().st_size>4*1024*1024 or (root==pathlib.Path('/') and (p.stat().st_uid!=0 or p.stat().st_mode&0o022)) for p in files):
        raise RuntimeError('already-installed')
    try:
        config=json.loads(files[0].read_bytes())
        url=urllib.parse.urlsplit(config['url'])
        if config.get('kind','proxmox')!='proxmox' or not config.get('id') or not config.get('token') or url.scheme!='https' or not url.hostname or url.username or url.password or url.query or url.fragment:
            raise ValueError()
        if f'ExecStart=/usr/bin/python3 /usr/local/sbin/{name}.py' not in files[2].read_text().splitlines():
            raise ValueError()
        fingerprint=hashlib.sha256()
        for p in files:
            fingerprint.update(p.name.encode()+b'\0'+hashlib.sha256(p.read_bytes()).digest())
        return {'name':name,'files':files,'digest':fingerprint.hexdigest(),'controller':f'https://{url.netloc}'}
    except (OSError,ValueError,KeyError,TypeError):
        raise RuntimeError('already-installed')

def execute(payload,root=pathlib.Path('/'),run=subprocess.run,hostname=socket.gethostname,which=shutil.which,check_url=None):
    if os.geteuid()!=0: raise RuntimeError('root-required')
    docker=payload.get('kind')=='docker'
    actual=hostname().split('.')[0]
    if docker:
        identity=payload.get('identity',{})
        uuid=(root/'sys/class/dmi/id/product_uuid').read_text().strip().lower() if (root/'sys/class/dmi/id/product_uuid').exists() else ''
        macs=[p.read_text().strip().lower() for p in (root/'sys/class/net').glob('*/address')]
        if identity.get('uuid'):
            if uuid!=identity['uuid'].lower(): raise RuntimeError('wrong-guest')
        elif identity.get('standalone') is True and payload['node'].startswith('standalone:'):
            pass  # Both phases share the same authenticated, pinned SSH session.
        elif not set(identity.get('macs',[])).intersection(macs): raise RuntimeError('wrong-guest')
    elif actual!=payload['node']: raise RuntimeError('wrong-node')
    if docker and not which('systemctl'): raise RuntimeError('systemd-required')
    docker_commands=[]
    if docker:
        allow_setup=payload.get('installDocker') is True
        if not which('docker'):
            release=root/'etc/os-release'
            system=dict(line.split('=',1) for line in release.read_text().splitlines() if '=' in line) if release.exists() else {}
            if system.get('ID','').strip('"') not in ('debian','ubuntu') or not which('apt-get'): raise RuntimeError('docker-unsupported')
            if not allow_setup: raise RuntimeError('docker-missing')
            docker_commands=[['apt-get','update'],['apt-get','install','--no-remove','-y','docker.io'],['systemctl','start','docker']]
        else:
            try:
                engine=run(['docker','info','--format','{{json .}}'],capture_output=True,timeout=20)
            except (OSError,subprocess.TimeoutExpired) as error:
                raise RuntimeError('docker-unavailable') from error
            if engine.returncode:
                if not allow_setup: raise RuntimeError('docker-start')
                docker_commands=[['systemctl','start','docker']]
    if not docker and not all(which(command) for command in ['qm','pct','python3','systemctl']): raise RuntimeError('not-proxmox')
    url=urllib.parse.urlsplit(payload['url'])
    if url.scheme!='https' or not url.hostname or url.username or url.password or (url.path not in ('','/') and not re.fullmatch(r'/api/cluster-profiles/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}',url.path)) or url.query or url.fragment: raise RuntimeError('invalid-url')
    context=ssl.create_default_context(cadata=payload.get('ca') or None)
    if check_url: check_url(payload['url'],context)
    else:
        with urllib.request.urlopen(payload['url']+'/api/health',context=context,timeout=15) as response:
            if response.status!=200: raise RuntimeError('controller-unreachable')
    config=root/'etc/iclusters-node-agent.json';agent=root/'usr/local/sbin/iclusters-node-agent.py';unit=root/'etc/systemd/system/iclusters-node-agent.service'
    if payload.get('mode')=='resume-recovery' and not docker:
        if (root/'etc/homecloud-node-agent.json').exists() or (root/'etc/systemd/system/homecloud-node-agent.service').exists(): raise RuntimeError('already-installed')
        if any(p.is_symlink() or not p.is_file() for p in (config,agent,unit)): raise RuntimeError('already-installed')
        paired=json.loads(config.read_bytes())
        if paired.get('id')!=payload.get('id') or paired.get('url')!=payload['url'] or paired.get('kind')!='proxmox' or bool(paired.get('monitoringOnly'))!=bool(payload.get('monitoringOnly')) or not hmac.compare_digest(hashlib.sha256(str(paired.get('token','')).encode()).hexdigest(),payload.get('tokenHash','')): raise RuntimeError('already-installed')
        if hashlib.sha256(agent.read_bytes()).hexdigest()!=payload.get('revision'): raise RuntimeError('source-mismatch')
        if 'ExecStart=/usr/bin/python3 /usr/local/sbin/iclusters-node-agent.py' not in unit.read_text().splitlines(): raise RuntimeError('already-installed')
        if run(['systemctl','start','iclusters-node-agent.service'],capture_output=True,timeout=30).returncode: raise RuntimeError('service-failed')
        return {'installed':True}
    protected=[p for _,files in connector_installations(root) for p in files]
    replacement=payload.get('replaceDigest')
    if replacement and (docker or payload.get('resume') or not re.fullmatch(r'[a-f0-9]{64}',str(replacement))):
        raise RuntimeError('invalid-payload')
    if not payload.get('resume') and any(p.exists() or p.is_symlink() for p in protected):
        if not docker and payload['mode']=='probe':
            old=inspect_existing(root)
            return {'ready':False,'hostname':actual,'existing':{'digest':old['digest'],'controller':old['controller']}}
        if not replacement: raise RuntimeError('already-installed')
    if payload.get('resume') and any(p.exists() or p.is_symlink() for p in connector_installations(root)[1][1]):
        raise RuntimeError('already-installed')
    if payload['mode']=='probe': return {'ready':True,'hostname':actual}
    source=zlib.decompress(base64.b64decode(payload['source'],validate=True))
    if hashlib.sha256(source).hexdigest()!=payload['revision']: raise RuntimeError('source-mismatch')
    compile(ast.parse(source),str(agent),'exec')
    if not payload.get('id') or not payload.get('token'): raise RuntimeError('missing-pairing')
    text='''[Unit]
Description=i-Clusters Proxmox Docker bridge
After=network-online.target
Wants=network-online.target
[Service]
ExecStart=/usr/bin/python3 /usr/local/sbin/iclusters-node-agent.py
Restart=always
RestartSec=10
UMask=0077
[Install]
WantedBy=multi-user.target
'''
    if payload.get('monitoringOnly') is True and not docker:
        text=text.replace('[Service]\n','[Service]\nNoNewPrivileges=yes\nProtectHome=yes\nPrivateTmp=yes\nProtectKernelTunables=yes\nProtectKernelModules=yes\nProtectControlGroups=yes\nProtectKernelLogs=yes\nRestrictSUIDSGID=yes\nLockPersonality=yes\nRestrictRealtime=yes\nRestrictNamespaces=yes\nRestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK\n')
    lock=root/'run/iclusters-pairing.lock';lock.parent.mkdir(parents=True,exist_ok=True)
    with open(lock,'a') as handle:
        os.chmod(lock,0o600);fcntl.flock(handle,fcntl.LOCK_EX|fcntl.LOCK_NB)
        created=[]
        retired=None
        try:
            if replacement:
                old=inspect_existing(root)
                if not old or not hmac.compare_digest(old['digest'],replacement): raise RuntimeError('replacement-changed')
            else:
                old=None
                if not payload.get('resume') and any(p.exists() or p.is_symlink() for p in protected): raise RuntimeError('already-installed')
            files=[(agent,source,0o600),(config,json.dumps({k:payload[k] for k in ['url','id','token','kind','ca','monitoringOnly'] if k in payload}).encode(),0o600),(unit,text.encode(),0o644)]
            if payload.get('resume'):
                for path,content,_ in files:
                    if path.is_symlink() or (path.exists() and (not path.is_file() or path.read_bytes()!=content)):
                        raise RuntimeError('already-installed')
            if not docker and payload.get('installMonitoringTools') is True and not which('smartctl'):
                if not which('apt-get'): raise RuntimeError('monitoring-tools-unavailable')
                for command in [['apt-get','update'],['apt-get','install','--no-remove','-y','smartmontools']]:
                    if run(command,capture_output=True,timeout=180,env={**os.environ,'DEBIAN_FRONTEND':'noninteractive'}).returncode: raise RuntimeError('monitoring-tools-unavailable')
                if not which('smartctl'): raise RuntimeError('monitoring-tools-unavailable')
            if docker_commands:
                for command in docker_commands:
                    if run(command,capture_output=True,timeout=180,env={**os.environ,'DEBIAN_FRONTEND':'noninteractive'}).returncode:
                        raise RuntimeError('docker-unavailable')
                if run(['docker','info'],capture_output=True,timeout=20).returncode: raise RuntimeError('docker-unavailable')
            if old:
                # Back up all original files before stopping the exact connector service.
                backup_root=root/'var/backups'
                backup_root.mkdir(parents=True,exist_ok=True)
                backup=pathlib.Path(tempfile.mkdtemp(prefix='iclusters-retired-connector-',dir=backup_root))
                for path in old['files']:
                    shutil.copy2(path,backup/path.name)
                    os.chmod(backup/path.name,0o600)
                service=old['name']+'.service'
                active=run(['systemctl','is-active','--quiet',service],capture_output=True,timeout=30).returncode==0
                enabled=run(['systemctl','is-enabled','--quiet',service],capture_output=True,timeout=30).returncode==0
                retired=(old,backup,active,enabled)
                if run(['systemctl','disable','--now',service],capture_output=True,timeout=30).returncode:
                    raise RuntimeError('service-failed')
                # Recheck after the service stops in case an automatic update changed the files.
                stopped=inspect_existing(root)
                if not stopped or not hmac.compare_digest(stopped['digest'],replacement):
                    raise RuntimeError('replacement-changed')
                for path in old['files']: path.unlink()
            for path,content,mode in files:
                if payload.get('resume') and path.exists(): continue
                path.parent.mkdir(parents=True,exist_ok=True)
                fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,mode);created.append(path)
                with os.fdopen(fd,'wb') as file: file.write(content);file.flush();os.fsync(file.fileno())
                os.chmod(path,mode)
            for command in [['systemctl','daemon-reload'],['systemctl','enable','--now','iclusters-node-agent.service']]:
                if run(command,capture_output=True,timeout=30).returncode: raise RuntimeError('service-failed')
            return {'installed':True}
        except Exception:
            if unit in created:
                try: run(['systemctl','disable','--now','iclusters-node-agent.service'],capture_output=True,timeout=30)
                except Exception: pass
            for path in reversed(created): path.unlink(missing_ok=True)
            try: run(['systemctl','daemon-reload'],capture_output=True,timeout=30)
            except Exception: pass
            if retired:
                old,backup,active,enabled=retired
                try:
                    for path in old['files']:
                        if not path.exists() and not path.is_symlink():
                            with open(path,'xb') as file: file.write((backup/path.name).read_bytes())
                            os.chmod(path,0o644 if path.suffix=='.service' else 0o600)
                    service=old['name']+'.service'
                    commands=[['systemctl','daemon-reload']]
                    if enabled: commands.append(['systemctl','enable',service])
                    if active: commands.append(['systemctl','start',service])
                    for command in commands:
                        if run(command,capture_output=True,timeout=30).returncode: raise RuntimeError()
                except Exception:
                    raise RuntimeError('replacement-rollback-failed')
            raise

def read_payload(stream):
    # sudo may consume the password line, or leave it when NOPASSWD applies.
    # The fixed marker makes both cases unambiguous without treating input as code.
    line=stream.readline().rstrip('\r\n')
    if line!='ICLUSTERS_PAIRING_V1': line=stream.readline().rstrip('\r\n')
    if line!='ICLUSTERS_PAIRING_V1': raise RuntimeError('invalid-payload')
    return json.load(stream)

if __name__=='__main__':
    try: print(json.dumps(execute(read_payload(sys.stdin))))
    except Exception as error:
        reason=str(error)
        if isinstance(error,ssl.SSLError) or isinstance(getattr(error,'reason',None),ssl.SSLError): reason='controller-tls'
        elif isinstance(error,(urllib.error.URLError,TimeoutError,ConnectionError)): reason='controller-network'
        allowed=['controller-tls','controller-network','docker-start','systemd-required','docker-unsupported','invalid-payload','wrong-guest','docker-missing','docker-unavailable','root-required','wrong-node','not-proxmox','invalid-url','already-installed','replacement-changed','replacement-rollback-failed','source-mismatch','monitoring-tools-unavailable','missing-pairing','service-failed','controller-unreachable']
        print(json.dumps({'error':reason if reason in allowed else 'bootstrap-failed'}));sys.exit(1)
