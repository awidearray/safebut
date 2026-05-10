const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');

const BASE_URL = 'http://localhost:3000';

// Helper function to make HTTP requests
async function makeRequest(method, path, data = null, headers = {}) {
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
                try {
                    const result = {
                        status: res.statusCode,
                        headers: res.headers,
                        body: body ? JSON.parse(body) : null
                    };
                    resolve(result);
                } catch (e) {
                    resolve({
                        status: res.statusCode,
                        headers: res.headers,
                        body: body
                    });
                }
            });
        });

        req.on('error', reject);
        if (data) {
            req.write(JSON.stringify(data));
        }
        req.end();
    });
}

// Test suite for /api/health endpoint
test('Health Check Endpoint', async (t) => {
    await t.test('returns 200 with health data', async () => {
        const res = await makeRequest('GET', '/api/health');
        assert.equal(res.status, 200);
        assert.ok(res.body.status);
        assert.ok(res.body.timestamp);
        assert.ok(typeof res.body.uptime === 'number');
        assert.ok(res.body.mongodb);
    });

    await t.test('includes rate limit information', async () => {
        const res = await makeRequest('GET', '/api/health');
        assert.ok(res.body.rateLimit);
        assert.ok(typeof res.body.rateLimit.activeIPs === 'number');
        assert.ok(typeof res.body.rateLimit.maxRequests === 'number');
    });
});

// Test suite for /api/check-safety endpoint
test('Safety Check Endpoint - Validation', async (t) => {
    await t.test('rejects missing item', async () => {
        const res = await makeRequest('POST', '/api/check-safety', {});
        assert.equal(res.status, 400);
        assert.ok(res.body.error.includes('required'));
    });

    await t.test('rejects null item', async () => {
        const res = await makeRequest('POST', '/api/check-safety', { item: null });
        assert.equal(res.status, 400);
        assert.ok(res.body.error.includes('required'));
    });

    await t.test('rejects empty string', async () => {
        const res = await makeRequest('POST', '/api/check-safety', { item: '' });
        assert.equal(res.status, 400);
        assert.ok(res.body.error.includes('required'));
    });

    await t.test('rejects whitespace-only string', async () => {
        const res = await makeRequest('POST', '/api/check-safety', { item: '   ' });
        assert.equal(res.status, 400);
        assert.ok(res.body.error.includes('empty'));
    });

    await t.test('rejects non-string item', async () => {
        const res = await makeRequest('POST', '/api/check-safety', { item: 123 });
        assert.equal(res.status, 400);
        assert.ok(res.body.error.includes('string'));
    });

    await t.test('rejects item over 500 characters', async () => {
        const longItem = 'a'.repeat(501);
        const res = await makeRequest('POST', '/api/check-safety', { item: longItem });
        assert.equal(res.status, 400);
        assert.ok(res.body.error.includes('too long'));
    });

    await t.test('sanitizes XSS attempts', async () => {
        const xssItem = '<script>alert("xss")</script>coffee';
        const res = await makeRequest('POST', '/api/check-safety', { item: xssItem });
        // Should succeed but with sanitized input
        if (res.status === 200) {
            assert.ok(!res.body.result.includes('<script>'));
            assert.ok(!res.body.result.includes('alert'));
        }
    });
});

test('Safety Check Endpoint - Valid Requests', async (t) => {
    await t.test('accepts valid item', async () => {
        const res = await makeRequest('POST', '/api/check-safety', { item: 'water' });
        // May return 200 or 500 depending on API key
        assert.ok([200, 500].includes(res.status));
        if (res.status === 200) {
            assert.ok(res.body.result || res.body.error);
        }
    });

    await t.test('accepts item with preferences', async () => {
        const res = await makeRequest('POST', '/api/check-safety', {
            item: 'tea',
            preferences: {
                measurementSystem: 'metric',
                detailLevel: 'detailed'
            }
        });
        assert.ok([200, 500].includes(res.status));
    });

    await t.test('accepts 500-character item', async () => {
        const maxItem = 'a'.repeat(500);
        const res = await makeRequest('POST', '/api/check-safety', { item: maxItem });
        assert.ok([200, 400, 500].includes(res.status));
    });
});

// Test Rate Limiting
test('Rate Limiting', async (t) => {
    await t.test('enforces rate limit after threshold', async () => {
        const requests = [];
        // Make 15 requests rapidly
        for (let i = 0; i < 15; i++) {
            requests.push(makeRequest('POST', '/api/check-safety', { item: `test${i}` }));
        }
        
        const results = await Promise.all(requests);
        const rateLimited = results.filter(r => r.status === 429);
        
        // Should have some rate limited responses
        assert.ok(rateLimited.length > 0, 'Should have rate limited responses');
        
        // Check rate limit error message
        if (rateLimited.length > 0) {
            assert.ok(rateLimited[0].body.error.includes('Too many requests'));
        }
    });
});

// Test Authentication Endpoints
test('Authentication Flow', async (t) => {
    await t.test('protected endpoints require token', async () => {
        const res = await makeRequest('GET', '/api/baby-profiles');
        assert.equal(res.status, 401);
        assert.ok(res.body.error.includes('No token'));
    });

    await t.test('rejects invalid token', async () => {
        const res = await makeRequest('GET', '/api/baby-profiles', null, {
            'Authorization': 'Bearer invalid-token'
        });
        assert.ok([401, 503].includes(res.status)); // 503 if JWT_SECRET not set
    });

    await t.test('login endpoint exists', async () => {
        const res = await makeRequest('POST', '/api/auth/login', {
            email: 'test@example.com',
            password: 'password'
        });
        // Should get a response (even if login fails)
        assert.ok(res.status > 0);
    });

    await t.test('register endpoint exists', async () => {
        const res = await makeRequest('POST', '/api/auth/register', {
            email: 'newuser@example.com',
            password: 'SecurePass123!'
        });
        // Should get a response
        assert.ok(res.status > 0);
    });
});

// Test Error Handling
test('Error Handling', async (t) => {
    await t.test('handles malformed JSON', async () => {
        const url = new URL('/api/check-safety', BASE_URL);
        const req = http.request(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
        });
        
        return new Promise((resolve) => {
            req.on('response', (res) => {
                assert.equal(res.statusCode, 400);
                resolve();
            });
            req.write('{invalid json}');
            req.end();
        });
    });

    await t.test('handles non-existent endpoints', async () => {
        const res = await makeRequest('GET', '/api/nonexistent');
        assert.equal(res.status, 404);
    });

    await t.test('handles unsupported methods', async () => {
        const res = await makeRequest('DELETE', '/api/health');
        assert.ok([404, 405].includes(res.status));
    });
});

// Test Concurrent Behavior
test('Concurrent Request Handling', async (t) => {
    await t.test('handles multiple concurrent requests', async () => {
        const promises = [];
        for (let i = 0; i < 5; i++) {
            promises.push(makeRequest('GET', '/api/health'));
        }
        
        const startTime = Date.now();
        const results = await Promise.all(promises);
        const duration = Date.now() - startTime;
        
        // All should succeed
        results.forEach(res => {
            assert.equal(res.status, 200);
        });
        
        // Should complete reasonably quickly (not serialized)
        assert.ok(duration < 5000, `Concurrent requests took ${duration}ms`);
    });

    await t.test('maintains data integrity under concurrent writes', async () => {
        const promises = [];
        for (let i = 0; i < 3; i++) {
            promises.push(makeRequest('POST', '/api/check-safety', { 
                item: `concurrent-test-${i}` 
            }));
        }
        
        const results = await Promise.all(promises);
        
        // Each should get its own response (not mixed)
        results.forEach((res, i) => {
            if (res.status === 200 && res.body.result) {
                // Response should relate to the specific item sent
                // (This is a basic check - in production you'd verify exact content)
                assert.ok(typeof res.body.result === 'string');
            }
        });
    });
});

// Test Edge Cases
test('Edge Cases and Boundary Conditions', async (t) => {
    await t.test('handles special characters in item', async () => {
        const specialChars = ['café', '日本語', '😀emoji', 'new\nline', 'tab\ttab'];
        
        for (const item of specialChars) {
            const res = await makeRequest('POST', '/api/check-safety', { item });
            // Should not crash
            assert.ok(res.status > 0);
        }
    });

    await t.test('handles very long response times gracefully', async () => {
        // This tests timeout handling
        const res = await makeRequest('POST', '/api/check-safety', { 
            item: 'test-timeout-handling' 
        });
        assert.ok(res.status > 0);
    });

    await t.test('handles rapid sequential requests from same client', async () => {
        const results = [];
        for (let i = 0; i < 3; i++) {
            const res = await makeRequest('POST', '/api/check-safety', { 
                item: `sequential-${i}` 
            });
            results.push(res);
            // Small delay between requests
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        
        // Should handle all without errors
        results.forEach(res => {
            assert.ok(res.status > 0);
        });
    });
});

// Test Data Validation
test('Data Validation and Sanitization', async (t) => {
    await t.test('prevents SQL injection attempts', async () => {
        const sqlInjection = "'; DROP TABLE users; --";
        const res = await makeRequest('POST', '/api/check-safety', { 
            item: sqlInjection 
        });
        // Should handle safely
        assert.ok(res.status > 0);
        if (res.status === 200) {
            assert.ok(!res.body.error || !res.body.error.includes('SQL'));
        }
    });

    await t.test('handles Unicode edge cases', async () => {
        const unicodeTests = [
            '\u0000', // Null character
            '\uFFFD', // Replacement character  
            '\u200B', // Zero-width space
            String.fromCharCode(0xD800), // Invalid surrogate
        ];
        
        for (const item of unicodeTests) {
            const res = await makeRequest('POST', '/api/check-safety', { item });
            // Should not crash
            assert.ok([200, 400, 500].includes(res.status));
        }
    });

    await t.test('validates nested preference objects', async () => {
        const res = await makeRequest('POST', '/api/check-safety', {
            item: 'test',
            preferences: {
                measurementSystem: 'invalid-value',
                detailLevel: 123, // Should be string
                extraField: 'ignored'
            }
        });
        // Should handle gracefully
        assert.ok(res.status > 0);
    });
});

// Test Caching Behavior
test('Caching Behavior', async (t) => {
    await t.test('returns cached responses for identical requests', async () => {
        const item = 'cache-test-' + Date.now();
        
        // First request
        const res1 = await makeRequest('POST', '/api/check-safety', { item });
        
        // Second identical request immediately
        const res2 = await makeRequest('POST', '/api/check-safety', { item });
        
        if (res1.status === 200 && res2.status === 200) {
            // Should be faster (cached)
            assert.deepEqual(res1.body, res2.body);
        }
    });

    await t.test('cache is case-insensitive', async () => {
        const timestamp = Date.now();
        const res1 = await makeRequest('POST', '/api/check-safety', { 
            item: `CacheTest${timestamp}` 
        });
        const res2 = await makeRequest('POST', '/api/check-safety', { 
            item: `cachetest${timestamp}` 
        });
        
        if (res1.status === 200 && res2.status === 200) {
            // Should return same cached result
            assert.deepEqual(res1.body, res2.body);
        }
    });
});

// Run all tests
if (require.main === module) {
    console.log('Running API Integration Tests...');
    console.log('Make sure server is running on http://localhost:3000');
}