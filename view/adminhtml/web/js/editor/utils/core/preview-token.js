/**
 * Preview token of this editor tab.
 *
 * The token issued with the admin page expires (Model/Preview/AgentToken), and
 * an editor tab can stay open longer than that. A fresh one is fetched shortly
 * before the current one expires and whenever the preview loses its agent, and
 * handed to the agent of the page on show, so its in-frame links keep working.
 */
define([
    'jquery',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/config-manager',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/logger',
    'Swissup_BreezeThemeEditor/js/editor/utils/dom/preview-bridge'
], function ($, configManager, Logger, PreviewBridge) {
    'use strict';

    var log = Logger.for('utils/core/preview-token');

    var REFRESH_MARGIN = 15 * 60 * 1000;
    // Timers stall while the computer sleeps, so the expiry is re-checked at
    // least this often instead of trusting one long timeout.
    var CHECK_INTERVAL = 30 * 60 * 1000;
    var RETRY_DELAY = 5 * 60 * 1000;

    var token = null;
    var timer = null;
    var inflight = null;
    var started = false;

    /**
     * @returns {String}
     */
    function get() {
        return token !== null ? token : String(configManager.get().previewToken || '');
    }

    /**
     * Expiry signed into the token payload, in ms.
     *
     * @param {String} value
     * @returns {Number|null}
     */
    function expiresAt(value) {
        var payload = String(value || '').split('.')[0];
        var data;

        if (!payload) {
            return null;
        }
        try {
            data = JSON.parse(window.atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
        } catch (e) {
            return null;
        }

        return data && typeof data.e === 'number' ? data.e * 1000 : null;
    }

    function schedule(delay) {
        clearTimeout(timer);
        timer = setTimeout(check, Math.max(0, delay));
    }

    function check() {
        var expiry;
        var left;

        if (!get()) {
            return;
        }
        expiry = expiresAt(get());
        if (expiry === null) {
            clearTimeout(timer);
            timer = setTimeout(refresh, CHECK_INTERVAL);
            return;
        }
        left = expiry - REFRESH_MARGIN - Date.now();
        if (left <= 0) {
            refresh();
            return;
        }
        schedule(Math.min(left, CHECK_INTERVAL));
    }

    /**
     * @returns {Promise<String>} Resolves with the token in use afterwards.
     */
    function refresh() {
        var url = configManager.get().previewTokenUrl;

        if (inflight) {
            return inflight;
        }
        if (!url) {
            return Promise.resolve(get());
        }

        inflight = new Promise(function (resolve) {
            $.ajax({
                url: url,
                type: 'GET',
                dataType: 'json',
                data: { isAjax: true },
                cache: false
            }).done(function (response) {
                if (response && typeof response.token === 'string' && response.token) {
                    token = response.token;
                    PreviewBridge.send('token.update', { token: token });
                    $(document).trigger('bte:previewTokenRefreshed', [token]);
                    log.info('Preview token refreshed');
                    schedule(0);
                } else {
                    log.warn('Preview token refresh returned no token');
                    schedule(RETRY_DELAY);
                }
            }).fail(function (xhr) {
                log.warn('Preview token refresh failed: HTTP ' + (xhr && xhr.status));
                schedule(RETRY_DELAY);
            }).always(function () {
                inflight = null;
                resolve(get());
            });
        });

        return inflight;
    }

    function onVisibilityChange() {
        if (document.visibilityState === 'visible') {
            check();
        }
    }

    return {
        get: get,
        refresh: refresh,
        expiresAt: expiresAt,

        /**
         * Safe to call more than once.
         */
        start: function () {
            if (started) {
                return;
            }
            started = true;
            document.addEventListener('visibilitychange', onVisibilityChange);
            $(document).on('bte:previewDisconnected.bte-preview-token', refresh);
            check();
        },

        /**
         * Test hook: forget all state.
         */
        reset: function () {
            clearTimeout(timer);
            document.removeEventListener('visibilitychange', onVisibilityChange);
            $(document).off('.bte-preview-token');
            token = null;
            timer = null;
            inflight = null;
            started = false;
        }
    };
});
