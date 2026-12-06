// Web build only: react-native-webview does not run in the browser, so this renders an
// <iframe> with the same props the app uses (source.uri / source.html, onMessage, ref
// injectJavaScript). Pages inside call window.ReactNativeWebView.postMessage as on the phone.
/* eslint-disable @typescript-eslint/no-explicit-any */
import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import { View } from 'react-native'

const BRIDGE =
  '<script>window.ReactNativeWebView={postMessage:function(d){parent.postMessage({__rnwv:true,data:String(d)},"*")}};</script>'

type Props = {
  source?: { uri?: string; html?: string }
  onMessage?: (e: { nativeEvent: { data: string } }) => void
  onLoadEnd?: () => void
  onLoad?: () => void
  style?: any
  injectedJavaScript?: string
  [key: string]: any
}

export type WebView = { injectJavaScript: (code: string) => void; reload: () => void }

export const WebView = forwardRef<WebView, Props>(function WebView(props, ref) {
  const frame = useRef<HTMLIFrameElement | null>(null)
  const { source, onMessage, onLoad, onLoadEnd, style, injectedJavaScript } = props
  const html = source?.html
  const srcDoc = useMemo(() => {
    if (html == null) return undefined
    const extra = injectedJavaScript ? `<script>${injectedJavaScript}</script>` : ''
    return html.includes('<head>') ? html.replace('<head>', `<head>${BRIDGE}`) + extra : BRIDGE + html + extra
  }, [html, injectedJavaScript])

  useImperativeHandle(ref, () => ({
    injectJavaScript(code: string) {
      try {
        ;(frame.current?.contentWindow as any)?.eval(code)
      } catch {
        // a page from another site cannot be scripted from here
      }
    },
    reload() {
      if (frame.current) frame.current.src = frame.current.src
    },
  }))

  useEffect(() => {
    if (!onMessage) return
    const listener = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return
      const data = e.data && e.data.__rnwv ? e.data.data : e.data
      onMessage({ nativeEvent: { data: typeof data === 'string' ? data : JSON.stringify(data) } })
    }
    window.addEventListener('message', listener)
    return () => window.removeEventListener('message', listener)
  }, [onMessage])

  return (
    <View style={[{ flex: 1, overflow: 'hidden' }, style]}>
      {React.createElement('iframe', {
        ref: frame,
        src: srcDoc == null ? source?.uri : undefined,
        srcDoc,
        style: { border: 0, width: '100%', height: '100%' },
        onLoad: () => {
          onLoad?.()
          onLoadEnd?.()
        },
      })}
    </View>
  )
})

export default WebView
