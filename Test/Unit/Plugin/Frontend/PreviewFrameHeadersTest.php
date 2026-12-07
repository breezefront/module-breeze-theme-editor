<?php
declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Test\Unit\Plugin\Frontend;

use Laminas\Http\Headers;
use Magento\Framework\App\Response\Http as HttpResponse;
use PHPUnit\Framework\TestCase;
use Swissup\BreezeThemeEditor\Model\Preview\AgentContext;
use Swissup\BreezeThemeEditor\Plugin\Frontend\PreviewFrameHeaders;

class PreviewFrameHeadersTest extends TestCase
{
    private const ADMIN = 'https://store.alpshop.test';

    private AgentContext $context;
    private HttpResponse $response;
    private array $headers = [];
    private array $cleared = [];

    protected function setUp(): void
    {
        $this->context = $this->createMock(AgentContext::class);
        $this->context->method('getAdminOrigin')->willReturn(self::ADMIN);

        $this->response = $this->createMock(HttpResponse::class);
        $this->response->method('getHeaders')->willReturnCallback(function () {
            $headers = new Headers();
            foreach ($this->headers as $name => $values) {
                foreach ((array)$values as $value) {
                    $headers->addHeaderLine($name, $value);
                }
            }
            return $headers;
        });
        $this->response->method('setHeader')->willReturnCallback(
            function (string $name, string $value, bool $replace = false) {
                if ($replace || !isset($this->headers[$name])) {
                    $this->headers[$name] = $value;
                } else {
                    $this->headers[$name] = array_merge((array)$this->headers[$name], [$value]);
                }
                return $this->response;
            }
        );
        $this->response->method('clearHeader')->willReturnCallback(
            function (string $name) {
                $this->cleared[] = $name;
                unset($this->headers[$name]);
                return $this->response;
            }
        );
    }

    public function testPublicResponseIsLeftAlone(): void
    {
        $this->context->method('isActive')->willReturn(false);
        $this->headers['X-Frame-Options'] = 'SAMEORIGIN';

        (new PreviewFrameHeaders($this->context))->beforeSendResponse($this->response);

        $this->assertSame(['X-Frame-Options' => 'SAMEORIGIN'], $this->headers);
    }

    public function testPreviewReplacesXFrameOptionsWithEnforcedFrameAncestors(): void
    {
        $this->context->method('isActive')->willReturn(true);
        $this->headers['X-Frame-Options'] = 'SAMEORIGIN';

        (new PreviewFrameHeaders($this->context))->beforeSendResponse($this->response);

        $this->assertContains('X-Frame-Options', $this->cleared);
        $this->assertSame(
            "frame-ancestors 'self' " . self::ADMIN,
            $this->headers['Content-Security-Policy']
        );
    }

    public function testPreviewAddsAdminOriginToExistingFrameAncestors(): void
    {
        $this->context->method('isActive')->willReturn(true);
        $this->headers['Content-Security-Policy'] = "default-src 'self'; frame-ancestors 'self' https://cdn.test";

        (new PreviewFrameHeaders($this->context))->beforeSendResponse($this->response);

        $this->assertSame(
            "default-src 'self'; frame-ancestors 'self' https://cdn.test " . self::ADMIN,
            $this->headers['Content-Security-Policy']
        );
    }

    public function testPreviewReplacesFrameAncestorsNone(): void
    {
        $this->context->method('isActive')->willReturn(true);
        $this->headers['Content-Security-Policy'] = "frame-ancestors 'none'";

        (new PreviewFrameHeaders($this->context))->beforeSendResponse($this->response);

        $this->assertSame(
            "frame-ancestors 'self' " . self::ADMIN,
            $this->headers['Content-Security-Policy']
        );
    }

    public function testPreviewAppendsFrameAncestorsToPolicyWithoutIt(): void
    {
        $this->context->method('isActive')->willReturn(true);
        $this->headers['Content-Security-Policy'] = "default-src 'self'";

        (new PreviewFrameHeaders($this->context))->beforeSendResponse($this->response);

        $this->assertSame(
            "default-src 'self'; frame-ancestors 'self' " . self::ADMIN,
            $this->headers['Content-Security-Policy']
        );
    }

    public function testPreviewAddsAdminOriginToReportOnlyFrameAncestors(): void
    {
        $this->context->method('isActive')->willReturn(true);
        $this->headers['Content-Security-Policy-Report-Only'] = "default-src 'self'; frame-ancestors 'self'";

        (new PreviewFrameHeaders($this->context))->beforeSendResponse($this->response);

        $this->assertSame(
            "default-src 'self'; frame-ancestors 'self' " . self::ADMIN,
            $this->headers['Content-Security-Policy-Report-Only']
        );
    }

    public function testReportOnlyPolicyWithoutFrameAncestorsIsLeftAlone(): void
    {
        $this->context->method('isActive')->willReturn(true);
        $this->headers['Content-Security-Policy-Report-Only'] = "default-src 'self'";

        (new PreviewFrameHeaders($this->context))->beforeSendResponse($this->response);

        $this->assertSame("default-src 'self'", $this->headers['Content-Security-Policy-Report-Only']);
    }

    public function testAdminOriginIsNotDuplicated(): void
    {
        $this->context->method('isActive')->willReturn(true);
        $this->headers['Content-Security-Policy'] = "frame-ancestors 'self' " . self::ADMIN;

        (new PreviewFrameHeaders($this->context))->beforeSendResponse($this->response);

        $this->assertSame(
            "frame-ancestors 'self' " . self::ADMIN,
            $this->headers['Content-Security-Policy']
        );
    }

    public function testEveryCspHeaderKeepsItsOwnPolicy(): void
    {
        $this->context->method('isActive')->willReturn(true);
        $this->headers['Content-Security-Policy'] = [
            "default-src 'self'; frame-ancestors 'self'",
            "script-src 'self' https://cdn.test",
        ];

        (new PreviewFrameHeaders($this->context))->beforeSendResponse($this->response);

        $this->assertSame(
            [
                "default-src 'self'; frame-ancestors 'self' " . self::ADMIN,
                "script-src 'self' https://cdn.test; frame-ancestors 'self' " . self::ADMIN,
            ],
            $this->headers['Content-Security-Policy']
        );
    }

    public function testOnlyReportOnlyPoliciesWithFrameAncestorsAreChanged(): void
    {
        $this->context->method('isActive')->willReturn(true);
        $this->headers['Content-Security-Policy-Report-Only'] = [
            "img-src 'self'",
            "frame-ancestors 'self'",
        ];

        (new PreviewFrameHeaders($this->context))->beforeSendResponse($this->response);

        $this->assertSame(
            ["img-src 'self'", "frame-ancestors 'self' " . self::ADMIN],
            $this->headers['Content-Security-Policy-Report-Only']
        );
    }
}
