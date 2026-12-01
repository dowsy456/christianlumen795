package app.chat.mobile;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.AudioManager;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import org.json.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.lang.ref.WeakReference;
import java.util.*;

public final class MainActivity extends Activity {
    static final String HOST = "appassets.androidplatform.net";
    static final String URL = "https://" + HOST + "/app/index.html";
    static WeakReference<MainActivity> current = new WeakReference<>(null);
    final String bridgeToken = UUID.randomUUID().toString();
    final Handler handler = new Handler(Looper.getMainLooper());
    WebView web;
    UpdateManager updater;
    PermissionRequest mediaRequest;
    ValueCallback<Uri[]> fileCallback;
    byte[] pendingSave;
    boolean ready, safeToUpdate, foreground, callActive;
    int pageGeneration;
    String screenRequestId = "";
    boolean screenConsentPending;
    String roomId = "", sessionId = "";
    final ArrayList<JSONObject> pendingActions = new ArrayList<>();
    final HashMap<String,Integer> ringNotifications = new HashMap<>();

    static JSONObject object(Object... fields) {
        JSONObject o = new JSONObject();
        try { for (int i=0; i<fields.length; i+=2) o.put(String.valueOf(fields[i]), fields[i+1]); }
        catch (JSONException ignored) {} return o;
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state); current = new WeakReference<>(this);
        getWindow().setStatusBarColor(Color.rgb(17,23,30));
        getWindow().setNavigationBarColor(Color.rgb(17,23,30));
        createChannels();
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(17,23,30));
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
            } else v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(), insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets;
        });
        web = new WebView(this); web.setBackgroundColor(Color.rgb(17,23,30));
        root.addView(web, new FrameLayout.LayoutParams(-1,-1)); setContentView(root);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false); s.setAllowFileAccess(false); s.setAllowContentAccess(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false); s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setUserAgentString(s.getUserAgentString() + " ChatAppMobile/1 Android");
        CookieManager.getInstance().setAcceptCookie(true); CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        WebView.setWebContentsDebuggingEnabled(false);
        web.addJavascriptInterface(new Bridge(), "__ChatNativeHost");
        updater = new UpdateManager(this);
        web.setWebViewClient(new WebViewClient() {
            @Override public void onPageStarted(WebView view,String url,android.graphics.Bitmap favicon) {
                ready=false;safeToUpdate=false;final int generation=++pageGeneration;
                handler.postDelayed(()->{
                    if(generation==pageGeneration&&!ready&&updater.rollbackUnconfirmed()) {
                        Toast.makeText(MainActivity.this,"The new update did not finish starting. Opening the previous app.",Toast.LENGTH_LONG).show();
                        web.reload();
                    }
                },30000);
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!HOST.equals(uri.getHost())) return null;
                if (!"https".equals(uri.getScheme()) || !"GET".equals(request.getMethod())) return missing();
                try {
                    String path = uri.getPath();
                    if (path == null || !path.startsWith("/app/")) return missing();
                    String relative = path.substring(5);
                    if (!UpdateManager.safePath(relative)) return missing();
                    byte[] bytes = updater.read(relative);
                    if (relative.equals("index.html")) {
                        String html = new String(bytes, StandardCharsets.UTF_8);
                        html = html.replaceFirst("(?i)<head\\s*>", "<head><script>" + java.util.regex.Matcher.quoteReplacement(bootstrap()) + "</script>");
                        bytes = html.getBytes(StandardCharsets.UTF_8);
                    }
                    HashMap<String,String> headers = new HashMap<>();
                    headers.put("Cache-Control","no-store"); headers.put("X-Content-Type-Options","nosniff");
                    return new WebResourceResponse(mime(relative), "UTF-8", 200, "OK", headers, new ByteArrayInputStream(bytes));
                } catch (Exception e) { return missing(); }
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!request.isForMainFrame()) return false;
                if ("https".equals(uri.getScheme()) && HOST.equals(uri.getHost())) return false;
                if ("https".equals(uri.getScheme()) || "http".equals(uri.getScheme()) || "mailto".equals(uri.getScheme()) || "tel".equals(uri.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW,uri)); } catch (Exception ignored) {}
                }
                return true;
            }
            @Override public void onPageFinished(WebView view, String url) { CookieManager.getInstance().flush(); }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) Toast.makeText(MainActivity.this,"The app could not load. Close and reopen Chat App to retry.",Toast.LENGTH_LONG).show();
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) { runOnUiThread(() -> requestMedia(request)); }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) { if (mediaRequest == request) mediaRequest = null; }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                try { Intent i = params.createIntent(); i.addCategory(Intent.CATEGORY_OPENABLE); startActivityForResult(i, 72); }
                catch (Exception e) { fileCallback.onReceiveValue(null); fileCallback=null; }
                return true;
            }
        });
        web.setDownloadListener((url,ua,disposition,type,length) -> {
            if (url.startsWith("https://") && !HOST.equals(Uri.parse(url).getHost())) {
                try { startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(url))); } catch (Exception ignored) {}
            } else if(url.startsWith("blob:")||url.startsWith("data:")||url.startsWith("https://"+HOST+"/")) {
                String name=URLUtil.guessFileName(url,disposition,type);
                web.evaluateJavascript("(async function(){try{const response=await fetch("+JSONObject.quote(url)+");const blob=await response.blob();if(blob.size>20*1024*1024)throw new Error('This download is larger than the 20 MB in-app save limit.');const reader=new FileReader();reader.onload=()=>ChatAppNative.postMessage({type:'saveFile',name:"+JSONObject.quote(name)+",mime:blob.type||'application/octet-stream',base64:String(reader.result).split(',')[1]});reader.readAsDataURL(blob);}catch(error){alert(error.message||'The file could not be saved.')}})()",null);
            } else Toast.makeText(this,"This download type is not supported.",Toast.LENGTH_LONG).show();
        });
        web.loadUrl(URL);
        handleIntent(getIntent());
        new Thread(() -> {
            try { if (updater.checkForUpdate()) runOnUiThread(()->{safeToUpdate=false;emit(object("action","updateReady"));}); }
            catch (Exception e) { emit(object("action","updateStatus","status","saved","message","Using the bundled or saved app. " + e.getMessage())); }
        },"chat-update").start();
    }
    String bootstrap() {
        return "(function(){var token=" + JSONObject.quote(bridgeToken) + ";Object.defineProperty(window,'ChatAppNative',{value:Object.freeze({postMessage:function(value){window.__ChatNativeHost.postMessage(token,typeof value==='string'?value:JSON.stringify(value));}})});window.ChatAppNativeInfo=" + info() + ";})();";
    }
    JSONObject info() { return object("platform","android","version",1,"backgroundPush",false,"screenShare",true,"screenShareAudio",false,"notificationsPermission",notificationPermission()); }
    String notificationPermission() {
        if (Build.VERSION.SDK_INT < 33) return ((NotificationManager)getSystemService(NOTIFICATION_SERVICE)).areNotificationsEnabled()?"granted":"denied";
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)==PackageManager.PERMISSION_GRANTED) return "granted";
        return getPreferences(0).getBoolean("askedNotifications",false)?"denied":"default";
    }
    final class Bridge {
        @JavascriptInterface public void postMessage(String token, String payload) {
            if (!bridgeToken.equals(token) || payload == null || payload.length()>28*1024*1024) return;
            try { JSONObject command = new JSONObject(payload); runOnUiThread(() -> command(command)); }
            catch (JSONException ignored) {}
        }
    }
    void command(JSONObject p) {
        if (web == null || !URL.equals(web.getUrl()==null?"":web.getUrl().split("[?#]",2)[0])) return;
        switch (p.optString("type")) {
            case "ready":
                ready=true; safeToUpdate=p.optBoolean("readyToUpdate",false);
                updater.markReady();
                emit(object("action","ready","info",info()));
                for (JSONObject action:new ArrayList<>(pendingActions)) emit(action);
                pendingActions.clear(); applyPendingUpdate(); break;
            case "requestNotifications":
                if (Build.VERSION.SDK_INT>=33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED) {
                    getPreferences(0).edit().putBoolean("askedNotifications",true).apply();
                    requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},73);
                } else emit(object("action","notificationPermission","granted","granted".equals(notificationPermission())));
                break;
            case "notify": showMessage(p); break;
            case "saveFile":
                if(pendingSave!=null){Toast.makeText(this,"Finish saving the current file first.",Toast.LENGTH_SHORT).show();break;}
                try{
                    byte[] bytes=android.util.Base64.decode(p.optString("base64"),android.util.Base64.DEFAULT);
                    if(bytes.length>20*1024*1024)throw new IOException("This file exceeds the 20 MB in-app save limit.");
                    pendingSave=bytes;
                    String name=p.optString("name","download").replaceAll("[\\\\/\\x00-\\x1f]","_");
                    Intent save=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(p.optString("mime","application/octet-stream")).putExtra(Intent.EXTRA_TITLE,name);
                    startActivityForResult(save,75);
                }catch(Exception e){pendingSave=null;Toast.makeText(this,"Could not save the file: "+e.getMessage(),Toast.LENGTH_LONG).show();}
                break;
            case "ring": showRing(p); break;
            case "clearRing":
                if (p.optString("id").isEmpty()) { for (Integer id:ringNotifications.values()) notifications().cancel(id); ringNotifications.clear(); }
                else { Integer id=ringNotifications.remove(p.optString("id")); if(id!=null) notifications().cancel(id); }
                break;
            case "call":
                callActive=p.optBoolean("active"); roomId=p.optString("roomId"); sessionId=p.optString("sessionId");
                if (callActive) {
                    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    try { Intent intent=new Intent(this,CallService.class).putExtra("command","call").putExtra("state",p.toString()); startForegroundService(intent); }
                    catch (Exception e) { emit(object("action","error","code","callService","message",e.getMessage())); }
                } else {
                    screenRequestId="";
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    if(CallService.instance!=null) CallService.instance.clearCall();
                }
                break;
            case "startScreenShare":
                if (!foreground) { emit(object("action","error","code","screenShare","requestId",p.optString("requestId"),"message","Open Chat App before starting screen sharing.")); break; }
                if(screenConsentPending){emit(object("action","error","code","screenShare","requestId",p.optString("requestId"),"message","A screen sharing permission request is already open."));break;}
                screenRequestId=p.optString("requestId");
                if (CallService.instance != null && CallService.instance.capture != null) CallService.instance.stopCapture();
                try { screenConsentPending=true;startActivityForResult(((MediaProjectionManager)getSystemService(MEDIA_PROJECTION_SERVICE)).createScreenCaptureIntent(),74); }
                catch(Exception e) { screenConsentPending=false;emit(object("action","error","code","screenShare","requestId",screenRequestId,"message",e.getMessage())); }
                break;
            case "stopScreenShare":
                if (p.optString("requestId").isEmpty() || screenRequestId.equals(p.optString("requestId"))) {
                    if(CallService.instance!=null) CallService.instance.stopCapture(); screenRequestId="";
                }
                break;
        }
    }
    void applyPendingUpdate() {
        if (!ready || !safeToUpdate || callActive || (CallService.instance!=null && CallService.instance.capture!=null) || !updater.hasPending()) return;
        if (updater.activatePending()) { ready=false; safeToUpdate=false; web.reload(); }
    }
    static String mime(String p) {
        String lower=p.toLowerCase(Locale.ROOT);
        if(lower.endsWith(".js")||lower.endsWith(".mjs"))return "application/javascript";
        if(lower.endsWith(".html"))return "text/html";
        if(lower.endsWith(".css"))return "text/css";
        if(lower.endsWith(".json"))return "application/json";
        if(lower.endsWith(".svg"))return "image/svg+xml";
        if(lower.endsWith(".wasm"))return "application/wasm";
        String extension=MimeTypeMap.getFileExtensionFromUrl(p);
        String mime=MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension);
        return mime==null?"application/octet-stream":mime;
    }
    static WebResourceResponse missing() { return new WebResourceResponse("text/plain","UTF-8",404,"Not Found",Collections.emptyMap(),new ByteArrayInputStream(new byte[0])); }
    void requestMedia(PermissionRequest request) {
        Uri origin=request.getOrigin();
        if (!"https".equals(origin.getScheme()) || !HOST.equals(origin.getHost()) || origin.getPort()!=-1&&origin.getPort()!=443) { request.deny(); return; }
        if(mediaRequest!=null)mediaRequest.deny(); mediaRequest=request;
        ArrayList<String> needed=new ArrayList<>();
        for(String resource:request.getResources()) {
            String permission=resource.equals(PermissionRequest.RESOURCE_AUDIO_CAPTURE)?Manifest.permission.RECORD_AUDIO:resource.equals(PermissionRequest.RESOURCE_VIDEO_CAPTURE)?Manifest.permission.CAMERA:null;
            if(permission!=null && checkSelfPermission(permission)!=PackageManager.PERMISSION_GRANTED)needed.add(permission);
        }
        if(needed.isEmpty()) finishMediaPermission(); else requestPermissions(needed.toArray(new String[0]),71);
    }
    void finishMediaPermission() {
        PermissionRequest p=mediaRequest; mediaRequest=null;if(p==null)return;
        ArrayList<String> approved=new ArrayList<>();
        for(String r:p.getResources()) {
            if(r.equals(PermissionRequest.RESOURCE_AUDIO_CAPTURE)&&checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED)approved.add(r);
            if(r.equals(PermissionRequest.RESOURCE_VIDEO_CAPTURE)&&checkSelfPermission(Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED)approved.add(r);
        }
        if(approved.isEmpty())p.deny();else p.grant(approved.toArray(new String[0]));
        if(CallService.instance!=null)CallService.instance.refreshForeground();
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results) {
        super.onRequestPermissionsResult(code,permissions,results);
        if(code==71)finishMediaPermission();
        if(code==73)emit(object("action","notificationPermission","granted","granted".equals(notificationPermission())));
    }
    @Override protected void onActivityResult(int request,int result,Intent data) {
        super.onActivityResult(request,result,data);
        if(request==72 && fileCallback!=null){fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result,data));fileCallback=null;}
        if(request==75){
            byte[] bytes=pendingSave;pendingSave=null;
            if(result==RESULT_OK&&data!=null&&data.getData()!=null&&bytes!=null){
                Uri destination=data.getData();new Thread(()->{try(OutputStream out=getContentResolver().openOutputStream(destination)){if(out==null)throw new IOException("No file destination");out.write(bytes);runOnUiThread(()->Toast.makeText(this,"File saved",Toast.LENGTH_SHORT).show());}catch(Exception e){runOnUiThread(()->Toast.makeText(this,"The file could not be saved.",Toast.LENGTH_LONG).show());}},"chat-save").start();
            }
        }
        if(request==74) {
            screenConsentPending=false;
            if(result==RESULT_OK && data!=null && !screenRequestId.isEmpty()) {
                try { startForegroundService(new Intent(this,CallService.class).putExtra("command","capture").putExtra("resultCode",result).putExtra("permission",data).putExtra("requestId",screenRequestId)); }
                catch(Exception e){emit(object("action","error","code","screenShare","requestId",screenRequestId,"message",e.getMessage()));}
            } else if(!screenRequestId.isEmpty()) emit(object("action","error","code","screenShare","requestId",screenRequestId,"message","Screen sharing permission was cancelled."));
        }
    }
    NotificationManager notifications(){return(NotificationManager)getSystemService(NOTIFICATION_SERVICE);}
    void createChannels() {
        // The web mixer owns the app's configured/custom sounds. Native channels
        // are initially silent to avoid playing the same event twice.
        NotificationChannel messages=new NotificationChannel("messages","Messages and pings",NotificationManager.IMPORTANCE_HIGH);messages.enableVibration(false);messages.setSound(null,null);
        NotificationChannel rings=new NotificationChannel("rings","Incoming calls",NotificationManager.IMPORTANCE_HIGH);rings.enableVibration(false);rings.setSound(null,null);
        NotificationChannel calls=new NotificationChannel("calls","Ongoing calls and screen sharing",NotificationManager.IMPORTANCE_LOW);
        notifications().createNotificationChannels(Arrays.asList(messages,rings,calls));
    }
    static int notificationId(String id){return 1000 + (id.hashCode() & 0x3fffffff);}
    static PendingIntent actionIntent(Context c,String action,JSONObject p,boolean activity) {
        Intent i=new Intent(c,activity?MainActivity.class:ActionReceiver.class).setAction("chatapp."+action+"."+p.optString("id")+"."+p.optString("sessionId"));
        i.putExtra("action",action).putExtra("roomId",p.optString("roomId")).putExtra("sessionId",p.optString("sessionId")).putExtra("ringId",p.optString("id"));
        if(activity)i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return activity?PendingIntent.getActivity(c,0,i,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE):PendingIntent.getBroadcast(c,0,i,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
    }
    void showMessage(JSONObject p) {
        if(!"granted".equals(notificationPermission()))return;
        String id=p.optString("id",UUID.randomUUID().toString());
        Notification n=new Notification.Builder(this,"messages").setSmallIcon(R.drawable.ic_notification).setContentTitle(p.optString("title","Chat App")).setContentText(p.optString("body")).setStyle(new Notification.BigTextStyle().bigText(p.optString("body"))).setAutoCancel(true).setContentIntent(actionIntent(this,"openRoom",p,true)).setCategory(Notification.CATEGORY_MESSAGE).build();
        notifications().notify(notificationId(id),n);
    }
    void showRing(JSONObject p) {
        String id=p.optString("id");if(id.isEmpty() || ringNotifications.containsKey(id) || !"granted".equals(notificationPermission()))return;
        long ttl=Math.min(30000,Math.max(0,p.optLong("expiresAt",System.currentTimeMillis()+30000)-System.currentTimeMillis()));if(ttl<=0)return;
        int nid=notificationId("ring:"+id);ringNotifications.put(id,nid);
        Notification n=new Notification.Builder(this,"rings").setSmallIcon(R.drawable.ic_notification).setContentTitle(p.optString("title","Incoming Chat App call")).setContentText("Tap Answer to open the call").setCategory(Notification.CATEGORY_CALL).setTimeoutAfter(ttl).setAutoCancel(true).setContentIntent(actionIntent(this,"answer",p,true)).addAction(new Notification.Action.Builder(null,"Decline",actionIntent(this,"decline",p,false)).build()).addAction(new Notification.Action.Builder(null,"Answer",actionIntent(this,"answer",p,true)).build()).build();
        notifications().notify(nid,n);handler.postDelayed(()->{notifications().cancel(nid);ringNotifications.remove(id);},ttl);
    }
    static void deliverAction(Intent intent) { MainActivity a=current.get();if(a!=null)a.handleIntent(intent); }
    void handleIntent(Intent intent) {
        if(intent==null || intent.getStringExtra("action")==null)return;
        JSONObject detail=object("action",intent.getStringExtra("action"),"roomId",intent.getStringExtra("roomId"),"sessionId",intent.getStringExtra("sessionId"),"ringId",intent.getStringExtra("ringId"));
        if(intent.getStringExtra("ringId")!=null){Integer id=ringNotifications.remove(intent.getStringExtra("ringId"));if(id!=null)notifications().cancel(id);}
        if(ready)emit(detail);else pendingActions.add(detail);
        intent.removeExtra("action");
    }
    void emit(JSONObject detail) { runOnUiThread(()->{if(web!=null)web.evaluateJavascript("window.dispatchEvent(new CustomEvent('chatapp:native',{detail:"+detail+"}));",null);}); }
    static void emitEvent(JSONObject detail){MainActivity a=current.get();if(a!=null)a.emit(detail);}
    @Override protected void onNewIntent(Intent intent){super.onNewIntent(intent);setIntent(intent);handleIntent(intent);}
    @Override protected void onResume(){super.onResume();foreground=true;if(web!=null)web.onResume();}
    @Override protected void onPause(){foreground=false;CookieManager.getInstance().flush();super.onPause();}
    @Override public void onBackPressed(){if(web!=null)web.evaluateJavascript("!window.dispatchEvent(new CustomEvent('chatapp:nativeback',{cancelable:true}))",handled->{if(!"true".equals(handled))moveTaskToBack(true);});else moveTaskToBack(true);}
    @Override protected void onDestroy(){
        if(isFinishing()){if(CallService.instance!=null)CallService.instance.shutdown();if(web!=null){web.destroy();web=null;}}
        super.onDestroy();
    }
}
