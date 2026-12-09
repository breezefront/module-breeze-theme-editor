/**
 * Preview Agent Tests (Jest only)
 *
 * Covers view/frontend/web/js/preview-agent.js, the storefront side of the
 * preview channel. The agent is a plain script that wires itself to the
 * window it runs in, so each test runs the real source against its own
 * document, location and a stand-in window whose parent records postMessage.
 */
'use strict';

var fs = require('fs');
var path = require('path');

var SOURCE = fs.readFileSync(
    path.resolve(__dirname, '../../../../../frontend/web/js/preview-agent.js'),
    'utf8'
);
var ADMIN = 'https://admin.test';
var STORE = 'https://store.test';
var PAGE_URL = STORE + '/women.html?___store=it&bte_preview_token=tok&bte_php_preview=abc';

function signed(expiresInSeconds) {
    var payload = Buffer.from(JSON.stringify({ u: 1, o: ADMIN, e: Math.floor(Date.now() / 1000) + expiresInSeconds }))
        .toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

    return payload + '.sig';
}

function fakeStorage(initial) {
    var data = Object.assign({}, initial || {});

    return {
        data: data,
        getItem: function (key) {
            return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
        },
        setItem: function (key, value) {
            data[key] = String(value);
        }
    };
}

function loadAgent(options) {
    var doc = document.implementation.createHTMLDocument('preview');
    var base = doc.createElement('base');
    var script = doc.createElement('script');
    var posted = [];
    var parent = {
        postMessage: function (message, targetOrigin) {
            posted.push({ message: message, targetOrigin: targetOrigin });
        }
    };
    var win = new EventTarget();
    var loc = new URL(options.url || PAGE_URL);
    var storage = options.storage === undefined ? fakeStorage() : options.storage;
    var replaced = [];
    var hist = {
        state: null,
        pushState: function (state, title, url) {
            hist.state = state;
            loc.href = new URL(url, loc.href).href;
        },
        replaceState: function (state, title, url) {
            hist.state = state;
            loc.href = new URL(url, loc.href).href;
        }
    };

    base.href = loc.origin + '/';
    doc.head.appendChild(base);
    if (options.adminOrigin !== null) {
        script.setAttribute('data-admin-origin', options.adminOrigin || ADMIN);
    }
    doc.head.appendChild(script);
    Object.defineProperty(doc, 'currentScript', {
        value: options.noCurrentScript ? null : script,
        configurable: true
    });

    win.self = win;
    win.top = options.notFramed ? win : parent;
    win.parent = options.notFramed ? win : parent;
    win.innerWidth = 1200;
    if (options.navigation) {
        win.navigation = options.navigation;
        loc.replace = function (url) {
            replaced.push(url);
        };
    }
    Object.defineProperty(win, 'sessionStorage', {
        get: function () {
            if (storage === null) {
                throw new DOMException('Access is denied for this document.', 'SecurityError');
            }
            return storage;
        }
    });
    win.innerHeight = 800;
    if (options.notFramed) {
        win.postMessage = parent.postMessage;
    }

    /* eslint-disable-next-line no-new-func */
    new Function('window', 'document', 'location', 'history', SOURCE)(win, doc, loc, hist);
    // A document from createHTMLDocument() stays in the "loading" state.
    doc.dispatchEvent(new Event('DOMContentLoaded'));

    return { win: win, doc: doc, loc: loc, hist: hist, posted: posted, parent: parent, storage: storage, replaced: replaced };
}

function messageEvent(type, props) {
    var event = new Event(type);

    Object.keys(props).forEach(function (name) {
        Object.defineProperty(event, name, { value: props[name] });
    });

    return event;
}

function command(env, data, overrides) {
    overrides = overrides || {};
    env.win.dispatchEvent(messageEvent('message', {
        data: data,
        origin: overrides.origin || ADMIN,
        source: 'source' in overrides ? overrides.source : env.parent
    }));
}

function types(env) {
    return env.posted.map(function (entry) {
        return entry.message.type;
    });
}

function lastOf(env, type) {
    var found = env.posted.filter(function (entry) {
        return entry.message.type === type;
    });

    return found.length ? found[found.length - 1].message : null;
}

function headIds(env) {
    return Array.prototype.map.call(env.doc.head.querySelectorAll('style'), function (el) {
        return el.id;
    });
}

function click(env, html) {
    var holder = env.doc.createElement('div');
    var link;

    holder.innerHTML = html;
    env.doc.body.appendChild(holder);
    link = holder.firstElementChild;
    env.doc.addEventListener('click', function (event) {
        event.preventDefault();
    });
    (link.firstElementChild || link).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    return link;
}

function submit(env, html) {
    var holder = env.doc.createElement('div');
    var form;

    holder.innerHTML = html;
    env.doc.body.appendChild(holder);
    form = holder.firstElementChild;
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    return form;
}

function hiddenValues(form) {
    var values = {};

    Array.prototype.forEach.call(form.querySelectorAll('input[type="hidden"]'), function (input) {
        values[input.name] = input.value;
    });

    return values;
}

afterEach(function () {
    jest.useRealTimers();
});

describe('Preview Agent: start-up', function () {
    it('announces itself to the admin origin with the page state', function () {
        var env = loadAgent({});
        var ready = env.posted[0];

        expect(types(env)).toEqual(['ready']);
        expect(ready.targetOrigin).toBe(ADMIN);
        expect(ready.message.bte).toBe(1);
        expect(ready.message.payload.url).toBe(PAGE_URL);
        expect(typeof ready.message.payload.pageId).toBe('string');
        expect(ready.message.payload.pageId.length).toBeGreaterThan(5);
        expect(env.win.bteAgent).toEqual({ version: 1 });
    });

    it('stays off outside a frame', function () {
        var env = loadAgent({ notFramed: true });

        expect(env.posted).toEqual([]);
        expect(env.win.bteAgent).toBeUndefined();
    });

    it('stays off without an admin origin', function () {
        var env = loadAgent({ adminOrigin: null });

        expect(env.posted).toEqual([]);
        expect(env.win.bteAgent).toBeUndefined();
    });

    it('finds its script tag when document.currentScript is not set', function () {
        var env = loadAgent({ noCurrentScript: true });

        expect(types(env)).toEqual(['ready']);
        expect(env.posted[0].targetOrigin).toBe(ADMIN);
    });

    it('gives every page load its own id', function () {
        var first = loadAgent({});
        var second = loadAgent({});

        expect(first.posted[0].message.payload.pageId)
            .not.toBe(second.posted[0].message.payload.pageId);
    });
});

describe('Preview Agent: incoming message filter', function () {
    var upsert = { bte: 1, id: 7, type: 'style.upsert', payload: { id: 'bte-live-preview', css: ':root{--a:1}' } };

    it('runs commands from the parent window at the admin origin and replies', function () {
        var env = loadAgent({});

        command(env, upsert);

        expect(env.doc.getElementById('bte-live-preview').textContent).toBe(':root{--a:1}');
        expect(lastOf(env, 'reply')).toEqual({ bte: 1, type: 'reply', id: 7, payload: { exists: true } });
        expect(env.posted[env.posted.length - 1].targetOrigin).toBe(ADMIN);
    });

    it('ignores the right window at another origin', function () {
        var env = loadAgent({});

        command(env, upsert, { origin: 'https://evil.test' });

        expect(env.doc.getElementById('bte-live-preview')).toBeNull();
        expect(lastOf(env, 'reply')).toBeNull();
    });

    it('ignores the admin origin from another window', function () {
        var env = loadAgent({});

        command(env, upsert, { source: { postMessage: function () {} } });
        command(env, upsert, { source: null });

        expect(env.doc.getElementById('bte-live-preview')).toBeNull();
        expect(lastOf(env, 'reply')).toBeNull();
    });

    it('ignores messages that are not commands', function () {
        var env = loadAgent({});

        command(env, null);
        command(env, 'style.upsert');
        command(env, { type: 'style.upsert', id: 1, payload: upsert.payload });
        command(env, { bte: 2, type: 'style.upsert', id: 2, payload: upsert.payload });
        command(env, { bte: 1, id: 3, payload: upsert.payload });
        command(env, { bte: 1, id: 4, type: 'eval', payload: { code: 'alert(1)' } });
        command(env, { bte: 1, id: 5, type: 'toString', payload: {} });

        expect(env.doc.getElementById('bte-live-preview')).toBeNull();
        expect(types(env)).toEqual(['ready']);
    });

    it('answers a failing command with an error', function () {
        var env = loadAgent({});

        command(env, { bte: 1, id: 9, type: 'navigate', payload: { url: 'http://[' } });

        expect(lastOf(env, 'reply').id).toBe(9);
        expect(typeof lastOf(env, 'reply').payload.error).toBe('string');
    });

    it('does not reply to commands sent without an id', function () {
        var env = loadAgent({});

        command(env, { bte: 1, type: 'style.upsert', payload: { id: 'bte-live-preview', css: '' } });

        expect(env.doc.getElementById('bte-live-preview')).not.toBeNull();
        expect(lastOf(env, 'reply')).toBeNull();
    });
});

describe('Preview Agent: style order', function () {
    function upsert(env, id, extra) {
        command(env, { bte: 1, type: 'style.upsert', payload: Object.assign({ id: id, css: '/*' + id + '*/' }, extra) });
    }

    it('keeps published < draft < publication < live preview whatever the arrival order', function () {
        var env = loadAgent({});

        upsert(env, 'bte-live-preview');
        upsert(env, 'bte-theme-css-variables');
        upsert(env, 'bte-publication-css');
        upsert(env, 'bte-theme-css-variables-draft');

        expect(headIds(env)).toEqual([
            'bte-theme-css-variables',
            'bte-theme-css-variables-draft',
            'bte-publication-css',
            'bte-live-preview'
        ]);
    });

    it('puts a new layer right after the published style rendered by the page', function () {
        var env = loadAgent({});
        var published = env.doc.createElement('style');
        var later = env.doc.createElement('style');

        published.id = 'bte-theme-css-variables';
        later.id = 'theme-late-styles';
        env.doc.head.appendChild(published);
        env.doc.head.appendChild(later);

        upsert(env, 'bte-theme-css-variables-draft');

        expect(headIds(env)).toEqual(['bte-theme-css-variables', 'bte-theme-css-variables-draft', 'theme-late-styles']);
    });

    it('puts a lower layer before a higher one already there', function () {
        var env = loadAgent({});

        upsert(env, 'bte-live-preview');
        upsert(env, 'bte-publication-css');

        expect(headIds(env)).toEqual(['bte-publication-css', 'bte-live-preview']);
    });

    it('updates a style in place without moving it', function () {
        var env = loadAgent({});

        upsert(env, 'bte-theme-css-variables');
        upsert(env, 'bte-live-preview');
        upsert(env, 'bte-theme-css-variables', { css: ':root{--b:2}' });

        expect(headIds(env)).toEqual(['bte-theme-css-variables', 'bte-live-preview']);
        expect(env.doc.getElementById('bte-theme-css-variables').textContent).toBe(':root{--b:2}');
    });

    it('appends styles outside the layer list at the end of head', function () {
        var env = loadAgent({});

        upsert(env, 'bte-live-preview');
        upsert(env, 'bte-other');

        expect(headIds(env)).toEqual(['bte-live-preview', 'bte-other']);
    });

    it('toggles a layer and does not create one with ifExists', function () {
        var env = loadAgent({});
        var el;

        upsert(env, 'bte-publication-css');
        upsert(env, 'bte-publication-css', { css: undefined, enabled: false });
        el = env.doc.getElementById('bte-publication-css');
        expect(el.media).toBe('not all');
        expect(el.disabled).toBe(true);

        command(env, { bte: 1, id: 3, type: 'style.upsert', payload: { id: 'bte-live-preview', ifExists: true } });
        expect(env.doc.getElementById('bte-live-preview')).toBeNull();
        expect(lastOf(env, 'reply').payload).toEqual({ exists: false });
    });
});

describe('Preview Agent: carrying preview params', function () {
    it('adds the preview params to a same-origin link', function () {
        var env = loadAgent({});
        var link = click(env, '<a href="/men.html?p=2"><span>Men</span></a>');
        var url = new URL(link.getAttribute('href'));

        expect(url.origin).toBe(STORE);
        expect(url.pathname).toBe('/men.html');
        expect(url.searchParams.get('p')).toBe('2');
        expect(url.searchParams.get('___store')).toBe('it');
        expect(url.searchParams.get('bte_preview_token')).toBe('tok');
        expect(url.searchParams.get('bte_php_preview')).toBe('abc');
        expect(url.searchParams.has('preview_theme')).toBe(false);
        expect(types(env)).toContain('docClick');
    });

    it('keeps a param the link already sets', function () {
        var env = loadAgent({});
        var link = click(env, '<a href="/men.html?___store=de">Men</a>');

        expect(new URL(link.getAttribute('href')).searchParams.get('___store')).toBe('de');
    });

    it('leaves cross-origin and non-navigation links alone', function () {
        var env = loadAgent({});

        [
            'https://other.test/page.html',
            '#reviews',
            'mailto:shop@store.test',
            'tel:+100',
            'javascript:void(0)'
        ].forEach(function (href) {
            var link = click(env, '<a href="' + href + '">x</a>');

            expect(link.getAttribute('href')).toBe(href);
        });
    });

    it('leaves links alone in a Content Builder or Layout Builder preview', function () {
        ['bcb_preview', 'blb_preview'].forEach(function (name) {
            var env = loadAgent({ url: PAGE_URL + '&' + name + '=1' });
            var link = click(env, '<a href="/men.html">Men</a>');

            expect(link.getAttribute('href')).toBe('/men.html');
        });
    });

    it('adds the preview params to a same-origin GET form once', function () {
        var env = loadAgent({});
        var form = submit(env,
            '<form action="/catalogsearch/result/" method="get">' +
            '<input name="q" value="bag"><input type="hidden" name="___store" value="de"></form>');

        expect(hiddenValues(form)).toEqual({
            ___store: 'de',
            bte_preview_token: 'tok',
            bte_php_preview: 'abc'
        });
    });

    it('treats a form without action as same-origin', function () {
        var env = loadAgent({});
        var form = submit(env, '<form><input name="q"></form>');

        expect(hiddenValues(form).bte_preview_token).toBe('tok');
    });

    it('leaves POST, cross-origin and builder preview forms alone', function () {
        var env = loadAgent({});
        var post = submit(env, '<form action="/cart/add" method="post"></form>');
        var external = submit(env, '<form action="https://other.test/search" method="get"></form>');
        var builder = loadAgent({ url: PAGE_URL + '&bcb_preview=1' });
        var builderForm = submit(builder, '<form action="/search" method="get"></form>');

        expect(hiddenValues(post)).toEqual({});
        expect(hiddenValues(external)).toEqual({});
        expect(hiddenValues(builderForm)).toEqual({});
    });
});

describe('Preview Agent: page lifecycle', function () {
    it('beforeunload says leaving, then ready again with the same page id if the page stays', function () {
        var env;
        var pageId;

        jest.useFakeTimers();
        env = loadAgent({});
        pageId = env.posted[0].message.payload.pageId;

        env.win.dispatchEvent(new Event('beforeunload'));
        expect(types(env)).toEqual(['ready', 'leaving']);
        expect(lastOf(env, 'leaving').payload).toEqual({ pageId: pageId });

        jest.advanceTimersByTime(2999);
        expect(types(env)).toEqual(['ready', 'leaving']);

        jest.advanceTimersByTime(1);
        expect(types(env)).toEqual(['ready', 'leaving', 'ready']);
        expect(lastOf(env, 'ready').payload.pageId).toBe(pageId);
    });

    it('a repeated beforeunload posts leaving once and restarts the stay timer', function () {
        var env;

        jest.useFakeTimers();
        env = loadAgent({});

        env.win.dispatchEvent(new Event('beforeunload'));
        jest.advanceTimersByTime(2000);
        env.win.dispatchEvent(new Event('beforeunload'));
        jest.advanceTimersByTime(2000);
        expect(types(env)).toEqual(['ready', 'leaving']);

        jest.advanceTimersByTime(1000);
        expect(types(env)).toEqual(['ready', 'leaving', 'ready']);
    });

    it('pagehide after beforeunload cancels the stay timer', function () {
        var env;

        jest.useFakeTimers();
        env = loadAgent({});

        env.win.dispatchEvent(new Event('beforeunload'));
        env.win.dispatchEvent(messageEvent('pagehide', { persisted: false }));
        jest.advanceTimersByTime(10000);

        expect(types(env)).toEqual(['ready', 'leaving']);
    });

    it('a page restored from the back-forward cache announces itself as a new page', function () {
        var env = loadAgent({});
        var firstId = env.posted[0].message.payload.pageId;

        env.win.dispatchEvent(messageEvent('pagehide', { persisted: true }));
        env.win.dispatchEvent(messageEvent('pageshow', { persisted: false }));
        expect(types(env)).toEqual(['ready', 'leaving']);

        env.win.dispatchEvent(messageEvent('pageshow', { persisted: true }));
        expect(types(env)).toEqual(['ready', 'leaving', 'ready']);
        expect(lastOf(env, 'ready').payload.pageId).not.toBe(firstId);
    });

    it('reports in-page navigation once the url changes', function () {
        var env;

        jest.useFakeTimers();
        env = loadAgent({});

        env.hist.pushState({}, '', '/women.html?p=2');
        env.hist.replaceState({}, '', '/women.html?p=2');
        jest.advanceTimersByTime(100);

        expect(types(env)).toEqual(['ready', 'location']);
        expect(lastOf(env, 'location').payload.url)
            .toBe(STORE + '/women.html?p=2&___store=it&bte_preview_token=tok&bte_php_preview=abc');

        env.hist.replaceState({}, '', '/women.html?p=2');
        jest.advanceTimersByTime(100);
        expect(types(env)).toEqual(['ready', 'location']);
    });
});

describe('Preview Agent: keeping preview params out of the URL', function () {
    function stored(env) {
        return JSON.parse(env.storage.getItem('bte-preview-params'));
    }

    it('takes the token and pending PHP values out of the address and keeps the store', function () {
        var env = loadAgent({});

        expect(env.loc.href).toBe(STORE + '/women.html?___store=it');
    });

    it('keeps the params in this tab\'s session storage', function () {
        var env = loadAgent({});

        expect(stored(env)).toEqual({ ___store: 'it', bte_preview_token: 'tok', bte_php_preview: 'abc' });
    });

    it('keeps the history state while rewriting the address', function () {
        var state = { turbo: true };
        var env = loadAgent({});

        env.hist.pushState(state, '', '/men.html?bte_preview_token=tok');

        expect(env.hist.state).toBe(state);
        expect(env.loc.href).toBe(STORE + '/men.html');
    });

    it('takes the params out again when the page pushes a URL with them', function () {
        var env;

        jest.useFakeTimers();
        env = loadAgent({});
        env.hist.pushState({}, '', '/men.html?___store=it&bte_preview_token=tok&bte_php_preview=abc');
        jest.advanceTimersByTime(100);

        expect(env.loc.href).toBe(STORE + '/men.html?___store=it');
        expect(lastOf(env, 'location').payload.url)
            .toBe(STORE + '/men.html?___store=it&bte_preview_token=tok&bte_php_preview=abc');
    });

    it('reports the page URL with the params to the editor', function () {
        var env = loadAgent({});

        expect(env.posted[0].message.payload.url).toBe(PAGE_URL);
    });

    it('leaves the address of a Content Builder or Layout Builder preview alone', function () {
        ['bcb_preview', 'blb_preview'].forEach(function (name) {
            var env = loadAgent({ url: PAGE_URL + '&' + name + '=1' });

            expect(env.loc.href).toBe(PAGE_URL + '&' + name + '=1');
        });
    });

    it('prefers the params of the page URL over ones an earlier page stored', function () {
        var env = loadAgent({
            url: STORE + '/women.html?___store=it&bte_preview_token=new',
            storage: fakeStorage({
                'bte-preview-params': JSON.stringify({ bte_preview_token: 'old', bte_php_preview: 'stale' })
            })
        });
        var url = new URL(click(env, '<a href="/men.html">Men</a>').getAttribute('href'));

        expect(url.searchParams.get('bte_preview_token')).toBe('new');
        expect(url.searchParams.has('bte_php_preview')).toBe(false);
        expect(stored(env)).toEqual({ ___store: 'it', bte_preview_token: 'new' });
    });

    it('falls back to stored params on a page URL without the token', function () {
        var env = loadAgent({
            url: STORE + '/women.html',
            storage: fakeStorage({
                'bte-preview-params': JSON.stringify({ ___store: 'it', bte_preview_token: 'tok' })
            })
        });
        var url = new URL(click(env, '<a href="/men.html">Men</a>').getAttribute('href'));

        expect(url.searchParams.get('bte_preview_token')).toBe('tok');
        expect(url.searchParams.get('___store')).toBe('it');
    });

    it('still carries the params from memory when session storage is blocked', function () {
        var env = loadAgent({ storage: null });
        var link = click(env, '<a href="/men.html">Men</a>');
        var form = submit(env, '<form action="/catalogsearch/result/" method="get"></form>');

        expect(env.loc.href).toBe(STORE + '/women.html?___store=it');
        expect(new URL(link.getAttribute('href')).searchParams.get('bte_preview_token')).toBe('tok');
        expect(hiddenValues(form).bte_php_preview).toBe('abc');
        expect(types(env)).toContain('ready');
    });

    it('token.update swaps the token links carry and the stored one', function () {
        var env = loadAgent({});
        var url;

        command(env, { bte: 1, id: 5, type: 'token.update', payload: { token: 'fresh' } });
        url = new URL(click(env, '<a href="/men.html">Men</a>').getAttribute('href'));

        expect(lastOf(env, 'reply').payload).toEqual({ updated: true });
        expect(url.searchParams.get('bte_preview_token')).toBe('fresh');
        expect(stored(env).bte_preview_token).toBe('fresh');
    });

    it('token.update also replaces the token in a link and a form used before', function () {
        var env = loadAgent({});
        var link = click(env, '<a href="/men.html">Men</a>');
        var form = submit(env, '<form action="/catalogsearch/result/" method="get"></form>');

        command(env, { bte: 1, type: 'token.update', payload: { token: 'fresh' } });
        link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

        expect(new URL(link.getAttribute('href')).searchParams.get('bte_preview_token')).toBe('fresh');
        expect(hiddenValues(form).bte_preview_token).toBe('fresh');
        expect(form.querySelectorAll('input[name="bte_preview_token"]').length).toBe(1);
    });

    it('puts the params back into the address while the page leaves, so back and reload keep them', function () {
        var env;

        jest.useFakeTimers();
        env = loadAgent({});
        env.win.dispatchEvent(new Event('beforeunload'));
        expect(new URL(env.loc.href).searchParams.get('bte_preview_token')).toBe('tok');
        expect(new URL(env.loc.href).searchParams.get('bte_php_preview')).toBe('abc');

        jest.advanceTimersByTime(3000);
        expect(env.loc.href).toBe(STORE + '/women.html?___store=it');

        env.win.dispatchEvent(new Event('pagehide'));
        expect(new URL(env.loc.href).searchParams.get('bte_preview_token')).toBe('tok');

        env.win.dispatchEvent(messageEvent('pageshow', { persisted: true }));
        expect(env.loc.href).toBe(STORE + '/women.html?___store=it');
    });

    it('turns a reload the page asks for into a replace with the params', function () {
        var navigation = new EventTarget();
        var env = loadAgent({ navigation: navigation });
        var reload = messageEvent('navigate', { navigationType: 'reload', cancelable: true });
        var push = messageEvent('navigate', { navigationType: 'push', cancelable: true });
        var browserReload = messageEvent('navigate', { navigationType: 'reload', cancelable: false });

        reload.preventDefault = jest.fn();
        push.preventDefault = jest.fn();
        browserReload.preventDefault = jest.fn();
        navigation.dispatchEvent(reload);
        navigation.dispatchEvent(push);
        navigation.dispatchEvent(browserReload);

        expect(reload.preventDefault).toHaveBeenCalled();
        expect(push.preventDefault).not.toHaveBeenCalled();
        expect(browserReload.preventDefault).not.toHaveBeenCalled();
        expect(env.replaced).toEqual([PAGE_URL]);
    });

    it('leaves reloads of a builder preview alone', function () {
        var navigation = new EventTarget();
        var env = loadAgent({ url: PAGE_URL + '&bcb_preview=1', navigation: navigation });
        var reload = messageEvent('navigate', { navigationType: 'reload', cancelable: true });

        reload.preventDefault = jest.fn();
        navigation.dispatchEvent(reload);

        expect(reload.preventDefault).not.toHaveBeenCalled();
        expect(env.replaced).toEqual([]);
    });

    it('puts the refreshed token into the address of a leaving page', function () {
        var env = loadAgent({});

        command(env, { bte: 1, type: 'token.update', payload: { token: 'fresh' } });
        env.win.dispatchEvent(new Event('pagehide'));

        expect(new URL(env.loc.href).searchParams.get('bte_preview_token')).toBe('fresh');
    });

    it('keeps a newer stored token over the older one a history entry brings back', function () {
        var older = signed(3600);
        var newer = signed(7200);
        var env = loadAgent({
            url: STORE + '/women.html?___store=it&bte_preview_token=' + older + '&bte_php_preview=abc',
            storage: fakeStorage({
                'bte-preview-params': JSON.stringify({ bte_preview_token: newer, bte_php_preview: 'stale' })
            })
        });

        expect(stored(env)).toEqual({ ___store: 'it', bte_preview_token: newer, bte_php_preview: 'abc' });
    });

    it('keeps the page token when it is the newer one', function () {
        var older = signed(3600);
        var newer = signed(7200);
        var env = loadAgent({
            url: STORE + '/women.html?bte_preview_token=' + newer,
            storage: fakeStorage({ 'bte-preview-params': JSON.stringify({ bte_preview_token: older }) })
        });

        expect(stored(env).bte_preview_token).toBe(newer);
    });

    it('token.update ignores an empty token', function () {
        var env = loadAgent({});

        command(env, { bte: 1, id: 6, type: 'token.update', payload: { token: '' } });

        expect(lastOf(env, 'reply').payload).toEqual({ updated: false });
        expect(stored(env).bte_preview_token).toBe('tok');
    });

    it('token.update from another origin is ignored', function () {
        var env = loadAgent({});

        command(env, { bte: 1, type: 'token.update', payload: { token: 'evil' } }, { origin: 'https://evil.test' });

        expect(stored(env).bte_preview_token).toBe('tok');
    });
});
