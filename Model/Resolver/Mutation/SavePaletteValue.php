<?php
declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Model\Resolver\Mutation;

use Magento\Framework\GraphQl\Config\Element\Field;
use Magento\Framework\GraphQl\Schema\Type\ResolveInfo;
use Psr\Log\LoggerInterface;
use Swissup\BreezeThemeEditor\Api\Data\ValueInterface;
use Swissup\BreezeThemeEditor\Api\ValueRepositoryInterface;
use Swissup\BreezeThemeEditor\Model\Config\PaletteResolver;
use Swissup\BreezeThemeEditor\Model\Utility\ThemeResolver;
use Swissup\BreezeThemeEditor\Model\Utility\UserResolver;
use Swissup\BreezeThemeEditor\Model\Utility\ColorConverter;
use Swissup\BreezeThemeEditor\Model\Data\ScopeFactory;
use Swissup\BreezeThemeEditor\Model\Provider\StatusProvider;
use Swissup\BreezeThemeEditor\Model\Resolver\AbstractMutationResolver;
use Swissup\BreezeThemeEditor\Model\StatusCode;
use Swissup\BreezeThemeEditor\Model\Utility\CssSafety;

/**
 * Save palette color value mutation
 * Saves palette color to section "_palette" and returns number of affected fields
 * 
 * ACL: Inherits ::editor_edit from AbstractMutationResolver
 */
class SavePaletteValue extends AbstractMutationResolver
{
    public function __construct(
        private ValueRepositoryInterface $valueRepository,
        private PaletteResolver $paletteResolver,
        private ThemeResolver $themeResolver,
        private UserResolver $userResolver,
        private ScopeFactory $scopeFactory,
        private StatusProvider $statusProvider,
        private LoggerInterface $logger
    ) {}

    /**
     * Palette changes are written straight to the published state, so they need the publish permission.
     */
    public function getAclResource(): string
    {
        return 'Swissup_BreezeThemeEditor::editor_publish';
    }

    public function resolve(
        Field $field,
        $context,
        ResolveInfo $info,
        ?array $value = null,
        ?array $args = null
    ) {
        $input = $args['input'];

        $scope = $this->scopeFactory->fromInput($input['scope'] ?? []);
        $themeId = isset($input['themeId'])
            ? (int)$input['themeId']
            : $this->themeResolver->getThemeIdByScope($scope);

        $cssVar = $input['property'];
        $colorValue = $input['value'];

        // Validate CSS variable name
        if (!str_starts_with($cssVar, '--color-') || !CssSafety::isValidCssVariableName($cssVar)) {
            return [
                'success' => false,
                'message' => __('Invalid CSS variable name. Must start with "--color-" and contain only letters, digits, "-" and "_"'),
                'affectedFields' => 0,
                'values' => []
            ];
        }

        // Validate and normalize color value
        // Primary format: HEX (e.g., "#1979c3" or "1979c3")
        // Legacy format: RGB (e.g., "25, 121, 195") - auto-converted to HEX
        $hexValue = $this->normalizeColorValue($colorValue);
        
        if (!$hexValue) {
            return [
                'success' => false,
                'message' => __('Invalid color format. Expected HEX (e.g., "#1979c3" or "#1979c380"), RGB (e.g., "25, 121, 195") or oklch() color'),
                'affectedFields' => 0,
                'values' => []
            ];
        }

        // Get current user ID for storing the palette value
        $userId = $this->userResolver->getCurrentUserId($context);

        // Save palette value to database using saveMultiple (handles INSERT or UPDATE automatically)
        // Section: "_palette", Setting: CSS variable name (e.g., "--color-brand-primary")
        // Note: saveMultiple() uses insertOnDuplicate(), so it will UPDATE if record exists
        /** @var ValueInterface $valueModel */
        $valueModel = $this->valueRepository->create();
        $valueModel->setThemeId($themeId);
        $valueModel->setScope($scope->getType());
        $valueModel->setStoreId($scope->getScopeId());
        $valueModel->setStatusId($this->statusProvider->getStatusId(StatusCode::PUBLISHED)); // palette changes are always published
        $valueModel->setSectionCode('_palette');
        $valueModel->setSettingCode($cssVar);
        $valueModel->setValue($hexValue);
        $valueModel->setUserId($userId); // Use current user ID

        try {
            // Use saveMultiple() which uses insertOnDuplicate() - handles both INSERT and UPDATE
            $this->valueRepository->saveMultiple([$valueModel]);
        } catch (\Exception $e) {
            $this->logger->error('[BTE] Failed to save palette value: ' . $e->getMessage());

            return [
                'success' => false,
                'message' => __('Failed to save palette value.'),
                'affectedFields' => 0,
                'values' => []
            ];
        }

        // Count affected fields
        $affectedFields = $this->paletteResolver->getFieldsUsingColor($cssVar, $themeId);
        $affectedCount = count($affectedFields);

        return [
            'success' => true,
            'message' => __('Palette color saved successfully'),
            'affectedFields' => $affectedCount,
            'values' => []
        ];
    }

    /**
     * Normalize color value to HEX format
     * 
     * Accepts:
     * - HEX format: "#1979c3" or "1979c3" → "#1979c3"
     * - HEX format with alpha: "#1979c380" → "#1979c380"
     * - RGB format: "25, 121, 195" → "#1979c3" (auto-converted for backward compatibility)
     * - oklch() format: "oklch(53% 0.15 150)" → kept as-is (exact CSS color)
     *
     * @param string $value Color value from input
     * @return string|null Normalized HEX color, oklch() color or null if invalid
     */
    private function normalizeColorValue(string $value): ?string
    {
        $value = trim($value);
        
        // Check if HEX format (primary format)
        if (ColorConverter::isHex($value)) {
            // Use ColorConverter to normalize HEX
            return ColorConverter::normalizeHex($value);
        }
        
        // Check if legacy RGB format (for backward compatibility)
        if (preg_match('/^\d{1,3},\s*\d{1,3},\s*\d{1,3}$/', $value)) {
            // Convert RGB to HEX using ColorConverter
            return ColorConverter::rgbToHex($value);
        }

        if (ColorConverter::isOklch($value)) {
            return $value;
        }

        return null;
    }
}
