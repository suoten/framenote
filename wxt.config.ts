import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'FrameNote - YouTube to Obsidian & Notion',
    description:
      'Capture timestamped YouTube screenshots, extract transcripts, and export clean notes to Obsidian & Notion.',
    permissions: ['sidePanel', 'activeTab', 'storage', 'scripting'],
    host_permissions: ['*://*.youtube.com/*', 'https://api.notion.com/*'],
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
    action: {
      default_title: 'Open FrameNote',
      default_icon: {
        16: 'icon/16.png',
        32: 'icon/32.png',
        48: 'icon/48.png',
        128: 'icon/128.png',
      },
    },
    commands: {
      'capture-frame': {
        suggested_key: {
          default: 'Alt+Shift+S',
          mac: 'Alt+Shift+S',
        },
        description: 'Capture current YouTube video frame with timestamp',
      },
    },
  },
});
