import { describe, it, expect } from 'vitest';
import {
    parseProxyRoutes,
    parseProxyRouteSecrets,
    buildProxyRouteToken,
    applyProxyRoutes,
    applyProxyRoutesToUriText
} from '../src/services/proxyRouteService.js';

const UUID = '00000000-0000-4000-8000-000000000000';
const SECRETS = parseProxyRouteSecrets([
    '# real endpoints are server-side only',
    'hk-proxy=proxyip://hk-proxy.example.com:443',
    'us-socks=socks5://user:pass@us-socks.example.com:1080'
].join('\n'));

describe('parseProxyRoutes', () => {
    it('parses region-to-route-id rules and modes', () => {
        const rules = parseProxyRoutes([
            '# comment',
            'HK=hk-proxy',
            '美国=us-socks,global',
            'SG=sg-proxy,fallback',
            ''
        ].join('\n'));
        expect(rules).toEqual([
            { keyword: 'HK', id: 'hk-proxy', mode: 'fallback' },
            { keyword: '美国', id: 'us-socks', mode: 'global' },
            { keyword: 'SG', id: 'sg-proxy', mode: 'fallback' }
        ]);
    });

    it('deduplicates identical rules', () => {
        const rules = parseProxyRoutes('HK=hk-proxy\nHK=hk-proxy\nHK=hk-proxy,global');
        expect(rules).toHaveLength(2);
    });
});

describe('parseProxyRouteSecrets', () => {
    it('parses text and JSON secret sources', () => {
        expect(parseProxyRouteSecrets('hk=proxyip://hk.example.com:443')).toEqual({
            hk: { endpoint: 'proxyip://hk.example.com:443', mode: 'fallback' }
        });
        expect(parseProxyRouteSecrets('{"hk":"proxyip://hk.example.com"}').hk.endpoint).toBe('proxyip://hk.example.com');
    });
});

describe('buildProxyRouteToken', () => {
    it('hides credentials and addresses in an opaque token', () => {
        const token = buildProxyRouteToken(SECRETS['us-socks'].endpoint, UUID);
        expect(token.type).toBe('socks5');
        expect(token.value).toMatch(/^[A-Za-z0-9_-]+$/);
        expect(token.value).not.toContain('us-socks.example.com');
        expect(token.value).not.toContain('user:pass');
        expect(Buffer.from(token.value.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('binary'))
            .not.toContain('us-socks.example.com');
    });
});

describe('applyProxyRoutes', () => {
    const rules = parseProxyRoutes('HK=hk-proxy\nUS=us-socks');

    it('rewrites ws path and grpc serviceName without leaking secrets', () => {
        const proxies = [
            {
                tag: '🇭🇰 HK Node',
                __proxyRouteRawTag: '🇭🇰 HK Node',
                server: '2b801937.g06.sslip.io',
                transport: { type: 'ws', path: '/original', headers: { host: 'example.com' } }
            },
            {
                tag: 'US Node',
                __proxyRouteRawTag: 'US Node',
                transport: { type: 'grpc', service_name: 'original' }
            },
            {
                tag: 'JP Node',
                __proxyRouteRawTag: 'JP Node',
                transport: { type: 'ws', path: '/jp' }
            }
        ];
        const result = applyProxyRoutes(proxies, rules, SECRETS, UUID);

        expect(result[0].transport.path.startsWith('/proxyip=')).toBe(true);
        expect(result[0].transport.path).toContain('hk-proxy.example.com:443');
        expect(result[0].transport.path.match(/:443/g)).toHaveLength(1);
        expect(result[0].transport.headers.host).toBe('example.com');
        expect(result[1].transport.service_name).toBe('/socks5=user:pass@us-socks.example.com:1080');
        expect(result[2]).toBe(proxies[2]);
        const serialized = JSON.stringify(result);
        expect(serialized).not.toContain('socks5://');
        expect(serialized).toContain('/socks5=user:pass@us-socks.example.com:1080');
        expect(serialized).not.toContain('socks5://');
    });

    it('keeps original array when no rule or secret matches', () => {
        const proxies = [{ tag: 'JP Node', __proxyRouteRawTag: 'JP Node', transport: { type: 'ws', path: '/jp' } }];
        expect(applyProxyRoutes(proxies, rules, SECRETS, UUID)).toBe(proxies);
        expect(applyProxyRoutes(proxies, rules, {}, UUID)).toBe(proxies);
    });
});

describe('applyProxyRoutesToUriText', () => {
    const rules = parseProxyRoutes('HK=hk-proxy');

    it('rewrites path and preserves uid, fragment and server host', () => {
        const line = 'vless://uuid@2b801937.g06.sslip.io:443?security=tls&type=ws&path=%2Fold&uid=abc#HK%20Node';
        const out = applyProxyRoutesToUriText(line, rules, SECRETS, UUID);
        expect(out).toContain('uid=abc');
        expect(out).toContain('%2Fproxyip%3D');
        expect(out).toContain('#HK%20Node');
    });
});
