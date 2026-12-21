// A headless browser for the tests of a page, driven through the DevTools
// protocol with what Node brings: no packages and no network.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

// The Chrome, Edge or Chromium of this machine, or undefined. CHROME_PATH, when
// set, is the only one looked at.
export function findBrowser({ CHROME_PATH, PATH = '', ProgramFiles, 'ProgramFiles(x86)': x86, LOCALAPPDATA } = process.env) {
  if (CHROME_PATH !== undefined) return [CHROME_PATH].find(existsSync);
  const places = process.platform === 'win32'
    ? [ProgramFiles, x86, LOCALAPPDATA].filter(Boolean).flatMap(folder => ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe', 'Chromium/Application/chrome.exe'].map(file => join(folder, file)))
    : process.platform === 'darwin'
      ? ['Google Chrome', 'Microsoft Edge', 'Chromium'].map(name => `/Applications/${name}.app/Contents/MacOS/${name}`)
      : PATH.split(delimiter).flatMap(folder => ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'].map(name => join(folder, name)));
  return places.find(existsSync);
}

const KEYS = { Backspace: 8, Tab: 9, Enter: 13, ArrowLeft: 37, Escape: 27, ' ': 32 };

// Opens an address, with a profile of its own in `profile`, and gives what a
// user does on the page and what they see.
export async function browse(program, profile, address) {
  const child = spawn(program, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1400,900', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', 'about:blank'], { stdio: 'ignore' });
  const portFile = join(profile, 'DevToolsActivePort'), end = Date.now() + 30_000;
  let failed = null;
  child.on('error', error => { failed = error; });
  for (; !existsSync(portFile) || !readFileSync(portFile, 'utf8').includes('\n'); await sleep(50)) {
    if (failed || Date.now() > end) { child.kill(); throw failed ?? new Error(`${program} didn't start`); }
  }
  const [port] = readFileSync(portFile, 'utf8').split('\n');
  const tab = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(target => target.type === 'page');
  const socket = new WebSocket(tab.webSocketDebuggerUrl), answers = new Map();
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error("The browser didn't take the connection")); });
  socket.onmessage = ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    if (!answers.has(id)) return;
    const [resolve, reject] = answers.get(id);
    answers.delete(id);
    if (error) reject(new Error(error.message)); else resolve(result);
  };
  let last = 0;
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    answers.set(++last, [resolve, reject]);
    socket.send(JSON.stringify({ id: last, method, params }));
  });

  // Runs a function in the page, with plain values as arguments.
  async function read(body, ...args) {
    const { result, exceptionDetails } = await call('Runtime.evaluate', { expression: `(${body})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }
  async function until(body, ...args) {
    for (const limit = Date.now() + 10_000; Date.now() < limit; await sleep(50)) {
      const found = await read(body, ...args);
      if (found) return found;
    }
    throw new Error(`The page never came to: ${body} ${JSON.stringify(args)}`);
  }
  // Takes the mouse to the middle of an element, or to another part of its width, from 0 to 1.
  async function point(selector, across = 0.5) {
    await until(s => document.querySelector(s), selector);
    const [x, y] = await read((s, part) => {
      const element = document.querySelector(s);
      element.scrollIntoView({ block: 'nearest' });
      const { left, top, width, height } = element.getBoundingClientRect();
      return [left + width * part, top + height / 2];
    }, selector, across);
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    return [x, y];
  }
  // Twice is a double click: the second one lands on the same spot, whatever is there by then,
  // after a `gap` in milliseconds, since each system has its own for how slow one can be.
  async function click(selector, { times = 1, across, gap = 0 } = {}) {
    const [x, y] = await point(selector, across);
    for (let clickCount = 1; clickCount <= times; clickCount++) {
      if (clickCount > 1) await sleep(gap);
      for (const type of ['mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount });
    }
  }
  // Held, the key goes down again each time without coming up, as the system repeats it.
  async function press(key, times = 1, { ctrl = false, meta = false, shift = false, held = false, gap = 0 } = {}) {
    const modifiers = (ctrl ? 2 : 0) + (meta ? 4 : 0) + (shift ? 8 : 0);
    // Enter writes a line only if it comes with its text.
    const down = key === 'Enter' && !modifiers ? { type: 'keyDown', text: '\r' } : { type: 'rawKeyDown' };
    for (let i = 1; i <= times; i++) {
      if (i > 1) await sleep(gap);
      const isLast = !held || i === times;
      for (const event of [{ ...down, autoRepeat: held && i > 1 }, isLast && { type: 'keyUp' }].filter(Boolean)) await call('Input.dispatchKeyEvent', { ...event, modifiers, key, code: key, windowsVirtualKeyCode: KEYS[key] });
    }
  }

  // What a screen reader is told of an element: its role, its name and its description.
  async function accessible(selector) {
    await until(s => document.querySelector(s), selector);
    const { root } = await call('DOM.getDocument', { depth: 0 }), { nodeId } = await call('DOM.querySelector', { nodeId: root.nodeId, selector });
    const { nodes: [node] } = await call('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
    return { role: node.role?.value, name: node.name?.value, description: node.description?.value };
  }

  await call('Page.enable');
  await call('Emulation.setFocusEmulationEnabled', { enabled: true });
  await call('Page.navigate', { url: address });
  return {
    read, until, point, click, press, accessible,
    type: text => call('Input.insertText', { text }),
    // What a dead key or an input method shows before the letter is finished.
    compose: text => call('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length }),
    // The setting of the system to see less movement.
    reduceMotion: () => call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }),
    // The theme the system asks for: 'light' or 'dark'.
    scheme: value => call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] }),
    resize: (width, height) => call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }),
    async close() {
      const exited = new Promise(resolve => child.exitCode === null ? child.on('exit', resolve) : resolve());
      call('Browser.close').catch(() => {});
      await Promise.race([exited, sleep(5000)]);
      if (child.exitCode === null) child.kill();
      socket.close();
    },
  };
}
