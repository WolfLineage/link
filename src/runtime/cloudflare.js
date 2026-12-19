import { CloudflareKVAdapter } from '../adapters/kv/cloudflareKv.js';

export function createCloudflareRuntime(env) {
    return {
        kv: env?.SUBLINK_KV ? new CloudflareKVAdapter(env.SUBLINK_KV) : null,
        assetFetcher: env?.ASSETS ? (request) => env.ASSETS.fetch(request) : null,
        logger: console,
        config: {
            proxyRouteSecrets: env?.PROXY_ROUTE_SECRETS || '',
            proxyRouteUuid: env?.UUID || env?.uuid || 'voxy-route'
        }
    };
}
