#!/usr/bin/env python3
"""Opt-in DNS-SD advertisement on a controller host; never advertises credentials."""
import os
import re
import subprocess
import sys
import tempfile
import urllib.parse
import xml.etree.ElementTree as ET
from pathlib import Path

SERVICE = Path('/etc/avahi/services/iclusters-mobile.service')

def service_xml(origin):
    url = urllib.parse.urlsplit(origin)
    if url.scheme != 'https' or not url.hostname or url.username or url.password or url.query or url.fragment:
        raise ValueError('The configured dashboard must use a trusted HTTPS origin.')
    port = url.port or 443
    group = ET.Element('service-group')
    ET.SubElement(group, 'name', {'replace-wildcards': 'yes'}).text = 'i-Clusters on %h'
    service = ET.SubElement(group, 'service')
    ET.SubElement(service, 'type').text = '_iclusters._tcp'
    ET.SubElement(service, 'port').text = str(port)
    ET.SubElement(service, 'txt-record').text = 'protocol=1'
    ET.SubElement(service, 'txt-record').text = 'tls=https'
    return b'<?xml version="1.0" standalone="no"?>\n<!DOCTYPE service-group SYSTEM "avahi-service.dtd">\n' + ET.tostring(group, encoding='utf-8') + b'\n'

def main():
    if os.geteuid() != 0:
        raise SystemExit('Run this command with sudo.')
    action = sys.argv[1] if len(sys.argv) == 2 else 'status'
    if action == 'status':
        print('i-Clusters discovery advertisement: ' + ('configured' if SERVICE.is_file() else 'disabled'))
        return
    if action not in ('enable', 'disable'):
        raise SystemExit('Usage: sudo iclusters discovery [enable|disable|status]')
    if not SERVICE.parent.is_dir() or not Path('/usr/sbin/avahi-daemon').exists():
        raise SystemExit('Install avahi-daemon on the controller host before enabling discovery.')
    if action == 'enable':
        origin = subprocess.check_output(['python3', 'deployment/browser_origin.py'], text=True).strip()
        data = service_xml(origin)
        with tempfile.NamedTemporaryFile(dir=SERVICE.parent, prefix='.iclusters-', delete=False) as f:
            tmp = Path(f.name)
            f.write(data)
        try:
            tmp.chmod(0o644)
            tmp.replace(SERVICE)
        finally:
            tmp.unlink(missing_ok=True)
        subprocess.run(['systemctl', 'start', 'avahi-daemon'], check=True)
    else:
        SERVICE.unlink(missing_ok=True)
    print('i-Clusters discovery advertisement: ' + ('configured' if SERVICE.is_file() else 'disabled'))

if __name__ == '__main__':
    main()
