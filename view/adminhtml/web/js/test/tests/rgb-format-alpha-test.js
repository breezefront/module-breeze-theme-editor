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

    var PALETTES = [{ id: 'default', groups: [{ id: 'brand', colors: [
        { id: 'primary', property: '--color-brand', value: '#1979C3', default: '#1979C3' }
    ] }] }];

    /**
     * Put a value into the draft, restore it as a page reload does, and pass the result to `inspect`.
     * The browser runner shares the modules between suites, so their state is put back.
     */
    function reload(field, inspect) {
        var original = {
                send: PreviewBridge.send,
                status: PublicationState.get(),
                draft: CssPreviewManager.getChanges(),
                paletteManager: CssPreviewManager._paletteManager,
                palettes: PaletteManager.palettes,
                dirtyColors: PaletteManager.dirtyColors,
                panelState: $.extend({}, PanelState)
            },
            $field = $(
                '<div class="bte-field-control">' +
                    '<div class="bte-color-preview"></div>' +
                    '<input type="text" class="' +
                        (field.type === 'color' ? 'bte-color-input' : 'bte-cbg-input') + '">' +
                '</div>'
            ).appendTo('body');

        $field.find('input').attr({
            'data-property': '--rgb-test',
            'data-type': field.type,
            'data-section': 'colors',
            'data-field': 'bg'
        });

        PreviewBridge.send = function () {};

        try {
            PublicationState.set(Constants.PUBLICATION_STATUS.DRAFT);
            CssPreviewManager.load({});
            CssPreviewManager._paletteManager = PaletteManager;
            PaletteManager.init({ palettes: PALETTES });
            PanelState.init({ sections: [{ code: 'colors', label: 'Colors', fields: [{
                code: 'bg', label: 'Bg', type: field.type, property: '--rgb-test',
                value: field.saved || '17, 24, 39', default: '17, 24, 39'
            }] }] });
            CssPreviewManager.recreateLivePreviewStyle();
            CssPreviewManager.setVariable('--rgb-test', field.draft, field.type, { format: field.format || 'rgb' });
            CssPreviewManager.syncFieldsFromChanges($('body'));

            return inspect($field);
        } finally {
            CssPreviewManager.resetVariable('--rgb-test');
            CssPreviewManager.load(original.draft);
            CssPreviewManager._paletteManager = original.paletteManager;
            PaletteManager.palettes = original.palettes;
            PaletteManager.dirtyColors = original.dirtyColors;
            $.extend(PanelState, original.panelState);
            PublicationState.set(original.status);
            PreviewBridge.send = original.send;
            $field.remove();
        }
    }

    function savedAfterReload(type, draft) {
        return reload({ type: type, draft: draft }, function () {
            return PanelState.getChangesForSave()[0].value;
        });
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
            this.assertEquals(savedAfterReload('color', '--color-brand'), '--color-brand');
            this.assertEquals(savedAfterReload('color_background', '--color-brand'), '--color-brand');
        },

        'a saved color is not dirty after a reload, whatever its notation': function () {
            var self = this;

            [
                { type: 'color', saved: '255, 0, 0', draft: '#FF0000' },
                { type: 'color', saved: '247, 172, 172, 0.388', draft: '#F7ACAC63' },
                { type: 'color', saved: '#FF0000', draft: '#FF0000', format: 'hex' },
                { type: 'color_background', saved: '255, 0, 0', draft: '#FF0000' }
            ].forEach(function (field) {
                self.assertEquals(reload(field, function () {
                    return PanelState.getChangesCount();
                }), 0, field.type + ' ' + field.saved);
            });
        },

        'a swatch picked for a field does not mark the palette color as changed': function () {
            this.assertFalse(reload({ type: 'color', draft: '--color-brand' }, function () {
                return PaletteManager.hasDirtyChanges();
            }));
        },

        'color_background is formatted like color, gradients stay as they are': function () {
            var format = function (value) {
                return CssPreviewManager._formatValue(value, 'color_background', { format: 'rgb' });
            };

            this.assertEquals(format('#F7ACAC63'), '247, 172, 172, 0.388');
            this.assertEquals(format('--color-brand'), 'var(--color-brand-rgb)');
            this.assertEquals(format('linear-gradient(90deg, #fff 0%, #000 100%)'), 'linear-gradient(90deg, #fff 0%, #000 100%)');
        },

        'color_background shows the palette color after a reload': function () {
            var self = this;

            reload({ type: 'color_background', draft: '--color-brand' }, function ($field) {
                self.assertEquals($field.find('input').val(), '#1979C3');
                self.assertStringContains($field.find('.bte-color-preview').attr('style'), '#1979C3');
            });
        }
    });
});
