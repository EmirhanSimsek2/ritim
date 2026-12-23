import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SRC_DIR } from './helpers/import-graph.mjs';

// phone-font-size.test.mjs covers the phone rules; this one covers every other screen rule.
const MIN_TEXT = 12;
const MIN_FIELD = 14;
// Fixed-height boxes: a 15-minute plan block is 12px high, and the phone bell badge is a 17px circle.
const SMALL_TEXT_ALLOWED = ['.time-block.compact .block-edit strong', '.time-block.compact .block-edit span', '.notif-badge'];

/** Every leaf rule with the at-rules around it. */
function rules(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const found = [];
  const stack = [];
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') {
      stack.push(text.slice(from, i).trim().replace(/\s+/g, ' '));
      from = i + 1;
    } else if (text[i] === '}') {
      const selector = stack.pop();
      if (!selector.startsWith('@')) found.push({ selector, media: stack.join(' '), body: text.slice(from, i) });
      from = i + 1;
    }
  }
  return found;
}

const sizes = (body) =>
  [...body.matchAll(/(?:^|[;\s])font(?:-size)?:[^;]*?([\d.]+)(px|rem)/g)].map((m) => Number(m[1]) * (m[2] === 'rem' ? 16 : 1));
const isField = (selector) => selector.split(',').some((part) => /(^|[\s>])(input|select|textarea)$|-(select|input)$/.test(part.trim()));

function tooSmall(file, css) {
  return rules(css)
    .filter(({ media }) => !/print|max-width:\s*7[26]0px/.test(media))
    .flatMap(({ selector, body }) => {
      const min = isField(selector) ? MIN_FIELD : SMALL_TEXT_ALLOWED.includes(selector) ? 9 : MIN_TEXT;
      return sizes(body)
        .filter((px) => px > 0 && px < min)
        .map((px) => `${file}: ${selector} → ${px}px`);
    });
}

test('size check sees text, fields and the skipped phone and print rules', () => {
  const css = '.a{font-size:11.5px}.b input{font-size:13px}@media(max-width:1190px){.c{font:600 10px a}}@media(max-width:720px){.d{font-size:9px}}@media print{.e{font-size:9px}}';
  assert.deepEqual(tooSmall('x.css', css), ['x.css: .a → 11.5px', 'x.css: .b input → 13px', 'x.css: .c → 10px']);
});

test('text is at least 12px and form fields at least 14px on tablets and desktops', () => {
  const files = readdirSync(SRC_DIR).filter((name) => name.endsWith('.css') && name !== 'print.css');
  assert.ok(files.length >= 20);
  assert.deepEqual(files.flatMap((name) => tooSmall(name, readFileSync(join(SRC_DIR, name), 'utf8'))), []);
});

test('tablet tap rules: 44px, coarse pointers only, never on phones', () => {
  const css = readFileSync(join(SRC_DIR, 'touch.css'), 'utf8');
  const all = rules(css);
  assert.ok(all.length > 8);
  for (const { media } of all) assert.equal(media, '@media (pointer: coarse) and (min-width: 761px) and (min-height: 521px)');
  assert.match(all[0].body, /min-height: 44px/);
});
