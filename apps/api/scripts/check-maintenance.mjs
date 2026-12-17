import fs from 'node:fs';
import path from 'node:path';
import { unseal } from '../src/mfa.js';
import { createClusterProfiles } from '../src/cluster-profiles.js';
import { brokerCall } from '../src/shell-broker-client.js';
const socket = '/run/terminal/shell.sock';
const maintenance = path.join(process.env.DATA_DIR || '/app/runtime', 'maintenance.json');
if (
  fs.existsSync(socket) &&
  fs.existsSync(maintenance) &&
  JSON.parse(fs.readFileSync(maintenance, 'utf8')).operation === 'software-upgrade'
) {
  process.env.ICLUSTERS_SHELL_SOCKET = socket;
  const { count } = await brokerCall('count');
  if (count) {
    console.error('Finish active terminal sessions before controller maintenance.');
    process.exit(1);
  }
}
const root = process.env.DATA_DIR || '/app/runtime',
  profiles = createClusterProfiles(root);
for (const directory of [root, ...profiles.allIds().map(profiles.folder)]) {
  const file = path.join(directory, 'docker-operation-journal.json');
  if (!fs.existsSync(file)) continue;
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  const entries = JSON.parse(unseal(state.data));
  if (entries.some(([, entry]) => ['running', 'interrupted', 'recovering'].includes(entry.status))) {
    console.error('Finish or recover Docker updates before controller maintenance.');
    process.exit(1);
  }
}
console.log('No active or interrupted Docker update requires recovery.');
