package com.simplyoliveapps.beacon.plugin;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.util.Log;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Capacitor plugin that downloads an APK and triggers installation
 * using Android's PackageInstaller API.
 */
@CapacitorPlugin(name = "CapacitorApkInstaller")
public class CapacitorApkInstallerPlugin extends Plugin {

    private static final String TAG = "CapacitorApkInstaller";
    private boolean awaitingInstallPermissionReturn = false;

    @PluginMethod
    public void requestInstallPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            JSObject result = new JSObject();
            result.put("granted", true);
            call.resolve(result);
            return;
        }

        Context context = getContext();
        if (context.getPackageManager().canRequestPackageInstalls()) {
            JSObject result = new JSObject();
            result.put("granted", true);
            result.put("settingsOpened", false);
            call.resolve(result);
            return;
        }

        Intent settingsIntent = new Intent(
            android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:" + context.getPackageName())
        );
        awaitingInstallPermissionReturn = true;
        try {
            getActivity().startActivity(settingsIntent);
            JSObject result = new JSObject();
            result.put("granted", false);
            result.put("settingsOpened", true);
            call.resolve(result);
        } catch (Exception e) {
            awaitingInstallPermissionReturn = false;
            call.reject("Could not open Android install permission settings", "SETTINGS_UNAVAILABLE", e);
        }
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (!awaitingInstallPermissionReturn) return;

        awaitingInstallPermissionReturn = false;
        boolean granted = Build.VERSION.SDK_INT < Build.VERSION_CODES.O
            || getContext().getPackageManager().canRequestPackageInstalls();
        JSObject response = new JSObject();
        response.put("granted", granted);
        notifyListeners("installPermissionResult", response);
    }

    @PluginMethod
    public void installApk(PluginCall call) {
        String apkUrl = call.getString("apkUrl");

        if (apkUrl == null || apkUrl.isEmpty()) {
            call.reject("apkUrl is required");
            return;
        }

        // Check if we can install unknown apps (Android 8.0+)
        Context context = this.getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.getPackageManager().canRequestPackageInstalls()) {
            JSObject ret = new JSObject();
            ret.put("success", false);
            ret.put("message", "APK installation requires 'Install unknown apps' permission. Please enable it in Settings.");
            call.reject("Install unknown apps permission required", "UNKNOWN_SOURCES_DISABLED", ret);
            return;
        }

        // Download and install
        downloadAndInstallApk(apkUrl, call);
    }

    private void downloadAndInstallApk(String apkUrl, PluginCall call) {
        new Thread(() -> {
            try {
                Context context = this.getContext();
                URL url = new URL(apkUrl);
                HttpURLConnection connection = (HttpURLConnection) url.openConnection();
                connection.setDoInput(true);
                connection.setConnectTimeout(30000);
                connection.setReadTimeout(300000); // 5 minutes for large APKs
                connection.connect();

                int statusCode = connection.getResponseCode();
                if (statusCode != HttpURLConnection.HTTP_OK) {
                    runOnMainThread(() -> {
                        JSObject ret = new JSObject();
                        ret.put("success", false);
                        ret.put("message", "Failed to download APK: HTTP " + statusCode);
                        call.reject("Failed to download APK: HTTP " + statusCode, "DOWNLOAD_ERROR", ret);
                    });
                    return;
                }

                // Download to app cache directory
                File apkFile = new File(context.getCacheDir(), "update-" + System.currentTimeMillis() + ".apk");

                try (InputStream input = connection.getInputStream();
                     FileOutputStream output = new FileOutputStream(apkFile)) {
                    byte[] buffer = new byte[8192];
                    int bytesRead;
                    while ((bytesRead = input.read(buffer)) != -1) {
                        output.write(buffer, 0, bytesRead);
                    }
                }

                Log.d(TAG, "APK downloaded: " + apkFile.getAbsolutePath() + " (" + apkFile.length() + " bytes)");

                // Install using PackageInstaller via Intent
                installApkFile(context, apkFile, call);

            } catch (Exception e) {
                Log.e(TAG, "Error downloading/installing APK", e);
                runOnMainThread(() -> {
                    JSObject ret = new JSObject();
                    ret.put("success", false);
                    ret.put("message", "Error: " + e.getMessage());
                    call.reject("Error: " + e.getMessage(), "ERROR", ret);
                });
            }
        }).start();
    }

    private void installApkFile(Context context, File apkFile, PluginCall call) {
        try {
            // Create a FileProvider URI for the APK
            Uri apkUri = FileProvider.getUriForFile(
                context,
                context.getPackageName() + ".fileprovider",
                apkFile
            );

            // Create intent to install the APK
            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

            // For Android 8.0+, check unknown sources permission
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (!context.getPackageManager().canRequestPackageInstalls()) {
                    apkFile.delete();
                    JSObject ret = new JSObject();
                    ret.put("success", false);
                    ret.put("message", "APK installation requires 'Install unknown apps' permission. Please enable it in Settings.");
                    call.reject("Install unknown apps permission required", "UNKNOWN_SOURCES_DISABLED", ret);
                    return;
                }
            }

            // Launch on the UI thread; ACTION_VIEW opens Android's package installer.
            getActivity().runOnUiThread(() -> {
                try {
                    getActivity().startActivity(installIntent);
                    JSObject ret = new JSObject();
                    ret.put("success", true);
                    ret.put("message", "Android package installer opened.");
                    call.resolve(ret);
                } catch (android.content.ActivityNotFoundException e) {
                    apkFile.delete();
                    JSObject ret = new JSObject();
                    ret.put("success", false);
                    ret.put("message", "No activity found to handle APK installation.");
                    call.reject("No activity found to handle APK installation", "NO_ACTIVITY", ret);
                } catch (Exception e) {
                    apkFile.delete();
                    Log.e(TAG, "Error launching package installer", e);
                    JSObject ret = new JSObject();
                    ret.put("success", false);
                    ret.put("message", "Error launching installer: " + e.getMessage());
                    call.reject("Error launching installer: " + e.getMessage(), "INSTALL_LAUNCH_ERROR", ret);
                }
            });

        } catch (Exception e) {
            Log.e(TAG, "Error initiating APK installation", e);
            apkFile.delete();
            JSObject ret = new JSObject();
            ret.put("success", false);
            ret.put("message", "Error initiating installation: " + e.getMessage());
            call.reject("Error initiating installation: " + e.getMessage(), "ERROR", ret);
        }
    }

    /**
     * Helper to run code on the main thread.
     */
    private void runOnMainThread(Runnable runnable) {
        this.getActivity().runOnUiThread(runnable);
    }
}
