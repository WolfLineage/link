/**
 * Region-based EDT proxy routing rules.
 *
 * Public configuration only carries opaque route ids, e.g. `HK=hk-proxy`.
 * The real proxy addresses and credentials live in worker secrets and are
 * resolved while building the EDT transport path.
 */

import { isPublicIpv4, ipToHost } from './ipMaskService.js';

const PROTOCOL_ALIASES = {
    proxyip: 'proxyip',
    socks: 'socks5',
    socks5: 'socks5',
    http: 'http',
    https: 'https',
    turn: 'turn',
    sstp: 'sstp'
};

function normalizeRegionKeyword(value) {
    const text = String(value || '').trim();
    const match = text.match(/[\u{1F1E6}-\u{1F1FF}]{2}/u);
    if (match) {
        return String.fromCodePoint(...Array.from(match[0]).map(ch => ch.codePointAt(0) - 0x1F1E6 + 65)).toLowerCase();
    }
    return text.toLowerCase().replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '');
}

function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Parse `KEYWORD=ROUTE_ID[,MODE]` lines. Repeated keywords build a pool so
 * multiple proxy identities can be rotated for the same region.
 */
export function parseProxyRoutes(raw) {
    if (!raw || typeof raw !== 'string') return [];

    const rules = [];
    const seen = new Set();
    for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eq = trimmed.indexOf('=');
        if (eq < 1) continue;

        const keyword = trimmed.slice(0, eq).trim();
        let tail = trimmed.slice(eq + 1).trim();
        if (!keyword || !tail) continue;

        let mode = 'fallback';
        const parts = tail.split(',').map(part => part.trim()).filter(Boolean);
        if (parts.length > 1 && /^(fallback|global)$/i.test(parts[parts.length - 1])) {
            mode = parts.pop().toLowerCase();
        }
        const id = parts.join(',').trim();
        if (!id) continue;

        // UI can emit either an opaque route id (`HK=hk-proxy`) or a full
        // EDT-style endpoint (`HK=proxyip://...`). Accept both; full endpoints
        // are keyed by their exact value.
        const routeId = /^[a-z][a-z0-9+.-]*:\/\//i.test(id)
            ? id
            : normalizeRegionKeyword(id);
        const key = `${keyword.toLowerCase()}\u0000${routeId.toLowerCase()}\u0000${mode}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rules.push({ keyword, id: routeId, mode });
    }
    return rules;
}

/**
 * Parse server-side route secrets. Only the route ids are referenced by
 * public subscription URLs; secrets never leave the generated path token.
 *
 * Format (one route per line):
 *   hk-proxy=proxyip://proxy.example.com:443
 *   us-socks=socks5://user:pass@socks.example.com:1080
 */
export function parseProxyRouteSecrets(raw) {
    if (!raw || typeof raw !== 'string') return {};

    let source = raw.trim();
    let parsed;
    if (source.startsWith('{')) {
        try {
            parsed = JSON.parse(source);
        } catch { }
    }

    const entries = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? Object.entries(parsed)
        : source.split(/\r?\n/).map(line => {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) return null;
            const eq = trimmed.indexOf('=');
            if (eq < 1) return null;
            return [trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim()];
        }).filter(Boolean);

    const secrets = {};
    for (const [id, value] of entries) {
        if (!id || !value) continue;
        if (typeof value === 'string') {
            secrets[id] = { endpoint: value, mode: 'fallback' };
            if (/^[a-z][a-z0-9+.-]*:\/\//i.test(id)) {
                secrets[normalizeRegionKeyword(id)] = { endpoint: value, mode: 'fallback' };
            }
        } else if (value && typeof value === 'object') {
            const endpoint = value.endpoint || value.url || value.address;
            if (!endpoint) continue;
            const mode = /^(global|fallback)$/i.test(value.mode || '') ? value.mode.toLowerCase() : 'fallback';
            secrets[id] = { endpoint, mode };
            if (/^[a-z][a-z0-9+.-]*:\/\//i.test(id)) {
                secrets[normalizeRegionKeyword(id)] = { endpoint, mode };
            }
        }
    }
    return secrets;
}

function proxyipFields(address) {
    const urlMode = /^https?:\/\//i.test(address);
    const authority = urlMode ? new URL(address).host : address.split('/')[0];
    const split = splitHostPort(authority);
    const hostname = isPublicIpv4(split.hostname) ? ipToHost(split.hostname) : split.hostname;
    const port = split.port || (urlMode ? (address.toLowerCase().startsWith('https:') ? 443 : 80) : 443);
    return { hostname, port };
}

function parseEndpoint(endpoint) {
    const value = String(endpoint || '').trim();
    const match = /^([a-z][a-z0-9+.-]*):\/\/(.+)$/i.exec(value);
    const protocol = PROTOCOL_ALIASES[(match?.[1] || 'proxyip').toLowerCase()] || 'proxyip';
    const address = (match?.[2] || value).split(/[?#]/)[0];
    return { protocol, address };
}

/**
 * Build the opaque token embedded in an EDT path. The token is base64url of a
 * compact JSON payload; no raw address or credential is exposed in client
 * configs. EDT's `/video/<token>` parser performs the actual connection.
 */
export function buildProxyRouteToken(endpoint, uuid) {
    const { protocol, address } = parseEndpoint(endpoint);
    const payload = {
        type: protocol,
        ...(protocol === 'proxyip' ? proxyipFields(address) : parseCredentialFields(address, protocol))
    };
    const json = JSON.stringify(payload);
    const bytes = new TextEncoder().encode(json);
    const key = new TextEncoder().encode(String(uuid || 'voxy-route'));
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i] ^ key[i % key.length]);
    }
    return { type: protocol, payload, value: base64UrlEncode(binary) };
}

function parseCredentialFields(address, protocol) {
    if (protocol === 'proxyip') return proxyipFields(address);
    const at = address.lastIndexOf('@');
    const auth = at > -1 ? address.slice(0, at) : '';
    const hostPort = at > -1 ? address.slice(at + 1) : address;
    const split = splitHostPort(hostPort);
    const fields = { hostname: split.hostname, port: split.port || inferPort(protocol) };
    if (auth) {
        const colon = auth.indexOf(':');
        fields.username = decodeURIComponent(colon > -1 ? auth.slice(0, colon) : auth);
        if (colon > -1) {
            const password = auth.slice(colon + 1);
            if (password) fields.password = decodeURIComponent(password);
        }
    }
    return fields;
}

function splitHostPort(value) {
    const text = String(value || '').trim();
    if (text.startsWith('[')) {
        const end = text.indexOf(']');
        return {
            hostname: text.slice(0, end + 1),
            port: end > -1 && text[end + 1] === ':' ? Number(text.slice(end + 2)) : undefined
        };
    }
    const idx = text.lastIndexOf(':');
    if (idx < 1 || !/^\d+$/.test(text.slice(idx + 1))) return { hostname: text };
    return { hostname: text.slice(0, idx), port: Number(text.slice(idx + 1)) };
}

const DEFAULT_PORTS = { socks5: 1080, http: 80, https: 443, turn: 3478, sstp: 443 };
function inferPort(protocol) {
    return DEFAULT_PORTS[protocol] || 443;
}

function inferPortFromAddress(address, fallback) {
    return splitHostPort(address).port || fallback;
}

function base64UrlEncode(binary) {
    const base64 = typeof btoa === 'function'
        ? btoa(binary)
        : Buffer.from(binary, 'binary').toString('base64');
    return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function pickRule(rules, name) {
    if (!Array.isArray(rules) || !rules.length || typeof name !== 'string') return null;
    for (const rule of rules) {
        if (new RegExp(escapeRegex(rule.keyword), 'i').test(name)) return rule;
    }
    return null;
}

function routePath(rule, token, endpoint) {
    // Use EDT panel-native path directives. `/video/<token>` is the share-link
    // remark syntax, not what the panel writes for normal reverse proxies.
    if (token.type === 'proxyip') {
        const host = token.payload.hostname;
        const address = host.startsWith('[') ? `${host}:${token.payload.port}` : `${host}:${token.payload.port}`;
        return `/proxyip=${address}`;
    }

    const { username, password, hostname, port } = token.payload;
    const host = hostname.startsWith('[') ? `${hostname}:${port}` : `${hostname}:${port}`;
    const auth = username ? `${username}${password ? `:${password}` : ''}@${host}` : host;
    const directive = token.type === 'socks5' ? 'socks5' : token.type;
    return `/${directive}=${auth}`;
}

/**
 * Rewrite the transport path/serviceName of normalized proxies.
 * Returns a new array only when a rule changed at least one node.
 */
export function applyProxyRoutes(proxies, rules, secrets, uuid) {
    if (!Array.isArray(rules) || rules.length === 0 || !Array.isArray(proxies)) return proxies;
    const hasDirectEndpoints = rules.some(rule => /^[a-z][a-z0-9+.-]*:\/\//i.test(rule.id));
    if ((!secrets || Object.keys(secrets).length === 0) && !hasDirectEndpoints) return proxies;

    let changed = false;
    const result = proxies.map(proxy => {
        if (!proxy || typeof proxy !== 'object') return proxy;
        const name = proxy.__proxyRouteRawTag || proxy.tag;
        const rule = pickRule(rules, name);
        if (!rule) return proxy;

        const secret = secrets[rule.id] || (rule.id.includes('://') ? { endpoint: rule.id, mode: rule.mode } : null);
        if (!secret) return proxy;
        const token = buildProxyRouteToken(secret.endpoint, uuid);
        const path = routePath(rule, token, secret.endpoint);
        const transport = proxy.transport && typeof proxy.transport === 'object'
            ? { ...proxy.transport }
            : { type: 'ws' };

        if (transport.type === 'grpc') {
            transport.service_name = path.split('?')[0] || '/';
        } else {
            transport.path = path;
        }

        changed = true;
        return { ...proxy, transport };
    });

    return changed ? result : proxies;
}

/**
 * Text-level rewrite for `/xray` share links. Only path/serviceName are
 * replaced; server addresses and credentials stay hidden in the token.
 */
export function applyProxyRoutesToUriText(text, rules, secrets, uuid) {
    if (!Array.isArray(rules) || rules.length === 0 || !text) return text;

    return text.split(/\r?\n/).map(line => {
        const trimmed = line.trim();
        if (!trimmed.includes('://')) return line;
        let name = '';
        const hashIndex = trimmed.indexOf('#');
        if (hashIndex > -1) {
            try { name = decodeURIComponent(trimmed.slice(hashIndex + 1)); } catch { }
        }
        const rule = pickRule(rules, name);
        const secret = secrets[rule.id] || (rule.id.includes('://') ? { endpoint: rule.id, mode: rule.mode } : null);
        if (!secret || !secret.endpoint) return line;

        const token = buildProxyRouteToken(secret.endpoint, uuid);
        const path = routePath(rule, token, secret.endpoint);
        return replaceUriTransport(line, path);
    }).join('\n');
}

function replaceUriTransport(line, path) {
    const questionIndex = line.indexOf('?');
    const hashIndex = line.indexOf('#');
    if (questionIndex < 0) {
        const fragment = hashIndex > -1 ? line.slice(hashIndex) : '';
        const beforeHash = hashIndex > -1 ? line.slice(0, hashIndex) : line;
        return `${beforeHash}?path=${encodeURIComponent(path)}${fragment}`;
    }

    const hash = hashIndex > -1 ? line.slice(hashIndex) : '';
    const queryEnd = hashIndex > -1 ? hashIndex : line.length;
    const base = line.slice(0, questionIndex);
    const query = line.slice(questionIndex + 1, queryEnd);
    const params = new URLSearchParams(query);
    if (params.has('serviceName')) {
        params.set('serviceName', path.split('?')[0] || '/');
    } else {
        params.set('path', path);
    }
    return `${base}?${params.toString()}${hash}`;
}
