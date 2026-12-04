/**
 * Highlight Overlay Tests
 *
 * Verifies panel/highlight-overlay.js. The marking itself runs in the
 * storefront preview agent, so these tests check what the overlay asks the
 * agent for (through PreviewBridge) and how it reports the agent's answer:
 *  - nothing on the page → empty-state badge;
 *  - more than Constants.HIGHLIGHT.MAX_MARKED_ELEMENTS → count badge;
 *  - marked → no badge;
 *  - the field icon toggles and moves the active state.
 *
 * PreviewBridge is a plain singleton object, so it is monkey-patched
 * directly and restored after each test.
 */
define([
    'jquery',
    'Swissup_BreezeThemeEditor/js/test/test-framework',
    'Swissup_BreezeThemeEditor/js/editor/panel/highlight-overlay',
    'Swissup_BreezeThemeEditor/js/editor/utils/dom/preview-bridge',
    'Swissup_BreezeThemeEditor/js/editor/constants'
], function ($, TestFramework, HighlightOverlay, PreviewBridge, Constants) {
    'use strict';

    var OVERLAY_SEL = '#bte-highlight-overlay';
    var ICON_CLASS  = 'bte-field-highlight-icon';
    var ICON_ACTIVE = 'bte-field-highlight-icon--active';
    var EMPTY_TEXT  = 'No elements on this page are affected by this change.';
    var MAX_MARKED  = Constants.HIGHLIGHT.MAX_MARKED_ELEMENTS;

    function makeFakeIframe() {
        var $iframe = $('<div id="bte-iframe"></div>');
        $('body').append($iframe);
        return $iframe;
    }

    function makeIcon(property) {
        var $btn = $('<button>', { 'class': ICON_CLASS });
        $btn.data('highlightProperty', property);
        $('body').append($btn);
        return $btn;
    }

    /**
     * Replace PreviewBridge.request/send for the duration of a test.
     *
     * @param {Function} answer - (type, payload) => Promise
     * @returns {{requests: Array, sent: Array, restore: Function}}
     */
    function mockBridge(answer) {
        var originals = { request: PreviewBridge.request, send: PreviewBridge.send };
        var log = { requests: [], sent: [] };

        PreviewBridge.request = function (type, payload) {
            log.requests.push({ type: type, payload: payload });
            return answer(type, payload);
        };
        PreviewBridge.send = function (type, payload) {
            log.sent.push({ type: type, payload: payload });
        };
        log.restore = function () {
            HighlightOverlay.destroy();
            PreviewBridge.request = originals.request;
            PreviewBridge.send = originals.send;
            $(OVERLAY_SEL).remove();
            $('#bte-iframe').remove();
            $('.' + ICON_CLASS).remove();
        };

        return log;
    }

    function answerWith(result) {
        return function () {
            return Promise.resolve(result);
        };
    }

    function badgeText() {
        return $(OVERLAY_SEL + ' .bte-highlight-empty').text();
    }

    function finish(bridge, done) {
        return [
            function () {
                bridge.restore();
                done();
            },
            function (error) {
                bridge.restore();
                done(error);
            }
        ];
    }

    return TestFramework.suite('Highlight Overlay', {

        'show() asks the agent for the variable and the marking cap': function (done) {
            makeFakeIframe();
            var bridge = mockBridge(answerWith({ count: 2, marked: 2 }));
            var self = this;
            var end = finish(bridge, done);

            HighlightOverlay.show('--button-primary-bg').then(function () {
                self.assertEquals(bridge.requests.length, 1, 'one request to the agent');
                self.assertEquals(bridge.requests[0].type, 'highlight.show', 'highlight.show command');
                self.assertEquals(bridge.requests[0].payload.varName, '--button-primary-bg', 'variable passed');
                self.assertEquals(bridge.requests[0].payload.maxMarked, MAX_MARKED, 'marking cap passed');
                self.assertEquals(badgeText(), '', 'no badge when elements were marked');
            }).then(end[0], end[1]);
        },

        'show() with nothing affected shows the exact empty-state message': function (done) {
            makeFakeIframe();
            var bridge = mockBridge(answerWith({ count: 0, marked: 0 }));
            var self = this;
            var end = finish(bridge, done);

            HighlightOverlay.show('--header-bg').then(function () {
                self.assertEquals(badgeText(), EMPTY_TEXT, 'empty-state message shown');
            }).then(end[0], end[1]);
        },

        'show() over the marking cap shows the count instead': function (done) {
            makeFakeIframe();
            var count = MAX_MARKED + 3;
            var bridge = mockBridge(answerWith({ count: count, marked: 0 }));
            var self = this;
            var end = finish(bridge, done);

            HighlightOverlay.show('--text-color').then(function () {
                self.assertEquals(
                    badgeText(),
                    count + ' elements on this page are affected by this change.',
                    'count badge shown'
                );
            }).then(end[0], end[1]);
        },

        'show() falls back to the empty-state when the agent does not answer': function (done) {
            makeFakeIframe();
            var bridge = mockBridge(function () {
                return Promise.reject(new Error('Preview agent did not answer'));
            });
            var self = this;
            var end = finish(bridge, done);

            HighlightOverlay.show('--header-bg').then(function () {
                self.assertEquals(badgeText(), EMPTY_TEXT, 'empty-state message shown');
            }).then(end[0], end[1]);
        },

        'clear() tells the agent to unmark and removes the badge': function (done) {
            makeFakeIframe();
            var bridge = mockBridge(answerWith({ count: 0, marked: 0 }));
            var self = this;
            var end = finish(bridge, done);

            HighlightOverlay.show('--header-bg').then(function () {
                HighlightOverlay.clear();
                self.assertEquals(bridge.sent[bridge.sent.length - 1].type, 'highlight.clear', 'clear sent');
                self.assertEquals(badgeText(), '', 'badge removed');
            }).then(end[0], end[1]);
        },

        'clicking an icon activates it, clicking it again toggles it off': function () {
            makeFakeIframe();
            var bridge = mockBridge(answerWith({ count: 1, marked: 1 }));

            try {
                HighlightOverlay.init();
                var $icon = makeIcon('--link-color');

                $icon.trigger('click');
                this.assertTrue($icon.hasClass(ICON_ACTIVE), 'icon active after first click');
                this.assertEquals(bridge.requests[0].payload.varName, '--link-color', 'highlight requested');

                $icon.trigger('click');
                this.assertTrue(!$icon.hasClass(ICON_ACTIVE), 'icon inactive after second click');
                this.assertEquals(bridge.sent[bridge.sent.length - 1].type, 'highlight.clear', 'clear sent');
            } finally {
                bridge.restore();
            }
        },

        'clicking a different icon moves the active state': function () {
            makeFakeIframe();
            var bridge = mockBridge(answerWith({ count: 1, marked: 1 }));

            try {
                HighlightOverlay.init();
                var $first = makeIcon('--link-color');
                var $second = makeIcon('--button-bg');

                $first.trigger('click');
                $second.trigger('click');

                this.assertTrue(!$first.hasClass(ICON_ACTIVE), 'first icon no longer active');
                this.assertTrue($second.hasClass(ICON_ACTIVE), 'second icon active');
                this.assertEquals(bridge.requests[1].payload.varName, '--button-bg', 'second variable requested');
            } finally {
                bridge.restore();
            }
        }
    });
});
