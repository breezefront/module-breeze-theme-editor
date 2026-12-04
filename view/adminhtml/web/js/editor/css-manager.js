/**
 * CSS Manager (Unified)
 *
 * Single CSS manager for the entire editor — used by both toolbar (css-state-restorer)
 * and panel (settings-editor, css-preview-manager).
 *
 * Manages all CSS layers in the preview iframe:
 *   #bte-theme-css-variables          ← published (always in DOM, from PHP)
 *   #bte-theme-css-variables-draft    ← draft (created dynamically on first DRAFT)
 *   #bte-publication-css              ← historical publication preview (single element)
 *   #bte-live-preview                 ← unsaved draft preview (owned by css-preview-manager)
 *
 * The iframe may be on another origin, so layers are changed through the preview
 * agent (utils/dom/preview-bridge); the agent keeps them in the order above.
 *
 * @module Swissup_BreezeThemeEditor/js/editor/css-manager
 */
define([
    'jquery',
    'Swissup_BreezeThemeEditor/js/graphql/queries/get-css',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/config-manager',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/scope-manager',
    'Swissup_BreezeThemeEditor/js/editor/utils/browser/storage-helper',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/logger',
    'Swissup_BreezeThemeEditor/js/editor/constants',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/publication-state',
    'Swissup_BreezeThemeEditor/js/editor/utils/dom/preview-bridge',
    'Swissup_BreezeThemeEditor/js/lib/toastify'
], function($, getCss, configManager, scopeManager, StorageHelper, Logger, Constants, PublicationState, PreviewBridge, Toastify) {
    'use strict';

    var log = Logger.for('css-manager');
    var PUBLICATION_STATUS = Constants.PUBLICATION_STATUS;
    
    var currentPublicationId = null;

    var PUBLISHED_STYLE_ID    = 'bte-theme-css-variables';
    var DRAFT_STYLE_ID        = 'bte-theme-css-variables-draft';
    var PUBLICATION_STYLE_ID  = 'bte-publication-css';
    var LIVE_PREVIEW_STYLE_ID = 'bte-live-preview';
    var iframeId = null;

    function isAuthError(error) {
        var msg = (error && error.message) || '';
        return msg.indexOf('Authentication required') !== -1 ||
               msg.indexOf('Access token required') !== -1 ||
               msg.indexOf('Invalid access token') !== -1;
    }

    function showAuthErrorToast() {
        var adminUrl = configManager.getAdminUrl('/admin');
        var message = 'Your session has expired. <a href="' + adminUrl +
            '" target="_blank" style="color:#fff;text-decoration:underline;">Login to Admin</a> or refresh the page.';

        Toastify.show('error', message, {
            duration: 10000,
            close: true,
            gravity: 'top',
            position: 'center'
        });
    }
    
    var manager = {
        /**
         * Initialize CSS Manager.
         *
         * Idempotent: if already ready (called by toolbar first, then by panel),
         * the second call resolves immediately without re-initializing.
         *
         * Returns a Promise that resolves to `true` on success or `false` on
         * unrecoverable failure (bad scope, missing iframe).
         * Rejects only when waitForElement times out (iframe never became ready).
         *
         * @param {Object} config - Configuration object
         * @param {String} config.scope    - Scope ('default'|'websites'|'stores')
         * @param {Number} config.scopeId  - Scope ID
         * @param {Number} config.themeId  - Theme ID
         * @param {String} config.iframeId - Preview iframe ID
         * @returns {Promise<Boolean>}
         */
        init: function(config) {
            // Support legacy call: init(scopeId, themeId) → treat as no-op config
            if (typeof config === 'number' || typeof config === 'string') {
                config = {};
            }
            config = config || {};
            var self = this;

            // Idempotent guard: toolbar inits first, panel resolves immediately if ready.
            if (this.isReady()) {
                log.info('CSS Manager already initialized, skipping');
                return Promise.resolve(true);
            }

            // Bootstrap scopeManager if it hasn't been initialised yet
            // (toolbar.js is the canonical first initialiser, but
            //  editor/css-manager may be the entry point in some flows).
            if (!scopeManager.initialized() && (config.scopeId != null || config.scope)) {
                scopeManager.init({
                    scope:   config.scope   || 'stores',
                    scopeId: config.scopeId != null ? config.scopeId : null,
                    themeId: config.themeId || null
                });
            }

            iframeId = config.iframeId || iframeId || 'bte-iframe';

            // Initialize StorageHelper with current scope/theme context
            StorageHelper.init(scopeManager.getScopeId(), scopeManager.getThemeId());

            // Register scope-change listener BEFORE async waiting so scope changes
            // during iframe loading are never missed.
            // off+on prevents duplicates on subsequent init() calls.
            $(document).off('scopeChanged.cssManager').on('scopeChanged.cssManager', function () {
                // scopeManager already updated by scope-selector.js before this event fires.
                manager.reinit(null, true);
            });

            // Validate parameters
            if (!scopeManager.getScopeId() && scopeManager.getScope() !== 'default') {
                log.error('CSS Manager: Invalid scopeId for scope=' + scopeManager.getScope());
                return Promise.resolve(false);
            }

            return PreviewBridge.whenReady()
                .then(function () {
                    if (!PreviewBridge.hasStyle(PUBLISHED_STYLE_ID)) {
                        log.info('CSS Manager: #' + PUBLISHED_STYLE_ID + ' not found - creating empty placeholder');
                        PreviewBridge.send('style.upsert', {
                            id: PUBLISHED_STYLE_ID,
                            css: ':root {}',
                            attrs: { 'data-status': 'published' },
                            enabled: true
                        });
                    }

                    log.info('CSS Manager initialized scope=' + scopeManager.getScope() + ':' + scopeManager.getScopeId());

                    // _applyStoredState() is not called here: the first switchTo() belongs to
                    // css-state-restorer.js, and calling it here too would fetch the draft twice.
                    $(document).trigger('bte:cssManagerReady', {});

                    return true;
                });
        },
        
        /**
         * Check if CSS Manager is ready.
         * Stateless check: looks for #bte-theme-css-variables in the live iframe document.
         * @returns {Boolean}
         */
        isReady: function() {
            return PreviewBridge.isReady() && PreviewBridge.hasStyle(PUBLISHED_STYLE_ID);
        },
        
        /**
         * Apply CSS state based on localStorage.
         * Called once during init() to restore the last known status.
         * @private
         */
        _applyStoredState: function() {
            var status = StorageHelper.getCurrentStatus();
            var publicationId = StorageHelper.getCurrentPublicationId();

            log.info('CSS Manager: Applying stored state: ' + status + ' ' + (publicationId || ''));

            switch (status) {
                case PUBLICATION_STATUS.PUBLISHED:
                    this.switchTo(PUBLICATION_STATUS.PUBLISHED)
                        .catch(function (error) {
                            log.error('CSS Manager: Failed to restore PUBLISHED: ' + error);
                            if (isAuthError(error)) { showAuthErrorToast(); }
                        });
                    break;
                case PUBLICATION_STATUS.PUBLICATION:
                    if (publicationId) {
                        this.switchTo(PUBLICATION_STATUS.PUBLICATION, publicationId)
                            .catch(function (error) {
                                log.error('CSS Manager: Failed to restore PUBLICATION: ' + error);
                                if (isAuthError(error)) { showAuthErrorToast(); }
                            });
                    } else {
                        log.warn('CSS Manager: PUBLICATION status but no ID, falling back to DRAFT');
                        this.switchTo(PUBLICATION_STATUS.DRAFT)
                            .catch(function (error) {
                                log.error('CSS Manager: Failed to restore DRAFT (fallback): ' + error);
                                if (isAuthError(error)) { showAuthErrorToast(); }
                            });
                    }
                    break;
                case PUBLICATION_STATUS.DRAFT:
                default:
                    this.switchTo(PUBLICATION_STATUS.DRAFT)
                        .catch(function (error) {
                            log.error('CSS Manager: Failed to restore DRAFT: ' + error);
                            if (isAuthError(error)) { showAuthErrorToast(); }
                        });
            }
        },

        /**
         * Destroy CSS manager and clean up.
         * Removes publication style, resets state, unbinds listeners.
         */
        destroy: function() {
            this._removePublicationStyle();
            PublicationState.reset();
            currentPublicationId = null;
            $(document).off('scopeChanged.cssManager');
            log.info('CSS Manager destroyed');
        },

        /**
         * @param {String} id
         * @param {Boolean} enabled
         * @private
         */
        _toggleStyle: function(id, enabled) {
            PreviewBridge.send('style.upsert', { id: id, enabled: enabled, ifExists: true });
        },

        _resetLivePreview: function() {
            require(['Swissup_BreezeThemeEditor/js/editor/panel/css-preview-manager'], function(pm) {
                pm.reset();
            });
        },

        _recreateLivePreviewStyle: function() {
            require(['Swissup_BreezeThemeEditor/js/editor/panel/css-preview-manager'], function(pm) {
                pm.recreateLivePreviewStyle();
            });
        },

        /**
         * @param {String} css
         * @private
         */
        _injectPublicationStyle: function(css) {
            PreviewBridge.send('style.upsert', { id: PUBLICATION_STYLE_ID, css: css, enabled: true });
        },

        _removePublicationStyle: function() {
            PreviewBridge.send('style.remove', { id: PUBLICATION_STYLE_ID });
        },

        /**
         * Switch to a different status (DRAFT, PUBLISHED) or load specific publication
         * 
         * @param {String} status - DRAFT | PUBLISHED | PUBLICATION
         * @param {Number} publicationId - Publication ID (required for PUBLICATION status)
         * @param {Object} [ctx] - Optional scope context { scope, scopeId }.
         *                         Falls back to module-level vars when omitted.
         * @returns {Promise}
         */
        switchTo: function(status, publicationId, ctx) {
            log.info('CSS Manager: Switching to ' + status + ' ' + (publicationId || ''));
            
            if (!scopeManager.getScopeId() && scopeManager.getScope() !== 'default') {
                log.error('CSS Manager not initialized');
                return Promise.reject(new Error('CSS Manager not initialized'));
            }
            
            PublicationState.set(status);
            currentPublicationId = publicationId || null;

            // Capture scope context at call time — caller may pass explicit ctx,
            // otherwise fall back to scopeManager (single source of truth).
            // Captured values are used throughout the async chain so that a scope
            // change arriving while a GraphQL request is in-flight does not corrupt
            // the result (stale-closure guard below).
            var effectiveScope   = (ctx && ctx.scope)   || scopeManager.getScope();
            var effectiveScopeId = (ctx && ctx.scopeId != null) ? ctx.scopeId : scopeManager.getScopeId();

            
            var self = this;
            
            switch (status) {
                case PUBLICATION_STATUS.DRAFT:
                    // Load draft CSS via GraphQL and create style dynamically
                    return getCss(effectiveScope, effectiveScopeId, PUBLICATION_STATUS.DRAFT, null)
                        .then(function(response) {
                            // Stale-response guard: scope may have changed while the
                            // request was in-flight — discard result if so.
                            if (effectiveScopeId !== scopeManager.getScopeId()) {
                                log.warn('CSS Manager: DRAFT response for scopeId=' + effectiveScopeId +
                                    ' discarded — current scope is now ' + scopeManager.getScopeId());
                                return { status: PUBLICATION_STATUS.DRAFT, success: false, stale: true };
                            }

                            if (response && response.getThemeEditorCss) {
                                var css = response.getThemeEditorCss.css || '';

                                // Published stays enabled: the agent keeps the draft after it,
                                // so the cascade already gives the draft priority.
                                PreviewBridge.send('style.upsert', {
                                    id: DRAFT_STYLE_ID,
                                    css: css,
                                    attrs: {
                                        'data-scope-id': effectiveScopeId,
                                        'data-created-by': 'editor/css-manager'
                                    },
                                    enabled: true
                                });

                                // Remove publication CSS
                                self._removePublicationStyle();

                                // Re-create live preview style after iframe navigation.
                                self._recreateLivePreviewStyle();

                                log.info('CSS Manager: Showing DRAFT (created dynamically)');
                                return {status: PUBLICATION_STATUS.DRAFT, success: true};
                            } else {
                                throw new Error('Invalid response from GraphQL');
                            }
                        })
                        .catch(function(error) {
                            log.error('Failed to load DRAFT CSS: ' + error);
                            return Promise.reject(error);
                        });
                        
                case PUBLICATION_STATUS.PUBLISHED:
                    // Use existing published style from PHP template
                    self._toggleStyle(PUBLISHED_STYLE_ID, true);
                    self._toggleStyle(DRAFT_STYLE_ID, false);

                    // Disable live preview and clear unsaved changes
                    self._toggleStyle(LIVE_PREVIEW_STYLE_ID, false);
                    self._resetLivePreview();

                    // Remove publication CSS
                    self._removePublicationStyle();

                    log.info('CSS Manager: Showing PUBLISHED');
                    return Promise.resolve({status: PUBLICATION_STATUS.PUBLISHED, success: true});
                    
                case PUBLICATION_STATUS.PUBLICATION:
                    if (!publicationId) {
                        log.error('Publication ID required');
                        return Promise.reject(new Error('Publication ID required'));
                    }
                    
                    // Load publication CSS via GraphQL
                    return getCss(effectiveScope, effectiveScopeId, PUBLICATION_STATUS.PUBLICATION, publicationId)
                        .then(function(response) {
                            // Stale-response guard
                            if (effectiveScopeId !== scopeManager.getScopeId()) {
                                log.warn('CSS Manager: PUBLICATION response for scopeId=' + effectiveScopeId +
                                    ' discarded — current scope is now ' + scopeManager.getScopeId());
                                return { status: PUBLICATION_STATUS.PUBLICATION, success: false, stale: true };
                            }

                            if (response && response.getThemeEditorCss) {
                                var css = response.getThemeEditorCss.css || '';

                                // Disable draft; published stays enabled (cascade order)
                                self._toggleStyle(DRAFT_STYLE_ID, false);

                                // Disable live preview and clear unsaved changes
                                self._toggleStyle(LIVE_PREVIEW_STYLE_ID, false);
                                self._resetLivePreview();

                                // Inject publication CSS (single-element strategy, removes previous)
                                self._injectPublicationStyle(css);

                                log.info('CSS Manager: Showing PUBLICATION ' + publicationId);
                                return {
                                    status: PUBLICATION_STATUS.PUBLICATION,
                                    publicationId: publicationId,
                                    success: true
                                };
                            } else {
                                throw new Error('Invalid response from GraphQL');
                            }
                        })
                        .catch(function(error) {
                            log.error('Failed to load PUBLICATION CSS: ' + error);
                            return Promise.reject(error);
                        });
                        
                default:
                    log.error('Invalid status: ' + status);
                    return Promise.reject(new Error('Invalid status: ' + status));
            }
        },
        
        /**
         * Refresh current status (reload CSS)
         * 
         * @returns {Promise}
         */
        refresh: function() {
            log.info('CSS Manager: Refreshing current status');
            return this.switchTo(PublicationState.get(), currentPublicationId);
        },

        /**
         * Show PUBLISHED CSS.
         * Alias for switchTo(PUBLISHED) — used by settings-editor on bte:publishedDiscarded.
         *
         * @returns {Promise}
         */
        showPublished: function() {
            return this.switchTo(PUBLICATION_STATUS.PUBLISHED);
        },

        /**
         * Refresh published CSS layer from the server.
         *
         * Called after discardBreezeThemeEditorPublished succeeds so the iframe
         * immediately reflects the new published state without a full page reload.
         *
         * @returns {Promise}
         */
        refreshPublishedCss: function() {
            var self = this;

            return getCss(scopeManager.getScope(), scopeManager.getScopeId(), PUBLICATION_STATUS.PUBLISHED, null)
                .then(function(response) {
                    var css = (response &&
                               response.getThemeEditorCss &&
                               response.getThemeEditorCss.css) || '';

                    if (PreviewBridge.hasStyle(PUBLISHED_STYLE_ID)) {
                        PreviewBridge.send('style.upsert', {
                            id: PUBLISHED_STYLE_ID,
                            css: css || ':root {}',
                            ifExists: true
                        });
                        log.info('CSS Manager: Published CSS refreshed in iframe');
                    } else {
                        log.warn('CSS Manager: #bte-theme-css-variables not found, cannot refresh');
                    }

                    return true;
                })
                .catch(function(error) {
                    log.error('CSS Manager: Failed to refresh published CSS: ' + error);
                    return false;
                });
        },

        /**
         * Refresh draft CSS in the iframe after discardDraft succeeds.
         *
         * Fetches the current DRAFT CSS from GraphQL and writes it into the existing
         * #bte-theme-css-variables-draft element. If the element is gone (e.g. after
         * an iframe navigation) it falls back to switchTo(DRAFT) which recreates it.
         *
         * @returns {Promise}
         */
        refreshDraftCss: function() {
            var self = this;

            return getCss(scopeManager.getScope(), scopeManager.getScopeId(), PUBLICATION_STATUS.DRAFT, null)
                .then(function(response) {
                    var css = (response &&
                               response.getThemeEditorCss &&
                               response.getThemeEditorCss.css) || '';

                    if (PreviewBridge.hasStyle(DRAFT_STYLE_ID)) {
                        PreviewBridge.send('style.upsert', {
                            id: DRAFT_STYLE_ID,
                            css: css || ':root {}',
                            ifExists: true
                        });
                        log.info('CSS Manager: Draft CSS refreshed in iframe after discard');
                    } else {
                        log.info('CSS Manager: #bte-theme-css-variables-draft not found, falling back to switchTo(DRAFT)');
                        return self.switchTo(PUBLICATION_STATUS.DRAFT);
                    }

                    return true;
                })
                .catch(function(error) {
                    log.error('CSS Manager: Failed to refresh draft CSS: ' + error);
                    return false;
                });
        },
        
        /**
         * Get current status
         * 
         * @returns {String}
         */
        getCurrentStatus: function() {
            return PublicationState.get();
        },
        
        /**
         * Get current publication ID
         * 
         * @returns {Number|null}
         */
        getCurrentPublicationId: function() {
            return currentPublicationId;
        },
        
        /**
         * Check if current mode is editable
         * Only DRAFT mode allows editing
         * 
         * @returns {Boolean}
         */
        isEditable: function() {
            return PublicationState.isEditable();
        },
        
        /**
         * Update iframe ID (if iframe changes)
         * 
         * @param {String} newIframeId
         */
        setIframeId: function(newIframeId) {
            iframeId = newIframeId;
            log.info('CSS Manager: iframe ID updated to ' + iframeId);
        },

        /**
         * Re-initialize and optionally reset status vars.
         *
         * Fully stateless: no DOM refs to clear. flush=true only resets
         * PublicationState and currentPublicationId so that the next switchTo()
         * starts from a clean state for the new scope.
         *
         * scope/scopeId/themeId are always read from scopeManager (single source of truth).
         *
         * @param {Object|null} _config - Ignored (kept for call-site compatibility); scope is
         *                                read from scopeManager.
         * @param {Boolean}     flush   - if true, reset PublicationState and currentPublicationId
         */
        reinit: function(_config, flush) {
            if (flush) {
                PublicationState.reset();
                currentPublicationId = null;
            }
            log.info('CSS Manager: reinit scope=' + scopeManager.getScope() + ':' + scopeManager.getScopeId() + ' flush=' + !!flush);
        }
    };

    return manager;
});
