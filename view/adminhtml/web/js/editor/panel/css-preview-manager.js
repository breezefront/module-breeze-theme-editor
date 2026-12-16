define([
    'jquery',
    'Swissup_BreezeThemeEditor/js/editor/utils/dom/color-utils',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/gradient-utils',
    'Swissup_BreezeThemeEditor/js/editor/utils/dom/preview-bridge',
    'Swissup_BreezeThemeEditor/js/editor/css-manager',
    'Swissup_BreezeThemeEditor/js/editor/utils/browser/storage-helper',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/logger',
    'Swissup_BreezeThemeEditor/js/editor/panel/font-palette-manager',
    'Swissup_BreezeThemeEditor/js/editor/panel/palette-manager',
    'Swissup_BreezeThemeEditor/js/editor/constants',
    'Swissup_BreezeThemeEditor/js/editor/utils/bsync'
], function ($, ColorUtils, GradientUtils, PreviewBridge, CssManager, StorageHelper, Logger, FontPaletteManager, PaletteManager, Constants, Bsync) {
    'use strict';

    var log = Logger.for('panel/css-preview-manager');

    var changes = {};
    var rawCssBlocks = {};  // id → raw CSS string for 'code' fields without property
    var LIVE_PREVIEW_STYLE_ID = 'bte-live-preview';
    var active = false;

    /**
     * Tracks which palette vars were injected for each field var.
     * Key  : field CSS variable  (e.g. '--base-color')
     * Value: array of injected palette vars
     *        (e.g. ['--color-brand-amber-dark', '--color-brand-amber-dark-rgb'])
     *
     * Used to clean up orphaned palette vars when a field's value changes away
     * from a palette reference (reset, overwrite with concrete value, etc.).
     */
    var _fieldPaletteVars = {};

    return {
        /** Cached PaletteManager reference — set lazily in _subscribeToPaletteChanges(). */
        _paletteManager: null,

        /**
         * Initialize preview manager.
         *
         * Returns a Promise that resolves (true) once the iframe has loaded the
         * frontend page (detected by presence of #bte-theme-css-variables) and
         * live-preview changes have been loaded from localStorage.
         *
         * Listens for TWO signals so initialization is never missed:
         *   1. bte:cssManagerReady — fired by css-manager after it guarantees that
         *      #bte-theme-css-variables is in the iframe DOM (either found natively
         *      or created as a placeholder after 20 retries).  This is the primary
         *      trigger and fixes the race condition where the iframe 'load' event
         *      could fire before css-manager finished its own retry loop.
         *   2. #bte-iframe 'load' — kept as a fallback for same-page navigations
         *      inside the iframe (user clicks a link in the frontend preview).
         *
         * Both paths share tryInit() and a resolved guard to prevent double-init.
         *
         * @returns {Promise<boolean>}
         */
        init: function() {
            var self = this;
            return new Promise(function(resolve) {
                var resolved = false;

                function tryInit() {
                    if (!PreviewBridge.isReady()) {
                        return;
                    }

                    // Prevent double-initialization if both signals fire simultaneously.
                    if (resolved) {
                        return;
                    }
                    resolved = true;

                    // Clean up both listeners — no longer needed for this init cycle.
                    $(Constants.SELECTORS.IFRAME).off('load.bte-preview-init');
                    $(document).off('bte:cssManagerReady.bte-preview-init');

                    self._createStyleElement();

                    // Load saved changes from localStorage
                    self._loadFromLocalStorage();

                    // Subscribe to palette changes for cascade behavior
                    self._subscribeToPaletteChanges();

                    log.info('CSS Preview Manager initialized');
                    resolve(true);
                }

                // PRIMARY: css-manager fires this after it guarantees #bte-theme-css-variables
                // is in the DOM — covers the case where iframe 'load' already fired before
                // css-manager finished its retry loop (or created a placeholder at retry 20).
                $(document).on('bte:cssManagerReady.bte-preview-init', tryInit);

                // SECONDARY: iframe 'load' handles navigations that happen after the initial
                // boot cycle (user browses to a different page inside the iframe preview).
                $(Constants.SELECTORS.IFRAME).on('load.bte-preview-init', tryInit);

                // Synchronous attempt: covers the edge case where css-manager already
                // fired bte:cssManagerReady before this Promise was constructed.
                tryInit();
            });
        },
        
        /**
         * Check if preview manager is active (iframe initialized)
         * @returns {Boolean}
         */
        isActive: function() {
            return active;
        },
        
        /**
         * Update CSS preview (refresh styles)
         * Alias for _updateStyles() for public API
         */
        updatePreview: function() {
            if (!this.isActive()) {
                log.warn('CSS Preview Manager not initialized');
                return;
            }
            this._updateStyles();
        },
        
        /**
         * Refresh preview (alias for updatePreview)
         */
        refresh: function() {
            this.updatePreview();
        },

        /**
         * Subscribe to palette color changes
         * Updates CSS variables in live preview when palette colors change
         */
        _subscribeToPaletteChanges: function() {
            var self = this;

            // PaletteManager is a static AMD dependency of this module — no circular
            // dependency exists and no async require is needed.
            self._paletteManager = PaletteManager;

            PaletteManager.subscribe(function(cssVar, hexValue) {
                log.debug('Palette cascade: ' + cssVar + ' -> ' + hexValue);

                // Update HEX version in live preview (e.g. --color-brand-primary)
                self.setVariable(cssVar, hexValue, 'color');

                // Update RGB version so fields with format:rgb can reference
                // var(--color-brand-primary-rgb)
                var rgbValue = self._toRgbFormat(hexValue);
                self.setVariable(cssVar + '-rgb', rgbValue, 'color', { format: 'rgb' });

                // Update color fields that reference this palette color
                self._updateFieldsReferencingPalette(cssVar, hexValue);
            });

            log.info('Subscribed to palette changes');
        },

        /**
         * Update color fields that reference a specific palette color
         * Updates input values and Pickr instances to reflect new palette color
         * 
         * @param {String} cssVar - Palette CSS variable (e.g., "--color-brand-primary")
         * @param {String} hexValue - New HEX value (e.g., "#1979c3")
         */
        _updateFieldsReferencingPalette: function(cssVar, hexValue) {
            // Find all color inputs with this palette reference
            var $inputs = $('.bte-color-input[data-palette-ref="' + cssVar + '"]');

            
            if ($inputs.length === 0) {
                return;
            }
            
            log.debug('Updating ' + $inputs.length + ' field(s) referencing ' + cssVar);
            
            var self = this;
            $inputs.each(function() {
                var $input = $(this);
                var $trigger = $input.siblings('.bte-color-trigger');
                
                // Get field's CSS variable
                var fieldCssVar = $input.attr('data-property');

                
                // Update input value
                $input.val(hexValue);
                
                // Update preview box background
                $trigger.find('.bte-color-preview').css('--preview-color', hexValue);
                
                // Update Pickr instance if exists
                var popupInstance = $trigger.data('popup-instance');
                var pickrInstance = popupInstance && popupInstance.pickr;
                if (pickrInstance) {
                    // Set flag to prevent palette-ref removal
                    $input.data('is-palette-update', true);
                    $trigger.data('is-palette-update', true);
                    
                    pickrInstance.setColor(hexValue, true); // silent=true

                    // Clear flag after short delay (allow Pickr to finish its sync)
                    Bsync.delay(50).then(function() {
                        $input.removeData('is-palette-update');
                        $trigger.removeData('is-palette-update');
                    });
                }
            });
            
            // Update styles after removing field variables
            this._updateStyles();
        },

        /**
         * Create <style> element in iframe body
         * Insert in correct order: published → draft → publication → LIVE PREVIEW (highest priority)
         */
        _createStyleElement: function() {
            // Removed first so the agent re-inserts it last in the cascade.
            PreviewBridge.send('style.remove', { id: LIVE_PREVIEW_STYLE_ID });
            PreviewBridge.send('style.upsert', { id: LIVE_PREVIEW_STYLE_ID, css: ':root {}', enabled: true });
            active = true;
        },

        /**
         * Set CSS variable (with automatic format conversion)
         * Only works in DRAFT mode (editable)
         * 
         * @param {String} varName - CSS variable name
         * @param {String} value - Variable value
         * @param {String} fieldType - Field type
         * @param {Object} fieldData - Additional field data (format, defaultValue, etc.)
         */
        setVariable: function(varName, value, fieldType, fieldData) {
            // Check if editing is allowed
            if (!CssManager.isEditable()) {
                log.warn('Cannot edit in ' + CssManager.getCurrentStatus() + ' mode. Switch to DRAFT to edit.');
                return false;
            }

            if (!active) {
                return false;
            }
            var formattedValue = this._formatValue(value, fieldType, fieldData);
            changes[varName] = {
                value:    formattedValue,
                selector: (fieldData && fieldData.selector) || ':root',
                media:    (fieldData && fieldData.media)    || null
            };


            // When the value is a palette reference (e.g. '--color-brand-amber-primary'),
            // ensure the palette variable and its -rgb variant are defined in the live
            // preview.  Without this, var(--color-brand-amber-primary-rgb) resolves to
            // nothing and produces black colors.
            //
            // Always clean up any palette vars that were previously injected for this
            // field, then re-inject if the new value is still a palette reference.
            // This covers: reset → concrete value, palette-A → palette-B, etc.
            this._cleanupFieldPaletteVars(varName);

            // _paletteManager is set synchronously in _subscribeToPaletteChanges()
            // because PaletteManager is a static AMD dependency of this module.
            if (typeof value === 'string' && value.startsWith('--') && this._paletteManager) {
                var paletteColor = this._paletteManager.getColor(value);
                if (paletteColor) {
                    var hex = paletteColor.value || paletteColor.hex;
                    if (hex) {
                        if (!changes[value]) {
                            changes[value] = { value: hex, selector: ':root' };
                        }
                        var rgbVar = value + '-rgb';
                        if (!changes[rgbVar]) {
                            changes[rgbVar] = { value: this._toRgbFormat(hex), selector: ':root' };
                        }
                        // Track what was injected so cleanup can remove it later
                        _fieldPaletteVars[varName] = [value, rgbVar];
                    }
                }
            }

            // Font-palette role reference (e.g. '--primary-font') — inject the
            // actual font stack so var(--primary-font) resolves in the preview.
            if (fieldType === 'font_picker' &&
                    typeof value === 'string' && value.startsWith('--')) {
                var fontRole = FontPaletteManager.getRole(value);
                if (fontRole) {
                    if (!changes[value]) {
                        changes[value] = { value: fontRole['default'], selector: ':root' };
                    }
                    _fieldPaletteVars[varName] = [value];
                }
            }

            this._updateStyles();
            log.debug('CSS variable updated: ' + varName + ' = ' + formattedValue + ' (type: ' + fieldType + ')');
            return true;
        },

        /**
         * Inject an external stylesheet into the preview iframe (idempotent).
         * Used by font picker to load Google Fonts / custom web fonts in the preview.
         *
         * @param {String} url - Stylesheet URL (e.g. a Google Fonts URL)
         */
        loadFont: function(url) {
            if (!url || !active) {
                return;
            }

            // Stable id from the URL so the same sheet is never injected twice
            PreviewBridge.send('font.load', { slug: url.replace(/[^a-zA-Z0-9]/g, '-'), url: url });
            log.debug('Font stylesheet injected into preview: ' + url);
        },

        /**
         * Remove CSS variable from changes
         * Used when field is reset to palette reference - allows cascade via var()
         * 
         * @param {String} varName - CSS variable name (e.g., '--base-color')
         * @returns {Boolean} true if variable was removed, false if not found
         */
        removeVariable: function(varName) {
            if (!CssManager.isEditable()) {
                log.warn('Cannot edit in ' + CssManager.getCurrentStatus() + ' mode. Switch to DRAFT to edit.');
                return false;
            }

            if (changes[varName]) {
                this._cleanupFieldPaletteVars(varName);
                delete changes[varName];
                this._updateStyles();
                log.debug('CSS variable removed: ' + varName);
                return true;
            }
            return false;
        },

        /**
         * Format value based on field type
         * 
         * @param {String} value - Field value
         * @param {String} fieldType - Field type
         * @param {Object} fieldData - Additional field data (format, defaultValue, etc.)
         * @returns {String} Formatted value
         */
        _formatValue: function(value, fieldType, fieldData) {
            if (!fieldType || value === null || value === undefined) {
                return String(value);
            }
            fieldType = fieldType.toLowerCase();
            switch (fieldType) {
                case 'color':
                case 'color_background':
                    return this._formatColorValue(value, fieldData);
                case 'font_picker':
                    return this._formatFont(value);
                case 'toggle':
                case 'checkbox':
                    if (value === true || value === '1' || value === 1) {
                        return '1';
                    }
                    if (value === false || value === '' || value === '0' || value === 0 || value === null) {
                        return '0';
                    }
                    // A toggle with custom option values sends the value itself.
                    return this._escapeValue(String(value));
                case 'textarea':
                    return this._escapeValue(String(value));
                case 'range':
                case 'number':
                case 'text':
                case 'select':
                default:
                    return String(value);
            }
        },

        /**
         * Convert HEX, RGB or oklch() to lowercase HEX, return anything else as is
         *
         * @param {String} value
         * @returns {String}
         */
        _toHex: function(value) {
            if (ColorUtils.isRgbColor(value)) {
                return ColorUtils.rgbToHex(value);
            }
            if (ColorUtils.isOklchColor(value)) {
                return ColorUtils.oklchToHex(value);
            }
            return ColorUtils.isHexColor(value) ? ColorUtils.normalizeHex(value) : value;
        },

        /**
         * Convert HEX, RGB or oklch() to "r, g, b", or "r, g, b, a" when it has alpha
         *
         * @param {String} value
         * @returns {String}
         */
        _toRgbFormat: function(value) {
            var hex = this._toHex(value);

            return ColorUtils.hex8ToRgba(hex) || ColorUtils.hexToRgb(hex);
        },

        /**
         * Format color value with auto-detection support
         * Matches backend CssGenerator::formatColor() logic
         * 
         * @param {String} value - Color value (HEX, RGB, or palette reference)
         * @param {Object} fieldData - Field data including format and defaultValue
         * @returns {String} Formatted color value
         */
        _formatColorValue: function(value, fieldData) {
            if (!value) {
                return value;
            }
            
            value = String(value);
            fieldData = fieldData || {};
            
            // Palette reference: --color-brand-primary → var(--color-brand-primary)
            if (value.startsWith('--')) {
                // Smart mapping: append -rgb suffix if field requires RGB format
                if (fieldData.format === 'rgb') {
                    return 'var(' + value + '-rgb)';  // --color-brand-primary-rgb
                }
                return 'var(' + value + ')';  // --color-brand-primary (HEX by default)
            }
            
            // Already wrapped: var(--color-test) → var(--color-test)
            if (value.startsWith('var(')) {
                return value;
            }
            
            // Determine format: auto if default exists but no format specified, otherwise hex
            var format = fieldData.format;
            if (!format) {
                format = fieldData.defaultValue ? 'auto' : 'hex';
            }
            
            format = format.toLowerCase();
            
            // Auto-detect format from default value
            if (format === 'auto') {
                var defaultValue = fieldData.defaultValue;
                if (defaultValue && ColorUtils.isRgbColor(defaultValue)) {
                    format = 'rgb';
                } else {
                    format = 'hex';
                }
            }
            
            // Apply requested format
            if (format === 'rgb') {
                // Breeze 2.0: Output RGB format (255, 255, 255)
                if (ColorUtils.isHexColor(value) ||
                        ColorUtils.isRgbColor(value) ||
                        ColorUtils.isOklchColor(value)) {
                    return this._toRgbFormat(value);
                }
            } else {
                // Breeze 3.0: Output HEX format (#ffffff or #rrggbbaa)
                if (ColorUtils.isHexColor(value)) {
                    return ColorUtils.normalizeHex(value);  // #FFFFFF → #ffffff, #RRGGBBAA → #rrggbbaa
                }
                if (ColorUtils.isRgbColor(value)) {
                    return ColorUtils.rgbToHex(value);  // 255, 255, 255 → #ffffff
                }
            }
            
            // Fallback: return as-is
            return value;
        },

        /**
         * Format font with quotes and fallback
         */
        _formatFont: function(font) {
            if (!font) {
                return font;
            }
            font = String(font);
            // CSS-var reference (e.g. '--primary-font') → wrap in var()
            if (font.startsWith('--')) {
                return 'var(' + font + ')';
            }
            // Already quoted or already a full CSS font stack (contains comma) — pass through as-is
            if (font.startsWith('"') || font.startsWith("'") || font.includes(',')) {
                return font;
            }
            return '"' + font + '", sans-serif';
        },

        /**
         * Escape textarea values to prevent CSS injection
         */
        _escapeValue: function(value) {
            return value.replace(/\/\*/g, '/ *').replace(/\*\//g, '* /');
        },


        /**
         * Update styles in iframe, grouped by CSS selector
         */
        _updateStyles: function() {
            if (!active) {
                log.error('Live preview style is not created yet');
                return;
            }

            var noMediaBlocks = {};
            var mediaGroups   = {};  // media => { selector => [lines] }

            Object.keys(changes).forEach(function (varName) {
                var entry    = changes[varName];
                var value    = entry.value;
                var selector = entry.selector || ':root';
                var media    = entry.media    || null;
                var line     = '    ' + varName + ': ' + value + ';';

                if (!media) {
                    if (!noMediaBlocks[selector]) { noMediaBlocks[selector] = []; }
                    noMediaBlocks[selector].push(line);
                } else {
                    if (!mediaGroups[media]) { mediaGroups[media] = {}; }
                    if (!mediaGroups[media][selector]) { mediaGroups[media][selector] = []; }
                    mediaGroups[media][selector].push(line);
                }
            });

            var parts = [];

            // No-media blocks
            Object.keys(noMediaBlocks).forEach(function (selector) {
                parts.push(selector + ' {\n' + noMediaBlocks[selector].join('\n') + '\n}');
            });

            // @media blocks
            Object.keys(mediaGroups).forEach(function (media) {
                var inner = Object.keys(mediaGroups[media]).map(function (selector) {
                    return '    ' + selector + ' {\n' +
                        mediaGroups[media][selector].map(function (l) { return '    ' + l; }).join('\n') +
                        '\n    }';
                }).join('\n');
                parts.push('@media ' + media + ' {\n' + inner + '\n}');
            });

            var css = parts.join('\n');

            // Append raw CSS blocks from 'code' fields (no property)
            var rawParts = Object.keys(rawCssBlocks).map(function (id) {
                return '/* ' + id + ' */\n' + rawCssBlocks[id];
            });
            if (rawParts.length) {
                css = (css ? css + '\n' : '') + rawParts.join('\n');
            }

            PreviewBridge.send('style.upsert', { id: LIVE_PREVIEW_STYLE_ID, css: css || ':root {}', ifExists: true });

            // Save to localStorage
            this._saveToLocalStorage();

            log.debug('CSS Preview updated (' + Object.keys(changes).length + ' vars)');
        },

        /**
         * Load live preview changes from localStorage
         * Note: Field sync is handled by panel.js after config loads
         * @private
         */
        _loadFromLocalStorage: function() {
            try {
                var stored = StorageHelper.getLivePreviewChanges();
                if (stored && Object.keys(stored).length > 0) {
                    // Migrate old flat format: { '--var': 'value' } → { '--var': { value, selector } }
                    changes = {};
                    Object.keys(stored).forEach(function (key) {
                        var entry = stored[key];
                        changes[key] = (typeof entry === 'string')
                            ? { value: entry, selector: ':root', media: null }
                            : { value: entry.value, selector: entry.selector || ':root', media: entry.media || null };
                    });
                    log.info('Loaded live preview from localStorage: ' + Object.keys(changes).length + ' variables');
                }

                var storedRaw = StorageHelper.getRawCssBlocks();
                if (storedRaw && Object.keys(storedRaw).length > 0) {
                    rawCssBlocks = storedRaw;
                    log.info('Loaded raw CSS blocks from localStorage: ' + Object.keys(rawCssBlocks).length + ' blocks');
                }

                if (Object.keys(changes).length > 0 || Object.keys(rawCssBlocks).length > 0) {
                    this._updateStyles();
                }
                // Note: syncFieldsFromChanges() is called by panel.js after fields are rendered
            } catch (e) {
                log.warn('Failed to load live preview from localStorage: ' + e);
            }
        },

        /**
         * Save live preview changes to localStorage
         * @private
         */
        _saveToLocalStorage: function() {
            try {
                StorageHelper.setLivePreviewChanges(changes);
                StorageHelper.setRawCssBlocks(rawCssBlocks);
            } catch (e) {
                log.warn('Failed to save live preview to localStorage: ' + e);
            }
        },

        /**
         * Get all pending changes
         */
        getChanges: function() {
            return $.extend({}, changes);
        },

        /**
         * Sync form fields with live preview changes
         * Updates field values to match what's in live preview
         * @param {jQuery} $panelElement - Optional panel element reference (defaults to #bte-panels-container)
         */
        syncFieldsFromChanges: function($panelElement) {
            var syncedCount = 0;
            
            // Get panel element if not provided
            if (!$panelElement || !$panelElement.length) {
                $panelElement = $(Constants.SELECTORS.PANELS);
            }
            
            if (!$panelElement.length) {
                log.warn('Cannot sync fields: panel element not found');
                return;
            }
            

            
            // Iterate over all changes and update corresponding form fields
            Object.keys(changes).forEach(function(property) {
                var entry = changes[property];
                var value = entry.value;
                
                // Find field with this CSS property
                // Use [data-section][data-field] to match only real form fields,
                // not palette swatches which also carry data-property.
                var $field = $('[data-property="' + property + '"][data-section][data-field]');

                if (!$field.length) {
                    return;
                }
                
                var fieldType = $field.data('type');
                var isColorField = fieldType === 'color' || fieldType === 'color_background';
                var displayValue = value;

                // Fields in RGB format reference the palette as var(--color-x-rgb)
                if (isColorField && typeof value === 'string') {
                    value = value.replace(/^var\((--.+)-rgb\)$/, function (match, paletteVar) {
                        return PaletteManager.getColor(paletteVar) ? 'var(' + paletteVar + ')' : match;
                    });
                    displayValue = value;
                }

                // Convert value back to field format
                if (isColorField) {
                    // Palette reference stored as var(--color-x) in CSS changes,
                    // but the color input must show the resolved HEX value.
                    // data-palette-ref on the input element already holds the raw ref.
                    if (typeof value === 'string' && /^var\(--/.test(value)) {
                        // Strip var() wrapper to get the raw palette ref (--color-x)
                        var paletteRef = value.replace(/^var\((.+)\)$/, '$1');
                        // Resolve the palette ref to its HEX color for display
                        var paletteColor = PaletteManager.getColor(paletteRef);
                        if (paletteColor) {
                            displayValue = paletteColor.hex || paletteColor.value || value;
                        } else {
                            // Color not found in palette; skip DOM update — the
                            // initial render already set the input to the correct hex.
                            displayValue = null;
                        }
                    } else {
                        displayValue = this._toHex(value);
                    }
                }

                // Font palette role reference stored as var(--primary-font) in
                // changes, but the <select> value must be the raw ref '--primary-font'.
                if (fieldType === 'font_picker' &&
                        typeof displayValue === 'string' &&
                        displayValue.startsWith('var(--')) {
                    displayValue = displayValue.replace(/^var\((.+)\)$/, '$1');
                }
                
                // Update field value
                if (displayValue !== null) {
                    if (isColorField) {
                        // Color picker — update both the text input and the preview dot.
                        // $field[0] is the trigger div (data-type="color"),
                        // not an <input type="color">, so we must use fieldType (data-type)
                        // rather than $field.attr('type') which returns undefined for a div.
                        var $colorWrapper = $field.closest('.bte-field-control');
                        var $textInput    = $colorWrapper.find('.bte-color-input, .bte-cbg-input');
                        var $preview      = $colorWrapper.find('.bte-color-preview');
                        if ($textInput.length) {
                            $textInput.val(displayValue);
                        }
                        if (GradientUtils.isGradient(displayValue)) {
                            $preview.attr('style', 'background: ' + displayValue + ';');
                        } else {
                            $preview.attr('style', '--preview-color: ' + displayValue + ';');
                        }

                    } else if ($field.attr('type') === 'checkbox') {
                        $field.prop('checked', $field.is('[data-on-value]')
                            ? String(value) === $field.attr('data-on-value')
                            : value === '1' || value === true);
                    } else {
                        $field.val(displayValue);
                        // For font pickers, mirror the selected font onto the <select> trigger.
                        // Use setProperty() so that CSS custom property references like
                        // '--primary-font' are correctly applied as var(--primary-font).
                        if (fieldType === 'font_picker') {
                            var fontCssValue = displayValue.startsWith('--')
                                ? 'var(' + displayValue + ')'
                                : displayValue;
                            $field[0].style.setProperty('font-family', fontCssValue);
                        }
                    }
                }
                
                // Get section and field codes to update PanelState and badges
                var sectionCode = $field.data('section');
                var fieldCode = $field.data('field');
                
                if (sectionCode && fieldCode) {
                    // Use synchronous require() — at runtime all modules are already in the
                    // RequireJS cache, so sync require is safe here (same pattern as
                    // setVariable() using _paletteManager).  The async form was originally
                    // used to avoid a circular-dependency error at *definition* time:
                    //   field-handlers → field-handlers/base → css-preview-manager
                    // That circularity only matters during the initial module definition,
                    // not at call time.  Using async require here causes PanelState.setValue()
                    // to run in a future microtask, so getChangesCount() still reads 0 when
                    // _updateChangesCount() fires right after syncFieldsFromChanges() returns.
                    try {
                        var PanelState    = require('Swissup_BreezeThemeEditor/js/editor/panel/panel-state');
                        var FieldHandlers = require('Swissup_BreezeThemeEditor/js/editor/panel/field-handlers');

                        // Normalize palette reference: 'var(--color-x)' → '--color-x'
                        // PanelState stores palette refs without var() wrapper (e.g. '--color-red'),
                        // but changes in localStorage are formatted with var() for CSS output.
                        // Without this normalization, a saved palette-ref field (savedValue='--color-x')
                        // would appear dirty after reload because 'var(--color-x)' !== '--color-x'.
                        var stateValue = value;
                        if (typeof stateValue === 'string' && /^var\(--/.test(stateValue)) {
                            stateValue = stateValue.replace(/^var\((.+)\)$/, '$1');
                        } else if (isColorField) {
                            // The draft holds the CSS form of the color: the server rejects RGB
                            // strings, and the saved value may differ only in notation.
                            var fieldState = PanelState.getFieldState(sectionCode, fieldCode);

                            if (fieldState && this._toHex(fieldState.savedValue) === this._toHex(value)) {
                                stateValue = fieldState.savedValue;
                            } else if (ColorUtils.isRgbColor(value)) {
                                stateValue = displayValue;
                            }
                        }

                        // Update PanelState to mark field as changed
                        PanelState.setValue(sectionCode, fieldCode, stateValue);

                        // Update badges to show "Changed" indicator
                        FieldHandlers.updateBadges($panelElement, sectionCode, fieldCode);
                    } catch (e) {
                        log.warn('syncFieldsFromChanges: PanelState/FieldHandlers not in cache yet: ' + e);
                    }
                    
                    log.debug('Synced field value & badges: ' + property + ' -> ' + displayValue + ' (' + sectionCode + '.' + fieldCode + ')');
                } else {
                    log.debug('Synced field value: ' + property + ' -> ' + displayValue + ' (no section/field code)');
                }
                
                syncedCount++;
            }.bind(this));
            
            if (syncedCount > 0) {
                log.info('Synced ' + syncedCount + ' field values from live preview');
            }

            // Restore palette swatch UI from draft changes (F5 / page reload)
            this.syncPaletteSwatchesFromChanges();
        },

        /**
         * Sync palette swatch visuals from persisted draft changes.
         *
         * On page reload, `changes` (loaded from localStorage) may contain
         * palette CSS-var entries (e.g. '--color-brand-primary').
         * syncFieldsFromChanges() intentionally skips palette swatches, so
         * without this step the swatch squares would show stale saved colours
         * while the CSS preview already reflects the draft values.
         *
         * For every palette var found in `changes`:
         *  - update the swatch background-color in the DOM
         *  - mark the swatch dirty (yellow border)
         *  - call PaletteManager.restoreFromDraft() so dirty-state bookkeeping
         *    (reset button, getDirtyChanges, etc.) is consistent
         */
        syncPaletteSwatchesFromChanges: function() {
            var self = this;
            var restoredCount = 0;

            Object.keys(changes).forEach(function(property) {
                var color = self._paletteManager && self._paletteManager.getColor(property);
                if (!color) {
                    return; // not a palette var
                }

                var hexValue = changes[property].value;
                if (!hexValue || typeof hexValue !== 'string') {
                    return;
                }

                // Convert RGB → HEX if stored in old format, oklch() → HEX for Pickr
                if (ColorUtils.isRgbColor(hexValue)) {
                    hexValue = ColorUtils.rgbToHex(hexValue);
                } else if (ColorUtils.isOklchColor(hexValue)) {
                    hexValue = ColorUtils.oklchToHex(hexValue);
                }

                // Picking a swatch for a field also puts the palette color itself into the draft
                if (self._toHex(color.hex || color.value) === self._toHex(hexValue)) {
                    return;
                }

                // Update DOM swatch
                var $swatch = $('[data-property="' + property + '"].bte-palette-swatch');
                if ($swatch.length) {
                    $swatch.find('.bte-swatch-visual').css('background-color', hexValue);
                    $swatch.addClass('bte-swatch-dirty');
                }

                // Restore PaletteManager dirty state without triggering CSS notify
                self._paletteManager.restoreFromDraft(property, hexValue);
                restoredCount++;
            });

            if (restoredCount > 0) {
                log.info('Restored ' + restoredCount + ' palette swatch(es) from draft');
                $(document).trigger('paletteColorChanged');
            }
        },

        /**
         * Check if has pending changes
         */
        hasChanges: function() {
            return Object.keys(changes).length > 0;
        },

        /**
         * Reset all changes
         */
        reset: function() {
            changes = {};
            rawCssBlocks = {};
            _fieldPaletteVars = {};
            if (active) {
                PreviewBridge.send('style.upsert', { id: LIVE_PREVIEW_STYLE_ID, css: ':root {}', ifExists: true });
            }
            
            // Clear localStorage
            try {
                StorageHelper.clearLivePreviewChanges();
                StorageHelper.clearRawCssBlocks();
            } catch (e) {
                log.warn('Failed to clear live preview from localStorage: ' + e);
            }
            
            log.info('CSS Preview reset');
            return true;
        },

        /**
         * Reset specific variable
         */
        resetVariable: function(varName) {
            if (changes[varName]) {
                this._cleanupFieldPaletteVars(varName);
                delete changes[varName];
                this._updateStyles();
                log.info('CSS variable reset: ' + varName);
                return true;
            }
            return false;
        },

        /**
         * Set a raw CSS block for a 'code' field (no CSS property).
         * The block is injected after all CSS variable blocks in the live-preview
         * <style> element.
         *
         * @param {String} id  Unique key, e.g. 'additional_styles_additional_css'
         * @param {String} css Raw CSS string typed in the editor
         */
        setRawCss: function(id, css) {
            if (!css || !css.trim()) {
                delete rawCssBlocks[id];
            } else {
                rawCssBlocks[id] = css;
            }
            this._updateStyles();
            log.debug('Raw CSS block updated: ' + id);
        },

        /**
         * Remove a raw CSS block (e.g. on field reset).
         *
         * @param {String} id
         */
        resetRawCss: function(id) {
            if (rawCssBlocks[id]) {
                delete rawCssBlocks[id];
                this._updateStyles();
                log.debug('Raw CSS block reset: ' + id);
            }
        },

        /**
         * Remove palette vars that were injected for a specific field variable.
         *
         * A palette var is removed only when no OTHER field still references it,
         * covering the case where two fields share the same palette color.
         *
         * @param {String} varName - Field CSS variable (e.g. '--base-color')
         */
        _cleanupFieldPaletteVars: function(varName) {
            var injected = _fieldPaletteVars[varName];
            if (!injected) {
                return;
            }
            injected.forEach(function(paletteVar) {
                var stillNeeded = Object.keys(_fieldPaletteVars).some(function(fv) {
                    return fv !== varName &&
                           _fieldPaletteVars[fv] &&
                           _fieldPaletteVars[fv].indexOf(paletteVar) !== -1;
                });
                if (!stillNeeded) {

                    delete changes[paletteVar];
                }
            });
            delete _fieldPaletteVars[varName];
        },

        /**
         * Load settings object
         */
        load: function(settings) {
            if (!settings || typeof settings !== 'object') {
                return false;
            }
            changes = $.extend({}, settings);
            this._updateStyles();
            log.info('CSS Preview loaded ' + Object.keys(changes).length + ' variables');
            return true;
        },

        /**
         * Re-create live preview style element after iframe navigation
         * Called by device-frame (frontend) or manually (admin) when iframe loads new page
         */
        recreateLivePreviewStyle: function() {
            // Re-create style element
            this._createStyleElement();

            // Re-apply existing changes
            if (Object.keys(changes).length > 0 || Object.keys(rawCssBlocks).length > 0) {
                this._updateStyles();
                log.info('Re-applied ' + Object.keys(changes).length + ' live preview changes and ' + Object.keys(rawCssBlocks).length + ' raw CSS blocks after navigation');
            }

            return true;
        },

        /**
         * Destroy preview manager
         */
        destroy: function() {
            if (active) {
                PreviewBridge.send('style.remove', { id: LIVE_PREVIEW_STYLE_ID });
            }
            active = false;
            changes = {};
            log.info('CSS Preview Manager destroyed');
        }
    };
});
