// Telefon Ekranı: USB ile bağlı Android cihazdan `adb exec-out screencap -p` ile PNG alır ve sürükle-bırak
// eklerle aynı yere (inbox/attachments/<gün>/Telefon-….png) kaydeder. Sohbet yazma kutusundaki telefon düğmesi,
// Telefon Ekranı sayfası (#/telefon) ve genel kısayol (varsayılan Ctrl+Alt+P, screen-keys.ps1) bunu kullanır.
import { execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import path from 'node:path';

const exists = file => access(file).then(() => true, () => false);
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
export const DEFAULT_PHONE_HOTKEY = 'Ctrl+Alt+P';

/** The SDK's adb.exe when present, else `adb` on PATH (as the former beyin/araclar script did). */
async function findAdb(env = process.env) {
  const roots = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT, env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Android', 'Sdk')].filter(Boolean);
  for (const root of roots) {
    const file = path.join(root, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
    if (await exists(file)) return { file, prefix: [] };
  }
  return { file: 'adb', prefix: [] };
}

/** Lines of `adb devices -l` → [{ serial, state, model, emulator }]. */
export function parseDevices(output) {
  const lines = String(output).split(/\r?\n/).map(line => line.trim());
  const start = lines.findIndex(line => line.startsWith('List of devices'));
  return lines.slice(start + 1).filter(line => line && !line.startsWith('*')).map(line => {
    const [serial, state, ...rest] = line.split(/\s+/);
    const model = rest.find(part => part.startsWith('model:'))?.slice(6).replaceAll('_', ' ') || serial;
    return { serial, state, model, emulator: serial.startsWith('emulator-') };
  });
}

const MODIFIERS = { ctrl: 2, control: 2, alt: 1, shift: 4, win: 8 };
/** "Ctrl+Alt+P" → { label, modifiers, key } for RegisterHotKey (MOD_* flags, virtual-key code); null when not usable.
 * At least one of Ctrl and Alt is needed, so a plain letter is never taken from other programs. */
export function parseHotkey(text) {
  if (typeof text !== 'string' || text.length > 40) return null;
  const parts = text.split('+').map(part => part.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  let modifiers = 0; const names = [];
  for (const part of parts.slice(0, -1)) {
    const flag = MODIFIERS[part.toLowerCase()];
    if (!flag || modifiers & flag) return null;
    modifiers |= flag;
  }
  if (!(modifiers & 3)) return null;
  for (const [name, flag] of [['Ctrl', 2], ['Alt', 1], ['Shift', 4], ['Win', 8]]) if (modifiers & flag) names.push(name);
  const last = parts.at(-1).toUpperCase();
  let key;
  if (/^[A-Z0-9]$/.test(last)) key = last.charCodeAt(0);
  else if (/^F([1-9]|1\d|2[0-4])$/.test(last)) key = 0x6f + Number(last.slice(1));
  else return null;
  return { label: [...names, last].join('+'), modifiers, key };
}

/**
 * adb: { file, prefix } to call instead of the found adb (tests pass a fake one).
 * take({ serial, first }) → the saved attachment ({ path, name, size, device }), or { choose: devices } when several
 * phones are ready and none was named (`first` takes the first one instead). status() → { adb, devices }.
 */
export function createPhoneScreenshot({ attachments, adb: fixed = null, env = process.env }) {
  let busy = false;
  const run = (command, args, { encoding = 'utf8', timeout = 15000 } = {}) => new Promise((resolve, reject) =>
    execFile(command.file, [...command.prefix, ...args], { encoding, timeout, windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => error ? reject(error) : resolve(stdout)));
  const list = async adb => parseDevices(await run(adb, ['devices', '-l']).catch(error => {
    if (error.code === 'ENOENT') throw fail('adb bulunamadı. Android SDK platform-tools kurulu olmalı.', 404);
    throw fail('adb çalışmadı. Telefonu çıkarıp yeniden tak.', 502);
  }));

  async function status() {
    try {
      const devices = await list(fixed || await findAdb(env));
      return { adb: true, devices: devices.map(({ serial, state, model, emulator }) => ({ serial, state, model, emulator })) };
    } catch (error) { return { adb: error.status !== 404, devices: [], error: error.message }; }
  }

  async function take({ serial, first = false } = {}) {
    if (busy) throw fail('Telefondan ekran görüntüsü zaten alınıyor.', 409);
    busy = true;
    try {
      const adb = fixed || await findAdb(env);
      const all = await list(adb);
      const ready = all.filter(device => device.state === 'device');
      if (!ready.length) {
        if (all.some(device => device.state === 'unauthorized')) throw fail('Telefon izin bekliyor. Telefonda çıkan "USB hata ayıklamaya izin ver" sorusunu onayla.', 409);
        throw fail('Telefon bulunamadı. Telefonun bağlı ve USB hata ayıklamanın açık olduğuna bak.', 404);
      }
      let device;
      if (serial) {
        device = ready.find(item => item.serial === serial);
        if (!device) throw fail('Seçilen telefon artık bağlı değil.', 404);
      } else {
        // A real phone comes before an emulator; several phones → the user picks one.
        const phones = ready.filter(item => !item.emulator);
        if (phones.length > 1 && !first) return { choose: phones.map(({ serial: id, model }) => ({ serial: id, model })) };
        device = phones[0] || ready[0];
      }
      const data = await run(adb, ['-s', device.serial, 'exec-out', 'screencap', '-p'], { encoding: 'buffer', timeout: 20000 })
        .catch(() => { throw fail('Ekran görüntüsü alınamadı. Telefonun kilidini açıp yeniden dene.', 502); });
      if (!Buffer.isBuffer(data) || data.length < 100) throw fail('Ekran görüntüsü alınamadı. Telefonun kilidini açıp yeniden dene.', 502);
      try {
        return { ...await attachments.save(data, 'Telefon'), device: device.model };
      } catch (error) {
        if (error?.status) throw error;
        throw fail('Telefondan gelen görüntü okunamadı.', 502);
      }
    } finally { busy = false; }
  }
  return { take, status };
}
