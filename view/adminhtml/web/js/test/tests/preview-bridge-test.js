/**
 * Preview Bridge Tests
 *
 * Verifies utils/dom/preview-bridge.js — the admin side of the postMessage
 * channel to the storefront preview agent:
 *  - commands wait in a queue until an agent announces itself, then go out
 *    in order to the origin it announced from;
 *  - page state from the agent is readable synchronously;
 *  - messages from anything but the preview iframe, or from another origin
 *    after the handshake, are ignored;
 *  - request() resolves with the agent's reply;
 *  - after an iframe load, a ready from the page that announced leaving does
 *    not count as connected, so a page without an agent is reported.
 */
define([
    'jquery',
    'Swissup_BreezeThemeEditor/js/test/test-framework',
    'Swissup_BreezeThemeEditor/js/editor/utils/dom/preview-bridge',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/config-manager'
], function ($, TestFramework, PreviewBridge, configManager) {
    'use strict';

    var ORIGIN = 'https://store.test';
    var originalConfigGet = configManager.get;

    function setUp() {
        PreviewBridge.reset();
        configManager.get = function () { return { previewOrigins: [ORIGIN] }; };
        $('#bte-iframe').remove();

        var iframe = document.createElement('iframe');
        iframe.id = 'bte-iframe';
        document.body.appendChild(iframe);

        var posted = [];
        iframe.contentWindow.postMessage = function (message, targetOrigin) {
            posted.push({ message: message, targetOrigin: targetOrigin });
        };

        return { iframe: iframe, posted: posted };
    }

    function tearDown() {
        configManager.get = originalConfigGet;
        PreviewBridge.reset();
        $('#bte-iframe').remove();
    }

    function fromAgent(source, origin, data) {
        window.dispatchEvent(new MessageEvent('message', {
            data: data,
            origin: origin,
            source: source
        }));
    }

    function announce(env, payload) {
        fromAgent(env.iframe.contentWindow, ORIGIN, {
            bte: 1,
            type: 'ready',
            payload: $.extend({
                url: ORIGIN + '/women.html?___store=it',
                bodyClass: 'catalog-category-view page-layout-2columns-left',
                readyState: 'interactive',
                hasPublishedStyle: true
            }, payload || {})
        });
    }

    function leave(env, pageId) {
        fromAgent(env.iframe.contentWindow, ORIGIN, { bte: 1, type: 'leaving', payload: { pageId: pageId } });
    }

    function watchDisconnect() {
        var watch = { count: 0 };

        jest.useFakeTimers();
        PreviewBridge.start();
        $(document).on('bte:previewDisconnected.bridgeTest', function () {
            watch.count++;
        });
        watch.stop = function () {
            $(document).off('.bridgeTest');
            jest.useRealTimers();
        };

        return watch;
    }

    return TestFramework.suite('Preview Bridge', {

        'commands sent before the agent is ready are delivered in order on ready': function () {
            var env = setUp();

            try {
                PreviewBridge.send('style.upsert', { id: 'bte-live-preview', css: ':root{}' });
                PreviewBridge.send('style.remove', { id: 'bte-publication-css' });
                this.assertEquals(env.posted.length, 0, 'nothing posted before ready');

                announce(env);

                this.assertEquals(env.posted.length, 2, 'queued commands delivered');
                this.assertEquals(env.posted[0].message.type, 'style.upsert', 'order kept (1)');
                this.assertEquals(env.posted[1].message.type, 'style.remove', 'order kept (2)');
                this.assertEquals(env.posted[0].targetOrigin, ORIGIN, 'posted to the announced origin only');
            } finally {
                tearDown();
            }
        },

        'page state reported by the agent is readable synchronously': function () {
            var env = setUp();

            try {
                announce(env);

                this.assertTrue(PreviewBridge.isReady(), 'ready');
                this.assertEquals(PreviewBridge.getUrl(), ORIGIN + '/women.html?___store=it', 'url');
                this.assertEquals(PreviewBridge.getOrigin(), ORIGIN, 'origin');
                this.assertTrue(PreviewBridge.getBodyClass().indexOf('catalog-category-view') === 0, 'body class');
                this.assertTrue(PreviewBridge.hasStyle('bte-theme-css-variables'), 'published style known');
                this.assertTrue(!PreviewBridge.hasStyle('bte-theme-css-variables-draft'), 'draft not there yet');

                PreviewBridge.send('style.upsert', { id: 'bte-theme-css-variables-draft', css: ':root{}' });
                this.assertTrue(PreviewBridge.hasStyle('bte-theme-css-variables-draft'), 'draft tracked after upsert');

                PreviewBridge.send('style.upsert', { id: 'bte-publication-css', enabled: false, ifExists: true });
                this.assertTrue(!PreviewBridge.hasStyle('bte-publication-css'), 'ifExists does not create');
            } finally {
                tearDown();
            }
        },

        'messages not from the preview iframe are ignored': function () {
            var env = setUp();

            try {
                fromAgent(window, ORIGIN, { bte: 1, type: 'ready', payload: { url: ORIGIN + '/evil' } });

                this.assertTrue(!PreviewBridge.isReady(), 'not ready from a foreign window');
                this.assertEquals(PreviewBridge.getUrl(), null, 'url untouched');
                this.assertEquals(env.posted.length, 0, 'nothing posted');
            } finally {
                tearDown();
            }
        },

        'ready from an origin outside previewOrigins is ignored': function () {
            var env = setUp();

            try {
                fromAgent(env.iframe.contentWindow, 'https://external.example', {
                    bte: 1,
                    type: 'ready',
                    payload: { url: 'https://external.example/' }
                });
                this.assertTrue(!PreviewBridge.isReady(), 'external page cannot connect');

                announce(env);
                this.assertTrue(PreviewBridge.isReady(), 'storefront connects');
            } finally {
                tearDown();
            }
        },

        'no previewOrigins in the config means no origin may connect': function () {
            var env = setUp();

            configManager.get = function () { return {}; };
            try {
                announce(env);
                this.assertTrue(!PreviewBridge.isReady(), 'not connected without an allowlist');
            } finally {
                tearDown();
            }
        },

        'a slow page re-announcing itself does not hide a next page without agent': function () {
            var env = setUp();
            var disconnected = watchDisconnect();

            try {
                announce(env, { pageId: 'old' });
                leave(env, 'old');
                // The old page's stay timer fired before the next page arrived.
                announce(env, { pageId: 'old' });
                this.assertTrue(PreviewBridge.isReady(), 'old page still answers while the server is slow');

                $(env.iframe).trigger('load');
                this.assertTrue(!PreviewBridge.isReady(), 'old page is gone once the iframe loaded');

                PreviewBridge.send('style.upsert', { id: 'bte-live-preview', css: ':root{}' });
                this.assertEquals(env.posted.length, 0, 'commands queued, not posted to a page without agent');

                jest.advanceTimersByTime(8000);
                this.assertEquals(disconnected.count, 1, 'bte:previewDisconnected fired');
            } finally {
                disconnected.stop();
                tearDown();
            }
        },

        'a slow page followed by a page with an agent stays connected': function () {
            var env = setUp();
            var disconnected = watchDisconnect();

            try {
                announce(env, { pageId: 'old' });
                leave(env, 'old');
                announce(env, { pageId: 'old' });
                announce(env, { pageId: 'new', url: ORIGIN + '/gear.html' });
                $(env.iframe).trigger('load');

                this.assertTrue(PreviewBridge.isReady(), 'new page connected');
                PreviewBridge.send('style.upsert', { id: 'bte-live-preview', css: ':root{}' });
                this.assertEquals(env.posted.length, 1, 'commands go straight out');

                jest.advanceTimersByTime(8000);
                this.assertEquals(disconnected.count, 0, 'no disconnect warning');
            } finally {
                disconnected.stop();
                tearDown();
            }
        },

        'the next page announcing itself after the load event connects': function () {
            var env = setUp();
            var disconnected = watchDisconnect();

            try {
                announce(env, { pageId: 'old' });
                leave(env, 'old');
                $(env.iframe).trigger('load');
                announce(env, { pageId: 'new' });

                jest.advanceTimersByTime(8000);
                this.assertTrue(PreviewBridge.isReady(), 'connected');
                this.assertEquals(disconnected.count, 0, 'no disconnect warning');
            } finally {
                disconnected.stop();
                tearDown();
            }
        },

        'an agent without page ids keeps the previous behaviour': function () {
            var env = setUp();
            var disconnected = watchDisconnect();

            try {
                announce(env);
                $(env.iframe).trigger('load');

                jest.advanceTimersByTime(8000);
                this.assertTrue(PreviewBridge.isReady(), 'still connected');
                this.assertEquals(disconnected.count, 0, 'no disconnect warning');
            } finally {
                disconnected.stop();
                tearDown();
            }
        },


        'after the handshake, messages from another origin are ignored': function () {
            var env = setUp();

            try {
                announce(env);
                fromAgent(env.iframe.contentWindow, 'https://evil.test', {
                    bte: 1,
                    type: 'location',
                    payload: { url: 'https://evil.test/phish' }
                });

                this.assertEquals(PreviewBridge.getUrl(), ORIGIN + '/women.html?___store=it', 'url not replaced');
            } finally {
                tearDown();
            }
        },

        'location events update the url; leaving queues commands for the next page': function () {
            var env = setUp();

            try {
                announce(env);
                fromAgent(env.iframe.contentWindow, ORIGIN, {
                    bte: 1,
                    type: 'location',
                    payload: { url: ORIGIN + '/men.html', bodyClass: 'catalog-category-view' }
                });
                this.assertEquals(PreviewBridge.getUrl(), ORIGIN + '/men.html', 'url follows location');

                fromAgent(env.iframe.contentWindow, ORIGIN, { bte: 1, type: 'leaving', payload: {} });
                PreviewBridge.send('style.upsert', { id: 'bte-live-preview', css: ':root{}' });
                this.assertEquals(env.posted.length, 0, 'held while the page is unloading');

                announce(env, { url: ORIGIN + '/gear.html' });
                this.assertEquals(env.posted.length, 1, 'delivered to the next page');
            } finally {
                tearDown();
            }
        },

        'request() resolves with the agent reply': function (done) {
            var env = setUp();
            var self = this;

            announce(env);
            PreviewBridge.request('highlight.show', { varName: '--x', maxMarked: 5 })
                .then(function (result) {
                    self.assertEquals(result.count, 3, 'reply payload passed through');
                })
                .then(function () {
                    tearDown();
                    done();
                }, function (error) {
                    tearDown();
                    done(error);
                });

            var sent = env.posted[0].message;
            fromAgent(env.iframe.contentWindow, ORIGIN, {
                bte: 1,
                type: 'reply',
                id: sent.id,
                payload: { count: 3, marked: 3 }
            });
        }
    });
});
