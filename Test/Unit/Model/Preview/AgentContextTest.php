<?php
declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Test\Unit\Model\Preview;

use Magento\Framework\App\RequestInterface;
use Magento\Framework\Authorization\Policy\Acl as AclPolicy;
use Magento\User\Model\User;
use Magento\User\Model\UserFactory;
use PHPUnit\Framework\TestCase;
use Swissup\BreezeThemeEditor\Model\Preview\AgentContext;
use Swissup\BreezeThemeEditor\Model\Preview\AgentToken;

class AgentContextTest extends TestCase
{
    private RequestInterface $request;
    private AgentToken $agentToken;
    private UserFactory $userFactory;
    private AclPolicy $aclPolicy;

    protected function setUp(): void
    {
        $this->request = $this->createMock(RequestInterface::class);
        $this->agentToken = $this->createMock(AgentToken::class);
        $this->userFactory = $this->createMock(UserFactory::class);
        $this->aclPolicy = $this->createMock(AclPolicy::class);
    }

    private function context(): AgentContext
    {
        return new AgentContext($this->request, $this->agentToken, $this->userFactory, $this->aclPolicy);
    }

    private function withUser(int $id, bool $active, bool $hasEditorAccess = true): void
    {
        $user = $this->createMock(User::class);
        $user->method('load')->willReturnSelf();
        $user->method('getId')->willReturn($id);
        $user->method('getIsActive')->willReturn($active);
        $user->method('getAclRole')->willReturn('7');
        $this->userFactory->method('create')->willReturn($user);
        $this->aclPolicy->method('isAllowed')
            ->with('7', AgentContext::REQUIRED_RESOURCE)
            ->willReturn($hasEditorAccess);
    }

    public function testInactiveWithoutToken(): void
    {
        $this->request->method('getParam')->willReturn(null);
        $this->agentToken->expects($this->never())->method('validate');

        $context = $this->context();

        $this->assertFalse($context->isActive());
        $this->assertSame('', $context->getAdminOrigin());
    }

    public function testInactiveWithInvalidToken(): void
    {
        $this->request->method('getParam')->willReturn('forged');
        $this->agentToken->method('validate')->willReturn(null);

        $this->assertFalse($this->context()->isActive());
    }

    public function testActiveForValidTokenOfActiveAdmin(): void
    {
        $this->request->method('getParam')->with(AgentContext::PARAM_TOKEN)->willReturn('signed');
        $this->agentToken->method('validate')
            ->willReturn(['user_id' => 3, 'admin_origin' => 'https://store.alpshop.test']);
        $this->withUser(3, true);

        $context = $this->context();

        $this->assertTrue($context->isActive());
        $this->assertSame('https://store.alpshop.test', $context->getAdminOrigin());
        $this->assertSame(3, $context->getAdminUserId());
    }

    public function testInactiveForDisabledAdmin(): void
    {
        $this->request->method('getParam')->willReturn('signed');
        $this->agentToken->method('validate')
            ->willReturn(['user_id' => 3, 'admin_origin' => 'https://store.alpshop.test']);
        $this->withUser(3, false);

        $this->assertFalse($this->context()->isActive());
    }

    public function testInactiveForAdminWhoseRoleLostEditorAccess(): void
    {
        $this->request->method('getParam')->willReturn('signed');
        $this->agentToken->method('validate')
            ->willReturn(['user_id' => 3, 'admin_origin' => 'https://store.alpshop.test']);
        $this->withUser(3, true, false);

        $this->assertFalse($this->context()->isActive());
    }

    public function testTokenIsValidatedOncePerRequest(): void
    {
        $this->request->method('getParam')->willReturn('signed');
        $this->agentToken->expects($this->once())->method('validate')
            ->willReturn(['user_id' => 3, 'admin_origin' => 'https://store.alpshop.test']);
        $this->withUser(3, true);

        $context = $this->context();
        $context->isActive();
        $context->getAdminOrigin();
        $context->getAdminUserId();
    }
}
