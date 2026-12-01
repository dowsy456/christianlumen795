package app.chat.mobile;

import android.app.Activity;
import android.content.*;
import android.graphics.*;
import android.hardware.display.*;
import android.media.*;
import android.media.projection.*;
import android.os.*;
import android.util.*;
import android.view.WindowManager;
import java.io.ByteArrayOutputStream;
import java.util.concurrent.atomic.AtomicBoolean;

/** Video-only screen transport into the app's existing WebRTC canvas track. */
final class ScreenCapture {
    final CallService service;
    final int resultCode;
    final Intent permission;
    final String requestId;
    final HandlerThread thread=new HandlerThread("chat-screen");
    final AtomicBoolean frameInFlight=new AtomicBoolean(false);
    Handler handler;
    MediaProjection projection;
    VirtualDisplay display;
    ImageReader reader;
    int width,height,density;
    private static final long FRAME_INTERVAL_NS = 1_000_000_000L / 30;
    private static final class JpegBuffer extends ByteArrayOutputStream {
        JpegBuffer() { super(160 * 1024); }
        String base64() { return Base64.encodeToString(buf, 0, count, Base64.NO_WRAP); }
    }

    final JpegBuffer jpeg = new JpegBuffer();
    Bitmap padded, visible;
    Canvas crop;
    java.nio.ByteBuffer scratch;
    final Rect visibleRect = new Rect();
    long nextFrame;
    volatile boolean stopped;
    ScreenCapture(CallService s,int code,Intent data,String id){service=s;resultCode=code;permission=data;requestId=id==null?"":id;}
    void start(){
        thread.start();handler=new Handler(thread.getLooper());
        DisplayMetrics metrics=new DisplayMetrics();((WindowManager)service.getSystemService(Context.WINDOW_SERVICE)).getDefaultDisplay().getRealMetrics(metrics);
        density=metrics.densityDpi;setSize(metrics.widthPixels,metrics.heightPixels);
        projection=((MediaProjectionManager)service.getSystemService(Context.MEDIA_PROJECTION_SERVICE)).getMediaProjection(resultCode,permission);
        if(projection==null)throw new IllegalStateException("Screen capture permission is unavailable");
        projection.registerCallback(new MediaProjection.Callback(){
            @Override public void onStop(){new Handler(Looper.getMainLooper()).post(()->{stop();service.captureEnded(ScreenCapture.this);});}
            @Override public void onCapturedContentResize(int w,int h){
                if(stopped||display==null||w<=0||h<=0)return;
                int oldWidth=width,oldHeight=height;setSize(w,h);if(oldWidth==width&&oldHeight==height)return;
                ImageReader old=reader;createReader();display.resize(width,height,density);display.setSurface(reader.getSurface());if(old!=null)old.close();
                MainActivity.emitEvent(MainActivity.object("action","screenShareStarted","requestId",requestId,"width",width,"height",height));
            }
        },handler);
        createReader();
        display=projection.createVirtualDisplay("Chat App screen",width,height,density,DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,reader.getSurface(),null,handler);
        MainActivity.emitEvent(MainActivity.object("action","screenShareStarted","requestId",requestId,"width",width,"height",height));
    }
    static int[] captureSize(int w, int h) {
        double scale = Math.min(1.0, Math.min(1280.0 / Math.max(w, h), 720.0 / Math.min(w, h)));
        return new int[] {
            Math.max(2, ((int) (w * scale) / 2) * 2),
            Math.max(2, ((int) (h * scale) / 2) * 2)
        };
    }
    void setSize(int w, int h) {
        int[] size = captureSize(w, h);
        width = size[0]; height = size[1];
    }
    static long nextFrameDeadline(long now, long deadline) {
        if (now + 1_000_000L < deadline) return 0;
        return deadline == 0 || now - deadline >= FRAME_INTERVAL_NS
                ? now + FRAME_INTERVAL_NS : deadline + FRAME_INTERVAL_NS;
    }
    void createReader() {
        reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2);
        reader.setOnImageAvailableListener(this::frame, handler);
    }
    private void releaseBitmaps() {
        crop = null;
        scratch = null;
        if (visible != null && visible != padded) visible.recycle();
        if (padded != null) padded.recycle();
        padded = null;
        visible = null;
    }
    private void copyImage(Image image) {
        Image.Plane plane = image.getPlanes()[0];
        int rowWidth = plane.getRowStride() / plane.getPixelStride();
        int w = image.getWidth(), h = image.getHeight();
        if (padded == null || padded.getWidth() != rowWidth || padded.getHeight() != h || visible.getWidth() != w) {
            releaseBitmaps();
            padded = Bitmap.createBitmap(rowWidth, h, Bitmap.Config.ARGB_8888);
            visible = rowWidth == w ? padded : Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            if (visible != padded) crop = new Canvas(visible);
            visibleRect.set(0, 0, w, h);
        }
        java.nio.ByteBuffer pixels = plane.getBuffer();
        if (pixels.remaining() < padded.getByteCount()) {
            // Some drivers omit trailing padding on the last scanline.
            int size = padded.getByteCount();
            if (scratch == null || scratch.capacity() != size) scratch = java.nio.ByteBuffer.allocateDirect(size);
            scratch.clear(); scratch.put(pixels); scratch.position(0); scratch.limit(size);
            pixels = scratch;
        }
        padded.copyPixelsFromBuffer(pixels);
        if (crop != null) crop.drawBitmap(padded, visibleRect, visibleRect, null);
    }
    void frame(ImageReader source) {
        boolean submitted = false, acquired = false;
        try (Image image = source.acquireLatestImage()) {
            if (image == null || stopped || source != reader) return;
            long now = SystemClock.elapsedRealtimeNanos();
            // Keep a steady cadence through 60/90/120 Hz timing jitter. A
            // congested WebView drops stale frames instead of queuing them.
            long deadline = nextFrameDeadline(now, nextFrame);
            if (deadline == 0 || !frameInFlight.compareAndSet(false, true)) return;
            acquired = true;
            nextFrame = deadline;
            copyImage(image);
            jpeg.reset();
            if (!visible.compress(Bitmap.CompressFormat.JPEG, 72, jpeg)) return;
            MainActivity activity = MainActivity.current.get();
            if (activity == null || stopped) return;
            // Base64's alphabet is safe inside this quoted string. Quoting the
            // request ID separately avoids JSON-escaping a whole image per frame.
            String script = "window.dispatchEvent(new CustomEvent('chatapp:native',{detail:{action:'screenFrame',requestId:"
                    + org.json.JSONObject.quote(requestId) + ",dataURL:'data:image/jpeg;base64," + jpeg.base64() + "'}}));";
            activity.runOnUiThread(() -> {
                if (stopped || activity.web == null) { frameInFlight.set(false); return; }
                try { activity.web.evaluateJavascript(script, result -> frameInFlight.set(false)); }
                catch (RuntimeException unavailable) { frameInFlight.set(false); }
            });
            submitted = true;
        } catch (IllegalStateException closedReader) {
            // A queued callback can outlive a rotated or stopped surface.
        } finally {
            if (acquired && !submitted) frameInFlight.set(false);
        }
    }
    synchronized void stop() {
        if (stopped) return;
        stopped = true;
        if (handler != null) {
            handler.post(() -> {
                if (display != null) { display.release(); display = null; }
                if (reader != null) { reader.close(); reader = null; }
                if (projection != null) { projection.stop(); projection = null; }
                releaseBitmaps();
                thread.quitSafely();
            });
        }
        MainActivity.emitEvent(MainActivity.object("action", "screenShareStopped", "requestId", requestId));
    }
}
