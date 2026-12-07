// A question that carries its own context: the card shows the status above, the question below (questionContext.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { keepLines, recommended, splitQuestion, withoutMark } from '../../../src/desktop/questionContext.ts';
import { REPLY_STYLE } from '../reply-style.mjs';

test('a plain question stays as it was', () => {
  assert.deepEqual(splitQuestion('Hangi motor?'), { context: '', question: 'Hangi motor?' });
  assert.deepEqual(splitQuestion('  Hangi motor?  \n'), { context: '', question: '  Hangi motor?  \n' });
});

test('the part after ## Soru is the question, a leading Durum heading is the card label', () => {
  const text = '## 📊 Durum\n**Yapılan:** önizleme incelendi.\n\nC:\\Oyun\\kadin.png\n\n## Soru\nPalete iki renk ekleyelim mi?';
  assert.deepEqual(splitQuestion(text), { context: '**Yapılan:** önizleme incelendi.\n\nC:\\Oyun\\kadin.png', question: 'Palete iki renk ekleyelim mi?' });
});

test('without a heading the last asking line is the question', () => {
  assert.deepEqual(splitQuestion('Panelin iki düzeni hazır.\n[Maketi aç](atolye://maketler/atolye/panel.html)\n\nHangi düzenle gidelim?'), { context: 'Panelin iki düzeni hazır.\n[Maketi aç](atolye://maketler/atolye/panel.html)', question: 'Hangi düzenle gidelim?' });
  assert.deepEqual(splitQuestion('**Neden?** Bilmiyorum.\nKarar ver: hangisi?\n```\nolur mu?\n```'), { context: '**Neden?** Bilmiyorum.\n```\nolur mu?\n```', question: 'Karar ver: hangisi?' }, 'a question mark in code does not count');
  assert.deepEqual(splitQuestion('Durum: hazır.\nBirini seç'), { context: 'Durum: hazır.', question: 'Birini seç' });
});

test('a context written line by line keeps its lines, code stays as written', () => {
  assert.equal(keepLines('**Yapılan:** a\n**Sonuç:** b\n\nson'), '**Yapılan:** a  \n**Sonuç:** b\n\nson');
  assert.equal(keepLines('```\nx\ny\n```'), '```\nx\ny\n```');
});

test('the recommended mark is shown as a badge, the label is kept', () => {
  assert.equal(recommended('Çam (Önerilen)'), true);
  assert.equal(recommended('A · Görünür liste (Recommended)'), true);
  assert.equal(recommended('Meşe'), false);
  assert.equal(withoutMark('Çam (Önerilen)'), 'Çam');
});

// 2026-11-26 (the user: the card has too little room): the status and pictures go in the reply, the card keeps the question.
test('agents write the status in the reply and keep the question short', () => {
  assert.match(REPLY_STYLE, /status summary in your normal reply text right before you ask/);
  assert.match(REPLY_STYLE, /question text itself stays short/);
  assert.doesNotMatch(REPLY_STYLE, /status summary into the question text itself/);
  assert.match(REPLY_STYLE, /## Soru/);
  assert.doesNotMatch(REPLY_STYLE, /["'`]/);
});
