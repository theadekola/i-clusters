// Shared metadata and enforcement values. These are not editable settings.
export const apiPolicy = Object.freeze({
  jsonBodyBytes: 2 * 1024 * 1024,
  requestsPerMinute: 600,
  shellRequestsPerMinute: 2400,
  monitorIntervalMs: 30000,
  loginRequests: 20,
  loginWindowMs: 900000,
});
