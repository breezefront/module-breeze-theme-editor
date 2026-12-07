/**
 * Toggle fields with custom values (issue #23).
 *
 * A toggle that defines two `options` stores options[0].value when off and
 * options[1].value when on, instead of "1" / "". Covers the renderer, the
 * rendered input, reading the value back, `depends` evaluation and the
 * live-preview CSS value.
 */
define([
    'jquery',
    'Swissup_BreezeThemeEditor/js/test/test-framework',
    'Swissup_BreezeThemeEditor/js/editor/panel/field-renderers/toggle',
    'Swissup_BreezeThemeEditor/js/editor/panel/field-handlers/base',
    'Swissup_BreezeThemeEditor/js/editor/panel/depends-evaluator',
    'Swissup_BreezeThemeEditor/js/editor/panel/css-preview-manager'
], function ($, TestFramework, ToggleRenderer, BaseHandler, DependsEvaluator, CssPreviewManager) {
    'use strict';

    var OPTIONS = [
        { value: 'none', label: 'Hidden' },
        { value: 'flex', label: 'Visible' }
    ];

    function field(overrides) {
        return $.extend({
            code: 'visibility',
            label: 'Visibility',
            type: 'TOGGLE',
            property: '--my-display',
            default: 'none',
            value: null,
            params: { options: OPTIONS }
        }, overrides || {});
    }

    function renderInput(overrides) {
        return $('<div>').html(ToggleRenderer.render(field(overrides), 'header')).find('input.bte-toggle-input');
    }

    return TestFramework.suite('Toggle custom values', {

        'renderer: on value means checked, off value and default mean unchecked': function () {
            this.assertTrue(ToggleRenderer.prepareData(field({ value: 'flex' }), 'header').checked, 'flex is on');
            this.assertFalse(ToggleRenderer.prepareData(field({ value: 'none' }), 'header').checked, 'none is off');
            this.assertFalse(ToggleRenderer.prepareData(field(), 'header').checked, 'default none is off');
            this.assertTrue(
                ToggleRenderer.prepareData(field({ default: 'flex' }), 'header').checked,
                'default flex is on'
            );
        },

        'renderer: "1" is not "on" for a toggle with custom values': function () {
            this.assertFalse(ToggleRenderer.prepareData(field({ value: '1' }), 'header').checked);
        },

        'renderer: a toggle without options keeps the 1/"" behaviour': function () {
            var data = ToggleRenderer.prepareData(field({ params: {}, value: '1' }), 'header');

            this.assertTrue(data.checked, '"1" is on');
            this.assertFalse(!!data.hasCustomValues, 'no custom values');
        },

        'rendered input carries both values and the checked state': function () {
            var $input = renderInput({ value: 'flex' });

            this.assertEquals($input.attr('data-off-value'), 'none');
            this.assertEquals($input.attr('data-on-value'), 'flex');
            this.assertTrue($input.prop('checked'), 'checked for the on value');
            this.assertFalse(renderInput({ value: 'none' }).prop('checked'), 'unchecked for the off value');
        },

        'rendered input without options has no value attributes': function () {
            var $input = renderInput({ params: {}, value: '1' });

            this.assertFalse($input.is('[data-on-value]'), 'no data-on-value');
            this.assertTrue($input.prop('checked'), 'still checked for "1"');
        },

        'getInputValue returns the option values': function () {
            var $input = renderInput({ value: 'none' });

            this.assertEquals(BaseHandler.getInputValue($input), 'none', 'off');
            $input.prop('checked', true);
            this.assertEquals(BaseHandler.getInputValue($input), 'flex', 'on');
        },

        'getInputValue keeps booleans for a plain toggle': function () {
            var $input = renderInput({ params: {}, value: '1' });

            this.assertEquals(BaseHandler.getInputValue($input), true);
        },

        'depends compares against the option values': function () {
            var $panel = $('<div class="bte-panel">');
            var $control = $('<div class="bte-field-wrapper" data-field="visibility">')
                .append(renderInput({ value: 'flex' }))
                .appendTo($panel);
            var $dependent = $('<div class="bte-field-wrapper" data-field="gap">')
                .attr('data-depends-on-field', 'visibility')
                .attr('data-depends-on-value', 'flex')
                .attr('data-depends-on-op', 'EQUALS')
                .append('<input type="text">')
                .appendTo($panel);

            DependsEvaluator.applyInitialVisibility($panel);
            this.assertFalse($dependent.hasClass('bte-field-depends-hidden'), 'shown while on');

            $control.find('input').prop('checked', false);
            DependsEvaluator.applyInitialVisibility($panel);
            this.assertTrue($dependent.hasClass('bte-field-depends-hidden'), 'hidden while off');
        },

        'live preview sends the option value as the CSS value': function () {
            this.assertEquals(CssPreviewManager._formatValue('flex', 'toggle', {}), 'flex');
            this.assertEquals(CssPreviewManager._formatValue('none', 'toggle', {}), 'none');
        },

        'live preview keeps 1/0 for a plain toggle': function () {
            this.assertEquals(CssPreviewManager._formatValue(true, 'toggle', {}), '1');
            this.assertEquals(CssPreviewManager._formatValue('', 'toggle', {}), '0');
            this.assertEquals(CssPreviewManager._formatValue(false, 'toggle', {}), '0');
        }
    });
});
