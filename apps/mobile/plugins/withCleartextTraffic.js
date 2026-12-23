const { withAndroidManifest } = require('expo/config-plugins');

/**
 * Allow HTTP connections to the local / Tailscale metal-p3 API in release builds
 * (Tailscale encrypts the transport via WireGuard).
 */
module.exports = function withCleartextTraffic(config) {
  return withAndroidManifest(config, (modConfig) => {
    const app = modConfig.modResults.manifest.application?.[0];
    if (app) {
      app.$['android:usesCleartextTraffic'] = 'true';
    }
    return modConfig;
  });
};
