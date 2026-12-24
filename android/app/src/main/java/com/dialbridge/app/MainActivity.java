package com.dialbridge.app;

import android.content.Intent;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    public static volatile boolean isForeground = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DialBridgeAudioPlugin.class);
        registerPlugin(DialBridgePushPlugin.class);
        super.onCreate(savedInstanceState);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(
                    WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                            | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            );
        }

        DialBridgePushPlugin.captureCallIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        DialBridgePushPlugin.captureCallIntent(intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        isForeground = true;
        setVolumeControlStream(
                DialBridgeAudioPlugin.isCallAudioActive
                        ? AudioManager.STREAM_VOICE_CALL
                        : AudioManager.USE_DEFAULT_STREAM_TYPE
        );
    }

    @Override
    public void onPause() {
        isForeground = false;
        super.onPause();
    }
}
