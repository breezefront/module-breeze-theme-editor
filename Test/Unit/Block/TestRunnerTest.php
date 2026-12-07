<?php
declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Test\Unit\Block;

use Magento\Framework\App\RequestInterface;
use Magento\Framework\App\State;
use Magento\Framework\View\Element\Template\Context;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use Swissup\BreezeThemeEditor\Block\TestRunner;

class TestRunnerTest extends TestCase
{
    /**
     * @return array<string, array{0: string, 1: string|null, 2: bool}>
     */
    public static function modeProvider(): array
    {
        return [
            'developer with jstest=1'    => [State::MODE_DEVELOPER, '1', true],
            'developer without jstest'   => [State::MODE_DEVELOPER, null, false],
            'production with jstest=1'   => [State::MODE_PRODUCTION, '1', false],
            'default mode with jstest=1' => [State::MODE_DEFAULT, 'true', false],
        ];
    }

    #[DataProvider('modeProvider')]
    public function testRendersTestsOnlyInDeveloperModeWithJstest(string $mode, ?string $jstest, bool $expected): void
    {
        $appState = $this->createMock(State::class);
        $appState->method('getMode')->willReturn($mode);
        $request = $this->createMock(RequestInterface::class);
        $request->method('getParam')->with('jstest')->willReturn($jstest);

        $context = $this->createMock(Context::class);
        $context->method('getAppState')->willReturn($appState);
        $context->method('getRequest')->willReturn($request);

        $this->assertSame($expected, (new TestRunner($context))->shouldRenderTests());
    }
}
