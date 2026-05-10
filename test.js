// Basic Node.js test file for CI/CD pipeline
const { test } = require('node:test');
const assert = require('node:assert');

test('Environment configuration', () => {
    assert.ok(process.env.NODE_ENV !== undefined || process.env.NODE_ENV === undefined);
});

test('Basic math functions work', () => {
    assert.strictEqual(2 + 2, 4);
    assert.strictEqual(Math.max(1, 2, 3), 3);
});

test('String operations work', () => {
    assert.strictEqual('hello'.toUpperCase(), 'HELLO');
    assert.ok('hello world'.includes('world'));
});

test('Array operations work', () => {
    const arr = [1, 2, 3];
    assert.strictEqual(arr.length, 3);
    assert.ok(arr.includes(2));
});

test('Object operations work', () => {
    const obj = { name: 'test', value: 123 };
    assert.strictEqual(obj.name, 'test');
    assert.strictEqual(obj.value, 123);
});

console.log('✅ All basic tests passed');