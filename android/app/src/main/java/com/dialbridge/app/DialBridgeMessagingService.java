package com.dialbridge.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

public class DialBridgeMessagingService extends FirebaseMessagingService {

    public static final String CALL_CHANNEL_ID = "dialbridge_incoming_calls";
    public static final int INCOMING_CALL_NOTIFICATION_ID = 4101;

    @Override
    public void onNewToken(@NonNull String token) {
        super.onNewToken(token);
        getSharedPreferences("dialbridge_push", MODE_PRIVATE)
                .edit()
                .putString("fcm_token", token)
                .apply();
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        Map<String, String> data = remoteMessage.getData();
        if (data == null || data.isEmpty()) return;

        String type = data.get("type");
        if ("cancel_call".equals(type)) {
            cancelIncomingCallNotification(this);
            String callerId = data.get("callerId");
            DialBridgePushPlugin.emitCallAction("decline", callerId != null ? callerId : "", "", false);
            return;
        }
        if (!"incoming_call".equals(type)) return;

        // If the app UI is already open in foreground, Socket.IO shows the full-screen overlay directly
        if (MainActivity.isForeground) return;

        String from = data.get("callerId");
        if (from == null || from.isEmpty()) {
            from = data.get("from");
        }
        String fromName = data.get("callerName");
        if (fromName == null || fromName.isEmpty()) {
            fromName = data.get("fromName");
        }
        String calleeId = data.get("calleeId");
        boolean isRandom = "true".equals(data.get("isRandom"));
        String callType = "video".equals(data.get("callType")) ? "video" : "audio";
        String callerLabel = (fromName != null && !fromName.isEmpty())
                ? fromName
                : (from != null && !from.isEmpty() ? from : "DialBridge User");

        wakeScreenBriefly();
        showIncomingCallNotification(callerLabel, from, calleeId, isRandom, callType);
    }

    private void wakeScreenBriefly() {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                PowerManager.WakeLock wl = pm.newWakeLock(
                        PowerManager.PARTIAL_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP,
                        "DialBridge:IncomingCallWake"
                );
                wl.acquire(10_000L);
            }
        } catch (Exception ignored) {
        }
    }

    private void ensureCallChannel(NotificationManager manager) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;

        NotificationChannel existing = manager.getNotificationChannel(CALL_CHANNEL_ID);
        if (existing != null) return;

        Uri ringtoneUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();

        NotificationChannel channel = new NotificationChannel(
                CALL_CHANNEL_ID,
                "Incoming Calls",
                NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Full-screen incoming voice and video call alerts");
        channel.setSound(ringtoneUri, attrs);
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[]{0, 400, 200, 400});
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        channel.setBypassDnd(true);
        manager.createNotificationChannel(channel);
    }

    private Intent buildMainActivityCallIntent(String action, String callerId, String callerLabel, String calleeId, boolean isRandom, String callType) {
        Intent intent = new Intent(this, MainActivity.class);
        intent.setAction(action);
        intent.setFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP
        );
        intent.putExtra("incoming_call_action", "com.dialbridge.app.ACTION_ANSWER_CALL".equals(action) ? "answer" : "show");
        intent.putExtra("incoming_call_from", callerId != null ? callerId : "");
        intent.putExtra("incoming_call_name", callerLabel != null ? callerLabel : "");
        intent.putExtra("incoming_call_callee", calleeId != null ? calleeId : "");
        intent.putExtra("incoming_call_random", isRandom);
        intent.putExtra("incoming_call_type", "video".equals(callType) ? "video" : "audio");
        return intent;
    }

    private void showIncomingCallNotification(String callerLabel, String from, String calleeId, boolean isRandom, String callType) {
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;

        ensureCallChannel(manager);

        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }

        Intent showIntent = buildMainActivityCallIntent(
                "com.dialbridge.app.ACTION_SHOW_CALL",
                from,
                callerLabel,
                calleeId,
                isRandom,
                callType
        );
        PendingIntent showPendingIntent = PendingIntent.getActivity(this, 0, showIntent, flags);

        Intent answerIntent = buildMainActivityCallIntent(
                "com.dialbridge.app.ACTION_ANSWER_CALL",
                from,
                callerLabel,
                calleeId,
                isRandom,
                callType
        );
        PendingIntent answerPendingIntent = PendingIntent.getActivity(this, 2, answerIntent, flags);

        Intent declineIntent = new Intent(this, CallNotificationReceiver.class);
        declineIntent.setAction(CallNotificationReceiver.ACTION_DECLINE);
        declineIntent.putExtra("incoming_call_from", from != null ? from : "");
        declineIntent.putExtra("incoming_call_name", callerLabel != null ? callerLabel : "");
        declineIntent.putExtra("incoming_call_callee", calleeId != null ? calleeId : "");
        declineIntent.putExtra("incoming_call_random", isRandom);
        declineIntent.putExtra("incoming_call_type", "video".equals(callType) ? "video" : "audio");
        PendingIntent declinePendingIntent = PendingIntent.getBroadcast(this, 1, declineIntent, flags);

        Uri ringtoneUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        boolean isVideo = "video".equals(callType);
        String title = isRandom
                ? (isVideo ? "Incoming Random Video Call" : "Incoming Random Call")
                : (isVideo ? "Incoming Video Call" : "Incoming DialBridge Call");

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CALL_CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title)
                .setContentText(callerLabel)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setSound(ringtoneUri)
                .setVibrate(new long[]{0, 400, 200, 400})
                .setOngoing(true)
                .setAutoCancel(true)
                .setTimeoutAfter(35_000L)
                .setContentIntent(showPendingIntent)
                .setFullScreenIntent(showPendingIntent, true)
                .addAction(0, "Decline", declinePendingIntent)
                .addAction(0, "Answer", answerPendingIntent);

        manager.notify(INCOMING_CALL_NOTIFICATION_ID, builder.build());
    }

    public static void cancelIncomingCallNotification(Context context) {
        NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) {
            manager.cancel(INCOMING_CALL_NOTIFICATION_ID);
        }
    }
}
