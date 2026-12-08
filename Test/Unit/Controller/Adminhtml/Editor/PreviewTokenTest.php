<?php
declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Test\Unit\Controller\Adminhtml\Editor;

use Magento\Backend\App\Action\Context;
use Magento\Framework\App\Action\HttpGetActionInterface;
use Magento\Framework\Controller\Result\Json;
use Magento\Framework\Controller\Result\JsonFactory;
use PHPUnit\Framework\MockObject\MockObject;
use PHPUnit\Framework\TestCase;
use Swissup\BreezeThemeEditor\Controller\Adminhtml\Editor\PreviewToken;
use Swissup\BreezeThemeEditor\Model\Preview\AgentContext;
use Swissup\BreezeThemeEditor\Model\Preview\AgentTokenIssuer;

class PreviewTokenTest extends TestCase
{
    private Json|MockObject $result;
    private AgentTokenIssuer|MockObject $issuer;
    private array $data = [];
    private ?int $status = null;
    private array $headers = [];

    protected function setUp(): void
    {
        $this->result = $this->createMock(Json::class);
        $this->result->method('setData')->willReturnCallback(function ($data) {
            $this->data = $data;
            return $this->result;
        });
        $this->result->method('setHttpResponseCode')->willReturnCallback(function ($code) {
            $this->status = $code;
            return $this->result;
        });
        $this->result->method('setHeader')->willReturnCallback(function ($name, $value) {
            $this->headers[$name] = $value;
            return $this->result;
        });

        $this->issuer = $this->createMock(AgentTokenIssuer::class);
    }

    private function controller(): PreviewToken
    {
        $factory = $this->createMock(JsonFactory::class);
        $factory->method('create')->willReturn($this->result);

        return new PreviewToken($this->createMock(Context::class), $factory, $this->issuer);
    }

    public function testReturnsAFreshToken(): void
    {
        $this->issuer->expects($this->once())->method('issue')->willReturn('payload.signature');

        $this->assertSame($this->result, $this->controller()->execute());
        $this->assertSame(['token' => 'payload.signature'], $this->data);
        $this->assertNull($this->status);
    }

    public function testResponseIsNeverCached(): void
    {
        $this->issuer->method('issue')->willReturn('payload.signature');

        $this->controller()->execute();

        $this->assertSame('no-store', $this->headers['Cache-Control'] ?? null);
    }

    public function testRefusesWhenNoTokenCanBeIssued(): void
    {
        $this->issuer->method('issue')->willReturn('');

        $this->controller()->execute();

        $this->assertSame(403, $this->status);
        $this->assertArrayNotHasKey('token', $this->data);
    }

    public function testNeedsTheSameAclResourceAsThePreviewItself(): void
    {
        $this->assertSame(AgentContext::REQUIRED_RESOURCE, PreviewToken::ADMIN_RESOURCE);
        $this->assertSame('Swissup_BreezeThemeEditor::editor', PreviewToken::ADMIN_RESOURCE);
    }

    public function testAnswersGetOnly(): void
    {
        $this->assertInstanceOf(HttpGetActionInterface::class, $this->controller());
    }
}
