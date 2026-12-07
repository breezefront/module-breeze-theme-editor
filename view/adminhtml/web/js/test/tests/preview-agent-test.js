/**
 * Storefront preview agent (view/frontend/web/js/preview-agent.js).
 *
 * The agent is a plain script that only runs inside a frame, so it is
 * evaluated here with window/document/location/history injected: window.parent
 * is a stub that records postMessage calls, and location is a fake URL.
 * Jest only — the browser runner (Block\TestRunner) lists its suites
 * explicitly and does not load this file.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const SOURCE = fs.readFileSync(
    path.resolve(__dirname, '../../../../../frontend/web/js/preview-agent.js'),
    'utf8'
);
const ADMIN = 'https://admin.test';
const STORE = 'https://store.test';

let listeners;
let agent;

function track(target) {
    return new Proxy(target, {
        get(obj, key) {
            if (key === 'addEventListener') {
                return (type, fn, options) => {
                    listeners.push([obj, type, fn, options]);
                    obj.addEventListener(type, fn, options);
                };
            }
            const value = Reflect.get(obj, key, obj);
            return typeof value === 'function' ? value.bind(obj) : value;
        },
        set(obj, key, value) {
            obj[key] = value;
            return true;
        }
    });
}

/**
 * @param {Object} [options]
 * @param {String} [options.url] page URL the agent sees
 * @param {Boolean} [options.currentScript] expose the tag as document.currentScript
 * @param {Boolean} [options.framed]
 */
function loadAgent(options = {}) {
    const url = new URL(options.url || STORE + '/women.html?___store=it&bte_preview_token=tok');
    const parent = { postMessage: jest.fn() };
    const navigations = [];
    const script = document.createElement('script');
    script.setAttribute('data-admin-origin', ADMIN);
    document.head.appendChild(script);

    const fakeWindow = track(window);
    const win = new Proxy(fakeWindow, {
        get(obj, key) {
            if (key === 'self') {
                return win;
            }
            if (key === 'parent' || key === 'top') {
                return options.framed === false ? win : parent;
            }
            return obj[key];
        }
    });
    const doc = new Proxy(track(document), {
        get(obj, key) {
            if (key === 'currentScript') {
                return options.currentScript === false ? null : script;
            }
            return obj[key];
        }
    });
    const location = {
        get href() { return url.href; },
        set href(value) { navigations.push(value); },
        get search() { return url.search; },
        get origin() { return url.origin; }
    };
    const history = {
        pushState: (state, title, next) => { url.href = new URL(next, url.href).href; },
        replaceState: (state, title, next) => { url.href = new URL(next, url.href).href; }
    };

    new Function('window', 'document', 'location', 'history', SOURCE)(win, doc, location, history);

    agent = { parent, script, navigations, win };

    return agent;
}

function posted(type) {
    return agent.parent.postMessage.mock.calls
        .map(([message, origin]) => ({ ...message, targetOrigin: origin }))
        .filter((message) => !type || message.type === type);
}

function fromAdmin(data, overrides = {}) {
    const event = new Event('message');
    Object.defineProperties(event, {
        data: { value: { bte: 1, ...data } },
        origin: { value: overrides.origin || ADMIN },
        source: { value: 'source' in overrides ? overrides.source : agent.parent }
    });
    window.dispatchEvent(event);
}

function styleIds() {
    return Array.from(document.head.querySelectorAll('style[id^="bte-"]')).map((el) => el.id);
}

afterEach(() => {
    listeners.forEach(([target, type, fn, options]) => target.removeEventListener(type, fn, options));
    delete window.bteAgent;
    document.head.innerHTML = '';
    jest.useRealTimers();
});

beforeEach(() => {
    listeners = [];
});

describe('preview agent: startup', () => {
    test('announces itself to the admin origin with a page id', () => {
        loadAgent();

        const [ready] = posted('ready');
        expect(ready.targetOrigin).toBe(ADMIN);
        expect(ready.payload.url).toBe(STORE + '/women.html?___store=it&bte_preview_token=tok');
        expect(typeof ready.payload.pageId).toBe('string');
        expect(ready.payload.pageId.length).toBeGreaterThan(5);
    });

    test('finds its tag when document.currentScript is null', () => {
        loadAgent({ currentScript: false });

        expect(posted('ready')).toHaveLength(1);
    });

    test('does nothing outside a frame', () => {
        loadAgent({ framed: false });

        expect(agent.parent.postMessage).not.toHaveBeenCalled();
        expect(window.bteAgent).toBeUndefined();
    });
});

describe('preview agent: incoming messages', () => {
    test('answers a command from the parent at the admin origin', () => {
        loadAgent();
        fromAdmin({ type: 'ping', id: 4 });

        const [reply] = posted('reply');
        expect(reply.id).toBe(4);
        expect(reply.targetOrigin).toBe(ADMIN);
        expect(reply.payload.url).toContain('/women.html');
    });

    test.each([
        ['another origin', { origin: 'https://evil.test' }],
        ['another source window', { source: {} }],
        ['no source', { source: null }]
    ])('ignores a command from %s', (label, overrides) => {
        loadAgent();
        fromAdmin({ type: 'ping', id: 1 }, overrides);

        expect(posted('reply')).toHaveLength(0);
    });

    test('ignores messages that are not part of the protocol', () => {
        loadAgent();
        fromAdmin({ bte: 2, type: 'ping', id: 1 });
        fromAdmin({ type: 'unknown.command', id: 2 });

        expect(posted('reply')).toHaveLength(0);
    });

    test('reports a failing command as an error reply', () => {
        loadAgent();
        fromAdmin({ type: 'style.upsert', id: 9, payload: { id: 'bte-live-preview', attrs: { 'bad name': 'x' } } });

        const [reply] = posted('reply');
        expect(reply.id).toBe(9);
        expect(typeof reply.payload.error).toBe('string');
    });
});

describe('preview agent: style layers', () => {
    test('keeps published < draft < publication < live preview whatever the arrival order', () => {
        loadAgent();
        ['bte-live-preview', 'bte-theme-css-variables', 'bte-publication-css', 'bte-theme-css-variables-draft']
            .forEach((id) => fromAdmin({ type: 'style.upsert', payload: { id, css: ':root{}' } }));

        expect(styleIds()).toEqual([
            'bte-theme-css-variables',
            'bte-theme-css-variables-draft',
            'bte-publication-css',
            'bte-live-preview'
        ]);
    });

    test('ifExists does not create a missing style', () => {
        loadAgent();
        fromAdmin({ type: 'style.upsert', id: 1, payload: { id: 'bte-publication-css', css: 'x', ifExists: true } });

        expect(styleIds()).toEqual([]);
        expect(posted('reply')[0].payload).toEqual({ exists: false });
    });

    test('enabled toggles a layer without removing it', () => {
        loadAgent();
        fromAdmin({ type: 'style.upsert', payload: { id: 'bte-theme-css-variables-draft', css: 'a{}' } });
        fromAdmin({ type: 'style.upsert', payload: { id: 'bte-theme-css-variables-draft', enabled: false } });

        const el = document.getElementById('bte-theme-css-variables-draft');
        expect(el.media).toBe('not all');
        expect(el.textContent).toBe('a{}');
    });
});

describe('preview agent: carried params', () => {
    function click(href) {
        const link = document.createElement('a');
        link.setAttribute('href', href);
        document.body.appendChild(link);
        const stop = (event) => event.preventDefault();
        document.addEventListener('click', stop);
        link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        document.removeEventListener('click', stop);
        link.remove();

        return link.getAttribute('href');
    }

    test('adds the preview params to same-origin links', () => {
        loadAgent();
        const href = new URL(click('/men.html?p=2'));

        expect(href.origin).toBe(STORE);
        expect(href.searchParams.get('p')).toBe('2');
        expect(href.searchParams.get('___store')).toBe('it');
        expect(href.searchParams.get('bte_preview_token')).toBe('tok');
    });

    test('does not override a param the link already sets', () => {
        loadAgent();

        expect(new URL(click('/men.html?___store=de')).searchParams.get('___store')).toBe('de');
    });

    test.each([
        ['a cross-origin link', 'https://other.example/page'],
        ['an anchor', '#reviews'],
        ['a mailto link', 'mailto:shop@example.com'],
        ['a javascript link', 'javascript:void(0)']
    ])('leaves %s alone', (label, href) => {
        loadAgent();

        expect(click(href)).toBe(href);
    });

    test('leaves links alone in a builder preview', () => {
        loadAgent({ url: STORE + '/page.html?bcb_preview=1&bte_preview_token=tok' });

        expect(click('/men.html')).toBe('/men.html');
    });

    function submit(form) {
        document.body.appendChild(form);
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        const names = Array.from(form.querySelectorAll('input[type="hidden"]')).map((input) => input.name);
        form.remove();

        return names;
    }

    test('adds hidden preview inputs to a same-origin GET form', () => {
        loadAgent();
        const form = document.createElement('form');
        form.method = 'get';
        form.setAttribute('action', '/catalogsearch/result/');

        expect(submit(form)).toEqual(['___store', 'bte_preview_token']);
    });

    test('leaves POST and cross-origin forms alone', () => {
        loadAgent();
        const post = document.createElement('form');
        post.method = 'post';
        post.setAttribute('action', '/checkout/cart/add/');
        const external = document.createElement('form');
        external.method = 'get';
        external.setAttribute('action', 'https://other.example/search');

        expect(submit(post)).toEqual([]);
        expect(submit(external)).toEqual([]);
    });
});

describe('preview agent: leaving the page', () => {
    test('beforeunload says leaving, then ready again if the page stays', () => {
        jest.useFakeTimers();
        loadAgent();
        const pageId = posted('ready')[0].payload.pageId;

        window.dispatchEvent(new Event('beforeunload'));
        expect(posted('leaving')).toHaveLength(1);
        expect(posted('leaving')[0].payload.pageId).toBe(pageId);

        jest.advanceTimersByTime(2999);
        expect(posted('ready')).toHaveLength(1);

        jest.advanceTimersByTime(1);
        expect(posted('ready')).toHaveLength(2);
        expect(posted('ready')[1].payload.pageId).toBe(pageId);
    });

    test('pagehide after beforeunload cancels the stay timer', () => {
        jest.useFakeTimers();
        loadAgent();

        window.dispatchEvent(new Event('beforeunload'));
        window.dispatchEvent(new Event('pagehide'));
        jest.advanceTimersByTime(5000);

        expect(posted('leaving')).toHaveLength(1);
        expect(posted('ready')).toHaveLength(1);
    });
});
