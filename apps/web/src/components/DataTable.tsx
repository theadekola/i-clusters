import React from 'react';
import { Eye } from 'lucide-react';
import { InspectableRow, SelectionBody } from './TableActions';
export function DataTable({
  columns,
  rows,
  onInspect,
  rowLabel,
  regionLabel,
}: {
  regionLabel?: string;
  columns: { key: string; label: string; render?: (row: any) => React.ReactNode }[];
  rows: any[];
  onInspect?: (row: any) => void;
  rowLabel?: (row: any) => string;
}) {
  const addAction = !!onInspect && !columns.some(c => c.key === 'actions' || c.key === 'action');
  return (
    <div
      className={regionLabel ? 'table-wrap summary-table' : 'table-wrap'}
      role={regionLabel ? 'region' : undefined}
      aria-label={regionLabel}
      tabIndex={regionLabel ? 0 : undefined}
    >
      <table>
        <thead>
          <tr>
            {columns.map(c => (
              <th key={c.key}>{c.label}</th>
            ))}
            {addAction && <th>Actions</th>}
          </tr>
        </thead>
        <SelectionBody>
          {rows.map((r, i) =>
            onInspect ? (
              <InspectableRow key={r.id || i} onInspect={() => onInspect(r)} aria-label={rowLabel?.(r)}>
                {columns.map(c => (
                  <td
                    key={c.key}
                    translate={
                      [
                        'name',
                        'id',
                        'ip',
                        'host',
                        'hostname',
                        'node',
                        'path',
                        'image',
                        'digest',
                        'email',
                        'username',
                        'command',
                        'logs',
                        'output',
                      ].includes(c.key)
                        ? 'no'
                        : undefined
                    }
                  >
                    {c.render ? c.render(r) : String(r[c.key] ?? '')}
                  </td>
                ))}
                {addAction && (
                  <td>
                    <button
                      type="button"
                      className="btn secondary table-action"
                      aria-label={rowLabel?.(r) || 'View details'}
                      onClick={() => onInspect(r)}
                    >
                      <Eye size={16} />
                    </button>
                  </td>
                )}
              </InspectableRow>
            ) : (
              <tr key={r.id || i}>
                {columns.map(c => (
                  <td
                    key={c.key}
                    translate={
                      [
                        'name',
                        'id',
                        'ip',
                        'host',
                        'hostname',
                        'node',
                        'path',
                        'image',
                        'digest',
                        'email',
                        'username',
                        'command',
                        'logs',
                        'output',
                      ].includes(c.key)
                        ? 'no'
                        : undefined
                    }
                  >
                    {c.render ? c.render(r) : String(r[c.key] ?? '')}
                  </td>
                ))}
              </tr>
            ),
          )}
        </SelectionBody>
      </table>
    </div>
  );
}
