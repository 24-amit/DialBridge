package com.dialbridge.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

public class CallNotificationReceiver extends BroadcastReceiver {
    public static final String ACTION_DECLINE = "com.dialbridge.app.ACTION_DECLINE_CALL";
    private static final String REJECT_URL = "https://dialbridge.onrender.com/reject-call";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION_DECLINE.equals(intent.getAction())) return;

        DialBridgeMessagingService.cancelIncomingCallNotification(context);

        final String callerId = intent.getStringExtra("incoming_call_from");
        final String callerName = intent.getStringExtra("incoming_call_name");
        final String calleeId = intent.getStringExtra("incoming_call_callee");
        final boolean isRandom = intent.getBooleanExtra("incoming_call_random", false);

        // Immediately notify live WebView if app is in memory
        DialBridgePushPlugin.emitCallAction("decline", callerId, callerName, isRandom);

        // Also notify backend over HTTP so caller stops ringing even when app is killed
        if (callerId != null && !callerId.isEmpty()) {
            final PendingResult pendingResult = goAsync();
            new Thread(() -> {
                HttpURLConnection conn = null;
                try {
                    JSONObject body = new JSONObject();
                    body.put("to", callerId);
                    if (calleeId != null && !calleeId.isEmpty()) {
                        body.put("from", calleeId);
                    }
                    byte[] payload = body.toString().getBytes(StandardCharsets.UTF_8);

                    conn = (HttpURLConnection) new URL(REJECT_URL).openConnection();
                    conn.setRequestMethod("POST");
                    conn.setConnectTimeout(5000);
                    conn.setReadTimeout(5000);
                    conn.setDoOutput(true);
                    conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(payload);
                    }
                    conn.getResponseCode();
                } catch (Exception ignored) {
                } finally {
                    if (conn != null) conn.disconnect();
                    pendingResult.finish();
                }
            }, "DialBridgeRejectCall").start();
        }
    }
}
