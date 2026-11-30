import * as ImagePicker from 'expo-image-picker'

import { supabase } from '@/lib/supabase'
import { photoBytes } from '@/lib/photoBytes'

// Photos and the customer's signature for a job. Files go in the private
// client-media bucket under jobs/<client id>/<job id>/ and each one gets a row
// in repair_photos, which the customer can read for their own jobs.

export type EvidenceType = 'before' | 'after' | 'signature'

export type Stroke = { x: number; y: number }[]

const BUCKET = 'client-media'

// Photos picked from the gallery (not taken just now). They may be old, so their
// file name says "gallery" and staff see a "from gallery" label on the web.
const galleryUris = new Set<string>()

/**
 * Opens the camera, or the gallery when `source` is 'gallery' (or the camera is
 * not allowed), and returns the chosen photo.
 */
export async function takePhoto(source: 'camera' | 'gallery' = 'camera'): Promise<{ uri: string; name: string; fromGallery: boolean } | null> {
  const camera = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : { granted: false }
  const result = camera.granted
    ? await ImagePicker.launchCameraAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.6 })
    : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.6 })
  if (result.canceled || !result.assets?.[0]?.uri) return null
  const asset = result.assets[0]
  const fromGallery = !camera.granted
  if (fromGallery) galleryUris.add(asset.uri)
  return { uri: asset.uri, name: asset.fileName || `photo-${Date.now()}.jpg`, fromGallery }
}

async function record(clientId: string, repairId: string, type: EvidenceType, path: string) {
  const { error } = await supabase.from('repair_photos').insert({ repair_id: repairId, photo_type: type, storage_path: path })
  if (error) throw error
}

export async function uploadJobPhoto(clientId: string, repairId: string, type: 'before' | 'after', uri: string) {
  const bytes = await photoBytes(uri)
  const path = `jobs/${clientId}/${repairId}/${type}-${galleryUris.has(uri) ? 'gallery-' : ''}${Date.now()}.jpg`
  const { error } = await supabase.storage.from(BUCKET).upload(path, bytes, { contentType: 'image/jpeg', upsert: false })
  if (error) throw error
  await record(clientId, repairId, type, path)
}

/** Uploads the signature file (drawn strokes as a small JSON file) and returns its path. */
async function putSignature(clientId: string, repairId: string, strokes: Stroke[], signedBy: string) {
  const body = JSON.stringify({ signedBy, signedAt: new Date().toISOString(), strokes })
  const path = `jobs/${clientId}/${repairId}/signature-${Date.now()}.json`
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(path, new TextEncoder().encode(body).buffer as ArrayBuffer, { contentType: 'application/json', upsert: false })
  if (error) throw error
  return path
}

/** Signed by the customer in front of the technician. */
export async function uploadSignature(clientId: string, repairId: string, strokes: Stroke[], signedBy: string) {
  const path = await putSignature(clientId, repairId, strokes, signedBy)
  await record(clientId, repairId, 'signature', path)
}

/** Signed by the customer in their own app: the database records it and finishes the job. */
export async function signOffOwnJob(clientId: string, repairId: string, strokes: Stroke[], signedBy: string) {
  const path = await putSignature(clientId, repairId, strokes, signedBy)
  const { error } = await supabase.rpc('sign_off_job', { p_repair: repairId, p_path: path })
  if (error) throw error
}

export type JobPhoto = { id: string; photo_type: string; url: string }

/** Before/after photos of a job with short-lived links. */
export async function loadJobPhotos(repairId: string): Promise<{ photos: JobPhoto[]; signed: boolean }> {
  const { data } = await supabase.from('repair_photos').select('id, photo_type, storage_path').eq('repair_id', repairId).order('created_at')
  const rows = data || []
  const photos: JobPhoto[] = []
  for (const row of rows) {
    if (row.photo_type !== 'before' && row.photo_type !== 'after') continue
    const { data: signed } = await supabase.storage.from(BUCKET).createSignedUrl(row.storage_path, 3600)
    if (signed?.signedUrl) photos.push({ id: row.id, photo_type: row.photo_type, url: signed.signedUrl })
  }
  return { photos, signed: rows.some((row) => row.photo_type === 'signature') }
}
