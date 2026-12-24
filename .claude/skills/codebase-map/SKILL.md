---
name: codebase-map
description: Navigation map of swissup/module-breeze-theme-editor (Magento 2 module, namespace Swissup\BreezeThemeEditor) — test commands, entry points, GraphQL and ACL wiring, draft/publish storage, CSS generation, preview agent, field types and gotchas. Use at the start of any task in this repo, before grepping, to find where a resolver, field type, CSS rule, preview behaviour or test lives.
---

# Breeze Theme Editor — codebase map

Visual editor for theme settings inside Magento admin: live preview in an iframe,
draft / publish / rollback, values per scope. A theme opts in with
`etc/theme_editor/settings.json`; the storefront gets the result as inline CSS variables
or reads it in PHP templates. Works with Luma, Breeze and Hyvä storefronts.

## Commands

```bash
bin/test unit          # PHPUnit, Test/Unit, in the php container
bin/test jest [args]   # Jest on the host, view/adminhtml/web/js/test
bin/test graphql       # Test/GraphQl against a running store
bin/test all           # unit + graphql, NOT jest
```

- `bin/test unit` always tests the copy installed in `vendor/`, even when run from a worktree.
- There is no PHP on the host; the script goes through the stand's `bin/clinotty`.
- After a constructor, `di.xml` or new-class change: `bin/magento setup:di:compile`.

## Where things are

```
Api/GraphQL/             ResolverInterface (ACL), ValueWriterInterface
Block/  ViewModel/       storefront CSS block; AdminToolbar + Toolbar/* helpers
Controller/Adminhtml/Editor/   Index (page), Iframe (preview redirect), PreviewToken
Model/
  Resolver/Query|Mutation/     one class per GraphQL field
  Provider/              theme config with inheritance, compare, page URLs, statuses
  Service/               publish, values, scope inheritance, presets, import/export, validation
    Css/                 value formatting, selector blocks, font imports
  Formatter/             settings.json → GraphQL sections, fields, params
  Config/                colour and font palettes
  Preview/               signed preview token and its context
  Utility/               colours, theme resolver, media aliases, CssSafety
  Data/Scope             scope value object (default / websites / stores)
Plugin/                  ACL, auth header, cache invalidation, frame headers, template helper
View/Helper/             $breezeThemeEditor for .phtml
view/adminhtml/web/js/
  graphql/               client + one file per query/mutation
  editor/panel/          settings panel: renderers, handlers, sections, palettes
  editor/toolbar/        scope, page, device, publication selectors
  editor/utils/          core state, dom/preview-bridge, browser storage
  test/                  Jest config, mocks, tests
view/frontend/web/js/preview-agent.js   runs inside the preview iframe
docs/features/           design notes: multi-scope, palettes, preview, PHP settings
```

## Entry points

| Surface | Where |
|---|---|
| Editor page | `breeze_editor/editor/index`, menu in `etc/adminhtml/menu.xml` |
| GraphQL | `etc/schema.graphqls` → `Model/Resolver/` |
| GraphQL plugins | `etc/graphql/di.xml` (this area only) |
| Storefront CSS | `view/frontend/layout/default.xml` → `Block/ThemeCssVariables` |
| Preview agent | `Observer/AddPreviewAgentHandle` → layout handle `bte_preview_agent` |
| PHP settings | `Plugin/TemplateEngine/PhpPlugin` injects `$breezeThemeEditor` into templates |
| Config | `breeze_theme_editor/general/{enabled,auth_header}`, read in `Helper/Data` |
| Tables | `breeze_theme_editor_{status,value,publication,changelog}` |

## How it works

**Config.** `Model/Provider/ConfigProvider` reads `settings.json` and merges it with the parent
themes' files; `"inheritParent": false` turns that off.

**Values.** Each row belongs to a theme, scope and status. Drafts belong to one admin user;
published rows are read without a user filter. `ValueInheritanceResolver` merges
default → website → store view, the most specific wins.

**Publish.** `PublishService` runs in one transaction: publication record, changelog, then all
published rows of the scope are replaced by published + draft, and the draft is deleted.

**CSS.** `CssGenerator` → `CssVariableBuilder` (selector blocks, palette variables) →
`CssValueFormatter`. The storefront renders PUBLISHED only; draft CSS is added by JavaScript.

**Preview.** The admin page never touches the iframe document: `preview-bridge.js` sends
postMessage commands to `preview-agent.js`. Read `docs/features/cross-domain-preview.md` before
changing either side. Settings with no `property` are read by PHP, so the iframe reloads
(`php-preview-manager.js`, `docs/features/php-preview-reload.md`).

## Recipes

**New GraphQL field**
1. Type in `etc/schema.graphqls`, resolver extending `AbstractQueryResolver` or `AbstractMutationResolver`.
2. The base class sets a default ACL resource; override `getAclResource()` when the action needs
   another one (publish, rollback). The ACL plugin covers only classes that
   implement `Api\GraphQL\ResolverInterface`; without it the field has no permission check.
3. A mutation that writes into the status given in `input.status` implements `ValueWriterInterface`.
4. A mutation that changes values gets `InvalidateCacheAfterMutation` in `etc/graphql/di.xml`.
   If it always changes published values, add it to `changesPublishedValues()` too.

**New field type**
1. `BreezeThemeEditorFieldType` in `etc/schema.graphqls`; params in `FieldParamsFormatter`.
2. Renderer + template, registered in `editor/panel/field-renderer.js`.
3. Handler, registered in `handlersByType` of `editor/panel/field-handlers.js`
   (`SimpleHandler` fits plain values).
4. Output in `CssValueFormatter`, checks in `ValidationService`.

## Gotchas

- A setting's CSS variable is its `property` key. The README example says `css_var`, which the
  code does not read.
- Never declare `blockVariables` in `di.xml`: it replaces core's array and removes `$escaper`.
  That is why the template helper is a plugin.
- Values end up inside an inline `<style>`: pass anything new through `Model/Utility/CssSafety`.
- Status codes come from `Model/StatusCode`, not string literals.
- `Model/Provider/PageUrlProvider` is swapped for `AdminPageUrlProvider` in the admin area.
- Preview pages disable block cache for that request; block cache keys do not know about preview.
- Behind HTTP Basic Auth the bearer token travels in the header from `auth_header`
  (`Plugin/GraphQL/AuthHeaderFallback`).
- Other modules hook into this one (Breeze Content Builder, Layout Builder, Breeze AI): check them
  before renaming layout blocks, JS modules, the menu id or ACL ids.

## Keeping this map current

Update it in the PR that adds or removes a directory, GraphQL plugin, table, field type step or
test command. Stable facts only: no versions or counts. If the code disagrees, fix the map.
