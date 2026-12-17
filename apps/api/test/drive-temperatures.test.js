import assert from 'node:assert/strict';
import test from 'node:test';
import { driveTemperatures } from '../src/disks.js';

test('drive temperatures use measured SMART values and preserve unreadable drives', async () => {
  const paths = ['/dev/sda', '/dev/nvme0n1', '/dev/sdb'];
  const { readings } = await driveTemperatures('node01', async path => {
    if (path.endsWith('/list')) return paths.map(devpath => ({ devpath }));
    const device = decodeURIComponent(path.split('disk=')[1]);
    if (device === paths[0])
      return { attributes: [{ id: 194, name: 'Temperature_Celsius', raw: '34 (Min/Max 22/45)', normalized: 117 }] };
    if (device === paths[1]) return { text: 'Temperature:  43 Celsius\nTemperature Sensor 1: 56 Celsius' };
    throw Error('No SMART access');
  });
  assert.deepEqual(
    readings.map(({ id, latest }) => [id, latest]),
    [
      [paths[0], 34],
      [paths[1], 43],
      [paths[2], null],
    ],
  );
  assert.ok(readings[0].lastSeen > 0);
  assert.equal(readings[2].lastSeen, null);
});
