<?php
declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Test\Unit\View\Helper;

use Magento\Framework\App\Request\Http as HttpRequest;
use Magento\Framework\App\Response\Http as HttpResponse;
use Magento\Store\Model\StoreManagerInterface;
use Magento\Store\Model\Store;
use PHPUnit\Framework\TestCase;
use Swissup\BreezeThemeEditor\Api\Data\ScopeInterface;
use Swissup\BreezeThemeEditor\Model\Data\ScopeFactory;
use Swissup\BreezeThemeEditor\Model\Preview\AgentContext;
use Swissup\BreezeThemeEditor\Model\Provider\ConfigProvider;
use Swissup\BreezeThemeEditor\Model\Provider\StatusProvider;
use Swissup\BreezeThemeEditor\Model\Service\ValidationService;
use Swissup\BreezeThemeEditor\Model\Service\ValueInheritanceResolver;
use Swissup\BreezeThemeEditor\Model\StatusCode;
use Swissup\BreezeThemeEditor\Model\Utility\ThemeResolver;
use Swissup\BreezeThemeEditor\View\Helper\BreezeThemeEditor;

class BreezeThemeEditorTest extends TestCase
{
    private StoreManagerInterface $storeManager;
    private ThemeResolver $themeResolver;
    private ScopeFactory $scopeFactory;
    private ValueInheritanceResolver $valueInheritanceResolver;
    private ConfigProvider $configProvider;
    private StatusProvider $statusProvider;
    private AgentContext $agentContext;
    private HttpRequest $request;
    private string $fetchDest = 'iframe';
    private bool $previewActive = false;
    private array $params = [];
    private HttpResponse $response;
    private ValidationService $validationService;
    /** @var array<string, string> field path => validation error */
    private array $invalidFields = [];
    private bool $storeIsSetUp = false;
    private bool $validationThrows = false;
    private BreezeThemeEditor $helper;

    protected function setUp(): void
    {
        $this->storeManager             = $this->createMock(StoreManagerInterface::class);
        $this->themeResolver            = $this->createMock(ThemeResolver::class);
        $this->scopeFactory             = $this->createMock(ScopeFactory::class);
        $this->valueInheritanceResolver = $this->createMock(ValueInheritanceResolver::class);
        $this->configProvider           = $this->createMock(ConfigProvider::class);
        $this->statusProvider           = $this->createMock(StatusProvider::class);

        $this->agentContext = $this->createMock(AgentContext::class);
        $this->agentContext->method('isActive')->willReturnCallback(fn () => $this->previewActive);
        $this->request = $this->createMock(HttpRequest::class);
        $this->request->method('getParam')->willReturnCallback(fn ($name) => $this->params[$name] ?? null);
        $this->request->method('getHeader')->willReturnCallback(
            fn ($name) => $name === 'Sec-Fetch-Dest' ? $this->fetchDest : false
        );
        $this->response     = $this->createMock(HttpResponse::class);
        $this->validationService = $this->createMock(ValidationService::class);
        $this->validationService->method('validateValue')->willReturnCallback(
            function ($themeId, $section, $field) {
                if ($this->validationThrows) {
                    throw new \RuntimeException('Theme has no settings.json');
                }
                return $this->invalidFields[$section . '/' . $field] ?? null;
            }
        );

        $this->helper = new BreezeThemeEditor(
            $this->storeManager,
            $this->themeResolver,
            $this->scopeFactory,
            $this->valueInheritanceResolver,
            $this->configProvider,
            $this->statusProvider,
            $this->agentContext,
            $this->request,
            $this->response,
            $this->validationService
        );
    }

    // -------------------------------------------------------------------------
    // get() — happy path: value exists in DB
    // -------------------------------------------------------------------------

    /**
     * @test
     */
    public function testGetReturnsValueFromDb(): void
    {
        $this->setupStore(1, 42);
        $this->statusProvider->method('getStatusId')
            ->with(StatusCode::PUBLISHED)
            ->willReturn(2);

        $this->valueInheritanceResolver->method('resolveSingleValue')
            ->willReturn(['value' => 'fullwidth', 'isInherited' => false, 'inheritedFrom' => null, 'inheritanceLevel' => 0]);

        $this->assertSame('fullwidth', $this->helper->get('hero/layout'));
    }

    // -------------------------------------------------------------------------
    // get() — fallback to default from settings.json
    // -------------------------------------------------------------------------

    /**
     * @test
     */
    public function testGetReturnsDefaultWhenNotInDb(): void
    {
        $this->setupStore(1, 42);
        $this->statusProvider->method('getStatusId')->willReturn(2);

        $this->valueInheritanceResolver->method('resolveSingleValue')
            ->willReturn(['value' => 'contained', 'isInherited' => false, 'inheritedFrom' => null, 'inheritanceLevel' => -1]);

        $this->assertSame('contained', $this->helper->get('hero/layout'));
    }

    // -------------------------------------------------------------------------
    // get() — null when not in DB and no default
    // -------------------------------------------------------------------------

    /**
     * @test
     */
    public function testGetReturnsNullWhenNeitherDbNorDefault(): void
    {
        $this->setupStore(1, 42);
        $this->statusProvider->method('getStatusId')->willReturn(2);

        $this->valueInheritanceResolver->method('resolveSingleValue')
            ->willReturn(['value' => null, 'isInherited' => false, 'inheritedFrom' => null, 'inheritanceLevel' => -1]);

        $this->assertNull($this->helper->get('hero/layout'));
    }

    // -------------------------------------------------------------------------
    // is() — true when value matches
    // -------------------------------------------------------------------------

    /**
     * @test
     */
    public function testIsReturnsTrueWhenValueMatches(): void
    {
        $this->setupStore(1, 42);
        $this->statusProvider->method('getStatusId')->willReturn(2);

        $this->valueInheritanceResolver->method('resolveSingleValue')
            ->willReturn(['value' => 'fullwidth', 'isInherited' => false, 'inheritedFrom' => null, 'inheritanceLevel' => 0]);

        $this->assertTrue($this->helper->is('hero/layout', 'fullwidth'));
    }

    // -------------------------------------------------------------------------
    // is() — false when value does not match
    // -------------------------------------------------------------------------

    /**
     * @test
     */
    public function testIsReturnsFalseWhenValueDoesNotMatch(): void
    {
        $this->setupStore(1, 42);
        $this->statusProvider->method('getStatusId')->willReturn(2);

        $this->valueInheritanceResolver->method('resolveSingleValue')
            ->willReturn(['value' => 'contained', 'isInherited' => false, 'inheritedFrom' => null, 'inheritanceLevel' => 0]);

        $this->assertFalse($this->helper->is('hero/layout', 'fullwidth'));
    }

    // -------------------------------------------------------------------------
    // get() — in-memory cache: resolver called only once per path
    // -------------------------------------------------------------------------

    /**
     * @test
     */
    public function testGetUsesInMemoryCacheOnSecondCall(): void
    {
        $this->setupStore(1, 42);
        $this->statusProvider->method('getStatusId')->willReturn(2);

        $this->valueInheritanceResolver->expects($this->once())
            ->method('resolveSingleValue')
            ->willReturn(['value' => 'sticky', 'isInherited' => false, 'inheritedFrom' => null, 'inheritanceLevel' => 0]);

        $this->helper->get('header/style');
        $result = $this->helper->get('header/style'); // second call — must hit cache

        $this->assertSame('sticky', $result);
    }

    // -------------------------------------------------------------------------
    // get() — invalid path (no slash) returns null, no DB call
    // -------------------------------------------------------------------------

    /**
     * @test
     */
    public function testGetReturnsNullForPathWithoutSlash(): void
    {
        $this->valueInheritanceResolver->expects($this->never())->method('resolveSingleValue');

        $this->assertNull($this->helper->get('noslash'));
    }

    // -------------------------------------------------------------------------
    // get() — exception during resolve returns null, does not propagate
    // -------------------------------------------------------------------------

    /**
     * @test
     */
    public function testGetReturnsNullWhenExceptionThrown(): void
    {
        $store = $this->createMock(Store::class);
        $store->method('getId')->willReturn(1);
        $this->storeManager->method('getStore')->willReturn($store);

        $this->themeResolver->method('getThemeIdByStoreId')
            ->willThrowException(new \RuntimeException('Theme not found'));

        $this->assertNull($this->helper->get('hero/layout'));
    }

    // -------------------------------------------------------------------------
    // get() — bte_php_preview param override (PHP live preview)
    // -------------------------------------------------------------------------

    /**
     * @test
     */
    public function testGetReturnsParamOverrideWithoutDbCall(): void
    {
        $this->signIn();
        $this->params['bte_php_preview'] = json_encode(['php_test/toggle_flag' => 'true']);

        // DB must NOT be called — param takes priority
        $this->valueInheritanceResolver->expects($this->never())->method('resolveSingleValue');

        $result = $this->helper->get('php_test/toggle_flag');

        $this->assertSame('true', $result);
    }

    /**
     * @test
     */
    public function testParamOverrideIsCachedOnSecondCall(): void
    {
        $this->signIn();
        $this->params['bte_php_preview'] = json_encode(['php_test/select_layout' => 'list']);

        $this->valueInheritanceResolver->expects($this->never())->method('resolveSingleValue');

        $this->helper->get('php_test/select_layout'); // warms cache
        $result = $this->helper->get('php_test/select_layout'); // must hit in-memory cache

        $this->assertSame('list', $result);
    }

    /**
     * @test
     */
    public function testMalformedParamFallsBackToDb(): void
    {
        $this->signIn();
        $this->params['bte_php_preview'] = 'not-valid-json!!!';

        $this->setupStore(1, 42);
        $this->statusProvider->method('getStatusId')->willReturn(2);
        $this->valueInheritanceResolver->method('resolveSingleValue')
            ->willReturn(['value' => 'grid', 'isInherited' => false, 'inheritedFrom' => null, 'inheritanceLevel' => 0]);

        $result = $this->helper->get('php_test/select_layout');

        $this->assertSame('grid', $result);
    }

    /**
     * @test
     */
    public function testParamPathNotInOverrideFallsBackToDb(): void
    {
        // Param exists but does not contain the requested path
        $this->signIn();
        $this->params['bte_php_preview'] = json_encode(['php_test/other_field' => 'foo']);

        $this->setupStore(1, 42);
        $this->statusProvider->method('getStatusId')->willReturn(2);
        $this->valueInheritanceResolver->method('resolveSingleValue')
            ->willReturn(['value' => 'hello', 'isInherited' => false, 'inheritedFrom' => null, 'inheritanceLevel' => 0]);

        $result = $this->helper->get('php_test/text_value');

        $this->assertSame('hello', $result);
    }

    /**
     * @test
     */
    public function testParamOverrideKeepsTheResponseOutOfTheCache(): void
    {
        $this->signIn();
        $this->params['bte_php_preview'] = json_encode(['php_test/toggle_flag' => 'true']);

        $this->response->expects($this->once())->method('setNoCacheHeaders');

        $this->helper->get('php_test/toggle_flag');
    }

    /**
     * A copied preview link opened as a page must not show visitors arbitrary values.
     *
     * @test
     */
    public function testParamOverrideIgnoredOutsideTheEditorFrame(): void
    {
        $this->signIn();
        $this->fetchDest = 'document';
        $this->params['bte_php_preview'] = json_encode(['php_test/text_value' => 'injected']);

        $this->setupStore(1, 42);
        $this->statusProvider->method('getStatusId')->willReturn(2);
        $this->valueInheritanceResolver->method('resolveSingleValue')
            ->willReturn(['value' => 'hello', 'isInherited' => false, 'inheritedFrom' => null, 'inheritanceLevel' => 0]);
        $this->response->expects($this->never())->method('setNoCacheHeaders');

        $this->assertSame('hello', $this->helper->get('php_test/text_value'));
    }

    /**
     * @test
     */
    public function testNonScalarParamOverridesAreDropped(): void
    {
        $this->signIn();
        $this->params['bte_php_preview'] = json_encode(['php_test/text_value' => ['nested' => 'x']]);

        $this->setupStore(1, 42);
        $this->statusProvider->method('getStatusId')->willReturn(2);
        $this->valueInheritanceResolver->method('resolveSingleValue')
            ->willReturn(['value' => 'hello', 'isInherited' => false, 'inheritedFrom' => null, 'inheritanceLevel' => 0]);

        $this->assertSame('hello', $this->helper->get('php_test/text_value'));
    }

    /**
     * A visitor must not be able to override published values (and poison the full page cache).
     *
     * @test
     */
    public function testParamOverrideIgnoredOutsideAuthorisedPreview(): void
    {
        $this->params['bte_php_preview'] = json_encode(['php_test/text_value' => '<img src=x onerror=alert(1)>']);

        $this->setupStore(1, 42);
        $this->statusProvider->method('getStatusId')->willReturn(2);
        $this->valueInheritanceResolver->method('resolveSingleValue')
            ->willReturn(['value' => 'hello', 'isInherited' => false, 'inheritedFrom' => null, 'inheritanceLevel' => 0]);
        $this->response->expects($this->never())->method('setNoCacheHeaders');

        $this->assertSame('hello', $this->helper->get('php_test/text_value'));
    }

    /**
     * @test
     */
    public function testOverrideRejectedByFieldValidationFallsBackToDb(): void
    {
        $this->signIn();
        $this->invalidFields['php_test/number_value'] = 'Value must be a number';
        $this->params['bte_php_preview'] = json_encode(['php_test/number_value' => 'abc']);

        $this->statusProvider->method('getStatusId')->willReturn(2);
        $this->valueInheritanceResolver->method('resolveSingleValue')
            ->willReturn(['value' => '12', 'isInherited' => false, 'inheritedFrom' => null, 'inheritanceLevel' => 0]);
        $this->response->expects($this->never())->method('setNoCacheHeaders');

        $this->assertSame('12', $this->helper->get('php_test/number_value'));
    }

    /**
     * @test
     */
    public function testOverrideWithMarkupFallsBackToDb(): void
    {
        $this->signIn();
        $this->params['bte_php_preview'] = json_encode(['php_test/text_value' => '<img src=x onerror=alert(1)>']);

        $this->statusProvider->method('getStatusId')->willReturn(2);
        $this->valueInheritanceResolver->method('resolveSingleValue')
            ->willReturn(['value' => 'hello', 'isInherited' => false, 'inheritedFrom' => null, 'inheritanceLevel' => 0]);

        $this->assertSame('hello', $this->helper->get('php_test/text_value'));
    }

    /**
     * @test
     */
    public function testOverrideValidationErrorFallsBackToDbInsteadOfBreakingThePage(): void
    {
        $this->signIn();
        $this->validationThrows = true;
        $this->params['bte_php_preview'] = json_encode(['php_test/text_value' => 'preview']);

        $this->statusProvider->method('getStatusId')->willReturn(2);
        $this->valueInheritanceResolver->method('resolveSingleValue')
            ->willReturn(['value' => 'hello', 'isInherited' => false, 'inheritedFrom' => null, 'inheritanceLevel' => 0]);

        $this->assertSame('hello', $this->helper->get('php_test/text_value'));
    }

    /**
     * @test
     */
    public function testOverridesAreValidatedOncePerRequest(): void
    {
        $this->signIn();
        $this->params['bte_php_preview'] = json_encode(['php_test/a' => '1', 'php_test/b' => '2']);

        $this->validationService->expects($this->exactly(2))->method('validateValue');
        $this->statusProvider->method('getStatusId')->willReturn(2);
        $this->valueInheritanceResolver->method('resolveSingleValue')
            ->willReturn(['value' => null, 'isInherited' => false, 'inheritedFrom' => null, 'inheritanceLevel' => -1]);

        $this->helper->get('php_test/a');
        $this->helper->get('php_test/b');
        $this->helper->get('php_test/missing');
    }

    // -------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------

    private function signIn(): void
    {
        $this->previewActive = true;
        $this->setupStore(1, 42);
    }

    private function setupStore(int $storeId, int $themeId): void
    {
        if ($this->storeIsSetUp) {
            return;
        }
        $this->storeIsSetUp = true;

        $store = $this->createMock(Store::class);
        $store->method('getId')->willReturn($storeId);
        $this->storeManager->method('getStore')->willReturn($store);

        $this->themeResolver->method('getThemeIdByStoreId')
            ->with($storeId)
            ->willReturn($themeId);

        $scope = $this->createMock(ScopeInterface::class);
        $this->scopeFactory->method('create')
            ->with('stores', $storeId)
            ->willReturn($scope);
    }
}
