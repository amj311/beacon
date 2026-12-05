package com.simplyoliveapps.beacon;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Starts the location publishing service after device boot. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (android.content.Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) {
            Intent serviceIntent = new Intent(context, LocationPublishingService.class);
            serviceIntent.setAction(LocationPublishingService.ACTION_START);
            context.startService(serviceIntent);
        }
    }
}
