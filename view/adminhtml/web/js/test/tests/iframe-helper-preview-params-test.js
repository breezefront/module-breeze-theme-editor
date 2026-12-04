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
    'Swissup_BreezeThemeEditor/js/editor/utils/dom/preview-bridge'
], function (TestFramework, IframeHelper, PreviewBridge) {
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

        'withPreviewParams() leaves the URL alone when no preview page is known': function () {
            withBridge(null, null, function () {
                var url = 'https://shop.example.it/home?bcb_preview=1';

                this.assertEquals(IframeHelper.withPreviewParams(url), url, 'unchanged');
            }.bind(this));
        },

        'withPreviewParams() does not carry builder or PHP preview params': function () {
            withBridge(CURRENT + '&bcb_preview=1&bte_php_preview=%7B%7D', 'https://shop.example.it', function () {
                var url = new URL(IframeHelper.withPreviewParams('https://shop.example.it/about'));

                this.assertTrue(!url.searchParams.has('bcb_preview'), 'no builder param');
                this.assertTrue(!url.searchParams.has('bte_php_preview'), 'no PHP preview overrides');
            }.bind(this));
        },

        'getPreviewUrl() and getPreviewOrigin() report what the bridge saw': function () {
            withBridge(CURRENT, 'https://shop.example.it', function () {
                this.assertEquals(IframeHelper.getPreviewUrl(), CURRENT, 'url');
                this.assertEquals(IframeHelper.getPreviewOrigin(), 'https://shop.example.it', 'origin');
            }.bind(this));
        }
    });
});
