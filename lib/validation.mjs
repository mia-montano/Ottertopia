/** Shared server-side validation for account and animal forms. */
export function normalizeUsername(value) {
    return typeof value === 'string' ? value.trim() : '';
}

export function validateUsername(value) {
    const username = normalizeUsername(value);
    if (username.length < 3 || username.length > 24) {
        return { valid: false, message: 'Username must be between 3 and 24 characters.' };
    }
    if (!/^[a-zA-Z0-9_]+$/.test(username)) {
        return { valid: false, message: 'Username can only contain letters, numbers, and underscores.' };
    }
    return { valid: true, value: username };
}

export function validatePassword(value) {
    if (typeof value !== 'string' || value.length < 8 || value.length > 72) {
        return { valid: false, message: 'Password must be between 8 and 72 characters.' };
    }
    if (!/[A-Za-z]/.test(value) || !/[0-9]/.test(value)) {
        return { valid: false, message: 'Password must include at least one letter and one number.' };
    }
    return { valid: true, value };
}

export function parsePositiveInteger(value) {
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export function validateAnimalName(value) {
    if (typeof value !== 'string') return { valid: false, message: 'Enter an animal name.' };
    const name = value.trim();
    if (name.length < 2 || name.length > 80) {
        return { valid: false, message: 'Animal name must be between 2 and 80 characters.' };
    }
    return { valid: true, value: name };
}

export function validateImageUrl(value) {
    const imageUrl = typeof value === 'string' ? value.trim() : '';
    if (!imageUrl) return { valid: true, value: '' };
    try {
        const parsed = new URL(imageUrl);
        if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Unsupported protocol');
        return { valid: true, value: parsed.toString() };
    } catch {
        return { valid: false, message: 'Image URL must be a valid http or https URL.' };
    }
}