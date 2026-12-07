<?php

declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Plugin\Frontend;

use Laminas\Http\Header\HeaderInterface;
use Magento\Framework\App\Response\Http as HttpResponse;
use Swissup\BreezeThemeEditor\Model\Preview\AgentContext;

/**
 * Lets the admin origin signed into the preview token frame preview responses.
 *
 * X-Frame-Options cannot name another origin, so it gives way to an enforced
 * frame-ancestors directive: storefront CSP is report-only by default, and a
 * report-only frame-ancestors is not enforced. An enforced frame-ancestors
 * from Magento_Csp gets the origin added, because browsers apply every
 * enforced policy and the stricter one would win.
 */
class PreviewFrameHeaders
{
    private const CSP = 'Content-Security-Policy';
    private const CSP_REPORT_ONLY = 'Content-Security-Policy-Report-Only';
    private const XFO = 'X-Frame-Options';

    public function __construct(
        private readonly AgentContext $agentContext
    ) {
    }

    /**
     * @param HttpResponse $subject
     * @return void
     */
    public function beforeSendResponse(HttpResponse $subject): void
    {
        if (!$this->agentContext->isActive()) {
            return;
        }

        $origin = $this->agentContext->getAdminOrigin();
        $subject->clearHeader(self::XFO);

        $policies = $this->getPolicies($subject, self::CSP) ?: [''];
        if (!$this->hasFrameAncestors($policies)) {
            $policies[0] = $this->addFrameAncestor($policies[0], $origin);
        }
        $this->setPolicies($subject, self::CSP, $this->addToFrameAncestors($policies, $origin));

        // Otherwise every preview load files a frame-ancestors violation report.
        $reportOnly = $this->getPolicies($subject, self::CSP_REPORT_ONLY);
        if ($this->hasFrameAncestors($reportOnly)) {
            $this->setPolicies($subject, self::CSP_REPORT_ONLY, $this->addToFrameAncestors($reportOnly, $origin));
        }
    }

    /**
     * One response may carry several policies of the same kind. Read them
     * one by one: Laminas returns only the first header of a name it does not
     * know as a multi-value header, and Content-Security-Policy-Report-Only is one.
     *
     * @param HttpResponse $subject
     * @param string $name
     * @return string[]
     */
    private function getPolicies(HttpResponse $subject, string $name): array
    {
        return array_map(
            static fn (HeaderInterface $header): string => (string)$header->getFieldValue(),
            $this->findHeaders($subject, $name)
        );
    }

    /**
     * @param HttpResponse $subject
     * @param string $name
     * @param string[] $policies
     * @return void
     */
    private function setPolicies(HttpResponse $subject, string $name, array $policies): void
    {
        $headers = $subject->getHeaders();
        foreach ($this->findHeaders($subject, $name) as $header) {
            $headers->removeHeader($header);
        }
        foreach ($policies as $policy) {
            $headers->addHeaderLine($name, $policy);
        }
    }

    /**
     * @param HttpResponse $subject
     * @param string $name
     * @return HeaderInterface[]
     */
    private function findHeaders(HttpResponse $subject, string $name): array
    {
        $found = [];
        foreach ($subject->getHeaders() as $header) {
            if (strcasecmp($header->getFieldName(), $name) === 0) {
                $found[] = $header;
            }
        }

        return $found;
    }

    /**
     * @param string[] $policies
     * @return bool
     */
    private function hasFrameAncestors(array $policies): bool
    {
        foreach ($policies as $policy) {
            if (stripos($policy, 'frame-ancestors') !== false) {
                return true;
            }
        }

        return false;
    }

    /**
     * Browsers apply every policy, so each frame-ancestors has to name the origin.
     *
     * @param string[] $policies
     * @param string $origin
     * @return string[]
     */
    private function addToFrameAncestors(array $policies, string $origin): array
    {
        foreach ($policies as $i => $policy) {
            if ($this->hasFrameAncestors([$policy])) {
                $policies[$i] = $this->addFrameAncestor($policy, $origin);
            }
        }

        return $policies;
    }

    /**
     * @param string $policy
     * @param string $origin
     * @return string
     */
    private function addFrameAncestor(string $policy, string $origin): string
    {
        $directives = array_filter(array_map('trim', explode(';', $policy)), 'strlen');
        $found = false;

        foreach ($directives as &$directive) {
            if (stripos($directive, 'frame-ancestors') !== 0) {
                continue;
            }
            $found = true;
            $sources = preg_split('/\s+/', $directive) ?: [];
            if (in_array("'none'", $sources, true)) {
                $directive = "frame-ancestors 'self' " . $origin;
            } elseif (!in_array($origin, $sources, true)) {
                $directive .= ' ' . $origin;
            }
        }
        unset($directive);

        if (!$found) {
            $directives[] = "frame-ancestors 'self' " . $origin;
        }

        return implode('; ', $directives);
    }
}
