<?php
declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Model\Provider;

use Magento\Framework\Exception\LocalizedException;
use Magento\Framework\Serialize\SerializerInterface;
use Magento\Theme\Model\ResourceModel\Theme\CollectionFactory as ThemeCollectionFactory;
use Magento\Framework\Component\ComponentRegistrar;
use Swissup\BreezeThemeEditor\Model\Utility\ThemeResolver;

class ConfigProvider
{
    private const CONFIG_FILE = 'etc/theme_editor/settings.json';
    private array $configCache = [];

    public function __construct(
        private SerializerInterface $serializer,
        private ThemeCollectionFactory $themeCollectionFactory,
        private ComponentRegistrar $componentRegistrar,
        private ThemeResolver $themeResolver
    ) {}

    /**
     * Get config with inheritance (merge with parent themes)
     */
    public function getConfigurationWithInheritance(int $themeId): array
    {
        $cacheKey = 'inherited_' . $themeId;
        if (isset($this->configCache[$cacheKey])) {
            return $this->configCache[$cacheKey];
        }

        // If the theme explicitly opts out of parent inheritance, return only its own config
        try {
            $ownConfig = $this->getConfiguration($themeId);
            if (($ownConfig['inheritParent'] ?? true) === false) {
                $this->configCache[$cacheKey] = $ownConfig;
                return $ownConfig;
            }
        } catch (\Exception $e) {
            // No settings.json for this theme — proceed with normal inheritance
        }

        $hierarchy = $this->themeResolver->getThemeHierarchy($themeId);
        $mergedConfig = [
            'version' => '1.0',
            'sections' => [],
            'presets' => [],
            'metadata' => [],
        ];
        foreach (array_reverse($hierarchy) as $themeInfo) {
            try {
                $themeConfig = $this->getConfiguration($themeInfo['theme_id']);
                $mergedConfig = $this->deepMerge($mergedConfig, $themeConfig);
            } catch (\Exception $e) {
                continue;
            }
        }
        $this->configCache[$cacheKey] = $mergedConfig;
        return $mergedConfig;
    }

    /**
     * Deep merge two configs
     */
    private function deepMerge(array $base, array $override): array
    {
        foreach ($override as $key => $value) {
            if (is_array($value) && isset($base[$key]) && is_array($base[$key])) {
                if ($key === 'sections') {
                    $base[$key] = $this->mergeSections($base[$key], $value);
                } else {
                    $base[$key] = $this->deepMerge($base[$key], $value);
                }
            } else {
                $base[$key] = $value;
            }
        }
        return $base;
    }

    /**
     * Merge sections by their ID
     */
    private function mergeSections(array $baseSections, array $overrideSections): array
    {
        return $this->mergeById($baseSections, $overrideSections, function (array &$base, array $override): void {
            if (isset($override['settings'])) {
                $base['settings'] = $this->mergeSettings(
                    $base['settings'] ?? [],
                    $override['settings']
                );
            }
            foreach (['name', 'description', 'icon', 'order', 'selector'] as $field) {
                if (isset($override[$field])) {
                    $base[$field] = $override[$field];
                }
            }
        });
    }

    /**
     * Merge settings by their ID
     */
    private function mergeSettings(array $baseSettings, array $overrideSettings): array
    {
        return $this->mergeById($baseSettings, $overrideSettings, function (array &$base, array $override): void {
            $base = array_merge($base, $override);
        });
    }

    /**
     * Generic merge-by-id: iterate $override items, match by 'id' against $base.
     *
     * For each override item:
     *   - 'disable' flag set → remove matched base item
     *   - matched              → call $onMatch(&$baseItem, $overrideItem)
     *   - not found            → append override item
     *
     * @param callable(array &$baseItem, array $overrideItem): void $onMatch
     */
    private function mergeById(array $base, array $override, callable $onMatch): array
    {
        $merged = $base;
        foreach ($override as $overrideItem) {
            // Ref entries have no 'id' — always append, never merge by id
            if (isset($overrideItem['ref']) && !isset($overrideItem['id'])) {
                $merged[] = $overrideItem;
                continue;
            }

            $found = false;
            foreach ($merged as $idx => &$baseItem) {
                if ($baseItem['id'] === $overrideItem['id']) {
                    if (!empty($overrideItem['disable'])) {
                        unset($merged[$idx]);
                    } else {
                        $onMatch($baseItem, $overrideItem);
                    }
                    $found = true;
                    break;
                }
            }
            unset($baseItem);
            if (!$found && empty($overrideItem['disable'])) {
                $merged[] = $overrideItem;
            }
        }
        return array_values($merged);
    }

    /**
     * Get full theme configuration (without inheritance)
     */
    public function getConfiguration(int $themeId): array
    {
        if (isset($this->configCache[$themeId])) {
            return $this->configCache[$themeId];
        }
        $theme = $this->getTheme($themeId);
        $config = $this->loadConfigFile($theme);
        if (!isset($config['metadata'])) {
            $config['metadata'] = $this->buildMetadata($theme);
        }
        $this->configCache[$themeId] = $config;
        return $config;
    }

    /**
     * Build metadata for theme
     */
    private function buildMetadata($theme): array
    {
        return [
            'themeId' => (int)$theme->getId(),
            'themeName' => $theme->getThemeTitle(),
            'themeCode' => $theme->getCode(),
            'themePath' => $theme->getThemePath(),
            'parentId' => $theme->getParentId() ? (int)$theme->getParentId() : null,
        ];
    }

    /**
     * Get metadata
     *
     * First try from settings.json (supports custom fields from theme developer),
     * fallback to basic metadata from theme object if file is absent.
     */
    public function getMetadata(int $themeId): array
    {
        try {
            $config = $this->getConfiguration($themeId);
            return $config['metadata'] ?? [];
        } catch (\Exception $e) {
            // Fallback: collect metadata from theme object without settings.json
            try {
                $theme = $this->getTheme($themeId);
                return $this->buildMetadata($theme);
            } catch (\Exception $e) {
                return [];
            }
        }
    }

    /**
     * Get a specific field, looking through the whole theme chain.
     */
    public function getField(int $themeId, string $sectionCode, string $fieldCode): ?array
    {
        $config = $this->getConfigurationWithInheritance($themeId);
        if ($sectionCode === '_palette') {
            return $this->findPaletteColor($config['palettes'] ?? [], $fieldCode);
        }
        if ($sectionCode === '_font_palette') {
            return $this->findFontRole($config['font_palettes'] ?? [], $fieldCode);
        }
        foreach ($config['sections'] ?? [] as $section) {
            if (($section['id'] ?? null) === $sectionCode) {
                foreach ($section['settings'] ?? [] as $setting) {
                    if (($setting['id'] ?? null) === $fieldCode) {
                        return $setting;
                    }
                }
                return null;
            }
        }
        return null;
    }

    /**
     * Palette colors are saved under '_palette' with the CSS variable name as the field code.
     */
    private function findPaletteColor(array $palettes, string $fieldCode): ?array
    {
        foreach ($palettes as $palette) {
            foreach ($palette['groups'] ?? [] as $group) {
                foreach ($group['colors'] ?? [] as $color) {
                    if (($color['property'] ?? null) === $fieldCode) {
                        return ['type' => 'palette_color'] + $color;
                    }
                }
            }
        }
        return null;
    }

    /**
     * Font roles are saved under '_font_palette' with the CSS variable name, minus its leading dashes.
     */
    private function findFontRole(array $fontPalettes, string $fieldCode): ?array
    {
        foreach ($fontPalettes as $palette) {
            foreach ($palette['fonts'] ?? [] as $role) {
                if (isset($role['property']) && ltrim($role['property'], '-') === $fieldCode) {
                    return ['type' => 'font_picker'] + $role;
                }
            }
        }
        return null;
    }

    /**
     * Get default value for a field
     */
    public function getFieldDefault(int $themeId, string $sectionCode, string $fieldCode)
    {
        $field = $this->getField($themeId, $sectionCode, $fieldCode);
        return $field['default'] ?? null;
    }

    /**
     * Get all default values
     *
     * Uses getConfigurationWithInheritance() to correctly return
     * defaults from the entire theme chain, even if the active theme has no settings.json.
     */
    public function getAllDefaults(int $themeId): array
    {
        $config = $this->getConfigurationWithInheritance($themeId);
        $defaults = [];
        foreach ($config['sections'] ?? [] as $section) {
            foreach ($section['settings'] ?? [] as $setting) {
                // Ref entries have no own default — they resolve to the original setting's key
                if (isset($setting['ref'])) {
                    continue;
                }
                if (isset($setting['default'])) {
                    $defaults[$section['id'] . '.' . $setting['id']] = $setting['default'];
                }
            }
        }
        // Add defaults for font palette roles from font_palettes.fonts[]
        // so that _font_palette.<fieldCode> keys resolve correctly.
        foreach ($config['font_palettes'] ?? [] as $palette) {
            foreach ($palette['fonts'] ?? [] as $role) {
                $fieldCode = ltrim($role['property'] ?? '', '-');
                if ($fieldCode !== '' && isset($role['default'])) {
                    $defaults['_font_palette.' . $fieldCode] = $role['default'];
                }
            }
        }
        return $defaults;
    }

    /**
     * Build a map of themeId => true for all themes that have a settings.json.
     * Loads the full theme collection once; caller should memoize the result.
     *
     * @return array<int, true>
     */
    public function getThemeIdsWithConfigFile(): array
    {
        $result = [];
        foreach ($this->themeCollectionFactory->create() as $theme) {
            if ($this->findConfigFile($theme) !== null) {
                $result[(int)$theme->getId()] = true;
            }
        }
        return $result;
    }

    /**
     * Get theme object
     */
    private function getTheme(int $themeId)
    {
        $themeCollection = $this->themeCollectionFactory->create();
        $theme = $themeCollection->getItemById($themeId);
        if (!$theme || !$theme->getId()) {
            throw new LocalizedException(__('Theme with ID %1 not found', $themeId));
        }
        return $theme;
    }

    /**
     * Load config file
     */
    private function loadConfigFile($theme): array
    {
        $configPath = $this->findConfigFile($theme);
        if (!$configPath) {
            throw new LocalizedException(
                __('Theme editor configuration file not found for theme: %1', $theme->getThemeTitle())
            );
        }
        try {
            $content = file_get_contents($configPath);
            $config = $this->serializer->unserialize($content);
            $this->validateConfig($config);
            return $config;
        } catch (\Exception $e) {
            throw new LocalizedException(
                __('Error reading theme configuration: %1', $e->getMessage())
            );
        }
    }

    /**
     * Find config file in possible locations
     */
    private function findConfigFile($theme): ?string
    {
        $themePath = $theme->getFullPath();
        $appDesignPath = (defined('BP') ? \BP : '') . '/app/design/' . $themePath . '/' . self::CONFIG_FILE;
        if (file_exists($appDesignPath)) {
            return $appDesignPath;
        }
        $parts = explode('/', $themePath);
        if (count($parts) >= 2) {
            $area = $parts[0];
            $themeCode = implode('/', array_slice($parts, 1));
            $themePath = $this->componentRegistrar->getPath(
                ComponentRegistrar::THEME,
                $area . '/' . $themeCode
            );
            if ($themePath) {
                $composerPath = $themePath . '/' . self::CONFIG_FILE;
                if (file_exists($composerPath)) {
                    return $composerPath;
                }
            }
        }
        return null;
    }

    /**
     * Validate configuration
     */
    private function validateConfig(array $config): void
    {
        if (!isset($config['version'])) {
            throw new LocalizedException(__('Missing "version" in theme configuration'));
        }
        if (!isset($config['sections']) || !is_array($config['sections'])) {
            throw new LocalizedException(__('Missing or invalid "sections" in theme configuration'));
        }
    }
}
