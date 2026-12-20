import { describe, it, expect } from 'vitest';
import { formLogicFn } from '../src/components/formLogic.js';

describe('formLogic toString fix', () => {
  it('includes parseSurgeConfigInput definition in toString output', () => {
    const fnString = formLogicFn.toString();

    // Verify the function references parseSurgeConfigInput
    expect(fnString).toContain('parseSurgeConfigInput');

    // Verify the arrow function definitions ARE included
    expect(fnString).toMatch(/(?:const|var|let)\s+parseSurgeConfigInput\s*=/);
    expect(fnString).toMatch(/(?:const|var|let)\s+parseSurgeValue\s*=/);
    expect(fnString).toMatch(/(?:const|var|let)\s+convertSurgeIniToJson\s*=/);
  });

  it('does not contain __name calls that break in browser runtime', () => {
    const fnString = formLogicFn.toString();
    // Ensure no function declarations that esbuild would inject __name() for
    expect(fnString).not.toMatch(/^\s*function\s+parseSurgeValue\b/m);
    expect(fnString).not.toMatch(/^\s*function\s+convertSurgeIniToJson\b/m);
    expect(fnString).not.toMatch(/^\s*function\s+parseSurgeConfigInput\b/m);
  });

  it('formData() returns a valid Alpine data object', () => {
    // Simulate browser global environment using Function constructor
    const fakeWindow = { APP_TRANSLATIONS: {}, PREDEFINED_RULE_SETS: {}, location: { origin: 'https://example.com' }, APP_LANG: 'zh-CN' };
    const fn = new Function('window', '(' + formLogicFn.toString() + ')(); return window;');
    const result = fn(fakeWindow);
    const data = result.formData();
    expect(typeof data.submitForm).toBe('function');
    expect(typeof data.toggleAccordion).toBe('function');
    expect(data.showAdvanced).toBe(false);
  });

  it('builds and parses EDT-style proxy route rows', () => {
    const fakeWindow = { APP_TRANSLATIONS: {}, PREDEFINED_RULE_SETS: {}, location: { origin: 'https://example.com' }, APP_LANG: 'zh-CN' };
    const fn = new Function('window', '(' + formLogicFn.toString() + ')(); return window;');
    const data = fn(fakeWindow).formData();

    data.proxyRouteRows = [
      { region: '🇯🇵', mode: 'proxyip', host: 'jp-proxy.example.com', port: '443', username: '', password: '', scope: 'fallback' },
      { region: 'US', mode: 'socks5', host: 'us-proxy.example.com', port: '1080', username: 'u', password: 'p', scope: 'global' }
    ];

    expect(data.buildProxyRoutesText(data.proxyRouteRows)).toBe(
      'jp=proxyip://jp-proxy.example.com:443\nUS=socks5://u:p@us-proxy.example.com:1080,global'
    );

    const rows = data.parseProxyRouteRows('HK=proxyip://hk.example.com:443\nUS=socks5://u:p@us.example.com:1080,global');
    expect(rows[0]).toMatchObject({ region: 'HK', mode: 'proxyip', host: 'hk.example.com', port: '443', scope: 'fallback' });
    expect(rows[1]).toMatchObject({ region: 'US', mode: 'socks5', host: 'us.example.com', port: '1080', username: 'u', password: 'p', scope: 'global' });
  });
});
