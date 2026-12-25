const { withGradleProperties } = require('expo/config-plugins');

const MINIFY = 'android.enableMinifyInReleaseBuilds';

/**
 * Expo SDK 58 turns R8 on for Android release builds. It removes code it
 * cannot see being used, which only fails on a phone, and neither
 * react-native-maps nor react-native-android-widget ships keep rules.
 * Release builds stay unminified, as they were up to SDK 57.
 */
module.exports = (config) =>
  withGradleProperties(config, (next) => {
    next.modResults = next.modResults.filter(
      (item) => item.type !== 'property' || item.key !== MINIFY
    );
    next.modResults.push({ type: 'property', key: MINIFY, value: 'false' });
    return next;
  });
