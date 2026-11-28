import { afterEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const expo = createRequire(require.resolve('expo/package.json'));
const expoRequire = createRequire(expo.resolve('@expo/metro-config/package.json'));
const directories: string[] = [];

function temporaryProject(): string {
  const directory = mkdtempSync(join(tmpdir(), 'comail-build-test-'));
  directories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('Expo build dependency security', () => {
  it('keeps prototype keys from changing Expo config objects', async () => {
    const project = temporaryProject();
    const { modifyConfigAsync } = require('expo/config');
    const payload = () => JSON.parse('{"__proto__":{"unexpectedBuildSetting":true},"constructor":{"prototype":{"unexpectedBuildSetting":true}},"prototype":{"unexpectedBuildSetting":true}}');
    writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'config-fixture', version: '1.0.0' }));
    writeFileSync(join(project, 'app.json'), JSON.stringify({ expo: {
      name: 'Config fixture', slug: 'config-fixture',
      extra: { ...payload(), session: null }, ios: { supportsTablet: false }, plugins: ['first'],
    } }));
    const updated = await modifyConfigAsync(project, {
      extra: { ...payload(), session: payload() }, ios: { supportsTablet: true }, plugins: ['second'],
    }, { skipSDKVersionRequirement: true, skipPlugins: true });
    expect(updated.type).toBe('success');
    for (const result of [updated.config.extra, updated.config.extra.session]) {
      expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
      expect(result.unexpectedBuildSetting).toBeUndefined();
      expect(Object.hasOwn(result, '__proto__')).toBe(false);
    }
    expect(Object.prototype).not.toHaveProperty('unexpectedBuildSetting');
    expect(updated.config.ios.supportsTablet).toBe(true);
    expect(updated.config.plugins).toEqual(['first', 'second']);
  });

  it('rejects an ICNS chunk with zero length masquerading as a PNG without hanging', () => {
    // Run the parser in a child so a regression cannot hang the test runner.
    const result = spawnSync(process.execPath, ['-e', `
      const { createRequire } = require('node:module');
      const expo = createRequire(require.resolve('@expo/metro/package.json'));
      const { getAssetSize } = expo('metro/private/Assets');
      if (typeof getAssetSize !== 'function') process.exit(2);
      const content = Buffer.from('69636e73000000106963303700000000', 'hex');
      try { getAssetSize('png', content, 'malformed.png'); }
      catch { process.exit(0); }
      process.exit(1);
    `], { timeout: 5000, encoding: 'utf8' });
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
  }, 10_000);

  it('preserves PNG dimensions through Expo’s Metro wrapper', () => {
    const metroRequire = createRequire(require.resolve('@expo/metro/package.json'));
    const { getAssetSize } = metroRequire('metro/private/Assets');
    const pixel = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZqkAAAAASUVORK5CYII=',
      'base64',
    );
    expect(getAssetSize('png', pixel, 'pixel.png')).toEqual({ width: 1, height: 1 });
  });

  it('does not read a CSS-provided source map without a trusted input filename', () => {
    const project = temporaryProject();
    const map = join(project, 'private.map');
    writeFileSync(map, JSON.stringify({
      version: 3,
      sources: ['private.css'],
      names: [],
      mappings: 'AAAA',
      sourcesContent: ['synthetic private fixture'],
    }));
    const postcss = expoRequire('postcss');
    const input = new postcss.Input(`a{}\n/*# sourceMappingURL=${map} */`);
    expect(input.map?.text).toBeUndefined();
  });

  it('preserves Expo CSS plugin transforms', async () => {
    const project = temporaryProject();
    writeFileSync(join(project, 'postcss.config.js'), `
      module.exports = { plugins: [{
        postcssPlugin: 'comail-test',
        Declaration(declaration) {
          if (declaration.prop === 'color') declaration.value = 'blue';
        },
      }] };
    `);
    const { transformPostCssModule } = expoRequire('./build/transform-worker/postcss.js');
    const result = await transformPostCssModule(project, {
      src: 'a { color: red }',
      filename: join(project, 'test.css'),
    });
    expect(result.hasPostcss).toBe(true);
    expect(result.src).toBe('a { color: blue }');
  });
});
