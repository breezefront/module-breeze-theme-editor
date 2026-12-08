/**
 * IframeHelper preview params
 *
 * Content Builder and Layout Builder build their own storefront preview URLs.
 * withPreviewParams() must give those URLs the store and the signed preview
 * token of the page the preview shows now, so the page gets the editor agent
 * and a storefront on another domain lets the admin frame it.
 */
define([
    'Swissup_BreezeThemeEditor/js/test/test-framework',
    'Swissup_BreezeThemeEditor/js/editor/utils/dom/iframe-helper',
    'Swissup_BreezeThemeEditor/js/editor/utils/dom/preview-bridge',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/config-manager',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/scope-manager',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/preview-token'
], function (TestFramework, IframeHelper, PreviewBridge, configManager, scopeManager, PreviewToken) {
    'use strict';

    var CURRENT = 'https://shop.example.it/sale.html?___store=it&bte_preview_token=signed.abc&jstest=1';

    function withBridge(url, origin, fn) {
        var originalUrl = PreviewBridge.getUrl;
        var originalOrigin = PreviewBridge.getOrigin;

        PreviewBridge.getUrl = function () { return url; };
        PreviewBridge.getOrigin = function () { return origin; };
        try {
            fn();
        } finally {
            PreviewBridge.getUrl = originalUrl;
            PreviewBridge.getOrigin = originalOrigin;
        }
    }

    function withToken(token, fn) {
        var originalGet = PreviewToken.get;

        PreviewToken.get = function () { return token; };
        try {
            fn();
        } finally {
            PreviewToken.get = originalGet;
        }
    }

    return TestFramework.suite('IframeHelper preview params', {

        'withPreviewParams() adds store, token and jstest from the current preview page': function () {
            withBridge(CURRENT, 'https://shop.example.it', function () {
                var url = new URL(IframeHelper.withPreviewParams(
                    'https://shop.example.it/home?bcb_preview=1&bcb_page_id=2'
                ));

                this.assertEquals(url.searchParams.get('___store'), 'it', 'store carried');
                this.assertEquals(url.searchParams.get('bte_preview_token'), 'signed.abc', 'token carried');
                this.assertEquals(url.searchParams.get('jstest'), '1', 'jstest carried');
                this.assertEquals(url.searchParams.get('bcb_preview'), '1', 'builder params kept');
                this.assertEquals(url.pathname, '/home', 'path kept');
            }.bind(this));
        },

        'withPreviewParams() keeps params the URL already has': function () {
            withBridge(CURRENT, 'https://shop.example.it', function () {
                var url = new URL(IframeHelper.withPreviewParams('https://shop.example.it/home?___store=de'));

                this.assertEquals(url.searchParams.get('___store'), 'de', 'own store wins');
                this.assertEquals(url.searchParams.get('bte_preview_token'), 'signed.abc', 'token still added');
            }.bind(this));
        },

        'withPreviewParams() falls back to the issued token and selected store before any page reported': function () {
            var originalGet = configManager.get;
            var originalStore = scopeManager.getStoreCode;

            configManager.get = function () { return { previewToken: 'issued.token' }; };
            scopeManager.getStoreCode = function () { return 'it'; };
            try {
                withBridge(null, null, function () {
                    var url = new URL(IframeHelper.withPreviewParams('https://shop.example.it/home?bcb_preview=1'));

                    this.assertEquals(url.searchParams.get('bte_preview_token'), 'issued.token', 'issued token used');
                    this.assertEquals(url.searchParams.get('___store'), 'it', 'selected store used');
                    this.assertEquals(url.searchParams.get('bcb_preview'), '1', 'builder params kept');
                }.bind(this));
            } finally {
                configManager.get = originalGet;
                scopeManager.getStoreCode = originalStore;
            }
        },

        'withPreviewParams() carries PHP preview values but not builder params': function () {
            withBridge(CURRENT + '&bcb_preview=1&bte_php_preview=%7B%7D', 'https://shop.example.it', function () {
                var url = new URL(IframeHelper.withPreviewParams('https://shop.example.it/about'));

                this.assertTrue(!url.searchParams.has('bcb_preview'), 'no builder param');
                this.assertEquals(url.searchParams.get('bte_php_preview'), '{}', 'pending PHP values kept');
            }.bind(this));
        },

        'postToPreview() targets the preview origin and isFromPreview() checks source and origin': function () {
            var iframe = document.createElement('iframe');
            var posted = [];
            var others = Array.prototype.slice.call(document.querySelectorAll('#bte-iframe'));

            // The shared Jest setup keeps its own #bte-iframe placeholder.
            others.forEach(function (el) { el.id = 'bte-iframe-hidden'; });
            iframe.id = 'bte-iframe';
            document.body.appendChild(iframe);
            try {
                withBridge(CURRENT, 'https://shop.example.it', function () {
                    var win = iframe.contentWindow;
                    var originalPost = win.postMessage;
                    var originalOrigin = IframeHelper._currentPreviewOrigin;

                    // jsdom frames are same-origin; act as a cross-origin one.
                    IframeHelper._currentPreviewOrigin = function () { return PreviewBridge.getOrigin(); };
                    win.postMessage = function (msg, target) { posted.push(target); };
                    try {
                        this.assertTrue(IframeHelper.postToPreview({ type: 'x' }), 'sent');
                        this.assertEquals(posted[0], 'https://shop.example.it', 'addressed to the preview origin');
                        this.assertTrue(
                            IframeHelper.isFromPreview({ source: win, origin: 'https://shop.example.it' }),
                            'preview message accepted'
                        );
                        this.assertTrue(
                            !IframeHelper.isFromPreview({ source: win, origin: 'https://evil.example' }),
                            'other origin rejected'
                        );
                        this.assertTrue(
                            !IframeHelper.isFromPreview({ source: window, origin: 'https://shop.example.it' }),
                            'other window rejected'
                        );
                    } finally {
                        win.postMessage = originalPost;
                        IframeHelper._currentPreviewOrigin = originalOrigin;
                    }
                }.bind(this));
            } finally {
                iframe.remove();
                others.forEach(function (el) { el.id = 'bte-iframe'; });
            }
        },

        'withPreviewParams() uses the refreshed token, not the one the page on show carries': function () {
            withToken('refreshed.token', function () {
                withBridge(CURRENT, 'https://shop.example.it', function () {
                    var url = new URL(IframeHelper.withPreviewParams('https://shop.example.it/home?bcb_preview=1'));

                    this.assertEquals(url.searchParams.get('bte_preview_token'), 'refreshed.token', 'refreshed token');
                    this.assertEquals(url.searchParams.get('___store'), 'it', 'store still from the page');
                }.bind(this));
            }.bind(this));
        },

        'withCurrentToken() replaces the token of a preview URL': function () {
            withToken('refreshed.token', function () {
                var url = new URL(IframeHelper.withCurrentToken(CURRENT + '&bte_php_preview=%7B%7D'));

                this.assertEquals(url.searchParams.get('bte_preview_token'), 'refreshed.token', 'token replaced');
                this.assertEquals(url.searchParams.get('bte_php_preview'), '{}', 'other params kept');
            }.bind(this));
            withToken('', function () {
                this.assertEquals(IframeHelper.withCurrentToken(CURRENT), CURRENT, 'unchanged without a token');
            }.bind(this));
        },

        'reloadPreview() reopens the URL the agent reported, with the current token': function () {
            var frame = { contentWindow: { location: { href: 'https://shop.example.it/sale.html?___store=it' } } };
            var originalGetIframe = IframeHelper.getIframe;
            var originalReady = PreviewBridge.isReady;

            IframeHelper.getIframe = function () { return frame; };
            PreviewBridge.isReady = function () { return true; };
            try {
                withToken('refreshed.token', function () {
                    withBridge(CURRENT + '&bte_php_preview=%7B%7D#reviews', 'https://shop.example.it', function () {
                        var url;

                        IframeHelper.reloadPreview();
                        url = new URL(frame.contentWindow.location.href);
                        this.assertEquals(url.pathname, '/sale.html', 'same page');
                        this.assertEquals(url.searchParams.get('bte_preview_token'), 'refreshed.token', 'current token');
                        this.assertEquals(url.searchParams.get('bte_php_preview'), '{}', 'pending PHP values kept');
                        this.assertEquals(url.hash, '', 'fragment dropped');
                    }.bind(this));
                }.bind(this));
            } finally {
                IframeHelper.getIframe = originalGetIframe;
                PreviewBridge.isReady = originalReady;
            }
        },

        'getPreviewUrl() and getPreviewOrigin() report what the bridge saw': function () {
            withBridge(CURRENT, 'https://shop.example.it', function () {
                this.assertEquals(IframeHelper.getPreviewUrl(), CURRENT, 'url');
                this.assertEquals(IframeHelper.getPreviewOrigin(), 'https://shop.example.it', 'origin');
            }.bind(this));
        }
    });
});
