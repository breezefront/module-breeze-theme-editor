/**
 * Preview Token Tests
 *
 * Verifies utils/core/preview-token.js: an editor tab open longer than the
 * preview token lives fetches a fresh one before the old one expires and when
 * the preview loses its agent, and hands it to the agent on show.
 */
define([
    'jquery',
    'Swissup_BreezeThemeEditor/js/test/test-framework',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/preview-token',
    'Swissup_BreezeThemeEditor/js/editor/utils/dom/preview-bridge',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/config-manager'
], function ($, TestFramework, PreviewToken, PreviewBridge, configManager) {
    'use strict';

    var TOKEN_URL = '/admin/breeze_editor/editor/previewToken/key/abc/';

    function makeToken(expiresInSeconds, tag) {
        var payload = JSON.stringify({
            u: 1,
            o: 'https://admin.test',
            e: Math.floor(Date.now() / 1000) + expiresInSeconds
        });

        return window.btoa(payload).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') +
            '.' + (tag || 'sig');
    }

    function setUp(initialToken, answer) {
        var env = { requests: [], sent: [], refreshed: [], restore: [] };
        var originalAjax = $.ajax;
        var originalSend = PreviewBridge.send;
        var originalGet = configManager.get;

        PreviewToken.reset();
        configManager.get = function () {
            return { previewToken: initialToken, previewTokenUrl: TOKEN_URL };
        };
        $.ajax = function (options) {
            var deferred = $.Deferred();

            env.requests.push(options);
            if (answer && answer.fail) {
                deferred.reject({ status: answer.fail });
            } else if (answer) {
                deferred.resolve(answer.body);
            }

            return deferred.promise();
        };
        PreviewBridge.send = function (type, payload) {
            env.sent.push({ type: type, payload: payload });
        };
        $(document).on('bte:previewTokenRefreshed.test', function (e, token) {
            env.refreshed.push(token);
        });

        env.tearDown = function () {
            PreviewToken.reset();
            $.ajax = originalAjax;
            PreviewBridge.send = originalSend;
            configManager.get = originalGet;
            $(document).off('.test');
        };

        return env;
    }

    return TestFramework.suite('Preview Token', {

        'expiresAt() reads the expiry signed into the token': function () {
            var token = makeToken(3600);
            var expiry = PreviewToken.expiresAt(token);

            this.assertTrue(Math.abs(expiry - (Date.now() + 3600 * 1000)) < 2000, 'expiry in ms');
            this.assertNull(PreviewToken.expiresAt(''), 'empty token');
            this.assertNull(PreviewToken.expiresAt('not-base64!.sig'), 'garbage token');
        },

        'get() returns the token issued with the admin page until a refresh': function () {
            var issued = makeToken(8 * 3600);
            var env = setUp(issued, null);

            try {
                this.assertEquals(PreviewToken.get(), issued, 'issued token');
            } finally {
                env.tearDown();
            }
        },

        'start() leaves a token far from expiry alone': function () {
            var env = setUp(makeToken(8 * 3600), { body: { token: makeToken(8 * 3600, 'new') } });

            try {
                PreviewToken.start();
                this.assertEquals(env.requests.length, 0, 'no request');
            } finally {
                env.tearDown();
            }
        },

        'start() refreshes a token about to expire and hands the new one to the agent': function () {
            var fresh = makeToken(8 * 3600, 'fresh');
            var env = setUp(makeToken(60), { body: { token: fresh } });

            try {
                PreviewToken.start();
                this.assertEquals(env.requests.length, 1, 'one request');
                this.assertEquals(env.requests[0].url, TOKEN_URL, 'admin endpoint');
                this.assertEquals(env.requests[0].type, 'GET', 'GET request');
                this.assertEquals(PreviewToken.get(), fresh, 'fresh token in use');
                this.assertEquals(env.sent.length, 1, 'sent to the agent');
                this.assertEquals(env.sent[0].type, 'token.update', 'token.update command');
                this.assertEquals(env.sent[0].payload.token, fresh, 'with the fresh token');
                this.assertEquals(env.refreshed[0], fresh, 'event triggered');
            } finally {
                env.tearDown();
            }
        },

        'start() refreshes an expired token': function () {
            var fresh = makeToken(8 * 3600, 'fresh');
            var env = setUp(makeToken(-60), { body: { token: fresh } });

            try {
                PreviewToken.start();
                this.assertEquals(PreviewToken.get(), fresh, 'fresh token in use');
            } finally {
                env.tearDown();
            }
        },

        'a lost preview agent triggers a refresh': function () {
            var fresh = makeToken(8 * 3600, 'fresh');
            var env = setUp(makeToken(8 * 3600), { body: { token: fresh } });

            try {
                PreviewToken.start();
                $(document).trigger('bte:previewDisconnected');
                this.assertEquals(env.requests.length, 1, 'refreshed on disconnect');
                this.assertEquals(PreviewToken.get(), fresh, 'fresh token in use');
            } finally {
                env.tearDown();
            }
        },

        'a failed or empty answer keeps the current token': function () {
            var issued = makeToken(60);
            var failed = setUp(issued, { fail: 403 });

            try {
                PreviewToken.start();
                this.assertEquals(PreviewToken.get(), issued, 'kept after HTTP error');
                this.assertEquals(failed.sent.length, 0, 'nothing sent to the agent');
            } finally {
                failed.tearDown();
            }

            var expired = setUp(issued, { body: { ajaxExpired: 1, ajaxRedirect: '/admin' } });

            try {
                PreviewToken.start();
                this.assertEquals(PreviewToken.get(), issued, 'kept after an expired admin session');
                this.assertEquals(expired.sent.length, 0, 'nothing sent to the agent');
            } finally {
                expired.tearDown();
            }
        },

        'a throwing listener does not leave later refreshes stuck': function () {
            var env = setUp(makeToken(8 * 3600), { body: { token: makeToken(8 * 3600, 'new') } });

            $(document).one('bte:previewTokenRefreshed.test', function () {
                throw new Error('listener failed');
            });
            try {
                try {
                    PreviewToken.refresh();
                } catch (e) {
                    // the listener's error
                }
                PreviewToken.refresh();
                this.assertEquals(env.requests.length, 2, 'second refresh sent its own request');
            } finally {
                env.tearDown();
            }
        },

        'a new token that already looks due does not trigger an immediate retry': function (done) {
            var env = setUp(makeToken(60), { body: { token: makeToken(60, 'skewed') } });

            PreviewToken.start();
            setTimeout(function () {
                try {
                    this.assertEquals(env.requests.length, 1, 'one request, no loop');
                    done();
                } catch (e) {
                    done(e);
                } finally {
                    env.tearDown();
                }
            }.bind(this), 50);
        },

        'concurrent refreshes share one request': function () {
            var env = setUp(makeToken(8 * 3600), null);

            try {
                PreviewToken.refresh();
                PreviewToken.refresh();
                this.assertEquals(env.requests.length, 1, 'one request in flight');
            } finally {
                env.tearDown();
            }
        },

        'refresh() without an endpoint keeps the current token': function (done) {
            var issued = makeToken(60);
            var env = setUp(issued, null);

            configManager.get = function () { return { previewToken: issued }; };
            PreviewToken.refresh().then(function (token) {
                try {
                    this.assertEquals(token, issued, 'resolves with the current token');
                    this.assertEquals(env.requests.length, 0, 'no request');
                    done();
                } catch (e) {
                    done(e);
                } finally {
                    env.tearDown();
                }
            }.bind(this));
        }
    });
});
