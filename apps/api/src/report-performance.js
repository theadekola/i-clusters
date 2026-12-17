export function createReportPerformance({ now = Date.now, limit = 2000, windowMs = 3600000 } = {}) {
  const rows = [];
  return {
    record(route, milliseconds, status) {
      if (
        typeof route !== 'string' ||
        !route.startsWith('/api/') ||
        /\/(auth|ssh|node-agent|operations\/performance)(\/|$)/.test(route) ||
        !Number.isFinite(milliseconds) ||
        milliseconds < 0
      )
        return;
      rows.push({ route, milliseconds, status, time: now() });
      if (rows.length > limit) rows.splice(0, rows.length - limit);
    },
    snapshot() {
      const recent = rows.filter(r => now() - r.time <= windowMs),
        groups = new Map();
      for (const row of recent) {
        if (!groups.has(row.route)) groups.set(row.route, []);
        groups.get(row.route).push(row);
      }
      return {
        sampledAt: new Date(now()).toISOString(),
        windowMinutes: windowMs / 60000,
        note: 'Controller HTTP response times observed in this process. Includes provider waits; excludes browser rendering and device/network transit. Samples reset on restart and are capped.',
        routes: [...groups]
          .map(([route, list]) => {
            const values = list.map(r => r.milliseconds).sort((a, b) => a - b),
              percentile = p => Math.round(values[Math.max(0, Math.ceil(values.length * p) - 1)]);
            return {
              route,
              samples: list.length,
              errors: list.filter(r => r.status >= 400).length,
              p50: percentile(0.5),
              p95: percentile(0.95),
              maximum: Math.round(values.at(-1)),
            };
          })
          .sort((a, b) => b.p95 - a.p95),
      };
    },
  };
}
