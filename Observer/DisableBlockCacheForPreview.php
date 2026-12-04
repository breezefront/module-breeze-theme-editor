<?php

declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Observer;

use Magento\Framework\App\Cache\StateInterface;
use Magento\Framework\App\Cache\Type\Block as BlockCache;
use Magento\Framework\Event\Observer;
use Magento\Framework\Event\ObserverInterface;
use Swissup\BreezeThemeEditor\Model\Preview\AgentContext;

/**
 * Preview pages render pending values, and block cache keys do not include the
 * preview URL, so a cached block would carry them to every visitor. Disabled
 * for this request only; the state is never persisted.
 */
class DisableBlockCacheForPreview implements ObserverInterface
{
    /**
     * @param AgentContext $agentContext
     * @param StateInterface $cacheState
     */
    public function __construct(
        private readonly AgentContext $agentContext,
        private readonly StateInterface $cacheState
    ) {
    }

    /**
     * Turn off block_html for an authorised preview request.
     *
     * @param Observer $observer
     * @return void
     */
    public function execute(Observer $observer): void
    {
        if ($this->agentContext->isActive()) {
            $this->cacheState->setEnabled(BlockCache::TYPE_IDENTIFIER, false);
        }
    }
}
