<?php
declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\View\Helper;

use Magento\Framework\App\Response\Http as HttpResponse;
use Magento\Framework\App\Request\Http as HttpRequest;
use Magento\Framework\App\RequestInterface;
use Magento\Framework\App\ResponseInterface;
use Magento\Store\Model\StoreManagerInterface;
use Swissup\BreezeThemeEditor\Model\Data\ScopeFactory;
use Swissup\BreezeThemeEditor\Model\Preview\AgentContext;
use Swissup\BreezeThemeEditor\Model\Provider\ConfigProvider;
use Swissup\BreezeThemeEditor\Model\Provider\StatusProvider;
use Swissup\BreezeThemeEditor\Model\Service\ValidationService;
use Swissup\BreezeThemeEditor\Model\Service\ValueInheritanceResolver;
use Swissup\BreezeThemeEditor\Model\StatusCode;
use Swissup\BreezeThemeEditor\Api\View\Helper\BreezeThemeEditorInterface;
use Swissup\BreezeThemeEditor\Model\Utility\CssSafety;
use Swissup\BreezeThemeEditor\Model\Utility\ThemeResolver;

/**
 * View helper for reading Breeze Theme Editor settings in .phtml templates.
 *
 * Automatically injected as $breezeThemeEditor into all frontend templates
 * via Plugin\TemplateEngine\PhpPlugin (beforeRender).
 *
 * Usage in .phtml:
 *   $breezeThemeEditor?->get('section/setting')
 *   $breezeThemeEditor?->is('section/setting', 'value')
 */
class BreezeThemeEditor implements BreezeThemeEditorInterface
{
    /**
     * Per-request in-memory cache.
     * Key: 'section/setting', Value: resolved string or null.
     *
     * @var array<string, string|null>
     */
    private array $cache = [];

    /**
     * @var array<string, string>|null
     */
    private ?array $previewOverrides = null;

    /**
     * @var bool
     */
    private bool $previewOverridesResolved = false;

    public const PREVIEW_PARAM = 'bte_php_preview';

    public function __construct(
        private StoreManagerInterface $storeManager,
        private ThemeResolver $themeResolver,
        private ScopeFactory $scopeFactory,
        private ValueInheritanceResolver $valueInheritanceResolver,
        private ConfigProvider $configProvider,
        private StatusProvider $statusProvider,
        private AgentContext $agentContext,
        private RequestInterface $request,
        private ResponseInterface $response,
        private ValidationService $validationService
    ) {}

    /**
     * Get the current value of a theme editor setting.
     *
     * Returns the published value from DB (with scope + theme inheritance),
     * falling back to the default defined in settings.json.
     * Returns null if the setting does not exist at all.
     *
     * During live preview (editor iframe requests), the `bte_php_preview`
     * query parameter written by PhpPreviewManager.js takes precedence so that
     * PHP-only settings are reflected immediately without a publish.
     *
     * @param string $path  'section_code/setting_code'
     */
    public function get(string $path): ?string
    {
        if (array_key_exists($path, $this->cache)) {
            return $this->cache[$path];
        }

        // Live-preview override: JS puts pending values into the preview URL so
        // that PHP renders the updated value on iframe reload (no publish needed).
        // Only honoured on an authorised preview request (signed agent token);
        // the response is then kept out of the full page cache.
        $overrides = $this->getPreviewOverrides();
        if ($overrides !== null && array_key_exists($path, $overrides)) {
            $override = (string) $overrides[$path];
            $this->cache[$path] = $override;
            if ($this->response instanceof HttpResponse) {
                $this->response->setNoCacheHeaders();
            }
            return $override;
        }

        $this->cache[$path] = $this->resolve($path);

        return $this->cache[$path];
    }

    /**
     * Pending values of PHP-only settings, for the editor preview frame only.
     *
     * The token travels in the URL, so a copied preview link would otherwise let
     * anyone show visitors arbitrary setting values. Browsers send
     * Sec-Fetch-Dest: iframe only when the page loads in a frame, and preview
     * responses may be framed by the signed admin origin alone (frame-ancestors),
     * so the values never render outside the editor.
     *
     * @return array<string, string>|null
     */
    private function getPreviewOverrides(): ?array
    {
        if (!$this->previewOverridesResolved) {
            $this->previewOverrides = $this->readPreviewOverrides();
            $this->previewOverridesResolved = true;
        }

        return $this->previewOverrides;
    }

    /**
     * Decode and validate the preview param; null when this is not an authorised preview frame.
     *
     * @return array<string, string>|null
     */
    private function readPreviewOverrides(): ?array
    {
        if (!$this->agentContext->isActive() || !$this->isFramedRequest()) {
            return null;
        }

        $raw = $this->request->getParam(self::PREVIEW_PARAM);
        if (!is_string($raw) || $raw === '') {
            return null;
        }

        $overrides = json_decode($raw, true);
        if (!is_array($overrides)) {
            return null;
        }

        return $this->filterValidOverrides($overrides);
    }

    /**
     * Keep only values a save would accept: an existing field, its type rules, no markup.
     *
     * @param array $overrides
     * @return array<string, string>
     */
    private function filterValidOverrides(array $overrides): array
    {
        $valid = [];
        try {
            $themeId = $this->themeResolver->getThemeIdByStoreId((int)$this->storeManager->getStore()->getId());
            foreach ($overrides as $path => $value) {
                if (!is_string($path) || !is_scalar($value)) {
                    continue;
                }
                [$sectionCode, $fieldCode] = $this->parsePath($path);
                $value = (string)$value;
                if ($sectionCode === ''
                    || CssSafety::containsMarkup($value)
                    || $this->validationService->validateValue($themeId, $sectionCode, $fieldCode, $value) !== null
                ) {
                    continue;
                }
                $valid[$path] = $value;
            }
        } catch (\Throwable) {
            return [];
        }

        return $valid;
    }

    /**
     * @return bool
     */
    private function isFramedRequest(): bool
    {
        return $this->request instanceof HttpRequest
            && strtolower((string)$this->request->getHeader('Sec-Fetch-Dest')) === 'iframe';
    }

    /**
     * Check whether a theme editor setting equals the given value.
     *
     * @param string $path   'section_code/setting_code'
     * @param string $value  Value to compare against
     */
    public function is(string $path, string $value): bool
    {
        return $this->get($path) === $value;
    }

    /**
     * Resolve the setting value for the current store.
     */
    private function resolve(string $path): ?string
    {
        [$sectionCode, $settingCode] = $this->parsePath($path);

        if ($sectionCode === '' || $settingCode === '') {
            return null;
        }

        try {
            $storeId  = (int) $this->storeManager->getStore()->getId();
            $themeId  = $this->themeResolver->getThemeIdByStoreId($storeId);
            $scope    = $this->scopeFactory->create('stores', $storeId);
            $statusId = $this->statusProvider->getStatusId(StatusCode::PUBLISHED);

            $result = $this->valueInheritanceResolver->resolveSingleValue(
                $themeId,
                $scope,
                $statusId,
                $sectionCode,
                $settingCode
            );

            return $result['value'];
        } catch (\Throwable) {
            return null;
        }
    }

    /**
     * Split 'section/setting' into ['section', 'setting'].
     * Returns ['', ''] for invalid input.
     *
     * @return array{string, string}
     */
    private function parsePath(string $path): array
    {
        $parts = explode('/', $path, 2);

        if (count($parts) !== 2 || $parts[0] === '' || $parts[1] === '') {
            return ['', ''];
        }

        return $parts;
    }
}
