// Many steps in a random order, while the core answers late: nothing that was
// typed may get lost or end up in another document. Time is simulated, so the
// same seed always gives the same order.
//
// A longer run with other seeds: FROM=1000 COUNT=200 npx vitest run test/random.test.js

import { afterEach, expect, test, vi } from 'vitest';
import { bootApp } from './helpers/app.js';

const { FROM, COUNT = 1, STEPS = 80 } = process.env;
// These found lost text in earlier versions.
const seeds = FROM ? Array.from({ length: Number(COUNT) }, (_, i) => Number(FROM) + i) : [30, 58, 85, 145, 239, 272];

afterEach(() => vi.useRealTimers());
const delay = (ms) => new Promise((done) => setTimeout(done, ms));
/** Lets this time go by for the app. */
async function pass(ms) {
  await vi.dynamicImportSettled();
  await vi.advanceTimersByTimeAsync(ms);
}

function random(seed) {
  let s = seed * 2654435761;
  const next = () => {
    s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9;
    return ((s ^ (s >>> 13)) >>> 0) / 2 ** 32;
  };
  for (let i = 0; i < 5; i++) next(); // the first ones are alike for every seed
  return next;
}

const file = (name) => `C:\\notes\\${name}.md`;
const LETTERS = ['a', 'b', 'c'];
/** The first line of every document says which one it is. */
const nameIn = (text) => /^# \w+/m.exec(text)?.[0];

async function run(seed) {
  const next = random(seed);
  const pick = (list) => list[Math.floor(next() * list.length)];
  let n = 0;
  const app = await bootApp({
    files: Object.fromEntries(LETTERS.map((l) => [file(l), `# ${l}\n`])),
    open: file('a'),
    commands: { 'plugin:dialog|save': () => (next() < 0.2 ? null : file(`new${++n}`)) },
  });
  const { $, state } = app;
  const documents = await import('../src/document.js');
  const tabs = await import('../src/tabs.js');
  const { saveAs } = await import('../src/files.js');
  const { startBlockEdit } = await import('../src/editing.js');
  await Promise.all([import('../src/conflict.js'), import('../src/source.js')]); // the app loads them late
  await vi.dynamicImportSettled();
  vi.useFakeTimers();

  const problems = [];
  const steps = [];
  const typed = []; // [text, name of its document]
  const withText = new Set(LETTERS.map(file));
  let late = true;
  let asked = false; // the user chose between two versions

  const { invoke } = window.__TAURI_INTERNALS__;
  window.__TAURI_INTERNALS__.invoke = async (cmd, args = {}, ...rest) => {
    const slow = late && /document|draft|history_save|dialog/.test(cmd);
    if (slow && next() < 0.5) await delay(next() * 600);
    if (cmd === 'save_document') {
      if (app.disk.has(args.path) && app.onDisk(args.path)) withText.add(args.path);
      const names = args.text.match(/^# \w+/gm) ?? [];
      if (names.length !== 1 && (args.text || withText.has(args.path))) problems.push(`${args.path} gets ${JSON.stringify(args.text)}`);
    }
    const answer = invoke(cmd, args, ...rest);
    answer.catch(() => {});
    if (slow && next() < 0.6) await delay(next() * 600);
    return answer;
  };

  const source = $('#source');
  const question = () => !$('#ask').hidden || !!$('.modal-card.conflict');
  const toggle = () => app.key('e', { ctrlKey: true });
  const mark = (text) => {
    const token = `n${++n};`;
    typed.push([token, nameIn(text)]);
    return token;
  };
  const actions = {
    type() {
      if (question()) return;
      if (state.mode !== 'edit' && state.path) toggle();
      if (state.mode !== 'edit' || (!state.path && state.untitled === null) || source.readOnly) return;
      const text = source.value.trim() ? source.value : `# u${++n}\n`;
      app.type(source, `${text}${mark(text)}\n`);
    },
    typeInBlock() {
      if (state.mode === 'edit') toggle();
      const p = $('#doc p[data-src]');
      if (question() || state.mode !== 'read' || !p || state.blockEdit) return;
      startBlockEdit(p);
      $('.block-editor textarea').value += `\n${mark(state.source)}`;
    },
    finishBlock() {
      const field = $('.block-editor textarea');
      if (field) app.key('Enter', { ctrlKey: true }, field);
    },
    toggle,
    open: () => void documents.openFile(file(pick(LETTERS))),
    openFromExplorer: () => void app.emit('open-file', file(pick(LETTERS))),
    saveAs: () => void saveAs(),
    save: () => app.key('s', { ctrlKey: true }),
    nextTab: () => app.key('Tab', { ctrlKey: true }),
    close: () => void tabs.closeTab(),
    closeAny: () => void tabs.closeTab(pick(tabs.allTabs()).id),
    closeOthers: () => void tabs.closeOthers(pick(tabs.allTabs()).id),
    newFile: () => app.key('n', { ctrlKey: true }),
    back: () => $('#btn-back').click(),
    reload: () => app.key('F5'),
    rename() {
      const from = pick([...app.disk.keys()]);
      const to = file(`moved${++n}`);
      documents.whileNotSaving(async () => {
        await delay(next() * 400);
        if (!app.disk.has(from)) return;
        app.disk.set(to, app.disk.get(from));
        app.disk.delete(from);
        tabs.moved(from, to);
      });
    },
    otherProgram() {
      const path = pick([...app.disk.keys()]);
      const text = app.onDisk(path);
      const name = nameIn(text);
      if (!name) return;
      const token = mark(text);
      app.disk.set(path, next() < 0.8 ? text.replace(`${name}\n`, `${name}\n${token}\n\n`) : `${text}${token}\n`);
      app.emit('file-changed', path);
    },
    wait() {},
  };

  const screen = () => state.path ?? `Untitled ${state.untitled}`;
  for (let i = 0; i < STEPS; i++) {
    const action = next() < 0.4 ? 'type' : pick(Object.keys(actions));
    if (question() && next() < 0.7) {
      const ask = !$('#ask').hidden;
      // Not the answers that throw text away or change what was typed.
      const answers = document.querySelectorAll(ask ? '#ask [data-choice]:not([data-choice="discard"], [data-choice="convert"])' : '.conflict [data-choice], .conflict [data-do="later"]');
      const answer = pick([...answers]);
      asked ||= !ask;
      answer.click();
      steps.push(`answer ${answer.dataset.choice ?? 'later'}`);
    } else {
      actions[action]();
      steps.push(`${action} -> ${screen()}: ${JSON.stringify(state.source)}`);
    }
    if (next() < 0.8) await pass(next() * 500);
  }

  late = false;
  for (let i = 0; i < 30; i++) {
    if (question()) app.key('Escape');
    else actions.finishBlock();
    await pass(250);
  }

  const texts = [...app.disk.keys()].map(app.onDisk);
  texts.push(state.source, ...[...app.drafts.values()].map((d) => d.content));
  if (asked) texts.push(...app.called('history_save').flatMap((h) => [h.content, h.before ?? '']));
  for (const [token, name] of typed) {
    const homes = texts.filter((text) => text.split('\n').includes(token));
    if (!homes.length) problems.push(`${token} of ${name} is lost`);
    else if (homes.some((text) => nameIn(text) !== name)) problems.push(`${token} of ${name} is in ${JSON.stringify(homes)}`);
  }
  for (const path of app.disk.keys()) if (withText.has(path) && !nameIn(app.onDisk(path))) problems.push(`${path} is ${JSON.stringify(app.onDisk(path))}`);

  if (state.blockEdit) problems.push('a block is open that is not on the page');
  const tab = tabs.activeTab();
  if (tab.path !== state.path || tab.untitled !== state.untitled) problems.push(`the tab of ${tab.path ?? tab.untitled} shows ${screen()}`);
  if (state.mode === 'edit' && source.value !== state.source) problems.push(`the editor has ${JSON.stringify(source.value)}, the document ${JSON.stringify(state.source)}`);
  if (app.disk.has(state.path) && !state.paused && !state.saveError && app.onDisk(state.path) !== state.source) problems.push(`not saved: ${JSON.stringify(state.source)}`);
  return { problems, steps };
}

test.each(seeds)('nothing gets lost or mixed up, seed %i', async (seed) => {
  const { problems, steps } = await run(seed);
  expect(problems, steps.join('\n')).toEqual([]);
}, 60000);
