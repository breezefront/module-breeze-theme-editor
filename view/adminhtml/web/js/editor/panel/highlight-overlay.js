/**
 * Highlight Overlay
 *
 * Marks every DOM element in the live-preview iframe that a field's CSS
 * variable actually affects on the *current* preview page. Triggered by
 * clicking that field's `.bte-field-highlight-icon` button (rendered next
 * to any field with a `property` — see panel/badge-renderer.js
 * `renderHighlightIcon()` and field-renderers/base.js `prepareData()`).
 *
 * Which elements are "affected" cannot be read from field config alone —
 * most fields write to a `:root`-scoped CSS variable — so the preview agent
 * scans the page's compiled CSS for var() references and resolves the
 * recorded selectors against the current page. The preview may be on another
 * origin, so the scan, the marking class and the scroll all run in the agent
 * (view/frontend/web/js/preview-agent.js); this module only asks for it.
 *
 * Result depends on how many elements resolve:
 *   0                          -> info badge, no marking
 *   1                          -> mark it + scroll it into view if offscreen
 *   2..MAX_MARKED_ELEMENTS     -> mark all of them, no scroll (ambiguous target)
 *   > MAX_MARKED_ELEMENTS      -> no marking, info badge with the count instead
 *
 * The info badge is shown in the parent document, as a small corner card
 * sibling of #bte-iframe.
 */
define([
    'jquery',
    'Swissup_BreezeThemeEditor/js/editor/utils/dom/preview-bridge',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/logger',
    'Swissup_BreezeThemeEditor/js/editor/constants'
], function ($, PreviewBridge, Logger, Constants) {
    'use strict';

    var log = Logger.for('panel/highlight-overlay');

    var OVERLAY_ID         = 'bte-highlight-overlay';
    var EMPTY_TEXT         = 'No elements on this page are affected by this change.';
    var ICON_SELECTOR      = '.bte-field-highlight-icon';
    var ICON_ACTIVE_CLASS  = 'bte-field-highlight-icon--active';
    var NS                 = '.bte-highlight-overlay';
    var MAX_MARKED         = Constants.HIGHLIGHT.MAX_MARKED_ELEMENTS;

    var activeVarName  = null;

    function getInfoContainer() {
        var $existing = $('#' + OVERLAY_ID);

        if ($existing.length) {
            return $existing;
        }

        var $el = $('<div>', { id: OVERLAY_ID, 'class': 'bte-highlight-overlay' });
        $(Constants.SELECTORS.IFRAME).after($el);

        return $el;
    }

    function showInfo(text) {
        getInfoContainer().empty().append(
            $('<div>', { 'class': 'bte-highlight-empty', text: text })
        );
    }

    function hideInfo() {
        var $container = $('#' + OVERLAY_ID);

        if ($container.length) {
            $container.empty();
        }
    }

    /**
     * @param {String} varName
     * @returns {Promise}
     */
    function show(varName) {
        if (!varName) {
            return Promise.resolve();
        }

        return PreviewBridge.request('highlight.show', { varName: varName, maxMarked: MAX_MARKED })
            .then(function (result) {
                if (activeVarName !== null && activeVarName !== varName) {
                    return;
                }
                if (!result.count) {
                    log.debug('No elements affected by ' + varName + ' on current page');
                    showInfo(EMPTY_TEXT);
                } else if (!result.marked) {
                    log.debug(result.count + ' elements affected by ' + varName + ' — over the marking cap');
                    showInfo(result.count + ' elements on this page are affected by this change.');
                } else {
                    hideInfo();
                    log.debug(result.marked + ' element(s) marked for ' + varName);
                }
            })
            .catch(function (error) {
                log.warn('Highlight failed: ' + error.message);
                showInfo(EMPTY_TEXT);
            });
    }

    function clear() {
        PreviewBridge.send('highlight.clear');
        hideInfo();
    }

    function clearActiveIcon() {
        activeVarName = null;
        $(ICON_SELECTOR + '.' + ICON_ACTIVE_CLASS).removeClass(ICON_ACTIVE_CLASS);
    }

    /** Force the agent to rebuild its CSS-var usage index on the next show(). */
    function invalidateIndex() {
        PreviewBridge.send('highlight.invalidate');
    }

    return {
        show: show,
        clear: clear,
        invalidateIndex: invalidateIndex,

        init: function () {
            $(document).on('click' + NS, ICON_SELECTOR, function () {
                var $btn = $(this);
                var property = $btn.data('highlightProperty');

                if (!property) {
                    return;
                }

                if (activeVarName === property) {
                    clearActiveIcon();
                    clear();
                    return;
                }

                clearActiveIcon();
                $btn.addClass(ICON_ACTIVE_CLASS);
                activeVarName = property;
                show(property);
            });

            // A new page in the preview has its own agent with a fresh index.
            $(Constants.SELECTORS.IFRAME).on('load' + NS, function () {
                hideInfo();
                clearActiveIcon();
            });
            $(document).on('bte:cssManagerReady' + NS, invalidateIndex);

            log.info('Highlight overlay initialized');
        },

        destroy: function () {
            clear();
            clearActiveIcon();
            $(document).off(NS);
            $(Constants.SELECTORS.IFRAME).off(NS);
        }
    };
});
