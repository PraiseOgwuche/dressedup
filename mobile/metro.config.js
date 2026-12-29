const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// The avatar engine ships as one self-contained page (see avatar-engine/).
config.resolver.assetExts.push('html');
// Its TypeScript source is bundled by esbuild, never by Metro.
config.resolver.blockList = [/avatar-engine\/.*/].concat(config.resolver.blockList ?? []);

module.exports = config;
