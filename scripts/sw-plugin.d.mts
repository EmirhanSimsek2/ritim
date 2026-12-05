import type { Plugin } from 'vite';

export interface ServiceWorkerPluginOptions {
  templatePath?: string;
  outFile?: string;
}

export function serviceWorkerPlugin(
  options?: ServiceWorkerPluginOptions,
): Plugin;
