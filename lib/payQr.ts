import { Platform } from 'react-native'
import * as FileSystem from 'expo-file-system/legacy'
import * as MediaLibrary from 'expo-media-library/legacy'

import { Alert } from '@/components/AppAlert'
import { GCASH_QR_BASE64 } from '@/lib/gcashQrData'
import { BPI_QR_BASE64, GOTYME_QR_BASE64, MAYA_QR_BASE64 } from '@/lib/payQrData'
import { businessName } from '@/lib/business'

// Every QR way to pay (all InstaPay QRs). PKC 2026-12-15 added Maya, GoTyme and BPI next to GCash.
// The key is the payment method saved with the payment, so it must match the database list.
export type QrMethod = 'GCash' | 'Maya' | 'GoTyme' | 'BPI'

type Wallet = {
  label: string
  app: string
  image: number
  base64: string
  /** Where to find "pay with a saved QR" in that app. */
  scanStep: string
}

export const QR_WALLETS: Record<QrMethod, Wallet> = {
  GCash: {
    label: 'GCash',
    app: 'GCash',
    image: require('../assets/images/gcash-qr-crop.png'),
    base64: GCASH_QR_BASE64,
    scanStep: 'Open the GCash app and tap "QR" (Pay QR), then tap the gallery icon (Upload QR) and pick the saved QR.',
  },
  Maya: {
    label: 'Maya',
    app: 'Maya',
    image: require('../assets/images/maya-qr-crop.png'),
    base64: MAYA_QR_BASE64,
    scanStep: 'Open the Maya app and tap "Scan", then tap the gallery icon and pick the saved QR.',
  },
  GoTyme: {
    label: 'GoTyme',
    app: 'GoTyme Bank',
    image: require('../assets/images/gotyme-qr-crop.png'),
    base64: GOTYME_QR_BASE64,
    scanStep: 'Open the GoTyme Bank app, tap "Scan QR" (or Transfer > Scan QR), then upload the saved QR from your gallery.',
  },
  BPI: {
    label: 'BPI',
    app: 'BPI',
    image: require('../assets/images/bpi-qr-crop.png'),
    base64: BPI_QR_BASE64,
    scanStep: 'Open the BPI app, tap "QR" (Pay or Transfer via QR), then upload the saved QR from your gallery.',
  },
}

export const QR_METHODS = Object.keys(QR_WALLETS) as QrMethod[]

export function isQrMethod(method: string): method is QrMethod {
  return (QR_METHODS as string[]).includes(method)
}

/** How to pay with the saved QR, in order. */
export function qrSteps(method: QrMethod) {
  const w = QR_WALLETS[method]
  return [
    'Tap "Save QR to gallery" below.',
    w.scanStep,
    'Type the exact amount shown here, then confirm the payment.',
    `Take a screenshot of the ${w.app} receipt. Note the reference number.`,
    'Come back to this app, enter the reference number and attach the receipt.',
  ]
}

// The app has no link that opens a business payment, so the customer saves the QR to their
// gallery and uploads it inside the wallet's own QR screen. The image is written from base64 to
// a real file first: in the release app a bundled image has no file path.
export async function savePayQr(method: QrMethod) {
  const w = QR_WALLETS[method]
  const fileName = `${businessName().replace(/[^A-Za-z0-9]+/g, '-')}-${w.label}-QR.png`
  if (Platform.OS === 'web') return savePayQrWeb(w, fileName)
  try {
    const permission = await MediaLibrary.requestPermissionsAsync(true)
    if (!permission.granted) {
      Alert.alert('Permission needed', 'Allow saving photos so the QR can be saved to your gallery, then try again.')
      return false
    }
    const target = `${FileSystem.cacheDirectory}${fileName}`
    await FileSystem.writeAsStringAsync(target, w.base64, { encoding: FileSystem.EncodingType.Base64 })
    await MediaLibrary.saveToLibraryAsync(target)
    Alert.alert('QR saved', `The ${businessName()} ${w.label} QR is in your gallery (Photos). Follow the steps below to pay with it.`)
    return true
  } catch (error: any) {
    console.warn(`Saving the ${w.label} QR failed:`, error)
    Alert.alert(
      'Could not save the QR',
      `${error?.message ? `${error.message}\n\n` : ''}You can also take a screenshot of the QR on this screen and use that in ${w.app}.`,
    )
    return false
  }
}

// Web app (iPhone home screen): download the image; on iPhone it opens in a new view where
// "Save to Photos" is one tap (long-press works too).
function savePayQrWeb(w: Wallet, fileName: string) {
  try {
    const a = document.createElement('a')
    a.href = `data:image/png;base64,${w.base64}`
    a.download = fileName
    document.body.appendChild(a)
    a.click()
    a.remove()
    Alert.alert('QR ready', 'If it opened as a picture, press and hold it, then tap "Save to Photos". You can also take a screenshot of the QR on this screen.')
    return true
  } catch {
    Alert.alert('Could not save the QR', `Take a screenshot of the QR on this screen and use that in ${w.app}.`)
    return false
  }
}
