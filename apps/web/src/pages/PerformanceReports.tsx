import RefreshButton from '../components/RefreshButton';
import PageIcon from '../components/PageIcon';
import { Link, useSearchParams } from 'react-router-dom';
import { destinationHistory } from '../destination-presentation';
import { useState } from 'react';
import { Cpu, MemoryStick, HardDrive, Network, Clock, RefreshCw } from 'lucide-react';
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, Legend, CartesianGrid } from 'recharts';
import { useApi } from '../hooks';
import { Card, Stat } from '../components/UI';
const numeric = (v: any) => typeof v === 'number' && Number.isFinite(v);
const percent = (v: any) => (numeric(v) ? `${v.toFixed(1)}%` : 'Not reported');
const rate = (v: any) => (numeric(v) ? `${(v / 1024 ** 2).toFixed(2)} MiB/s` : 'Not reported');
const bytes = (v: any) => (numeric(v) ? `${(v / 1024 ** 3).toFixed(1)} GiB` : 'Not reported');
export default function PerformanceReports({ navigation }: { navigation?: React.ReactNode }) {
  const [params] = useSearchParams();
  const [source, setSource] = useState(params.get('source') || ''),
    [period, setPeriod] = useState(params.get('timeframe') || 'day'),
    [automatic, setAutomatic] = useState(true);
  const live = useApi<any>(
      `/monitoring/performance?timeframe=${period}${source ? '&source=' + encodeURIComponent(source) : ''}`,
      null,
      automatic ? 30000 : 0,
    ),
    d = live.data,
    series = d?.series || [],
    last = [...series].sort((a: any, b: any) => a.time - b.time).at(-1),
    current = d?.current;
  const diskSeries = d?.diskIO?.series || series,
    diskLatest = d?.diskIO?.source === 'connector' ? d.diskIO.current : last;
  const cluster = d?.selected?.type === 'cluster';
  const pools = (d?.pools || []).filter((p: any) => p.node && p.applicable !== false);
  const [chosenPool, setPool] = useState(params.get('pool') || '');
  const pool = pools.find((p: any) => p.name === chosenPool) || pools[0];
  const combined = (a: any, b: any) => (numeric(a) && numeric(b) ? a + b : null);
  return (
    <section className="storage-overview storage-performance">
      <div className="page-header">
        <div>
          <h1>
            <PageIcon name="monitoring" className="page-title-icon" />
            Performance Reports
          </h1>
          <p className="muted">Measured Proxmox host and guest history, plus storage pool utilization.</p>
        </div>
        <div className="header-actions">
          <select
            aria-label="Performance source"
            value={d?.selected?.id || source}
            onChange={e => setSource(e.target.value)}
          >
            {!d?.sources?.length && <option value="">No sources reported</option>}
            {d?.sources.map((s: any) => (
              <option key={s.id} value={s.id}>
                {s.type === 'cluster' ? s.name : `${s.node} / ${s.name} (${s.type})`}
              </option>
            ))}
          </select>
          <select aria-label="Performance time range" value={period} onChange={e => setPeriod(e.target.value)}>
            {[
              ['hour', 'Last hour'],
              ['day', 'Last 24 hours'],
              ['week', 'Last week'],
              ['month', 'Last month'],
              ['year', 'Last year'],
            ].map(([v, t]) => (
              <option value={v} key={v}>
                {t}
              </option>
            ))}
          </select>
          <RefreshButton
            className="btn secondary"
            aria-busy={live.loading}
            disabled={live.loading}
            onClick={live.refresh}
          >
            <RefreshCw size={14} />
            Refresh
          </RefreshButton>
        </div>
      </div>
      {!cluster && (
        <div className="performance-stats metric-grid">
          {[
            [Cpu, 'CPU Usage', percent(last?.cpu)],
            [MemoryStick, 'Memory Usage', percent(last?.memoryPercent)],
            [HardDrive, 'Disk I/O', rate(combined(diskLatest?.diskRead, diskLatest?.diskWrite))],
            [Network, 'Network I/O', rate(combined(last?.netIn, last?.netOut))],
            [Clock, 'I/O Wait', percent(last?.iowait)],
          ].map(([Icon, title, value]: any) => (
            <Stat
              reading={live}
              key={title}
              label={title}
              value={value}
              sub={
                value === 'Not reported'
                  ? 'Reading unavailable'
                  : title === 'Disk I/O' && d?.diskIO?.source === 'connector'
                    ? 'Connector physical disk interval'
                    : 'Latest measured interval'
              }
              icon={<Icon size={23} />}
            />
          ))}
        </div>
      )}
      {navigation}
      {live.error && (
        <p role="alert" className="error">
          {live.error}
        </p>
      )}
      <label className="performance-auto">
        <input type="checkbox" checked={automatic} onChange={e => setAutomatic(e.target.checked)} />
        Auto-refresh every 30 seconds
      </label>
      {cluster ? (
        <div className="performance-charts">
          <Metric title="Cluster resource history" rows={series} fields={['cpu', 'memoryPercent']} unit="%" />
        </div>
      ) : (
        <div className="performance-charts">
          <Metric title="CPU Usage" rows={series} fields={['cpu']} unit="%" />
          <Metric
            title="Memory Usage"
            rows={series}
            fields={['memoryUsed', 'memoryTotal']}
            unit="GiB"
            divisor={1024 ** 3}
          />
          <Metric
            title="Disk I/O"
            note={d?.diskIO?.message}
            rows={diskSeries}
            fields={['diskRead', 'diskWrite']}
            unit="MiB/s"
            divisor={1024 ** 2}
          />
          {d?.selected && d.selected.type !== 'node' && (
            <Metric
              title="Network Throughput"
              rows={series}
              fields={['netIn', 'netOut']}
              unit="MiB/s"
              divisor={1024 ** 2}
            />
          )}
          <Metric title="I/O Wait" rows={series} fields={['iowait']} unit="%" />
          <Card className="performance-pools">
            <div className="widget-title">
              <h3>Storage Pool Usage</h3>
              <Link className="btn ghost small" to="/storage">
                View pools
              </Link>
            </div>
            {(d?.pools || []).map((p: any) => (
              <div className="performance-pool" key={p.id}>
                <span>
                  {p.name}
                  <small>{p.node}</small>
                </span>
                <i className="performance-pool-bar">
                  <b
                    style={{
                      width: `${numeric(p.usage) ? Math.max(0, Math.min(100, p.usage)) : 0}%`,
                      background: p.usage >= 80 ? '#ffac32' : '#168aff',
                    }}
                  />
                </i>
                <b>{p.usage == null ? 'Not reported' : percent(p.usage)}</b>
                <small>
                  {bytes(p.used)} / {bytes(p.capacity)}
                </small>
              </div>
            ))}
            {!d?.pools?.length && <p className="muted">No pool readings reported for this node.</p>}
          </Card>
        </div>
      )}
      {pool && (
        <Card>
          <div className="widget-title">
            <h3>Pool capacity history</h3>
            <select aria-label="Pool history source" value={pool.name} onChange={e => setPool(e.target.value)}>
              {pools.map((p: any) => (
                <option key={p.id} value={p.name}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <PoolHistory key={pool.id} pool={pool} period={period} />
        </Card>
      )}
      {!cluster && (
        <div className="performance-bottom">
          <Card>
            <h3>System Measurements</h3>
            <dl className="dataset-details">
              {[
                ['Source', d?.selected?.name],
                ['Node', d?.selected?.node],
                ['State', current?.status],
                [
                  'Uptime',
                  numeric(current?.uptime)
                    ? `${Math.floor(current.uptime / 86400)} days ${Math.floor((current.uptime % 86400) / 3600)} hours`
                    : null,
                ],
                ['Load Average', Array.isArray(current?.loadavg) ? current.loadavg.join(', ') : current?.loadavg],
                ['Memory Used', bytes(current?.memory?.used ?? current?.mem)],
                ['Memory Total', bytes(current?.memory?.total ?? current?.maxmem)],
                ['Swap Used', bytes(current?.swap?.used)],
                ['Swap Total', bytes(current?.swap?.total)],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v ?? 'Not reported'}</dd>
                </div>
              ))}
            </dl>
          </Card>
        </div>
      )}
      {!!d?.errors?.length && (
        <Card>
          <details>
            <summary>Unavailable readings ({d.errors.length})</summary>
            {d.errors.map((e: string) => (
              <p className="muted" key={e}>
                {e}
              </p>
            ))}
          </details>
        </Card>
      )}
      <small className="muted">
        Last refresh: {d?.sampledAt ? new Date(d.sampledAt).toLocaleString() : 'Not available'}. Latest history
        interval: {last ? new Date(last.time).toLocaleString() : 'Not available'}.
      </small>
    </section>
  );
}
function Metric({
  title,
  rows,
  fields,
  unit,
  divisor = 1,
  note,
}: {
  title: string;
  rows: any[];
  fields: string[];
  unit: string;
  divisor?: number;
  note?: string;
}) {
  const names: Record<string, string> = {
    total: 'Capacity',
    memoryPercent: 'Memory',
    used: 'Used',
    cpu: 'CPU',
    memoryUsed: 'Used',
    memoryTotal: 'Total',
    diskRead: 'Read',
    diskWrite: 'Write',
    netIn: 'Inbound',
    netOut: 'Outbound',
    iowait: 'I/O wait',
  };
  const data = rows.map(r => ({
    ...r,
    ...Object.fromEntries(fields.map(f => [f, numeric(r[f]) ? r[f] / divisor : null])),
  }));
  const available = fields.filter(f => data.some(r => numeric(r[f])));
  return (
    <Card className="performance-metric">
      <div className="widget-title">
        <h3>{title}</h3>
        <strong>
          {(() => {
            const latest = data.filter(r => available.some(f => numeric(r[f]))).at(-1);
            return latest && numeric(latest[available[0]])
              ? `${latest[available[0]].toFixed(unit === 'MiB/s' ? 2 : 1)} ${unit}`
              : 'Not reported';
          })()}
        </strong>
      </div>
      {available.length ? (
        <ResponsiveContainer width="100%" height={190}>
          <AreaChart data={data}>
            <CartesianGrid stroke="var(--material-divider)" strokeDasharray="3 3" />
            <XAxis
              dataKey="time"
              type="number"
              scale="time"
              domain={['dataMin', 'dataMax']}
              tick={{ fontSize: 9 }}
              tickFormatter={v => new Date(v).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit' })}
            />
            <YAxis width={48} tick={{ fontSize: 9 }} tickFormatter={v => `${Number(v).toFixed(0)}`} />
            <Tooltip
              labelFormatter={v => new Date(v).toLocaleString()}
              contentStyle={{
                background: 'var(--theme-surface)',
                border: '1px solid #294158',
                borderRadius: 'var(--material-radius)',
                color: 'var(--theme-text)',
              }}
              formatter={(v: any) => `${Number(v).toFixed(2)} ${unit}`}
            />
            <Legend wrapperStyle={{ fontSize: 10 }} />
            {available.map((f, i) => (
              <Area
                key={f}
                name={names[f]}
                dataKey={f}
                stroke={['var(--material-blue)', 'var(--material-green)'][i % 2]}
                fill={['var(--material-blue)', 'var(--material-green)'][i % 2]}
                fillOpacity={0.13}
                strokeWidth={2}
                isAnimationActive={false}
                connectNulls={false}
              />
            ))}
          </AreaChart>
        </ResponsiveContainer>
      ) : (
        <div className="performance-empty">No {title.toLowerCase()} history reported for this source.</div>
      )}
      <small className="muted">{note || `${unit} / provider interval averages`}</small>
    </Card>
  );
}

function PoolHistory({ pool, period }: { pool: any; period: string }) {
  const live = useApi<any>(
    `/proxmox/storage/${encodeURIComponent(pool.node)}/${encodeURIComponent(pool.name)}?timeframe=${period}`,
    null,
  );
  if (live.error) return <p role="alert">{live.error}</p>;
  const rows = destinationHistory(live.data?.history || []);
  return <Metric title={pool.name} rows={rows} fields={['used', 'total']} unit="GiB" />;
}
