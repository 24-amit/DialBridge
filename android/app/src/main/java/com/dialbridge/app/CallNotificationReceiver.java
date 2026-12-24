package com.dialbridge.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class CallNotificationReceiver extends BroadcastReceiver {
    public static final String ACTION_DECLINE = "com.dialbridge.app.ACTION_DECLINE_CALL";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        if (ACTION_DECLINE.equals(intent.getAction())) {
            DialBridgeMessagingService.cancelIncomingCallNotification(context);
        }
    }
}
