<?php
declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Test\Unit\Observer;

use Magento\Framework\App\Cache\StateInterface;
use Magento\Framework\Event\Observer;
use PHPUnit\Framework\TestCase;
use Swissup\BreezeThemeEditor\Model\Preview\AgentContext;
use Swissup\BreezeThemeEditor\Observer\DisableBlockCacheForPreview;

class DisableBlockCacheForPreviewTest extends TestCase
{
    public function testDisablesBlockCacheForAuthorisedPreview(): void
    {
        $cacheState = $this->createMock(StateInterface::class);
        $cacheState->expects($this->once())->method('setEnabled')->with('block_html', false);
        $cacheState->expects($this->never())->method('persist');

        $this->observer(true, $cacheState)->execute(new Observer());
    }

    public function testLeavesBlockCacheAloneForVisitors(): void
    {
        $cacheState = $this->createMock(StateInterface::class);
        $cacheState->expects($this->never())->method('setEnabled');

        $this->observer(false, $cacheState)->execute(new Observer());
    }

    private function observer(bool $previewActive, StateInterface $cacheState): DisableBlockCacheForPreview
    {
        $agentContext = $this->createMock(AgentContext::class);
        $agentContext->method('isActive')->willReturn($previewActive);

        return new DisableBlockCacheForPreview($agentContext, $cacheState);
    }
}
