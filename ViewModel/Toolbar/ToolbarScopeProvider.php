<?php
declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\ViewModel\Toolbar;

use Magento\Store\Model\StoreManagerInterface;
use Swissup\BreezeThemeEditor\Model\Session\BackendSession;

/**
 * Provides current scope/store resolution for the admin toolbar.
 *
 * Responsibilities:
 * - Resolve the current preview store ID from URL param or session cookie
 * - Determine the active scope type and ID from session, kept consistent with
 *   the preview store
 * - Expose the store code for the preview store
 */
class ToolbarScopeProvider
{
    /**
     * @var BackendSession
     */
    private $backendSession;

    /**
     * @var StoreManagerInterface
     */
    private $storeManager;

    /**
     * @var \Magento\Framework\App\RequestInterface
     */
    private $request;

    /**
     * @param BackendSession $backendSession
     * @param StoreManagerInterface $storeManager
     * @param \Magento\Framework\App\RequestInterface $request
     */
    public function __construct(
        BackendSession $backendSession,
        StoreManagerInterface $storeManager,
        \Magento\Framework\App\RequestInterface $request
    ) {
        $this->backendSession = $backendSession;
        $this->storeManager   = $storeManager;
        $this->request        = $request;
    }

    /**
     * Get current scope type ('default'|'websites'|'stores').
     *
     * The last-used scope (cookie) wins while it contains the preview store
     * (see getStoreId()). When it does not — the URL names another store, or
     * the cookie points at another store or website — the scope becomes that
     * store view, so the toolbar never edits a scope other than the one shown
     * in the preview.
     *
     * @return string
     */
    public function getScope(): string
    {
        return $this->resolveScope()[0];
    }

    /**
     * Get current scope ID: 0 for 'default', website_id or store_id otherwise.
     *
     * @return int
     */
    public function getScopeId(): int
    {
        return $this->resolveScope()[1];
    }

    /**
     * @return array{0: string, 1: int}
     */
    private function resolveScope(): array
    {
        $scope = $this->getSessionScope();
        if ($scope === 'default') {
            return ['default', 0];
        }

        $scopeId = $this->getSessionScopeId($scope);
        $storeId = $this->getStoreId();

        if ($this->scopeContainsStore($scope, $scopeId, $storeId)) {
            return [$scope, $scopeId];
        }

        return ['stores', $storeId];
    }

    /**
     * @return string
     */
    private function getSessionScope(): string
    {
        $lastScope = (string)$this->backendSession->getScopeType();

        return in_array($lastScope, ['default', 'websites', 'stores'], true) ? $lastScope : 'default';
    }

    /**
     * @param string $scope 'websites'|'stores'
     * @return int
     */
    private function getSessionScopeId(string $scope): int
    {
        $lastScopeId = (int)$this->backendSession->getScopeId();
        if ($lastScopeId > 0) {
            return $lastScopeId;
        }

        try {
            return $scope === 'stores'
                ? (int)$this->storeManager->getStore()->getId()
                : (int)$this->storeManager->getWebsite()->getId();
        } catch (\Exception $e) {
            return 1;
        }
    }

    /**
     * @param string $scope 'websites'|'stores'
     * @param int $scopeId
     * @param int $storeId
     * @return bool
     */
    private function scopeContainsStore(string $scope, int $scopeId, int $storeId): bool
    {
        if ($scope === 'stores') {
            return $scopeId === $storeId;
        }

        try {
            return (int)$this->storeManager->getStore($storeId)->getWebsiteId() === $scopeId;
        } catch (\Exception $e) {
            return true;
        }
    }

    /**
     * Get current store ID for iframe preview URL.
     *
     * Priority:
     * 1. URL parameter ?store=X
     * 2. BackendSession cookie 'bte_last_store_id' (written by JS scope-selector)
     * 3. Current default store
     *
     * @return int
     */
    public function getStoreId(): int
    {
        // Priority 1: URL parameter ?store=X
        $storeId = (int)$this->request->getParam('store', 0);
        if ($storeId > 0) {
            try {
                return (int)$this->storeManager->getStore($storeId)->getId();
            } catch (\Exception $e) {
                // store not found, fall through
            }
        }

        // Priority 2: cookie 'bte_last_store_id' (written by JS scope-selector)
        $lastStoreId = $this->backendSession->getStoreId();
        if ($lastStoreId) {
            try {
                return (int)$this->storeManager->getStore($lastStoreId)->getId();
            } catch (\Exception $e) {
                // store not found, fall through
            }
        }

        // Priority 3: fallback
        try {
            return (int)$this->storeManager->getStore()->getId();
        } catch (\Exception $e) {
            return 1;
        }
    }

    /**
     * Get store code for the current preview store.
     *
     * Used by JS link interceptor, page-selector and StorageHelper.
     * Falls back to 'default' on error.
     *
     * @return string
     */
    public function getStoreCode(): string
    {
        try {
            return $this->storeManager->getStore($this->getStoreId())->getCode();
        } catch (\Exception $e) {
            return 'default';
        }
    }
}
