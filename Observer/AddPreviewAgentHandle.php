<?php

declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Observer;

use Magento\Framework\Event\Observer;
use Magento\Framework\Event\ObserverInterface;
use Swissup\BreezeThemeEditor\Model\Preview\AgentContext;

class AddPreviewAgentHandle implements ObserverInterface
{
    public const HANDLE = 'bte_preview_agent';

    public function __construct(
        private readonly AgentContext $agentContext
    ) {
    }

    /**
     * @param Observer $observer
     * @return void
     */
    public function execute(Observer $observer): void
    {
        if (!$this->agentContext->isActive()) {
            return;
        }

        $layout = $observer->getEvent()->getLayout();
        if ($layout) {
            $layout->getUpdate()->addHandle(self::HANDLE);
        }
    }
}
