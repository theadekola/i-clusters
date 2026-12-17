import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip } from 'recharts';
type Item = {
  id: string;
  name: string;
  detail?: string;
  value: number;
  color: string;
  display?: string;
  onClick?: () => void;
  title?: string;
};
export default function DistributionSummary({
  items,
  total,
  label,
  format = (v: number) => v.toLocaleString(),
  footer,
}: {
  items: Item[];
  total: string;
  label: string;
  format?: (v: number) => string;
  footer?: string;
}) {
  const measured = items.filter(r => Number.isFinite(r.value) && r.value >= 0),
    sum = measured.reduce((s, r) => s + r.value, 0);
  return (
    <div className="distribution-summary">
      {measured.length ? (
        <>
          <div className="distribution-summary-ring" role="img" aria-label={`${label}: ${total}`}>
            <ResponsiveContainer width="100%" height={160}>
              <PieChart>
                <Pie
                  data={measured}
                  dataKey="value"
                  nameKey="name"
                  innerRadius="74%"
                  outerRadius="90%"
                  stroke="none"
                  isAnimationActive={false}
                >
                  {measured.map(r => (
                    <Cell key={r.id} fill={r.color} />
                  ))}
                </Pie>
                <Tooltip formatter={(v: any) => format(Number(v))} />
              </PieChart>
            </ResponsiveContainer>
            <strong>
              {total}
              <small>{label}</small>
            </strong>
          </div>
          <div className="distribution-summary-legend" aria-label={`${label} breakdown`}>
            {measured.map(r => {
              const content = (
                <>
                  <i style={{ background: r.color }} />
                  <span>
                    {r.name}
                    {r.detail && <small>{r.detail}</small>}
                  </span>
                  <b>{r.display || `${format(r.value)}${sum > 0 ? ` (${Math.round((r.value / sum) * 100)}%)` : ''}`}</b>
                </>
              );
              return r.onClick ? (
                <button
                  key={r.id}
                  title={r.title || `${r.name}${r.detail ? ` / ${r.detail}` : ''}`}
                  onClick={r.onClick}
                >
                  {content}
                </button>
              ) : (
                <div key={r.id} title={r.name}>
                  {content}
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <p className="muted">No measurements reported.</p>
      )}
      {footer && <small className="distribution-summary-footer muted">{footer}</small>}
    </div>
  );
}
