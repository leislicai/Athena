package cn.athena.mobile;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;

import java.lang.ref.WeakReference;
import java.util.List;

/** One-shot local alarms. No exact-alarm grant, background polling or push token required. */
public final class ReminderReceiver extends BroadcastReceiver {
    static final String TIME="athena.due", WORK="athena.review";
    static final String OPEN="cn.athena.mobile.OPEN_REMINDER";
    private static final String FIRE="cn.athena.mobile.LOCAL_DUE", LATER="cn.athena.mobile.LATER";
    private static WeakReference<MainActivity> visible=new WeakReference<>(null);
    static void foreground(MainActivity activity){visible=new WeakReference<>(activity);}
    static MainActivity foreground(){return visible.get();}
    private static NotificationManager manager(Context c){return c.getSystemService(NotificationManager.class);}

    static void channels(Context c){
        for(String key:new String[]{TIME,WORK}){
            NotificationChannel channel=new NotificationChannel(key, key.equals(WORK)?"成果待确认":"到点提醒",
                    NotificationManager.IMPORTANCE_DEFAULT);
            channel.setShowBadge(true);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            manager(c).createNotificationChannel(channel);
        }
    }
    static boolean enabled(Context c) {
        return (Build.VERSION.SDK_INT<33 || c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)==PackageManager.PERMISSION_GRANTED)
            && manager(c).areNotificationsEnabled();
    }
    static boolean allows(Context c,String key){
        NotificationChannel channel=manager(c).getNotificationChannel(key);
        return enabled(c)&&channel!=null&&channel.getImportance()!=NotificationManager.IMPORTANCE_NONE;
    }
    static boolean quiet(Context c){return c.getSharedPreferences("local-settings",0).getBoolean("quiet",false);}
    static void quiet(Context c,boolean value){
        c.getSharedPreferences("local-settings",0).edit().putBoolean("quiet",value).apply();
        if(value)manager(c).cancelAll();
    }
    static String tapKey(Context c) {
        android.content.SharedPreferences prefs=c.getSharedPreferences("local-settings",0);
        String key=prefs.getString("tap",null);
        if(key==null){key=java.util.UUID.randomUUID().toString();prefs.edit().putString("tap",key).apply();}
        return key;
    }
    static boolean isOwnTap(Context c,Intent i){
        return tapKey(c).equals(i.getStringExtra("tap"));
    }
    private static Uri key(long id){return new Uri.Builder().scheme("athena-notice").authority("local").appendPath(Long.toString(id)).build();}
    static long id(Intent i){
        if(i==null||i.getData()==null)return 0;
        try {long n=Long.parseLong(i.getData().getLastPathSegment());return key(n).equals(i.getData())?n:0;}
        catch(RuntimeException e){return 0;}
    }
    private static PendingIntent intent(Context c,long id,String action) {
        Intent i=new Intent(c,ReminderReceiver.class).setAction(action).setData(key(id));
        return PendingIntent.getBroadcast(c,0,i,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
    }
    static void revoke(Context c,long id) {
        c.getSystemService(AlarmManager.class).cancel(intent(c,id,FIRE));
        manager(c).cancel("reminder-"+id,1);
        intent(c,id,LATER).cancel();
    }
    static void close(Context c,long id){
        Workspace.open(c).closeBell(id);
        revoke(c,id);
    }
    static void arm(Context c,Workspace.Bell b){
        if(b==null||!"waiting".equals(b.state))return;
        manager(c).cancel("reminder-"+b.id,1);
        try{
            c.getSystemService(AlarmManager.class).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,b.at,intent(c,b.id,FIRE));
        }catch(SecurityException|IllegalStateException denied){
            // A restricted scheduler or per-app quota cannot remove the foreground fallback.
        }
    }
    static void snooze(Context c,long id) {
        Workspace db=Workspace.open(c);
        long next=db.snooze(id,System.currentTimeMillis()+Rules.TEN_MINUTES);
        if(next==0)return;
        revoke(c,id);
        arm(c,db.bell(next));
    }

    static void reconcile(Context c,boolean rearm) {
        Schedules.reconcile(c,rearm);
        Workspace db=Workspace.open(c);
        for(Workspace.Bell b:db.bells()){
            if(!"waiting".equals(b.state))continue;
            if(b.at<=System.currentTimeMillis())deliver(c,b.id);
            else if(rearm)arm(c,b);
        }
    }
    static void clearClosed(Context c,List<Workspace.Bell> previous){
        Workspace db=Workspace.open(c);
        for(Workspace.Bell old:previous) if(db.bell(old.id)==null)revoke(c,old.id);
    }
    private static void deliver(Context c,long id) {
        Workspace db=Workspace.open(c);
        Workspace.Bell b=db.fire(id,System.currentTimeMillis());
        if(b==null)return;
        MainActivity activity=foreground();
        if(activity!=null){activity.onDue(b);return;}
        if(!enabled(c)||quiet(c))return;
        channels(c);
        String channel=b.doc==0?TIME:WORK;
        if(!allows(c,channel))return;
        try {manager(c).notify("reminder-"+id,1,notification(c,b,db.pending()));}
        catch(SecurityException ignored){/* The persisted in-app entry survives permission revocation. */}
    }
    static Notification notification(Context c,Workspace.Bell b,int pending){
        long id=b.id;
        String channel=b.doc==0?TIME:WORK;
        String text=b.doc==0?"有一条到点提醒":"有一份成果等你确认";
        Intent open=new Intent(c,MainActivity.class).setAction(OPEN).setData(key(id)).putExtra("tap",tapKey(c))
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap=PendingIntent.getActivity(c,0,open,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        Notification generic=new Notification.Builder(c,channel).setSmallIcon(R.drawable.notification)
            .setContentTitle("Athena").setContentText(text).build();
        return new Notification.Builder(c,channel).setSmallIcon(R.drawable.notification)
            .setContentTitle("Athena").setContentText(text).setColor(0xff674caa).setNumber(pending)
            .setCategory(Notification.CATEGORY_REMINDER).setOnlyAlertOnce(true).setAutoCancel(true)
            .setContentIntent(tap).setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(generic)
            .addAction(new Notification.Action.Builder(null,"稍后提醒",intent(c,id,LATER)).build())
            .addAction(new Notification.Action.Builder(null,"查看",tap).build()).build();
    }
    @Override public void onReceive(Context c,Intent i) {
        String action=i.getAction();
        if(Schedules.FIRE.equals(action))Schedules.deliver(c,Schedules.id(i),i.getLongExtra("revision",0));
        else if(FIRE.equals(action))deliver(c,id(i));
        else if(LATER.equals(action))snooze(c,id(i));
        else if(Intent.ACTION_BOOT_COMPLETED.equals(action)||Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
                ||Intent.ACTION_TIME_CHANGED.equals(action))reconcile(c,true);
    }
}
