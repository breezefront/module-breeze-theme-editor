<?php

declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Model\Preview;

use Magento\Backend\Model\Auth\Session as AuthSession;
use Magento\Framework\App\Request\Http as HttpRequest;

/**
 * Issues the preview token for the admin user of the current admin request.
 */
class AgentTokenIssuer
{
    public function __construct(
        private readonly AgentToken $agentToken,
        private readonly AuthSession $authSession,
        private readonly HttpRequest $request
    ) {
    }

    /**
     * @return string Empty when no admin is logged in.
     */
    public function issue(): string
    {
        $user = $this->authSession->getUser();
        $origin = $this->getAdminOrigin();
        if (!$user || !$user->getId() || $origin === '') {
            return '';
        }

        return $this->agentToken->issue((int)$user->getId(), $origin);
    }

    /**
     * Origin the browser sees the admin page on.
     *
     * Built from the distro base URL, which drops default ports, so that a
     * proxy passing "Host: example.com:443" still yields the origin the
     * browser compares postMessage against.
     *
     * @return string
     */
    public function getAdminOrigin(): string
    {
        $parts = parse_url((string)$this->request->getDistroBaseUrl());
        if (empty($parts['scheme']) || empty($parts['host'])) {
            return '';
        }

        $origin = strtolower($parts['scheme'] . '://' . $parts['host']);
        if (!empty($parts['port'])) {
            $origin .= ':' . $parts['port'];
        }

        return $origin;
    }
}
