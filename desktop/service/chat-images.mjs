import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { imageExtension, MAX_IMAGE_BYTES } from './attachments.mjs';

// Pictures in a visual chat. The message box puts attached files' paths on the message's last lines: the agent
// gets the pictures among them as images too, so it sees them at once (Claude Code shrinks oversized ones itself).
// The paths stay in the text, where the chat draws them as the picture: the agent still needs them to work on the
// file, for example in Blender. What a tool returns as a picture is saved beside the chat, so its card can show it.

const MAX_IMAGES = 10;
const MAX_TOOL_IMAGES = 4;
const ABSOLUTE = /^(?:[A-Za-z]:[\\/]|\\\\|\/)/;
const IMAGE_NAME = /\.(?:png|jpe?g|gif|webp)$/i;
// The API refuses a type that does not match the bytes, so the file's own bytes decide, not its name.
const MEDIA_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };

/** The attached pictures' paths: the message's last paragraph, when every line of it is an absolute path. */
export function attachedImages(text) {
  const lines = String(text).split('\n\n').at(-1).split('\n').map(line => line.trim().replace(/^"(.*)"$/, '$1'));
  if (!lines.every(line => ABSOLUTE.test(line))) return [];
  return [...new Set(lines.filter(line => IMAGE_NAME.test(line)))].slice(0, MAX_IMAGES);
}

/** The attached pictures that can be sent; one that cannot be read, or is not really a picture, stays a path in the text. */
async function readImages(text) {
  const images = [];
  for (const file of attachedImages(text)) {
    try {
      if ((await stat(file)).size > MAX_IMAGE_BYTES) continue;
      const data = await readFile(file), type = MEDIA_TYPES[imageExtension(data)];
      if (type) images.push({ file, type, data });
    } catch { continue; }
  }
  return images;
}

/** What goes to Claude Code as the message's content: the text alone, or the text and its pictures. */
export async function messageContent(text) {
  const blocks = (await readImages(text)).map(({ type, data }) => ({ type: 'image', source: { type: 'base64', media_type: type, data: data.toString('base64') } }));
  return blocks.length ? [{ type: 'text', text }, ...blocks] : text;
}

/** The same message as Codex takes it: the text and its pictures by path. */
export async function codexInput(text) {
  return [{ type: 'text', text, text_elements: [] }, ...(await readImages(text)).map(({ file }) => ({ type: 'localImage', path: file }))];
}

const toolImageFolder = (folder, chatId) => path.join(folder, 'images', chatId);

/** Saves the pictures in a tool's result (Claude's and MCP's forms) and returns their paths. */
export async function saveToolImages(folder, chatId, toolId, content) {
  if (!Array.isArray(content)) return [];
  const saved = [];
  for (const item of content.filter(entry => entry?.type === 'image').slice(0, MAX_TOOL_IMAGES)) {
    const encoded = item.source?.data ?? item.data;
    if (typeof encoded !== 'string') continue;
    try {
      const data = Buffer.from(encoded, 'base64');
      if (data.length > MAX_IMAGE_BYTES) continue;
      const file = path.join(toolImageFolder(folder, chatId), `${String(toolId).replace(/[^\w-]/g, '_')}-${saved.length}${imageExtension(data)}`);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, data);
      saved.push(file);
    } catch { continue; }
  }
  return saved;
}

export const forgetToolImages = (folder, chatId) => rm(toolImageFolder(folder, chatId), { recursive: true, force: true });
