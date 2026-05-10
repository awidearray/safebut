// Production Integration Test Suite
// Tests all production services and features

const axios = require('axios');
const io = require('socket.io-client');
const FormData = require('form-data');

const BASE_URL = process.env.TEST_URL || 'http://localhost:3000';
const API_URL = `${BASE_URL}/api`;

// Test configuration
const TEST_CONFIG = {
    timeout: 30000,
    verbose: true
};

// Test data
const testUser = {
    email: `test_${Date.now()}@safematernity.com`,
    password: 'TestPass123!@#',
    name: 'Integration Test User',
    pregnancyWeek: 20
};

let authToken = null;
let userId = null;
let sessionCookie = null;

// Helper functions
const log = (message, data = null) => {
    if (TEST_CONFIG.verbose) {
        console.log(`[TEST] ${message}`);
        if (data) console.log(JSON.stringify(data, null, 2));
    }
};

const makeRequest = async (method, endpoint, data = null, headers = {}) => {
    try {
        const config = {
            method,
            url: `${API_URL}${endpoint}`,
            headers: {
                'Content-Type': 'application/json',
                ...headers
            },
            validateStatus: () => true // Accept all status codes
        };

        if (authToken) {
            config.headers['Authorization'] = `Bearer ${authToken}`;
        }

        if (sessionCookie) {
            config.headers['Cookie'] = sessionCookie;
        }

        if (data) {
            config.data = data;
        }

        const response = await axios(config);
        return response;
    } catch (error) {
        log(`Request error: ${error.message}`);
        throw error;
    }
};

// Test Suites
const testSuites = {
    // 1. Server Health & Basic Functionality
    async testServerHealth() {
        log('\n=== Testing Server Health ===');
        
        const tests = [
            {
                name: 'Health endpoint',
                test: async () => {
                    const response = await axios.get(`${BASE_URL}/health`);
                    return response.status === 200 && response.data.status === 'healthy';
                }
            },
            {
                name: 'Static files serving',
                test: async () => {
                    const response = await axios.get(`${BASE_URL}/`);
                    return response.status === 200;
                }
            },
            {
                name: 'API base endpoint',
                test: async () => {
                    const response = await makeRequest('GET', '/');
                    return response.status === 200;
                }
            }
        ];

        return await runTests(tests);
    },

    // 2. Authentication & Session Management
    async testAuthentication() {
        log('\n=== Testing Authentication ===');
        
        const tests = [
            {
                name: 'User registration',
                test: async () => {
                    const response = await makeRequest('POST', '/auth/register', testUser);
                    if (response.status === 201 && response.data.token) {
                        authToken = response.data.token;
                        userId = response.data.user.id;
                        
                        // Extract session cookie
                        const cookies = response.headers['set-cookie'];
                        if (cookies) {
                            sessionCookie = cookies.find(c => c.includes('connect.sid'));
                        }
                        
                        return true;
                    }
                    return false;
                }
            },
            {
                name: 'User login',
                test: async () => {
                    const response = await makeRequest('POST', '/auth/login', {
                        email: testUser.email,
                        password: testUser.password
                    });
                    return response.status === 200 && response.data.token;
                }
            },
            {
                name: 'Token validation',
                test: async () => {
                    const response = await makeRequest('GET', '/auth/verify');
                    return response.status === 200 && response.data.valid === true;
                }
            },
            {
                name: 'Session persistence',
                test: async () => {
                    // Make request with session cookie only (no token)
                    const response = await axios.get(`${API_URL}/profile`, {
                        headers: { 'Cookie': sessionCookie }
                    });
                    return response.status === 200;
                }
            },
            {
                name: 'Logout',
                test: async () => {
                    const response = await makeRequest('POST', '/auth/logout');
                    return response.status === 200;
                }
            }
        ];

        return await runTests(tests);
    },

    // 3. Rate Limiting
    async testRateLimiting() {
        log('\n=== Testing Rate Limiting ===');
        
        const tests = [
            {
                name: 'API rate limiting',
                test: async () => {
                    // Make 70 requests quickly (limit is 60/minute)
                    const promises = [];
                    for (let i = 0; i < 70; i++) {
                        promises.push(makeRequest('GET', '/health'));
                    }
                    
                    const results = await Promise.all(promises);
                    const rateLimited = results.some(r => r.status === 429);
                    return rateLimited;
                }
            },
            {
                name: 'Auth rate limiting',
                test: async () => {
                    // Make 10 failed login attempts (limit is 5/15min)
                    const promises = [];
                    for (let i = 0; i < 10; i++) {
                        promises.push(makeRequest('POST', '/auth/login', {
                            email: 'wrong@email.com',
                            password: 'wrong'
                        }));
                    }
                    
                    const results = await Promise.all(promises);
                    const rateLimited = results.some(r => r.status === 429);
                    return rateLimited;
                }
            }
        ];

        return await runTests(tests);
    },

    // 4. Core Features
    async testCoreFeatures() {
        log('\n=== Testing Core Features ===');
        
        // Re-login for fresh token
        const loginRes = await makeRequest('POST', '/auth/login', {
            email: testUser.email,
            password: testUser.password
        });
        authToken = loginRes.data.token;
        
        const tests = [
            {
                name: 'Pregnancy profile creation',
                test: async () => {
                    const response = await makeRequest('POST', '/pregnancy/profile', {
                        dueDate: '2025-12-01',
                        currentWeek: 20,
                        babyName: 'Test Baby',
                        complications: []
                    });
                    return response.status === 201;
                }
            },
            {
                name: 'Food safety check',
                test: async () => {
                    const response = await makeRequest('POST', '/safety/check-food', {
                        item: 'soft cheese'
                    });
                    return response.status === 200 && response.data.result;
                }
            },
            {
                name: 'Medication safety check',
                test: async () => {
                    const response = await makeRequest('POST', '/safety/check-medication', {
                        item: 'tylenol'
                    });
                    return response.status === 200 && response.data.result;
                }
            },
            {
                name: 'Activity safety check',
                test: async () => {
                    const response = await makeRequest('POST', '/safety/check-activity', {
                        item: 'yoga'
                    });
                    return response.status === 200 && response.data.result;
                }
            },
            {
                name: 'Safety history retrieval',
                test: async () => {
                    const response = await makeRequest('GET', '/safety/history');
                    return response.status === 200 && Array.isArray(response.data);
                }
            }
        ];

        return await runTests(tests);
    },

    // 5. WebSocket (Baby Monitor)
    async testWebSocket() {
        log('\n=== Testing WebSocket (Baby Monitor) ===');
        
        const results = [];
        
        try {
            const socket = io(BASE_URL, {
                transports: ['websocket'],
                auth: {
                    token: authToken
                }
            });

            await new Promise((resolve, reject) => {
                let testsCompleted = 0;
                const totalTests = 3;

                socket.on('connect', () => {
                    results.push({ name: 'WebSocket connection', passed: true });
                    
                    // Authenticate
                    socket.emit('authenticate', {
                        userId: userId,
                        token: authToken
                    });
                });

                socket.on('authenticated', (data) => {
                    results.push({ name: 'WebSocket authentication', passed: true });
                    
                    // Start monitoring
                    socket.emit('monitor:start', {
                        babyId: 'test-baby-123',
                        settings: {
                            audioEnabled: true,
                            videoEnabled: false,
                            motionAlerts: true,
                            soundAlerts: true
                        }
                    });
                });

                socket.on('monitor:started', (data) => {
                    results.push({ name: 'Baby monitor start', passed: true });
                    
                    // Send sensor data
                    socket.emit('sensor:data', {
                        type: 'sound',
                        value: 45,
                        timestamp: Date.now()
                    });
                });

                socket.on('monitor:update', (data) => {
                    results.push({ name: 'Monitor data update', passed: true });
                    
                    // Stop monitoring
                    socket.emit('monitor:stop');
                });

                socket.on('monitor:stopped', () => {
                    results.push({ name: 'Baby monitor stop', passed: true });
                    socket.disconnect();
                    resolve();
                });

                socket.on('error', (error) => {
                    results.push({ name: 'WebSocket error', passed: false, error: error.message });
                    reject(error);
                });

                // Timeout after 5 seconds
                setTimeout(() => {
                    socket.disconnect();
                    resolve();
                }, 5000);
            });
        } catch (error) {
            results.push({ name: 'WebSocket test', passed: false, error: error.message });
        }

        return results;
    },

    // 6. Payment Integration (Stripe)
    async testPayments() {
        log('\n=== Testing Payment Integration ===');
        
        const tests = [
            {
                name: 'Create checkout session',
                test: async () => {
                    const response = await makeRequest('POST', '/payments/create-checkout', {
                        priceType: 'monthly'
                    });
                    return response.status === 200 && response.data.sessionId;
                }
            },
            {
                name: 'Create payment intent',
                test: async () => {
                    const response = await makeRequest('POST', '/payments/create-intent', {
                        amount: 9.99
                    });
                    return response.status === 200 && response.data.clientSecret;
                }
            },
            {
                name: 'Get subscription plans',
                test: async () => {
                    const response = await makeRequest('GET', '/payments/plans');
                    return response.status === 200 && Array.isArray(response.data);
                }
            },
            {
                name: 'Webhook endpoint exists',
                test: async () => {
                    // Stripe webhooks should return 400 without proper signature
                    const response = await makeRequest('POST', '/payments/webhook', {
                        type: 'test'
                    });
                    return response.status === 400 || response.status === 401;
                }
            }
        ];

        return await runTests(tests);
    },

    // 7. Email Service
    async testEmailService() {
        log('\n=== Testing Email Service ===');
        
        const tests = [
            {
                name: 'Password reset request',
                test: async () => {
                    const response = await makeRequest('POST', '/auth/reset-password', {
                        email: testUser.email
                    });
                    return response.status === 200 || response.status === 202;
                }
            },
            {
                name: 'Contact form submission',
                test: async () => {
                    const response = await makeRequest('POST', '/contact', {
                        name: 'Test User',
                        email: testUser.email,
                        message: 'Test message from integration tests'
                    });
                    return response.status === 200 || response.status === 202;
                }
            }
        ];

        return await runTests(tests);
    },

    // 8. Security Features
    async testSecurity() {
        log('\n=== Testing Security Features ===');
        
        const tests = [
            {
                name: 'XSS protection',
                test: async () => {
                    const response = await makeRequest('POST', '/safety/check-food', {
                        item: '<script>alert("xss")</script>'
                    });
                    // Should sanitize input and not execute
                    return response.status === 200 || response.status === 400;
                }
            },
            {
                name: 'SQL injection protection',
                test: async () => {
                    const response = await makeRequest('POST', '/auth/login', {
                        email: "admin' OR '1'='1",
                        password: "' OR '1'='1"
                    });
                    return response.status === 401; // Should fail authentication
                }
            },
            {
                name: 'CORS headers',
                test: async () => {
                    const response = await axios.get(`${BASE_URL}/health`);
                    const headers = response.headers;
                    return headers['access-control-allow-origin'] !== undefined;
                }
            },
            {
                name: 'Security headers',
                test: async () => {
                    const response = await axios.get(`${BASE_URL}/`);
                    const headers = response.headers;
                    return headers['x-content-type-options'] === 'nosniff' &&
                           headers['x-frame-options'] !== undefined;
                }
            }
        ];

        return await runTests(tests);
    },

    // 9. Performance & Caching
    async testPerformance() {
        log('\n=== Testing Performance & Caching ===');
        
        const tests = [
            {
                name: 'Response time under load',
                test: async () => {
                    const startTime = Date.now();
                    const promises = [];
                    
                    // Make 20 concurrent requests
                    for (let i = 0; i < 20; i++) {
                        promises.push(makeRequest('GET', '/health'));
                    }
                    
                    await Promise.all(promises);
                    const duration = Date.now() - startTime;
                    
                    // Should complete within 3 seconds
                    return duration < 3000;
                }
            },
            {
                name: 'Cache functionality',
                test: async () => {
                    // Make same request twice
                    const start1 = Date.now();
                    await makeRequest('POST', '/safety/check-food', { item: 'apple' });
                    const time1 = Date.now() - start1;
                    
                    const start2 = Date.now();
                    const response2 = await makeRequest('POST', '/safety/check-food', { item: 'apple' });
                    const time2 = Date.now() - start2;
                    
                    // Second request should be faster (cached)
                    return time2 < time1 && response2.status === 200;
                }
            },
            {
                name: 'Gzip compression',
                test: async () => {
                    const response = await axios.get(`${BASE_URL}/`, {
                        headers: { 'Accept-Encoding': 'gzip' }
                    });
                    return response.headers['content-encoding'] === 'gzip';
                }
            }
        ];

        return await runTests(tests);
    },

    // 10. Error Handling
    async testErrorHandling() {
        log('\n=== Testing Error Handling ===');
        
        const tests = [
            {
                name: '404 handling',
                test: async () => {
                    const response = await makeRequest('GET', '/nonexistent');
                    return response.status === 404;
                }
            },
            {
                name: 'Invalid JSON handling',
                test: async () => {
                    const response = await axios.post(`${API_URL}/auth/login`, 
                        'invalid json {',
                        { 
                            headers: { 'Content-Type': 'application/json' },
                            validateStatus: () => true
                        }
                    );
                    return response.status === 400;
                }
            },
            {
                name: 'Missing required fields',
                test: async () => {
                    const response = await makeRequest('POST', '/auth/register', {
                        email: 'test@test.com'
                        // Missing password
                    });
                    return response.status === 400;
                }
            },
            {
                name: 'Database error handling',
                test: async () => {
                    // Try to create duplicate user
                    await makeRequest('POST', '/auth/register', testUser);
                    const response = await makeRequest('POST', '/auth/register', testUser);
                    return response.status === 409 || response.status === 400;
                }
            }
        ];

        return await runTests(tests);
    }
};

// Test runner
async function runTests(tests) {
    const results = [];
    
    for (const test of tests) {
        try {
            const passed = await test.test();
            results.push({
                name: test.name,
                passed,
                error: passed ? null : 'Test failed'
            });
            log(`  ✓ ${test.name}`);
        } catch (error) {
            results.push({
                name: test.name,
                passed: false,
                error: error.message
            });
            log(`  ✗ ${test.name}: ${error.message}`);
        }
    }
    
    return results;
}

// Main test execution
async function runAllTests() {
    console.log('\n' + '='.repeat(60));
    console.log('   SAFE MATERNITY PRODUCTION INTEGRATION TESTS');
    console.log('='.repeat(60));
    
    const allResults = {};
    let totalTests = 0;
    let passedTests = 0;
    
    // Run all test suites
    for (const [suiteName, suiteFunc] of Object.entries(testSuites)) {
        try {
            const results = await suiteFunc();
            allResults[suiteName] = results;
            
            // Count results
            for (const result of results) {
                totalTests++;
                if (result.passed) passedTests++;
            }
        } catch (error) {
            console.error(`Suite ${suiteName} failed:`, error);
            allResults[suiteName] = [{
                name: 'Suite execution',
                passed: false,
                error: error.message
            }];
            totalTests++;
        }
        
        // Small delay between suites
        await new Promise(resolve => setTimeout(resolve, 1000));
    }
    
    // Print summary
    console.log('\n' + '='.repeat(60));
    console.log('   TEST SUMMARY');
    console.log('='.repeat(60));
    
    for (const [suite, results] of Object.entries(allResults)) {
        const passed = results.filter(r => r.passed).length;
        const total = results.length;
        const percentage = ((passed / total) * 100).toFixed(1);
        
        console.log(`\n${suite}: ${passed}/${total} (${percentage}%)`);
        
        // Show failed tests
        const failed = results.filter(r => !r.passed);
        if (failed.length > 0) {
            console.log('  Failed tests:');
            for (const test of failed) {
                console.log(`    - ${test.name}: ${test.error}`);
            }
        }
    }
    
    // Overall summary
    const percentage = ((passedTests / totalTests) * 100).toFixed(1);
    console.log('\n' + '-'.repeat(60));
    console.log(`TOTAL: ${passedTests}/${totalTests} tests passed (${percentage}%)`);
    console.log('-'.repeat(60));
    
    // Exit code
    if (passedTests === totalTests) {
        console.log('\n✅ All tests passed! Production system is ready.');
        process.exit(0);
    } else {
        console.log('\n⚠️ Some tests failed. Review and fix issues before deployment.');
        process.exit(1);
    }
}

// Check if server is running
async function checkServerRunning() {
    try {
        await axios.get(`${BASE_URL}/health`, { timeout: 2000 });
        return true;
    } catch (error) {
        console.error('\n❌ Server is not running at', BASE_URL);
        console.log('Please start the server with: node server-final.js');
        return false;
    }
}

// Execute tests
(async () => {
    const serverRunning = await checkServerRunning();
    if (serverRunning) {
        await runAllTests();
    } else {
        process.exit(1);
    }
})();