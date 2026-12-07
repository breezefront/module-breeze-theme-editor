<?php

declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Model\Preview;

use Magento\Framework\Encryption\EncryptorInterface;

/**
 * Signed proof that the storefront page is the Theme Editor preview of an
 * admin user working from a given origin.
 *
 * The origin is part of the signed payload because the preview agent accepts
 * postMessage commands only from it: deriving it from anything the framing
 * page controls would let any site drive the agent.
 */
class AgentToken
{
    private const TTL = 8 * 3600;
    private const SIGNATURE_PREFIX = 'bte_preview_agent|';

    public function __construct(
        private readonly EncryptorInterface $encryptor
    ) {
    }

    /**
     * @param int $adminUserId
     * @param string $adminOrigin
     * @param int|null $now
     * @return string
     */
    public function issue(int $adminUserId, string $adminOrigin, ?int $now = null): string
    {
        $payload = $this->base64UrlEncode((string)json_encode([
            'u' => $adminUserId,
            'o' => strtolower($adminOrigin),
            'e' => ($now ?? time()) + self::TTL,
        ]));

        return $payload . '.' . $this->sign($payload);
    }

    /**
     * @param string $token
     * @param int|null $now
     * @return array{user_id: int, admin_origin: string}|null
     */
    public function validate(string $token, ?int $now = null): ?array
    {
        $parts = explode('.', $token);
        if (count($parts) !== 2 || $parts[0] === '' || $parts[1] === '') {
            return null;
        }

        [$payload, $signature] = $parts;
        try {
            if (!hash_equals($this->sign($payload), $signature)) {
                return null;
            }
        } catch (\Throwable $e) {
            return null;
        }

        $data = json_decode($this->base64UrlDecode($payload), true);
        if (!is_array($data)) {
            return null;
        }

        $userId = (int)($data['u'] ?? 0);
        $origin = (string)($data['o'] ?? '');
        $expiry = (int)($data['e'] ?? 0);
        if ($userId <= 0 || $expiry < ($now ?? time()) || !$this->isOrigin($origin)) {
            return null;
        }

        return ['user_id' => $userId, 'admin_origin' => $origin];
    }

    /**
     * @param string $payload
     * @return string
     */
    private function sign(string $payload): string
    {
        return $this->encryptor->hash(self::SIGNATURE_PREFIX . $payload);
    }

    /**
     * @param string $origin
     * @return bool
     */
    private function isOrigin(string $origin): bool
    {
        return preg_match('#^https?://([a-z0-9.-]+|\[[0-9a-f:.]+\])(:\d{1,5})?$#', $origin) === 1;
    }

    /**
     * @param string $data
     * @return string
     */
    private function base64UrlEncode(string $data): string
    {
        return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
    }

    /**
     * @param string $data
     * @return string
     */
    private function base64UrlDecode(string $data): string
    {
        return (string)base64_decode(strtr($data, '-_', '+/'), true);
    }
}
