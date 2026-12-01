package app.chat.mobile;

import java.util.Arrays;

/** The native sender's sizing and clock behavior, with no simulated Android hardware. */
public final class CaptureFormatTest {
    private static void size(int w, int h, int width, int height) {
        int[] actual = ScreenCapture.captureSize(w, h);
        if (!Arrays.equals(actual, new int[] { width, height }))
            throw new AssertionError("Capture size: " + Arrays.toString(actual));
    }
    public static void main(String[] args) {
        size(1920, 1080, 1280, 720);
        size(1080, 1920, 720, 1280);
        size(1080, 2400, 576, 1280);
        size(640, 480, 640, 480);
        size(1024, 1024, 720, 720);
        for (int hz : new int[] { 30, 60, 90, 120 }) {
            long deadline = 0;
            int submitted = 0;
            for (int i = 0; i < hz * 10; i++) {
                long now = 100_000_000L + i * 1_000_000_000L / hz + ((i % 3) - 1) * 400_000L;
                long next = ScreenCapture.nextFrameDeadline(now, deadline);
                if (next != 0) { submitted++; deadline = next; }
            }
            if (submitted != 300) throw new AssertionError("At " + hz + "Hz: " + submitted + " frames");
            long resumed = deadline + 5_000_000_000L;
            long next = ScreenCapture.nextFrameDeadline(resumed, deadline);
            if (next <= resumed || ScreenCapture.nextFrameDeadline(resumed + 1, next) != 0)
                throw new AssertionError("Backlog after a stall");
        }
        System.out.println("PASS native frame dimensions, 30 fps cadence on 30/60/90/120 Hz input, and post-stall recovery");
    }
}
