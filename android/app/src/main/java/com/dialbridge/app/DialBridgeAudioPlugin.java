package com.dialbridge.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.List;

@CapacitorPlugin(name = "DialBridgeAudio")
public class DialBridgeAudioPlugin extends Plugin {

    private AudioFocusRequest focusRequest;

    private void requestVoiceFocus(AudioManager audioManager) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (focusRequest == null) {
                AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build();
                focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                        .setAudioAttributes(attrs)
                        .setAcceptsDelayedFocusGain(false)
                        .setWillPauseWhenDucked(false)
                        .build();
            }
            audioManager.requestAudioFocus(focusRequest);
        } else {
            audioManager.requestAudioFocus(
                    null,
                    AudioManager.STREAM_VOICE_CALL,
                    AudioManager.AUDIOFOCUS_GAIN_TRANSIENT
            );
        }
    }

    private void abandonVoiceFocus(AudioManager audioManager) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (focusRequest != null) {
                audioManager.abandonAudioFocusRequest(focusRequest);
                focusRequest = null;
            }
        } else {
            audioManager.abandonAudioFocus(null);
        }
    }

    private AudioDeviceInfo findPreferredNonSpeakerDevice(AudioManager audioManager) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            return null;
        }
        List<AudioDeviceInfo> devices = audioManager.getAvailableCommunicationDevices();
        AudioDeviceInfo earpiece = null;
        AudioDeviceInfo wiredOrBt = null;

        for (AudioDeviceInfo device : devices) {
            int type = device.getType();
            if (type == AudioDeviceInfo.TYPE_WIRED_HEADSET
                    || type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                    || type == AudioDeviceInfo.TYPE_USB_HEADSET
                    || type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
                    || type == AudioDeviceInfo.TYPE_BLE_HEADSET) {
                wiredOrBt = device;
            } else if (type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE) {
                earpiece = device;
            }
        }
        return wiredOrBt != null ? wiredOrBt : earpiece;
    }

    private boolean applyRoute(AudioManager audioManager, boolean speakerOn) {
        requestVoiceFocus(audioManager);
        audioManager.setMode(AudioManager.MODE_IN_COMMUNICATION);

        boolean routed = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try {
                AudioDeviceInfo target = null;
                if (speakerOn) {
                    for (AudioDeviceInfo device : audioManager.getAvailableCommunicationDevices()) {
                        if (device.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                            target = device;
                            break;
                        }
                    }
                } else {
                    target = findPreferredNonSpeakerDevice(audioManager);
                }
                if (target != null) {
                    routed = audioManager.setCommunicationDevice(target);
                }
            } catch (SecurityException ignored) {
                // Fall back to legacy speakerphone toggle if BT permission is absent
            }
        }

        // Always keep legacy flag aligned with desired state so Chromium WebView stays in sync
        try {
            audioManager.setSpeakerphoneOn(speakerOn);
        } catch (Exception ignored) {
        }

        return routed || true;
    }

    @PluginMethod
    public void setSpeakerphone(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        Context context = getContext();
        AudioManager audioManager = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);

        if (audioManager == null) {
            call.reject("AudioManager unavailable");
            return;
        }

        bridge.executeOnMainThread(() -> {
            try {
                applyRoute(audioManager, enabled);
                JSObject ret = new JSObject();
                ret.put("enabled", enabled);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Failed to switch audio route: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void resetAudio(PluginCall call) {
        Context context = getContext();
        AudioManager audioManager = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);

        bridge.executeOnMainThread(() -> {
            if (audioManager != null) {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        audioManager.clearCommunicationDevice();
                    }
                    audioManager.setSpeakerphoneOn(false);
                    audioManager.setMode(AudioManager.MODE_NORMAL);
                    abandonVoiceFocus(audioManager);
                } catch (Exception ignored) {
                }
            }
            call.resolve();
        });
    }
}
