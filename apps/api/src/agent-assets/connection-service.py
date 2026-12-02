"""Fixed, pairing-bound connection diagnostics and service starts over SSH."""
import ast,base64,hashlib,hmac,json,os,pathlib,re,subprocess,sys,time
ACTIONS=('connector-check','connector-start','docker-check','docker-start','monitoring-tools','sensor-drivers')

class MonitoringInstallError(RuntimeError):
    def __init__(self,code,stage):
        super().__init__('Monitoring package installation could not be verified. Check package-manager status before retrying.' if code=='PACKAGE_VERIFY_FAILED' else 'Monitoring package operation failed')
        self.code=code;self.stage=stage

# Compatibility reads keep existing paired connectors usable through the rename.
def connector_path(root,relative):
    canonical=root/relative
    legacy=root/relative.replace('iclusters','homecloud')
    return canonical if canonical.exists() or not legacy.exists() else legacy

def connector_unit(root):
    return 'iclusters-node-agent.service' if (root/'etc/iclusters-node-agent.json').exists() or not (root/'etc/homecloud-node-agent.json').exists() else 'homecloud-node-agent.service'


def package_failure(text):
    text=text.lower()
    for code,patterns in (
        ('PACKAGE_REPOSITORY_AUTH',('401 unauthorized','403 forbidden','authentication failed')),
        ('PACKAGE_MANAGER_LOCKED',('could not get lock','unable to acquire','held by process')),
        ('PACKAGE_DNS_FAILED',('temporary failure resolving','could not resolve','name or service not known')),
        ('PACKAGE_DISK_FULL',('no space left on device',)),
        ('PACKAGE_MANAGER_REPAIR',('dpkg was interrupted','unmet dependencies','dependency problems','dpkg returned an error code')),
        ('PACKAGE_REPOSITORY_INVALID',('does not have a release file','is not signed','no_pubkey','expired','certificate verification failed')),
        ('PACKAGE_NETWORK_FAILED',('could not connect','connection timed out','network is unreachable','failed to fetch','some index files failed')),
    ):
        if any(pattern in text for pattern in patterns):return code
    return 'PACKAGE_COMMAND_FAILED'

def execute(args,timeout=40,input=None):
    package=args[0]=='apt-get'
    stage='package-index' if package and args[1]=='update' else 'package-install'
    try:result=subprocess.run(args,capture_output=True,text=True,timeout=timeout,input=input,env={**os.environ,**({'DEBIAN_FRONTEND':'noninteractive'} if package else {})})
    except subprocess.TimeoutExpired:
        if package:raise MonitoringInstallError('PACKAGE_TIMEOUT',stage)
        raise RuntimeError('The service action timed out. Recheck its status before retrying.')
    except FileNotFoundError:
        if package:raise MonitoringInstallError('PACKAGE_MANAGER_MISSING',stage)
        raise RuntimeError('The required service command is unavailable on this host')
    if package:
        diagnostic=(result.stderr or '')+'\n'+(result.stdout or '')
        # apt-get update may exit zero while retaining failed old indexes.
        incomplete=args[1]=='update' and any(p in diagnostic.lower() for p in ('failed to fetch','some index files failed'))
        if result.returncode or incomplete:raise MonitoringInstallError(package_failure(diagnostic),stage)
    elif result.returncode:raise RuntimeError('The service action failed. Check service installation, privileges and guest access, then recheck its status.')
    if len(result.stdout)>131072:raise RuntimeError('Diagnostic response exceeded the supported size')
    return result.stdout

def guest_run(target,script,run=execute):
    if target=='node': return run(['/bin/sh','-c',script])
    kind,vmid=target.split('/')
    if kind=='lxc': return run(['pct','exec',vmid,'--','/bin/sh','-c',script])
    result=json.loads(run(['qm','guest','exec',vmid,'--synchronous','1','--timeout','35','--pass-stdin','1','--','/bin/sh'],input=script))
    if not result.get('exited') or result.get('exitcode')!=0 or result.get('out-truncated'): raise RuntimeError('VM guest access failed. Check that the VM and QEMU Guest Agent are running and guest execution is permitted.')
    return result.get('out-data','')

def service_script(unit,start=False,docker=False):
    script='set -eu\n'
    if start:
        script+='test "$(systemctl show '+unit+' -p LoadState --value)" = loaded || exit 12\n'
        script+='if ! systemctl is-active --quiet '+unit+'; then timeout 30 systemctl start '+unit+'; fi\n'
        script+='systemctl is-active --quiet '+unit+' || exit 13\n'
    script+='systemctl show '+unit+' --property=LoadState,ActiveState,SubState,Result --no-pager\n'
    if docker:
        script+="printf '\\n__VERSION__\\n'\ndocker version --format '{{.Server.Version}}' 2>/dev/null || true\n"
        script+="printf '\\n__CONTAINERS__\\n'\nif docker ps -a --format '{{.State}}' 2>/dev/null; then printf '__CONTAINERS_OK__\\n'; fi\n"
        script+="printf '\\n__STATS__\\n'\ndocker stats --no-stream --format '{{.CPUPerc}}|{{.MemUsage}}' 2>/dev/null | head -n 20 || true\n"
    return script

def service_reading(text):
    fields={}
    for line in text.splitlines():
        key,sep,value=line.partition('=')
        if sep and key in ('LoadState','ActiveState','SubState','Result') and re.fullmatch(r'[a-zA-Z0-9_.-]{1,80}',value): fields[key]=value
    if not fields.get('LoadState') or not fields.get('ActiveState'): raise RuntimeError('The host did not return a valid service status')
    return fields

def diagnose(payload,root=pathlib.Path('/'),run=execute):
    action=payload.get('action');target=payload.get('target')
    if action not in ACTIONS or not isinstance(target,str) or not re.fullmatch(r'node|(?:qemu|lxc)/[0-9]+',target): raise RuntimeError('Unsupported connection action or target')
    if (action.startswith('connector-') or action in ('monitoring-tools','sensor-drivers')) and target!='node': raise RuntimeError('Connector actions must target the paired host')
    if os.geteuid()!=0: raise RuntimeError('Root or sudo access is required')
    config=connector_path(root,'etc/iclusters-node-agent.json')
    if config.is_symlink() or not config.is_file(): raise RuntimeError('Existing standard connector installation required')
    original=config.read_bytes();paired=json.loads(original)
    if paired.get('id')!=payload.get('id') or not hmac.compare_digest(hashlib.sha256(str(paired.get('token','')).encode()).hexdigest(),payload.get('tokenHash','')): raise RuntimeError('This SSH host is not the selected paired connector')
    if paired.get('kind','proxmox')=='docker' and target!='node': raise RuntimeError('Standalone connector cannot access Proxmox guests')
    starting=action.endswith('-start');docker=action.startswith('docker-');unit='docker.service' if docker else connector_unit(root)
    if config.read_bytes()!=original: raise RuntimeError('Pairing changed; no action was performed')
    if action=='sensor-drivers':
        if paired.get('kind','proxmox')!='proxmox': raise RuntimeError('Unsupported connection action or target')
        cpu=(root/'proc/cpuinfo').read_text()
        vendor=re.search(r'^vendor_id\s*:\s*(\w+)',cpu,re.M)
        driver={'GenuineIntel':'coretemp','AuthenticAMD':'k10temp'}.get(vendor.group(1) if vendor else '')
        if not driver:raise RuntimeError('No supported CPU sensor driver was detected.')
        def reporting():
            for chip in (root/'sys/class/hwmon').glob('hwmon*'):
                try:
                    if (chip/'name').read_text().strip()==driver and any(chip.glob('temp*_input')):return True
                except OSError:pass
            return False
        if not reporting():
            run(['modinfo',driver],timeout=10)
            run(['modprobe',driver],timeout=20)
        if not reporting():raise RuntimeError('CPU sensor driver loaded but no temperature readings are exposed.')
        return {'action':action,'target':'node','installed':True,'message':'CPU sensor driver verified for the current boot. No persistent boot configuration was changed.'}
    if action=='monitoring-tools':
        packages=('smartmontools','nut-client')
        def installed():
            try:output=run(['dpkg-query','-W','-f=${Package} ${Status}\n',*packages],timeout=10)
            except RuntimeError:return False
            return all(package+' install ok installed' in output.splitlines() for package in packages)
        if installed():return {'action':action,'target':'node','installed':True,'message':'Monitoring tools are already installed and package status verified. No package changes were required.'}
        run(['apt-get','update'],timeout=120)
        run(['apt-get','install','--no-remove','-y','smartmontools','nut-client'],timeout=180)
        if not installed():raise MonitoringInstallError('PACKAGE_VERIFY_FAILED','package-verification')
        return {'action':action,'target':'node','installed':True,'message':'Monitoring tools installed and package status verified. Measurements refresh within one minute. UPS readings require an existing local NUT server; no UPS shutdown policy was changed.'}
    output=guest_run(target,service_script(unit,starting,docker),run)
    parts=output.split('\n__VERSION__\n',1);service=service_reading(parts[0]);result={'action':action,'target':target,'service':service,'active':service['ActiveState']=='active'}
    if docker:
        sections=parts[1].split('\n__CONTAINERS__\n',1) if len(parts)>1 else []
        version=sections[0].strip() if sections else ''
        rest=sections[1].split('\n__STATS__\n',1) if len(sections)>1 else []
        states=[s for s in (rest[0].splitlines() if rest else []) if s in ('created','running','paused','restarting','removing','exited','dead')]
        result['docker']={'ready':bool(re.fullmatch(r'[0-9][A-Za-z0-9_.+-]{0,79}',version)),'version':version if re.fullmatch(r'[0-9][A-Za-z0-9_.+-]{0,79}',version) else None,'containers':{state:states.count(state) for state in sorted(set(states))},'total':len(states) if rest and '__CONTAINERS_OK__' in rest[0].splitlines() else None,'statistics':[line for line in (rest[1].splitlines() if len(rest)>1 else []) if re.fullmatch(r'[0-9.]+%\|[0-9. A-Za-z/]+',line)][:20]}
        if starting and not result['docker']['ready']: raise RuntimeError('Docker service is active but its Engine is not ready. Recheck Docker status before retrying.')
    else:
        agent=connector_path(root,'usr/local/sbin/iclusters-node-agent.py')
        if agent.is_file() and not agent.is_symlink():
            source=agent.read_bytes()
            if len(source)<2000000:
                tree=ast.parse(source)
                result['version']=next((n.value.value for n in tree.body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='VERSION' for t in n.targets) and isinstance(n.value,ast.Constant) and isinstance(n.value.value,int)),None)
        # Return bounded, redacted service logs only. Never return pairing configuration.
        try:
            raw=run(['journalctl','-u',unit,'-n','20','--no-pager','-o','json'],timeout=10)
            lines=[]
            for line in raw.splitlines()[-20:]:
                entry=json.loads(line);message=str(entry.get('MESSAGE',''))
                for secret in (paired.get('token'),paired.get('url')):
                    if secret: message=message.replace(str(secret),'[redacted]')
                message=re.sub(r'(?i)((?:password|token|secret|authorization|api[ _-]?key)\s*[:=]\s*)[^\r\n]+',r'\1[redacted]',message)
                message=re.sub(r'(?i)(bearer\s+)[^\s,;]+',r'\1[redacted]',message)
                message=re.sub(r'https?://\S+','[endpoint]',message)
                lines.append({'time':str(entry.get('__REALTIME_TIMESTAMP',''))[:20],'message':message[:300]})
            result['logs']=lines
        except Exception: result['logsUnavailable']=True
    if starting and not result['active']: raise RuntimeError('Service start was not verified. Recheck the service status.')
    result['message']=('Docker service is active and Engine verified.' if docker else 'Connector service active state verified.') if starting else ('Docker diagnostics completed.' if docker else 'Connector diagnostics completed.')
    return result

if __name__=='__main__':
    try: print(json.dumps(diagnose(json.loads(base64.b64decode(sys.argv[1],validate=True)))))
    except Exception as error:
        print(json.dumps({'error':str(error) if isinstance(error,RuntimeError) else 'Connection action failed. Check host access, service installation and the selected target.',**({'code':error.code,'stage':error.stage} if isinstance(error,MonitoringInstallError) else {})}));sys.exit(1)
