// android.util.Base64 for a computer without Android (only what SpinOnline.kt uses).
package android.util;

public class Base64 {
    public static final int NO_PADDING = 1, NO_WRAP = 2, URL_SAFE = 8;
    public static byte[] encode(byte[] b, int off, int len, int flags) {
        java.util.Base64.Encoder e = (flags & URL_SAFE) != 0 ? java.util.Base64.getUrlEncoder() : java.util.Base64.getEncoder();
        if ((flags & NO_PADDING) != 0) e = e.withoutPadding();
        return e.encode(java.util.Arrays.copyOfRange(b, off, off + len));
    }
    public static String encodeToString(byte[] b, int flags) { return new String(encode(b, 0, b.length, flags)); }
}
