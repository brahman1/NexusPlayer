// TV builds leave the Google Cast SDK out: a TV is the screen, not a remote for one (see app.config.js).
module.exports = {
  dependencies: process.env.EXPO_TV === '1'
    ? { 'react-native-google-cast': { platforms: { android: null, ios: null } } }
    : {},
};
