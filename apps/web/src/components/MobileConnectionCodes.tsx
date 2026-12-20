import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { clusterBase } from '../cluster-context';
import { Card } from './UI';
import { addCertificateLinks } from './mobile-invitation';
export default function MobileConnectionCodes() {
  const [codes, setCodes] = useState<{ browser: string; mobile: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [profile, setProfile] = useState('');
  const [ca, setCa] = useState('');
  const [certificateError, setCertificateError] = useState('');
  const address = new URL(clusterBase + '/', window.location.origin).href;
  useEffect(() => {
    let alive = true;
    setCodes(null);
    setFailed(false);
    setCertificateError('');
    if (window.location.protocol !== 'https:') {
      setFailed(true);
      return;
    }
    let invitation: string;
    try {
      invitation = addCertificateLinks('iclusters://connect?server=' + encodeURIComponent(address), profile, ca);
    } catch {
      setCertificateError(
        'Use direct HTTPS links ending in .mobileconfig (Apple) or .crt / .cer (Android), with no credentials, query or fragment.',
      );
      return;
    }
    const options = { width: 320, margin: 3, errorCorrectionLevel: 'M' as const };
    Promise.all([QRCode.toDataURL(address, options), QRCode.toDataURL(invitation, options)])
      .then(([browser, mobile]) => {
        if (alive) setCodes({ browser, mobile });
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [address, profile, ca]);
  return (
    <Card>
      <h3>i-Clusters Mobile</h3>
      <p>
        <a href={address}>{address}</a>
      </p>
      <details className="mobile-certificate-links">
        <summary>Private controller certificate setup (optional)</summary>
        <p>
          Use only your administrator's verified public CA files on an HTTPS download site that the phone already
          trusts. Leave blank for publicly trusted controllers. These links will be included in the mobile QR code, not
          the browser QR code.
        </p>
        <label>
          Apple installation profile URL
          <input
            type="url"
            value={profile}
            onChange={e => setProfile(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            maxLength={2048}
            placeholder="https://pki.example.com/i-clusters.mobileconfig"
          />
        </label>
        <label>
          Android CA certificate URL
          <input
            type="url"
            value={ca}
            onChange={e => setCa(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            maxLength={2048}
            placeholder="https://pki.example.com/i-clusters-root.crt"
          />
        </label>
        <p>
          New-device trust cannot start from an untrusted HTTPS address. Compare the root SHA-256 fingerprint
          independently, then approve installation in device Settings.
        </p>
      </details>
      {codes ? (
        <div className="mobile-connection-codes">
          <figure>
            <img src={codes.browser} alt="QR code" width={180} height={180} />
            <figcaption>Browser</figcaption>
          </figure>
          <figure>
            <img
              src={codes.mobile}
              alt="i-Clusters Mobile connection QR code"
              width={profile.trim() || ca.trim() ? 240 : 180}
              height={profile.trim() || ca.trim() ? 240 : 180}
            />
            <figcaption>i-Clusters Mobile</figcaption>
          </figure>
        </div>
      ) : (
        <p role={certificateError ? 'alert' : undefined}>
          {certificateError || (failed ? 'Not available' : 'Loading')}
        </p>
      )}
    </Card>
  );
}
