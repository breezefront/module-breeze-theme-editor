<?php

namespace Swissup\BreezeThemeEditor\Block;

use Magento\Framework\View\Element\Template;

class TestRunner extends Template
{
    /**
     * Check if tests should be rendered based on URL parameter
     *
     * @return bool
     */
    public function shouldRenderTests()
    {
        if ($this->_appState->getMode() !== \Magento\Framework\App\State::MODE_DEVELOPER) {
            return false;
        }

        $jstest = $this->getRequest()->getParam('jstest');

        return $jstest === 'true' || $jstest === '1';
    }
    
    /**
     * Check if tests should auto-run
     *
     * @return bool
     */
    public function shouldAutoRun()
    {
        $request = $this->getRequest();
        $autorun = $request->getParam('autorun');
        
        return $autorun === 'true' || $autorun === '1';
    }
    
    /**
     * Get specific test suite to run (or null for all)
     *
     * @return string|null
     */
    public function getTestSuite()
    {
        return $this->getRequest()->getParam('suite');
    }
    
    /**
     * Check if this is admin context
     *
     * @return bool
     */
    public function isAdminContext()
    {
        // Primary method: Check area code
        try {
            $objectManager = \Magento\Framework\App\ObjectManager::getInstance();
            $state = $objectManager->get(\Magento\Framework\App\State::class);
            $areaCode = $state->getAreaCode();
            
            if ($areaCode === 'adminhtml') {
                return true;
            }
        } catch (\Exception $e) {
            // Area not set yet, continue to fallback
        }
        
        // Fallback method 1: Check request route
        try {
            $request = $this->getRequest();
            $moduleName = $request->getModuleName();
            $controllerName = $request->getControllerName();
            
            // Check if it's admin editor route
            if ($moduleName === 'breeze_editor' && $controllerName === 'editor') {
                return true;
            }
            
            // Check if request is in admin area
            if ($moduleName === 'admin' || str_starts_with($moduleName, 'admin')) {
                return true;
            }
        } catch (\Exception $e) {
            // Request not available, continue to fallback
        }
        
        // Fallback method 2: Check template path
        $template = $this->getTemplate();
        if ($template && (str_contains($template, 'adminhtml') || str_contains($template, 'admin/'))) {
            return true;
        }
        
        // Default: assume frontend
        return false;
    }
    
    /**
     * Get list of test modules to load
     *
     * @return array
     */
    public function getTestModules()
    {
        return $this->isAdminContext() 
            ? $this->getAdminTestModules()
            : $this->getFrontendTestModules();
    }
    
    /**
     * Get frontend test modules
     *
     * @return array
     */
    protected function getFrontendTestModules()
    {
        return [
            'Swissup_BreezeThemeEditor/js/test/tests/auth-manager-test',
            'Swissup_BreezeThemeEditor/js/test/tests/css-manager-test',
            'Swissup_BreezeThemeEditor/js/test/tests/media-attributes-test',
            'Swissup_BreezeThemeEditor/js/test/tests/mode-switching-test',
            'Swissup_BreezeThemeEditor/js/test/tests/panel-integration-test',
            'Swissup_BreezeThemeEditor/js/test/tests/publication-mode-test',
            'Swissup_BreezeThemeEditor/js/test/tests/live-preview-test',
            'Swissup_BreezeThemeEditor/js/test/tests/edit-restrictions-test',
            'Swissup_BreezeThemeEditor/js/test/tests/error-handling-test',
            // Palette & Preset Disabled State Tests (7 tests)
            'Swissup_BreezeThemeEditor/js/test/tests/palette-preset-disabled-test',
            // Color Utils Tests (8 tests)
            'Swissup_BreezeThemeEditor/js/test/tests/color-utils-test',
            // Color Utils RGB Wrapper Tests (6 tests) - NEW
            'Swissup_BreezeThemeEditor/js/test/tests/color-utils-rgb-wrapper-test',
            // Palette Format Mapping Tests (8 tests) - NEW
            'Swissup_BreezeThemeEditor/js/test/tests/palette-format-mapping-test',
            // Badge Renderer Tests (8 tests) - NEW
            'Swissup_BreezeThemeEditor/js/test/tests/badge-renderer-test',
            // Palette System Tests (32 tests)
            'Swissup_BreezeThemeEditor/js/test/tests/palette-manager-test',
            'Swissup_BreezeThemeEditor/js/test/tests/palette-graphql-test',
            'Swissup_BreezeThemeEditor/js/test/tests/palette-section-renderer-test',
            'Swissup_BreezeThemeEditor/js/test/tests/palette-integration-test',
            // Color Field Palette Reference Tests (10 tests)
            'Swissup_BreezeThemeEditor/js/test/tests/color-field-palette-ref-test',
            // Cascade Behavior Tests (7 tests)
            'Swissup_BreezeThemeEditor/js/test/tests/cascade-behavior-test',
            // Color Field Renderer Tests (13 tests)
            'Swissup_BreezeThemeEditor/js/test/tests/color-renderer-test',
            // Field Badges Reset Tests (6 tests)
            'Swissup_BreezeThemeEditor/js/test/tests/field-badges-reset-test',
            // Note: Pickr color picker tests removed - Pickr functionality tested manually
        ];
    }
    
    /**
     * Get admin test modules
     *
     * @return array
     */
    protected function getAdminTestModules()
    {
        return [
            // Admin-specific tests
            'Swissup_BreezeThemeEditor/js/test/tests/admin-auth-manager-test',
            'Swissup_BreezeThemeEditor/js/test/tests/url-navigation-persistence-test',
            // Storage Helper JSON methods (11 tests)
            'Swissup_BreezeThemeEditor/js/test/tests/storage-helper-test',
            // Color Utils Tests (12 tests) - Bug 0 fix verification
            'Swissup_BreezeThemeEditor/js/test/tests/color-utils-test',
            // DOM Color Utils HEX8 Tests (9 tests) - Alpha channel support
            'Swissup_BreezeThemeEditor/js/test/tests/dom-color-utils-test',
            // Page Selector Sync Tests (10 tests)
            'Swissup_BreezeThemeEditor/js/test/tests/page-selector-sync-test',
            // Phase 3: Navigation Panel Tests (20 tests)
            'Swissup_BreezeThemeEditor/js/test/tests/panel-positioning-test',
            'Swissup_BreezeThemeEditor/js/test/tests/navigation-widget-test',
            'Swissup_BreezeThemeEditor/js/test/tests/panel-events-test',
            'Swissup_BreezeThemeEditor/js/test/tests/panel-integration-test',
            // Panel Close Integration Tests (5 tests)
            'Swissup_BreezeThemeEditor/js/test/tests/panel-close-integration-test',
            // Admin-Frontend Alignment Tests (14 tests)
            'Swissup_BreezeThemeEditor/js/test/tests/publication-events-alignment-test',
            'Swissup_BreezeThemeEditor/js/test/tests/selector-alignment-test',
            // Critical Fixes Tests (5 tests) - Pickr CSS + Field Editability
            'Swissup_BreezeThemeEditor/js/test/tests/critical-fixes-test',
            // CssPreviewManager Palette Injection Tests (11 tests) - Bug 3 JS layer fix
            'Swissup_BreezeThemeEditor/js/test/tests/css-preview-manager-palette-test',
            // Palette Reset Behavior Tests (8 tests) - focus-return click fix
            'Swissup_BreezeThemeEditor/js/test/tests/palette-reset-behavior-test',
            // Palette Pickr Tests (20 tests) - normalizeHexAlpha, popup positioning, save/cancel logic
            'Swissup_BreezeThemeEditor/js/test/tests/palette-pickr-test',
            // Field Renderers Tests (64 tests) - prepareData() coverage + property rename + selectedLabel + fontStylesheetMap
            'Swissup_BreezeThemeEditor/js/test/tests/field-renderers-test',
            'Swissup_BreezeThemeEditor/js/test/tests/field-renderers-color-test',
            'Swissup_BreezeThemeEditor/js/test/tests/field-renderers-color-background-test',
            'Swissup_BreezeThemeEditor/js/test/tests/field-handlers-color-background-test',
            // Font Picker Dropdown Handler Tests (14 tests) - open/close/select/outside-click/Escape
            'Swissup_BreezeThemeEditor/js/test/tests/font-picker-test',
            // Font Palette Manager Tests (25 tests) - all public API incl. setCurrentValue/getCurrentValue
            'Swissup_BreezeThemeEditor/js/test/tests/font-palette-manager-test',
            // Font Palette Section Renderer Tests (33 tests) - pure-logic + DOM inline integration
            'Swissup_BreezeThemeEditor/js/test/tests/font-palette-section-renderer-test',
            // Palette Manager Tests (11 tests) - isColorModified uses saved DB value, not unsaved
            'Swissup_BreezeThemeEditor/js/test/tests/palette-manager-test',
            // Palette Manager Init Listener Tests (8 tests) - init() must not wipe subscribers
            'Swissup_BreezeThemeEditor/js/test/tests/palette-manager-init-listeners-test',
            // Publication Selector Tests (20 tests) - canPublish logic + Bug 1 + Bug 2 + fix: server re-fetch after save
            'Swissup_BreezeThemeEditor/js/test/tests/publication-selector-test',
            // Settings Editor Reset/Restore CSS Preview Tests (10 tests) - data-property vs data-css-var bug
            'Swissup_BreezeThemeEditor/js/test/tests/settings-editor-reset-test',
            // Global Reset Button Palette Guard Tests (10 tests) - reset guard ignoring PaletteManager.dirtyColors
            'Swissup_BreezeThemeEditor/js/test/tests/global-reset-palette-test',
            // Discard Published Preview Refresh Tests (14 tests) - bte:publishedDiscarded had no listener
            'Swissup_BreezeThemeEditor/js/test/tests/discard-published-preview-test',
            // Discard Draft Panel Badge Refresh Tests (11 tests) - bte:draftDiscarded had no listener in settings-editor
            'Swissup_BreezeThemeEditor/js/test/tests/discard-draft-panel-test',
            // Toastify Library Tests (17 tests) - DOM structure, types, options, hide/show, shortcuts
            'Swissup_BreezeThemeEditor/js/test/tests/toastify-test',
            // SyncFieldsFromChanges F5 Reload Bug Tests (12 tests) — Issues 018 & 019
            'Swissup_BreezeThemeEditor/js/test/tests/sync-fields-from-changes-test',
            'Swissup_BreezeThemeEditor/js/test/tests/rgb-format-alpha-test',
            // Utils & Toolbar Unit Tests (step 3.3 pre-work)
            // Error Handler Tests (13 tests) - _getErrorMessage + _isCritical
            'Swissup_BreezeThemeEditor/js/test/tests/error-handler-test',
            // Permissions Tests (19 tests) - getPermissions/canX/applyToElement/shouldHide/getRoleDescription
            'Swissup_BreezeThemeEditor/js/test/tests/permissions-test',
            // Loading Utility Tests (12 tests) - show/hide/toggle/isLoading DOM state
            'Swissup_BreezeThemeEditor/js/test/tests/loading-test',
            // Cookie Manager Tests (13 tests) - set/get/delete for store + theme preview cookies
            'Swissup_BreezeThemeEditor/js/test/tests/cookie-manager-test',
            // Device Switcher Widget Tests (9 tests) - _prepareDevicesData/getDevice/setDevice/_switchDevice
            'Swissup_BreezeThemeEditor/js/test/tests/device-switcher-test',
            // Toolbar Toggle Widget Tests (10 tests) - _hideToolbar/_showToolbar/_saveState/_restoreState
            'Swissup_BreezeThemeEditor/js/test/tests/toolbar-toggle-test',
            // ActionExecutor Pure Logic Tests (step 3.4 pre-work) — suggestTitle/mutationCheck/guards/transitions
            'Swissup_BreezeThemeEditor/js/test/tests/action-executor-test',
            // CssStateRestorer Pure Logic Tests (step 3.4 pre-work) — determineCssMode/fallback/switchGuards
            'Swissup_BreezeThemeEditor/js/test/tests/css-state-restorer-test',
            // Color Handler Swatch Tests (11 tests) — Bug A: wrong data key; Bug B: setTimeout/rAF race
            'Swissup_BreezeThemeEditor/js/test/tests/color-handler-swatch-test',
            // CssPreviewManager Subscribe Tests (10 tests) — Bug C: async require race in _subscribeToPaletteChanges
            'Swissup_BreezeThemeEditor/js/test/tests/css-preview-manager-subscribe-test',
            // Scope-Switch CSS Race Condition Tests (18 tests) — stale-response guard + scopeCtx forwarding + reinit
            'Swissup_BreezeThemeEditor/js/test/tests/scope-switch-css-race-test',
            // CssPreviewManager Init Race-Condition Tests (6 tests) — Issue 021 fix: bte:cssManagerReady event
            'Swissup_BreezeThemeEditor/js/test/tests/css-preview-manager-init-race-test',
            // PanelState hiddenFields & getDirtyChanges filtering Tests (7 tests)
            'Swissup_BreezeThemeEditor/js/test/tests/panel-state-test',
            // DependsEvaluator Tests (12 tests) — _evaluate/applyInitialVisibility/updateVisibility
            'Swissup_BreezeThemeEditor/js/test/tests/depends-evaluator-test',
            'Swissup_BreezeThemeEditor/js/test/tests/toggle-custom-values-test',
            // CSS Manager Live Preview Bug Tests (14 tests) — toolbar switchTo() must disable+clear livePreview
            'Swissup_BreezeThemeEditor/js/test/tests/css-manager-live-preview-bug-test',
            // Scope Manager Unit Tests (16 tests) — init/update/get/clear/initialized/typed-getters/edge-cases
            'Swissup_BreezeThemeEditor/js/test/tests/scope-manager-test',
        ];
    }
}
