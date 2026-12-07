# PHP-Only Settings: Live Preview via iframe Reload

Live preview for settings that have no `property` (CSS variable) — the value is
consumed only by PHP templates via `$breezeThemeEditor->get()`.

The preview page is already rendered by PHP, so a CSS injection cannot update
these values. Instead the editor reloads the preview after a short debounce
(Shopify-style) and passes the pending values to PHP in the preview URL.

The preview can be on another domain than the admin (see
[cross-domain-preview.md](cross-domain-preview.md)), where admin cookies never
arrive, so the values travel in the URL rather than in a cookie.

---

## Flow

```
User changes a PHP-only field (no `property`)
    ↓
field-handlers/base.js: no property → PhpPreviewManager.scheduleReload()
    ├── keeps the value in pendingChanges{}
    ├── shows a spinner over the preview
    └── debounce 800 ms → reload
            ↓
        current preview URL + bte_php_preview={"section/field":"value",...}
            ↓
        preview frame navigates to that URL
            ↓
        Storefront request: View\Helper\BreezeThemeEditor::get($path)
            ├── authorised preview frame? (see "Server-side checks")
            ├── value valid for the field?
            ├── yes → pending value, response marked no-cache
            └── no  → published value / default
            ↓
        iframe `load` (+300 ms) → spinner hidden,
        CssPreviewManager re-applies CSS-variable live preview on top
```

The preview agent carries `bte_php_preview` (with the other preview params)
across links and GET forms inside the frame, so pending values stay visible
while the user browses the preview.

`PhpPreviewManager.reset()` drops the pending values and, if the current
preview URL still carries them, reloads the preview without the parameter. It
runs on discard draft, publish, reset and when the panel closes.

---

## The `bte_php_preview` parameter

| | |
|---|---|
| Name | `bte_php_preview` |
| Value | JSON object: `{"section/field": "value", ...}` |
| Written by | `view/adminhtml/web/js/editor/panel/php-preview-manager.js` |
| Carried by | `view/frontend/web/js/preview-agent.js` (links and GET forms) |
| Read by | `View/Helper/BreezeThemeEditor.php` (`get()`, `is()`) |
| Removed | `PhpPreviewManager.reset()` |

---

## Server-side checks

The helper uses a pending value only when all of these hold:

- the request carries a valid `bte_preview_token` (HMAC with the crypt key,
  8 hours) whose admin user still exists, is active and has the
  *Theme Editor* permission (`Model/Preview/AgentContext.php`);
- the browser loads the page in a frame (`Sec-Fetch-Dest: iframe`); the
  response allows framing only by the admin origin signed into the token
  (`Plugin/Frontend/PreviewFrameHeaders.php`);
- the value passes the same checks as a save: the field exists in the
  theme's settings (inherited ones included), its type rules, no HTML markup
  (`Model/Service/ValidationService.php`). Invalid entries fall back to the
  published value.

On such a request the block cache is turned off (`Observer/DisableBlockCacheForPreview.php`)
and a response that used a pending value is sent with no-cache headers, so
pending values never reach the block cache, the full page cache or visitors.
Nothing is written to the database.

---

## Defining a PHP-only setting

No `property` key — the editor previews it through a reload:

```json
{
  "id": "sticky_header",
  "label": "Sticky Header",
  "type": "toggle",
  "default": "false"
}
```

```php
<?php if ($breezeThemeEditor?->is('header/sticky_header', 'true')): ?>
    <div class="sticky-header-placeholder"></div>
<?php endif; ?>
```

Escape every printed value — see
[php-settings-reader.md](php-settings-reader.md#escaping-output).

---

## Known limits

- The token and pending values are part of the preview URL, so analytics,
  session-replay tools and pixels running on the storefront can record them.
  They only work inside the editor frame (see above).
- The token is issued when the editor page loads and is not refreshed; after
  8 hours in an open tab, reload the editor.
