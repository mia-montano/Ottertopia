import test from 'node:test';
import assert from 'node:assert/strict';
import {
    normalizeUsername,
    validateUsername,
    validatePassword,
    parsePositiveInteger,
    validateAnimalName,
    validateImageUrl,
} from '../lib/validation.mjs';

test('username is trimmed and accepts a safe username', () => {
    assert.equal(normalizeUsername('  otter_fan  '), 'otter_fan');
    assert.deepEqual(validateUsername('otter_fan'), { valid: true, value: 'otter_fan' });
});

test('username rejects short, long, and unsupported characters', () => {
    assert.equal(validateUsername('ab').valid, false);
    assert.equal(validateUsername('this_username_is_far_too_long').valid, false);
    assert.equal(validateUsername('otter fan').valid, false);
});

test('password requires a reasonable length and letters plus numbers', () => {
    assert.equal(validatePassword('short1').valid, false);
    assert.equal(validatePassword('onlyletters').valid, false);
    assert.equal(validatePassword('otter1234').valid, true);
});

test('positive integer parser rejects invalid identifiers', () => {
    assert.equal(parsePositiveInteger('5'), 5);
    assert.equal(parsePositiveInteger('0'), null);
    assert.equal(parsePositiveInteger('-2'), null);
    assert.equal(parsePositiveInteger('5abc'), null);
});

test('animal name and image URL validation reject invalid values', () => {
    assert.equal(validateAnimalName('  Red Fox ').value, 'Red Fox');
    assert.equal(validateAnimalName('x').valid, false);
    assert.equal(validateImageUrl('javascript:alert(1)').valid, false);
    assert.equal(validateImageUrl('https://example.com/fox.jpg').valid, true);
});
