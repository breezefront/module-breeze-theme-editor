/**
 * Iframe Helper for Admin Area
 *
 * Current URL and page type of the #bte-iframe preview, kept in step with the
 * admin URL and localStorage. The iframe may be on another origin, so page
 * state comes from the preview agent through utils/dom/preview-bridge.
 */
define([
    'jquery',
    'Swissup_BreezeThemeEditor/js/editor/utils/browser/storage-helper',
    'Swissup_BreezeThemeEditor/js/editor/utils/browser/url-builder',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/config-manager',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/logger',
    'Swissup_BreezeThemeEditor/js/editor/constants',
    'Swissup_BreezeThemeEditor/js/editor/utils/dom/preview-bridge',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/scope-manager',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/preview-token'
], function ($, StorageHelper, urlBuilder, configManager, Logger, Constants, PreviewBridge, scopeManager,
             PreviewToken) {
    'use strict';

    var log = Logger.for('utils/dom/iframe-helper');

    var TOKEN_PARAM = 'bte_preview_token';
    // Same list the storefront agent carries across in-frame links.
    var PREVIEW_PARAMS = ['___store', 'preview_theme', 'jstest', TOKEN_PARAM, 'bte_php_preview'];

    return {

        /**
         * Window of the preview iframe. It may be cross-origin: assigning its
         * location is allowed, reading anything from it is not.
         *
         * @returns {Window|null}
         */
        getWindow: function() {
            var iframe = this.getIframe();

            return iframe ? iframe.contentWindow : null;
        },

        /**
         * Get iframe element
         * 
         * @returns {HTMLIFrameElement|null}
         */
        getIframe: function() {
            var $iframe = $(Constants.SELECTORS.IFRAME);
            return $iframe.length ? $iframe[0] : null;
        },

        /**
         * @returns {Boolean}
         */
        isReady: function() {
            return PreviewBridge.isReady();
        },

        /**
         * Full URL of the page the preview shows, as its agent last reported it.
         *
         * Read this instead of iframe.contentWindow.location: the preview may be
         * on another origin, where that read throws.
         *
         * @returns {String|null}
         */
        getPreviewUrl: function() {
            return PreviewBridge.getUrl();
        },

        /**
         * Origin of the page the preview shows: the postMessage target for code
         * that talks to the storefront. Not iframe.src, which keeps the admin
         * action URL after in-frame navigation.
         *
         * @returns {String|null}
         */
        getPreviewOrigin: function() {
            return PreviewBridge.getOrigin();
        },

        /**
         * Add the params every preview page needs to a storefront URL built
         * elsewhere (Content Builder, Layout Builder): the store and the signed
         * preview token. Without the token the page gets no editor agent, and a
         * storefront on another domain refuses to be framed by the admin.
         *
         * Values come from the page the preview shows now. Before any page has
         * reported itself (a builder opening its own page first), the selected
         * store is used instead. The token is always this tab's current one:
         * the page on show may still carry one that has expired since.
         * Params the URL already has are kept.
         *
         * @param {String} url
         * @returns {String}
         */
        withPreviewParams: function(url) {
            var current = PreviewBridge.getUrl();
            var source;
            var target;

            if (!url) {
                return url;
            }
            try {
                source = current ? new URL(current).searchParams : this._fallbackParams();
                target = new URL(url, current || window.location.href);
            } catch (e) {
                return url;
            }
            if (PreviewToken.get()) {
                source.set(TOKEN_PARAM, PreviewToken.get());
            }

            PREVIEW_PARAMS.forEach(function(name) {
                if (source.has(name) && !target.searchParams.has(name)) {
                    target.searchParams.set(name, source.get(name));
                }
            });

            return target.toString();
        },

        /**
         * @returns {URLSearchParams}
         * @private
         */
        _fallbackParams: function() {
            var params = new URLSearchParams();
            var token = PreviewToken.get();
            var storeCode = scopeManager.getStoreCode('');

            if (storeCode) {
                params.set('___store', storeCode);
            }
            if (token) {
                params.set(TOKEN_PARAM, token);
            }

            return params;
        },

        /**
         * Put this tab's current preview token into a preview URL, replacing
         * whatever token it had.
         *
         * @param {String} url
         * @returns {String}
         */
        withCurrentToken: function(url) {
            var token = PreviewToken.get();
            var target;

            if (!url || !token) {
                return url;
            }
            try {
                target = new URL(url, window.location.href);
            } catch (e) {
                return url;
            }
            target.searchParams.set(TOKEN_PARAM, token);

            return target.toString();
        },

        /**
         * Reload the preview page by assigning its URL, not with
         * location.reload(): the agent takes the preview params out of the
         * page's own URL, and a page requested without them has no agent.
         * The URL the connected agent reported has them; a same-origin page
         * without an agent is read directly. The fragment is dropped, since
         * assigning a URL that differs only by #hash just scrolls. Falls back
         * to re-requesting the iframe src when no URL is known.
         */
        reloadPreview: function() {
            var iframe = this.getIframe();
            var url = PreviewBridge.isReady() ? PreviewBridge.getUrl() : null;

            if (!iframe) {
                return;
            }
            if (!url) {
                try {
                    url = iframe.contentWindow.location.href;
                } catch (e) {
                    url = PreviewBridge.getUrl();
                }
            }
            if (url && url !== 'about:blank') {
                iframe.contentWindow.location.href = this.withCurrentToken(url.split('#')[0]);
                return;
            }
            iframe.src = iframe.src; // eslint-disable-line no-self-assign
        },

        /**
         * Resolves once a preview page has announced itself.
         *
         * @returns {Promise}
         */
        whenPreviewReady: function() {
            return PreviewBridge.whenReady();
        },

        /**
         * postMessage to the preview page, addressed to its origin only — never
         * '*', which would hand the message to whatever site the preview has
         * navigated to.
         *
         * @param {Object} message
         * @returns {Boolean} False while the page's origin is not known yet.
         */
        postToPreview: function(message) {
            var iframe = this.getIframe();
            var origin = this._currentPreviewOrigin();

            if (!iframe || !iframe.contentWindow || !origin) {
                return false;
            }
            iframe.contentWindow.postMessage(message, origin);

            return true;
        },

        /**
         * Whether a message event came from the page the preview shows.
         *
         * @param {MessageEvent} event
         * @returns {Boolean}
         */
        isFromPreview: function(event) {
            var iframe = this.getIframe();

            return !!iframe
                && event.source === iframe.contentWindow
                && event.origin === this._currentPreviewOrigin();
        },

        /**
         * Same-origin pages are read directly; a cross-origin one is known only
         * from its agent's announcement.
         *
         * @returns {String|null}
         * @private
         */
        _currentPreviewOrigin: function() {
            var iframe = this.getIframe();
            var origin = null;

            try {
                origin = iframe && iframe.contentWindow.location.origin;
            } catch (e) {
                origin = null;
            }

            return origin && origin !== 'null' ? origin : PreviewBridge.getOrigin();
        },

        /**
         * Check if a URL path is an admin URL (should not be saved/synced)
         *
         * Uses adminBasePath from configManager when available so that
         * subfolder installs (e.g. /tryit2531/admin/) are detected correctly.
         * Also treats the breeze_editor iframe proxy route as an admin URL —
         * it is an internal admin proxy that should never be persisted as a
         * frontend URL.
         * Falls back to checking for '/admin/' as a last resort.
         *
         * @param {String} path - Path to check
         * @returns {Boolean}
         */
        isAdminUrl: function(path) {
            if (!path) return false;
            var adminBasePath = configManager.get().adminBasePath || '/admin/';
            // Match the admin frontName path (e.g. /admin/ or /tryit2531/admin/)
            if (path.indexOf(adminBasePath) === 0) return true;
            // Also treat the breeze_editor iframe proxy as an admin URL —
            // it lives under the admin router and should never be saved as a
            // frontend page URL regardless of subfolder prefix.
            if (path.indexOf('breeze_editor/') !== -1) return true;
            return false;
        },

        /**
         * Get current URL from iframe window
         * Returns full path with query and hash, or null if not accessible.
         * Returns null if the iframe is showing an admin URL (prevents saving
         * admin redirect URLs like /admin/breeze_editor/editor/index/... to
         * localStorage and avoids recursive iframe loading).
         * 
         * @returns {String|null}
         */
        getCurrentUrl: function() {
            try {
                var url = PreviewBridge.getUrl();
                if (!url) {
                    return null;
                }

                var urlObj = new URL(url);
                var path = urlObj.pathname + urlObj.search + urlObj.hash;

                // Ignore admin URLs — iframe should never show admin pages
                if (this.isAdminUrl(urlObj.pathname)) {
                    log.warn('⚠️ Iframe Helper: Ignoring admin URL in iframe: ' + urlObj.pathname);
                    return null;
                }
                
                return path;
            } catch(e) {
                log.warn('⚠️ Iframe Helper: Cannot parse current preview URL');
                return null;
            }
        },

        /**
         * Extract clean path from iframe URL (remove system parameters)
         *
         * Removes ___store, preview_theme and jstest, the editor's own bte_*
         * preview params, and every editor preview param of the two builders
         * (bcb_*, blb_*) — the whole prefix rather than a list of names,
         * because Content Builder keeps adding params that pin one previewed
         * value (blb_header_layout, blb_header_overlay_*)
         * and a remembered URL must not pin any of them: the panel rebuilds
         * them from the draft when it reactivates, so a stale one would reopen
         * the preview showing a state nobody chose.
         *
         * The separator is captured and put back rather than swallowed. Taken
         * out, the `?` of a first-position param goes with it and what is left
         * is `/path/&next=...` — no `?` at all, which the frontend answers with
         * a 404. The old `^\?&` guard could not catch that: this string starts
         * with the path, so the `?&` it looked for is never at position 0.
         *
         * @param {String} url - Full path with query
         * @returns {String}
         */
        extractPath: function(url) {
            if (!url) {
                return '/';
            }
            
            // Remove system parameters
            var cleanUrl = url
                .replace(/([?&])(?:___store|preview_theme|jstest)=[^&]*/g, '$1')
                .replace(/([?&])bte_[^=&]*=[^&]*/g, '$1')
                .replace(/([?&])(?:bcb|blb)_[^=&]*=[^&]*/g, '$1')
                .replace(/&{2,}/g, '&')
                .replace(/\?&/, '?')
                .replace(/[?&]$/, '');
            
            return cleanUrl || '/';
        },

        /**
         * Save current iframe URL to localStorage
         * Automatically extracts clean path and stores it
         * 
         * @returns {Boolean} - Success status
         */
        saveCurrentUrl: function() {
            var currentUrl = this.getCurrentUrl();
            
            if (!currentUrl) {
                log.warn('⚠️ Iframe Helper: Cannot save URL (not accessible)');
                return false;
            }
            
            var cleanPath = this.extractPath(currentUrl);
            StorageHelper.setCurrentUrl(cleanPath);
                log.info('💾 Iframe Helper: Saved URL:', cleanPath);
            
            return true;
        },

        /**
         * Sync iframe URL to parent window URL via history.replaceState
         * Updates /url/{path}/ parameter in admin URL
         * 
         * @returns {Boolean} - Success status
         */
        syncUrlToParent: function() {
            var currentUrl = this.getCurrentUrl();
            
            if (!currentUrl) {
                return false;
            }
            
            try {
                var cleanPath = this.extractPath(currentUrl);
                // Encode with uenc (mirrors PHP strtr(base64_encode(), '+/=', '-_~'))
                // so slashes survive Cloudflare which decodes %2F before the origin.
                var encodedPath = urlBuilder.encodePathParam(cleanPath);
                
                // Replace /url/{old}/ with /url/{new}/
                var currentAdminUrl = window.location.href;
                var newAdminUrl = currentAdminUrl.replace(
                    /\/url\/[^\/]+\//,
                    '/url/' + encodedPath + '/'
                );
                
                if (currentAdminUrl !== newAdminUrl) {
                    window.history.replaceState(null, '', newAdminUrl);
                    log.info('🔄 Iframe Helper: Synced URL to parent');
                    return true;
                }
                
                return false;
            } catch(e) {
                log.error('❌ Iframe Helper: Failed to sync URL:', e.message);
                return false;
            }
        },

        /**
         * Detect page type from iframe body CSS classes
         * 
         * Reads body classes from iframe and extracts Magento's full action name.
         * Body classes use format: module-controller-action (dashes)
         * Page types use format: module_controller_action (underscores)
         * 
         * Examples:
         * - <body class="catalog-category-view"> → "catalog_category_view"
         * - <body class="cms-index-index"> → "cms_index_index"
         * - <body class="checkout-cart-index"> → "checkout_cart_index"
         * 
         * @returns {String|null} - Page type (action name) or null if not detected
         */
        detectPageTypeFromBody: function() {
            try {
                var bodyClasses = PreviewBridge.getBodyClass();
                if (!bodyClasses) {
                    log.warn('⚠️ Iframe Helper: Cannot detect page type - body has no classes');
                    return null;
                }
                
                // Known page type patterns (from PageUrlProvider.php)
                // Order matters: check specific patterns before generic ones
                var pagePatterns = [
                    'checkout-cart-index',        // Shopping cart
                    'checkout-index-index',       // Checkout
                    'customer-account-login',     // Login page
                    'customer-account-index',     // My Account
                    'catalog-category-view',      // Category page
                    'catalog-product-view',       // Product page
                    'catalogsearch-result-index', // Search results
                    'cms-index-index',            // Home page
                    'cms-page-view'               // CMS page
                ];
                
                // Find matching pattern in body classes
                for (var i = 0; i < pagePatterns.length; i++) {
                    var pattern = pagePatterns[i];
                    if (bodyClasses.indexOf(pattern) !== -1) {
                        // Convert dashes to underscores for page type
                        var pageType = pattern.replace(/-/g, '_');
                        log.info('✅ Iframe Helper: Detected page type from body class: ' + pattern + ' → ' + pageType);
                        return pageType;
                    }
                }
                
                log.warn('⚠️ Iframe Helper: No known page type found in body classes');
                return null;
                
            } catch (e) {
                log.error('❌ Iframe Helper: Failed to detect page type from body:', e.message);
                return null;
            }
        },

        /**
         * Keep localStorage, the admin URL and the page selector in step with the
         * page the preview shows. Driven by the preview agent's ready/location events.
         */
        startUrlSync: function() {
            var self = this;
            var lastUrl = '';
            var lastPageType = '';

            function sync() {
                var currentUrl = self.getCurrentUrl();

                if (!currentUrl || currentUrl === lastUrl) {
                    return;
                }
                lastUrl = currentUrl;
                self.saveCurrentUrl();
                self.syncUrlToParent();

                var pageType = self.detectPageTypeFromBody();
                if (pageType && pageType !== lastPageType) {
                    lastPageType = pageType;
                    StorageHelper.setCurrentPageId(pageType);
                    $(document).trigger('bte:pageTypeChanged', {
                        url: self.extractPath(currentUrl),
                        pageType: pageType
                    });
                    log.info('🔄 Iframe Helper: Page type changed to:', pageType);
                }
            }

            PreviewBridge.on('ready', sync);
            PreviewBridge.on('location', sync);
            sync();
            log.info('🔄 Iframe Helper: URL sync started');
        }
    };
});
