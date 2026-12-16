/**
 * Color fields in RGB format keep alpha in the preview and stay savable after a reload.
 */
define([
    'jquery',
    'Swissup_BreezeThemeEditor/js/test/test-framework',
    'Swissup_BreezeThemeEditor/js/editor/panel/css-preview-manager',
    'Swissup_BreezeThemeEditor/js/editor/panel/palette-manager',
    'Swissup_BreezeThemeEditor/js/editor/panel/panel-state',
    'Swissup_BreezeThemeEditor/js/editor/utils/dom/preview-bridge',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/publication-state',
    'Swissup_BreezeThemeEditor/js/editor/constants'
], function ($, TestFramework, CssPreviewManager, PaletteManager, PanelState, PreviewBridge, PublicationState, Constants) {
    'use strict';

    function savedAfterReload(type, value) {
        var originalSend = PreviewBridge.send;
        var $field = $('<input type="text">').attr({
            'data-property': '--rgb-test',
            'data-type': type,
            'data-section': 'colors',
            'data-field': 'bg'
        }).appendTo('body');

        PreviewBridge.send = function () {};
        PublicationState.set(Constants.PUBLICATION_STATUS.DRAFT);
        PanelState.init({ sections: [{ code: 'colors', label: 'Colors', fields: [{
            code: 'bg', label: 'Bg', type: type, property: '--rgb-test', value: '17, 24, 39', default: '17, 24, 39'
        }] }] });

        try {
            CssPreviewManager.recreateLivePreviewStyle();
            CssPreviewManager.setVariable('--rgb-test', value, type, { format: 'rgb' });
            CssPreviewManager.syncFieldsFromChanges($('body'));

            return PanelState.getChangesForSave().map(function (change) {
                return change.value;
            })[0];
        } finally {
            CssPreviewManager.destroy();
            PanelState.clear();
            PreviewBridge.send = originalSend;
            $field.remove();
        }
    }

    return TestFramework.suite('Color fields in RGB format', {
        'preview keeps alpha of HEX and of a saved RGB value': function () {
            var format = function (value) {
                return CssPreviewManager._formatColorValue(value, { format: 'rgb' });
            };

            this.assertEquals(format('#F7ACAC63'), '247, 172, 172, 0.388');
            this.assertEquals(format('247, 172, 172, 0.388'), '247, 172, 172, 0.388');
            this.assertEquals(format('rgb(17, 24, 39)'), '17, 24, 39');
            this.assertEquals(format('oklch(0% 0 0 / 50%)'), '0, 0, 0, 0.502');
        },

        'draft restored after a reload is saved as HEX': function () {
            this.assertEquals(savedAfterReload('color', '#ff0000'), '#ff0000');
            this.assertEquals(savedAfterReload('color', '#f7acac63'), '#f7acac63');
            this.assertEquals(savedAfterReload('color_background', '#f7acac63'), '#f7acac63');
        },

        'palette reference restored after a reload loses the -rgb suffix': function () {
            PaletteManager.init({ palettes: [{ id: 'default', groups: [{ id: 'brand', colors: [
                { id: 'primary', property: '--color-brand', value: '#1979c3', default: '#1979c3' }
            ] }] }] });

            this.assertEquals(savedAfterReload('color', '--color-brand'), '--color-brand');
            this.assertEquals(savedAfterReload('color_background', '--color-brand'), '--color-brand');
        }
    });
});
