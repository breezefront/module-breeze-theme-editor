<?php
declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Model\Utility;

/**
 * Custom values of a toggle field: options[0] is stored when off, options[1] when on.
 */
class ToggleValues
{
    /**
     * [off, on] values, or null when the field does not define exactly two options.
     *
     * @param array $field
     * @return array{0: string, 1: string}|null
     */
    public static function fromField(array $field): ?array
    {
        $options = $field['options'] ?? null;
        if (!is_array($options) || count($options) !== 2) {
            return null;
        }

        $values = [];
        foreach (array_values($options) as $option) {
            if (!is_array($option) || !isset($option['value']) || !is_scalar($option['value'])) {
                return null;
            }
            $values[] = (string)$option['value'];
        }

        return $values[0] === $values[1] ? null : [$values[0], $values[1]];
    }
}
