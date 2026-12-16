<?php
declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Model\Service;

use Swissup\BreezeThemeEditor\Api\Data\ValueInterface;
use Swissup\BreezeThemeEditor\Model\Provider\ConfigProvider;
use Swissup\BreezeThemeEditor\Model\Utility\ColorConverter;
use Swissup\BreezeThemeEditor\Model\Utility\CssSafety;
use Swissup\BreezeThemeEditor\Model\Utility\ToggleValues;

class ValidationService
{
    public function __construct(
        private ConfigProvider $configProvider
    ) {}

    /**
     * Validate an array of ValueInterface objects
     *
     * @param int $themeId
     * @param ValueInterface[] $values
     * @return array
     */
    public function validateValues(int $themeId, array $values): array
    {
        $errors = [];

        foreach ($values as $value) {
            $error = $this->validateValue(
                $themeId,
                $value->getSectionCode(),
                $value->getSettingCode(),
                $value->getValue() ?? ''
            );

            if ($error) {
                $errors[] = [
                    'fieldCode' => $value->getSettingCode(),
                    'message' => $error
                ];
            }
        }

        return $errors;
    }

    /**
     * Validate a single value
     */
    public function validateValue(
        int $themeId,
        string $sectionCode,
        string $fieldCode,
        string $value
    ): ? string {
        if (CssSafety::containsMarkup($value)) {
            return "Value of {$sectionCode}.{$fieldCode} must not contain HTML markup";
        }

        $field = $this->configProvider->getField($themeId, $sectionCode, $fieldCode);

        if (!$field) {
            return "Field {$sectionCode}.{$fieldCode} not found in configuration";
        }

        // Check required
        if (($field['required'] ?? false) && trim($value) === '') {
            return "Field {$fieldCode} is required";
        }

        // Validate by type
        $type = $field['type'] ?? 'text';

        switch ($type) {
            case 'color':
                return $this->validateColor($value);
            case 'palette_color':
                return $this->validatePaletteColor($value);
            case 'color_background':
                return $this->validateColorBackground($value);
            case 'number':
            case 'range':
                return $this->validateNumber($value, $field);
            case 'text':
            case 'textarea':
                return $this->validateText($value, $field);
            case 'toggle':
                return $this->validateToggle($value, $field);
            // Add more types as needed
        }

        return null;
    }

    /**
     * A toggle with custom values accepts only those two.
     *
     * @param string $value
     * @param array $field
     * @return string|null
     */
    private function validateToggle(string $value, array $field): ?string
    {
        $values = ToggleValues::fromField($field);
        if ($values === null || in_array($value, $values, true)) {
            return null;
        }

        return 'Value must be one of: ' . implode(', ', $values);
    }

    /**
     * Validate color value.
     *
     * Accepts:
     * - HEX "#rrggbb" or HEX with alpha "#rrggbbaa" (theme defaults use both)
     * - oklch() colors
     * - Palette references, e.g. "--color-brand-primary" (picked from the palette swatches)
     *   or the stored form "var(--color-brand-primary)"
     */
    private function validateColor(string $value): ?string
    {
        if (preg_match('/^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/', $value)
            || ColorConverter::isOklch($value)
            || $this->isCssVariableReference($value)
        ) {
            return null;
        }

        return 'Invalid color format. Expected HEX color (e.g. #FF0000 or #FF000080), oklch() color or palette reference';
    }

    /**
     * Stores upgraded from older versions still hold palette colors as "r, g, b".
     */
    private function validatePaletteColor(string $value): ?string
    {
        if (preg_match('/^\d{1,3},\s*\d{1,3},\s*\d{1,3}$/', $value)) {
            return null;
        }

        return $this->isCssVariableReference($value)
            ? 'A palette color must not reference another variable'
            : $this->validateColor($value);
    }

    private function isCssVariableReference(string $value): bool
    {
        return CssSafety::isValidCssVariableName(preg_replace('/^var\((.+)\)$/', '$1', $value));
    }

    /**
     * Validate a color_background value — solid color or CSS gradient.
     *
     * Accepts:
     * - CSS gradients (linear/radial/conic, optionally repeating) — passed as-is
     * - Palette references (--color-* or var(...)) — resolved downstream
     * - Solid HEX colors — same rule as validateColor()
     */
    private function validateColorBackground(string $value): ?string
    {
        if (preg_match('/^\s*(repeating-)?(linear|radial|conic)-gradient\s*\(/i', $value)) {
            return null;
        }

        if (str_starts_with($value, '--') || str_starts_with($value, 'var(')) {
            return null;
        }

        return $this->validateColor($value);
    }

    /**
     * Validate number value
     */
    private function validateNumber(string $value, array $field): ?string
    {
        if (!is_numeric($value)) {
            return 'Value must be a number';
        }

        $numValue = (float)$value;

        if (isset($field['min']) && $numValue < $field['min']) {
            return "Value must be at least {$field['min']}";
        }

        if (isset($field['max']) && $numValue > $field['max']) {
            return "Value must not exceed {$field['max']}";
        }

        return null;
    }

    /**
     * Validate text value
     */
    private function validateText(string $value, array $field): ?string
    {
        $length = mb_strlen($value);

        if (isset($field['minLength']) && $length < $field['minLength']) {
            return "Text must be at least {$field['minLength']} characters";
        }

        if (isset($field['maxLength']) && $length > $field['maxLength']) {
            return "Text must not exceed {$field['maxLength']} characters";
        }

        // Pattern validation
        if (isset($field['pattern']) && !preg_match($field['pattern'], $value)) {
            $message = $field['validationMessage'] ?? 'Invalid format';
            return $message;
        }

        return null;
    }
}
