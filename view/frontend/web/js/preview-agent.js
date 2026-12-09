/**
 * Theme Editor preview agent.
 *
 * Runs inside the editor preview iframe and does the DOM work the admin page
 * cannot do itself when the storefront is on another origin. Plain script with
 * no dependencies so it behaves the same on Luma, Breeze and Hyvä.
 *
 * Commands are accepted only from window.parent at the admin origin signed
 * into the preview token (data-admin-origin, rendered by preview-agent.phtml).
 *
 * The preview params arrive in the page URL. The agent keeps them in this
 * tab's sessionStorage and takes the private ones out of the address, where
 * analytics and session-replay scripts on the page would collect them; links
 * and GET forms get them back from storage.
 */
(function () {
    'use strict';

    // Breeze and other optimisers may re-insert script tags, leaving currentScript null.
    var script = document.currentScript || document.querySelector('script[data-admin-origin]');
    var ADMIN_ORIGIN = script ? script.getAttribute('data-admin-origin') || '' : '';
    var framed;

    try {
        framed = window.self !== window.top;
    } catch (e) {
        framed = true;
    }

    if (!framed || !ADMIN_ORIGIN || window.bteAgent) {
        return;
    }

    var STYLE_ORDER = [
        'bte-theme-css-variables',
        'bte-theme-css-variables-draft',
        'bte-publication-css',
        'bte-live-preview'
    ];
    var TOKEN_PARAM = 'bte_preview_token';
    var CARRIED_PARAMS = ['___store', 'preview_theme', 'jstest', TOKEN_PARAM, 'bte_php_preview'];
    var PRIVATE_PARAMS = [TOKEN_PARAM, 'bte_php_preview'];
    var STORAGE_KEY = 'bte-preview-params';
    var SKIP_PREFIXES = ['#', 'javascript:', 'mailto:', 'tel:', 'data:', 'blob:'];
    var BUILDER_PARAMS = ['bcb_preview', 'blb_preview'];
    var VAR_REF_RE = /var\(\s*(--[a-zA-Z0-9_-]+)/g;
    var PSEUDO_ELEMENT_RE = /::?(before|after|placeholder|first-line|first-letter|selection|marker|backdrop|file-selector-button)\b.*$/i;
    var HIGHLIGHT_STYLE_ID = 'bte-highlight-style';
    var HIGHLIGHT_CLASS = 'bte-highlight-target';

    var usageIndex = null;
    var marked = [];
    var lastUrl = '';
    var locationTimer = null;
    var leaving = false;
    var stayTimer = null;
    var STAY_TIMEOUT = 3000;
    var pageId = newPageId();
    var carried = {};
    var replaceState = history.replaceState;

    function newPageId() {
        return Math.random().toString(36).slice(2) + Date.now().toString(36);
    }

    function post(type, payload, id) {
        var message = { bte: 1, type: type, payload: payload || {} };

        if (id !== undefined) {
            message.id = id;
        }
        window.parent.postMessage(message, ADMIN_ORIGIN);
    }

    function readStorage() {
        try {
            return JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) || '{}') || {};
        } catch (e) {
            return {};
        }
    }

    function writeStorage() {
        try {
            window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(carried));
        } catch (e) {
            // Storage blocked in this frame: the values stay in memory for this page.
        }
    }

    /**
     * @param {String} token
     * @returns {Number} Expiry signed into the token payload, 0 when unreadable.
     */
    function tokenExpiry(token) {
        var payload = String(token || '').split('.')[0];

        try {
            return Number(JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))).e) || 0;
        } catch (e) {
            return 0;
        }
    }

    /**
     * The URL of a page the agent runs on always has the token, so its params
     * win: values left in storage by an earlier page may be ones the editor has
     * since dropped (pending PHP values after a save). The token is the
     * exception: a page opened from history has the one it was first loaded
     * with, and the editor may have handed out a newer one since.
     */
    function loadCarried() {
        var params = new URLSearchParams(location.search);
        var stored = readStorage();
        var source = params.has(TOKEN_PARAM) ? null : stored;

        CARRIED_PARAMS.forEach(function (name) {
            if (source === null && params.has(name)) {
                carried[name] = params.get(name);
            } else if (source !== null && typeof source[name] === 'string') {
                carried[name] = source[name];
            }
        });
        if (source === null && typeof stored[TOKEN_PARAM] === 'string' &&
            tokenExpiry(stored[TOKEN_PARAM]) > tokenExpiry(carried[TOKEN_PARAM])) {
            carried[TOKEN_PARAM] = stored[TOKEN_PARAM];
        }
        writeStorage();
    }

    function isBuilderPreview() {
        return BUILDER_PARAMS.some(function (name) {
            return new URLSearchParams(location.search).get(name) === '1';
        });
    }

    /**
     * Content Builder and Layout Builder read the address of their own preview
     * pages to leave them, so their pages keep it as it is.
     */
    function stripPrivateParams() {
        var url;
        var changed = false;

        if (isBuilderPreview()) {
            return;
        }
        try {
            url = new URL(location.href);
        } catch (e) {
            return;
        }
        PRIVATE_PARAMS.forEach(function (name) {
            if (url.searchParams.has(name)) {
                url.searchParams.delete(name);
                changed = true;
            }
        });
        if (changed) {
            try {
                replaceState.call(history, history.state, '', url.toString());
            } catch (e) {
                // A sandboxed or detached document refuses replaceState; nothing to hide then.
            }
        }
    }

    /**
     * Only the agent puts these into links, so the value a link already has
     * is one the agent set before: after a token.update it is stale.
     */
    function isPrivate(name) {
        return PRIVATE_PARAMS.indexOf(name) !== -1;
    }

    /**
     * Back, forward and reload request the URL of the history entry. Put the
     * params back into it while the page leaves, or the page would come back
     * without the token: no agent, and a cross-origin frame refused.
     */
    function restorePrivateParams() {
        var url;

        if (isBuilderPreview()) {
            return;
        }
        url = withCarriedParams(location.href);
        if (url && url !== location.href) {
            try {
                replaceState.call(history, history.state, '', url);
            } catch (e) {
                // Nothing to restore into.
            }
        }
    }

    function withCarriedParams(href) {
        var target;

        try {
            target = new URL(href, location.href);
        } catch (e) {
            return null;
        }
        if (target.origin !== location.origin) {
            return null;
        }

        CARRIED_PARAMS.forEach(function (name) {
            if (typeof carried[name] === 'string' && (isPrivate(name) || !target.searchParams.has(name))) {
                target.searchParams.set(name, carried[name]);
            }
        });

        return target.toString();
    }

    /**
     * The editor reads the page URL with the preview params in it: it reopens
     * and reloads the page from that URL.
     */
    function snapshot() {
        return {
            url: withCarriedParams(location.href) || location.href,
            bodyClass: document.body ? document.body.className : '',
            readyState: document.readyState,
            hasPublishedStyle: !!document.getElementById(STYLE_ORDER[0]),
            pageId: pageId
        };
    }

    function head() {
        return document.head || document.getElementsByTagName('head')[0] || document.documentElement;
    }

    function insertInOrder(el) {
        var position = STYLE_ORDER.indexOf(el.id);
        var anchor = null;
        var i;
        var candidate;

        for (i = position - 1; i >= 0 && !anchor; i--) {
            candidate = document.getElementById(STYLE_ORDER[i]);
            if (candidate && candidate !== el) {
                anchor = candidate;
            }
        }

        if (anchor) {
            anchor.parentNode.insertBefore(el, anchor.nextSibling);
            return;
        }

        for (i = position + 1; i < STYLE_ORDER.length; i++) {
            candidate = document.getElementById(STYLE_ORDER[i]);
            if (candidate) {
                candidate.parentNode.insertBefore(el, candidate);
                return;
            }
        }

        head().appendChild(el);
    }

    function upsertStyle(p) {
        var el = document.getElementById(p.id);
        var created = false;

        if (!el && p.ifExists) {
            return { exists: false };
        }
        if (!el) {
            el = document.createElement('style');
            el.id = p.id;
            el.type = 'text/css';
            created = true;
        }

        if (typeof p.css === 'string') {
            el.textContent = p.css;
        }
        if (p.attrs) {
            Object.keys(p.attrs).forEach(function (name) {
                el.setAttribute(name, String(p.attrs[name]));
            });
        }
        if (created) {
            if (STYLE_ORDER.indexOf(p.id) === -1) {
                head().appendChild(el);
            } else {
                insertInOrder(el);
            }
        }
        if (typeof p.enabled === 'boolean') {
            el.media = p.enabled ? 'all' : 'not all';
            el.disabled = !p.enabled;
        } else if (created) {
            el.media = 'all';
        }

        return { exists: true };
    }

    function removeStyle(p) {
        var el = document.getElementById(p.id);

        if (el) {
            el.parentNode.removeChild(el);
        }

        return { removed: !!el };
    }

    function loadFont(p) {
        var id = 'bte-font-' + p.slug;
        var link;

        if (!p.url || document.getElementById(id)) {
            return {};
        }
        link = document.createElement('link');
        link.id = id;
        link.rel = 'stylesheet';
        link.href = p.url;
        head().appendChild(link);

        return {};
    }

    function walkRules(rules, index) {
        var i;
        var rule;
        var match;

        if (!rules) {
            return;
        }
        for (i = 0; i < rules.length; i++) {
            rule = rules[i];
            if (rule.selectorText && rule.style && rule.style.cssText) {
                VAR_REF_RE.lastIndex = 0;
                while ((match = VAR_REF_RE.exec(rule.style.cssText)) !== null) {
                    index[match[1]] = index[match[1]] || [];
                    if (index[match[1]].indexOf(rule.selectorText) === -1) {
                        index[match[1]].push(rule.selectorText);
                    }
                }
            }
            if (rule.cssRules && rule.cssRules.length) {
                walkRules(rule.cssRules, index);
            }
        }
    }

    function buildUsageIndex() {
        var index = {};
        var s;

        for (s = 0; s < document.styleSheets.length; s++) {
            try {
                walkRules(document.styleSheets[s].cssRules, index);
            } catch (e) {
                // Stylesheet from another origin without CORS: rules are unreadable.
            }
        }

        return index;
    }

    function resolveElements(varName) {
        var elements = [];

        usageIndex = usageIndex || buildUsageIndex();
        (usageIndex[varName] || []).forEach(function (selectorText) {
            selectorText.split(',').forEach(function (part) {
                var base = part.trim().replace(PSEUDO_ELEMENT_RE, '').trim();
                var found;
                var i;

                if (!base) {
                    return;
                }
                try {
                    found = document.querySelectorAll(base);
                } catch (e) {
                    return;
                }
                for (i = 0; i < found.length; i++) {
                    if (elements.indexOf(found[i]) === -1) {
                        elements.push(found[i]);
                    }
                }
            });
        });

        return elements;
    }

    function ensureHighlightStyle() {
        var style;

        if (document.getElementById(HIGHLIGHT_STYLE_ID)) {
            return;
        }
        style = document.createElement('style');
        style.id = HIGHLIGHT_STYLE_ID;
        style.textContent = '.' + HIGHLIGHT_CLASS + ' {' +
            'background-image: repeating-linear-gradient(45deg,' +
            'rgba(25, 121, 195, 0.25) 0, rgba(25, 121, 195, 0.25) 2px,' +
            'transparent 2px, transparent 8px) !important;}';
        head().appendChild(style);
    }

    function clearHighlight() {
        marked.forEach(function (el) {
            el.classList.remove(HIGHLIGHT_CLASS);
        });
        marked = [];

        return {};
    }

    function scrollIntoViewIfHidden(el) {
        var rect = el.getBoundingClientRect();
        var visible = rect.top >= 0 && rect.left >= 0 &&
            rect.bottom <= window.innerHeight && rect.right <= window.innerWidth;

        if (!visible) {
            el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
    }

    function showHighlight(p) {
        var elements;

        clearHighlight();
        elements = resolveElements(p.varName);
        if (!elements.length || elements.length > p.maxMarked) {
            return { count: elements.length, marked: 0 };
        }

        ensureHighlightStyle();
        elements.forEach(function (el) {
            el.classList.add(HIGHLIGHT_CLASS);
        });
        marked = elements;
        if (elements.length === 1) {
            scrollIntoViewIfHidden(elements[0]);
        }

        return { count: elements.length, marked: elements.length };
    }

    var commands = {
        ping: snapshot,
        'style.upsert': upsertStyle,
        'style.remove': removeStyle,
        'font.load': loadFont,
        'highlight.show': showHighlight,
        'highlight.clear': clearHighlight,
        'highlight.invalidate': function () {
            usageIndex = null;
            return {};
        },
        navigate: function (p) {
            location.href = p.url;
            return {};
        },
        'token.update': function (p) {
            if (typeof p.token !== 'string' || !p.token) {
                return { updated: false };
            }
            carried[TOKEN_PARAM] = p.token;
            writeStorage();

            return { updated: true };
        }
    };

    window.addEventListener('message', function (event) {
        var data = event.data;
        var handler;
        var result;

        if (event.source !== window.parent || event.origin !== ADMIN_ORIGIN) {
            return;
        }
        if (!data || data.bte !== 1 || typeof data.type !== 'string') {
            return;
        }

        if (!Object.prototype.hasOwnProperty.call(commands, data.type)) {
            return;
        }
        handler = commands[data.type];

        try {
            result = handler(data.payload || {});
            if (data.id !== undefined) {
                post('reply', result || {}, data.id);
            }
        } catch (e) {
            if (data.id !== undefined) {
                post('reply', { error: String(e && e.message || e) }, data.id);
            }
        }
    });

    document.addEventListener('click', function (event) {
        var link = event.target && event.target.closest ? event.target.closest('a[href]') : null;
        var href;
        var rewritten;

        post('docClick');

        if (!link || isBuilderPreview()) {
            return;
        }

        href = link.getAttribute('href') || '';
        if (SKIP_PREFIXES.some(function (prefix) { return href.indexOf(prefix) === 0; })) {
            return;
        }

        rewritten = withCarriedParams(href);
        if (rewritten && rewritten !== link.href) {
            link.setAttribute('href', rewritten);
        }
    }, true);

    document.addEventListener('submit', function (event) {
        var form = event.target;

        if (!form || (form.method || 'get').toLowerCase() !== 'get' || isBuilderPreview()) {
            return;
        }
        if (!withCarriedParams(form.getAttribute('action') || location.href)) {
            return;
        }

        CARRIED_PARAMS.forEach(function (name) {
            var input;

            if (typeof carried[name] !== 'string') {
                return;
            }
            input = form.querySelector('input[name="' + name + '"]');
            if (input) {
                if (isPrivate(name)) {
                    input.value = carried[name];
                }
                return;
            }
            input = document.createElement('input');
            input.type = 'hidden';
            input.name = name;
            input.value = carried[name];
            form.appendChild(input);
        });
    }, true);

    function reportLocation() {
        clearTimeout(locationTimer);
        locationTimer = setTimeout(function () {
            if (location.href === lastUrl) {
                return;
            }
            lastUrl = location.href;
            usageIndex = null;
            marked = [];
            post('location', snapshot());
        }, 100);
    }

    ['pushState', 'replaceState'].forEach(function (method) {
        var original = history[method];

        history[method] = function () {
            var result = original.apply(this, arguments);

            // Breeze turbo and similar push the URL of the link they fetched,
            // which has the params the agent added to it.
            stripPrivateParams();
            reportLocation();
            return result;
        };
    });
    window.addEventListener('popstate', reportLocation);
    window.addEventListener('hashchange', reportLocation);

    function announceLeaving(event) {
        clearTimeout(stayTimer);
        restorePrivateParams();
        if (!leaving) {
            leaving = true;
            post('leaving', { pageId: pageId });
        }

        // beforeunload also fires for clicks that do not leave the page (a
        // download link, a cancelled leave prompt). Without pagehide soon after,
        // the page is still here: say so, or the editor would hold every
        // command for a page that never announces itself again.
        if (event && event.type === 'beforeunload') {
            stayTimer = setTimeout(function () {
                leaving = false;
                stripPrivateParams();
                post('ready', snapshot());
            }, STAY_TIMEOUT);
        }
    }

    function announce() {
        lastUrl = location.href;
        post('ready', snapshot());
    }

    // A reload requests the address as it was when the reload started, before
    // beforeunload could put the params back. Where the Navigation API exists,
    // a reload the page asks for is turned into a replace with the params; a
    // reload from the browser's own menu cannot be stopped and ends in the
    // editor's "not connected" notice.
    if (window.navigation && typeof window.navigation.addEventListener === 'function') {
        window.navigation.addEventListener('navigate', function (event) {
            var url;

            if (event.navigationType !== 'reload' || !event.cancelable || isBuilderPreview()) {
                return;
            }
            url = withCarriedParams(location.href);
            if (!url || url === location.href) {
                return;
            }
            event.preventDefault();
            location.replace(url);
        });
    }

    // pagehide alone often fires too late for the message to reach the parent.
    window.addEventListener('beforeunload', announceLeaving);
    window.addEventListener('pagehide', announceLeaving);
    window.addEventListener('pageshow', function (event) {
        if (!event.persisted) {
            return;
        }
        clearTimeout(stayTimer);
        leaving = false;
        stripPrivateParams();
        // The bridge does not trust a ready from a page that announced leaving.
        pageId = newPageId();
        announce();
    });

    window.bteAgent = { version: 1 };

    loadCarried();
    stripPrivateParams();

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', announce);
    } else {
        announce();
    }
}());
