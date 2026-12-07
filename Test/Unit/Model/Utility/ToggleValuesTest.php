<?php
declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Test\Unit\Model\Utility;

use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use Swissup\BreezeThemeEditor\Model\Utility\ToggleValues;

class ToggleValuesTest extends TestCase
{
    public function testReturnsOffAndOnValues(): void
    {
        $field = ['options' => [['value' => 'none', 'label' => 'Hidden'], ['value' => 'flex', 'label' => 'Visible']]];

        $this->assertSame(['none', 'flex'], ToggleValues::fromField($field));
    }

    /**
     * @return array<string, array{0: array}>
     */
    public static function withoutCustomValuesProvider(): array
    {
        return [
            'no options'          => [['type' => 'toggle']],
            'one option'          => [['options' => [['value' => 'a']]]],
            'three options'       => [['options' => [['value' => 'a'], ['value' => 'b'], ['value' => 'c']]]],
            'option without value' => [['options' => [['label' => 'Off'], ['value' => 'on']]]],
            'same value twice'    => [['options' => [['value' => 'x'], ['value' => 'x']]]],
            'non-scalar value'    => [['options' => [['value' => ['a']], ['value' => 'b']]]],
        ];
    }

    #[DataProvider('withoutCustomValuesProvider')]
    public function testReturnsNullWithoutAValidPair(array $field): void
    {
        $this->assertNull(ToggleValues::fromField($field));
    }

    public function testNumericValuesAreReturnedAsStrings(): void
    {
        $this->assertSame(['0', '100'], ToggleValues::fromField(['options' => [['value' => 0], ['value' => 100]]]));
    }
}
