<?php
declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Test\Unit\Model\Preview;

use Magento\Backend\Model\Auth\Session as AuthSession;
use Magento\Framework\App\Request\Http as HttpRequest;
use Magento\User\Model\User;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use Swissup\BreezeThemeEditor\Model\Preview\AgentToken;
use Swissup\BreezeThemeEditor\Model\Preview\AgentTokenIssuer;
use Swissup\BreezeThemeEditor\Test\Unit\ViewModel\Toolbar\Stub\AuthSessionStub;

class AgentTokenIssuerTest extends TestCase
{
    private function issuer(string $distroBaseUrl, ?int $userId, ?AgentToken $token = null): AgentTokenIssuer
    {
        $request = $this->createMock(HttpRequest::class);
        $request->method('getDistroBaseUrl')->willReturn($distroBaseUrl);

        $session = $this->createMock(AuthSessionStub::class);
        if ($userId !== null) {
            $user = $this->createMock(User::class);
            $user->method('getId')->willReturn($userId);
            $session->method('getUser')->willReturn($user);
        }

        return new AgentTokenIssuer($token ?? $this->createMock(AgentToken::class), $session, $request);
    }

    /**
     * @return array<string, array{string, string}>
     */
    public static function originProvider(): array
    {
        return [
            'plain'         => ['https://admin.example.com/', 'https://admin.example.com'],
            'subfolder'     => ['https://admin.example.com/shop/', 'https://admin.example.com'],
            'custom port'   => ['https://admin.example.com:8443/', 'https://admin.example.com:8443'],
            'upper case'    => ['https://Admin.Example.com/', 'https://admin.example.com'],
            'not a URL'     => ['/', ''],
        ];
    }

    #[DataProvider('originProvider')]
    public function testAdminOrigin(string $distroBaseUrl, string $expected): void
    {
        $this->assertSame($expected, $this->issuer($distroBaseUrl, 1)->getAdminOrigin());
    }

    public function testIssueSignsUserAndOrigin(): void
    {
        $token = $this->createMock(AgentToken::class);
        $token->expects($this->once())->method('issue')->with(7, 'https://admin.example.com')->willReturn('signed');

        $this->assertSame('signed', $this->issuer('https://admin.example.com/', 7, $token)->issue());
    }

    public function testIssueIsEmptyWithoutAdmin(): void
    {
        $token = $this->createMock(AgentToken::class);
        $token->expects($this->never())->method('issue');

        $this->assertSame('', $this->issuer('https://admin.example.com/', null, $token)->issue());
    }
}
