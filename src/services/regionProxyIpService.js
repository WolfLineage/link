/**
 * Assign an EDT `proxyip=<region-domain>` segment to transport paths based on
 * the node's region. The upstream EDT worker parses `proxyip=` from the URL
 * path, so both the segment and its query string live inside `transport.path`.
 */

import { parseCountryFromNodeName } from '../utils.js';

const DEFAULT_REGION_PROXY_IP_MAP = {
    HK: 'hk.ddns.voxy.cc.cd',
    SG: 'sg.ddns.voxy.cc.cd',
    US: 'us.ddns.voxy.cc.cd',
    JP: 'jp.ddns.voxy.cc.cd',
    KR: 'kr.ddns.voxy.cc.cd',
    TW: 'tw.ddns.voxy.cc.cd'
};

// Both EDT's `/proxyip=<host>` and `/<prefix>?proxyip=<host>` are valid path
// inputs; the former is what EDT itself emits and the region-proxy worker
// expects, so it is the canonical form we normalize to.
const PROXYIP_PATTERN = /(?:^|[/?&])proxyip[=.]([^/?&#\s]+)/i;

const PATH_BASED_TRANSPORTS = new Set(['ws', 'http', 'h2', 'xhttp', 'httpupgrade']);

export function parseRegionProxyIpMap(raw) {
    if (raw === undefined || raw === null || raw === '') return { ...DEFAULT_REGION_PROXY_IP_MAP };
    if (typeof raw === 'object' && !Array.isArray(raw)) {
        const map = {};
        for (const [code, value] of Object.entries(raw)) {
            const key = String(code || '').trim().toUpperCase();
            const host = String(value || '').trim();
            if (key && host) map[key] = host;
        }
        return map;
    }
    if (typeof raw !== 'string') return {};

    let source = raw.trim();
    if (source.startsWith('{')) {
        try {
            const parsed = JSON.parse(source);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                return parseRegionProxyIpMap(parsed);
            }
        } catch { }
    }

    const map = {};
    for (const line of source.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eq = trimmed.indexOf('=');
        if (eq < 1) continue;
        const code = trimmed.slice(0, eq).trim().toUpperCase();
        const host = trimmed.slice(eq + 1).trim();
        if (code && host) map[code] = host;
    }
    return map;
}

export function applyRegionProxyIpToPath(path, proxyIp) {
    if (!proxyIp) return path;
    const original = typeof path === 'string' && path ? path : '/';
    const match = PROXYIP_PATTERN.exec(original);
    if (match) {
        const existing = match[1];
        // Preserve optional `:port` suffix of a custom proxyip value.
        const portMatch = /^(.*?)(:\d+)$/.exec(existing);
        const host = portMatch ? portMatch[1] : existing;
        const suffix = portMatch ? portMatch[2] : '';
        if (host.toLowerCase() === proxyIp.toLowerCase()) return original;
        return original.slice(0, match.index) + match[0].replace(existing, `${proxyIp}${suffix}`) + original.slice(match.index + match[0].length);
    }
    // EDT emits `/<base>/proxyip=<host>?ed=2560`; inserting the segment before
    // the query string keeps `ed=2560` and other query params intact.
    const hashIndex = original.indexOf('#');
    const hash = hashIndex > -1 ? original.slice(hashIndex) : '';
    const beforeHash = hashIndex > -1 ? original.slice(0, hashIndex) : original;
    const questionIndex = beforeHash.indexOf('?');
    const base = questionIndex > -1 ? beforeHash.slice(0, questionIndex) : beforeHash;
    const query = questionIndex > -1 ? beforeHash.slice(questionIndex + 1) : '';
    const normalizedBase = base.endsWith('/') ? base : `${base}/`;
    return `${normalizedBase}proxyip=${proxyIp}${query ? `?${query}` : ''}${hash}`;
}

export function applyRegionProxyIp(proxies, map, { resolveCountry = parseCountryFromNodeName, mode = 'overwrite' } = {}) {
    if (!Array.isArray(proxies) || !map || Object.keys(map).length === 0) return proxies;

    let changed = false;
    const result = proxies.map(proxy => {
        if (!proxy || typeof proxy !== 'object') return proxy;
        const name = typeof proxy.tag === 'string' ? proxy.tag : proxy.name;
        const country = typeof name === 'string' ? resolveCountry(name) : null;
        const proxyIp = country && map[country.code];
        if (!proxyIp) return proxy;

        const transport = proxy.transport && typeof proxy.transport === 'object'
            ? { ...proxy.transport }
            : (PATH_BASED_TRANSPORTS.has(proxy.network) || proxy.network === undefined ? { type: 'ws' } : null);
        if (!transport) return proxy;

        const isGrpc = transport.type === 'grpc';
        const pathKey = isGrpc ? 'service_name' : 'path';
        if (!isGrpc && !PATH_BASED_TRANSPORTS.has(transport.type)) return proxy;
        if (isGrpc && mode !== 'overwrite') return proxy;

        let currentPath = transport[pathKey];
        if (isGrpc && typeof currentPath !== 'string') return proxy;
        if (mode === 'append' && typeof currentPath === 'string' && /proxyip=/i.test(currentPath)) {
            return proxy;
        }

        const updatedPath = applyRegionProxyIpToPath(currentPath, proxyIp);
        if (updatedPath === currentPath && transport === proxy.transport) return proxy;
        changed = true;
        transport[pathKey] = updatedPath;
        return { ...proxy, transport };
    });

    return changed ? result : proxies;
}

export function applyRegionProxyIpToUriText(text, map, { resolveCountry = parseCountryFromNodeName, mode = 'overwrite' } = {}) {
    if (typeof text !== 'string' || !text || !map || Object.keys(map).length === 0) return text;

    return text.split(/\r?\n/).map(line => {
        const trimmed = line.trim();
        if (!trimmed.includes('://')) return line;

        const hashIndex = trimmed.indexOf('#');
        let name = '';
        if (hashIndex > -1) {
            try { name = decodeURIComponent(trimmed.slice(hashIndex + 1)); } catch { }
        }
        const country = resolveCountry(name);
        const proxyIp = country && map[country.code];
        if (!proxyIp) return line;

        const questionIndex = trimmed.indexOf('?');
        if (questionIndex < 0) return line;
        const hash = hashIndex > -1 ? trimmed.slice(hashIndex) : '';
        const queryEnd = hashIndex > -1 ? hashIndex : trimmed.length;
        const base = trimmed.slice(0, questionIndex);
        const params = new URLSearchParams(trimmed.slice(questionIndex + 1, queryEnd));

        const serviceName = params.get('serviceName');
        const isGrpc = serviceName !== null || params.get('type') === 'grpc';
        if (isGrpc) {
            if (mode !== 'overwrite') return line;
            params.set('serviceName', applyRegionProxyIpToPath(serviceName || '/', proxyIp).split('?')[0]);
        } else {
            const pathParam = params.has('path') ? 'path' : (params.has('ws-path') ? 'ws-path' : null);
            if (!pathParam) return line;
            let currentPath = params.get(pathParam) || '/';
            try { currentPath = decodeURIComponent(currentPath); } catch { }
            if (mode === 'append' && /proxyip=/i.test(currentPath)) return line;
            const updated = applyRegionProxyIpToPath(currentPath, proxyIp);
            params.set(pathParam, updated);
        }
        return `${base}?${params.toString()}${hash}`;
    }).join('\n');
}
