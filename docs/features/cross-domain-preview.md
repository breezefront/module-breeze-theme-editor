# Preview on another domain than the admin

The editor shows the storefront in `#bte-iframe`. A store view can live on
another domain than Magento Admin (admin on `store.example.com`, store view on
`other-brand.com`). The browser then forbids the admin page from touching the
iframe document, so the editor never does: every change to the preview goes
through a small script running inside it, the **preview agent**.

Same-origin installs use the same channel; there is one code path.

## Pieces

| Side | File | Job |
|------|------|-----|
| Admin | `Controller/Adminhtml/Editor/Iframe.php` | Adds `bte_preview_token` (signed admin user + admin origin) to the storefront URL |
| Storefront | `Model/Preview/AgentToken.php`, `AgentContext.php` | Validate the token for the current request |
| Storefront | `Observer/AddPreviewAgentHandle.php` + `layout/bte_preview_agent.xml` | Add the agent `<script>` with `data-admin-origin`; the block is non-cacheable, so the response never reaches FPC |
| Storefront | `Plugin/Frontend/PreviewFrameHeaders.php` | Replace `X-Frame-Options` with an enforced `frame-ancestors 'self' <admin origin>` on preview responses only; every CSP header that already has `frame-ancestors` gets the admin origin added |
| Storefront | `view/frontend/web/js/preview-agent.js` | DOM work inside the preview, plain JS (Luma, Breeze, Hyvä) |
| Admin | `js/editor/utils/dom/preview-bridge.js` | postMessage client: queue, page state, request/reply |
| Admin | `Controller/Adminhtml/Editor/PreviewToken.php` + `js/editor/utils/core/preview-token.js` | Fresh token for a tab open longer than the token lives (8 h) |

## Messages

Envelope: `{bte: 1, type, payload, id?}`. The agent accepts only
`event.source === window.parent && event.origin === data-admin-origin` and
posts only to that origin. The bridge accepts only messages whose source is
`#bte-iframe`'s window and, after the handshake, whose origin is the one the
agent announced from. A `ready` is accepted only from an origin in the
toolbar config's `previewOrigins` (base URLs of all store views plus the admin
host); without that list no page can connect.

Agent → admin

| Type | Payload | When |
|------|---------|------|
| `ready` | `{url, bodyClass, readyState, hasPublishedStyle, pageId}` — `url` with the preview params, see below | Every page, at DOMContentLoaded; again after `leaving` if the page is still there 3 s later; on a back-forward cache restore, with a new `pageId` |
| `location` | `{url, bodyClass, …}` | `pushState` / `replaceState` / `popstate` / `hashchange` |
| `docClick` | — | Any click in the page (closes colour popups) |
| `leaving` | `{pageId}` | `beforeunload` / `pagehide` |
| `reply` | command result | Answer to a command that carried an `id` |

Admin → agent

| Type | Payload |
|------|---------|
| `style.upsert` | `{id, css?, attrs?, enabled?, ifExists?}` — layer order is kept by the agent: published < draft < publication < live preview |
| `style.remove` | `{id}` |
| `font.load` | `{slug, url}` |
| `highlight.show` | `{varName, maxMarked}` → `{count, marked}` |
| `highlight.clear`, `highlight.invalidate` | — |
| `ping` | → page state |
| `navigate` | `{url}` |
| `token.update` | `{token}` → `{updated}` — token for the links and forms of the page on show |

Commands sent while no agent is connected wait in the bridge and go out, in
order, to the next page that announces itself.

`pageId` is random per page load. `beforeunload` also fires when the page
stays (a download link, a cancelled leave prompt), so the agent re-announces
itself after 3 s. When the server is slow, that `ready` comes from the old page
just before the next one replaces it. On the iframe `load` event the bridge
therefore counts the preview as connected only if the last `ready` came from a
different page than the last `leaving`. Otherwise it drops the connection,
queues commands again, and reports `bte:previewDisconnected` if no new page
connects within 8 s. Page state (`getUrl()`,
`getBodyClass()`, `hasStyle()`) is readable synchronously from the bridge.

## Navigation

The agent rewrites same-origin links (capture phase, before Breeze or any
other handler) and adds hidden inputs to GET forms so `___store`, `jstest`,
`bte_preview_token` and `bte_php_preview` survive in-frame navigation. Page
and scope selectors reload through the admin iframe action, which issues a
fresh token.

The agent keeps these params in the tab's `sessionStorage` (`bte-preview-params`;
in memory when storage is blocked in the frame) and removes `bte_preview_token`
and `bte_php_preview` from the page address with `history.replaceState`, also
after the page itself pushes a URL with them (Breeze turbo). Analytics and
session-replay scripts that read `location.href` later do not see them; a
script that runs before the agent (it is at the end of `<body>`) still can.
Content Builder and Layout Builder preview pages keep their address: the
builders read it to leave the preview. The `url` the agent reports to the
editor has the params put back, so the editor can reload and reopen the page.
The editor reloads by assigning that URL, never with `location.reload()`,
which would request the page without the token.

Back, forward and reload request the address of the history entry, so the
agent puts the params back into it on `beforeunload` / `pagehide` (and takes
them out again if the page stays or comes back from the back-forward cache).
A reload starts from the address before `beforeunload` runs, so where the
Navigation API exists (Chromium) the agent cancels a reload the page itself
asks for and replaces the page with the full URL instead. A reload from the
browser's own menu ("Reload frame") cannot be stopped; that page has no agent
and the editor shows its "not connected" notice. The token is still written
into the `href` of a clicked link and into hidden inputs of a submitted GET
form, where a DOM-recording script could see it.

When the page URL and storage both have a token, the agent keeps the one that
expires later: a page opened from history brings back the token it was first
loaded with.

The toolbar config carries the token issued with the admin page. Fifteen
minutes before it expires, and whenever the bridge reports
`bte:previewDisconnected`, the editor asks `breeze_editor/editor/previewToken`
(same ACL resource as the editor) for a new one and sends it to the agent with
`token.update`. URLs the editor builds itself (reload, pending PHP values,
Content Builder / Layout Builder pages through `withPreviewParams()`) always
get the current token. A page reached without the token (POST form, a redirect that
drops the query) has no agent; the bridge reports `bte:previewDisconnected`
and the toolbar offers to reload the last connected page through the editor.

## Security notes

- The token only lets a storefront page load the agent and accept commands
  from the signed admin origin; it grants no admin access. It travels in the
  request URL like the Content Builder / Layout Builder preview tokens, but
  does not stay in the page address (see Navigation). Server logs and the
  `Referer` of requests the page makes before the agent runs can still have it.
- Frame permission is relaxed only on authorised preview responses, which are
  never cached; public pages keep `X-Frame-Options` as configured.
- When the preview is same-origin with the admin (one domain), storefront
  scripts in the iframe can still reach the admin page, as before this change.
  Cross-domain previews do not have that exposure.
