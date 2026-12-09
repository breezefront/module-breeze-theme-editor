<?php

declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Controller\Adminhtml\Editor;

use Magento\Backend\App\Action;
use Magento\Backend\App\Action\Context;
use Magento\Framework\App\Action\HttpGetActionInterface;
use Magento\Framework\Controller\Result\Json;
use Magento\Framework\Controller\Result\JsonFactory;
use Swissup\BreezeThemeEditor\Model\Preview\AgentContext;
use Swissup\BreezeThemeEditor\Model\Preview\AgentTokenIssuer;

/**
 * Fresh preview token for an editor tab that has been open longer than the
 * token lives.
 */
class PreviewToken extends Action implements HttpGetActionInterface
{
    public const ADMIN_RESOURCE = AgentContext::REQUIRED_RESOURCE;

    /**
     * @param Context $context
     * @param JsonFactory $jsonFactory
     * @param AgentTokenIssuer $agentTokenIssuer
     */
    public function __construct(
        Context $context,
        private readonly JsonFactory $jsonFactory,
        private readonly AgentTokenIssuer $agentTokenIssuer
    ) {
        parent::__construct($context);
    }

    /**
     * @return Json
     */
    public function execute(): Json
    {
        $result = $this->jsonFactory->create();
        $result->setHeader('Cache-Control', 'no-store', true);

        $token = $this->agentTokenIssuer->issue();
        if ($token === '') {
            $result->setHttpResponseCode(403);
            return $result->setData(['error' => (string)__('Cannot issue a preview token.')]);
        }

        return $result->setData(['token' => $token]);
    }
}
