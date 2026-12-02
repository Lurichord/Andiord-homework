package cn.edu.buaa.ledger;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.os.Build;
import java.text.SimpleDateFormat;
import java.util.Locale;
import org.json.*;

public final class BillAlarm extends BroadcastReceiver {
    private static final String FIRE = "cn.edu.buaa.ledger.BILL_DUE";
    static final String CHANNEL = "bill_due";
    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("ledger", Context.MODE_PRIVATE);
    }
    static void channel(Context c) {
        if (Build.VERSION.SDK_INT >= 26)
            c.getSystemService(NotificationManager.class)
                .createNotificationChannel(new NotificationChannel(
                    CHANNEL, "缴费提醒", NotificationManager.IMPORTANCE_HIGH));
    }
    static boolean exact(Context c) {
        return Build.VERSION.SDK_INT < 31
            || c.getSystemService(AlarmManager.class).canScheduleExactAlarms();
    }
    static boolean notifications(Context c) {
        NotificationManager manager = c.getSystemService(NotificationManager.class);
        return manager.areNotificationsEnabled()
            && (Build.VERSION.SDK_INT < 26
                || manager.getNotificationChannel(CHANNEL).getImportance()
                    != NotificationManager.IMPORTANCE_NONE);
    }
    private static JSONArray bills(String state) {
        try {
            return new JSONObject(state).getJSONArray("bills");
        } catch (JSONException e) {
            return new JSONArray();
        }
    }
    private static long due(JSONObject bill) {
        try {
            SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm", Locale.US);
            format.setLenient(false);
            return format.parse(bill.getString("due")).getTime();
        } catch (Exception e) {
            return -1;
        }
    }
    private static boolean active(JSONObject b) {
        return b.optBoolean("remind") && !b.optBoolean("paid");
    }
    private static PendingIntent alarm(Context c, String id) {
        Intent intent =
            new Intent(c, BillAlarm.class).setAction(FIRE).setData(Uri.parse("ledger:bill/" + id));
        intent.putExtra("id", id);
        return PendingIntent.getBroadcast(
            c, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    static synchronized void reconcile(Context c, String before, String after) {
        channel(c);
        AlarmManager manager = c.getSystemService(AlarmManager.class);
        NotificationManager notices = c.getSystemService(NotificationManager.class);
        JSONArray old = bills(before), current = bills(after);
        java.util.Map<String, JSONObject> next = new java.util.HashMap<>();
        for (int i = 0; i < current.length(); i++) {
            JSONObject b = current.optJSONObject(i);
            next.put(b.optString("id"), b);
        }
        for (int i = 0; i < old.length(); i++) {
            JSONObject b = old.optJSONObject(i);
            String id = b.optString("id");
            JSONObject replacement = next.get(id);
            if (replacement == null || !b.toString().equals(replacement.toString())) {
                manager.cancel(alarm(c, id));
                notices.cancel(id, 1);
                prefs(c).edit().remove("sent:" + id).apply();
            }
        }
        for (JSONObject b : next.values()) {
            String id = b.optString("id");
            long time = due(b);
            if (!active(b) || time < 0 || prefs(c).getLong("sent:" + id, -1) == time)
                continue;
            long trigger = Math.max(System.currentTimeMillis() + 500, time);
            try {
                if (exact(c))
                    manager.setExactAndAllowWhileIdle(
                        AlarmManager.RTC_WAKEUP, trigger, alarm(c, id));
                else
                    manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, alarm(c, id));
            } catch (SecurityException e) {
                manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, alarm(c, id));
            }
        }
    }
    @Override
    public void onReceive(Context c, Intent intent) {
        synchronized (BillAlarm.class) {
            String state = prefs(c).getString("state", "{}");
            if (!FIRE.equals(intent.getAction())) {
                reconcile(c, "{}", state);
                return;
            }
            channel(c);
            JSONArray items = bills(state);
            for (int i = 0; i < items.length(); i++) {
                JSONObject b = items.optJSONObject(i);
                String id = b.optString("id");
                long time = due(b);
                if (!id.equals(intent.getStringExtra("id")) || !active(b)
                    || time > System.currentTimeMillis()
                    || prefs(c).getLong("sent:" + id, -1) == time || !notifications(c))
                    continue;
                Intent open =
                    new Intent(c, MainActivity.class)
                        .setAction("bills")
                        .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                PendingIntent content = PendingIntent.getActivity(
                    c, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                Notification.Builder n = Build.VERSION.SDK_INT >= 26
                    ? new Notification.Builder(c, CHANNEL)
                    : new Notification.Builder(c);
                n.setSmallIcon(android.R.drawable.ic_popup_reminder)
                    .setContentTitle("待缴：" + b.optString("name"))
                    .setContentText(String.format(Locale.CHINA, "¥%.2f · %s",
                        b.optLong("fen") / 100.0, b.optString("due").replace('T', ' ')))
                    .setContentIntent(content)
                    .setAutoCancel(true);
                notices(c).notify(id, 1, n.build());
                prefs(c).edit().putLong("sent:" + id, time).apply();
            }
        }
    }
    private static NotificationManager notices(Context c) {
        return c.getSystemService(NotificationManager.class);
    }
}
