/**
 * Admin Toolbar Coordinator
 * 
 * Ініціалізує всі toolbar компоненти для admin area.
 * Координує роботу navigation, device switcher, admin link,
 * publication selector, scope selector, page selector, and exit button.
 */
define([
    'jquery',
    'mage/template',
    'text!Swissup_BreezeThemeEditor/template/editor/toolbar.html',
    'Swissup_BreezeThemeEditor/js/editor/toolbar/admin-link',
    'Swissup_BreezeThemeEditor/js/editor/toolbar/device-switcher',
    'Swissup_BreezeThemeEditor/js/editor/toolbar/navigation',
    'Swissup_BreezeThemeEditor/js/editor/toolbar/publication-selector',
    'Swissup_BreezeThemeEditor/js/editor/toolbar/scope-selector',
    'Swissup_BreezeThemeEditor/js/editor/toolbar/page-selector',
    'Swissup_BreezeThemeEditor/js/editor/toolbar/toolbar-toggle',
    'Swissup_BreezeThemeEditor/js/editor/toolbar/exit-button',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/config-manager',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/scope-manager',
    'Swissup_BreezeThemeEditor/js/graphql/client',
    'Swissup_BreezeThemeEditor/js/editor/css-manager',
    'Swissup_BreezeThemeEditor/js/editor/panel/settings-editor',
    'Swissup_BreezeThemeEditor/js/editor/utils/dom/iframe-helper',
    'Swissup_BreezeThemeEditor/js/editor/utils/dom/preview-bridge',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/preview-token',
    'Swissup_BreezeThemeEditor/js/editor/utils/browser/url-builder',
    'Swissup_BreezeThemeEditor/js/lib/toastify',
    'Swissup_BreezeThemeEditor/js/editor/utils/browser/storage-helper',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/logger',
    'Swissup_BreezeThemeEditor/js/editor/constants',
    'Swissup_BreezeThemeEditor/js/editor/utils/bsync'
], function ($, mageTemplate, toolbarTemplate, adminLink, deviceSwitcher, navigation,
             publicationSelector, scopeSelector, pageSelector,
             toolbarToggle, exitButton, configManager, scopeManager, graphQLClient,
             cssManager, settingsEditor, iframeHelper, PreviewBridge, PreviewToken, urlBuilder, Toastify,
             StorageHelper, Logger, Constants, Bsync) {
    'use strict';

    var log = Logger.for('toolbar');
    var PUBLICATION_STATUS = Constants.PUBLICATION_STATUS;
    
    /**
     * Initialize admin toolbar
     * @param {Object} config - Configuration object
     * @param {HTMLElement} element - Root element
     */
    return function(config, element) {
        log.info('Initializing admin toolbar');
        log.debug('Config details: scope=' + config.scope + ' scopeId=' + config.scopeId + ' storeCode=' + config.storeCode + ' themeId=' + config.themeId + ' iframeBaseUrl=' + config.iframeBaseUrl);
        
        // Initialize static config (readonly, set once at bootstrap)
        configManager.set({
            graphqlEndpoint: config.graphqlEndpoint,
            authHeader:      config.authHeader      || 'Authorization',
            adminUrl:        config.adminUrl        || '/admin',
            adminBasePath:   config.adminBasePath   || '/admin/',
            permissions:     config.permissions     || {},
            activatePanel:   config.activatePanel   || null,
            previewToken:    config.previewToken    || '',
            previewOrigins:  config.previewOrigins  || [],
            previewTokenUrl: config.previewTokenUrl || '',
            token:           config.token           || ''
        });

        // Initialize runtime scope/theme state
        scopeManager.init({
            scope:     config.scope     || 'stores',
            scopeId:   config.scopeId,
            storeCode: config.storeCode,
            themeId:   config.themeId,
            themeName: config.themeName || null
        });
        
        // Versions up to 1.1.0 persisted the token in localStorage.
        StorageHelper.removeGlobalItem('admin_token');

        if (config.token) {
            log.info('Admin Bearer token initialized');
        } else {
            log.warn('No admin token provided - GraphQL requests will fail');
            log.warn('This usually means AdminTokenGenerator failed to create token');
            log.warn('Check backend logs for errors');
        }
        
        // Links inside the preview keep the store and preview token through the
        // storefront preview agent; the editor only needs to listen to it.
        PreviewBridge.start();
        PreviewToken.start();

        // Render toolbar HTML from template
        var template = mageTemplate(toolbarTemplate);
        var html = template({ data: config });
        $(Constants.SELECTORS.TOOLBAR).html(html);
        
        // Initialize admin link widget
        if ($(Constants.SELECTORS.ADMIN_LINK).length) {
            $(Constants.SELECTORS.ADMIN_LINK).breezeAdminLink({
                adminUrl: config.adminUrl || '/admin',
                username: config.username || 'Admin'
            });
            log.info('Admin link initialized');
        }
        
        // Initialize navigation widget
        if ($(Constants.SELECTORS.NAVIGATION).length && config.components && config.components.navigation) {
            $(Constants.SELECTORS.NAVIGATION).breezeNavigation({
                items: config.components.navigation.items || [],
                panelSelector: Constants.SELECTORS.PANELS,
                panelWidgets: Object.assign({
                     'theme-editor': {
                        selector: '#theme-editor-panel',
                        widget: 'themeSettingsEditor',
                        config: {
                            scope:     config.scope || 'stores',
                            scopeId:   config.scopeId,
                            themeId:   config.themeId,
                            themeName: config.themeName || 'Theme'
                        }
                    }
                }, config.panelWidgets || {})
            });
            log.info('Navigation initialized with lazy panel loading');

            // Auto-activate a panel on page load if requested (e.g. ?activate_panel=content-builder)
            if (config.activatePanel) {
                var _activatePanel = config.activatePanel;
                // Defer until after the current call-stack so the widget is fully ready
                Bsync.nextTick().then(function () {
                    var $nav = $(Constants.SELECTORS.NAVIGATION);
                    var navWidget = $nav.data('swissupBreezeNavigation');
                    if (navWidget && typeof navWidget.setActive === 'function') {
                        log.info('Auto-activating panel: ' + _activatePanel);
                        navWidget.setActive(_activatePanel);
                    }
                });
            }
        }
        
        // Initialize device switcher widget
        if ($(Constants.SELECTORS.DEVICE_SWITCHER).length && config.components && config.components.deviceSwitcher) {
            $(Constants.SELECTORS.DEVICE_SWITCHER).breezeDeviceSwitcher({
                devices: config.components.deviceSwitcher.devices || [Constants.DEVICES.DESKTOP, Constants.DEVICES.TABLET, Constants.DEVICES.MOBILE],
                activeDevice: config.components.deviceSwitcher.default || Constants.DEVICES.DESKTOP,
                iframeSelector: config.iframeSelector || Constants.SELECTORS.IFRAME
            });
            log.info('Device switcher initialized');
        }
        
        // Initialize publication selector widget
        if ($(Constants.SELECTORS.PUBLICATION_SELECTOR).length) {
            $(Constants.SELECTORS.PUBLICATION_SELECTOR).breezePublicationSelector({
                publications:        config.publications || [],
                currentStatus:       config.currentStatus || PUBLICATION_STATUS.DRAFT,
                changesCount:        config.changesCount || 0,
                currentPublicationId: config.currentPublicationId || null,
                scope:               config.scope || 'stores',
                scopeId:             config.scopeId,
                themeId:             config.themeId
            });
            log.info('Publication selector initialized');
        }
        
        // Initialize scope selector widget
        if ($(Constants.SELECTORS.SCOPE_SELECTOR).length) {
            $(Constants.SELECTORS.SCOPE_SELECTOR).breezeScopeSelector({
                websites:       config.storeHierarchy || [],
                currentScope:   config.scope || 'stores',
                currentScopeId: config.scopeId || null,
                iframeSelector: config.iframeSelector || Constants.SELECTORS.IFRAME,
                themeId:        config.themeId || null
            });
            log.info('Scope selector initialized');
        }
        
        // Initialize page selector widget
        if ($(Constants.SELECTORS.PAGE_SELECTOR).length) {
            $(Constants.SELECTORS.PAGE_SELECTOR).breezePageSelector({
                pages: config.pageTypes || [],
                currentPageId: config.currentPageId || null,
                storeCode: config.storeCode || '',
                jstest: config.jstest || false,
                iframeSelector: config.iframeSelector || Constants.SELECTORS.IFRAME,
                themeId: config.themeId || null
            });
            log.info('Page selector initialized');
        }
        
        // Initialize toolbar toggle widget
        if ($(Constants.SELECTORS.TOOLBAR_TOGGLE).length) {
            $(Constants.SELECTORS.TOOLBAR_TOGGLE).breezeToolbarToggle({
                collapsed: false,
                toolbarSelector: '.bte-toolbar'
            });
            log.info('Toolbar toggle initialized');
        }
        
        // Initialize exit button widget
        if ($(Constants.SELECTORS.EXIT_BUTTON).length) {
            var exitUrl = config.exitUrl || window.location.href.split('?')[0];
            $(Constants.SELECTORS.EXIT_BUTTON).breezeExitButton({
                exitUrl: exitUrl,
                label: 'Exit'
            });
            log.info('Exit button initialized');
        }
        
        // Initialize preview manager
        _initializePreview(config);
        
        // Bind global events
        _bindGlobalEvents(config);
        
        log.info('Admin toolbar initialized successfully');
        
        /**
         * Initialize preview iframe with draft CSS
         * 
         * @param {Object} config - Toolbar configuration
         */
        function _initializePreview(config) {
            var iframeSelector = config.iframeSelector || Constants.SELECTORS.IFRAME;
            var $iframe = $(iframeSelector);
            
            if (!$iframe.length) {
                log.warn('Preview iframe not found: ' + iframeSelector);
                return;
            }
            
            // Wait for iframe to load
            $iframe.on('load.bte-preview', function() {
                log.debug('Iframe loaded, triggering CSS state restoration...');
                
                // Save current URL to localStorage
                iframeHelper.saveCurrentUrl();
                
                // Trigger event to restore CSS state (Draft/Published/Publication)
                // Publication selector will handle restoring the correct CSS from localStorage
                $(document).trigger('bte:iframeReloaded', {
                    iframeId: iframeSelector.replace('#', '')
                });
            });
            
            // Start URL synchronization (localStorage + parent URL)
            iframeHelper.startUrlSync();
            
            log.info('Preview manager initialized');
        }
        
        /**
         * Bind global events for cross-component communication
         * 
         * @param {Object} config - Toolbar configuration
         */
        function _bindGlobalEvents(config) {
            var iframeSelector = config.iframeSelector || Constants.SELECTORS.IFRAME;
            var iframeId = iframeSelector.replace('#', '');

            // A page reached without the preview link (a POST form, a redirect that
            // drops the query) has no agent, so edits cannot reach it. Offer to
            // reopen the last connected page through the editor.
            $(document).on('bte:previewDisconnected', function() {
                Toastify.show('warning',
                    'This page is not connected to the editor, so changes are not shown on it. ' +
                    '<a href="#" class="bte-preview-reconnect" style="color:#fff;text-decoration:underline;">' +
                    'Reload the last page in the editor</a>',
                    { duration: 10000, close: true, gravity: 'top', position: 'center' });
            });
            $(document).on('click', '.bte-preview-reconnect', function(e) {
                var $iframe = $(iframeSelector);
                var path = iframeHelper.extractPath(iframeHelper.getCurrentUrl() || '/');

                e.preventDefault();
                $iframe.attr('src', $iframe.attr('src').replace(
                    /\/url\/[^\/]+\//,
                    '/url/' + urlBuilder.encodePathParam(path) + '/'
                ));
            });
            
            // Refresh CSS after status change (handled by publication-selector + css-manager)
            // This event is informational only - css-manager already switched CSS
            $(document).on('publicationStatusChanged', function(e, data) {
                log.info('Publication status changed: ' + data.status + ' ' + (data.publicationId || ''));
                // No action needed - css-manager already switched CSS in publication-selector
            });

            // When scope changes: update navigation panelWidgets config so re-init uses new scope.
            // scopeManager is already updated by scope-selector.js before this event fires.
            $(document).on(Constants.EVENTS.SCOPE_CHANGED, function(e, scope, scopeId, storeCode) {
                log.info('Toolbar: scope changed to ' + scope + ':' + scopeId + ' (' + storeCode + ')');

                // Update navigation panelWidget config (used on first lazy init)
                var $nav = $(Constants.SELECTORS.NAVIGATION);
                var navWidget = $nav.data('swissupBreezeNavigation');
                if (navWidget && navWidget.options.panelWidgets['theme-editor']) {
                    navWidget.options.panelWidgets['theme-editor'].config.scope   = scope;
                    navWidget.options.panelWidgets['theme-editor'].config.scopeId = scopeId;
                    navWidget.options.panelWidgets['theme-editor'].config.themeId = null;
                }

                log.info('Toolbar: navigation panel config updated for new scope');
            });
            
            // Update page-selector when iframe navigates to different page type
            // Triggered by iframe-helper.js when body class changes
            $(document).on('bte:pageTypeChanged', function(e, data) {
                log.debug('Page type changed - updating page selector');
                log.debug('URL: ' + data.url);
                log.debug('Page Type: ' + data.pageType);
                
                // Update page-selector widget
                var $pageSelector = $(Constants.SELECTORS.PAGE_SELECTOR);
                if ($pageSelector.length && $pageSelector.data('swissupBreezePageSelector')) {
                    var success = $pageSelector.breezePageSelector('updateCurrentPageType', data.pageType);
                    
                    if (success) {
                        log.info('Page selector updated successfully');
                    } else {
                        log.warn('Failed to update page selector');
                    }
                } else {
                    log.warn('Page selector widget not found or not initialized');
                }
            });
            
            log.info('Global events bound');
        }
    };
});
