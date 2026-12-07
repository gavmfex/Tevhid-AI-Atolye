import test from 'node:test';
import assert from 'node:assert/strict';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import { emojiKey, isSingleEmoji, splitEmoji, remarkAppEmoji } from '../../../src/desktop/appEmoji.ts';

const hast = markdown => {
  const processor = unified().use(remarkParse).use(remarkGfm).use(remarkAppEmoji).use(remarkRehype);
  return processor.runSync(processor.parse(markdown));
};
const find = (node, test, found = []) => { if (test(node)) found.push(node); for (const child of node.children || []) find(child, test, found); return found; };
const emojiSpans = tree => find(tree, node => node.type === 'element' && node.tagName === 'span' && node.properties?.dataEmoji);
const textOf = node => node.type === 'text' ? node.value : (node.children || []).map(textOf).join('');

test('emojis are split out exactly as written, whole sequences included', () => {
  assert.deepEqual(splitEmoji('## ⚠️ Dikkat ⚠ ve 🐽 ✅'), ['## ', { emoji: '⚠️' }, ' Dikkat ', { emoji: '⚠' }, ' ve ', { emoji: '🐽' }, ' ', { emoji: '✅' }]);
  assert.deepEqual(splitEmoji('🙋‍♂️ 🙋🏽 👩‍💻 🇹🇷 1️⃣'), [{ emoji: '🙋‍♂️' }, ' ', { emoji: '🙋🏽' }, ' ', { emoji: '👩‍💻' }, ' ', { emoji: '🇹🇷' }, ' ', { emoji: '1️⃣' }]);
  assert.deepEqual(splitEmoji('düz yazı 2026 #1'), ['düz yazı 2026 #1']);
  assert.equal(emojiKey('⚠️'), '⚠');
  assert.equal(isSingleEmoji('📌'), true);
  assert.equal(isSingleEmoji('📌📌'), false);
  assert.equal(isSingleEmoji('a'), false);
});

test('chat markdown marks emojis in text but never inside code', () => {
  const tree = hast('## 📌 Konu\n\n- ✅ bitti, `⏳ kod` kalır\n\n```\n❌ blok\n```\n\n**🚀 kalın** ve [🔍 bağlantı](https://example.com)');
  assert.deepEqual(emojiSpans(tree).map(node => node.properties.dataEmoji), ['📌', '✅', '🚀', '🔍']);
  assert.deepEqual(emojiSpans(tree).map(textOf), ['📌', '✅', '🚀', '🔍'], 'the original emoji stays as the copied text');
  const code = find(tree, node => node.type === 'element' && node.tagName === 'code').map(textOf);
  assert.deepEqual(code, ['⏳ kod', '❌ blok\n']);
  assert.equal(textOf(tree).replace(/\s+/g, ' ').includes('📌 Konu'), true);
});
