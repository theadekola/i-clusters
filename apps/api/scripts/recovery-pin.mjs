import { pool } from '../src/db.js';
import { issuePin } from '../src/password-recovery.js';
try {
  const pin = await issuePin(pool, process.argv[2] || '');
  console.log('One-time recovery PIN (valid for 10 minutes):', pin);
} catch {
  console.error('Unable to issue a PIN. Check the active username and controller database.');
  process.exitCode = 1;
} finally {
  await pool.end();
}
