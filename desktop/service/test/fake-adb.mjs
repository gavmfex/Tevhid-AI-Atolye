// A stand-in for adb in tests: FAKE_ADB_DEVICES is the device list ("serial state model"; "|" between devices),
// FAKE_ADB_SHOT = "png" (default), "fail" or "empty"; FAKE_ADB_FILE is a picture to return instead of the tiny PNG. Each call is appended to FAKE_ADB_LOG when set.
import { appendFileSync, readFileSync } from 'node:fs';

const args = process.argv.slice(2);
if (process.env.FAKE_ADB_LOG) appendFileSync(process.env.FAKE_ADB_LOG, JSON.stringify(args) + '\n');
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
if (args[0] === 'devices') {
  const lines = (process.env.FAKE_ADB_DEVICES || '').split('|').filter(Boolean).map(entry => {
    const [serial, state, model] = entry.split(' ');
    return `${serial}\t${state}${model ? ` product:x model:${model} device:x` : ''}`;
  });
  process.stdout.write(['List of devices attached', ...lines, ''].join('\r\n'));
} else if (args[0] === '-s' && args[2] === 'exec-out') {
  const mode = process.env.FAKE_ADB_SHOT || 'png';
  if (mode === 'fail') { process.stderr.write('error: device offline\n'); process.exit(1); }
  if (mode !== 'empty') process.stdout.write(process.env.FAKE_ADB_FILE ? readFileSync(process.env.FAKE_ADB_FILE) : Buffer.concat([Buffer.from(png, 'base64'), Buffer.alloc(200)]));
} else process.exit(1);
