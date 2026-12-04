<?php

declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Model\Preview;

use Magento\Framework\App\RequestInterface;
use Magento\Framework\Authorization\Policy\Acl as AclPolicy;
use Magento\Framework\View\Element\Block\ArgumentInterface;
use Magento\User\Model\UserFactory;

/**
 * Answers "is this storefront request the Theme Editor preview, and which
 * admin origin frames it?" for the current request.
 */
class AgentContext implements ArgumentInterface
{
    public const PARAM_TOKEN = 'bte_preview_token';
    public const REQUIRED_RESOURCE = 'Swissup_BreezeThemeEditor::editor';

    private ?array $resolved = null;
    private bool $isResolved = false;

    public function __construct(
        private readonly RequestInterface $request,
        private readonly AgentToken $agentToken,
        private readonly UserFactory $userFactory,
        private readonly AclPolicy $aclPolicy
    ) {
    }

    /**
     * @return bool
     */
    public function isActive(): bool
    {
        return $this->resolve() !== null;
    }

    /**
     * @return string
     */
    public function getAdminOrigin(): string
    {
        return $this->resolve()['admin_origin'] ?? '';
    }

    /**
     * @return int|null
     */
    public function getAdminUserId(): ?int
    {
        return $this->resolve()['user_id'] ?? null;
    }

    /**
     * @return array|null
     */
    private function resolve(): ?array
    {
        if ($this->isResolved) {
            return $this->resolved;
        }
        $this->isResolved = true;

        $token = $this->request->getParam(self::PARAM_TOKEN);
        if (!is_string($token) || $token === '') {
            return null;
        }

        $data = $this->agentToken->validate($token);
        if ($data !== null && $this->isActiveAdmin($data['user_id'])) {
            $this->resolved = $data;
        }

        return $this->resolved;
    }

    /**
     * @param int $userId
     * @return bool
     */
    private function isActiveAdmin(int $userId): bool
    {
        try {
            $user = $this->userFactory->create()->load($userId);
            return (int)$user->getId() === $userId
                && (bool)$user->getIsActive()
                && $this->aclPolicy->isAllowed((string)$user->getAclRole(), self::REQUIRED_RESOURCE);
        } catch (\Throwable $e) {
            return false;
        }
    }
}
