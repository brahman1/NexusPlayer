module.exports = ({ config: incoming }) => {
  // Preserve Expo's normalized static config (including tool-supplied fields).
  // Clone nested plugin options so one variant cannot mutate the next one.
  const config = {
    ...incoming,
    plugins: (incoming.plugins ?? []).map((plugin) =>
      Array.isArray(plugin) ? [plugin[0], { ...plugin[1] }] : plugin,
    ),
  };
  const tvPlugin = (config.plugins ?? []).find(
    (plugin) => Array.isArray(plugin) && plugin[0] === '@react-native-tvos/config-tv',
  );

  if (tvPlugin) {
    tvPlugin[1].androidTVRequired = process.env.EXPO_TV === '1';
  }

  // Casting is for phones and tablets: a TV is the screen, so TV builds leave the Cast SDK out
  // (react-native.config.js keeps its native module out of them too).
  if (process.env.EXPO_TV !== '1') {
    config.plugins.push([
      'react-native-google-cast',
      {
        // Google's Default Media Receiver: plays HLS, MP4 and WebM without a registered receiver.
        receiverAppId: 'CC1AD845',
        expandedController: false,
        androidPlayServicesCastFrameworkVersion: '22.1.0',
      },
    ]);
  }

  return config;
};
