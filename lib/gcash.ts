import { Platform } from 'react-native'
import * as FileSystem from 'expo-file-system/legacy'
import * as MediaLibrary from 'expo-media-library/legacy'

import { Alert } from '@/components/AppAlert'
import { GCASH_QR_BASE64 } from '@/lib/gcashQrData'
import { businessName } from '@/lib/business'

// The GCash InstaPay QR that customers pay to (bundled with the app).
export const GCASH_QR_IMAGE = require('../assets/images/gcash-qr-crop.png')

// GCash has no link that opens a business payment, so the customer saves this
// QR to their gallery and uploads it inside GCash's own "Pay QR" screen.
//
// The image is written from base64 to a real file first: in the release app a
// bundled image has no file path, so handing it to the gallery directly fails.
export async function saveGcashQr() {
  if (Platform.OS === 'web') return saveGcashQrWeb()
  try {
    const permission = await MediaLibrary.requestPermissionsAsync(true)
    if (!permission.granted) {
      Alert.alert('Permission needed', 'Allow saving photos so the QR can be saved to your gallery, then try again.')
      return false
    }

    const target = `${FileSystem.cacheDirectory}${businessName().replace(/[^A-Za-z0-9]+/g, '-')}-GCash-QR.png`
    await FileSystem.writeAsStringAsync(target, GCASH_QR_BASE64, { encoding: FileSystem.EncodingType.Base64 })

    await MediaLibrary.saveToLibraryAsync(target)
    Alert.alert('QR saved', `The ${businessName()} GCash QR is in your gallery (Photos). Follow the steps below to pay with it.`)
    return true
  } catch (error: any) {
    console.warn('Saving the GCash QR failed:', error)
    Alert.alert(
      'Could not save the QR',
      `${error?.message ? `${error.message}\n\n` : ''}You can also take a screenshot of the QR on this screen and use that in GCash.`,
    )
    return false
  }
}

// Web app (iPhone home screen): download the image; on iPhone it opens in a new view where
// "Save to Photos" is one tap (long-press works too).
function saveGcashQrWeb() {
  try {
    const a = document.createElement('a')
    a.href = `data:image/png;base64,${GCASH_QR_BASE64}`
    a.download = `${businessName().replace(/[^A-Za-z0-9]+/g, '-')}-GCash-QR.png`
    document.body.appendChild(a)
    a.click()
    a.remove()
    Alert.alert('QR ready', 'If it opened as a picture, press and hold it, then tap "Save to Photos". You can also take a screenshot of the QR on this screen.')
    return true
  } catch {
    Alert.alert('Could not save the QR', 'Take a screenshot of the QR on this screen and use that in GCash.')
    return false
  }
}
