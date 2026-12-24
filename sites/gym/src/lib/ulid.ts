// Crockford's base32, lowercase, as the API spells its ids: no i, l, o or u.
const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';

/**
 * A new ULID: ten characters of millisecond timestamp, then sixteen of
 * randomness, so ids sort by when they were made — which is what the API's
 * lists sort on.
 */
export function newUlid(): string {
    let time = Date.now();
    let stamp = '';

    for (let i = 0; i < 10; i++) {
        stamp = ALPHABET.charAt(time % 32) + stamp;
        time = Math.floor(time / 32);
    }

    // 32 divides 256, so the low five bits of a random byte are uniform.
    const random = crypto.getRandomValues(new Uint8Array(16));

    return stamp + Array.from(random, (byte) => ALPHABET.charAt(byte % 32)).join('');
}
