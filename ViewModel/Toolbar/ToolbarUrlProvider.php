<?php
declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\ViewModel\Toolbar;

use Magento\Backend\App\Area\FrontNameResolver;
use Magento\Framework\App\Request\Http as HttpRequest;
use Magento\Framework\App\RequestInterface;
use Magento\Framework\Url\DecoderInterface;
use Magento\Framework\Url\EncoderInterface;
use Magento\Framework\UrlInterface;
use Magento\Store\Model\Store;
use Magento\Store\Model\StoreManagerInterface;

/**
 * Provides URL data for the admin toolbar.
 *
 * Responsibilities:
 * - Build the admin dashboard URL (respects custom backend frontName)
 * - Build the frontend GraphQL endpoint URL
 * - Build the iframe preview URL (editor frame)
 * - Derive the current page action name from the iframe URL parameter
 * - Check jstest mode
 */
class ToolbarUrlProvider
{
    /**
     * @var UrlInterface
     */
    private $urlBuilder;

    /**
     * @var StoreManagerInterface
     */
    private $storeManager;

    /**
     * @var FrontNameResolver
     */
    private $frontNameResolver;

    /**
     * @var RequestInterface
     */
    private $request;

    /**
     * @var DecoderInterface
     */
    private $urlDecoder;

    /**
     * @var EncoderInterface
     */
    private $urlEncoder;

    /**
     * @param UrlInterface $urlBuilder
     * @param StoreManagerInterface $storeManager
     * @param FrontNameResolver $frontNameResolver
     * @param RequestInterface $request
     * @param DecoderInterface $urlDecoder
     * @param EncoderInterface $urlEncoder
     */
    public function __construct(
        UrlInterface $urlBuilder,
        StoreManagerInterface $storeManager,
        FrontNameResolver $frontNameResolver,
        RequestInterface $request,
        DecoderInterface $urlDecoder,
        EncoderInterface $urlEncoder
    ) {
        $this->urlBuilder        = $urlBuilder;
        $this->storeManager      = $storeManager;
        $this->frontNameResolver = $frontNameResolver;
        $this->request           = $request;
        $this->urlDecoder        = $urlDecoder;
        $this->urlEncoder        = $urlEncoder;
    }

    /**
     * Get admin dashboard URL.
     *
     * Respects custom backend frontName from app/etc/env.php.
     *
     * @return string
     */
    public function getAdminUrl(): string
    {
        try {
            return $this->urlBuilder->getUrl('admin/dashboard/index', ['_nosid' => true]);
        } catch (\Exception $e) {
            return $this->urlBuilder->getUrl('admin');
        }
    }

    /**
     * Get admin base path (e.g. '/admin/' or '/tryit2531/').
     *
     * Uses FrontNameResolver to read the admin frontName directly from
     * env.php (backend/frontName), which is exactly what Magento uses as
     * the first URL segment for all admin routes.
     *
     * Examples:
     *   standard install  → frontName='admin'      → '/admin/'
     *   subfolder install → frontName='tryit2531'  → '/tryit2531/'
     *
     * @return string  Path with leading and trailing slash.
     */
    public function getAdminBasePath(): string
    {
        try {
            return '/' . $this->frontNameResolver->getFrontName() . '/';
        } catch (\Exception $e) {
            return '/admin/';
        }
    }

    /**
     * Get GraphQL endpoint URL (frontend endpoint, not admin-prefixed).
     *
     * Built on the origin the admin page is served from, never on the store
     * being edited: the editor controller makes that store current, and a store
     * view on another domain would turn every editor request into a cross-origin
     * one that CORS blocks. The store travels in the `Store` header instead.
     *
     * @return string
     */
    public function getGraphqlEndpoint(): string
    {
        if ($this->request instanceof HttpRequest) {
            $baseUrl = (string)$this->request->getDistroBaseUrl();
            if ($baseUrl !== '' && $baseUrl !== '/') {
                return rtrim($baseUrl, '/') . '/graphql';
            }
        }

        try {
            $baseUrl = $this->storeManager->getStore(Store::ADMIN_CODE)->getBaseUrl(
                UrlInterface::URL_TYPE_WEB
            );
            return rtrim($baseUrl, '/') . '/graphql';
        } catch (\Exception $e) {
            return '/graphql';
        }
    }

    /**
     * Origins a preview page may announce itself from: every store view's base
     * URL (secure and unsecure) and the admin origin.
     *
     * @return string[]
     */
    public function getPreviewOrigins(): array
    {
        $origins = [];

        try {
            foreach ($this->storeManager->getStores() as $store) {
                foreach ([false, true] as $secure) {
                    $origins[] = $this->toOrigin($store->getBaseUrl(UrlInterface::URL_TYPE_WEB, $secure));
                }
            }
        } catch (\Exception $e) {
            $origins = [];
        }

        if ($this->request instanceof HttpRequest) {
            $origins[] = $this->toOrigin((string)$this->request->getDistroBaseUrl());
        }

        return array_values(array_unique(array_filter($origins)));
    }

    /**
     * @param string $url
     * @return string
     */
    private function toOrigin(string $url): string
    {
        $parts = parse_url($url);
        if (empty($parts['scheme']) || empty($parts['host'])) {
            return '';
        }

        $scheme = strtolower($parts['scheme']);
        $origin = $scheme . '://' . strtolower($parts['host']);
        $port = $parts['port'] ?? null;
        if ($port && !($scheme === 'https' && $port === 443) && !($scheme === 'http' && $port === 80)) {
            $origin .= ':' . $port;
        }

        return $origin;
    }

    /**
     * Build the iframe preview URL for the editor page.
     *
     * The 'url' path param is encoded with Magento's uenc scheme
     * (EncoderInterface: strtr(base64_encode(), '+/=', '-_~')) so that
     * characters like '/' survive through Cloudflare and any proxy that
     * decodes %2F before reaching origin.
     *
     * @param int $storeId
     * @return string
     */
    public function getIframeUrl(int $storeId): string
    {
        $requestedUrl = $this->request->getParam('url', '/');
        $params       = ['store' => $storeId, 'url' => $this->urlEncoder->encode($requestedUrl)];
        if ($this->isJstestMode()) {
            $params['jstest'] = 1;
        }
        return $this->urlBuilder->getUrl('breeze_editor/editor/iframe', $params);
    }

    /**
     * Admin endpoint that returns a fresh preview token.
     *
     * @return string
     */
    public function getPreviewTokenUrl(): string
    {
        return $this->urlBuilder->getUrl('breeze_editor/editor/previewToken');
    }

    /**
     * Check if jstest mode is enabled.
     *
     * @return bool
     */
    public function isJstestMode(): bool
    {
        return (bool) $this->request->getParam('jstest', false);
    }

    /**
     * URL fragment → page action name lookup table.
     *
     * Order matters: more specific fragments must come before broader ones
     * (e.g. '/checkout/cart' before '/checkout').
     *
     * @var array<string, string>
     */
    private const URL_PAGE_MAP = [
        '/checkout/cart'         => 'checkout_cart_index',
        '/checkout'              => 'checkout_index_index',
        '/customer/account/login' => 'customer_account_login',
        '/customer/account'      => 'customer_account_index',
        '/catalogsearch/result'  => 'catalogsearch_result_index',
        '.html'                  => 'catalog_category_view',
    ];

    /**
     * Derive the current page action name from the iframe URL parameter.
     *
     * This is an approximation based on URL patterns. For precise detection,
     * use postMessage from the iframe.
     *
     * @return string Action name (e.g. 'cms_index_index')
     */
    public function getCurrentPageId(): string
    {
        $rawUrl = $this->request->getParam('url', '');
        $url    = $rawUrl ? $this->urlDecoder->decode($rawUrl) : '/';

        if (empty($url) || $url === '/') {
            return 'cms_index_index';
        }

        foreach (self::URL_PAGE_MAP as $fragment => $pageId) {
            if (strpos($url, $fragment) !== false) {
                return $pageId;
            }
        }

        return 'cms_page_view';
    }
}
