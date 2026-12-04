<?php
declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Model\Service;

use Swissup\BreezeThemeEditor\Model\Service\ValueInheritanceResolver;
use Swissup\BreezeThemeEditor\Model\Provider\StatusProvider;
use Swissup\BreezeThemeEditor\Model\Provider\ConfigProvider;
use Swissup\BreezeThemeEditor\Model\Utility\ColorPipeline;
use Swissup\BreezeThemeEditor\Model\Service\Css\CssVariableBuilder;
use Swissup\BreezeThemeEditor\Model\Service\Css\CssFontImportBuilder;
use Swissup\BreezeThemeEditor\Api\Data\ScopeInterface;
use Swissup\BreezeThemeEditor\Model\StatusCode;
use Swissup\BreezeThemeEditor\Model\Utility\CssSafety;

/**
 * Orchestrates CSS generation from saved theme values.
 *
 * Delegates formatting and data-building to specialised helpers:
 * - CssVariableBuilder  — field map, selector blocks, palette vars
 * - CssFontImportBuilder — @import URLs for web fonts
 *
 * This class owns the final assembly: renderCss() and processPaletteColor().
 */
class CssGenerator
{
    public const EMPTY_CSS_OUTPUT = ":root {\n}\n";
    public const COLOR_BRAND_PREFIX = '--color-brand-';

    public function __construct(
        private ValueInheritanceResolver $valueInheritanceResolver,
        private StatusProvider $statusProvider,
        private ConfigProvider $configProvider,
        private CssVariableBuilder $variableBuilder,
        private CssFontImportBuilder $fontImportBuilder,
        private ColorPipeline $colorPipeline
    ) {}

    /**
     * Generate CSS variables from saved values.
     *
     * @param int $themeId
     * @param ScopeInterface $scope
     * @param string $status 'PUBLISHED' or 'DRAFT'
     * @param int|null $userId Owner of the draft layer; without it every admin's drafts are merged
     * @return string CSS code with :root { ... }
     */
    public function generate(
        int $themeId,
        ScopeInterface $scope,
        string $status = StatusCode::PUBLISHED,
        ?int $userId = null
    ): string {
        $statusId = $this->statusProvider->getStatusId($status);

        // For DRAFT: merge published values (base) + draft overrides so that fields
        // without a draft row are still rendered using the published value.
        if ($status === StatusCode::DRAFT) {
            $publishedStatusId = $this->statusProvider->getStatusId(StatusCode::PUBLISHED);
            $values = $this->valueInheritanceResolver->resolveAllValuesWithFallback(
                $themeId,
                $scope,
                $statusId,
                $publishedStatusId,
                $userId
            );
        } else {
            $values = $this->valueInheritanceResolver->resolveAllValues($themeId, $scope, $statusId, null);
        }

        $config   = $this->configProvider->getConfigurationWithInheritance($themeId);
        $fieldMap = $this->buildFieldMap($config);

        $paletteVarsToEmit = $this->variableBuilder->buildPaletteVarsToEmit($values, $config, $fieldMap);
        $selectorBlocks    = empty($values) ? [] : $this->variableBuilder->buildSelectorBlocks($values, $fieldMap);
        $fontImports       = $this->fontImportBuilder->buildFontImports($values, $fieldMap, $config);
        $rawCssBlocks      = $this->variableBuilder->buildRawCssBlocks($values, $fieldMap);

        return CssSafety::neutralizeMarkup(
            $this->renderCss($paletteVarsToEmit, $selectorBlocks, $fontImports, $rawCssBlocks)
        );
    }

    /**
     * Generate CSS from a values map (used by publication/changelog flows).
     *
     * @param int $themeId
     * @param array $valuesMap  Map of 'section.setting' => 'value'
     * @return string
     */
    public function generateFromValuesMap(int $themeId, array $valuesMap): string
    {
        $config   = $this->configProvider->getConfigurationWithInheritance($themeId);
        $fieldMap = $this->buildFieldMap($config);

        // Convert valuesMap to the same row format used by generate()
        $values = [];
        foreach ($valuesMap as $key => $value) {
            $parts = explode('.', $key, 2);
            if (count($parts) === 2) {
                $values[] = [
                    'section_code' => $parts[0],
                    'setting_code' => $parts[1],
                    'value'        => $value
                ];
            }
        }

        $paletteVarsToEmit = $this->variableBuilder->buildPaletteVarsToEmit($values, $config, $fieldMap);
        $selectorBlocks    = empty($values) ? [] : $this->variableBuilder->buildSelectorBlocks($values, $fieldMap);
        $fontImports       = $this->fontImportBuilder->buildFontImports($values, $fieldMap, $config);
        $rawCssBlocks      = $this->variableBuilder->buildRawCssBlocks($values, $fieldMap);

        return CssSafety::neutralizeMarkup(
            $this->renderCss($paletteVarsToEmit, $selectorBlocks, $fontImports, $rawCssBlocks)
        );
    }

    /**
     * Field lookup map for section settings and font palette roles.
     *
     * Font palette roles are saved under '_font_palette' rather than a config
     * section, so they need their own entries to be emitted.
     */
    private function buildFieldMap(array $config): array
    {
        return $this->variableBuilder->buildFieldMap($config['sections'] ?? [])
            + $this->variableBuilder->buildFontPaletteFieldMap($config['font_palettes'] ?? []);
    }

    /**
     * Render the final CSS string from pre-built data structures.
     *
     * Output order:
     *   1. @import rules for web fonts (if any), followed by a blank line
     *   2. :root block — palette vars, then root-scoped field vars (no media)
     *   3. Additional no-media selector blocks in insertion order
     *   4. @media blocks — each contains grouped selector blocks
     *
     * selectorBlocks keys:
     *   - Plain selector (e.g. ':root', '.hero') → no media
     *   - 'media||selector' (e.g. '(max-width: 767px)||:root') → inside @media
     *
     * @param array $paletteVarsToEmit  cssVar => rawHexValue
     * @param array $selectorBlocks     key => [lines] (plain or 'media||selector')
     * @param array $fontImports        External stylesheet URLs
     * @return string
     */
    private function renderCss(array $paletteVarsToEmit, array $selectorBlocks, array $fontImports = [], array $rawCssBlocks = []): string
    {
        // Separate no-media blocks from @media blocks
        $noMediaBlocks = [];
        $mediaBlocks   = [];  // media => [ selector => [lines] ]

        foreach ($selectorBlocks as $key => $lines) {
            if (str_contains($key, '||')) {
                [$media, $selector] = explode('||', $key, 2);
                $mediaBlocks[$media][$selector] = $lines;
            } else {
                $noMediaBlocks[$key] = $lines;
            }
        }

        // Build :root lines (palette + no-media :root field vars)
        $rootLines = [];

        if (!empty($paletteVarsToEmit)) {
            foreach ($paletteVarsToEmit as $cssVar => $rawValue) {
                $rootLines[] = $this->processPaletteColor($cssVar, $rawValue);
            }
            $rootLines[] = "\n";
        }

        foreach ($noMediaBlocks[':root'] ?? [] as $line) {
            $rootLines[] = $line;
        }

        // Assemble CSS
        $css = '';

        foreach ($fontImports as $url) {
            $css .= "@import url('" . addslashes($url) . "');\n";
        }
        if (!empty($fontImports)) {
            $css .= "\n";
        }

        $css .= ":root {\n" . implode('', $rootLines) . "}\n";

        // No-media non-root blocks
        foreach ($noMediaBlocks as $selector => $lines) {
            if ($selector === ':root') {
                continue;
            }
            $css .= "$selector {\n" . implode('', $lines) . "}\n";
        }

        // @media blocks — each query wraps all its selector blocks
        foreach ($mediaBlocks as $media => $selectors) {
            $inner = '';
            foreach ($selectors as $selector => $lines) {
                $inner .= "$selector {\n" . implode('', $lines) . "}\n";
            }
            $css .= "@media $media {\n$inner}\n";
        }

        // Raw CSS blocks from 'code' fields (no property) — appended verbatim
        foreach ($rawCssBlocks as $id => $rawCss) {
            $css .= "\n/* $id */\n" . trim($rawCss) . "\n";
        }

        return $css;
    }

    /**
     * Generate CSS lines for a single palette color variable.
     *
     * Always emits both the HEX variant and the -rgb variant. The Breeze base
     * CSS defines the HEX variable but NOT the -rgb variant, so omitting it
     * would leave any field referencing var(--color-brand-*-rgb) undefined.
     *
     * @param string $cssVar   CSS variable name (e.g. --color-brand-primary)
     * @param string $rawValue Raw color value from the database
     * @return string Two CSS lines (HEX + RGB)
     */
    private function processPaletteColor(string $cssVar, string $rawValue): string
    {
        // Convert legacy RGB strings to HEX
        if (preg_match('/^\d{1,3},\s*\d{1,3},\s*\d{1,3}$/', $rawValue)) {
            $rawValue = $this->colorPipeline->format($rawValue, 'hex') ?? $rawValue;
        }

        $hexValue = $rawValue;
        $rgbValue = $this->colorPipeline->format($hexValue, 'rgb') ?? '';

        $label = str_replace(self::COLOR_BRAND_PREFIX, '', $cssVar);
        $label = ucwords(str_replace('-', ' ', $label));

        $css  = "    $cssVar: $hexValue;  /* Palette: $label */\n";
        $css .= "    $cssVar-rgb: $rgbValue;  /* Palette: $label (RGB) */\n";

        return $css;
    }

    /**
     * Check if CSS string contains real content (custom CSS variables).
     *
     * Returns false for empty strings and for the empty :root block produced
     * when no theme values are saved.
     */
    public static function hasRealCssContent(string $css): bool
    {
        return !empty($css)
            && $css !== self::EMPTY_CSS_OUTPUT
            && str_contains($css, '--');
    }
}
