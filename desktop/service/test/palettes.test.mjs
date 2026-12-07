import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePalettes } from '../palettes.mjs';

test('keeps valid palettes and drops malformed ones', () => {
  const result = normalizePalettes({
    'tevhid-gecesi': { name: '  Tevhid   Gecesi ', colors: ['#ff204e', '#A0153E', '#5D0E41', '#00224D'], isaret: '#ff0000' },
    'ozel-1': { name: '', colors: ['#000000', '#111111', '#222222', '#333333'] },
    'Bad Id': { name: 'x', colors: ['#000000', '#111111', '#222222', '#333333'] },
    'eksik': { name: 'x', colors: ['#000000', '#111111', '#222222'] },
    'bozuk': { name: 'x', colors: ['#000000', 'red', '#222222', '#333333'] },
  });
  assert.deepEqual(Object.keys(result), ['tevhid-gecesi', 'ozel-1']);
  assert.deepEqual(result['tevhid-gecesi'], { name: 'Tevhid Gecesi', colors: ['#FF204E', '#A0153E', '#5D0E41', '#00224D'], isaret: '#FF0000' });
  assert.equal(result['ozel-1'].name, 'ozel-1');
  assert.equal(result['ozel-1'].isaret, null);
});

test('rejects non-objects', () => {
  assert.deepEqual(normalizePalettes(null), {});
  assert.deepEqual(normalizePalettes([1, 2]), {});
  assert.deepEqual(normalizePalettes('x'), {});
});
