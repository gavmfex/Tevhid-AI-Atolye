import path from 'node:path';
import { createHash } from 'node:crypto';
import { readJson, saveJson, say } from './util.mjs';

const hash = (scope, image) => createHash('sha256').update(JSON.stringify([scope, image])).digest('hex');
const invalid = () => Object.assign(new Error(say('Invalid image revision.', 'Görsel revizesi geçersiz.')), { status: 400 });
const text = (value, limit, empty = false) => typeof value === 'string' && value.length <= limit && (empty || value.length > 0) && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value);
// Kept in step with src/desktop/annotate.ts (Tool, HEX, MAX_SIZE, MAX_POINTS, MAX_STROKES, MAX_STROKE_POINTS).
const TOOLS = ['arrow', 'circle', 'rect', 'pin', 'text'], HEX = /^#[0-9a-f]{6}$/i, MAX_SIZE = 40, MAX_POINTS = 4000, MAX_STROKES = 600, MAX_STROKE_POINTS = 150_000;
const size = value => Number.isFinite(value) && value > 0 && value <= MAX_SIZE;
const imagePath = value => text(value, 2048) && path.isAbsolute(value) && !/[\r\n]/.test(value);

/** Editable annotations live in private runtime state, independently of the exported PNG. */
export class ImageRevisions {
  constructor(stateDir) { this.folder = path.join(stateDir, 'image-revisions'); this.writes = Promise.resolve(); }
  file(id) { return path.join(this.folder, `${id}.json`); }
  async get(scope, image) {
    if (!text(scope, 200, true) || !text(image, 4096)) throw invalid();
    await this.writes.catch(() => {});
    let draft = await readJson(this.file(hash(scope, image)), null);
    if (draft?.ref && /^[a-f0-9]{64}$/.test(draft.ref)) draft = await readJson(this.file(draft.ref), null);
    return draft?.version === 1 && draft.scope === scope ? draft : null;
  }
  save(data = {}) {
    const { scope = '', identity, source, width, height, note = '', marks, strokes = [], output } = data;
    if (!text(scope, 200, true) || !text(identity, 4096) || !imagePath(source) || !text(note, 2000, true)
      || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 32768 || height > 32768 || width * height > 100_000_000
      || !Array.isArray(marks) || marks.length > 100 || !Array.isArray(strokes) || strokes.length > MAX_STROKES || (output !== undefined && !imagePath(output))) throw invalid();
    const inside = point => Array.isArray(point) && point.length === 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]) && point[0] >= 0 && point[1] >= 0 && point[0] <= width && point[1] <= height;
    const clean = marks.map(mark => {
      if (!mark || !TOOLS.includes(mark.tool) || !text(mark.note, 400, true) || !inside([mark.x1, mark.y1]) || !inside([mark.x2, mark.y2])
        || (mark.color !== undefined && !(typeof mark.color === 'string' && HEX.test(mark.color))) || (mark.size !== undefined && !size(mark.size))) throw invalid();
      const clean = { tool: mark.tool, x1: mark.x1, y1: mark.y1, x2: mark.x2, y2: mark.y2, note: mark.note };
      if (mark.color !== undefined) clean.color = mark.color;
      if (mark.size !== undefined) clean.size = mark.size;
      return clean;
    });
    // The paint layer: brush and eraser strokes, each a list of points in image pixels.
    let total = 0;
    const paint = strokes.map(stroke => {
      if (!stroke || !['paint', 'erase'].includes(stroke.mode) || typeof stroke.color !== 'string' || !HEX.test(stroke.color) || !size(stroke.size)
        || !Array.isArray(stroke.points) || !stroke.points.length || stroke.points.length > MAX_POINTS || !stroke.points.every(inside)) throw invalid();
      if ((total += stroke.points.length) > MAX_STROKE_POINTS) throw invalid();
      return { mode: stroke.mode, color: stroke.color, size: stroke.size, points: stroke.points.map(([x, y]) => [x, y]) };
    });
    const id = hash(scope, identity), draft = { version: 1, scope, identity, source, width, height, marks: clean, ...(paint.length ? { strokes: paint } : {}), note, updated: new Date().toISOString() };
    this.writes = this.writes.catch(() => {}).then(async () => {
      await saveJson(this.file(id), draft);
      if (output && hash(scope, output) !== id) await saveJson(this.file(hash(scope, output)), { ref: id });
      return draft;
    });
    return this.writes;
  }
}
