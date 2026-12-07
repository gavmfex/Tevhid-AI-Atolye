import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { addUnityScript, suggestRecipe, UNITY_SCRIPT } from '../build-presets.mjs';
import { unityLogFile } from '../builds.mjs';

test('a Unity game gets its editor\'s batch build and the build script once; an Expo app with android/ gets Gradle', async () => {
  const unity = await mkdtemp(path.join(os.tmpdir(), 'tarif-unity-'));
  await mkdir(path.join(unity, 'ProjectSettings'), { recursive: true });
  await writeFile(path.join(unity, 'ProjectSettings', 'ProjectVersion.txt'), 'm_EditorVersion: 6000.6.7f1\n');
  const editor = version => Promise.resolve(version === '6000.6.7f1' ? 'C:\\Unity\\6000.6.7f1\\Editor\\Unity.exe' : null);
  const first = await suggestRecipe(unity, { unityEditor: editor });
  assert.equal(first.kind, 'unity');
  assert.match(first.command, /^"C:\\Unity\\6000\.6\.7f1\\Editor\\Unity\.exe" -batchmode -quit -projectPath ".+" -buildTarget Android -executeMethod AtolyeDerleme\.Android/);
  assert.equal(first.output, 'Builds/atolye.apk');
  assert.equal(first.script.exists, false);
  assert.equal(first.android, false); assert.match(first.note, /Android Build Support/, 'a missing Android module is said before building');
  assert.deepEqual(await addUnityScript(unity), { path: UNITY_SCRIPT, added: true });
  await writeFile(path.join(unity, ...UNITY_SCRIPT.split('/')), '// benim hâlim\n');
  assert.deepEqual(await addUnityScript(unity), { path: UNITY_SCRIPT, added: false }, 'never overwritten');
  assert.equal(await readFile(path.join(unity, ...UNITY_SCRIPT.split('/')), 'utf8'), '// benim hâlim\n');
  assert.equal((await suggestRecipe(unity, { unityEditor: editor })).script.exists, true);
  assert.equal((await suggestRecipe(unity, { unityEditor: async () => null })).command, '', 'no editor, no command');

  const expo = await mkdtemp(path.join(os.tmpdir(), 'tarif-expo-'));
  await writeFile(path.join(expo, 'package.json'), JSON.stringify({ dependencies: { expo: '~54.0.0' } }));
  assert.equal((await suggestRecipe(expo, { unityEditor: editor })).command, '', 'no android folder yet');
  await mkdir(path.join(expo, 'android'), { recursive: true }); await writeFile(path.join(expo, 'android', 'gradlew.bat'), '');
  const gradle = await suggestRecipe(expo, { unityEditor: editor });
  assert.deepEqual([gradle.kind, gradle.command, gradle.output], ['expo', 'android\\gradlew.bat -p android assembleRelease', 'android/app/build/outputs/apk/release/app-release.apk']);
});

test('a failed Unity build is explained from the log file it names', () => {
  assert.equal(unityLogFile('"C:\\Unity.exe" -batchmode -quit -logFile Builds/atolye-derleme.log'), 'Builds/atolye-derleme.log');
  assert.equal(unityLogFile('Unity.exe -batchmode -logFile "C:\\Log Klasörü\\derleme.log" -quit'), 'C:\\Log Klasörü\\derleme.log');
  assert.equal(unityLogFile('Unity.exe -batchmode -logFile - -quit'), null, 'its own output');
  assert.equal(unityLogFile('npm run build'), null);
});
