import AsyncStorage from '@react-native-async-storage/async-storage'
import * as FileSystem from 'expo-file-system/legacy'
import { Platform } from 'react-native'
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'

import { supabase } from '@/lib/supabase'
import { isNetworkError, planErrorText } from '@/lib/errors'

// Cash a collector took, kept on the phone until it reaches Accounting. With no
// signal it waits here and goes out when the connection returns. Each one has its
// own id (ref), so sending it twice never makes two payments, and the receipt
// photo is copied into the app's own storage so the phone cannot clear it first.

export type Collection = {
  ref: string
  /** The collector who took the cash. Only they can send it (a shared phone never mixes them up). */
  ownerId: string
  billingId: string
  clientId: string
  billRef: string | null
  customerName: string | null
  amount: number
  paidBy: string
  photo: string
  latitude: number | null
  longitude: number | null
  capturedAt: string
  /** Set once the photo is uploaded, so a retry does not upload it again. */
  proofPath?: string
  lastError?: string
}

const KEY = 'collect-queue:v1'
let flushing = false

export function newRef() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

async function read(): Promise<Collection[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY)
    const list = raw ? (JSON.parse(raw) as Collection[]) : []
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

async function write(list: Collection[]) {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(list))
  } catch {
    throw new Error('Could not save this payment on your phone. Free some space and try again.')
  }
}

/** What the signed-in collector still has on this phone. */
export async function queuedCollections() {
  const { data } = await supabase.auth.getSession()
  const userId = data.session?.user.id
  return (await read()).filter((c) => c.ownerId === userId)
}

async function asDataUrl(uri: string): Promise<string> {
  if (uri.startsWith('data:')) return uri
  const blob = await (await fetch(uri)).blob()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the photo.'))
    reader.readAsDataURL(blob)
  })
}

async function deletePhoto(uri: string) {
  if (Platform.OS === 'web') return // it leaves with its list entry
  await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {})
}

/** Shrinks the camera photo (receipts stay readable) and keeps a copy that survives until it is sent. */
export async function keepPhoto(uri: string, ref: string) {
  let source = uri
  const maxSide = Platform.OS === 'web' ? 1280 : 1600 // browsers give the waiting list only about 5 MB
  try {
    const context = ImageManipulator.manipulate(uri)
    const first = await context.renderAsync()
    if (Math.max(first.width, first.height) > maxSide) {
      context.resize(first.width >= first.height ? { width: maxSide } : { height: maxSide })
    }
    const image = await context.renderAsync()
    source = (await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.7 })).uri
  } catch {
    // keep the original photo
  }
  if (Platform.OS === 'web') return asDataUrl(source) // a browser has no app folder: the photo is kept in the list itself
  const target = `${FileSystem.documentDirectory}collect-${ref}.jpg`
  await FileSystem.deleteAsync(target, { idempotent: true }) // a retake replaces the first photo
  await FileSystem.copyAsync({ from: source, to: target })
  return target
}

async function sendOne(item: Collection, userId: string): Promise<Collection> {
  let next = { ...item }
  if (!next.proofPath) {
    const path = `${userId}/${item.clientId}/${item.ref}-collected.jpg`
    const bytes = await (await fetch(item.photo)).arrayBuffer()
    const { error } = await supabase.storage
      .from('payment-proofs')
      .upload(path, bytes, { contentType: 'image/jpeg', upsert: false })
    // Uploaded on an earlier try whose answer was lost: that is fine.
    if (error && !/exists|duplicate/i.test(error.message)) throw error
    next = { ...next, proofPath: path }
  }
  const { error } = await supabase.rpc('collector_submit_cash', {
    p_billing_id: item.billingId,
    p_amount: item.amount,
    p_paid_by: item.paidBy,
    p_proof_path: next.proofPath,
    p_latitude: item.latitude,
    p_longitude: item.longitude,
    p_captured_at: item.capturedAt,
    p_client_ref: item.ref,
  })
  if (error) {
    const failed = { ...next, lastError: planErrorText(error) ?? error.message }
    ;(failed as Collection & { networkError?: boolean }).networkError = isNetworkError(error)
    throw Object.assign(new Error(error.message), { item: failed })
  }
  return next
}

/** Adds a payment to the phone's list and tries to send everything waiting. */
export async function queueCollection(item: Collection) {
  const list = await read()
  await write([...list.filter((c) => c.ref !== item.ref), item])
  return flushCollections()
}

/**
 * Sends what is waiting, oldest first. A payment the server refuses (for example the
 * bill was paid meanwhile) stays with its reason until the collector removes it.
 */
export async function flushCollections(): Promise<{ sent: number; waiting: number; offline: boolean; refused: string[] }> {
  if (flushing) return { sent: 0, waiting: (await queuedCollections()).length, offline: false, refused: [] }
  flushing = true
  let sent = 0
  let offline = false
  const refused: string[] = []
  try {
    const { data } = await supabase.auth.getUser()
    const userId = data.user?.id
    let list = await read()
    if (!userId) return { sent: 0, waiting: list.length, offline: false, refused }

    for (const item of list.filter((c) => c.ownerId === userId)) {
      try {
        await sendOne(item, userId)
        list = list.filter((c) => c.ref !== item.ref)
        await write(list)
        await deletePhoto(item.photo)
        sent += 1
      } catch (error) {
        const failed = (error as { item?: Collection & { networkError?: boolean } }).item
        if (isNetworkError(error) || failed?.networkError) {
          offline = true
          if (failed) list = list.map((c) => (c.ref === item.ref ? { ...failed, lastError: undefined } : c))
          await write(list)
          break
        }
        const reason = failed?.lastError || (error instanceof Error ? error.message : 'Could not send.')
        refused.push(`${item.customerName || 'Customer'}: ${reason}`)
        list = list.map((c) => (c.ref === item.ref ? { ...(failed || item), lastError: reason } : c))
        await write(list)
      }
    }
    return { sent, waiting: list.filter((c) => c.ownerId === userId).length, offline, refused }
  } finally {
    flushing = false
  }
}

/** Removes a payment the server refused (the collector gives the cash to Accounting with a note). */
export async function discardCollection(ref: string) {
  const list = await read()
  const item = list.find((c) => c.ref === ref)
  await write(list.filter((c) => c.ref !== ref))
  if (item) await deletePhoto(item.photo)
}
