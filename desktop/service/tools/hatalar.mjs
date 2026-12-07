#!/usr/bin/env node
// Tevhid AI Stüdyo · hata özeti
// Recent errors of one game project, short and without repeats, for an agent that is
// debugging: Unity Editor.log (when it belongs to this project), the project's own Logs/*.log
// from batch builds, and Android logcat errors of the project's app on connected devices.
// Nothing is sent anywhere; it only reads local files and adb. Output is capped (~2K tokens).
//
//   node hatalar.mjs [proje-klasörü] [--son <dakika>]
//
// This file is copied to ~/.atolye/araclar/ so agents can run it from any project.
import { execFile } from 'node:child_process';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LIMIT = 6500, PER_SOURCE = 14, LINE = 260;
const run = (file, args, timeout = 8000) => new Promise(resolve => execFile(file, args, { windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => resolve(error && !stdout ? null : String(stdout))));
const read = file => readFile(file).then(buffer => buffer.toString('utf8').replace(/\0/g, ''), () => null);
const exists = file => stat(file).then(() => true, () => false);
const same = async (a, b) => {
  const norm = value => path.resolve(value).replace(/[\\/]+$/, '').toLowerCase();
  if (norm(a) === norm(b)) return true;
  const [x, y] = await Promise.all([realpath(a).catch(() => a), realpath(b).catch(() => b)]);
  return norm(x) === norm(y);
};

// Lines that start an error, and lines that only repeat bookkeeping.
const ERROR = /error CS\d+|Exception\b|\bERROR\b|\bError\b|\bFAILURE\b|\bfailed\b|BuildFailed|Gradle build failed|Crash|FATAL|AndroidRuntime/;
const NOISE = /\b0 errors?\b|errors?: 0\b|Error(?:s)? \(0\)|-logFile|debug\.log|ErrorHandling|LogError\(|Shader warning|^\s*at UnityEngine\.Debug|UnityEngine\.StackTraceUtility|Refreshing native plugins|CleanupMono|StartBugReporterOnCrash|CurlRequestCache/;
const STACK = /^\s+at |^\s*\w[\w.<>`]*[.:]\w+ ?\(.*\)\s*(?:\(at .+\))?$|^\s*\(at .+:\d+\)/;
const strip = line => line.replace(/^\d\d-\d\d \d\d:\d\d:\d\d\.\d+\s+\d+\s+\d+\s+[A-Z]\s+/, '').replace(/^\[[\d:. -]+\]\s*/, '').replace(/0x[0-9a-f]+/gi, '0x…').trim();
const clip = line => line.length > LINE ? line.slice(0, LINE - 1) + '…' : line;

/** Unique errors in order of last appearance, each with up to two stack lines and a repeat count. */
export function summarize(text, { tail = 4000 } = {}) {
  const lines = String(text || '').split(/\r?\n/).slice(-tail);
  const found = new Map();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!ERROR.test(line) || NOISE.test(line) || STACK.test(line)) continue;
    const head = clip(strip(line));
    if (!head) continue;
    const stack = [];
    for (let j = i + 1; j < lines.length && stack.length < 2 && STACK.test(lines[j]); j++) stack.push(clip(lines[j].trim()));
    // Numbers that change between repeats (ids, addresses, timings) do not make a new error.
    const key = head.replace(/\d+/g, '#');
    const item = found.get(key) || { head, stack, count: 0 };
    item.count++; item.last = i;
    found.delete(key); found.set(key, item);
  }
  return [...found.values()].slice(-PER_SOURCE).map(item => [`- ${item.head}${item.count > 1 ? ` (×${item.count})` : ''}`, ...item.stack.map(line => `    ${line}`)].join('\n'));
}

async function androidPackage(folder) {
  const unity = await read(path.join(folder, 'ProjectSettings', 'ProjectSettings.asset'));
  const fromUnity = unity && /applicationIdentifier:\s*\n(?:\s+\w+:.*\n)*?\s+Android:\s*(\S+)/.exec(unity)?.[1];
  if (fromUnity) return fromUnity;
  const app = JSON.parse(await read(path.join(folder, 'app.json')) || '{}');
  if (app.expo?.android?.package) return app.expo.android.package;
  const gradle = await read(path.join(folder, 'android', 'app', 'build.gradle'));
  return gradle && /applicationId\s+["']([^"']+)/.exec(gradle)?.[1] || null;
}

function adbPath() {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk');
  return path.join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
}

async function android(folder) {
  const adb = adbPath();
  if (!(await exists(adb))) return [];
  const devices = ((await run(adb, ['devices'])) || '').split(/\r?\n/).slice(1).map(line => line.split('\t')).filter(([, state]) => state === 'device').map(([serial]) => serial);
  if (!devices.length) return [];
  const pkg = await androidPackage(folder);
  const sections = [];
  for (const serial of devices.slice(0, 3)) {
    const pid = pkg ? ((await run(adb, ['-s', serial, 'shell', 'pidof', pkg])) || '').trim().split(/\s+/)[0] : '';
    const logs = await run(adb, ['-s', serial, 'logcat', '-d', '-t', '3000', ...(pid ? [`--pid=${pid}`] : []), '*:E']) || '';
    const crash = await run(adb, ['-s', serial, 'logcat', '-d', '-b', 'crash', '-t', '200']) || '';
    // Without a running app, keep only lines about this app or the engines it uses.
    const mine = line => pid || !pkg || line.includes(pkg) || /\b(Unity|ReactNativeJS|AndroidRuntime|libc|DEBUG)\b/.test(line);
    const errors = summarize([...logs.split(/\r?\n/).filter(mine), ...crash.split(/\r?\n/).filter(mine)].join('\n'));
    sections.push({ title: `Android ${serial}${pkg ? ` · ${pkg}${pid ? ` (çalışıyor, pid ${pid})` : ' (şu an çalışmıyor)'}` : ''}`, errors });
  }
  return sections;
}

async function unity(folder, since) {
  const sections = [];
  const isUnity = await exists(path.join(folder, 'ProjectSettings', 'ProjectVersion.txt'));
  if (!isUnity) return sections;
  const editor = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Unity', 'Editor');
  for (const name of ['Editor.log', 'Editor-prev.log']) {
    const file = path.join(editor, name), text = await read(file);
    if (!text) continue;
    const project = /-projectpath\s*\r?\n\s*(.+)/i.exec(text.slice(0, 20000))?.[1]?.trim();
    if (!project || !(await same(project, folder))) continue;
    const modified = (await stat(file)).mtime;
    sections.push({ title: `Unity ${name} · ${modified.toLocaleString('tr-TR')}`, errors: summarize(text) });
    break;
  }
  // Batch builds write their own logs (-logFile Logs/…); the most recent few.
  const logs = path.join(folder, 'Logs');
  const files = await Promise.all((await readdir(logs).catch(() => [])).filter(name => name.endsWith('.log') && !/^(AssetImportWorker|shadercompiler|Editor)/i.test(name)).map(async name => ({ name, time: (await stat(path.join(logs, name))).mtimeMs })));
  for (const file of files.filter(item => item.time >= since).sort((a, b) => b.time - a.time).slice(0, 3)) {
    const errors = summarize(await read(path.join(logs, file.name)));
    if (errors.length) sections.push({ title: `Logs/${file.name} · ${new Date(file.time).toLocaleString('tr-TR')}`, errors });
  }
  return sections;
}

/** The whole report as text. */
export async function collect(folder, { minutes = 24 * 60 } = {}) {
  folder = path.resolve(folder);
  const since = Date.now() - minutes * 60000;
  const sections = [...await unity(folder, since), ...await android(folder)];
  const lines = [`# Hata özeti · ${path.basename(folder)} · ${new Date().toLocaleString('tr-TR')}`];
  if (!sections.length) lines.push('', 'Bu proje için okunacak kayıt bulunamadı (Unity Editor.log başka projeye ait olabilir, Logs/ boş, bağlı Android cihazı yok).');
  for (const section of sections) lines.push('', `## ${section.title}`, ...(section.errors.length ? section.errors : ['Hata yok.']));
  let text = lines.join('\n');
  if (text.length > LIMIT) text = text.slice(0, LIMIT) + '\n… (kısaltıldı)';
  return text + '\n';
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const minutes = args.includes('--son') ? Number(args[args.indexOf('--son') + 1]) || 1440 : 1440;
  const folder = args.find((arg, i) => !arg.startsWith('--') && args[i - 1] !== '--son') || process.cwd();
  process.stdout.write(await collect(folder, { minutes }));
}
