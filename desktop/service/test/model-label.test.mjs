import assert from 'node:assert/strict';
import test from 'node:test';
import { modelLabel } from '../../../src/desktop/modelLabel.ts';

test('model IDs and display names use the same short family labels in summaries', () => {
  for (const [id, label] of [
    ['gpt-6.2-astra', 'Astra'], ['gpt-6.2-sol', 'Sol'], ['gpt-6.2-luna', 'Luna'],
    ['claude-opus-5-5[1m]', 'Opus'], ['claude-sonnet-4-5-20250929', 'Sonnet'],
    ['claude-3-5-haiku-20241022', 'Haiku'], ['fable', 'Fable'], ['OPUS', 'Opus'],
  ]) assert.equal(modelLabel(id), label, id);
  assert.equal(modelLabel('Luna 6.2'), 'Luna');
});

test('automatic models have no label and unknown models retain their names', () => {
  for (const id of [null, undefined, '', 'auto', 'inherit', 'default']) assert.equal(modelLabel(id), '');
  assert.equal(modelLabel('gpt-5.2-codex'), 'gpt-5.2-codex');
  assert.equal(modelLabel('Custom Model'), 'Custom Model');
});
