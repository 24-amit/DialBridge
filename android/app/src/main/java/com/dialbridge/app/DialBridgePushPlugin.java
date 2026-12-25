package com.dialbridge.app;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.firebase.messaging.FirebaseMessaging;

@CapacitorPlugin(
        name = "DialBridgePush",
        permissions = {
                @Permission(
                        alias = "notifications",
                        strings = { Manifest.permission.POST_NOTIFICATIONS }
                )
        }
)
public class DialBridgePushPlugin extends Plugin {

    private static volatile DialBridgePushPlugin activeInstance = null;
    private static volatile JSObject pendingCallAction = null;
    private static final long ACTION_TTL_MS = 45_000L;

    @Override
    public void load() {
        super.load();
        activeInstance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.handleOnDestroy();
    }

    public static void captureCallIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getStringExtra("incoming_call_action");
        if (action == null || action.isEmpty()) return;

        String from = intent.getStringExtra("incoming_call_from");
        String fromName = intent.getStringExtra("incoming_call_name");
        boolean isRandom = intent.getBooleanExtra("incoming_call_random", false);
        String callType = intent.getStringExtra("incoming_call_type");

        // Clear extras so configuration changes do not replay the action
        intent.removeExtra("incoming_call_action");
        intent.removeExtra("incoming_call_from");
        intent.removeExtra("incoming_call_name");
        intent.removeExtra("incoming_call_random");
        intent.removeExtra("incoming_call_callee");
        intent.removeExtra("incoming_call_type");

        emitCallAction(action, from, fromName, isRandom, callType);
    }

    public static void emitCallAction(String action, String from, String fromName, boolean isRandom) {
        emitCallAction(action, from, fromName, isRandom, "audio");
    }

    public static void emitCallAction(String action, String from, String fromName, boolean isRandom, String callType) {
        JSObject data = new JSObject();
        data.put("action", action != null ? action : "show");
        data.put("from", from != null ? from : "");
        data.put("fromName", fromName != null ? fromName : "");
        data.put("isRandom", isRandom);
        data.put("callType", "video".equals(callType) ? "video" : "audio");
        data.put("ts", System.currentTimeMillis());

        pendingCallAction = data;

        DialBridgePushPlugin instance = activeInstance;
        if (instance != null) {
            instance.notifyListeners("callAction", data, true);
        }
    }

    public static void emitCallActionIfLive(String action, String from) {
        DialBridgePushPlugin instance = activeInstance;
        if (instance == null) return;

        JSObject data = new JSObject();
        data.put("action", action != null ? action : "cancel");
        data.put("from", from != null ? from : "");
        data.put("fromName", "");
        data.put("isRandom", false);
        data.put("callType", "audio");
        data.put("ts", System.currentTimeMillis());

        instance.notifyListeners("callAction", data, true);
    }

    @PluginMethod
    public void consumePendingCallAction(PluginCall call) {
        JSObject action = pendingCallAction;
        pendingCallAction = null;

        if (action == null) {
            call.resolve(new JSObject());
            return;
        }

        long ts = action.optLong("ts", 0L);
        if (ts > 0L && (System.currentTimeMillis() - ts) > ACTION_TTL_MS) {
            call.resolve(new JSObject());
            return;
        }

        call.resolve(action);
    }

    @PluginMethod
    public void requestPermissionAndGetToken(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            boolean granted = ContextCompat.checkSelfPermission(
                    getContext(),
                    Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED;

            if (!granted) {
                requestPermissionForAlias("notifications", call, "notificationsPermsCallback");
                return;
            }
        }
        fetchToken(call);
    }

    @PermissionCallback
    private void notificationsPermsCallback(PluginCall call) {
        // Still fetch token so caller receives push when user enables notifications later
        fetchToken(call);
    }

    private void fetchToken(PluginCall call) {
        try {
            FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
                if (!task.isSuccessful() || task.getResult() == null) {
                    String cached = getContext()
                            .getSharedPreferences("dialbridge_push", 0)
                            .getString("fcm_token", null);
                    JSObject ret = new JSObject();
                    ret.put("token", cached);
                    ret.put("permissionGranted", hasNotificationPermission());
                    call.resolve(ret);
                    return;
                }

                String token = task.getResult();
                getContext()
                        .getSharedPreferences("dialbridge_push", 0)
                        .edit()
                        .putString("fcm_token", token)
                        .apply();

                JSObject ret = new JSObject();
                ret.put("token", token);
                ret.put("permissionGranted", hasNotificationPermission());
                call.resolve(ret);
            });
        } catch (Exception e) {
            call.reject("Failed to retrieve FCM token: " + e.getMessage(), e);
        }
    }

    private boolean hasNotificationPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true;
        return getPermissionState("notifications") == PermissionState.GRANTED;
    }

    @PluginMethod
    public void clearCallNotification(PluginCall call) {
        DialBridgeMessagingService.cancelIncomingCallNotification(getContext());
        call.resolve();
    }
}
