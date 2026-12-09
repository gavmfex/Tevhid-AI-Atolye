import { spawn } from 'node:child_process';
import { lstat, mkdir, readdir, readFile, realpath, stat, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gitInit, gitStatus, unityChecks } from './gitinfo.mjs';
import { Trees } from './trees.mjs';
import { searchFiles } from './search.mjs';
import { say } from './util.mjs';

// The project notebook ("Defter"): what the Workshop keeps beside each game in .atolye/ —
// guide details, scoped rules, handoff notes and application trees — with its Git state, an
// index page readable in Obsidian, and project-wide search. Local files only; no tokens.

const exists = file => stat(file).then(() => true, () => false);
const encode = file => file.split('/').map(encodeURIComponent).join('/');
const safeName = text => String(text).replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Proje';
const firstLine = async file => ((await readFile(file, 'utf8').catch(() => '')).replace(/^---[\s\S]*?\n---\n/, '').split('\n').find(line => line.trim()) || '').replace(/^#+\s*/, '').trim();

/** The notebook's front page: links to everything in .atolye/, written only when it changed. */
export async function writeIndex(project) {
  const base = path.join(project.path, '.atolye');
  await mkdir(base, { recursive: true });
  const section = async (folder, title, { newest = false, max = 40 } = {}) => {
    let names = (await readdir(path.join(base, folder)).catch(() => [])).filter(name => name.endsWith('.md'));
    names = newest ? names.sort().reverse().slice(0, max) : names.sort().slice(0, max);
    if (!names.length) return [];
    const rows = await Promise.all(names.map(async name => `- [${(await firstLine(path.join(base, folder, name))) || name.slice(0, -3)}](${encode(`${folder}/${name}`)})`));
    return [`## ${title}`, '', ...rows, ''];
  };
  const docs = (await readdir(path.join(project.path, 'docs')).catch(() => [])).filter(name => name.endsWith('.md')).sort();
  const text = [
    '---', `proje: ${JSON.stringify(project.title)}`, `klasor: ${JSON.stringify(project.path)}`, 'tur: proje-defteri', '---', '',
    `# ${project.title} · Proje Defteri`, '',
    'Atölye bu sayfayı kendiliğinden günceller. Ayrıntı dosyaları, kapsamlı kurallar, devir notları ve proje ağaçları buradan açılır; Obsidian\'da da okunur.', '',
    ...await section('bilgi', 'Proje bilgisi'),
    ...await section('kurallar', 'Kapsamlı kurallar'),
    ...await section('devir', 'Devir notları (en yeniler)', { newest: true, max: 30 }),
    ...await section('agaclar', 'Proje ağaçları'),
    ...(docs.length ? ['## Projedeki belgeler', '', 'Bunlar `.atolye` dışında, proje klasörünün `docs/` bölümünde:', '', ...docs.map(name => `- \`docs/${name}\``), ''] : []),
  ].join('\n');
  const file = path.join(base, 'Defter.md');
  if (await readFile(file, 'utf8').catch(() => null) !== text) await writeFile(file, text);
  return file;
}

/** Obsidian vaults this user has, from Obsidian's own list. */
export async function obsidianVaults(appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')) {
  const config = await readFile(path.join(appData, 'obsidian', 'obsidian.json'), 'utf8').then(JSON.parse, () => null);
  const list = Object.entries(config?.vaults || {}).map(([id, vault]) => ({ id, path: vault.path, open: !!vault.open, ts: vault.ts || 0 }));
  const present = [];
  for (const vault of list) if (vault.path && await exists(vault.path)) present.push({ ...vault, name: path.basename(vault.path) });
  return present.sort((a, b) => Number(b.open) - Number(a.open) || b.ts - a.ts);
}

/**
 * Makes the notebook reachable from an Obsidian vault: a link folder `Atölye/<project>` inside
 * the vault that points at the project's .atolye folder (nothing is copied). Returns the URI
 * that opens its front page.
 */
export async function linkObsidian(project, vault) {
  const target = path.join(project.path, '.atolye');
  await mkdir(target, { recursive: true });
  await writeIndex(project);
  const folder = path.join(vault.path, 'Atölye');
  const link = path.join(folder, safeName(project.title));
  const current = await lstat(link).catch(() => null);
  if (current) {
    const points = await realpath(link).catch(() => '');
    if (path.resolve(points).toLowerCase() !== path.resolve(await realpath(target)).toLowerCase()) throw new Error(say(`"${path.relative(vault.path, link)}" already exists in the vault and is not this project's notebook.`, `Kasada "${path.relative(vault.path, link)}" zaten var ve bu projenin defteri değil.`));
  } else {
    await mkdir(folder, { recursive: true });
    // A junction needs no administrator rights on Windows.
    await symlink(target, link, 'junction');
  }
  const file = `Atölye/${safeName(project.title)}/Defter`;
  return { vault: vault.name, link, uri: `obsidian://open?vault=${encodeURIComponent(vault.id)}&file=${encodeURIComponent(file)}` };
}

export class Defter {
  /** `projects()` lists the Workshop's project cards; `radar` searches past conversations. */
  constructor({ projects, radar, openUri = uri => spawn('explorer.exe', [uri], { detached: true, stdio: 'ignore' }).unref(), appData, interval = 120000 }) {
    Object.assign(this, { listProjects: projects, radar, openUri, appData });
    this.trees = new Map();
    // Trees already written once are kept current: a scene is re-read only when its file changed.
    this.timer = setInterval(() => { this.refreshTrees().catch(() => {}); }, interval);
    this.timer.unref();
  }

  async project(id) {
    const entity = (await this.listProjects()).find(item => item.id === id);
    if (!entity) throw Object.assign(new Error(say('Project card was not found.', 'Proje kartı bulunamadı.')), { status: 404 });
    return { id: entity.id, title: entity.title, path: entity.project.path, kind: entity.project.kind };
  }

  treesFor(project) {
    let trees = this.trees.get(project.id);
    if (!trees || trees.root !== project.path) { trees = new Trees(project.path, project.kind); this.trees.set(project.id, trees); }
    return trees;
  }

  async refreshTrees() {
    for (const entity of await this.listProjects()) {
      const project = { id: entity.id, title: entity.title, path: entity.project.path, kind: entity.project.kind };
      if (!(await exists(path.join(project.path, '.atolye', 'agaclar')))) continue;
      await this.treesFor(project).write().catch(() => {});
      await writeIndex(project).catch(() => {});
    }
  }

  async summary(id) {
    const project = await this.project(id);
    const [git, trees, vaults] = await Promise.all([gitStatus(project.path), this.treesFor(project).overview(), obsidianVaults(this.appData)]);
    const vault = vaults[0] || null;
    const link = vault && path.join(vault.path, 'Atölye', safeName(project.title));
    return {
      project, git, warnings: project.kind === 'unity' ? await unityChecks(project.path) : [], trees,
      obsidian: { vault: vault?.name || null, linked: !!(link && await lstat(link).catch(() => null)) },
      notebook: await exists(path.join(project.path, '.atolye', 'Defter.md')),
    };
  }

  /** Handles /api/defter/… and /api/search; returns false for other routes. */
  async handle(method, url, data, response, json) {
    if (method === 'GET' && url.pathname === '/api/search') {
      const query = (url.searchParams.get('q') || '').slice(0, 200);
      const only = url.searchParams.get('project');
      const projects = (await this.listProjects()).filter(item => !only || item.id === only);
      const files = [];
      let truncated = false;
      if (url.searchParams.get('files') !== '0') for (const entity of projects) {
        const result = await searchFiles(entity.project.path, query, { limit: Math.max(20, 200 - files.length) });
        files.push(...result.hits.map(hit => ({ ...hit, projectId: entity.id, projectTitle: entity.title })));
        truncated ||= result.truncated;
        if (files.length >= 200) break;
      }
      const chats = url.searchParams.get('chats') === '0' ? [] : await this.radar.search(query, { projectId: only || null });
      json(response, 200, { query, files, chats, truncated });
      return true;
    }
    const route = /^\/api\/defter\/([\w-]+)(?:\/(git-init|scene|codemap|trees|obsidian))?$/.exec(url.pathname);
    if (!route) return false;
    const [, id, action] = route;
    if (method === 'GET' && !action) { json(response, 200, await this.summary(id)); return true; }
    const project = await this.project(id);
    if (method === 'POST' && action === 'git-init') { json(response, 200, await gitInit(project.path, project.kind)); return true; }
    if (method === 'GET' && action === 'scene') { json(response, 200, await this.treesFor(project).scene(url.searchParams.get('path') || '')); return true; }
    if (method === 'POST' && action === 'trees') { const result = await this.treesFor(project).write(); await writeIndex(project); json(response, 200, result); return true; }
    if (method === 'POST' && action === 'obsidian') {
      const vault = (await obsidianVaults(this.appData))[0];
      if (!vault) throw new Error(say('No Obsidian vault was found. Open Obsidian once and create a vault.', 'Obsidian kasası bulunamadı. Obsidian\'ı bir kez açıp bir kasa oluşturun.'));
      const result = await linkObsidian(project, vault);
      if (data.open !== false) this.openUri(result.uri);
      json(response, 200, result); return true;
    }
    return false;
  }

  close() { clearInterval(this.timer); }
}
