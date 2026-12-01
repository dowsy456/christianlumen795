package app.chat.mobile;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class ActionReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if ("stopScreenShare".equals(intent.getStringExtra("action"))) {
            if (CallService.instance != null) CallService.instance.stopCapture();
            return;
        }
        MainActivity.deliverAction(intent);
    }
}
