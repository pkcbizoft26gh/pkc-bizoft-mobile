// The same app also builds for the web (iPhone users add it to the home screen, no App
// Store). Phone-only modules are swapped for harmless web stand-ins in web-stubs/; the
// Android build is unchanged.
const path = require('path')
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
const WEB_STUBS = {
  'expo-notifications': 'web-stubs/expo-notifications.ts',
  'expo-local-authentication': 'web-stubs/expo-local-authentication.ts',
  'expo-intent-launcher': 'web-stubs/expo-intent-launcher.ts',
  'react-native-webview': 'web-stubs/react-native-webview.tsx',
}
const original = config.resolver.resolveRequest
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === 'web' && WEB_STUBS[moduleName]) {
    return { type: 'sourceFile', filePath: path.join(__dirname, WEB_STUBS[moduleName]) }
  }
  return (original || context.resolveRequest)(context, moduleName, platform)
}
module.exports = config
