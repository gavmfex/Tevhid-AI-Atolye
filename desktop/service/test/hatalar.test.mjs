import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collect, summarize } from '../tools/hatalar.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('errors are summarised once each, with a little stack and a repeat count', () => {
  const log = [
    'Refreshing native plugins compatible for Editor in 12.3 ms',
    'BatchMode: 0, IsHumanControllingUs: 1, StartBugReporterOnCrash: 1',
    'Assets/_Project/Scripts/Town/Shop.cs(42,17): error CS0103: The name \'coins\' does not exist in the current context',
    'NullReferenceException: Object reference not set to an instance of an object',
    '  at TevhidCocuk.Town.Shop.Buy (System.Int32 id) [0x00012] in Assets/_Project/Scripts/Town/Shop.cs:88',
    '  at TevhidCocuk.UI.ShopCard.OnClick () [0x00001] in Assets/_Project/Scripts/UI/ShopCard.cs:20',
    '  at UnityEngine.Events.InvokableCall.Invoke () [0x00010]',
    'Compilation finished with 0 errors',
    'NullReferenceException: Object reference not set to an instance of an object',
    '  at TevhidCocuk.Town.Shop.Buy (System.Int32 id) [0x00012] in Assets/_Project/Scripts/Town/Shop.cs:88',
    '10-02 12:00:01.123  4512  4530 E Unity   : MissingReferenceException: The object of type \'Image\' has been destroyed',
  ].join('\n');
  const result = summarize(log);
  assert.equal(result.length, 3);
  assert.match(result[0], /^- Assets\/_Project\/Scripts\/Town\/Shop\.cs\(42,17\): error CS0103/);
  assert.match(result[1], /^- NullReferenceException: .*\(×2\)\n {4}at TevhidCocuk\.Town\.Shop\.Buy .*\n {4}at TevhidCocuk\.UI\.ShopCard\.OnClick/);
  assert.match(result[2], /^- Unity {3}: MissingReferenceException/, 'logcat time, pid and level are dropped');
});

test('a project with no logs and no devices says so in one line', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const folder = await mkdtemp(path.join(root, '.cache', 'hatalar-test-'));
  await mkdir(path.join(folder, 'ProjectSettings')); await mkdir(path.join(folder, 'Logs'));
  await writeFile(path.join(folder, 'ProjectSettings', 'ProjectVersion.txt'), 'm_EditorVersion: 6000.5.1f1\n');
  await writeFile(path.join(folder, 'Logs', 'build.log'), 'Building Player\nBuildFailedException: Gradle build failed.\nError: SDK location not found.\n');
  const text = await collect(folder, { minutes: 60 });
  assert.match(text, /^# Hata özeti · hatalar-test-/);
  assert.match(text, /## Logs\/build\.log/);
  assert.match(text, /- BuildFailedException: Gradle build failed\./);
  assert.ok(text.length < 7000);
});
