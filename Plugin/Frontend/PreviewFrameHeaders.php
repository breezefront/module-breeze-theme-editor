<?php

declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Plugin\Frontend;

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

        // Several CSP headers are separate policies and all of them apply, so
        // each is rewritten on its own; merging or dropping any would change
        // the store's policy.
        $policies = $this->getPolicies($subject, self::CSP);
        $subject->clearHeader(self::CSP);
        if (!$policies) {
            $policies = [''];
        }
        foreach ($policies as $policy) {
            $subject->setHeader(
                self::CSP,
                $policy === '' ? "frame-ancestors 'self' " . $origin : $this->addFrameAncestor($policy, $origin)
            );
        }

        // Otherwise every preview load files a frame-ancestors violation report.
        $reportOnly = $this->getPolicies($subject, self::CSP_REPORT_ONLY);
        if (stripos(implode(';', $reportOnly), 'frame-ancestors') === false) {
            return;
        }
        $subject->clearHeader(self::CSP_REPORT_ONLY);
        foreach ($reportOnly as $policy) {
            $subject->setHeader(
                self::CSP_REPORT_ONLY,
                stripos($policy, 'frame-ancestors') === false ? $policy : $this->addFrameAncestor($policy, $origin)
            );
        }
    }

    /**
     * Values of every header with this name.
     *
     * @param HttpResponse $subject
     * @param string $name
     * @return string[]
     */
    private function getPolicies(HttpResponse $subject, string $name): array
    {
        $values = [];
        // Headers::get() returns only the first line for names Laminas does not
        // know as multi-value, Content-Security-Policy-Report-Only among them.
        foreach ($subject->getHeaders() ?: [] as $header) {
            if (strcasecmp($header->getFieldName(), $name) === 0) {
                $values[] = (string)$header->getFieldValue();
            }
        }

        return $values;
    }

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
