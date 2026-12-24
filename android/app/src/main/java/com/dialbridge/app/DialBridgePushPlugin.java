package com.dialbridge.app;

import android.Manifest;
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
