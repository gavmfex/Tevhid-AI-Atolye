import { randomUUID } from 'node:crypto';
import { say } from './util.mjs';

export class NativeSettings {
  constructor(send, changed) { this.send = send; this.changed = changed; this.value = { available: false, winKey: false }; this.pending = new Map(); }
  receive(event) {
    if (event.type !== 'native-settings') return;
    this.value = { available: event.available === true, winKey: event.winKey === true, ...(event.error ? { error: String(event.error) } : {}) };
    this.changed(this.value);
    const pending = this.pending.get(event.requestId);
    if (pending) { clearTimeout(pending.timer); this.pending.delete(event.requestId); event.error ? pending.reject(new Error(event.error)) : pending.resolve(this.value); }
  }
  set(winKey) {
    if (typeof winKey !== 'boolean') throw new Error(say('Choose whether the Win key should show the workshop.', "Win tuşunun Stüdyoyu gösterip göstermeyeceğini seçin."));
    if (!this.value.available) throw new Error(say('The Windows shortcut is not available.', "Windows kısayolu kullanılamıyor."));
    if (this.pending.size) throw new Error(say('A shortcut change is already in progress.', "Bir kısayol değişikliği zaten sürüyor."));
    const requestId = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(requestId); reject(new Error(say('Windows did not confirm the change. Check the shortcut setting again.', "Windows değişikliği onaylamadı. Kısayol ayarını yeniden kontrol edin."))); }, 5000);
      this.pending.set(requestId, { resolve, reject, timer });
      this.send({ type: 'native-settings', requestId, winKey });
    });
  }
  close() { for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error(say('The workshop is closing.', "Stüdyo kapanıyor."))); } this.pending.clear(); }
}
