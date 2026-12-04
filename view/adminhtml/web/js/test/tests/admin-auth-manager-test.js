/**
 * Admin Auth Manager Test Suite
 * 
 * Tests for admin-specific authentication with Bearer tokens
 */
define([
    'jquery',
    'Swissup_BreezeThemeEditor/js/test/test-framework',
    'Swissup_BreezeThemeEditor/js/graphql/client',
    'Swissup_BreezeThemeEditor/js/editor/utils/core/config-manager',
    'Swissup_BreezeThemeEditor/js/editor/utils/browser/storage-helper'
], function($, TestFramework, GraphQLClient, ConfigManager, StorageHelper) {
    'use strict';
    
    return TestFramework.suite('Admin Auth Manager', {
        /**
         * Test 1: Verify Bearer token is in config, not in browser storage
         */
        'should have Bearer token in config only': function() {
            var token = ConfigManager.get().token;
            this.assertNotNull(token, 'Bearer token should exist in config');
            this.assertTrue(token.length > 0, 'Token should not be empty');
            this.assertNull(
                StorageHelper.getGlobalItem('admin_token'),
                'Bearer token must not be persisted in localStorage'
            );

            console.log('✅ Bearer token found in config');
        },
        
        /**
         * Test 2: Verify ConfigManager has admin config
         */
        'should have admin config available': function() {
            var config = ConfigManager.get();
            this.assertNotNull(config, 'ConfigManager should have config');
            this.assertNotNull(config.graphqlEndpoint, 'GraphQL endpoint should be configured');
            
            console.log('✅ GraphQL endpoint:', config.graphqlEndpoint);
        },
        
        /**
         * Test 3: Verify GraphQL client can add Bearer token to headers
         */
        'GraphQL client should use Bearer token in headers': function() {
            var headers = GraphQLClient._getHeaders();
            // The header carrying the token is configurable — sites behind HTTP
            // Basic Auth move it off Authorization. Ask ConfigManager which one.
            var authHeader = ConfigManager.getAuthHeader();

            this.assertNotNull(headers, 'Headers should exist');
            this.assertNotNull(headers[authHeader], authHeader + ' header should exist');
            this.assertStringContains(
                headers[authHeader],
                'Bearer',
                authHeader + ' header should use Bearer scheme'
            );

            console.log('✅ ' + authHeader + ' header:', headers[authHeader].substring(0, 30) + '...');
        },
        
        /**
         * Test 4: Mock system should intercept GraphQL requests
         */
        'should intercept GraphQL requests with mock': function(done) {
            this.enableMocks();
            
            // Register mock
            this.mockOperation('TestQuery', {}, {
                testField: 'mock-success'
            });
            
            // Execute query
            GraphQLClient.execute(
                'query TestQuery { testField }',
                {},
                'TestQuery'
            ).done(function(response) {
                try {
                    this.assertNotNull(response, 'Response should not be null');
                    this.assertEquals(response.testField, 'mock-success', 'Should return mocked data');
                    
                    this.clearMocks();
                    console.log('✅ Mock interception successful');
                    done();
                } catch (e) {
                    this.clearMocks();
                    done(e);
                }
            }.bind(this)).fail(function(error) {
                this.clearMocks();
                done(new Error('GraphQL request failed: ' + error.message));
            }.bind(this));
        },
        
        /**
         * Test 5: Mock system should handle errors
         */
        'should handle mocked GraphQL errors': function(done) {
            this.enableMocks();
            
            // Register mock error
            this.mockOperation('ErrorQuery', {}, {
                _mockError: {
                    message: 'Test error message',
                    graphqlErrors: [{
                        message: 'Test error message',
                        extensions: { category: 'test' }
                    }],
                    extensions: { category: 'test' }
                }
            });
            
            // Execute query that should fail
            GraphQLClient.execute(
                'query ErrorQuery { errorField }',
                {},
                'ErrorQuery'
            ).done(function() {
                this.clearMocks();
                done(new Error('Should have failed with error'));
            }.bind(this)).fail(function(error) {
                try {
                    this.assertNotNull(error, 'Error should not be null');
                    this.assertStringContains(error.message, 'Test error message', 'Should return mock error message');
                    
                    this.clearMocks();
                    console.log('✅ Mock error handling successful');
                    done();
                } catch (e) {
                    this.clearMocks();
                    done(e);
                }
            }.bind(this));
        },
        
        /**
         * Test 6: GraphQL client reads the token from config
         */
        'should read token from config': function() {
            this.assertEquals(
                GraphQLClient._getToken(),
                ConfigManager.get().token,
                'Client token should match config token'
            );
            console.log('✅ Token read from config');
        },
        
        /**
         * Test 7: Verify Store header is included
         */
        'should include Store header in requests': function() {
            var headers = GraphQLClient._getHeaders();
            var config = ConfigManager.get();
            
            if (config && config.storeCode) {
                this.assertNotNull(headers['Store'], 'Store header should exist when storeCode is configured');
                this.assertEquals(headers['Store'], config.storeCode, 'Store header should match config');
                console.log('✅ Store header:', headers['Store']);
            } else {
                console.log('⚠️ No storeCode in config, skipping Store header test');
            }
        },
        
        /**
         * Test 8: Verify Content-Type header
         */
        'should include correct Content-Type header': function() {
            var headers = GraphQLClient._getHeaders();
            
            this.assertNotNull(headers['Content-Type'], 'Content-Type header should exist');
            this.assertEquals(headers['Content-Type'], 'application/json', 'Content-Type should be application/json');
            console.log('✅ Content-Type header verified');
        }
    });
});
