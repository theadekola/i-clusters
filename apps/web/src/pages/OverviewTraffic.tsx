import { useEffect, useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { api } from '../api';
import { clusterId } from '../cluster-context';

type Sample = { time: number; netin: number; netout: number };
// Only add rates for matching timestamps with both directions on every node.
export function trafficSeries(histories: Sample[][]) {
  const maps = histories.map(
    rows =>
      new Map(
        rows
          .filter(r => Number.isFinite(r.time) && [r.netin, r.netout].every(v => Number.isFinite(v) && v >= 0))
          .map(r => [r.time, r]),
      ),
  );
  if (!maps.length) return [];
  return [...maps[0].keys()]
    .filter(time => maps.every(m => m.has(time)))
    .sort((a, b) => a - b)
    .slice(-72)
    .map(time => ({
      time,
      rx: maps.reduce((s, m) => s + m.get(time)!.netin, 0) / 125000,
      tx: maps.reduce((s, m) => s + m.get(time)!.netout, 0) / 125000,
    }));
}
export default function OverviewTraffic({ names }: { names: string[] }) {
  const scope = JSON.stringify(names);
  return <Traffic key={clusterId + scope} scope={scope} />;
}
function Traffic({ scope }: { scope: string }) {
  const [rows, setRows] = useState<ReturnType<typeof trafficSeries> | null>(null);
  useEffect(() => {
    const nodes: string[] = JSON.parse(scope);
    const controller = new AbortController();
    let timer: number;
    const load = async () => {
      if (!document.hidden) {
        const histories: Sample[][] = [];
        try {
          // Bound concurrent controller requests, including on large clusters.
          for (let i = 0; i < nodes.length; i += 3) {
            const batch = await Promise.all(
              nodes.slice(i, i + 3).map(async name => {
                const result = await api('/proxmox/network/' + encodeURIComponent(name) + '?timeframe=day', {
                  signal: controller.signal,
                });
                return result.node === name && Array.isArray(result.history) ? result.history : [];
              }),
            );
            histories.push(...batch);
            if (batch.some(h => !h.length)) break;
          }
          if (!controller.signal.aborted) setRows(trafficSeries(histories));
        } catch {
          if (!controller.signal.aborted) setRows([]);
        }
      }
      if (!controller.signal.aborted) timer = window.setTimeout(load, 300000);
    };
    void load();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [scope]);
  const end = rows?.at(-1);
  const peak = Math.max(1, ...(rows || []).flatMap(p => [p.rx, p.tx]));
  const time = (v: number) => new Date(v * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return (
    <section className="dash-panel dash-traffic">
      <header>
        <h2>
          <TrendingUp />
          Network Traffic
        </h2>
        {end && (
          <small>
            <b>Download</b> {end.rx.toFixed(2)} Mbps　<b>Upload</b> {end.tx.toFixed(2)} Mbps
          </small>
        )}
      </header>
      {rows && rows.length > 1 && end ? (
        <div className="dash-plot">
          <svg viewBox="0 0 500 80" preserveAspectRatio="none" aria-label="Network Traffic" role="img">
            {[0, 1, 2, 3].map(i => (
              <path key={i} d={'M0 ' + (5 + 24 * i) + 'h500'} stroke="var(--theme-border)" />
            ))}
            {(['rx', 'tx'] as const).map((key, i) => {
              const points = rows
                .map(p =>
                  [(500 * (p.time - rows[0].time)) / (end.time - rows[0].time), 77 - (72 * p[key]) / peak].join(','),
                )
                .join(' ');
              const color = i ? 'var(--dash-accent)' : 'var(--dash-green)';
              return (
                <g key={key}>
                  <polygon fill={color} opacity=".09" points={'0,77 ' + points + ' 500,77'} />
                  <polyline
                    points={points}
                    fill="none"
                    stroke={color}
                    strokeWidth="2"
                    vectorEffect="non-scaling-stroke"
                  />
                </g>
              );
            })}
          </svg>
          <small>
            {time(rows[0].time)}
            <span>{time(rows[Math.floor(rows.length / 2)].time)}</span>
            {time(end.time)}
          </small>
        </div>
      ) : (
        <p>{rows === null ? 'Loading…' : end ? time(end.time) : 'No traffic samples available.'}</p>
      )}
    </section>
  );
}
