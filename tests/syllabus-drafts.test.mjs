import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearSyllabusDraft,
  getSyllabusDrafts,
  resetSyllabusDrafts,
  subscribeSyllabusDrafts,
  updateSyllabusDraft,
} from '../src/grades/syllabus-drafts.ts';

const saved = (courseId, planned = 'Intro') => ({
  courseId,
  weeks: [{ week: 1, planned, status: 'open', actual: '', note: '' }],
  resources: [],
  note: '',
  source: '',
});
const setPlanned = (planned) => (prev) => ({ ...prev, weeks: prev.weeks.map((w) => ({ ...w, planned })) });

test('İzlence taslakları: ders başına ayrı tutulur, saklı kaydın üstüne yazılır, temizlenene kadar kalır', () => {
  resetSyllabusDrafts();
  let calls = 0;
  const unsubscribe = subscribeSyllabusDrafts(() => calls++);
  try {
    updateSyllabusDraft('ss', saved('ss'), setPlanned('Signals'));
    // A second edit builds on the draft, not on the saved copy.
    updateSyllabusDraft('ss', saved('ss'), (prev) => ({ ...prev, note: 'n' }));
    updateSyllabusDraft('la', saved('la'), setPlanned('Vectors'));
    const drafts = getSyllabusDrafts();
    assert.equal(drafts.get('ss').weeks[0].planned, 'Signals');
    assert.equal(drafts.get('ss').note, 'n');
    assert.equal(drafts.get('la').weeks[0].planned, 'Vectors');
    assert.equal(calls, 3);

    clearSyllabusDraft('ss');
    assert.equal(getSyllabusDrafts().has('ss'), false);
    assert.equal(getSyllabusDrafts().has('la'), true);
    clearSyllabusDraft('missing');
    assert.equal(calls, 4, 'olmayan taslağı silmek dinleyicileri tetiklememeli');
  } finally {
    unsubscribe();
    resetSyllabusDrafts();
  }
});

test('İzlence taslakları: yeni anlık görüntü yalnızca değişince oluşur (useSyncExternalStore için)', () => {
  resetSyllabusDrafts();
  const before = getSyllabusDrafts();
  assert.equal(getSyllabusDrafts(), before);
  updateSyllabusDraft('ss', saved('ss'), setPlanned('x'));
  assert.notEqual(getSyllabusDrafts(), before);
  resetSyllabusDrafts();
});

test('İzlence taslakları: taslak varken sayfadan çıkış uyarı verir, taslak kalmayınca vermez', () => {
  resetSyllabusDrafts();
  const hadWindow = 'window' in globalThis;
  const previous = globalThis.window;
  globalThis.window = new EventTarget();
  const leave = () => {
    const event = new Event('beforeunload', { cancelable: true });
    globalThis.window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  try {
    assert.equal(leave(), false);
    updateSyllabusDraft('ss', saved('ss'), setPlanned('x'));
    updateSyllabusDraft('la', saved('la'), setPlanned('y'));
    assert.equal(leave(), true);
    clearSyllabusDraft('ss');
    assert.equal(leave(), true, 'bir taslak hâlâ var');
    clearSyllabusDraft('la');
    assert.equal(leave(), false);
  } finally {
    resetSyllabusDrafts();
    if (hadWindow) globalThis.window = previous;
    else delete globalThis.window;
  }
});
