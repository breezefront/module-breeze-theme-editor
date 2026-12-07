define([
    'Swissup_BreezeThemeEditor/js/editor/panel/field-renderers/base',
    'text!Swissup_BreezeThemeEditor/template/editor/panel/fields/toggle.html'
], function(BaseFieldRenderer, template) {
    'use strict';

    var ToggleRenderer = Object.create(BaseFieldRenderer);
    ToggleRenderer.templateString = template;

    /**
     * Prepare toggle-specific data
     */
    ToggleRenderer.prepareData = function(field, sectionCode) {
        var data = BaseFieldRenderer.prepareData.call(this, field, sectionCode);

        var value = data.value !== null && data.value !== undefined ? data.value : data.default;
        var options = data.params && data.params.options ? data.params.options : [];

        // options[0] is stored when off, options[1] when on (see Model\Utility\ToggleValues)
        data.hasCustomValues = options.length === 2 &&
            String(options[0].value) !== String(options[1].value);
        if (data.hasCustomValues) {
            data.offValue = String(options[0].value);
            data.onValue = String(options[1].value);
            data.checked = String(value) === data.onValue;
        } else {
            data.checked = value === true || value === 'true' || value === '1' || value === 1;
        }

        return data;
    };

    return ToggleRenderer;
});
