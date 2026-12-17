import { useSearchParams } from 'react-router-dom';
import RefreshButton from '../components/RefreshButton';
import ReportLoading from '../components/ReportLoading';
import PageIcon from '../components/PageIcon';
import { useEffect, useState } from 'react';
import { AreaChart, Area, ResponsiveContainer, XAxis, YAxis, Tooltip, Legend } from 'recharts';
import { ArrowDownUp, Download, Upload, RefreshCw } from 'lucide-react';
import { useApi, useResourceRefresh, refreshResources } from '../hooks';
import { Card, Stat } from '../components/UI';
const rate = (v: any) =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? `${(v / 125000).toFixed(2)} Mbps` : 'Unavailable';
export default function NetworkTraffic({ navigation }: { navigation?: import('react').ReactNode }) {
  const reports = useResourceRefresh(['/proxmox/network']);
  const inventory = useApi<any>('/proxmox/network', null),
    nodes = inventory.data?.nodes || [];
  const [params] = useSearchParams();
  const [node, setNode] = useState(params.get('node') || ''),
    [period, setPeriod] = useState('day');
  useEffect(() => {
    if (nodes.length && !nodes.some((n: any) => n.node === node))
      setNode(nodes.find((n: any) => n.status === 'online')?.node || nodes[0]?.node || '');
  }, [nodes, node]);
  return (
    <section className="network-traffic">
      <div className="network-panel-head">
        <div>
          <h2>
            <PageIcon name="network" className="page-title-icon" />
            Traffic Analysis
          </h2>
          <p className="muted small">Measured network throughput across a selected Proxmox node.</p>
        </div>
        <div className="header-actions">
          <select aria-label="Traffic node" value={node} onChange={e => setNode(e.target.value)}>
            <option value="">Select Node</option>
            {nodes.map((n: any) => (
              <option key={n.node}>{n.node}</option>
            ))}
          </select>
          <select aria-label="Traffic time range" value={period} onChange={e => setPeriod(e.target.value)}>
            {[
              ['hour', 'Last hour'],
              ['day', 'Last 24 hours'],
              ['week', 'Last week'],
              ['month', 'Last month'],
            ].map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
          <RefreshButton
            className="btn secondary"
            aria-busy={inventory.loading || reports.refreshing}
            disabled={inventory.loading || reports.refreshing}
            onClick={reports.refresh}
          >
            <RefreshCw size={15} /> Refresh
          </RefreshButton>
        </div>
      </div>
      {inventory.error && (
        <p role="alert" className="error">
          {inventory.error}
        </p>
      )}
      {node ? (
        <TrafficData
          key={`${node}:${period}`}
          node={node}
          period={period}
          navigation={navigation}
          interfaces={inventory.data?.interfaces || []}
        />
      ) : (
        <>
          {navigation}
          <Card>
            <RefreshButton
              indicator
              className="btn secondary"
              disabled={inventory.loading}
              aria-busy={inventory.loading}
              onClick={() => refreshResources(['/proxmox/network'])}
            >
              Refresh Traffic Sources
            </RefreshButton>
            <p>{inventory.loading ? <ReportLoading /> : 'No connected node is available for traffic measurements.'}</p>
          </Card>
        </>
      )}
    </section>
  );
}
function TrafficData({
  node,
  period,
  interfaces,
  navigation,
}: {
  node: string;
  period: string;
  interfaces: any[];
  navigation?: import('react').ReactNode;
}) {
  const live = useApi<any>(`/proxmox/network/${encodeURIComponent(node)}?timeframe=${period}`, null);
  const raw = Array.isArray(live.data?.history)
    ? [...live.data.history].filter((r: any) => Number.isFinite(r.time)).sort((a: any, b: any) => a.time - b.time)
    : [];
  const points = raw
    .filter((r: any) => typeof r.time === 'number')
    .map((r: any) => ({
      time: r.time * 1000,
      rx: typeof r.netin === 'number' && Number.isFinite(r.netin) && r.netin >= 0 ? r.netin / 125000 : null,
      tx: typeof r.netout === 'number' && Number.isFinite(r.netout) && r.netout >= 0 ? r.netout / 125000 : null,
    }));
  const measured = raw.filter(
      (r: any) =>
        (typeof r.netin === 'number' && Number.isFinite(r.netin) && r.netin >= 0) ||
        (typeof r.netout === 'number' && Number.isFinite(r.netout) && r.netout >= 0),
    ),
    latest = raw.at(-1);
  const average = (key: string, samples = measured) => {
    const values = samples
      .map((r: any) => r[key])
      .filter((v: any) => typeof v === 'number' && Number.isFinite(v) && v >= 0);
    return values.length ? values.reduce((a: number, b: number) => a + b, 0) / values.length : null;
  };
  const completeRates = measured.filter(
      (r: any) => Number.isFinite(r.netin) && r.netin >= 0 && Number.isFinite(r.netout) && r.netout >= 0,
    ),
    peak = completeRates.length ? Math.max(...completeRates.map((r: any) => r.netin + r.netout)) : null;
  const rx = average('netin', completeRates),
    tx = average('netout', completeRates),
    total = (rx ?? 0) + (tx ?? 0);
  return (
    <>
      <div className="network-stats metric-grid">
        <Stat reading={live} label="Latest RX" value={rate(latest?.netin)} icon={<Download />} />
        <Stat reading={live} label="Latest TX" value={rate(latest?.netout)} icon={<Upload />} />
        <Stat reading={live} label="Average RX" value={rate(average('netin'))} />
        <Stat reading={live} label="Average TX" value={rate(average('netout'))} />
        <Stat reading={live} label="Peak Combined Rate" value={rate(peak)} icon={<ArrowDownUp />} />
      </div>
      {navigation}
      {live.error && (
        <p role="alert" className="error">
          {live.error}{' '}
          <button className="btn secondary" onClick={live.refresh}>
            Retry network
          </button>
        </p>
      )}
      <div className="traffic-workspace">
        <Card>
          <h3>Network Throughput · {node}</h3>
          <small className="muted">Node aggregate in Mbps. Missing samples remain gaps.</small>
          {measured.length ? (
            <ResponsiveContainer width="100%" height={230}>
              <AreaChart data={points}>
                <XAxis
                  dataKey="time"
                  tickFormatter={v =>
                    ['week', 'month'].includes(period)
                      ? new Date(v).toLocaleDateString([], { month: 'short', day: 'numeric' })
                      : new Date(v).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                  }
                  tick={{ fontSize: 10 }}
                />
                <YAxis tick={{ fontSize: 10 }} width={48} />
                <Tooltip
                  contentStyle={{
                    background: 'var(--theme-surface)',
                    border: '1px solid #294158',
                    borderRadius: 'var(--material-radius)',
                    color: 'var(--theme-text)',
                  }}
                  labelFormatter={v => new Date(v).toLocaleString()}
                  formatter={(v: any) => `${Number(v).toFixed(2)} Mbps`}
                />
                <Legend />
                <Area
                  name="RX"
                  dataKey="rx"
                  stroke="var(--material-blue)"
                  fill="var(--material-blue)"
                  fillOpacity={0.13}
                  strokeWidth={2}
                  isAnimationActive={false}
                  connectNulls={false}
                />
                <Area
                  name="TX"
                  dataKey="tx"
                  stroke="var(--material-green)"
                  fill="var(--material-green)"
                  fillOpacity={0.13}
                  strokeWidth={2}
                  isAnimationActive={false}
                  connectNulls={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <p className="muted">{live.loading ? <ReportLoading /> : 'No network traffic samples reported.'}</p>
          )}
        </Card>
        <Card className="traffic-distribution-card">
          <h3>Traffic Distribution</h3>
          <TrafficRing rx={rx} tx={tx} />
          <small className="muted">Shares use samples with both RX and TX readings.</small>
        </Card>
      </div>
      <div className="device-summary">
        <Card>
          <h3>Node Interfaces</h3>
          {interfaces
            .filter((r: any) => r.node === node)
            .map((r: any) => (
              <div className="list-row" key={r.id}>
                <span>{r.name}</span>
                <small>
                  {r.type} · {r.status}
                </small>
              </div>
            ))}
          <p className="muted small">
            Node history is aggregate. Open Interfaces for current per-interface rates when connector telemetry is
            available.
          </p>
        </Card>
        <Card>
          <h3>RX / TX Distribution</h3>
          {[
            ['RX', rx],
            ['TX', tx],
          ].map(([name, value]) => {
            return (
              <div className="device-resource" key={String(name)}>
                <span>{String(name)}</span>
                <div className="progress">
                  <div
                    style={{
                      width: `${rx != null && tx != null && total > 0 && typeof value === 'number' ? (value / total) * 100 : 0}%`,
                    }}
                  />
                </div>
                <b>
                  {rx != null && tx != null && total > 0 && typeof value === 'number'
                    ? `${((value / total) * 100).toFixed(1)}%`
                    : rx === 0 && tx === 0
                      ? 'No traffic'
                      : 'Unknown'}
                </b>
              </div>
            );
          })}
          <small className="muted">Shares use samples with both RX and TX readings.</small>
        </Card>
        <Card>
          <h3>Recent Samples</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>RX</th>
                  <th>TX</th>
                </tr>
              </thead>
              <tbody>
                {measured
                  .slice(-6)
                  .reverse()
                  .map((r: any) => (
                    <tr key={r.time}>
                      <td>{new Date(r.time * 1000).toLocaleTimeString()}</td>
                      <td>{rate(r.netin)}</td>
                      <td>{rate(r.netout)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
      {!!live.data?.errors?.length && (
        <Card>
          <details>
            <summary>Measurement diagnostics</summary>
            {live.data.errors.map((e: string) => (
              <p key={e}>{e}</p>
            ))}
          </details>
        </Card>
      )}
    </>
  );
}

function TrafficRing({ rx, tx }: { rx: number | null; tx: number | null }) {
  const total = (rx ?? 0) + (tx ?? 0),
    known = rx != null && tx != null,
    distribution = known && total > 0;
  return (
    <div className="traffic-ring-summary">
      <div
        className="traffic-ring"
        style={{
          background: distribution
            ? `conic-gradient(var(--material-blue) ${(rx! / total) * 100}%,var(--material-green) 0)`
            : 'var(--material-track)',
        }}
      >
        <strong>
          {known ? rate(total) : 'Unavailable'}
          <small>Average rate</small>
        </strong>
      </div>
      <div className="traffic-ring-legend">
        <p>
          <i />
          Download <b>{distribution ? `${((rx! / total) * 100).toFixed(1)}%` : known ? 'No traffic' : '--'}</b>
        </p>
        <p>
          <i />
          Upload <b>{distribution ? `${((tx! / total) * 100).toFixed(1)}%` : known ? 'No traffic' : '--'}</b>
        </p>
      </div>
    </div>
  );
}
