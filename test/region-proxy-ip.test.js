import { describe, it, expect } from 'vitest';
import yaml from 'js-yaml';
import { parseRegionProxyIpMap, applyRegionProxyIpToPath, applyRegionProxyIp, applyRegionProxyIpToUriText } from '../src/services/regionProxyIpService.js';
import { createApp } from '../src/app/createApp.jsx';

const HK_DOMAIN = 'hk.ddns.voxy.cc.cd';
const SG_DOMAIN = 'sg.ddns.voxy.cc.cd';
const MAP = parseRegionProxyIpMap();

const createTestApp = (config = {}) => createApp({
    kv: null,
    assetFetcher: null,
    logger: console,
    config: { configTtlSeconds: 60, shortLinkTtlSeconds: null, ...config }
});

const vlessLink = (name, path = '/ws?ed=2560', extra = '') =>
    `vless://00000000-0000-4000-8000-000000000000@1.2.3.4:443?security=tls&type=ws&path=${encodeURIComponent(path)}${extra}#${encodeURIComponent(name)}`;

const subUrl = (params) => `http://localhost/sub?${new URLSearchParams(params)}`;

describe('regionProxyIpService', () => {
    it('defaults to the regional DDNS domain map', () => {
        expect(MAP).toEqual({
            HK: 'hk.ddns.voxy.cc.cd',
            SG: 'sg.ddns.voxy.cc.cd',
            US: 'us.ddns.voxy.cc.cd',
            JP: 'jp.ddns.voxy.cc.cd',
            KR: 'kr.ddns.voxy.cc.cd',
            TW: 'tw.ddns.voxy.cc.cd'
        });
    });

    it('parses custom LINE and JSON maps', () => {
        expect(parseRegionProxyIpMap('HK=hk.example.com:443\n# comment\nSG=sg.example.com')).toEqual({
            HK: 'hk.example.com:443',
            SG: 'sg.example.com'
        });
        expect(parseRegionProxyIpMap('{"US": "us.example.com"}')).toEqual({ US: 'us.example.com' });
    });

    it('inserts proxyip before query params and overwrites existing proxyip values', () => {
        expect(applyRegionProxyIpToPath('/ws?ed=2560', HK_DOMAIN)).toBe(`/ws/proxyip=${HK_DOMAIN}?ed=2560`);
        expect(applyRegionProxyIpToPath('/ws/proxyip=old.example.com?ed=2560', HK_DOMAIN))
            .toBe(`/ws/proxyip=${HK_DOMAIN}?ed=2560`);
        expect(applyRegionProxyIpToPath('/ws?ed=2560&proxyip=old.example.com', HK_DOMAIN))
            .toBe(`/ws?ed=2560&proxyip=${HK_DOMAIN}`);
        expect(applyRegionProxyIpToPath('/ws/proxyip=old.example.com:8443?ed=2560', HK_DOMAIN))
            .toBe(`/ws/proxyip=${HK_DOMAIN}:8443?ed=2560`);
    });

    it('assigns proxyip by region on normalized proxies and leaves other transports alone', () => {
        const proxies = [
            { tag: '[HK] Node 1', type: 'vless', transport: { type: 'ws', path: '/ws?ed=2560' } },
            { tag: '新加坡节点', type: 'vless', transport: { type: 'ws', path: '/ws?ed=2560' } },
            { tag: '[US] Grpc', type: 'vless', transport: { type: 'grpc', service_name: 'grpcsvc' } },
            { tag: '[JP] Direct', type: 'vless' },
            { tag: '[HK] Raw', type: 'vless', transport: { type: 'tcp' } }
        ];
        const updated = applyRegionProxyIp(proxies, MAP);
        expect(updated[0].transport.path).toBe(`/ws/proxyip=${HK_DOMAIN}?ed=2560`);
        expect(updated[1].transport.path).toBe(`/ws/proxyip=${SG_DOMAIN}?ed=2560`);
        expect(updated[2].transport.service_name).toBe(`grpcsvc/proxyip=us.ddns.voxy.cc.cd`);
        expect(updated[3].transport.type).toBe('ws');
        expect(updated[3].transport.path).toBe(`/proxyip=jp.ddns.voxy.cc.cd`);
        expect(updated[4]).toBe(proxies[4]);
        expect(applyRegionProxyIp(proxies, null)).toBe(proxies);
    });

    it('supports append mode without replacing an existing proxyip', () => {
        const proxies = [
            { tag: '[HK] Existing', transport: { type: 'ws', path: `/ws/proxyip=global.example.com?ed=2560` } },
            { tag: '[SG] Missing', transport: { type: 'ws', path: '/ws?ed=2560' } }
        ];
        const updated = applyRegionProxyIp(proxies, MAP, { mode: 'append' });
        expect(updated[0]).toBe(proxies[0]);
        expect(updated[1].transport.path).toBe(`/ws/proxyip=${SG_DOMAIN}?ed=2560`);
    });

    it('rewrites share-link paths without altering node names or server addresses', () => {
        const link = vlessLink('[HK] Node 1', '/ws/proxyip=global.example.com?ed=2560');
        const updated = applyRegionProxyIpToUriText(link, MAP);
        expect(updated).toContain(`path=%2Fws%2Fproxyip%3D${HK_DOMAIN}%3Fed%3D2560`);
        expect(updated).toContain('#%5BHK%5D%20Node%201');
        expect(updated).toContain('@1.2.3.4:443');
    });
});

describe('region proxyip assignment through conversion endpoints', () => {
    it('injects regional proxyip into Clash/Sing-Box/Surge configs from /sub', async () => {
        const app = createTestApp();
        const links = [
            vlessLink('[HK] Node 1'),
            vlessLink('[HK] 香港节点', '/ws?ed=2560')
        ].join('\n');

        const clash = await app.request(subUrl({ target: 'clash', url: links }));
        expect(clash.status).toBe(200);
        const clashYaml = yaml.load(await clash.text());
        expect(clashYaml.proxies[0]['ws-opts'].path).toBe(`/ws/proxyip=${HK_DOMAIN}?ed=2560`);
        expect(clashYaml.proxies[0].name).toBe('[HK] Node 1');

        const singbox = await app.request(subUrl({ target: 'singbox', url: links }));
        expect(singbox.status).toBe(200);
        const singboxConfig = await singbox.json();
        expect(singboxConfig.outbounds.find(o => o.type === 'vless').transport.path).toBe(`/ws/proxyip=${HK_DOMAIN}?ed=2560`);

        const surge = await app.request(subUrl({
            target: 'surge',
            url: 'vmess://' + Buffer.from(JSON.stringify({
                v: '2', ps: '[HK] Node 1', add: '1.2.3.4', port: '443',
                id: '00000000-0000-4000-8000-000000000000', aid: '0', scy: 'auto',
                net: 'ws', type: 'none', host: 'example.com', path: '/ws?ed=2560', tls: 'tls', sni: 'example.com'
            })).toString('base64')
        }));
        expect(surge.status).toBe(200);
        expect(await surge.text()).toContain(`ws-path=/ws/proxyip=${HK_DOMAIN}?ed=2560`);
    });

    it('injects regional proxyip into /xray share links', async () => {
        const app = createTestApp();
        const res = await app.request(`http://localhost/xray?config=${encodeURIComponent(vlessLink('[SG] Node 1'))}`);
        expect(res.status).toBe(200);
        const { decodeBase64 } = await import('../src/utils.js');
        const decoded = decodeBase64(await res.text());
        expect(decoded).toContain(`proxyip%3D${SG_DOMAIN}`);
    });

    it('overwrites an existing global proxyip by default and respects custom maps', async () => {
        const link = vlessLink('[HK] Node 1', '/ws/proxyip=global.example.com?ed=2560');
        const defaultApp = createTestApp();
        const defaultClash = yaml.load(await (await defaultApp.request(subUrl({ target: 'clash', url: link }))).text());
        expect(defaultClash.proxies[0]['ws-opts'].path).toBe(`/ws/proxyip=${HK_DOMAIN}?ed=2560`);

        const customApp = createTestApp({ regionProxyIpMap: 'HK=hk-custom.example.com:8443' });
        const customClash = yaml.load(await (await customApp.request(subUrl({ target: 'clash', url: link }))).text());
        expect(customClash.proxies[0]['ws-opts'].path).toBe('/ws/proxyip=hk-custom.example.com:8443?ed=2560');
    });

    it('does not inject proxyip when the node has no recognized region', async () => {
        const app = createTestApp();
        const res = await app.request(subUrl({ target: 'clash', url: vlessLink('Unlabeled Node') }));
        expect(res.status).toBe(200);
        const clashYaml = yaml.load(await res.text());
        expect(clashYaml.proxies[0]['ws-opts'].path).toBe('/ws?ed=2560');
    });

    it('accepts panel-provided regionProxyIp and regionProxyIpMode on /sub, /clash and /xray', async () => {
        const app = createTestApp();
        const link = vlessLink('[HK] Node 1', '/ws/proxyip=global.example.com?ed=2560');
        const params = {
            regionProxyIp: 'HK=hk-panel.example.com:443',
            regionProxyIpMode: 'append'
        };

        const appendRes = await app.request(subUrl({ target: 'clash', url: link, ...params }));
        expect(appendRes.status).toBe(200);
        expect(yaml.load(await appendRes.text()).proxies[0]['ws-opts'].path)
            .toBe('/ws/proxyip=global.example.com?ed=2560');

        const overwriteRes = await app.request(`http://localhost/clash?${new URLSearchParams({
            config: link, regionProxyIp: 'HK=hk-panel.example.com:443'
        })}`);
        expect(overwriteRes.status).toBe(200);
        expect(yaml.load(await overwriteRes.text()).proxies[0]['ws-opts'].path)
            .toBe('/ws/proxyip=hk-panel.example.com:443?ed=2560');

        const xrayRes = await app.request(`http://localhost/xray?${new URLSearchParams({
            config: link, ...params
        })}`);
        expect(xrayRes.status).toBe(200);
        const { decodeBase64 } = await import('../src/utils.js');
        expect(decodeBase64(await xrayRes.text())).toContain('global.example.com');
    });

    it('forwards regionProxyIp from the /subconverter config URL', async () => {
        const app = createTestApp();
        const configUrl = `http://localhost/subconverter?regionProxyIp=${encodeURIComponent('HK=hk-cfg.example.com')}`;
        const res = await app.request(subUrl({ target: 'clash', url: vlessLink('[HK] Node 1'), config: configUrl }));
        expect(res.status).toBe(200);
        expect(yaml.load(await res.text()).proxies[0]['ws-opts'].path)
            .toBe(`/ws/proxyip=hk-cfg.example.com?ed=2560`);
    });
});
