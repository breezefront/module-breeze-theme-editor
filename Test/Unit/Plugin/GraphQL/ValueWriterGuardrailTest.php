<?php
declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Test\Unit\Plugin\GraphQL;

use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use Swissup\BreezeThemeEditor\Api\GraphQL\ValueWriterInterface;

/**
 * A mutation whose input carries `status` writes into that status. Unless its
 * resolver implements ValueWriterInterface, AclAuthorization lets an edit-only
 * admin write straight to PUBLISHED.
 */
class ValueWriterGuardrailTest extends TestCase
{
    #[DataProvider('statusInputResolverProvider')]
    public function testResolverWithStatusInputIsValueWriter(string $mutation, string $class): void
    {
        $this->assertTrue(
            is_subclass_of($class, ValueWriterInterface::class),
            sprintf('%s (resolver of %s) must implement ValueWriterInterface', $class, $mutation)
        );
    }

    public function testFindsAllKnownWriters(): void
    {
        $this->assertGreaterThanOrEqual(6, count(self::statusInputResolverProvider()));
    }

    /**
     * @return array<string, array{0: string, 1: string}>
     */
    public static function statusInputResolverProvider(): array
    {
        $schema = (string)file_get_contents(dirname(__DIR__, 4) . '/etc/schema.graphqls');

        preg_match_all('/^input\s+(\w+)\s*\{([^}]*)\}/m', $schema, $inputs, PREG_SET_ORDER);
        $statusInputs = [];
        foreach ($inputs as [, $name, $body]) {
            if (preg_match('/^\s*status\s*:/m', $body)) {
                $statusInputs[$name] = true;
            }
        }

        preg_match_all(
            '/(\w+)\(\s*input:\s*(\w+)!?\s*\)[^@]*'
            . '(?:@doc\(description:\s*"[^"]*"\)\s*)?@resolver\(class:\s*"([^"]+)"\)/',
            $schema,
            $mutations,
            PREG_SET_ORDER
        );

        $cases = [];
        foreach ($mutations as [, $mutation, $inputType, $class]) {
            if (isset($statusInputs[$inputType])) {
                $cases[$mutation] = [$mutation, stripslashes($class)];
            }
        }

        return $cases;
    }
}
