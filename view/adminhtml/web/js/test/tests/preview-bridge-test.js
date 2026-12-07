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
 *  - request() resolves with the agent's reply.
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
        configManager.get = function () {
            return $.extend({}, originalConfigGet.call(configManager), { previewOrigins: [ORIGIN] });
        };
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

        'with an empty previewOrigins list no agent may connect': function () {
            var env = setUp();

            configManager.get = function () { return { previewOrigins: [] }; };
            try {
                announce(env);
                this.assertTrue(!PreviewBridge.isReady(), 'nothing is trusted');
            } finally {
                tearDown();
            }
        },

        'a slow page: the old page stay-timer ready does not hide a page without agent': function () {
            var env = setUp();

            try {
                PreviewBridge.start();
                announce(env, { pageId: 'old' });
                $(env.iframe).trigger('load');
                this.assertTrue(PreviewBridge.isReady(), 'first page connected');

                // Navigation starts, the server is slow: the old page says it
                // is leaving, then its stay timer says it is still here.
                fromAgent(env.iframe.contentWindow, ORIGIN, { bte: 1, type: 'leaving', payload: { pageId: 'old' } });
                announce(env, { pageId: 'old' });
                this.assertTrue(PreviewBridge.isReady(), 'stay timer reconnects the old page');

                // The next page loads without an agent (a redirect dropped the token).
                $(env.iframe).trigger('load');
                this.assertTrue(!PreviewBridge.isReady(), 'new document is not connected');

                PreviewBridge.send('style.upsert', { id: 'bte-live-preview', css: ':root{}' });
                this.assertEquals(env.posted.length, 0, 'commands queue instead of going to a page with no listener');

                announce(env, { pageId: 'old' });
                this.assertTrue(!PreviewBridge.isReady(), 'a late ready from the unloaded page is ignored');

                announce(env, { pageId: 'next', url: ORIGIN + '/next.html' });
                this.assertTrue(PreviewBridge.isReady(), 'an agent on the next page connects');
                this.assertEquals(env.posted.length, 1, 'queued command delivered to it');
            } finally {
                tearDown();
            }
        },

        'a normal navigation stays connected after the iframe load': function () {
            var env = setUp();

            try {
                PreviewBridge.start();
                announce(env, { pageId: 'a' });
                $(env.iframe).trigger('load');
                fromAgent(env.iframe.contentWindow, ORIGIN, { bte: 1, type: 'leaving', payload: { pageId: 'a' } });
                announce(env, { pageId: 'b' });
                $(env.iframe).trigger('load');

                this.assertTrue(PreviewBridge.isReady(), 'next page announced before load');
                PreviewBridge.send('style.upsert', { id: 'bte-live-preview', css: ':root{}' });
                this.assertEquals(env.posted.length, 1, 'delivered right away');
            } finally {
                tearDown();
            }
        },

        'an agent without pageId keeps working across loads': function () {
            var env = setUp();

            try {
                PreviewBridge.start();
                announce(env);
                $(env.iframe).trigger('load');
                announce(env);
                $(env.iframe).trigger('load');

                this.assertTrue(PreviewBridge.isReady(), 'older agent still counts as connected');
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
