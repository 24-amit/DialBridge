package com.dialbridge.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "DialBridgeAudio")
public class DialBridgeAudioPlugin extends Plugin {

    public static volatile boolean isCallAudioActive = false;

    private final Object ringbackLock = new Object();
    private AudioFocusRequest focusRequest;
    private Thread ringbackThread;
    private final AtomicBoolean ringbackPlaying = new AtomicBoolean(false);
    private volatile AudioTrack activeRingbackTrack;
    private volatile Ringtone incomingRingtone;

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
        isCallAudioActive = true;
        requestVoiceFocus(audioManager);
        audioManager.setMode(AudioManager.MODE_IN_COMMUNICATION);
        if (getActivity() != null) {
            getActivity().setVolumeControlStream(AudioManager.STREAM_VOICE_CALL);
        }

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

    private void stopRingbackInternal() {
        ringbackPlaying.set(false);
        Thread oldThread;
        synchronized (ringbackLock) {
            AudioTrack track = activeRingbackTrack;
            if (track != null) {
                try {
                    track.pause();
                    track.flush();
                } catch (Exception ignored) {
                }
            }
            oldThread = ringbackThread;
            ringbackThread = null;
        }
        // Only the ringback worker thread calls stop()/release() in its finally block
        if (oldThread != null) {
            oldThread.interrupt();
        }
    }

    private short[] buildRingbackPcm(int sampleRate) {
        int onSamples = (int) (sampleRate * 1.2);
        int fadeSamples = (int) (sampleRate * 0.04);
        short[] pcm = new short[onSamples];
        double amplitude = 0.22 * Short.MAX_VALUE;
        for (int i = 0; i < onSamples; i++) {
            double t = (double) i / sampleRate;
            double sample = 0.5 * (Math.sin(2.0 * Math.PI * 440.0 * t)
                    + Math.sin(2.0 * Math.PI * 480.0 * t));
            double env = 1.0;
            if (i < fadeSamples) {
                env = (double) i / fadeSamples;
            } else if (i > onSamples - fadeSamples) {
                env = (double) (onSamples - i) / fadeSamples;
            }
            pcm[i] = (short) Math.max(Short.MIN_VALUE, Math.min(Short.MAX_VALUE, sample * env * amplitude));
        }
        return pcm;
    }

    @PluginMethod
    public void startRingback(PluginCall call) {
        boolean speakerOn = Boolean.TRUE.equals(call.getBoolean("speaker", false));
        Context context = getContext();
        AudioManager audioManager = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);

        bridge.executeOnMainThread(() -> {
            if (audioManager != null) {
                try {
                    applyRoute(audioManager, speakerOn);
                } catch (Exception ignored) {
                }
            }

            if (ringbackPlaying.get()) {
                call.resolve();
                return;
            }

            stopRingbackInternal();
            ringbackPlaying.set(true);

            Thread worker = new Thread(() -> {
                final int sampleRate = 16000;
                final short[] tonePcm = buildRingbackPcm(sampleRate);
                final short[] silencePcm = new short[(int) (sampleRate * 2.3)];
                final int minBuf = AudioTrack.getMinBufferSize(
                        sampleRate,
                        AudioFormat.CHANNEL_OUT_MONO,
                        AudioFormat.ENCODING_PCM_16BIT
                );
                final int bufferSize = Math.max(minBuf, sampleRate / 2);

                AudioTrack track = null;
                try {
                    AudioAttributes attrs = new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build();
                    AudioFormat format = new AudioFormat.Builder()
                            .setSampleRate(sampleRate)
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                            .build();
                    track = new AudioTrack(
                            attrs,
                            format,
                            bufferSize,
                            AudioTrack.MODE_STREAM,
                            AudioManager.AUDIO_SESSION_ID_GENERATE
                    );
                    synchronized (ringbackLock) {
                        if (!ringbackPlaying.get()) {
                            track.release();
                            return;
                        }
                        activeRingbackTrack = track;
                        track.play();
                    }

                    while (ringbackPlaying.get() && !Thread.currentThread().isInterrupted()) {
                        int written = track.write(tonePcm, 0, tonePcm.length);
                        if (written < 0 || !ringbackPlaying.get()) break;
                        // Write silence in chunks so stopRingback interrupts immediately
                        int offset = 0;
                        int chunk = sampleRate / 10;
                        while (offset < silencePcm.length && ringbackPlaying.get() && !Thread.currentThread().isInterrupted()) {
                            int toWrite = Math.min(chunk, silencePcm.length - offset);
                            int sw = track.write(silencePcm, offset, toWrite);
                            if (sw < 0) break;
                            offset += toWrite;
                        }
                    }
                } catch (Exception ignored) {
                } finally {
                    synchronized (ringbackLock) {
                        if (activeRingbackTrack == track) {
                            activeRingbackTrack = null;
                        }
                        if (track != null) {
                            try {
                                track.stop();
                            } catch (Exception ignored) {
                            }
                            try {
                                track.release();
                            } catch (Exception ignored) {
                            }
                        }
                    }
                }
            }, "DialBridgeRingback");
            synchronized (ringbackLock) {
                ringbackThread = worker;
            }
            worker.start();
            call.resolve();
        });
    }

    private void stopIncomingRingtoneInternal() {
        Ringtone rt = incomingRingtone;
        incomingRingtone = null;
        if (rt != null) {
            try {
                if (rt.isPlaying()) {
                    rt.stop();
                }
            } catch (Exception ignored) {
            }
        }
        try {
            Vibrator vibrator = (Vibrator) getContext().getSystemService(Context.VIBRATOR_SERVICE);
            if (vibrator != null) {
                vibrator.cancel();
            }
        } catch (Exception ignored) {
        }
    }

    @PluginMethod
    public void startIncomingRingtone(PluginCall call) {
        Context context = getContext();
        bridge.executeOnMainThread(() -> {
            stopIncomingRingtoneInternal();
            try {
                AudioManager am = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
                int ringerMode = am != null ? am.getRingerMode() : AudioManager.RINGER_MODE_NORMAL;

                if (ringerMode != AudioManager.RINGER_MODE_SILENT) {
                    Vibrator vibrator = (Vibrator) context.getSystemService(Context.VIBRATOR_SERVICE);
                    if (vibrator != null && vibrator.hasVibrator()) {
                        long[] pattern = new long[]{0, 500, 500};
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                            vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0));
                        } else {
                            vibrator.vibrate(pattern, 0);
                        }
                    }
                }

                if (ringerMode == AudioManager.RINGER_MODE_NORMAL) {
                    Uri uri = RingtoneManager.getActualDefaultRingtoneUri(context, RingtoneManager.TYPE_RINGTONE);
                    if (uri == null) {
                        uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
                    }
                    if (uri != null) {
                        Ringtone rt = RingtoneManager.getRingtone(context, uri);
                        if (rt != null) {
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                                rt.setAudioAttributes(new AudioAttributes.Builder()
                                        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                                        .build());
                            }
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                                rt.setLooping(true);
                            }
                            incomingRingtone = rt;
                            rt.play();
                        }
                    }
                }
            } catch (Exception ignored) {
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void stopIncomingRingtone(PluginCall call) {
        bridge.executeOnMainThread(() -> {
            stopIncomingRingtoneInternal();
            call.resolve();
        });
    }

    @PluginMethod
    public void stopRingback(PluginCall call) {
        stopRingbackInternal();
        call.resolve();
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
    public void setVideoAudioRoute(PluginCall call) {
        Context context = getContext();
        AudioManager audioManager = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);

        if (audioManager == null) {
            call.reject("AudioManager unavailable");
            return;
        }

        bridge.executeOnMainThread(() -> {
            try {
                isCallAudioActive = true;
                requestVoiceFocus(audioManager);
                audioManager.setMode(AudioManager.MODE_IN_COMMUNICATION);
                if (getActivity() != null) {
                    getActivity().setVolumeControlStream(AudioManager.STREAM_VOICE_CALL);
                }

                boolean hasHeadset = false;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    try {
                        AudioDeviceInfo headset = null;
                        AudioDeviceInfo speaker = null;
                        for (AudioDeviceInfo device : audioManager.getAvailableCommunicationDevices()) {
                            int type = device.getType();
                            if (type == AudioDeviceInfo.TYPE_WIRED_HEADSET
                                    || type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                                    || type == AudioDeviceInfo.TYPE_USB_HEADSET
                                    || type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
                                    || type == AudioDeviceInfo.TYPE_BLE_HEADSET) {
                                headset = device;
                            } else if (type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                                speaker = device;
                            }
                        }
                        if (headset != null) {
                            hasHeadset = true;
                            audioManager.setCommunicationDevice(headset);
                        } else if (speaker != null) {
                            audioManager.setCommunicationDevice(speaker);
                        }
                    } catch (SecurityException ignored) {
                    }
                } else {
                    hasHeadset = audioManager.isWiredHeadsetOn() || audioManager.isBluetoothScoOn() || audioManager.isBluetoothA2dpOn();
                }

                try {
                    audioManager.setSpeakerphoneOn(!hasHeadset);
                } catch (Exception ignored) {
                }

                JSObject ret = new JSObject();
                ret.put("speaker", !hasHeadset);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Failed to set video audio route: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void resetAudio(PluginCall call) {
        stopRingbackInternal();
        stopIncomingRingtoneInternal();
        isCallAudioActive = false;
        Context context = getContext();
        AudioManager audioManager = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);

        bridge.executeOnMainThread(() -> {
            if (getActivity() != null) {
                getActivity().setVolumeControlStream(AudioManager.USE_DEFAULT_STREAM_TYPE);
            }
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

    @Override
    protected void handleOnDestroy() {
        stopRingbackInternal();
        stopIncomingRingtoneInternal();
        super.handleOnDestroy();
    }
}
