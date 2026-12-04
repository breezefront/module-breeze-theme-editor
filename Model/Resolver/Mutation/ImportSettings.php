<?php
declare(strict_types=1);

namespace Swissup\BreezeThemeEditor\Model\Resolver\Mutation;

use Magento\Framework\GraphQl\Config\Element\Field;
use Magento\Framework\GraphQl\Schema\Type\ResolveInfo;
use Magento\Framework\GraphQl\Exception\GraphQlInputException;
use Swissup\BreezeThemeEditor\Model\Service\ImportExportService;
use Swissup\BreezeThemeEditor\Model\Service\ValueService;
use Swissup\BreezeThemeEditor\Model\Provider\StatusProvider;
use Swissup\BreezeThemeEditor\Model\Utility\UserResolver;
use Swissup\BreezeThemeEditor\Model\Utility\ThemeResolver;
use Swissup\BreezeThemeEditor\Model\Data\ScopeFactory;
use Swissup\BreezeThemeEditor\Model\Resolver\AbstractMutationResolver;
use Swissup\BreezeThemeEditor\Api\GraphQL\ValueWriterInterface;
use Swissup\BreezeThemeEditor\Model\StatusCode;

/**
 * Import settings from JSON
 * 
 * ACL: Inherits ::editor_edit from AbstractMutationResolver
 */
class ImportSettings extends AbstractMutationResolver implements ValueWriterInterface
{
    public function __construct(
        private ImportExportService $importExportService,
        private ValueService $valueService,
        private StatusProvider $statusProvider,
        private UserResolver $userResolver,
        private ThemeResolver $themeResolver,
        private ScopeFactory $scopeFactory
    ) {}

    public function resolve(
        Field $field,
        $context,
        ResolveInfo $info,
        ?array $value = null,
        ?array $args = null
    ) {
        $input = $args['input'];

        // Auth
        $userId = $this->userResolver->getCurrentUserId($context);

        $scope = $this->scopeFactory->fromInput($input['scope'] ?? []);
        $themeId = isset($input['themeId'])
            ? (int)$input['themeId']
            : $this->themeResolver->getThemeIdByScope($scope);

        $statusCode = $input['status'] ?? StatusCode::DRAFT;
        $jsonData = $input['jsonData'];
        $overwriteExisting = $input['overwriteExisting'] ?? true;

        try {
            $result = $this->importExportService->import(
                $themeId,
                $scope,
                $statusCode,
                $userId,
                $jsonData,
                $overwriteExisting
            );

            // Load values after import
            $statusId = $this->statusProvider->getStatusId($statusCode);
            $importedRows = $this->valueService->getValuesByTheme($themeId, $scope, $statusId);

            $values = [];
            foreach ($importedRows as $row) {
                $values[] = [
                    'sectionCode' => $row['section_code'],
                    'fieldCode'   => $row['setting_code'],
                    'value'       => $row['value'],
                    'isModified'  => true,
                    'updatedAt'   => $row['updated_at'],
                ];
            }

            return [
                'success'        => true,
                'message'        => __('Successfully imported %1 settings', $result['importedCount']),
                'importedCount'  => $result['importedCount'],
                'skippedCount'   => $result['skippedCount'],
                'errors'         => $result['errors'] ?? [],
                'values'         => $values,
            ];

        } catch (\Exception $e) {
            throw new GraphQlInputException(__('Import failed: %1', $e->getMessage()));
        }
    }
}
