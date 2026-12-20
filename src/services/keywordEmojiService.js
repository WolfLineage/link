/**
 * User-defined keyword -> emoji rules for node names.
 * Each line: KEYWORD EMOJI [add|replace]
 *   add     -> insert emoji before the keyword, keep the keyword text
 *   replace -> replace the keyword text with the emoji
 * Keywords may contain spaces; parsing is done from the right.
 */

import { parseCountryFromNodeName, COUNTRY_DATA } from '../utils.js';

const MODES = new Set(['add', 'replace']);
const REGIONAL_INDICATOR = /^[\u{1F1E6}-\u{1F1FF}]+$/u;
const EMOJI_TOKEN = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]/u;

function canonicalEmoji(token, keyword) {
    const value = String(token || '').trim();
    if (!value) return '';
    if (REGIONAL_INDICATOR.test(value) || EMOJI_TOKEN.test(value)) return value;

    const info = parseCountryFromNodeName(keyword);
    if (info && /^[A-Za-z]{2}$/.test(value)) {
        const code = value.toUpperCase();
        if (code === info.code) return info.emoji;
    }
    return '';
}

function splitRuleTokens(line) {
    // Split by ASCII whitespace only. `\s` can be implemented differently across
    // JS engines and may mangle non-BMP emoji in embedded runtimes; flags are
    // made of two regional-indicator code points and must stay one token.
    const tokens = line.split(/[ \t]+/).filter(Boolean);
    const emojiIndex = tokens.findIndex(token => REGIONAL_INDICATOR.test(token) || /\p{Extended_Pictographic}/u.test(token));
    if (emojiIndex < 0) return tokens;

    const emoji = tokens[emojiIndex];
    const rest = tokens.filter((_, index) => index !== emojiIndex);
    let mode = 'add';
    if (rest.length && MODES.has(rest[rest.length - 1].toLowerCase())) {
        mode = rest.pop().toLowerCase();
    }
    return [rest.join(' '), emoji, mode];
}

function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Some upstream feeds ship a malformed Japan flag (regional indicator J + R).
// Normalize it before country detection/group naming so clients show 🇯🇵.
const BROKEN_JP_FLAG = '\u{1F1EF}\u{1F1F7}';
const JP_FLAG = '\u{1F1EF}\u{1F1F5}';

export function normalizeNodeNameEmoji(name) {
    if (typeof name !== 'string' || !name.includes(BROKEN_JP_FLAG)) return name;
    return name.split(BROKEN_JP_FLAG).join(JP_FLAG);
}

/**
 * Map each configured emoji to the country resolved from its keyword.
 * Group names then display the user's emoji instead of the hardcoded flag.
 */
export function buildEmojiCountryMap(rules) {
    const map = {};
    if (!Array.isArray(rules)) return map;

    for (const rule of rules) {
        const info = parseCountryFromNodeName(rule.keyword);
        if (!info) continue;
        // Keep the country name from COUNTRY_DATA; only the emoji is user-driven.
        map[rule.emoji] = { ...info, emoji: rule.emoji };
    }
    return map;
}

export function isStandardCountryEmoji(emoji) {
    return Object.values(COUNTRY_DATA).some(c => c.emoji === emoji);
}

export function parseKeywordEmojiRules(raw) {
    if (!raw || typeof raw !== 'string') return [];

    const rules = [];
    for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;

        const [rawKeyword, rawEmoji, mode] = splitRuleTokens(trimmed);
        const emoji = canonicalEmoji(rawEmoji, rawKeyword);
        if (!rawKeyword || !emoji || (mode !== 'add' && mode !== 'replace')) continue;

        rules.push({ keyword: rawKeyword, emoji, mode });
    }
    return rules;
}

export function applyKeywordEmojiRules(proxies, rules) {
    if (!Array.isArray(proxies)) return proxies;

    const needsNormalization = proxies.some(proxy =>
        proxy && typeof proxy === 'object' && typeof proxy.tag === 'string' && proxy.tag.includes(BROKEN_JP_FLAG)
    );
    if (!needsNormalization && (!Array.isArray(rules) || rules.length === 0)) return proxies;

    const normalized = needsNormalization
        ? proxies.map(proxy => {
            if (!proxy || typeof proxy !== 'object' || typeof proxy.tag !== 'string') return proxy;
            const tag = normalizeNodeNameEmoji(proxy.tag);
            return tag === proxy.tag ? proxy : { ...proxy, tag };
        })
        : proxies;

    if (!Array.isArray(rules) || rules.length === 0) return normalized;

    return normalized.map(proxy => {
        if (!proxy || typeof proxy !== 'object' || typeof proxy.tag !== 'string' || !proxy.tag) {
            return proxy;
        }

        let name = proxy.tag;
        for (const { keyword, emoji, mode } of rules) {
            const pattern = escapeRegex(keyword);
            const matcher = new RegExp(pattern, 'i');
            if (!matcher.test(name)) continue;

            if (mode === 'replace') {
                name = name.replace(new RegExp(pattern, 'gi'), emoji);
            } else {
                name = name.replace(new RegExp(pattern, 'gi'), (match, offset, full) => {
                    const before = full.slice(0, offset);
                    // Avoid stacking the same emoji when the rule runs twice.
                    if (before.trimEnd().endsWith(emoji)) return match;
                    const separator = before.length > 0 && !/\s$/.test(before) ? ' ' : '';
                    return `${separator}${emoji} ${match}`;
                });
            }
        }

        if (name === proxy.tag) return proxy;
        return { ...proxy, tag: name };
    });
}
