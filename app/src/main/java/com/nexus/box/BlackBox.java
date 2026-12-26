package com.nexus.box;

import android.app.ActivityManager;
import android.content.Context;
import android.os.Build;
import android.os.PowerManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The recorder. When Nexus freezes, the music stops or the screen has to be rebuilt, the box itself is the only
 * thing that knows why, and nobody is watching it with a computer at that moment. This keeps a short history of
 * those moments in plain words, each with how much memory was free and how hot the box was, so the cause can be
 * read afterwards in Settings (WHAT HAPPENED) instead of guessed.
 *
 * Nothing here leaves the box. The last 150 entries are kept in one small file in the app's own storage.
 */
final class BlackBox {
    private static final int MAX = 150;
    private final Context ctx;
    private final File file;
    private final List<JSONObject> events = new ArrayList<>();
    private final Map<String, Long> lastOfKind = new HashMap<>();
    private final ExecutorService io = Executors.newSingleThreadExecutor();

    BlackBox(Context context) {
        ctx = context.getApplicationContext();
        file = new File(ctx.getFilesDir(), "nexus-events.json");
        load();
    }

    private void load() {
        try {
            if (!file.exists()) return;
            byte[] buf = new byte[(int) Math.min(file.length(), 400000)];
            int n = 0;
            try (FileInputStream in = new FileInputStream(file)) {
                while (n < buf.length) { int r = in.read(buf, n, buf.length - n); if (r <= 0) break; n += r; }
            }
            JSONArray a = new JSONArray(new String(buf, 0, n, StandardCharsets.UTF_8));
            for (int i = Math.max(0, a.length() - MAX); i < a.length(); i++) events.add(a.getJSONObject(i));
        } catch (Throwable ignored) { events.clear(); }
    }

    /** Free memory in MB, or -1 when the box will not say. */
    long freeMb() {
        try {
            ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
            ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
            am.getMemoryInfo(mi);
            return mi.availMem / (1024L * 1024L);
        } catch (Throwable t) { return -1; }
    }

    private long totalMb() {
        try {
            ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
            ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
            am.getMemoryInfo(mi);
            return mi.totalMem / (1024L * 1024L);
        } catch (Throwable t) { return -1; }
    }

    private boolean lowMemory() {
        try {
            ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
            ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
            am.getMemoryInfo(mi);
            return mi.lowMemory;
        } catch (Throwable t) { return false; }
    }

    /** How hot the box says it is: 0 normal, 1 warm, 2 hot, 3 and up very hot (Android 10+; 0 where unknown). */
    int heat() {
        try {
            if (Build.VERSION.SDK_INT < 29) return 0;
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            return pm == null ? 0 : pm.getCurrentThermalStatus();
        } catch (Throwable t) { return 0; }
    }

    /** Adds an entry. The same kind of entry is not repeated more often than every {@code quietMs}. */
    void add(String kind, String text, long quietMs) {
        final long now = System.currentTimeMillis();
        synchronized (this) {
            Long last = lastOfKind.get(kind);
            if (quietMs > 0 && last != null && now - last < quietMs) return;
            lastOfKind.put(kind, now);
        }
        final long free = freeMb();
        final int hot = heat();
        try {
            JSONObject o = new JSONObject();
            o.put("t", now);
            o.put("kind", kind);
            o.put("text", text == null ? "" : (text.length() > 300 ? text.substring(0, 300) : text));
            o.put("free", free);
            o.put("hot", hot);
            synchronized (this) {
                events.add(o);
                while (events.size() > MAX) events.remove(0);
            }
        } catch (Throwable ignored) { return; }
        save();
    }

    void add(String kind, String text) { add(kind, text, 0); }

    private void save() {
        try {
            io.execute(() -> {
                try {
                    String out;
                    synchronized (BlackBox.this) { out = new JSONArray(events).toString(); }
                    File tmp = new File(file.getPath() + ".tmp");
                    try (FileOutputStream os = new FileOutputStream(tmp)) { os.write(out.getBytes(StandardCharsets.UTF_8)); }
                    if (!tmp.renameTo(file)) { file.delete(); tmp.renameTo(file); }
                } catch (Throwable ignored) {}
            });
        } catch (Throwable ignored) {}
    }

    /** Everything the WHAT HAPPENED screen shows: the box as it is now, then the entries, oldest first. */
    String json(String build) {
        try {
            JSONObject o = new JSONObject();
            o.put("now", System.currentTimeMillis());
            o.put("free", freeMb());
            o.put("total", totalMb());
            o.put("low", lowMemory());
            o.put("hot", heat());
            o.put("android", Build.VERSION.RELEASE);
            o.put("model", (Build.MANUFACTURER + " " + Build.MODEL).trim());
            o.put("build", build == null ? "" : build);
            JSONArray a;
            synchronized (this) { a = new JSONArray(events); }
            o.put("events", a);
            return o.toString();
        } catch (Throwable t) { return "{\"events\":[]}"; }
    }

    void clear() {
        synchronized (this) { events.clear(); lastOfKind.clear(); }
        save();
    }
}
