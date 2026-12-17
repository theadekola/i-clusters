import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { clusterBase } from '../cluster-context';
import { Card } from './UI';
export default function MobileConnectionCodes() {
  const [codes, setCodes] = useState<{ browser: string; mobile: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const address = new URL(clusterBase + '/', window.location.origin).href;
  useEffect(() => {
    let alive = true;
    setCodes(null);
    setFailed(false);
    if (window.location.protocol !== 'https:') {
      setFailed(true);
      return;
    }
    const options = { width: 220, margin: 3, errorCorrectionLevel: 'M' as const };
    Promise.all([
      QRCode.toDataURL(address, options),
      QRCode.toDataURL('iclusters://connect?server=' + encodeURIComponent(address), options),
    ])
      .then(([browser, mobile]) => {
        if (alive) setCodes({ browser, mobile });
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [address]);
  return (
    <Card>
      <h3>i-Clusters Mobile</h3>
      <p>
        <a href={address}>{address}</a>
      </p>
      {codes ? (
        <div className="mobile-connection-codes">
          <figure>
            <img src={codes.browser} alt="QR code" width={180} height={180} />
            <figcaption>Browser</figcaption>
          </figure>
          <figure>
            <img src={codes.mobile} alt="QR code" width={180} height={180} />
            <figcaption>i-Clusters Mobile</figcaption>
          </figure>
        </div>
      ) : (
        <p>{failed ? 'Not available' : 'Loading'}</p>
      )}
    </Card>
  );
}
