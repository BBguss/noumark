import { describe, expect, test } from 'vitest';
import { bootApp, tick, until } from './helpers/app.js';

const DOC = 'C:\\notes\\a.md';
const OTHER = 'C:\\notes\\b.md';
const TEXT = 'one\n\n- [ ] task\n\nlast\n';

const boot = (text = TEXT, o = {}) => bootApp({ files: { [DOC]: text, [OTHER]: '# B\n' }, open: DOC, ...o });
const edit = (app, value) => {
  if (app.state.mode !== 'edit') app.key('e', { ctrlKey: true });
  app.type(app.$('#source'), value);
};
const save = (app) => app.key('s', { ctrlKey: true });
const saveState = (app) => app.$('#save-state').dataset.state;
const question = (app) => until(() => !app.$('#ask').hidden, 'a question');
const answer = (app, id) => app.$(`:is(#ask, .conflict) [data-choice="${id}"]`).click();
const dialog = (app) => until(() => app.$('.conflict'), 'the dialog');

describe('a file keeps its format', () => {
  test('mixed line endings and encoding', async () => {
    const app = await boot({ text: 'one\r\ntwo\nthree\r\n', encoding: 'utf-16le' });
    edit(app, 'one\n2\nthree\n');
    save(app);
    await until(() => saveState(app) === 'saved');
    expect(app.disk.get(DOC)).toEqual({ text: 'one\r\n2\nthree\r\n', encoding: 'utf-16le' });
  });

  test('a character the encoding does not have: convert only after asking', async () => {
    const app = await boot({ text: 'caf\u00e9\n', encoding: 'windows-1252' });
    edit(app, 'caf\u00e9 →\n');
    save(app);
    await question(app);
    expect(app.$('#ask-title').textContent).toContain('→');
    expect(app.onDisk(DOC)).toBe('caf\u00e9\n');
    answer(app, 'convert');
    await until(() => saveState(app) === 'saved');
    expect(app.disk.get(DOC)).toEqual({ text: 'caf\u00e9 →\n', encoding: 'utf-8' });
  });

  test('a file that cannot be decoded is never written', async () => {
    const app = await boot({ text: '- [ ] \ufffd\n', readOnly: 'undecodable' });
    expect(saveState(app)).toBe('readonly');
    app.$('#doc .task').click();
    app.key('e', { ctrlKey: true });
    expect(app.$('#source').readOnly).toBe(true);
    save(app);
    await tick(20);
    expect(app.called('save_document')).toEqual([]);
    expect(app.$('#toast').textContent).toContain("can't be edited");
  });
});

describe('another program changes the file during an edit', () => {
  test('changes in different places are merged', async () => {
    const app = await boot();
    edit(app, TEXT.replace('one', 'ONE'));
    app.disk.set(DOC, TEXT.replace('last', 'theirs'));
    save(app);
    await until(() => saveState(app) === 'saved');
    expect(app.onDisk(DOC)).toBe('ONE\n\n- [ ] task\n\ntheirs\n');
    expect(app.$('#source').value).toBe(app.onDisk(DOC));
    expect(app.$('#doc').textContent).toContain('theirs');
  });

  const conflict = async (o) => {
    const app = await boot(TEXT, o);
    edit(app, TEXT.replace('one', 'mine'));
    app.disk.set(DOC, TEXT.replace('one', 'theirs'));
    save(app);
    await dialog(app);
    expect(app.onDisk(DOC)).toBe(TEXT.replace('one', 'theirs'));
    return app;
  };

  test('same lines: keep mine', async () => {
    const app = await conflict();
    answer(app, 'mine');
    await until(() => saveState(app) === 'saved');
    expect(app.onDisk(DOC)).toBe(TEXT.replace('one', 'mine'));
  });

  test('same lines: use the version on disk, and undo brings mine back', async () => {
    const app = await conflict();
    answer(app, 'disk');
    await until(() => app.state.source.startsWith('theirs'));
    expect(app.$('#source').value).toBe(TEXT.replace('one', 'theirs'));
    app.key('e', { ctrlKey: true });
    app.key('z', { ctrlKey: true });
    await until(() => app.onDisk(DOC).startsWith('mine'));
  });

  test('the same undo in the source editor', async () => {
    const app = await conflict();
    answer(app, 'disk');
    await until(() => app.state.source.startsWith('theirs'));
    app.key('z', { ctrlKey: true }, app.$('#source'));
    expect(app.$('#source').value).toBe(TEXT.replace('one', 'mine'));
    await until(() => app.onDisk(DOC).startsWith('mine'));
  });

  test('text typed and deleted after that is undone first', async () => {
    const app = await conflict();
    const source = app.$('#source');
    // The undo list of the browser. A step for a text that was replaced does nothing.
    const done = [];
    const undone = [];
    const type = (value) => {
      done.push([source.value, value]);
      app.type(source, value);
    };
    document.execCommand = (cmd) => {
      const [from, to] = cmd === 'undo' ? [done, undone] : [undone, done];
      const step = from.pop();
      if (!step) return false;
      to.push(step);
      const [now, then] = cmd === 'undo' ? [step[1], step[0]] : step;
      if (source.value === now) app.type(source, then);
      return true;
    };
    const press = (key) => (app.key(key, { ctrlKey: true }, source), source.value);
    try {
      type(source.value); // steps from before the question
      answer(app, 'disk');
      await until(() => app.state.source.startsWith('theirs'));
      const theirs = TEXT.replace('one', 'theirs');
      type(`${theirs}more\n`);
      type(theirs);
      expect(press('z')).toBe(`${theirs}more\n`);
      document.execCommand('undo'); // what the browser does by itself
      expect(source.value).toBe(theirs);
      expect(press('z')).toBe(TEXT.replace('one', 'mine'));
      expect(press('y')).toBe(theirs);
      await until(() => app.onDisk(DOC) === theirs);
    } finally {
      delete document.execCommand;
    }
  });

  test('same lines: save mine as a copy', async () => {
    const app = await conflict();
    answer(app, 'copy');
    await until(() => app.state.source.startsWith('theirs'));
    expect(app.onDisk('C:\\notes\\a (my version).md')).toBe(TEXT.replace('one', 'mine'));
    expect(app.onDisk(DOC)).toBe(TEXT.replace('one', 'theirs'));
  });

  test('the text that is not used stays in the version history', async () => {
    for (const [id, lost] of [['mine', 'theirs'], ['disk', 'mine']]) {
      const app = await conflict();
      const stored = () => app.called('history_save').flatMap((v) => [v.content, v.before]);
      expect(stored(), 'before the question').toContain(TEXT.replace('one', lost));
      app.type(app.$('#source'), TEXT.replace('one', 'mine too'));
      answer(app, id);
      if (id === 'disk') await until(() => stored().includes(TEXT.replace('one', 'mine too')), 'what was typed meanwhile');
    }
  });

  test('and the question only promises that when it is so', async () => {
    const texts = (app) => ['mine', 'disk'].map((id) => app.$(`.conflict [data-choice="${id}"] small`).textContent.includes('stays in the version history'));
    for (const [answers, kept] of [
      [{ text: 'kept', before: 'kept' }, [true, true]],
      [{ text: 'kept', before: 'tooLarge' }, [false, true]],
      [{ text: 'tooLarge', before: 'kept' }, [true, false]],
      [{ text: 'off', before: 'off' }, [false, false]],
      [null, [false, false]],
    ]) {
      const app = await conflict({ commands: { history_save: () => answers ?? Promise.reject('disk full') } });
      expect(texts(app), JSON.stringify(answers)).toEqual(kept);
    }
  });

  test('the dialog shows the differences as text', async () => {
    const app = await boot('one\n\nsame\n');
    edit(app, '<img src=x> mine\n\nsame\n');
    app.disk.set(DOC, 'theirs\n\nsame\n');
    save(app);
    await dialog(app);
    expect(app.$('.conflict').textContent).toContain('a (my version).md');
    const link = app.$('.conflict [data-do="differences"]');
    link.click();
    expect(link.getAttribute('aria-expanded')).toBe('true');
    expect(app.$('.conflict .diff-row.del code').textContent).toBe('theirs');
    expect(app.$('.conflict .diff-row.add code').textContent).toBe('<img src=x> mine');
    expect(app.$('.conflict img')).toBeNull();
    link.click();
    expect(app.$('.conflict .diff')).toBeNull();
    app.$('.conflict [data-do="later"]').click();
    await until(() => saveState(app) === 'paused');
  });

  test('same lines: decide later keeps the text and stops autosave', async () => {
    const app = await conflict();
    app.key('Enter');
    expect(app.$('.conflict')).toBeTruthy();
    app.key('Escape');
    expect(app.$('.conflict')).toBeNull();
    await until(() => saveState(app) === 'paused');
    const saves = app.called('save_document').length;
    app.type(app.$('#source'), app.$('#source').value + 'more\n');
    await tick(700);
    expect(app.called('save_document')).toHaveLength(saves);
    expect(app.onDisk(DOC)).toBe(TEXT.replace('one', 'theirs'));
    const kept = () => [...app.drafts.values()].map((d) => [d.path, d.content]);
    await until(() => JSON.stringify(kept()) === JSON.stringify([[DOC, TEXT.replace('one', 'mine') + 'more\n']]), 'the draft');
    save(app);
    await dialog(app);
    answer(app, 'mine');
    await until(() => app.onDisk(DOC) === TEXT.replace('one', 'mine') + 'more\n');
  });

  describe('while a block is open', () => {
    const FOUR = 'first\n\nsecond\n\nthird\n\nfourth\n';
    const MORE = FOUR.replace('third', 'added 1\n\nadded 2\n\nthird');
    const open = async (app, text) => {
      const { startBlockEdit } = await import('../src/editing.js');
      startBlockEdit([...app.$('#doc').querySelectorAll('p')].find((p) => p.textContent === text));
      return app.$('.block-editor textarea');
    };
    /** Changes one block, and opens the last one before that reaches the file. */
    const boot2 = async () => {
      const app = await boot(FOUR);
      const first = await open(app, 'first');
      first.value = 'FIRST';
      app.key('Enter', { ctrlKey: true }, first);
      app.disk.set(DOC, MORE);
      return { app, ta: await open(app, 'fourth') };
    };

    test('nothing is merged under it, and its text goes to the right lines', async () => {
      const { app, ta } = await boot2();
      await until(() => app.called('save_document').length);
      await tick(20);
      expect(app.$('.block-editor textarea')).toBe(ta);
      expect(app.onDisk(DOC)).toBe(MORE);
      ta.value = 'FOURTH';
      app.key('Enter', { ctrlKey: true }, ta);
      await until(() => app.onDisk(DOC) === MORE.replace('first', 'FIRST').replace('fourth', 'FOURTH'));
      expect(app.$('#doc').textContent.replace(/\s+/g, ' ').trim()).toBe('FIRST second added 1 added 2 third FOURTH');
    });

    test('and closing it without a change goes on with the save', async () => {
      const { app, ta } = await boot2();
      await until(() => app.called('save_document').length);
      app.key('Escape', {}, ta);
      await until(() => app.onDisk(DOC) === MORE.replace('first', 'FIRST'));
    });

    test('a question waits too, and the text is safe as a draft', async () => {
      const app = await boot(FOUR);
      const first = await open(app, 'first');
      first.value = 'FIRST';
      app.key('Enter', { ctrlKey: true }, first);
      app.disk.set(DOC, FOUR.replace('first', 'theirs'));
      const ta = await open(app, 'fourth');
      await until(() => [...app.drafts.values()].some((d) => d.content === FOUR.replace('first', 'FIRST')), 'the draft');
      expect(app.$('.conflict')).toBeNull();
      app.key('Enter', { ctrlKey: true }, ta);
      await dialog(app);
    });

    test('its text never replaces lines that are not its own', async () => {
      const app = await boot(FOUR);
      const ta = await open(app, 'third');
      ta.value = 'THIRD';
      app.state.source = FOUR.replace('third', 'something else');
      app.key('Enter', { ctrlKey: true }, ta);
      expect(app.state.source).toBe(FOUR.replace('third', 'THIRD\n\nsomething else'));
    });
  });

  test('without own changes the new version is shown, and undo keeps it', async () => {
    const app = await boot();
    app.$('#doc .task').click();
    await until(() => app.onDisk(DOC).includes('[x]'));
    app.disk.set(DOC, app.onDisk(DOC).replace('last', 'theirs'));
    await app.emit('file-changed', DOC);
    await until(() => app.$('#doc').textContent.includes('theirs'));
    app.key('z', { ctrlKey: true });
    await until(() => app.onDisk(DOC).includes('[ ]'));
    expect(app.onDisk(DOC)).toContain('theirs');
  });

  test('a deleted file comes back only on request', async () => {
    const app = await boot();
    edit(app, 'new\n');
    app.disk.delete(DOC);
    save(app);
    await question(app);
    expect(app.disk.has(DOC)).toBe(false);
    answer(app, 'again');
    await until(() => app.disk.has(DOC));
    expect(app.onDisk(DOC)).toBe('new\n');
  });
});

describe('a save that fails', () => {
  const locked = async () => {
    let broken = true;
    const app = await boot(TEXT, {
      commands: {
        save_document({ path, text }, disk) {
          if (broken) throw 'access denied';
          disk.set(path, text);
          return { status: 'saved', stamp: 'x' };
        },
      },
    });
    edit(app, 'mine\n');
    save(app);
    await until(() => saveState(app) === 'error');
    return { app, repair: () => (broken = false) };
  };

  test('stays visible, and Ctrl+S does not claim otherwise', async () => {
    const { app } = await locked();
    expect(app.$('#toast').textContent).toContain('access denied');
    save(app);
    await tick(30);
    expect(saveState(app)).toBe('error');
  });

  test('or does not come back keeps the text in a draft', async () => {
    let arrive;
    const app = await boot(TEXT, {
      commands: {
        save_document: ({ path, text }, disk) =>
          new Promise((r) => {
            arrive = () => (disk.set(path, text), r({ status: 'saved', stamp: 'x' }));
          }),
      },
    });
    const kept = () => [...app.drafts.values()].map((d) => [d.path, d.content]).join();
    edit(app, 'mine\n');
    save(app);
    await until(() => arrive);
    app.type(app.$('#source'), 'mine, and more\n');
    await tick(1000);
    app.type(app.$('#source'), 'mine, and even more\n');
    await until(() => kept() === `${DOC},mine, and even more\n`, 'the draft');
    arrive();
    await until(() => app.onDisk(DOC) === 'mine\n');
    await until(() => (arrive(), app.onDisk(DOC) === 'mine, and even more\n'));
    await until(() => !app.drafts.size, 'the draft to go');
  });

  test('does not lose the text when another file is opened', async () => {
    const { app, repair } = await locked();
    await until(() => app.$(`.t-file[data-path="${CSS.escape(OTHER)}"]`));
    app.$(`.t-file[data-path="${CSS.escape(OTHER)}"]`).click();
    await question(app);
    app.key('Escape');
    await until(() => app.$('#ask').hidden);
    expect(app.state.path).toBe(DOC);
    expect(app.$('#source').value).toBe('mine\n');
    repair();
    app.$(`.t-file[data-path="${CSS.escape(OTHER)}"]`).click();
    await until(() => app.state.path === OTHER);
    expect(app.onDisk(DOC)).toBe('mine\n');
  });
});

test('opening the same file again keeps an edit that was not saved yet', async () => {
  const app = await boot();
  edit(app, 'mine\n');
  await app.emit('open-file', DOC);
  await until(() => app.onDisk(DOC) === 'mine\n');
  await tick(20);
  expect(app.state.source).toBe('mine\n');
});

test('Ctrl+S includes a block that is still being edited', async () => {
  const app = await boot();
  app.$('#doc .task-item').closest('ul').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  app.type(app.$('.block-editor textarea'), '- [x] done');
  save(app);
  await until(() => app.onDisk(DOC).includes('- [x] done'));
});
