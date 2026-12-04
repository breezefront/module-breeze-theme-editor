/**
 * CSS Preview Manager → Preview Bridge
 *
 * Live preview edits must reach the storefront agent as one `style.upsert` of
 * `#bte-live-preview` carrying the generated CSS. The preview may be on another
 * origin, so nothing may be written to the iframe document directly.
 */
define([
    'Swissup_BreezeThemeEditor/js/test/test-framework',
    'Swissup_BreezeThemeEditor/js/editor/panel/css-preview-manager',
    'Swissup_BreezeThemeEditor/js/editor/utils/dom/preview-bridge',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/publication-state',
    'Swissup_BreezeThemeEditor/js/editor/constants'
], function (TestFramework, CssPreviewManager, PreviewBridge, PublicationState, Constants) {
    'use strict';

    function captureSends(fn) {
        var original = PreviewBridge.send;
        var sent = [];

        PreviewBridge.send = function (type, payload) {
            sent.push({ type: type, payload: payload || {} });
        };
        try {
            fn();
        } finally {
            PreviewBridge.send = original;
            CssPreviewManager.destroy();
        }

        return sent;
    }

    return TestFramework.suite('CSS Preview Manager → Preview Bridge', {

        'setVariable() sends the live preview CSS to the agent': function () {
            PublicationState.set(Constants.PUBLICATION_STATUS.DRAFT);

            var sent = captureSends(function () {
                CssPreviewManager.recreateLivePreviewStyle();
                CssPreviewManager.setVariable('--button-primary-bg', '#e11d48', 'color', {});
            });
            var last = sent[sent.length - 1];

            this.assertEquals(last.type, 'style.upsert', 'last command is an upsert');
            this.assertEquals(last.payload.id, 'bte-live-preview', 'targets the live preview layer');
            this.assertTrue(last.payload.css.indexOf('--button-primary-bg') !== -1, 'CSS carries the variable');
        },

        'setVariable() before the live preview layer exists sends nothing': function () {
            PublicationState.set(Constants.PUBLICATION_STATUS.DRAFT);

            var result;
            var sent = captureSends(function () {
                result = CssPreviewManager.setVariable('--button-primary-bg', '#e11d48', 'color', {});
            });

            this.assertTrue(result === false, 'reports that nothing was applied');
            this.assertEquals(sent.length, 0, 'no command sent');
        }
    });
});
