# PHP-Only Settings: Live Preview via iframe Reload

Live preview for settings that have no `property` (CSS variable): the value is
read only by PHP templates through `$breezeThemeEditor->get()`.

The page in the preview iframe is already rendered, so injecting CSS cannot
change these values. The editor reloads the preview instead, after a short
debounce, and sends the pending values with the request in the
`bte_php_preview` query parameter.

The values travel in the URL, not in a cookie, because the preview may be on
another domain than the admin (see [cross-domain-preview.md](cross-domain-preview.md)),
and admin cookies never reach it.

---

## Flow

```
User changes a PHP-only field (no `property`)
    ↓
field-handlers/base.js → PhpPreviewManager.scheduleReload(section, field, value)
    ├── pendingChanges['section/field'] = value
    ├── shows the spinner over the iframe
    └── debounce 800 ms → executeReload()
            ↓
        url = PreviewBridge.getUrl() + bte_php_preview=<JSON of pendingChanges>
            ↓
        the iframe navigates to url (the agent's URL already carries bte_preview_token)
            ↓
        iframe `load` → after 300 ms: CssPreviewManager.recreateLivePreviewStyle(),
                        spinner hidden

Storefront, on that request:
    View/Helper/BreezeThemeEditor::get($path)
        ├── getPreviewOverrides(): the decoded `bte_php_preview`, valid values only,
        │   or null when this is not an authorised preview frame
        ├── override for $path → returned, response marked no-cache
        └── otherwise → published value (scope + theme inheritance) or default
```

The preview agent copies `bte_php_preview` onto same-origin links and GET
forms, so the pending values stay applied while the user browses the preview.

---

## The `bte_php_preview` parameter

| | |
|---|---|
| Value | JSON object: `{"section/field": "value", ...}` |
| Written by | `view/adminhtml/web/js/editor/panel/php-preview-manager.js` |
| Read by | `View/Helper/BreezeThemeEditor.php` (`getPreviewOverrides()`) |
| Carried by | `view/frontend/web/js/preview-agent.js` (links and GET forms) |

`PhpPreviewManager.reset()` drops the pending values. It clears the pending
set and, if the current preview URL holds the parameter, reloads the preview
without it. `settings-editor.js` calls it on scope change, publish, discard of
the draft or of a publication, the panel's Reset button, and when the panel is
destroyed.

---

## When the storefront honours the values

`getPreviewOverrides()` returns `null`, and `get()` behaves as on any public
page, unless both of these hold:

- the request carries a valid `bte_preview_token`: signed, not expired, issued
  to an admin user who is still active and still has the
  `Swissup_BreezeThemeEditor::editor` permission (`Model/Preview/AgentContext.php`);
- the browser sent `Sec-Fetch-Dest: iframe`, so the page is loading in a frame.
  Preview responses may be framed only by the admin origin signed into the
  token (`frame-ancestors`, `Plugin/Frontend/PreviewFrameHeaders.php`), so a
  copied preview link opened in a tab renders the published values.

Each value is then checked the way a save would check it: the field must exist
in the theme config, the value must pass the field type rules, and it must not
contain markup. Values that fail are skipped one by one.

A response rendered with an override gets no-cache headers. Preview pages also
carry the non-cacheable agent block, so they never reach the full page cache or
Varnish. Overrides are never written to the database.

Templates still have to escape what `get()` returns for the context they print
it in; see [php-settings-reader.md](php-settings-reader.md).

---

## Spinner

`.bte-php-preview-spinner` is styled in
`view/adminhtml/web/css/source/_admin-preview.less`. The manager inserts it
right after `#bte-iframe` and toggles `bte-php-preview-spinner--visible`.

---

## settings.json: a PHP-only field

```json
{
  "id": "sticky_header",
  "label": "Sticky Header",
  "type": "toggle",
  "default": "false"
}
```

No `property` key, so the editor previews it through `PhpPreviewManager`. The
template reads the value:

```php
<?php if ($breezeThemeEditor?->is('header/sticky_header', 'true')): ?>
    <div class="sticky-header-placeholder"></div>
<?php endif; ?>
```
