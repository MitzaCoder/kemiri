package io.github.mitzacoder.kemiri

import okhttp3.WebSocket
import okhttp3.WebSocketListener

/** MockWebServer waits for both halves of the close handshake before its socket worker can exit. */
internal abstract class MockServerWebSocketListener : WebSocketListener() {
    final override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
        webSocket.close(code, reason)
    }
}
