package com.dialbridge.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DialBridgeAudioPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
