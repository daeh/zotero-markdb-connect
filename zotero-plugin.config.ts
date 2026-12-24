import { cp } from 'node:fs/promises'
import { resolve } from 'node:path'

import { defineConfig } from 'zotero-plugin-scaffold'

import pkg from './package.json' with { type: 'json' }

const scaffoldTestVault = resolve('.scaffold/test/data/fixture-vault')
const testFixtureVault = resolve('tests/zotero/fixtures/vault')

export default defineConfig({
  source: ['src', 'addon'],
  dist: '.scaffold/build',
  name: pkg.config.addonName,
  id: pkg.config.addonID,
  namespace: pkg.config.addonRef,
  // Keep the XPI basename at markdb-connect.xpi to match update manifest links.
  xpiName: pkg.name,
  // The permanent `release` GitHub release serves the update feed; the frozen raw-main manifests only bridge
  // installs from before it.
  updateURL: `https://github.com/{{owner}}/{{repo}}/releases/download/release/${
    pkg.version.includes('-') ? 'update-beta.json' : 'update.json'
  }`,
  xpiDownloadLink: 'https://github.com/{{owner}}/{{repo}}/releases/download/v{{version}}/{{xpiName}}.xpi',

  build: {
    assets: ['addon/**/*.*'],
    define: {
      ...pkg.config,
      author: pkg.author,
      description: pkg.description,
      homepage: pkg.homepage,
      buildVersion: pkg.version,
      buildTime: '{{buildTime}}',
    },
    prefs: {
      prefix: pkg.config.prefsPrefix,
    },
    esbuildOptions: [
      {
        entryPoints: { [pkg.config.addonRef]: 'src/index.ts', preferences: 'src/preferences.ts' },
        define: {
          __env__: `"${process.env.NODE_ENV}"`,
        },
        bundle: true,
        format: 'iife',
        platform: 'browser',
        target: 'firefox153',
        outdir: '.scaffold/build/addon/content/scripts',
      },
    ],
    // The generated manifests supply only this release's entry (version, link, hash, range); the release script
    // prepends it to the live feed, which keeps every earlier entry.
    makeUpdateJson: {
      hash: true,
    },
  },

  test: {
    entries: 'tests/zotero',
    waitForPlugin: `() => Zotero.${pkg.config.addonInstance}.data.initialized`,
    prefs: {
      [`${pkg.config.prefsPrefix}.sourcedir`]: scaffoldTestVault,
      // Verify that startup repairs an invalid persisted debug mode.
      [`${pkg.config.prefsPrefix}.debugmode`]: 'invalid-test-value',
    },
    hooks: {
      'test:init': async () => {
        await cp(testFixtureVault, scaffoldTestVault, { recursive: true })
      },
    },
  },
})
