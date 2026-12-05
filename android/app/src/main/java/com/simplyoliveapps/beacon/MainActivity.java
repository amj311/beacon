package com.simplyoliveapps.beacon;

import android.os.Bundle; // Import this
import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.view.Window;
import android.webkit.WebView; // Import this
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.simplyoliveapps.beacon.plugin.CapacitorApkInstallerPlugin;

public class MainActivity extends BridgeActivity {
	@Override
    public void onCreate(Bundle savedInstanceState) {
        // Add custom plugins to BridgeActivity's builder before it creates the Bridge.
        registerPlugin(CapacitorApkInstallerPlugin.class);
        super.onCreate(savedInstanceState);
        // Draw the WebView beneath the system bars. Use WindowCompat for API-level
        // compatibility and apply it after the splash theme has initialized the decor.
        Window window = getWindow();
        WindowCompat.setDecorFitsSystemWindows(window, false);
        window.setStatusBarColor(android.graphics.Color.TRANSPARENT);
        window.setNavigationBarColor(android.graphics.Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        setDarkSystemBarIcons();

        // Enable WebView debugging for all WebViews in the app
        WebView.setWebContentsDebuggingEnabled(true);
    }

    @Override
    public void onResume() {
        super.onResume();
        setDarkSystemBarIcons();
        startLocationServiceIfPermitted();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            setDarkSystemBarIcons();
        }
    }

    private void setDarkSystemBarIcons() {
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        // In AndroidX, `true` means dark icons on transparent/light system-bar areas.
        controller.setAppearanceLightStatusBars(true);
        controller.setAppearanceLightNavigationBars(true);
    }

    private void startLocationServiceIfPermitted() {
        boolean fine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION)
            == PackageManager.PERMISSION_GRANTED;
        boolean coarse = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION)
            == PackageManager.PERMISSION_GRANTED;
        if (!fine && !coarse) return;

        Intent service = new Intent(this, LocationPublishingService.class)
            .setAction(LocationPublishingService.ACTION_START);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ContextCompat.startForegroundService(this, service);
        } else {
            startService(service);
        }
    }
}
