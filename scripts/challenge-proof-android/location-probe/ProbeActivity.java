package com.skatequest.qa.location;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Bundle;
import android.os.Looper;
import android.util.Log;
import android.widget.TextView;

/** Foreground diagnostic only; no mock provider, internet, backend or production signing. */
public final class ProbeActivity extends Activity {
    private static final String TAG = "SQGeoProbe";
    private LocationManager manager;
    private final LocationListener listener = new LocationListener() {
        @Override public void onLocationChanged(Location location) {
            Log.i(TAG, "FIX provider=" + location.getProvider() + " lat=" + location.getLatitude()
                + " lon=" + location.getLongitude() + " accuracy=" + location.getAccuracy());
        }
        @Override public void onProviderEnabled(String provider) { Log.i(TAG, "ENABLED " + provider); }
        @Override public void onProviderDisabled(String provider) { Log.i(TAG, "DISABLED " + provider); }
        @Override public void onStatusChanged(String provider, int status, Bundle extras) {}
    };
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        TextView text = new TextView(this);
        text.setText("Disposable Android location diagnostic");
        setContentView(text);
        manager = (LocationManager) getSystemService(LOCATION_SERVICE);
        boolean fine = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        boolean coarse = checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        Log.i(TAG, "STATE enabled=" + manager.isLocationEnabled() + " fine=" + fine + " coarse=" + coarse
            + " all=" + manager.getAllProviders() + " enabledProviders=" + manager.getProviders(true));
        if (!fine || !coarse || !manager.isLocationEnabled()) return;
        for (String provider : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, "fused"}) {
            if (manager.getAllProviders().contains(provider) && manager.isProviderEnabled(provider)) {
                try {
                    manager.requestLocationUpdates(provider, 0L, 0f, listener, Looper.getMainLooper());
                    Log.i(TAG, "REQUEST provider=" + provider);
                } catch (RuntimeException e) {
                    Log.w(TAG, "REQUEST_FAILED provider=" + provider + " type=" + e.getClass().getSimpleName());
                }
            }
        }
    }
    @Override public void onDestroy() {
        if (manager != null) manager.removeUpdates(listener);
        super.onDestroy();
    }
}
