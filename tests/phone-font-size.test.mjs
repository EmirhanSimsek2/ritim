import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { SRC_DIR } from './helpers/import-graph.mjs';
import { join } from 'node:path';

const MIN_PX = 12;
// Named exceptions. The day-plan block has a fixed height, so its compact text may go down to 10px.
const EXCEPTIONS = {
  'timeline.css': {
    '.time-block.compact .block-edit strong': 10,
    '.time-block.compact .block-edit span': 10,
  },
  'notifications.css': { '.notif-badge': 10 },
};

/** Every `selector { body }` inside a `max-width: 720px` block. */
function phoneRules(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  const stack = [];
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') {
      stack.push(text.slice(from, i).trim().replace(/\s+/g, ' '));
      from = i + 1;
    } else if (text[i] === '}') {
      const selector = stack.pop();
      if (stack.some((s) => /^@media.*max-width:\s*720px/.test(s))) rules.push({ selector, body: text.slice(from, i) });
      from = i + 1;
    }
  }
  return rules;
}

function smallFonts(file, css) {
  return phoneRules(css).flatMap(({ selector, body }) =>
    [...body.matchAll(/(?:^|[;\s])font(?:-size)?:[^;]*?([\d.]+)(px|rem)/g)]
      .map((m) => Number(m[1]) * (m[2] === 'rem' ? 16 : 1))
      // 0 hides a label on purpose (icon-only control).
      .filter((px) => px > 0 && px < (EXCEPTIONS[file]?.[selector] ?? MIN_PX))
      .map((px) => `${file}: ${selector} → ${px}px`),
  );
}

test('phone rule parser sees small sizes, minified CSS and named exceptions', () => {
  const css = '.a{font-size:9px}@media(max-width:720px){.b{color:red;font-size:11.5px}.c{font-size:12px}.d{font-size:0}}';
  assert.deepEqual(smallFonts('x.css', css), ['x.css: .b → 11.5px']);
  const block = '@media (max-width: 720px) { .time-block.compact .block-edit span { font-size: 10px; } }';
  assert.deepEqual(smallFonts('timeline.css', block), []);
  assert.equal(smallFonts('x.css', block).length, 1);
});

test('no font-size under 12px in the max-width: 720px rules of src/*.css', () => {
  const files = readdirSync(SRC_DIR).filter((name) => name.endsWith('.css'));
  assert.ok(files.length >= 20);
  assert.deepEqual(files.flatMap((name) => smallFonts(name, readFileSync(join(SRC_DIR, name), 'utf8'))), []);
});
