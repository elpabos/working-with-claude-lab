const fs = require('fs');
const path = require('path');
const { loadApp, requireApp, THEME_KEY, STATIC_DIR, APP_PATH } = require('./setup/loadApp');

function html(document) {
  return document.documentElement;
}

function toggle(document) {
  return document.getElementById('theme-toggle');
}

/** A matchMedia stub that answers as an OS set to the given scheme. */
function stubOsScheme(scheme) {
  window.matchMedia = jest.fn((query) => ({
    matches: query.includes('prefers-color-scheme: ' + scheme),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false
  }));
}

afterEach(() => {
  delete window.matchMedia;
  jest.restoreAllMocks();
});

describe('AC-4: dark by default, OS setting ignored', () => {
  test('with nothing stored the dashboard opens dark and offers the light theme', async () => {
    const { document } = await loadApp();
    expect(html(document).getAttribute('data-theme')).toBe('dark');
    expect(toggle(document).textContent).toBe('Light theme');
  });

  test('an OS set to light does not change the default', async () => {
    stubOsScheme('light');
    const { document } = await loadApp();
    expect(html(document).getAttribute('data-theme')).toBe('dark');
  });

  test('an invalid stored value falls back to dark', async () => {
    const { document } = await loadApp({ storedTheme: 'blue' });
    expect(html(document).getAttribute('data-theme')).toBe('dark');
  });

  test('index.html already paints dark before any script runs', () => {
    const page = fs.readFileSync(path.join(STATIC_DIR, 'index.html'), 'utf8');
    expect(page).toMatch(/<html[^>]*\sdata-theme="dark"/);
  });
});

describe('theme helpers', () => {
  test('resolveTheme returns light only for a stored "light"', () => {
    const { resolveTheme } = requireApp();
    expect(resolveTheme('light')).toBe('light');
    expect(resolveTheme('dark')).toBe('dark');
    expect(resolveTheme(null)).toBe('dark');
    expect(resolveTheme(undefined)).toBe('dark');
    expect(resolveTheme('blue')).toBe('dark');
  });

  test('nextTheme flips between the two themes', () => {
    const { nextTheme } = requireApp();
    expect(nextTheme('dark')).toBe('light');
    expect(nextTheme('light')).toBe('dark');
  });
});

describe('AC-1 and AC-3: toggle and persistence', () => {
  test('a stored light theme is restored on load', async () => {
    const { document } = await loadApp({ storedTheme: 'light' });
    expect(html(document).getAttribute('data-theme')).toBe('light');
    expect(toggle(document).textContent).toBe('Dark theme');
  });

  test('the toggle is a plain button in the header, outside the range form', async () => {
    const { document } = await loadApp();
    const button = toggle(document);
    expect(button.getAttribute('type')).toBe('button');
    expect(document.getElementById('app-header').contains(button)).toBe(true);
    expect(document.getElementById('range-form').contains(button)).toBe(false);
  });

  test('the label names the target theme, so the button carries no aria-pressed state', async () => {
    // A toggle button whose label changes must not also expose aria-pressed: a screen
    // reader would announce "Light theme, pressed" while the dark theme is active.
    const { document } = await loadApp();
    expect(toggle(document).hasAttribute('aria-pressed')).toBe(false);
    toggle(document).click();
    expect(toggle(document).hasAttribute('aria-pressed')).toBe(false);
  });

  test('clicking switches the theme and the label both ways and saves the choice', async () => {
    const { document } = await loadApp();

    toggle(document).click();
    expect(html(document).getAttribute('data-theme')).toBe('light');
    expect(toggle(document).textContent).toBe('Dark theme');
    expect(window.localStorage.getItem(THEME_KEY)).toBe('light');

    toggle(document).click();
    expect(html(document).getAttribute('data-theme')).toBe('dark');
    expect(toggle(document).textContent).toBe('Light theme');
    expect(window.localStorage.getItem(THEME_KEY)).toBe('dark');
  });

  test('toggling does not reload the data', async () => {
    const { document, api } = await loadApp();
    const before = api.calls.length;
    toggle(document).click();
    toggle(document).click();
    expect(api.calls.length).toBe(before);
  });

  test('a blocked localStorage does not break the toggle', async () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    const { document } = await loadApp();
    expect(html(document).getAttribute('data-theme')).toBe('dark');
    toggle(document).click();
    expect(html(document).getAttribute('data-theme')).toBe('light');
    expect(document.getElementById('status-line').textContent).toBe('');
  });
});

describe('AC-2: colours live only in CSS variables', () => {
  const COLOUR = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/;
  const css = fs.readFileSync(path.join(STATIC_DIR, 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css)) !== null) {
    rules.push({ selector: m[1].trim(), body: m[2] });
  }
  const varsOf = (rule) => new Set((rule.body.match(/--[\w-]+(?=\s*:)/g) || []));
  const dark = rules.find((r) => r.selector.includes('[data-theme="dark"]'));
  const light = rules.find((r) => r.selector.includes('[data-theme="light"]'));

  test('app.js contains no colour values', () => {
    const js = fs.readFileSync(APP_PATH, 'utf8');
    expect(js).not.toMatch(COLOUR);
  });

  test('the dark block also styles :root, so the page is dark without an attribute', () => {
    expect(dark).toBeDefined();
    expect(dark.selector).toMatch(/:root/);
  });

  test('the light and dark themes define the same variables', () => {
    expect(light).toBeDefined();
    expect([...varsOf(dark)].sort()).toEqual([...varsOf(light)].sort());
    expect(varsOf(dark).size).toBeGreaterThan(0);
  });

  test('no colour literal appears outside the two theme blocks', () => {
    rules.filter((r) => r !== dark && r !== light).forEach((r) => {
      if (COLOUR.test(r.body)) {
        throw new Error('Literal colour in "' + r.selector + '": use a CSS variable');
      }
    });
  });

  test('both SVG charts take bar, label and value colours from variables', () => {
    ['.chart-svg .bar', '.chart-svg .bar.warn', '.chart-svg .bar-label', '.chart-svg .bar-value'].forEach((selector) => {
      const rule = rules.find((r) => r.selector === selector);
      expect(rule).toBeDefined();
      expect(rule.body).toMatch(/fill:\s*var\(--/);
    });
  });
});
