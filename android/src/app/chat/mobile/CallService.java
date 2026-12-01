package app.chat.mobile;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.*;
import org.json.*;

public final class CallService extends Service {
    static CallService instance;
    JSONObject call = new JSONObject();
    ScreenCapture capture;
    boolean startingCapture;
    PowerManager.WakeLock wakeLock;
    @Override public void onCreate(){super.onCreate();instance=this;wakeLock=((PowerManager)getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"ChatApp:Call");}
    @Override public IBinder onBind(Intent i){return null;}
    @Override public int onStartCommand(Intent i,int flags,int id){
        if(i==null){stopSelf();return START_NOT_STICKY;}
        if("call".equals(i.getStringExtra("command"))){
            try{call=new JSONObject(i.getStringExtra("state"));}catch(Exception ignored){}
            try{refreshForeground();}catch(Exception e){MainActivity.emitEvent(MainActivity.object("action","error","code","callService","message",e.getMessage()));call=new JSONObject();if(capture==null)stopSelf();}
        }else if("capture".equals(i.getStringExtra("command"))){
            String requestId=i.getStringExtra("requestId");
            MainActivity activity=MainActivity.current.get();
            if(activity==null||requestId==null||requestId.isEmpty()||!requestId.equals(activity.screenRequestId)){
                if(!call.optBoolean("active")&&capture==null)stopSelf();return START_NOT_STICKY;
            }
            try{
                if(capture!=null)capture.stop();
                startingCapture=true;refreshForeground();
                capture=new ScreenCapture(this,i.getIntExtra("resultCode",Activity.RESULT_CANCELED),(Intent)i.getParcelableExtra("permission"),requestId);
                capture.start();startingCapture=false;
            }catch(Exception e){
                startingCapture=false;if(capture!=null){capture.stop();capture=null;}
                MainActivity.emitEvent(MainActivity.object("action","error","code","screenShare","requestId",requestId,"message",e.getMessage()));
                try{refreshForeground();}catch(Exception ignored){stopSelf();}
            }
        }
        return START_NOT_STICKY;
    }
    void refreshForeground(){
        boolean active=call.optBoolean("active");
        if(!active&&capture==null&&!startingCapture){stopForeground(STOP_FOREGROUND_REMOVE);stopSelf();return;}
        if(!wakeLock.isHeld())wakeLock.acquire();
        Notification.Builder n=new Notification.Builder(this,"calls").setSmallIcon(R.drawable.ic_notification).setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false).setCategory(Notification.CATEGORY_CALL).setContentIntent(MainActivity.actionIntent(this,"openRoom",call,true));
        if(active){
            n.setContentTitle(call.optString("title","Chat App call")).setContentText((call.optBoolean("muted")?"Microphone muted":"Call in progress")+((capture!=null||startingCapture)?" · Sharing screen":""));
            n.addAction(new Notification.Action.Builder(null,call.optBoolean("muted")?"Unmute":"Mute",MainActivity.actionIntent(this,"mute",call,false)).build());
            n.addAction(new Notification.Action.Builder(null,"Leave",MainActivity.actionIntent(this,"leave",call,false)).build());
        }else n.setContentTitle("Chat App is sharing your screen").setContentText("Everything visible on your screen may be shared.");
        if(capture!=null||startingCapture)n.addAction(new Notification.Action.Builder(null,"Stop sharing",MainActivity.actionIntent(this,"stopScreenShare",call,false)).build());
        int types=ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK;
        if(active&&checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED)types|=ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
        if(active&&call.optBoolean("cameraSharing")&&checkSelfPermission(Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED)types|=ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
        if(capture!=null||startingCapture)types|=ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION;
        if(Build.VERSION.SDK_INT>=29)startForeground(10,n.build(),types);else startForeground(10,n.build());
    }
    void clearCall(){call=new JSONObject();stopCapture();refreshForeground();}
    void stopCapture(){ScreenCapture previous=capture;capture=null;startingCapture=false;if(previous!=null)previous.stop();refreshForeground();}
    void captureEnded(ScreenCapture ended){if(capture==ended){capture=null;startingCapture=false;refreshForeground();}}
    void shutdown(){call=new JSONObject();stopCapture();stopSelf();}
    @Override public void onTaskRemoved(Intent rootIntent){
        if(call.optBoolean("active"))MainActivity.emitEvent(MainActivity.object("action","leave","roomId",call.optString("roomId"),"sessionId",call.optString("sessionId")));
        shutdown();super.onTaskRemoved(rootIntent);
    }
    @Override public void onDestroy(){if(capture!=null){ScreenCapture previous=capture;capture=null;previous.stop();}if(wakeLock!=null&&wakeLock.isHeld())wakeLock.release();if(instance==this)instance=null;super.onDestroy();}
}
