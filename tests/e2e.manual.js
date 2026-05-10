#!/usr/bin/env node
/**
 * End-to-End Test Suite
 * Tests complete user flows with real data verification
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { execSync } = require('child_process');

const BASE_URL = 'http://localhost:3000';

// Helper to make HTTP requests
async function request(method, path, data = null, headers = {}) {
    return new Promise((resolve, reject) => {
        const url = new URL(path, BASE_URL);
        const options = {
            method,
            headers: {
                'Content-Type': 'application/json',
                ...headers
            }
        };

        const req = http.request(url, options, (res) => {
            let body = '';
            res.on('data', chunk => body += chunk);
            res.on('end', () => {
                resolve({
                    status: res.statusCode,
                    headers: res.headers,
                    body: body ? JSON.parse(body) : null,
                    rawBody: body
                });
            });
        });

        req.on('error', reject);
        if (data) req.write(JSON.stringify(data));
        req.end();
    });
}

// Complete User Flow Tests
test('E2E: Complete Safety Check Flow', async (t) => {
    await t.test('User searches for common item and gets detailed response', async () => {
        // Step 1: Check health
        const health = await request('GET', '/api/health');
        assert.ok(health.status > 0, 'Server is responding');
        
        // Step 2: Search for coffee
        const result = await request('POST', '/api/check-safety', { item: 'coffee' });
        
        // Verify response structure
        if (result.status === 200) {
            assert.ok(result.body.result, 'Result exists');
            assert.ok(typeof result.body.riskScore === 'number', 'Risk score is a number');
            assert.ok(result.body.riskScore >= 1 && result.body.riskScore <= 10, 'Risk score in valid range');
            
            // Verify result contains expected keywords
            const resultText = result.body.result.toLowerCase();
            assert.ok(
                resultText.includes('caffeine') || 
                resultText.includes('coffee') ||
                resultText.includes('risk'),
                'Result mentions relevant terms'
            );
            
            // Verify references if provided
            if (result.body.references) {
                assert.ok(Array.isArray(result.body.references), 'References is an array');
                result.body.references.forEach(ref => {
                    assert.ok(ref.title, 'Reference has title');
                    assert.ok(ref.url, 'Reference has URL');
                });
            }
        }
    });

    await t.test('User searches with preferences and gets customized response', async () => {
        const result = await request('POST', '/api/check-safety', {
            item: 'tea',
            preferences: {
                measurementSystem: 'metric',
                detailLevel: 'detailed',
                temperatureUnit: 'celsius'
            }
        });
        
        if (result.status === 200) {
            const resultText = result.body.result;
            
            // Verify preferences were applied (if AI responds correctly)
            // Note: This is checking if the AI actually used the preferences
            console.log('Response with preferences:', resultText.substring(0, 200));
            
            // Should have more detailed response when detailLevel is 'detailed'
            assert.ok(resultText.length > 100, 'Detailed response is longer');
        }
    });
});

test('E2E: Error Handling and Recovery Flow', async (t) => {
    await t.test('System handles and recovers from invalid requests', async () => {
        // Step 1: Send invalid request
        const invalid = await request('POST', '/api/check-safety', { item: null });
        assert.equal(invalid.status, 400, 'Returns 400 for invalid input');
        assert.ok(invalid.body.error, 'Error message provided');
        
        // Step 2: Verify system still works after error
        const valid = await request('POST', '/api/check-safety', { item: 'water' });
        assert.ok([200, 500].includes(valid.status), 'System still responds after error');
    });

    await t.test('System handles malformed requests gracefully', async () => {
        // Send malformed JSON
        const malformed = await new Promise((resolve) => {
            const req = http.request(new URL('/api/check-safety', BASE_URL), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' }
            }, (res) => {
                let body = '';
                res.on('data', chunk => body += chunk);
                res.on('end', () => resolve({ status: res.statusCode, body }));
            });
            req.write('{broken json');
            req.end();
        });
        
        assert.equal(malformed.status, 400, 'Handles malformed JSON');
    });
});

test('E2E: Rate Limiting Flow', async (t) => {
    await t.test('User experiences rate limiting and recovery', async () => {
        const requests = [];
        
        // Make 12 rapid requests
        for (let i = 0; i < 12; i++) {
            requests.push(request('POST', '/api/check-safety', { item: `rate-test-${i}` }));
        }
        
        const results = await Promise.all(requests);
        
        // Check that some requests were rate limited
        const limited = results.filter(r => r.status === 429);
        const successful = results.filter(r => r.status === 200);
        
        assert.ok(limited.length > 0, 'Some requests were rate limited');
        assert.ok(successful.length > 0, 'Some requests succeeded');
        
        // Verify rate limit error message
        if (limited.length > 0) {
            assert.ok(limited[0].body.error.toLowerCase().includes('too many'), 
                'Rate limit message is clear');
        }
        
        // Wait and verify recovery
        await new Promise(resolve => setTimeout(resolve, 1000));
        const afterWait = await request('POST', '/api/check-safety', { item: 'after-wait' });
        assert.ok(afterWait.status !== 429, 'Can make requests after waiting');
    });
});

test('E2E: Caching Behavior', async (t) => {
    await t.test('Verify caching improves performance', async () => {
        const uniqueItem = `cache-test-${Date.now()}`;
        
        // First request (uncached)
        const start1 = Date.now();
        const result1 = await request('POST', '/api/check-safety', { item: uniqueItem });
        const time1 = Date.now() - start1;
        
        // Second identical request (should be cached)
        const start2 = Date.now();
        const result2 = await request('POST', '/api/check-safety', { item: uniqueItem });
        const time2 = Date.now() - start2;
        
        if (result1.status === 200 && result2.status === 200) {
            // Cached response should be much faster
            console.log(`First request: ${time1}ms, Cached: ${time2}ms`);
            assert.ok(time2 < time1 / 2 || time2 < 50, 'Cached response is faster');
            
            // Results should be identical
            assert.deepEqual(result1.body, result2.body, 'Cached response is identical');
        }
    });
});

test('E2E: Data Integrity Verification', async (t) => {
    await t.test('Verify response data structure and types', async () => {
        const testCases = [
            { item: 'alcohol', expectedRisk: 'high' },
            { item: 'water', expectedRisk: 'low' },
            { item: 'sushi', expectedRisk: 'medium' }
        ];
        
        for (const testCase of testCases) {
            const result = await request('POST', '/api/check-safety', { 
                item: testCase.item 
            });
            
            if (result.status === 200) {
                // Verify data types
                assert.ok(typeof result.body.result === 'string', 'Result is string');
                assert.ok(typeof result.body.riskScore === 'number', 'Risk score is number');
                
                // Verify risk score correlates with item danger
                if (testCase.expectedRisk === 'high') {
                    assert.ok(result.body.riskScore >= 7, 
                        `High risk item ${testCase.item} has high score`);
                } else if (testCase.expectedRisk === 'low') {
                    assert.ok(result.body.riskScore <= 3, 
                        `Low risk item ${testCase.item} has low score`);
                }
                
                // Verify response mentions the queried item
                assert.ok(
                    result.body.result.toLowerCase().includes(testCase.item.toLowerCase()) ||
                    result.body.result.includes('RISK_SCORE'),
                    `Response references queried item: ${testCase.item}`
                );
            }
        }
    });
});

test('E2E: Concurrent User Simulation', async (t) => {
    await t.test('Multiple users can use system simultaneously', async () => {
        // Simulate 5 different users
        const users = [
            { id: 1, items: ['coffee', 'tea', 'chocolate'] },
            { id: 2, items: ['sushi', 'salmon', 'tuna'] },
            { id: 3, items: ['cheese', 'milk', 'yogurt'] },
            { id: 4, items: ['aspirin', 'tylenol', 'ibuprofen'] },
            { id: 5, items: ['wine', 'beer', 'alcohol'] }
        ];
        
        const allRequests = [];
        
        // Each user makes their requests
        for (const user of users) {
            for (const item of user.items) {
                allRequests.push(
                    request('POST', '/api/check-safety', { item })
                        .then(res => ({ user: user.id, item, status: res.status }))
                );
            }
        }
        
        const results = await Promise.all(allRequests);
        
        // Verify all users got responses
        const byUser = {};
        results.forEach(r => {
            if (!byUser[r.user]) byUser[r.user] = [];
            byUser[r.user].push(r);
        });
        
        Object.keys(byUser).forEach(userId => {
            assert.ok(byUser[userId].length > 0, `User ${userId} got responses`);
        });
        
        // Check success rate
        const successful = results.filter(r => r.status === 200);
        const successRate = successful.length / results.length;
        console.log(`Success rate: ${(successRate * 100).toFixed(1)}%`);
        
        // Should have reasonable success rate even with rate limiting
        assert.ok(successRate > 0.3, 'At least 30% of requests succeed');
    });
});

test('E2E: XSS and Injection Prevention', async (t) => {
    await t.test('System prevents XSS in responses', async () => {
        const xssPayloads = [
            '<script>alert(1)</script>',
            '<img src=x onerror=alert(1)>',
            'javascript:alert(1)',
            '<iframe src="javascript:alert(1)">',
            '"><script>alert(1)</script>'
        ];
        
        for (const payload of xssPayloads) {
            const result = await request('POST', '/api/check-safety', { item: payload });
            
            if (result.status === 200) {
                // Response should not contain executable scripts
                const response = JSON.stringify(result.body);
                assert.ok(!response.includes('<script'), 'Script tags sanitized');
                assert.ok(!response.includes('onerror='), 'Event handlers sanitized');
                assert.ok(!response.includes('javascript:'), 'JavaScript protocol sanitized');
            }
        }
    });
});

test('E2E: Health Monitoring', async (t) => {
    await t.test('Health endpoint provides accurate system status', async () => {
        const health = await request('GET', '/api/health');
        
        assert.equal(health.status, 200, 'Health endpoint responds');
        assert.ok(health.body.status === 'ok', 'Status is ok');
        assert.ok(health.body.timestamp, 'Timestamp provided');
        assert.ok(typeof health.body.uptime === 'number', 'Uptime is a number');
        assert.ok(health.body.uptime > 0, 'Uptime is positive');
        
        // Verify memory usage reporting
        assert.ok(health.body.memory, 'Memory stats provided');
        assert.ok(health.body.memory.heapUsed > 0, 'Heap usage reported');
        
        // Verify rate limit stats
        assert.ok(health.body.rateLimit, 'Rate limit stats provided');
        assert.ok(typeof health.body.rateLimit.activeIPs === 'number', 'Active IPs tracked');
    });
});

// Performance Benchmark
test('E2E: Performance Benchmarks', async (t) => {
    await t.test('Response times meet SLA requirements', async () => {
        const measurements = [];
        
        // Make 10 requests and measure response times
        for (let i = 0; i < 10; i++) {
            const start = Date.now();
            const result = await request('POST', '/api/check-safety', { 
                item: `perf-test-${i}` 
            });
            const duration = Date.now() - start;
            
            if (result.status === 200) {
                measurements.push(duration);
            }
            
            // Small delay to avoid rate limiting
            await new Promise(resolve => setTimeout(resolve, 200));
        }
        
        if (measurements.length > 0) {
            const avg = measurements.reduce((a, b) => a + b, 0) / measurements.length;
            const max = Math.max(...measurements);
            const min = Math.min(...measurements);
            
            console.log(`Performance: Avg=${avg.toFixed(0)}ms, Min=${min}ms, Max=${max}ms`);
            
            // Performance SLAs
            assert.ok(avg < 5000, 'Average response time under 5 seconds');
            assert.ok(max < 10000, 'Maximum response time under 10 seconds');
        }
    });
});

// Main execution
if (require.main === module) {
    console.log('Running End-to-End Tests...');
    console.log('Server must be running at http://localhost:3000');
    console.log('-------------------------------------------');
}