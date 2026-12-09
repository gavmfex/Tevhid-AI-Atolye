import { access, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { detectProject } from './projects.mjs';
import { say } from './util.mjs';

// Hazır tarif (2026-10-24): a ready "Derle ve çalıştır" recipe for the project's kind, so nobody has to
// write a build command by hand. Unity builds the enabled scenes to an APK with a small editor script the
// Workshop adds once on request (never overwritten); an Expo or React Native app with its android/
// folder builds a release APK with Gradle. The user still saves the recipe; nothing runs from here.

export const UNITY_SCRIPT = 'Assets/Editor/AtolyeDerleme.cs';
const UNITY_OUTPUT = 'Builds/atolye.apk';
const UNITY_SOURCE = `// Tevhid AI Atölye: "Derle ve çalıştır" için Android derlemesi. Stüdyo bu dosyayı bir kez ekler,
// sonra dokunmaz; istediğin gibi değiştirebilirsin. Build Settings'te açık sahneleri derler.
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEngine;

public static class AtolyeDerleme
{
    public static void Android()
    {
        var scenes = EditorBuildSettings.scenes.Where(scene => scene.enabled).Select(scene => scene.path).ToArray();
        if (scenes.Length == 0) { Debug.LogError("Stüdyo derlemesi: Build Settings'te açık sahne yok."); EditorApplication.Exit(1); return; }
        Directory.CreateDirectory("Builds");
        EditorUserBuildSettings.buildAppBundle = false;
        var report = BuildPipeline.BuildPlayer(new BuildPlayerOptions { scenes = scenes, locationPathName = "${UNITY_OUTPUT}", target = BuildTarget.Android, options = BuildOptions.None });
        if (report.summary.result != BuildResult.Succeeded) { Debug.LogError($"Stüdyo derlemesi başarısız: {report.summary.result}, {report.summary.totalErrors} hata."); EditorApplication.Exit(1); }
    }
}
`;
const exists = file => access(file).then(() => true, () => false);

/** The recipe this project would want: { kind, command, output, script?, note }, command '' when none fits. */
export async function suggestRecipe(root, { unityEditor }) {
  const info = await detectProject(root).catch(() => null);
  if (info?.kind === 'unity') {
    const editor = info.version ? await unityEditor(info.version) : null;
    const script = { path: UNITY_SCRIPT, exists: await exists(path.join(root, ...UNITY_SCRIPT.split('/'))) };
    if (!editor) return { kind: 'unity', command: '', output: UNITY_OUTPUT, script, note: say(`Unity ${info.version || ''} is not installed; install it from Unity Hub first.`, `Unity ${info.version || ''} kurulu değil; önce Unity Hub'dan kurun.`) };
    const command = `"${editor}" -batchmode -quit -projectPath "${root}" -buildTarget Android -executeMethod AtolyeDerleme.Android -logFile Builds/atolye-derleme.log`;
    // Android builds need the editor's Android Build Support module (Unity Hub › Installs › Add modules).
    const android = await exists(path.join(path.dirname(editor), 'Data', 'PlaybackEngines', 'AndroidPlayer'));
    const notes = [
      android ? '' : say(`Android Build Support is not installed for Unity ${info.version}; add it in Unity Hub (Installs › Add modules) before building.`, `Unity ${info.version} için Android Build Support kurulu değil; derlemeden önce Unity Hub'dan ekleyin (Kurulumlar › Modül ekle).`),
      script.exists ? '' : say(`The build needs ${UNITY_SCRIPT}; add it with the button.`, `Derleme ${UNITY_SCRIPT} dosyasını ister; düğmeyle ekleyin.`),
    ].filter(Boolean);
    return { kind: 'unity', command, output: UNITY_OUTPUT, script, android, note: notes.join(' ') };
  }
  if (info?.kind === 'expo' || info?.kind === 'react-native') {
    if (!await exists(path.join(root, 'android', 'gradlew.bat'))) return { kind: info.kind, command: '', output: '', note: say('There is no android folder yet. Run "npx expo prebuild" once (it adds the folder), then ask again.', 'Henüz android klasörü yok. Bir kez "npx expo prebuild" çalıştırın (klasörü ekler), sonra yeniden isteyin.') };
    return { kind: info.kind, command: 'android\\gradlew.bat -p android assembleRelease', output: 'android/app/build/outputs/apk/release/app-release.apk', note: say('A release build uses the signing set in android/app/build.gradle.', 'Release derlemesi android/app/build.gradle içindeki imzayı kullanır.') };
  }
  return { kind: info?.kind || null, command: '', output: '', note: say('No ready recipe for this kind of project; write the command yourself.', 'Bu tür proje için hazır tarif yok; komutu kendiniz yazın.') };
}

/** Adds the Unity build script once; an existing file is left as it is. */
export async function addUnityScript(root) {
  const file = path.join(root, ...UNITY_SCRIPT.split('/'));
  if (await exists(file)) return { path: UNITY_SCRIPT, added: false };
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, UNITY_SOURCE, { flag: 'wx' });
  return { path: UNITY_SCRIPT, added: true };
}
