// No certificate trust is modified in the browser. Only the exact same-origin public root is downloaded.
const el = id => document.getElementById(id);
const normalize = value => value.replace(/[:\s]/g, '').toUpperCase();
let root = null, fingerprint = '';
el('origin').textContent = location.origin;
const update = () => {el('download').disabled = !root || !/^[A-F0-9]{64}$/.test(normalize(el('expected').value)) || normalize(el('expected').value) !== fingerprint;};
el('expected').addEventListener('input', update);
el('check').addEventListener('click', async () => {
  root = null; fingerprint = ''; update(); el('fingerprint').textContent = 'Not checked'; el('check').disabled = true;
  try {
    if (location.protocol !== 'https:' || !globalThis.crypto?.subtle) throw Error('Trusted HTTPS is required.');
    const response = await fetch('/local-ca.crt', {cache:'no-store',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(10000)});
    if (!response.ok || new URL(response.url).origin !== location.origin) throw Error('No public root returned.');
    const pem = await response.text();
    const match = /^-----BEGIN CERTIFICATE-----\s+([A-Za-z0-9+/=\r\n]+)\s+-----END CERTIFICATE-----\s*$/.exec(pem);
    if (pem.length > 16384 || !match) throw Error('No single public certificate returned.');
    const der = Uint8Array.from(atob(match[1].replace(/\s/g,'')), ch => ch.charCodeAt(0));
    fingerprint = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',der)), n => n.toString(16).padStart(2,'0')).join('').toUpperCase();
    root = pem;
    el('fingerprint').textContent = fingerprint.match(/../g).join(':');
    el('status').textContent = 'Public certificate received. Compare the fingerprint with your independently obtained value before downloading.';
  } catch {
    el('status').textContent = 'No private root could be confirmed. If your HTTPS uses a public CA, nothing needs installing. Otherwise contact your controller administrator using a trusted channel.';
  } finally {el('check').disabled = false;update();}
});
el('download').addEventListener('click', () => {
  update(); if(el('download').disabled) return;
  const url = URL.createObjectURL(new Blob([root],{type:'application/x-x509-ca-cert'}));
  const a = document.createElement('a'); a.href=url; a.download='i-clusters-root.crt'; a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
});
