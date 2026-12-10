import path from 'node:path';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { ROLE_FULL_ACCESS } from './roles.mjs';
import { RUN_MODES as ROLE_MODES } from './issues.mjs';

const SKILL_LINE = 'Önce `{beceri}` oku ve uygula.\n';
const preset = (root, [id, name, description]) => ({
  id, name, description, agent: 'codex', model: 'auto', effort: 'auto', permissionMode: 'full-access',
  mcp: ['3b-modelleme', 'animasyon'].includes(id) ? ['blender'] : [],
  skill: id === 'serbest' ? '' : path.join(root, '.agents', 'skills', `is-${id}`, 'SKILL.md'),
  message: `${id === 'serbest' ? '' : SKILL_LINE}Proje rehberi: {projeRehberi}\nBaşlangıç dosyası: [ilgili kaynak dosyası]\n\nTek hedef: `,
});
const EXAMPLES = [
  ['konsept-cizim', 'Konsept çizim', 'Görsel ve tasarım seçenekleri'],
  ['3b-modelleme', '3B modelleme', 'Onaylı çizimden modele'],
  ['ui-ux', 'UI/UX tasarım', 'Ekran ve kullanım akışı'],
  ['animasyon', 'Animasyon', 'Karakter ve hareket'],
  ['ses', 'Ses', 'Oyun sesleri ve konuşmalar'],
];

/** Separate from roles and production recipes: editable defaults for the new-chat screen.
 * A new install starts with only "Serbest"; a saved list (any computer) is never replaced. */
export function defaultWorkTypes(root) {
  return [preset(root, ['serbest', 'Serbest', 'Kendi hedefinle başla'])];
}

/** The former five presets, offered on request in Settings. A skill file that is not in this
 * installation (the public repository ships none) leaves the skill field and its message line empty. */
export function exampleWorkTypes(root) {
  return EXAMPLES.map(kind => {
    const type = preset(root, kind);
    return existsSync(type.skill) ? type : { ...type, skill: '', message: type.message.replace(SKILL_LINE, '') };
  });
}

const line = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const slug = value => value.toLocaleLowerCase('tr').replaceAll('ı', 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');
export async function workTypeGuide(root, cwd, projects = []) {
  const inside = folder => { const relative = path.relative(folder, cwd); return !relative || (!relative.startsWith('..') && !path.isAbsolute(relative)); };
  const project = projects.filter(item => inside(item.path)).sort((a, b) => b.path.length - a.path.length)[0];
  const names = [project?.title, path.basename(project?.path || cwd)].filter(Boolean).map(slug);
  const directory = path.join(root, 'knowledge');
  const files = await readdir(directory).catch(() => []);
  const guide = files.find(file => /^proje-rehberi-.+\.md$/.test(file) && names.includes(slug(file.slice(13, -3))));
  return { guide: guide ? path.join(directory, guide) : path.join(project?.path || cwd, 'AGENTS.md'), found: !!guide };
}
export function normalizeWorkTypes(input) {
  if (!Array.isArray(input)) throw new Error('İş türleri bir liste olmalı.');
  if (input.length > 40) throw new Error('En fazla 40 iş türü eklenebilir.');
  const seen = new Set();
  return input.map((item, index) => {
    const name = line(item?.name, 60);
    if (!name) throw new Error(`${index + 1}. iş türünün adı olmalı.`);
    const id = line(item.id, 60);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id) || seen.has(id)) throw new Error('İş türü kimlikleri benzersiz olmalı.');
    seen.add(id);
    const agent = item.agent === 'claude' ? 'claude' : 'codex';
    return {
      id, name, description: line(item.description, 160), agent, model: line(item.model, 100) || 'auto',
      effort: ['auto', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'].includes(item.effort) ? item.effort : 'auto',
      permissionMode: ROLE_MODES[agent].includes(item.permissionMode) ? item.permissionMode : ROLE_FULL_ACCESS[agent],
      mcp: [...new Set((Array.isArray(item.mcp) ? item.mcp : []).map(name => line(name, 80)).filter(Boolean))].slice(0, 40),
      skill: line(item.skill, 1000), message: String(item.message ?? '').slice(0, 12000),
    };
  });
}
