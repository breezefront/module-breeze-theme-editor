<?php
declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Api\GraphQL;

/**
 * Mutation that writes values into the status given in `input.status`.
 *
 * AclAuthorization requires the publish permission when that status is PUBLISHED.
 */
interface ValueWriterInterface extends ResolverInterface
{
}
