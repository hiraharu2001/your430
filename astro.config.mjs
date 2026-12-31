import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';

export default defineConfig({
  // ja: 画像はすべて mzstatic の URL をそのまま使うため、Cloudflare Images は使わない。
  adapter: cloudflare({ imageService: 'passthrough' }),
});
