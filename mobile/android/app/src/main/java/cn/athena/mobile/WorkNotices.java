package cn.athena.mobile;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;

/** A private work notification is a pointer to one revision. It is never an approval. */
final class WorkNotices {
    static final String OPEN="cn.athena.mobile.OPEN_RESULT";
    private static final int TYPE=3;
    static boolean actionable(Workspace.Task task){
        return "plan_pending".equals(task.status)||"interrupted".equals(task.status)||Rules.REVIEW.equals(task.status);
    }
    static String label(Workspace.Task task){
        if("plan_pending".equals(task.status))return "有一份计划等你核对";
        if("interrupted".equals(task.status))return "有一项工作需要恢复";
        return "有一份成果等你确认";
    }
    private static Uri uri(Workspace.Task task){
        return new Uri.Builder().scheme("athena-work").authority("local").appendPath(Long.toString(task.id))
                .appendPath(Long.toString(task.rev)).appendPath(Long.toString(task.delivery)).build();
    }
    static Workspace.Task resolve(Context c,Intent i,Workspace db){
        if(i==null||!OPEN.equals(i.getAction())||!ReminderReceiver.isOwnTap(c,i)||i.getData()==null)return null;
        try{
            if(i.getData().getPathSegments().size()!=3)return null;
            Workspace.Task t=db.task(Long.parseLong(i.getData().getPathSegments().get(0)));
            return actionable(t)&&uri(t).equals(i.getData())?t:null;
        }catch(IllegalArgumentException e){return null;}
    }
    static Notification build(Context c,Workspace.Task task,int count){
        Intent open=new Intent(c,MainActivity.class).setAction(OPEN).setData(uri(task))
                .putExtra("tap",ReminderReceiver.tapKey(c)).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pending=PendingIntent.getActivity(c,0,open,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        Notification generic=new Notification.Builder(c,ReminderReceiver.WORK).setSmallIcon(R.drawable.notification)
                .setContentTitle("Athena").setContentText("有一项工作更新").build();
        return new Notification.Builder(c,ReminderReceiver.WORK).setSmallIcon(R.drawable.notification)
                .setContentTitle("Athena").setContentText(label(task)).setOnlyAlertOnce(true).setAutoCancel(true)
                .setNumber(count).setContentIntent(pending).setVisibility(Notification.VISIBILITY_PRIVATE)
                .setPublicVersion(generic).setCategory(Notification.CATEGORY_STATUS).build();
    }
    static void post(Context context,Workspace db,long id){
        if(ReminderReceiver.foreground()!=null||ReminderReceiver.quiet(context))return;
        if(!ReminderReceiver.allows(context,ReminderReceiver.WORK))return;
        Workspace.Task task=db.task(id);
        if(!actionable(task))return;
        try{context.getSystemService(NotificationManager.class).notify("result-"+id,TYPE,build(context,task,db.pending()));}
        catch(SecurityException ignored){/* The pending item remains in the work list. */}
    }
    static void dismiss(Context c,long task){
        c.getSystemService(NotificationManager.class).cancel("result-"+task,TYPE);
    }
}
