// Web build only (iPhone home-screen app): phone notifications do not exist in the
// browser. Every call is a harmless no-op so shared screens run unchanged. metro.config.js
// swaps this in for 'expo-notifications' when bundling for web.
/* eslint-disable @typescript-eslint/no-unused-vars, @typescript-eslint/no-explicit-any */
const sub = { remove() {} }
const denied = { status: 'denied', granted: false, canAskAgain: false, expires: 'never' }

export type EventSubscription = { remove(): void }
export const AndroidImportance = { MIN: 1, LOW: 2, DEFAULT: 3, HIGH: 4, MAX: 5 } as const
export const AndroidNotificationVisibility = { PUBLIC: 1, PRIVATE: 0, SECRET: -1 } as const
export const SchedulableTriggerInputTypes = {
  DATE: 'date', DAILY: 'daily', WEEKLY: 'weekly', MONTHLY: 'monthly', YEARLY: 'yearly', TIME_INTERVAL: 'timeInterval', CALENDAR: 'calendar',
} as const

export function addNotificationReceivedListener(_l: any): EventSubscription { return sub }
export function addNotificationResponseReceivedListener(_l: any): EventSubscription { return sub }
export function addPushTokenListener(_l: any): EventSubscription { return sub }
export async function cancelAllScheduledNotificationsAsync() {}
export async function dismissNotificationAsync(_id: string) {}
export async function getDevicePushTokenAsync(): Promise<any> { throw new Error('Push notifications are not available in the web app.') }
export async function getExpoPushTokenAsync(_o?: any): Promise<any> { throw new Error('Push notifications are not available in the web app.') }
export async function getPermissionsAsync(): Promise<any> { return denied }
export async function requestPermissionsAsync(_o?: any): Promise<any> { return denied }
export async function getPresentedNotificationsAsync(): Promise<any[]> { return [] }
export async function scheduleNotificationAsync(_r: any): Promise<string> { return '' }
export async function setBadgeCountAsync(_n: number) { return false }
export async function setNotificationCategoryAsync(_id: string, _a: any, _o?: any) { return null }
export async function setNotificationChannelAsync(_id: string, _c: any) { return null }
export function setNotificationHandler(_h: any) {}
export function useLastNotificationResponse(): any { return undefined }
