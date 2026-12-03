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

  return config;
};
