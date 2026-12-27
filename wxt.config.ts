import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'wxt';
import { thirdPartyNotices } from './notices';
import { MATCHES } from './src/providers/matches';

export default defineConfig({
  // Not a dot-folder: macOS file pickers hide `.output`, so "Load unpacked" could not select it.
  outDir: 'dist',
  modules: ['@wxt-dev/module-react'],
  imports: false,
  zip: { excludeSources: ['docs/**'] },
  hooks: {
    'build:publicAssets': ({ config }, files) => {
      files.push(
        { relativeDest: 'LICENSE.txt', contents: readFileSync(join(config.root, 'LICENSE'), 'utf8') },
        { relativeDest: 'THIRD-PARTY-NOTICES.txt', contents: thirdPartyNotices(config.root) },
      );
    },
  },
  manifest: ({ browser }) => ({
    name: 'Hydrascope',
    description: 'Send one research task to several AI chats and keep every answer as Markdown.',
    permissions: ['storage', 'unlimitedStorage', 'alarms', 'notifications'],
    host_permissions: MATCHES,
    action: { default_title: 'Open Hydrascope' },
    ...(browser === 'firefox' && {
      browser_specific_settings: {
        gecko: {
          id: 'hydrascope@sirdank',
          strict_min_version: '140.0',
          // Prompts are sent to the AI sites the user picks. Verify categories before AMO submission.
          data_collection_permissions: { required: ['websiteContent'] },
        },
      },
    }),
  }),
});
