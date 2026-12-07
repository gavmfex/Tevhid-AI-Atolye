import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { beyinShown } from './beyin-notify.mjs';
import { Thumbs, thumbWidth } from './mobile-thumbs.mjs';
import { body, json, publicError, readJson, saveJson, say, within } from './util.mjs';

/**
 * Phone access (2026-11-28): the Workshop on the user's phone, away from the computer, without a Claude account.
 * A small server of its own, only on 127.0.0.1 and only while switched on in Settings; Tailscale brings it to the
 * phone (`tailscale serve --bg <port>`: HTTPS on the private tailnet, no port opened to the internet). The Workshop's
 * own PIN signs a phone in: the PIN is kept as an scrypt hash, a signed-in phone gets a random HttpOnly cookie
 * (only its hash is kept), and five wrong PINs lock sign-in for ten minutes. The page (mobile-page/, inside the service folder so a deploy carries it) shows every
 * chat with the working ones on top, a chat to read and write, a waiting question full screen, and Bitenler.
 * Not the Telefon Ekranı (phone.mjs), which shows the Android phone a game runs on.
 */

const STATE_FILE = 'mobile.json';
export const MOBILE_PORT = 47100;
const COOKIE = 'atolye_cepte';
const PAGE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'mobile-page');
const PAGE_TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif', '.bmp': 'image/bmp' };
const MAX_FAILS = 5, LOCK_MS = 10 * 60000, DEVICE_DAYS = 30, MAX_DEVICES = 10, MAX_IMAGE = 25 * 1024 * 1024;
const MESSAGES_SHOWN = 120, TEXT_SHOWN = 20000;
const scrypt = promisify(scryptCallback);
const hashToken = value => createHash('sha256').update(value).digest('hex');
const pinHash = async (pin, salt) => (await scrypt(pin, Buffer.from(salt, 'hex'), 32)).toString('hex');
const failure = (status, en, tr) => Object.assign(new Error(say(en, tr)), { status });
/** A PIN is 6 to 12 digits: with five tries per ten minutes, guessing one takes years. */
export const validPin = pin => typeof pin === 'string' && /^\d{6,12}$/.test(pin);
/** Hosts the page may be asked for: the computer itself, or its Tailscale name (`<pc>.<tailnet>.ts.net`). */
export const allowedHost = host => {
  const name = String(host || '').toLowerCase().replace(/:\d+$/, '');
  return name === '127.0.0.1' || name === 'localhost' || /^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/.test(name);
};
const cookieOf = request => String(request.headers.cookie || '').split(/;\s*/).map(part => part.split('=')).find(([key]) => key === COOKIE)?.[1] || '';
const sameOrigin = request => !request.headers.origin || request.headers.origin === `https://${request.headers.host}` || request.headers.origin === `http://${request.headers.host}`;

/** Tailscale addresses of this computer (100.64.0.0/10), to show in Settings. */
export const tailscaleAddresses = (interfaces = os.networkInterfaces()) => Object.values(interfaces).flat()
  .filter(item => item?.family === 'IPv4' && /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(item.address)).map(item => item.address);

/** A chat as the phone lists it: its state in one word (working, question, done). */
export function chatBrief(session, { waiting = 0, group = '', project = '' } = {}) {
  // Only an open question panel counts as a question: `attention` also marks an answer the user has not read yet.
  const status = waiting ? 'question' : session.activity === 'working' ? 'working' : 'done';
  return { id: session.id, name: session.name, agent: session.agent, project, group, status, waiting, archived: !!session.archived, open: !!session.open, conductor: !!session.conductor, updatedAt: session.updatedAt || session.lastOutputAt || session.createdAt || null, preview: String(session.preview || session.firstPrompt || '').slice(0, 160), canWrite: session.view === 'gui' };
}

/**
 * A visual chat's messages for the phone: text, the questions it asked and a short line for each tool used. A Workshop
 * notice and its turn stay in the background as on the desktop (beyin-notify.mjs beyinShown); `beyin`: the Beyin chat,
 * whose Workshop tool calls are not counted.
 */
export function phoneMessages(messages, { working = false, beyin = false } = {}) {
  const shown = [];
  for (const message of beyinShown(messages, { working, tools: beyin }).slice(-MESSAGES_SHOWN)) {
    if (message.role === 'user') shown.push({ id: message.id, at: message.at, role: 'user', text: String(message.text || '').slice(0, TEXT_SHOWN) });
    else if (message.role === 'assistant') {
      const blocks = message.blocks || [];
      const text = blocks.filter(block => block.type === 'text' && block.text).map(block => block.text).join('\n\n');
      const tools = blocks.filter(block => block.type === 'tool' && block.name !== 'AskUserQuestion').length;
      if (text || tools) shown.push({ id: message.id, at: message.at, role: 'assistant', text: text.slice(0, TEXT_SHOWN), tools });
    } else if (message.role === 'permission' && message.permission) {
      const { permission } = message;
      if (permission.toolName === 'AskUserQuestion') shown.push({ id: message.id, at: message.at, role: 'question', status: permission.status, requestId: permission.requestId, questions: (permission.input?.questions || []).map(item => ({ header: String(item.header || ''), question: String(item.question || '') })), answers: permission.answers || null });
      // A waiting approval is a card with buttons on the phone; one already given is a line saying how it went.
      else if (permission.status === 'pending') shown.push({ id: message.id, at: message.at, role: 'approval', status: permission.status, ...approvalOf(permission.requestId, permission) });
      else shown.push({ id: message.id, at: message.at, role: 'note', text: `${APPROVAL_DONE[permission.status] || say('Permission asked', 'İzin istendi')}: ${permission.toolName === 'ExitPlanMode' ? say('plan', 'plan') : permission.toolName}`, status: permission.status });
    } else if (message.role === 'error') shown.push({ id: message.id, at: message.at, role: 'error', text: String(message.text || '').slice(0, 2000) });
  }
  return shown;
}

/** What an approval asks, in a few words: the command, file or address, and a plan's text (2026-11-30). */
export function approvalOf(requestId, permission = {}, request = {}) {
  const input = permission.input || request.input || {};
  const tool = String(permission.toolName || request.toolName || '');
  const plan = tool === 'ExitPlanMode' || request.plan === true;
  const detail = String(input.command || input.file_path || input.notebook_path || input.url || input.pattern || input.path || permission.description || '').slice(0, 600);
  return { requestId, kind: plan ? 'plan' : 'tool', tool: tool || say('Permission', 'İzin'), detail, ...(plan ? { plan: String(input.plan || '').slice(0, 8000) } : {}) };
}
const APPROVAL_DONE = { allowed: 'İzin verildi', always: 'Hep izin verildi', denied: 'Reddedildi', revise: 'Düzeltme istendi' };
const APPROVAL_DECISIONS = { tool: ['allow', 'deny'], plan: ['allow', 'deny'] };

export class Mobile {
  /**
   * `sessions` and `gui`: the Workshop's chats; `layout()`: the user's chat groups; `projects()`: [{ path, title }];
   * `bitenler`: Beyin's finished work; `roots()`: folders whose pictures the phone may open.
   */
  constructor({ stateDir, sessions, gui, bitenler = null, layout = () => null, projects = async () => [], roots = async () => [], now = () => Date.now(), tailscale = defaultTailscale, port = null, thumbs = null }) {
    Object.assign(this, { portOverride: port, thumbs: thumbs || new Thumbs({ dir: path.join(stateDir, 'cepte-onizleme') }), file: path.join(stateDir, STATE_FILE), sessions, gui, bitenler, layout, projects, roots, now, tailscale, state: null, server: null, error: '', fails: 0, lockedUntil: 0 });
  }
  async init() {
    const saved = await readJson(this.file, null);
    this.state = { enabled: false, port: MOBILE_PORT, pin: null, devices: [], ...(saved && typeof saved === 'object' ? saved : {}) };
    if (this.portOverride) this.state.port = this.portOverride;
    if (this.state.enabled && this.state.pin) await this.start().catch(() => {});
    return this;
  }
  save() { return saveJson(this.file, this.state); }

  /** What Settings shows: on or off, the port, whether a PIN is set, signed-in phones and the Tailscale address. */
  async status() {
    const tailscale = await this.tailscale().catch(() => null);
    const addresses = tailscaleAddresses();
    return { enabled: !!this.state.enabled, running: !!this.server, port: this.state.port, hasPin: !!this.state.pin, devices: this.liveDevices().length, error: this.error, tailscale: { addresses, name: tailscale?.name || '', url: tailscale?.name ? `https://${tailscale.name}` : '' }, command: `tailscale serve --bg ${this.state.port}` };
  }
  /** Settings: `pin` sets a new PIN (and signs every phone out), `enabled` starts or stops the server, `signOut` signs every phone out. */
  async configure({ enabled, pin, signOut } = {}) {
    if (pin !== undefined) {
      if (!validPin(pin)) throw failure(400, 'The PIN is 6 to 12 digits.', 'PIN 6–12 rakam olmalı.');
      const salt = randomBytes(16).toString('hex');
      this.state.pin = { salt, hash: await pinHash(pin, salt) };
      this.state.devices = [];
    }
    if (signOut === true) this.state.devices = [];
    if (typeof enabled === 'boolean') {
      if (enabled && !this.state.pin) throw failure(400, 'Set a PIN first.', 'Önce bir PIN belirleyin.');
      this.state.enabled = enabled;
    }
    await this.save();
    if (this.state.enabled && !this.server) await this.start().catch(() => {});
    if (!this.state.enabled && this.server) await this.stop();
    return this.status();
  }
  async start() {
    this.error = '';
    const server = http.createServer((request, response) => { void this.handle(request, response); });
    try {
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(this.state.port, '127.0.0.1', resolve); });
    } catch (error) {
      this.error = error.code === 'EADDRINUSE' ? say(`Port ${this.state.port} is in use by another program.`, `${this.state.port} portunu başka bir program kullanıyor.`) : publicError(error);
      throw error;
    }
    this.server = server;
  }
  async stop() {
    const server = this.server; this.server = null;
    if (!server) return;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  close() { return this.stop(); }

  liveDevices() {
    const oldest = this.now() - DEVICE_DAYS * 86400000;
    return (this.state.devices || []).filter(device => Date.parse(device.seen) >= oldest);
  }
  device(request) {
    const value = cookieOf(request);
    if (!value) return null;
    const hash = hashToken(value);
    const found = this.liveDevices().find(device => device.hash.length === hash.length && timingSafeEqual(Buffer.from(device.hash), Buffer.from(hash)));
    if (found && this.now() - Date.parse(found.seen) > 3600000) { found.seen = new Date(this.now()).toISOString(); void this.save(); }
    return found || null;
  }
  async login(request, response, data) {
    if (this.now() < this.lockedUntil) throw failure(429, 'Too many wrong PINs. Try again in a few minutes.', 'Çok fazla yanlış PIN. Birkaç dakika sonra yeniden deneyin.');
    const pin = typeof data.pin === 'string' ? data.pin.trim() : '';
    const right = !!this.state.pin && validPin(pin) && timingSafeEqual(Buffer.from(await pinHash(pin, this.state.pin.salt), 'hex'), Buffer.from(this.state.pin.hash, 'hex'));
    if (!right) {
      this.fails += 1;
      if (this.fails >= MAX_FAILS) { this.fails = 0; this.lockedUntil = this.now() + LOCK_MS; }
      throw failure(401, 'Wrong PIN.', 'PIN yanlış.');
    }
    this.fails = 0;
    const token = randomBytes(32).toString('base64url'), at = new Date(this.now()).toISOString();
    this.state.devices = [...this.liveDevices(), { id: randomBytes(6).toString('hex'), hash: hashToken(token), name: String(request.headers['user-agent'] || '').slice(0, 120), at, seen: at }].slice(-MAX_DEVICES);
    await this.save();
    const secure = /\.ts\.net(:\d+)?$/i.test(String(request.headers.host || '')) || request.headers['x-forwarded-proto'] === 'https';
    response.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${DEVICE_DAYS * 86400}${secure ? '; Secure' : ''}`);
    return { signedIn: true };
  }
  async logout(request, response) {
    const value = cookieOf(request);
    if (value) { const hash = hashToken(value); this.state.devices = this.liveDevices().filter(device => device.hash !== hash); await this.save(); }
    response.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
    return { signedIn: false };
  }

  async projectName(cwd) {
    const list = await this.projects().catch(() => []);
    const found = list.filter(item => item.path && within(path.resolve(item.path), path.resolve(cwd || ''))).sort((a, b) => b.path.length - a.path.length)[0];
    return found?.title || path.basename(cwd || '') || say('No project', 'Projesiz');
  }
  waiting(session) { return session.view === 'gui' ? this.gui.waitingQuestions(session) : []; }
  /** Approvals a visual chat waits for (a tool's permission or a plan), each as approvalOf() says. */
  approvals(session) {
    const chat = session.view === 'gui' ? this.gui.chats?.get(session.id) : null;
    if (!chat?.pending?.size) return [];
    const asked = new Map(chat.messages.filter(message => message.role === 'permission' && message.permission).map(message => [message.permission.requestId, message.permission]));
    return [...chat.pending].filter(([, request]) => !request.question).map(([requestId, request]) => approvalOf(requestId, asked.get(requestId), request));
  }
  /** Questions and approvals together: how many things this chat waits on the user for. */
  waitingCount(session) { return this.waiting(session).reduce((sum, item) => sum + Math.max(1, item.questions.length), 0) + this.approvals(session).length; }
  async brief(session) {
    const layout = this.layout();
    const home = layout?.layout?.homes?.[session.id] ?? layout?.homes?.[session.id];
    const folders = layout?.layout?.folders ?? layout?.folders ?? [];
    const project = await this.projectName(session.cwd);
    return chatBrief(session, { waiting: this.waitingCount(session), group: folders.find(item => item.id === home)?.title || project, project });
  }

  /** The first screen: Beyin, the working chats, the waiting questions, every chat (archived too) and Bitenler. */
  async home() {
    const all = this.sessions.list().filter(item => item.agent !== 'shell' && !item.netHidden);
    const chats = await Promise.all(all.map(item => this.brief(this.sessions.get(item.id))));
    chats.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    const questions = [];
    for (const chat of chats) for (const panel of this.waiting(this.sessions.get(chat.id))) questions.push({ chatId: chat.id, name: chat.name, requestId: panel.requestId, questions: panel.questions });
    const approvals = chats.flatMap(chat => this.approvals(this.sessions.get(chat.id)).map(item => ({ chatId: chat.id, name: chat.name, ...item })));
    const done = this.bitenler ? await this.bitenler.list().catch(() => null) : null;
    return {
      beyin: chats.find(chat => chat.conductor) || null,
      working: chats.filter(chat => chat.status === 'working'),
      questions, approvals, chats,
      bitenler: done ? { today: done.today, unread: done.unread, entries: done.entries.slice(0, 30).map(entry => ({ id: entry.id, date: entry.date, time: entry.time, title: entry.title, result: entry.result, image: entry.kind === 'image' ? entry.path : '', read: entry.read })) } : null,
    };
  }
  async chat(id) {
    const session = this.sessions.get(id);
    const brief = await this.brief(session);
    if (session.view !== 'gui') {
      const screen = await this.sessions.read(id).catch(() => null);
      return { chat: brief, messages: [], screen: String(screen?.screen || '').slice(-TEXT_SHOWN), working: brief.status === 'working', questions: [] };
    }
    const state = await this.gui.state(session);
    return { chat: brief, messages: phoneMessages(state.messages, { working: !!state.working, beyin: !!session.conductor }), working: !!state.working, questions: this.waiting(session), approvals: this.approvals(session) };
  }
  async send(id, text) {
    const message = typeof text === 'string' ? text.trim() : '';
    if (!message) throw failure(400, 'Write a message first.', 'Önce bir mesaj yazın.');
    if (message.length > 20000) throw failure(413, 'The message is too long.', 'Mesaj çok uzun.');
    let session = this.sessions.get(id);
    if (session.view !== 'gui') throw failure(400, 'This is a terminal chat; write to it on the computer.', 'Bu bir terminal sohbeti; ona bilgisayardan yazın.');
    if (!session.open) session = await this.sessions.resume(id);
    await this.gui.send(this.sessions.get(session.id), message);
    return { sent: true };
  }
  async answer(id, data) {
    const session = this.sessions.get(id);
    if (session.view !== 'gui') throw failure(400, 'This chat has no question.', 'Bu sohbette soru yok.');
    const requestId = String(data.requestId || '');
    if (!this.waiting(session).some(item => item.requestId === requestId)) throw failure(409, 'This question is no longer waiting.', 'Bu soru artık beklemiyor.');
    return data.skip === true ? this.gui.answer(session, requestId, 'deny') : this.gui.answer(session, requestId, 'answer', { answers: data.answers });
  }
  /** İzin ver / Reddet / Planı onayla from the phone: only for an approval this chat still waits for. */
  async approve(id, data) {
    const session = this.sessions.get(id);
    const requestId = String(data.requestId || '');
    const waiting = this.approvals(session).find(item => item.requestId === requestId);
    if (!waiting) throw failure(409, 'This approval is no longer waiting.', 'Bu onay artık beklemiyor.');
    if (!APPROVAL_DECISIONS[waiting.kind].includes(data.decision)) throw failure(400, 'Choose allow or deny.', 'İzin ver ya da reddet seçin.');
    return this.gui.answer(session, requestId, data.decision);
  }
  /**
   * For the phone's notifications (the Android app checks this while the app is closed): every recent chat in a few
   * fields. `done` grows each time the chat finishes a turn; `waiting` counts its questions and approvals.
   */
  pulse() {
    const since = this.now() - 3 * 86400000;
    const chats = this.sessions.list().filter(item => item.agent !== 'shell' && !item.netHidden && !item.archived && Date.parse(item.updatedAt || item.createdAt || 0) >= since).map(item => {
      const session = this.sessions.get(item.id), waiting = this.waitingCount(session);
      return { id: item.id, name: item.conductor ? 'Beyin' : item.name, status: chatBrief(session, { waiting }).status, waiting, done: session.completionVersion || 0, conductor: !!item.conductor };
    });
    return { at: new Date(this.now()).toISOString(), chats };
  }
  /** A picture a chat or Bitenler names, only inside the Workshop, a project or that chat's folders. */
  async image(request, response, file, chatId, width) {
    const type = IMAGE_TYPES[path.extname(String(file || '')).toLowerCase()];
    if (!type || !path.isAbsolute(String(file))) throw failure(404, 'Not a picture.', 'Resim değil.');
    const session = chatId ? this.sessions.get(chatId) : null;
    const places = [...await this.roots(), ...(session ? [session.cwd, ...(session.addDirs || [])] : [])].filter(Boolean);
    const actual = await realpath(file).catch(() => null);
    if (!actual) throw failure(404, 'Picture not found.', 'Resim bulunamadı.');
    let allowed = false;
    for (const place of places) if (within(await realpath(place).catch(() => path.resolve(place)), actual)) { allowed = true; break; }
    if (!allowed) throw failure(403, 'This picture is outside the Workshop.', 'Bu resim Atölye\'nin dışında.');
    const info = await stat(actual);
    if (!info.isFile() || info.size > MAX_IMAGE) throw failure(404, 'Picture not found.', 'Resim bulunamadı.');
    // A small copy when the page asks for a width (lists, chats, the zoom); the original otherwise ("Tam boy").
    const small = await this.thumbs.get(actual, thumbWidth(width)).catch(() => null);
    const sent = small || { file: actual, type, etag: `"${info.size.toString(36)}-${Math.round(info.mtimeMs).toString(36)}"` };
    const headers = { 'Cache-Control': 'private, max-age=600', ETag: sent.etag, 'X-Content-Type-Options': 'nosniff' };
    if (request.headers['if-none-match'] === sent.etag) { response.writeHead(304, headers); response.end(); return; }
    const size = small ? (await stat(small.file)).size : info.size;
    response.writeHead(200, { ...headers, 'Content-Type': sent.type, 'Content-Length': size });
    createReadStream(sent.file).pipe(response);
  }

  async page(response, pathname) {
    const name = pathname === '/' ? 'index.html' : pathname.slice(1);
    if (!/^[\w.-]+$/.test(name) || !PAGE_TYPES[path.extname(name)]) throw failure(404, 'Not found', 'Bulunamadı');
    const content = await readFile(path.join(PAGE_DIR, name)).catch(() => null);
    if (!content) throw failure(404, 'Not found', 'Bulunamadı');
    response.writeHead(200, { 'Content-Type': PAGE_TYPES[path.extname(name)], 'Cache-Control': 'no-cache', ...(name === 'sw.js' ? { 'Service-Worker-Allowed': '/' } : {}) });
    response.end(content);
  }

  async handle(request, response) {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      if (!allowedHost(request.headers.host)) throw failure(403, 'Unexpected host', 'Beklenmeyen adres');
      const url = new URL(request.url, 'http://atolye.local');
      const method = request.method || 'GET';
      if (!url.pathname.startsWith('/api/')) {
        if (method !== 'GET' && method !== 'HEAD') throw failure(405, 'Not allowed', 'İzin verilmiyor');
        return await this.page(response, url.pathname);
      }
      if (method !== 'GET' && (!sameOrigin(request) || !/^application\/json\b/.test(String(request.headers['content-type'] || '')))) throw failure(403, 'Not allowed', 'İzin verilmiyor');
      const data = method === 'POST' ? await body(request, 64 * 1024) : {};
      if (method === 'POST' && url.pathname === '/api/login') return json(response, 200, await this.login(request, response, data));
      if (!this.device(request)) throw failure(401, 'Sign in with the Workshop PIN.', 'Atölye PIN\'iyle giriş yapın.');
      if (method === 'POST' && url.pathname === '/api/logout') return json(response, 200, await this.logout(request, response));
      if (method === 'GET' && url.pathname === '/api/me') return json(response, 200, { signedIn: true });
      if (method === 'GET' && url.pathname === '/api/home') return json(response, 200, await this.home());
      if (method === 'GET' && url.pathname === '/api/image') return await this.image(request, response, url.searchParams.get('path'), url.searchParams.get('chat'), url.searchParams.get('w'));
      if (method === 'GET' && url.pathname === '/api/pulse') return json(response, 200, this.pulse());
      const chatRoute = /^\/api\/chats\/([\w-]+)(?:\/(send|answer|approve))?$/.exec(url.pathname);
      if (chatRoute && method === 'GET' && !chatRoute[2]) return json(response, 200, await this.chat(chatRoute[1]));
      if (chatRoute && method === 'POST' && chatRoute[2] === 'send') return json(response, 200, await this.send(chatRoute[1], data.text));
      if (chatRoute && method === 'POST' && chatRoute[2] === 'answer') return json(response, 200, await this.answer(chatRoute[1], data));
      if (chatRoute && method === 'POST' && chatRoute[2] === 'approve') return json(response, 200, await this.approve(chatRoute[1], data));
      throw failure(404, 'Not found', 'Bulunamadı');
    } catch (error) {
      if (response.headersSent) { response.destroy(); return; }
      const status = error.status || (/No chat|not found|bulunamad/i.test(String(error.message)) ? 404 : 500);
      json(response, status, { error: publicError(error) });
    }
  }
}

/** This computer's Tailscale name (MagicDNS), when the Tailscale app is installed and signed in. */
async function defaultTailscale() {
  const run = promisify(execFile);
  const { stdout } = await run('tailscale', ['status', '--json'], { timeout: 4000, windowsHide: true });
  const name = String(JSON.parse(stdout)?.Self?.DNSName || '').replace(/\.$/, '');
  return { name };
}
