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

  it('restores row editors from legacy presets without row arrays', () => {
    const fakeWindow = { APP_TRANSLATIONS: {}, PREDEFINED_RULE_SETS: {}, location: { origin: 'https://example.com' }, APP_LANG: 'zh-CN' };
    const fn = new Function('window', '(' + formLogicFn.toString() + ')(); return window;');
    const data = fn(fakeWindow).formData();

    data._applySnapshot({
      keywordEmoji: 'JP 🇯🇵 replace',
      keywordDomains: 'HK=hk-1.pages.dev\nHK=hk-2.pages.dev'
    });

    expect(data.keywordEmojiRows).toMatchObject([{ keyword: 'JP', emoji: '🇯🇵', mode: 'replace' }]);
    expect(data.keywordDomainRows).toMatchObject([{ keyword: 'HK', domains: 'hk-1.pages.dev; hk-2.pages.dev' }]);
  });

  it('builds and parses EDT-style proxy route rows', () => {
    const fakeWindow = { APP_TRANSLATIONS: {}, PREDEFINED_RULE_SETS: {}, location: { origin: 'https://example.com' }, APP_LANG: 'zh-CN' };
    const fn = new Function('window', '(' + formLogicFn.toString() + ')(); return window;');
    const data = fn(fakeWindow).formData();

    data.proxyRouteRows = [
      { region: '🇯🇵', mode: 'proxyip', endpoint: 'jp-proxy.example.com:443', username: '', password: '', scope: 'fallback' },
      { region: 'US', mode: 'socks5', endpoint: 'us-proxy.example.com:1080', username: 'u', password: 'p', scope: 'global' },
      { region: 'SG', mode: 'socks5', endpoint: 'sg-proxy.example.com:1080', username: '', password: '', scope: 'fallback' }
    ];

    expect(data.buildProxyRoutesText(data.proxyRouteRows)).toBe(
      'jp=proxyip://jp-proxy.example.com:443\nUS=socks5://u:p@us-proxy.example.com:1080,global\nSG=socks5://sg-proxy.example.com:1080'
    );

    const rows = data.parseProxyRouteRows('HK=proxyip://hk.example.com:443\nUS=socks5://u:p@us.example.com:1080,global\nSG=socks5://sg.example.com:1080');
    expect(rows[0]).toMatchObject({ region: 'HK', mode: 'proxyip', endpoint: 'hk.example.com:443', scope: 'fallback' });
    expect(rows[1]).toMatchObject({ region: 'US', mode: 'socks5', endpoint: 'us.example.com:1080', username: 'u', password: 'p', scope: 'global' });
    expect(rows[2]).toMatchObject({ region: 'SG', mode: 'socks5', endpoint: 'sg.example.com:1080', username: '', password: '' });
  });
});
