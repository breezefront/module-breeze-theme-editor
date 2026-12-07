<?php
declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Test\Unit\Model\Preview;

use Magento\Framework\Encryption\EncryptorInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use Swissup\BreezeThemeEditor\Model\Preview\AgentToken;

class AgentTokenTest extends TestCase
{
    private AgentToken $token;

    protected function setUp(): void
    {
        $encryptor = $this->createMock(EncryptorInterface::class);
        $encryptor->method('hash')->willReturnCallback(
            static fn (string $data): string => hash_hmac('sha256', $data, 'test-key')
        );
        $this->token = new AgentToken($encryptor);
    }

    public function testIssuedTokenValidatesWithUserAndOrigin(): void
    {
        $issued = $this->token->issue(7, 'https://Store.Example.com');

        $this->assertSame(
            ['user_id' => 7, 'admin_origin' => 'https://store.example.com'],
            $this->token->validate($issued)
        );
    }

    public function testOriginWithPortIsAccepted(): void
    {
        $issued = $this->token->issue(7, 'https://admin.test:8443');

        $this->assertSame('https://admin.test:8443', $this->token->validate($issued)['admin_origin']);
    }

    /**
     * @return array<string, array{0: string}>
     */
    public static function ipv6OriginProvider(): array
    {
        return [
            'loopback'       => ['http://[::1]'],
            'with port'      => ['https://[2001:db8::1]:8443'],
            'ipv4-mapped'    => ['https://[::ffff:192.0.2.1]'],
        ];
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('ipv6OriginProvider')]
    public function testIpv6OriginIsAccepted(string $origin): void
    {
        $issued = $this->token->issue(7, $origin);

        $this->assertSame($origin, $this->token->validate($issued)['admin_origin']);
    }

    public function testBracketedNonIpv6HostIsRejected(): void
    {
        $issued = $this->token->issue(7, 'https://[evil.example]');

        $this->assertNull($this->token->validate($issued));
    }

    public function testExpiredTokenIsRejected(): void
    {
        $issued = $this->token->issue(7, 'https://store.example.com', time() - 9 * 3600);

        $this->assertNull($this->token->validate($issued));
    }

    public function testTamperedOriginIsRejected(): void
    {
        [$payload, $signature] = explode('.', $this->token->issue(7, 'https://store.example.com'));
        $data = json_decode(base64_decode(strtr($payload, '-_', '+/')), true);
        $data['o'] = 'https://evil.example.com';
        $forged = rtrim(strtr(base64_encode((string)json_encode($data)), '+/', '-_'), '=');

        $this->assertNull($this->token->validate($forged . '.' . $signature));
    }

    /**
     * @return array<string, array{string}>
     */
    public static function malformedProvider(): array
    {
        return [
            'empty'           => [''],
            'no signature'    => ['abc'],
            'empty parts'     => ['.'],
            'garbage'         => ['abc.def'],
            'three parts'     => ['a.b.c'],
        ];
    }

    #[DataProvider('malformedProvider')]
    public function testMalformedTokenIsRejected(string $token): void
    {
        $this->assertNull($this->token->validate($token));
    }

    public function testOriginWithPathIsRejected(): void
    {
        $issued = $this->token->issue(7, 'https://store.example.com/admin');

        $this->assertNull($this->token->validate($issued));
    }
}
