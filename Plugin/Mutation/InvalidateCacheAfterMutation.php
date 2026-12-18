<?php
declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Plugin\Mutation;

use Magento\Framework\App\CacheInterface;
use Magento\Framework\App\Cache\TypeListInterface;
use Magento\PageCache\Model\Cache\Type as FullPageCache;
use Psr\Log\LoggerInterface;
use Swissup\BreezeThemeEditor\Model\Resolver\Mutation\DiscardPublished;
use Swissup\BreezeThemeEditor\Model\Resolver\Mutation\Publish;
use Swissup\BreezeThemeEditor\Model\Resolver\Mutation\Rollback;
use Swissup\BreezeThemeEditor\Model\Resolver\Mutation\SavePaletteValue;
use Swissup\BreezeThemeEditor\Model\StatusCode;

/**
 * Invalidate cache after successful mutation.
 *
 * - Any mutation:                         invalidates block cache
 * - Changes to published values:          also invalidates Full Page Cache
 *   (Publish, Rollback, SavePaletteValue, DiscardPublished, or input status PUBLISHED)
 *
 * Registered in etc/graphql/di.xml (GraphQL area, not frontend).
 */
class InvalidateCacheAfterMutation
{
    public function __construct(
        private CacheInterface $cache,
        private TypeListInterface $cacheTypeList,
        private LoggerInterface $logger,
        private FullPageCache $fullPageCache
    ) {}

    /**
     * @param object $subject
     * @param mixed $result
     * @param mixed $field
     * @param mixed $context
     * @param mixed $info
     * @param array|null $value
     * @param array|null $args
     * @return mixed
     */
    public function afterResolve(
        object $subject,
        $result,
        $field = null,
        $context = null,
        $info = null,
        ?array $value = null,
        ?array $args = null
    ) {
        if (!$this->isSuccessful($result)) {
            return $result;
        }

        $this->invalidateBlockCache();

        if ($this->changesPublishedValues($subject, $args)) {
            $this->invalidateFpc();
        }

        $this->logger->debug('BTE: cache invalidated', [
            'mutation' => get_class($subject),
        ]);

        return $result;
    }

    private function changesPublishedValues(object $subject, ?array $args): bool
    {
        return $subject instanceof Publish
            || $subject instanceof Rollback
            || $subject instanceof SavePaletteValue
            || $subject instanceof DiscardPublished
            || ($args['input']['status'] ?? null) === StatusCode::PUBLISHED;
    }

    private function isSuccessful($result): bool
    {
        return is_array($result) && isset($result['success']) && (bool)$result['success'];
    }

    private function invalidateBlockCache(): void
    {
        $this->cache->clean(['bte_theme_variables']);
    }

    private function invalidateFpc(): void
    {
        // Clean FPC storage by tag — works for Built-in FPC and Redis.
        // String mode used instead of \Zend_Cache::CLEANING_MODE_MATCHING_ANY_TAG
        // for Magento 2.4.9+ compatibility (Zend_Cache removed).
        $this->fullPageCache->clean('matchingAnyTag', ['bte_theme_variables']);

        // cleanType() flushes the cache type storage and resets the status flag.
        // Unlike invalidate() which only marks it as "invalid" without flushing,
        // cleanType() performs a real flush so frontend pages are immediately stale.
        $this->cacheTypeList->cleanType('full_page');
    }
}
