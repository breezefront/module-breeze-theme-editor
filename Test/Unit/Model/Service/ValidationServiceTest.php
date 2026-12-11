<?php
declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Test\Unit\Model\Service;

use PHPUnit\Framework\TestCase;
use PHPUnit\Framework\MockObject\MockObject;
use Swissup\BreezeThemeEditor\Api\Data\ValueInterface;
use Swissup\BreezeThemeEditor\Model\Provider\ConfigProvider;
use Swissup\BreezeThemeEditor\Model\Service\ValidationService;

class ValidationServiceTest extends TestCase
{
    private ValidationService $service;
    private ConfigProvider|MockObject $configProvider;

    protected function setUp(): void
    {
        $this->configProvider = $this->createMock(ConfigProvider::class);
        $this->service = new ValidationService($this->configProvider);
    }

    // =========================================================================
    // validateValue — field lookup
    // =========================================================================

    public function testReturnsErrorWhenFieldNotFound(): void
    {
        $this->configProvider
            ->method('getField')
            ->with(1, 'colors', 'primary')
            ->willReturn(null);

        $result = $this->service->validateValue(1, 'colors', 'primary', '#FF0000');

        $this->assertSame('Field colors.primary not found in configuration', $result);
    }

    // =========================================================================
    // validateValue — required
    // =========================================================================

    public function testReturnsErrorWhenRequiredFieldIsEmpty(): void
    {
        $this->configProvider
            ->method('getField')
            ->willReturn(['type' => 'text', 'required' => true]);

        $result = $this->service->validateValue(1, 'general', 'title', '');

        $this->assertSame('Field title is required', $result);
    }

    public function testZeroSatisfiesRequiredField(): void
    {
        $this->configProvider->method('getField')->willReturn(['type' => 'number', 'required' => true]);

        $this->assertNull($this->service->validateValue(1, 'layout', 'columns', '0'));
    }

    public function testWhitespaceOnlyFailsRequiredField(): void
    {
        $this->configProvider->method('getField')->willReturn(['type' => 'text', 'required' => true]);

        $this->assertSame('Field title is required', $this->service->validateValue(1, 'general', 'title', '   '));
    }

    /**
     * @return array<string, array{0: string}>
     */
    public static function markupProvider(): array
    {
        return [
            'closing style tag' => ['1px; } </style><script>alert(1)</script>'],
            'html comment'      => ['<!-- x'],
            'image tag'         => ['<img src=x onerror=alert(1)>'],
        ];
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('markupProvider')]
    public function testRejectsMarkupBeforeLookingUpTheField(string $value): void
    {
        $this->configProvider->expects($this->never())->method('getField');

        $this->assertSame(
            'Value of general.title must not contain HTML markup',
            $this->service->validateValue(1, 'general', 'title', $value)
        );
    }

    public function testPassesWhenRequiredFieldHasValue(): void
    {
        $this->configProvider
            ->method('getField')
            ->willReturn(['type' => 'text', 'required' => true]);

        $result = $this->service->validateValue(1, 'general', 'title', 'My Store');

        $this->assertNull($result);
    }

    // =========================================================================
    // validateValue — color
    // =========================================================================

    public function testValidHexColorReturnsNull(): void
    {
        $this->configProvider
            ->method('getField')
            ->willReturn(['type' => 'color']);

        $this->assertNull($this->service->validateValue(1, 'colors', 'bg', '#FF0000'));
        $this->assertNull($this->service->validateValue(1, 'colors', 'bg', '#abcdef'));
    }

    public function testHexColorWithAlphaReturnsNull(): void
    {
        $this->configProvider
            ->method('getField')
            ->willReturn(['type' => 'color']);

        $this->assertNull($this->service->validateValue(1, 'footer', 'text', '#1e1d54a1'));
        $this->assertNull($this->service->validateValue(1, 'layout', 'page-bg', '#ffffff00'));
    }

    public function testColorPaletteRefReturnsNull(): void
    {
        $this->configProvider
            ->method('getField')
            ->willReturn(['type' => 'color']);

        $this->assertNull($this->service->validateValue(1, 'colors', 'border', '--subtle-color'));
        $this->assertNull($this->service->validateValue(1, 'colors', 'bg', '--color-brand-primary'));
    }

    public function testSevenCharHexColorReturnsError(): void
    {
        $this->configProvider
            ->method('getField')
            ->willReturn(['type' => 'color']);

        $this->assertNotNull($this->service->validateValue(1, 'colors', 'bg', '#1e1d54a'));
        $this->assertNotNull($this->service->validateValue(1, 'colors', 'bg', '--bad;color'));
    }

    public function testInvalidColorNameReturnsError(): void
    {
        $this->configProvider
            ->method('getField')
            ->willReturn(['type' => 'color']);

        $result = $this->service->validateValue(1, 'colors', 'bg', 'red');

        $this->assertNotNull($result);
        $this->assertStringContainsString('HEX', $result);
    }

    public function testShortHexColorReturnsError(): void
    {
        // Only 6-char HEX is accepted — #FFF (3-char) is invalid
        $this->configProvider
            ->method('getField')
            ->willReturn(['type' => 'color']);

        $result = $this->service->validateValue(1, 'colors', 'bg', '#FFF');

        $this->assertNotNull($result);
    }

    // =========================================================================
    // validateValue — color_background (solid or gradient)
    // =========================================================================

    public function testColorBackgroundValidSolidHexReturnsNull(): void
    {
        $this->configProvider
            ->method('getField')
            ->willReturn(['type' => 'color_background']);

        $this->assertNull($this->service->validateValue(1, 'footer', 'bg', '#FF0000'));
    }

    public function testColorBackgroundValidLinearGradientReturnsNull(): void
    {
        $this->configProvider
            ->method('getField')
            ->willReturn(['type' => 'color_background']);

        $this->assertNull(
            $this->service->validateValue(1, 'footer', 'bg', 'linear-gradient(135deg, #3485ec 0%, #1fd980 100%)')
        );
    }

    public function testColorBackgroundValidRadialGradientReturnsNull(): void
    {
        $this->configProvider
            ->method('getField')
            ->willReturn(['type' => 'color_background']);

        $this->assertNull(
            $this->service->validateValue(1, 'footer', 'bg', 'radial-gradient(circle, #982ce5 0%, #1d6799 100%)')
        );
    }

    public function testColorBackgroundGradientWithVarStopReturnsNull(): void
    {
        $this->configProvider
            ->method('getField')
            ->willReturn(['type' => 'color_background']);

        $this->assertNull(
            $this->service->validateValue(1, 'footer', 'bg', 'linear-gradient(90deg, var(--color-brand-primary) 0%, #1fd980 100%)')
        );
    }

    public function testColorBackgroundSolidPaletteRefReturnsNull(): void
    {
        $this->configProvider
            ->method('getField')
            ->willReturn(['type' => 'color_background']);

        $this->assertNull($this->service->validateValue(1, 'footer', 'bg', '--color-brand-primary'));
    }

    public function testColorBackgroundInvalidValueReturnsError(): void
    {
        $this->configProvider
            ->method('getField')
            ->willReturn(['type' => 'color_background']);

        $result = $this->service->validateValue(1, 'footer', 'bg', 'not-a-color');

        $this->assertNotNull($result);
        $this->assertStringContainsString('HEX', $result);
    }

    // =========================================================================
    // validateValue — number / range
    // =========================================================================

    public function testNonNumericValueReturnsError(): void
    {
        $this->configProvider
            ->method('getField')
            ->willReturn(['type' => 'number']);

        $result = $this->service->validateValue(1, 'layout', 'columns', 'abc');

        $this->assertSame('Value must be a number', $result);
    }

    public function testNumberBelowMinReturnsError(): void
    {
        $this->configProvider
            ->method('getField')
            ->willReturn(['type' => 'range', 'min' => 5]);

        $result = $this->service->validateValue(1, 'layout', 'columns', '3');

        $this->assertSame('Value must be at least 5', $result);
    }

    public function testNumberAboveMaxReturnsError(): void
    {
        $this->configProvider
            ->method('getField')
            ->willReturn(['type' => 'number', 'max' => 100]);

        $result = $this->service->validateValue(1, 'layout', 'opacity', '150');

        $this->assertSame('Value must not exceed 100', $result);
    }

    public function testValidNumberInRangeReturnsNull(): void
    {
        $this->configProvider
            ->method('getField')
            ->willReturn(['type' => 'range', 'min' => 0, 'max' => 100]);

        $result = $this->service->validateValue(1, 'layout', 'opacity', '50');

        $this->assertNull($result);
    }

    // =========================================================================
    // validateValue — text / textarea
    // =========================================================================

    public function testTextBelowMinLengthReturnsError(): void
    {
        $this->configProvider
            ->method('getField')
            ->willReturn(['type' => 'text', 'minLength' => 5]);

        $result = $this->service->validateValue(1, 'seo', 'title', 'Hi');

        $this->assertSame('Text must be at least 5 characters', $result);
    }

    public function testTextAboveMaxLengthReturnsError(): void
    {
        $this->configProvider
            ->method('getField')
            ->willReturn(['type' => 'textarea', 'maxLength' => 10]);

        $result = $this->service->validateValue(1, 'seo', 'description', 'This is way too long');

        $this->assertSame('Text must not exceed 10 characters', $result);
    }

    public function testTextPatternMismatchReturnsCustomMessage(): void
    {
        $this->configProvider
            ->method('getField')
            ->willReturn([
                'type'              => 'text',
                'pattern'           => '/^\d+$/',
                'validationMessage' => 'Only digits are allowed',
            ]);

        $result = $this->service->validateValue(1, 'general', 'zip', 'abc');

        $this->assertSame('Only digits are allowed', $result);
    }

    public function testTextPatternMismatchReturnsDefaultMessageWhenNoCustomMessage(): void
    {
        $this->configProvider
            ->method('getField')
            ->willReturn([
                'type'    => 'text',
                'pattern' => '/^\d+$/',
            ]);

        $result = $this->service->validateValue(1, 'general', 'zip', 'abc');

        $this->assertSame('Invalid format', $result);
    }

    public function testUnknownTypeReturnsNull(): void
    {
        // Types not in the switch (e.g. 'select') fall through to return null
        $this->configProvider
            ->method('getField')
            ->willReturn(['type' => 'select']);

        $result = $this->service->validateValue(1, 'general', 'theme', 'option_a');

        $this->assertNull($result);
    }

    // =========================================================================
    // validateValues — batch iteration
    // =========================================================================

    public function testReturnsEmptyArrayWhenAllValuesAreValid(): void
    {
        $this->configProvider
            ->method('getField')
            ->willReturn(['type' => 'text']);

        $value1 = $this->createMock(ValueInterface::class);
        $value1->method('getSectionCode')->willReturn('general');
        $value1->method('getSettingCode')->willReturn('title');
        $value1->method('getValue')->willReturn('Hello');

        $value2 = $this->createMock(ValueInterface::class);
        $value2->method('getSectionCode')->willReturn('general');
        $value2->method('getSettingCode')->willReturn('slug');
        $value2->method('getValue')->willReturn('hello');

        $result = $this->service->validateValues(1, [$value1, $value2]);

        $this->assertSame([], $result);
    }

    public function testCollectsOnlyInvalidValues(): void
    {
        $this->configProvider
            ->method('getField')
            ->willReturnCallback(function (int $themeId, string $section, string $field) {
                if ($field === 'primary_color') {
                    return ['type' => 'color'];
                }
                return ['type' => 'text'];
            });

        $value1 = $this->createMock(ValueInterface::class);
        $value1->method('getSectionCode')->willReturn('colors');
        $value1->method('getSettingCode')->willReturn('primary_color');
        $value1->method('getValue')->willReturn('not-a-hex');

        $value2 = $this->createMock(ValueInterface::class);
        $value2->method('getSectionCode')->willReturn('general');
        $value2->method('getSettingCode')->willReturn('title');
        $value2->method('getValue')->willReturn('Valid Title');

        $result = $this->service->validateValues(1, [$value1, $value2]);

        $this->assertCount(1, $result);
        $this->assertSame('primary_color', $result[0]['fieldCode']);
        $this->assertArrayHasKey('message', $result[0]);
    }

    public function testToggleWithCustomValuesAcceptsOnlyThem(): void
    {
        $this->configProvider->method('getField')->willReturn([
            'type' => 'toggle',
            'options' => [['value' => 'none'], ['value' => 'flex']],
        ]);

        $this->assertNull($this->service->validateValue(1, 'header', 'visibility', 'none'));
        $this->assertNull($this->service->validateValue(1, 'header', 'visibility', 'flex'));
        $this->assertSame(
            'Value must be one of: none, flex',
            $this->service->validateValue(1, 'header', 'visibility', '1')
        );
    }

    public function testPlainToggleIsNotRestricted(): void
    {
        $this->configProvider->method('getField')->willReturn(['type' => 'toggle']);

        $this->assertNull($this->service->validateValue(1, 'header', 'sticky', '1'));
        $this->assertNull($this->service->validateValue(1, 'header', 'sticky', ''));
    }
}
