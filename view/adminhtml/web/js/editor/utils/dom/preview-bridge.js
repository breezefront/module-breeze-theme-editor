/**
 * Admin side of the preview channel.
 *
 * The preview iframe may be on another origin than the admin page, so the
 * editor never touches its DOM. Commands go to the storefront preview agent
 * (Swissup_BreezeThemeEditor::js/preview-agent.js) through postMessage; the
 * agent reports page state back, and that state is kept here so callers can
 * read it synchronously.
 *
 * Commands issued while no agent is connected (before the first page is up,
 * or between a page unloading and the next one announcing itself) are queued
 * and delivered in order once the next agent says it is ready.
 */
define([
    'jquery',
    'Swissup_BreezeThemeEditor/js/editor/constants',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/logger',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/config-manager'
], function ($, Constants, Logger, configManager) {
    'use strict';

    var log = Logger.for('utils/dom/preview-bridge');

    var PUBLISHED_STYLE_ID = 'bte-theme-css-variables';
    var REQUEST_TIMEOUT = 3000;
    // Preview pages are never cached, so a slow storefront easily needs a few seconds.
    var CONNECT_TIMEOUT = 8000;

    var state = {};
    var styles = {};
    var queue = [];
    var pending = {};
    var sequence = 0;
    var emitter = $({});
    var connectTimer = null;
    var started = false;
    // Page that was connected when the iframe last finished loading, and pages
    // known to be unloaded: their late "ready" must not count for the next page.
    var loadedPageId = null;
    var gonePages = {};

    function resetState() {
        state = {
            ready: false,
            pageId: null,
            origin: null,
            url: null,
            bodyClass: '',
            readyState: null
        };
        styles = {};
    }

    function getIframe() {
        return $(Constants.SELECTORS.IFRAME)[0] || null;
    }

    function getTargetWindow() {
        var iframe = getIframe();

        return iframe ? iframe.contentWindow : null;
    }

    function deliver(message) {
        var win = getTargetWindow();

        if (!win || !state.ready || !state.origin) {
            return false;
        }
        win.postMessage(message, state.origin);

        return true;
    }

    function enqueue(message) {
        if (!deliver(message)) {
            queue.push(message);
        }
    }

    function flushQueue() {
        var waiting = queue;

        queue = [];
        waiting.forEach(enqueue);
    }

    function trackStyles(type, payload) {
        if (type === 'style.upsert' && (!payload.ifExists || styles[payload.id])) {
            styles[payload.id] = true;
        } else if (type === 'style.remove') {
            delete styles[payload.id];
        }
    }

    function applySnapshot(snapshot) {
        state.url = snapshot.url || null;
        state.bodyClass = snapshot.bodyClass || '';
        state.readyState = snapshot.readyState || null;
    }

    function onReady(event, snapshot) {
        if (snapshot.pageId && gonePages[snapshot.pageId]) {
            return;
        }
        clearTimeout(connectTimer);
        state.ready = true;
        state.pageId = snapshot.pageId || null;
        state.origin = event.origin;
        applySnapshot(snapshot);
        styles = {};
        if (snapshot.hasPublishedStyle) {
            styles[PUBLISHED_STYLE_ID] = true;
        }

        log.info('Preview agent connected: ' + state.origin);
        flushQueue();
        emitter.trigger('ready', [snapshot]);
        $(document).trigger('bte:previewReady', [snapshot]);
    }

    function onReply(id, payload) {
        var request = pending[id];

        if (!request) {
            return;
        }
        delete pending[id];
        clearTimeout(request.timer);

        if (payload && payload.error) {
            request.reject(new Error(payload.error));
        } else {
            request.resolve(payload || {});
        }
    }

    /**
     * The preview may navigate to any site (an external link), and that site
     * could speak this protocol; only storefront origins may connect. The
     * server always lists at least the admin's own origin, so an empty list
     * means something went wrong and nothing is trusted.
     *
     * @param {String} origin
     * @returns {Boolean}
     */
    function isAllowedOrigin(origin) {
        var allowed = (configManager.get() || {}).previewOrigins || [];

        return allowed.indexOf(origin) !== -1;
    }

    function onMessage(event) {
        var data = event.data;
        var win = getTargetWindow();

        if (!win || event.source !== win || !data || data.bte !== 1) {
            return;
        }
        if (data.type === 'ready' && !isAllowedOrigin(event.origin)) {
            log.warn('Ignoring preview agent from an unknown origin: ' + event.origin);
            return;
        }
        if (data.type !== 'ready' && event.origin !== state.origin) {
            return;
        }

        switch (data.type) {
            case 'ready':
                onReady(event, data.payload || {});
                break;
            case 'reply':
                onReply(data.id, data.payload);
                break;
            case 'location':
                applySnapshot(data.payload || {});
                emitter.trigger('location', [data.payload || {}]);
                break;
            case 'docClick':
                emitter.trigger('docClick');
                break;
            case 'leaving':
                state.ready = false;
                emitter.trigger('leaving');
                break;
        }
    }

    /**
     * The iframe first loads the admin action page that redirects to the
     * storefront; its load event says nothing about the storefront page.
     *
     * @returns {Boolean}
     */
    function isAdminRedirectPage() {
        var win = getTargetWindow();

        try {
            return !!win && win.location.href.indexOf('breeze_editor/editor/iframe') !== -1;
        } catch (e) {
            return false;
        }
    }

    /**
     * A load means a new document. It is connected only if a "ready" came from
     * a page other than the one connected at the previous load; a slow
     * navigation can deliver the old page's stay-timer "ready" right before.
     */
    function onIframeLoad() {
        clearTimeout(connectTimer);
        if (isAdminRedirectPage()) {
            return;
        }
        if (state.ready && (!state.pageId || state.pageId !== loadedPageId)) {
            loadedPageId = state.pageId;
            return;
        }
        if (state.pageId) {
            gonePages[state.pageId] = true;
        }
        state.ready = false;
        connectTimer = setTimeout(function () {
            if (!state.ready) {
                log.warn('Preview agent did not connect after the iframe loaded');
                emitter.trigger('disconnected');
                $(document).trigger('bte:previewDisconnected');
            }
        }, CONNECT_TIMEOUT);
    }

    resetState();
    window.addEventListener('message', onMessage);

    return {
        /**
         * Watch iframe loads for pages that never connect. Safe to call more than once.
         */
        start: function () {
            if (started) {
                return;
            }
            started = true;
            $(Constants.SELECTORS.IFRAME).on('load.bte-preview-bridge', onIframeLoad);
        },

        /**
         * Fire-and-forget command, delivered in order.
         *
         * @param {String} type
         * @param {Object} [payload]
         */
        send: function (type, payload) {
            payload = payload || {};
            trackStyles(type, payload);
            enqueue({ bte: 1, type: type, payload: payload });
        },

        /**
         * Command with a reply.
         *
         * @param {String} type
         * @param {Object} [payload]
         * @returns {Promise<Object>}
         */
        request: function (type, payload) {
            var id = ++sequence;

            return new Promise(function (resolve, reject) {
                pending[id] = {
                    resolve: resolve,
                    reject: reject,
                    timer: setTimeout(function () {
                        delete pending[id];
                        reject(new Error('Preview agent did not answer "' + type + '"'));
                    }, REQUEST_TIMEOUT)
                };
                enqueue({ bte: 1, id: id, type: type, payload: payload || {} });
            });
        },

        /**
         * Resolves once an agent is connected (immediately if it already is).
         *
         * @returns {Promise<Object>}
         */
        whenReady: function () {
            if (state.ready) {
                return Promise.resolve($.extend({}, state));
            }

            return new Promise(function (resolve) {
                emitter.one('ready', function () {
                    resolve($.extend({}, state));
                });
            });
        },

        on: function (name, handler) {
            emitter.on(name, handler);
        },

        off: function (name, handler) {
            emitter.off(name, handler);
        },

        isReady: function () {
            return state.ready;
        },

        hasStyle: function (id) {
            return !!styles[id];
        },

        getUrl: function () {
            return state.url;
        },

        getBodyClass: function () {
            return state.bodyClass;
        },

        getOrigin: function () {
            return state.origin;
        },

        /**
         * Test hook: forget all state.
         */
        reset: function () {
            Object.keys(pending).forEach(function (id) {
                clearTimeout(pending[id].timer);
            });
            pending = {};
            queue = [];
            clearTimeout(connectTimer);
            emitter.off();
            $(Constants.SELECTORS.IFRAME).off('load.bte-preview-bridge');
            started = false;
            loadedPageId = null;
            gonePages = {};
            resetState();
        }
    };
});
