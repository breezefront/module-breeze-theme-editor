<?php
declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Test\Unit\Plugin\Frontend;

use Magento\Framework\App\Http\Context as HttpContext;
use Magento\Framework\App\Request\Http as HttpRequest;
use Magento\Framework\App\Response\Http as HttpResponse;
use Magento\Framework\Session\Config\ConfigInterface as SessionConfig;
use Magento\Framework\Stdlib\Cookie\CookieMetadataFactory;
use Magento\Framework\Stdlib\CookieManagerInterface;
use Magento\Framework\Stdlib\DateTime;
use PHPUnit\Framework\TestCase;
use Swissup\BreezeThemeEditor\Model\Preview\AgentContext;
use Swissup\BreezeThemeEditor\Plugin\Frontend\PreviewFrameHeaders;

class PreviewFrameHeadersTest extends TestCase
{
    private const ADMIN = 'https://store.alpshop.test';
    private const CSP = 'Content-Security-Policy';
    private const CSP_REPORT_ONLY = 'Content-Security-Policy-Report-Only';

    private AgentContext $context;
    private HttpResponse $response;

    protected function setUp(): void
    {
        $this->context = $this->createMock(AgentContext::class);
        $this->context->method('getAdminOrigin')->willReturn(self::ADMIN);

        $this->response = new HttpResponse(
            $this->createMock(HttpRequest::class),
            $this->createMock(CookieManagerInterface::class),
            $this->createMock(CookieMetadataFactory::class),
            $this->createMock(HttpContext::class),
            $this->createMock(DateTime::class),
            $this->createMock(SessionConfig::class)
        );
    }

    /**
     * @param string $name
     * @return string[]
     */
    private function values(string $name): array
    {
        $values = [];
        foreach ($this->response->getHeaders() as $header) {
            if (strcasecmp($header->getFieldName(), $name) === 0) {
                // Laminas ends a parsed policy with ";".
                $values[] = rtrim((string)$header->getFieldValue(), '; ');
            }
        }

        return $values;
    }

    private function applyPlugin(): void
    {
        (new PreviewFrameHeaders($this->context))->beforeSendResponse($this->response);
    }

    public function testPublicResponseIsLeftAlone(): void
    {
        $this->context->method('isActive')->willReturn(false);
        $this->response->setHeader('X-Frame-Options', 'SAMEORIGIN');

        $this->applyPlugin();

        $this->assertSame(['SAMEORIGIN'], $this->values('X-Frame-Options'));
        $this->assertSame([], $this->values(self::CSP));
    }

    public function testPreviewReplacesXFrameOptionsWithEnforcedFrameAncestors(): void
    {
        $this->context->method('isActive')->willReturn(true);
        $this->response->setHeader('X-Frame-Options', 'SAMEORIGIN');

        $this->applyPlugin();

        $this->assertSame([], $this->values('X-Frame-Options'));
        $this->assertSame(["frame-ancestors 'self' " . self::ADMIN], $this->values(self::CSP));
    }

    public function testPreviewAddsAdminOriginToExistingFrameAncestors(): void
    {
        $this->context->method('isActive')->willReturn(true);
        $this->response->setHeader(self::CSP, "default-src 'self'; frame-ancestors 'self' https://cdn.test");

        $this->applyPlugin();

        $this->assertSame(
            ["default-src 'self'; frame-ancestors 'self' https://cdn.test " . self::ADMIN],
            $this->values(self::CSP)
        );
    }

    public function testPreviewReplacesFrameAncestorsNone(): void
    {
        $this->context->method('isActive')->willReturn(true);
        $this->response->setHeader(self::CSP, "frame-ancestors 'none'");

        $this->applyPlugin();

        $this->assertSame(["frame-ancestors 'self' " . self::ADMIN], $this->values(self::CSP));
    }

    public function testPreviewAppendsFrameAncestorsToPolicyWithoutIt(): void
    {
        $this->context->method('isActive')->willReturn(true);
        $this->response->setHeader(self::CSP, "default-src 'self'");

        $this->applyPlugin();

        $this->assertSame(["default-src 'self'; frame-ancestors 'self' " . self::ADMIN], $this->values(self::CSP));
    }

    public function testEveryEnforcedPolicyWithFrameAncestorsAllowsTheAdmin(): void
    {
        $this->context->method('isActive')->willReturn(true);
        $this->response->setHeader(self::CSP, "default-src 'self'");
        $this->response->setHeader(self::CSP, "frame-ancestors 'self'");
        $this->response->setHeader(self::CSP, "script-src 'self'; frame-ancestors 'none'");

        $this->applyPlugin();

        $this->assertSame(
            [
                "default-src 'self'",
                "frame-ancestors 'self' " . self::ADMIN,
                "script-src 'self'; frame-ancestors 'self' " . self::ADMIN,
            ],
            $this->values(self::CSP)
        );
    }

    public function testSeveralPoliciesWithoutFrameAncestorsAreAllKept(): void
    {
        $this->context->method('isActive')->willReturn(true);
        $this->response->setHeader(self::CSP, "default-src 'self'");
        $this->response->setHeader(self::CSP, "script-src 'self'");

        $this->applyPlugin();

        $this->assertSame(
            ["default-src 'self'; frame-ancestors 'self' " . self::ADMIN, "script-src 'self'"],
            $this->values(self::CSP)
        );
    }

    public function testPreviewAddsAdminOriginToReportOnlyFrameAncestors(): void
    {
        $this->context->method('isActive')->willReturn(true);
        $this->response->setHeader(self::CSP_REPORT_ONLY, "default-src 'self'");
        $this->response->setHeader(self::CSP_REPORT_ONLY, "default-src 'self'; frame-ancestors 'self'");

        $this->applyPlugin();

        $this->assertSame(
            ["default-src 'self'", "default-src 'self'; frame-ancestors 'self' " . self::ADMIN],
            $this->values(self::CSP_REPORT_ONLY)
        );
    }

    public function testReportOnlyPolicyWithoutFrameAncestorsIsLeftAlone(): void
    {
        $this->context->method('isActive')->willReturn(true);
        $this->response->setHeader(self::CSP_REPORT_ONLY, "default-src 'self'");

        $this->applyPlugin();

        $this->assertSame(["default-src 'self'"], $this->values(self::CSP_REPORT_ONLY));
    }

    public function testAdminOriginIsNotDuplicated(): void
    {
        $this->context->method('isActive')->willReturn(true);
        $this->response->setHeader(self::CSP, "frame-ancestors 'self' " . self::ADMIN);

        $this->applyPlugin();

        $this->assertSame(["frame-ancestors 'self' " . self::ADMIN], $this->values(self::CSP));
    }
}
