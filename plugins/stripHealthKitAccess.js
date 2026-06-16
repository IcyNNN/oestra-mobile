/**
 * Runs after @kayzmann/expo-healthkit + react-native-health: both set
 * com.apple.developer.healthkit.access = [] which triggers "Verifiable Health Records" provisioning.
 * Drop the key when empty; keep non-empty (e.g. clinical health-records) if added later.
 */
const { withEntitlementsPlist } = require("@expo/config-plugins");

module.exports = function withStripPlaceholderHealthKitAccess(config) {
  return withEntitlementsPlist(config, (mod) => {
    const access = mod.modResults["com.apple.developer.healthkit.access"];
    if (Array.isArray(access) && access.length === 0) {
      delete mod.modResults["com.apple.developer.healthkit.access"];
    }
    return mod;
  });
};
