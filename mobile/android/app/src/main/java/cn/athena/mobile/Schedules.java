package cn.athena.mobile;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;

/** Local scheduling. Each occurrence writes one receipt before any optional system alert. */
final class Schedules {
    static final String FIRE="cn.athena.mobile.SCHEDULED",OPEN="cn.athena.mobile.SCHEDULE_OPEN";
    private final Workspace w;
    Schedules(Workspace workspace){w=workspace;}
    static final class Rule{
        final long id,at,thread,revision;
        final String title,repeat,kind,policy,state,scope;
        final boolean attachment;
        Rule(Cursor c){
            id=c.getLong(0);title=c.getString(1);at=c.getLong(2);repeat=c.getString(3);kind=c.getString(4);
            thread=c.getLong(5);policy=c.getString(6);attachment=c.getInt(7)!=0;state=c.getString(8);
            revision=c.getLong(9);scope=c.getString(11);
        }
        String label(){
            return ("done".equals(state)?"已结束":"paused".equals(state)?"已暂停":ScheduleRules.label(repeat))+
                    " · "+(scope.startsWith("doc:")?"资料摘录":"report".equals(kind)?"工作汇总":"提醒");
        }
        ScheduleRules.Draft draft(){
            ScheduleRules.Draft d=new ScheduleRules.Draft(at,thread);
            d.name=title;d.kind=kind;d.repeat=repeat;d.policy=policy;d.attachment=attachment;d.scope=scope;return d;
        }
    }
    static final class Run{
        final long id,rule,at,doc,planned;
        final String body;
        final boolean sent;
        Run(Cursor c){id=c.getLong(0);rule=c.getLong(1);planned=c.getLong(2);at=c.getLong(3);body=c.getString(4);
            doc=c.getLong(5);sent=c.getInt(6)>0;}
    }
    List<Rule> list(){
        List<Rule> items=new ArrayList<>();
        try(Cursor c=w.rows("SELECT * FROM schedules WHERE state<>'deleted' ORDER BY state='active' DESC,at")){
            while(c.moveToNext())items.add(new Rule(c));
        }return items;
    }
    Rule get(long id){
        try(Cursor c=w.rows("SELECT * FROM schedules WHERE id=? AND state<>'deleted'",id)){
            return c.moveToFirst()?new Rule(c):null;
        }
    }
    List<Run> runs(long rule){
        List<Run> items=new ArrayList<>();
        try(Cursor c=w.rows("SELECT * FROM runs WHERE schedule_id=? ORDER BY id DESC LIMIT 60",rule)){
            while(c.moveToNext())items.add(new Run(c));
        }return items;
    }
    long save(Rule old,ScheduleRules.Draft draft,long sourceChat,String source){
        return w.write(()->{
            String title=Rules.required(draft.name,500);
            if(draft.at<=System.currentTimeMillis())throw new IllegalArgumentException("请重新选择未来的时间");
            ScheduleRules.label(draft.repeat);w.chat(draft.thread);
            Workspace.check(draft.kind.equals("report")||draft.kind.equals("reminder"));
            Workspace.check(draft.policy.equals("silent")||draft.policy.equals("always")||draft.policy.equals("exception"));
            if(draft.kind.equals("reminder")){
                Workspace.check(!draft.attachment&&!draft.policy.equals("exception")&&draft.scope.isEmpty());
            }else if(!draft.scope.isEmpty()){
                scopeName(draft.scope);
                if(draft.scope.startsWith("doc:")){
                    Workspace.Doc doc=w.doc(Long.parseLong(draft.scope.substring(4)));
                    if(doc.hidden||!Assistant.canRead(doc))throw new IllegalArgumentException("请重新选择有正文的资料版本");
                }
            }
            long id;
            if(old==null){
                id=w.insert("schedules","title",title,"at",draft.at,"frequency",draft.repeat,"kind",draft.kind,
                        "thread_id",draft.thread,"policy",draft.policy,"attachment",draft.attachment?1:0,"state","active","scope",draft.scope);
            }else{
                Rule current=get(old.id);Workspace.check(current!=null&&current.revision==old.revision);
                id=old.id;
                w.db().execSQL("UPDATE schedules SET title=?,at=?,frequency=?,kind=?,thread_id=?,policy=?,attachment=?,scope=?,state='active',revision=revision+1 WHERE id=?",
                    new Object[]{title,draft.at,draft.repeat,draft.kind,draft.thread,draft.policy,draft.attachment?1:0,draft.scope,id});
            }
            if(sourceChat>0){
                w.message(sourceChat,"user",source,0,0);
                long mid=w.message(sourceChat,"schedule","已建立定时任务 · "+title,0,0);
                w.db().execSQL("UPDATE messages SET origin=? WHERE id=?",new Object[]{id,mid});
                if(w.chat(sourceChat).draft.trim().equals(source.trim()))w.draft(sourceChat,"",0);
            }
            return id;
        });
    }
    void state(Rule old,String next){
        w.write(()->{
            Rule rule=get(old.id);Workspace.check(rule!=null&&rule.revision==old.revision);
            Workspace.check("paused".equals(next)||"deleted".equals(next)||"active".equals(next));
            if(next.equals("active")&&rule.at<=System.currentTimeMillis())throw new IllegalArgumentException("原时间已过，请编辑后恢复");
            w.db().execSQL("UPDATE schedules SET state=?,revision=revision+1 WHERE id=?",new Object[]{next,rule.id});
            return 0;
        });
    }
    String scopeName(String key){
        if(key.isEmpty())return "全部工作";
        if(key.matches("task:[1-9][0-9]*"))return "工作 · "+w.task(Long.parseLong(key.substring(5))).title;
        if(key.matches("goal:[1-9][0-9]*"))return "目标 · "+new Personal(w).goal(Long.parseLong(key.substring(5))).title;
        if(key.matches("doc:[1-9][0-9]*")){
            Workspace.Doc doc=w.doc(Long.parseLong(key.substring(4)));
            return "资料 · "+doc.label()+(doc.hidden?" · 已移出":"");
        }
        throw new IllegalArgumentException("请重新选择目标、工作或资料");
    }
    static final class Scope {
        final String key,name,label;
        Scope(String key,String name,String label){
            this.key=key;this.name=name;this.label=label;
        }
    }
    List<Scope> scopes(){
        List<Scope> choices=new ArrayList<>();
        for(Personal.Goal goal:new Personal(w).goals())
            choices.add(new Scope("goal:"+goal.id,goal.title,"目标 · "+goal.title+"  #"+goal.id));
        for(Workspace.Task task:w.tasks())if(!task.example&&!task.status.equals(Rules.CANCELLED))
            choices.add(new Scope("task:"+task.id,task.title,"工作 · "+task.title+"  #"+task.id+" · "+task.label()));
        for(Workspace.Doc doc:w.documents(0))if(Assistant.canRead(doc))
            choices.add(new Scope("doc:"+doc.id,doc.name,"资料 · "+doc.label()+"  #"+doc.id));
        return choices;
    }
    /** Names only suggest choices. The final rule binds to the chosen identifier, never to a name. */
    List<Scope> matches(String input){
        List<Scope> matches=new ArrayList<>();
        String quoted=ScheduleRules.quoted(input);
        String compact=input.replaceAll("\\s+","");
        for(Scope s:scopes()){
            String name=s.name.replaceAll("\\s+","");
            if(!quoted.isEmpty()?s.name.equals(quoted):name.length()>=3&&compact.contains(name))matches.add(s);
        }
        return matches;
    }
    private String report(Rule rule,long now,boolean[] exception){
        LocalDate today=Instant.ofEpochMilli(now).atZone(ZoneId.systemDefault()).toLocalDate();
        StringBuilder text=new StringBuilder("## "+rule.title+"\n"+today+"\n\n");
        if(rule.scope.startsWith("doc:")){
            Workspace.Doc doc=w.doc(Long.parseLong(rule.scope.substring(4)));
            if(doc.hidden||!Assistant.canRead(doc)){
                exception[0]=true;
                return text.append("指定资料已移出或无法读取，未摘录。请在定时任务中重新选择版本。").toString();
            }
            return text.append("资料摘录 · ").append(doc.label()).append("\n\n")
                    .append(Assistant.clip(doc.body,1200)).toString();
        }
        int pending=0,finished=0,active=0;
        for(Workspace.Task task:w.tasks()){
            if(!rule.scope.isEmpty()&&!rule.scope.equals("goal:"+task.goal)&&!rule.scope.equals("task:"+task.id))continue;
            if(task.example||task.status.equals(Rules.CANCELLED))continue;
            if(!Rules.undecided(task.status)){
                LocalDate updated=Instant.ofEpochMilli(task.updated).atZone(ZoneId.systemDefault()).toLocalDate();
                if(updated.isBefore(today.minusDays(rule.repeat.equals("weekly")?6:0)))continue;
                finished++;
            }else if(Rules.pending(task.status))pending++;else active++;
            boolean late=false;
            if(!task.due.isEmpty()&&Rules.undecided(task.status))late=LocalDate.parse(task.due).isBefore(today);
            if(late||task.status.equals(Rules.BLOCKED)||Personal.needsResume(task.status))exception[0]=true;
            if(text.length()<30000)text.append("- ").append(task.title).append(" · ").append(task.label())
                .append(late?" · 已过期":"").append('\n');
        }
        if(pending+finished+active==0)text.append("当前范围内暂无工作记录。\n");
        return text.append("\n待处理 ").append(pending).append(" 项，执行中 ").append(active)
                .append(" 项，已确认 ").append(finished).append(" 项。").toString();
    }
    Run fire(long id,long expected,long now){
        return w.write(()->{
            Rule rule=get(id);
            if(rule==null||rule.at>now||!rule.state.equals("active")||rule.revision!=expected)return null;
            boolean[] exceptional={false};
            String text="report".equals(rule.kind)?report(rule,now,exceptional):rule.title;
            boolean send=rule.policy.equals("always")||rule.policy.equals("exception")&&exceptional[0];
            long doc=rule.attachment?w.importText(Assistant.clip(rule.title,120).replace('\n',' ')+"-"+Instant.ofEpochMilli(now)
                    .atZone(ZoneId.systemDefault()).toLocalDate()+".md",text):0;
            w.insert("runs","schedule_id",id,"planned",rule.at,"created",now,"body",text,"doc_id",Workspace.optional(doc),"sent",send?1:0);
            if(send){
                long mid=w.message(rule.thread,"schedule",text,0,doc);
                w.db().execSQL("UPDATE messages SET origin=? WHERE id=?",new Object[]{id,mid});
            }
            long next=ScheduleRules.next(rule.repeat,rule.at,now,ZoneId.systemDefault());
            w.db().execSQL("UPDATE schedules SET at=?,state=?,revision=revision+1 WHERE id=?",new Object[]{next==0?rule.at:next,
                    next==0?"done":"active",id});
            return runs(id).get(0);
        });
    }
    private static Uri uri(long id){return Uri.parse("athena-schedule://local/"+id);}
    static long id(Intent i){
        if(i==null||i.getData()==null)return 0;
        try{long id=Long.parseLong(i.getData().getLastPathSegment());return uri(id).equals(i.getData())?id:0;}
        catch(Exception e){return 0;}
    }
    static void arm(Context context,Rule r){
        if(r==null)return;
        Intent event=new Intent(context,ReminderReceiver.class).setAction(FIRE).setData(uri(r.id)).putExtra("revision",r.revision);
        PendingIntent pending=PendingIntent.getBroadcast(context,0,event,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        AlarmManager am=context.getSystemService(AlarmManager.class);
        if(!"active".equals(r.state)){am.cancel(pending);return;}
        try{am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,r.at,pending);}
        catch(IllegalStateException|SecurityException ignored){}
    }
    static void cancel(Context context,long id){
        context.getSystemService(NotificationManager.class).cancel("schedule-"+id,2);
        PendingIntent alarm=PendingIntent.getBroadcast(context,0,new Intent(context,ReminderReceiver.class).setAction(FIRE)
                .setData(uri(id)),PendingIntent.FLAG_NO_CREATE|PendingIntent.FLAG_IMMUTABLE);
        if(alarm!=null){context.getSystemService(AlarmManager.class).cancel(alarm);alarm.cancel();}
    }
    static void reconcile(Context c,boolean rearm){
        Schedules s=new Schedules(Workspace.open(c));
        for(Rule r:s.list())if("active".equals(r.state)){
            if(r.at<=System.currentTimeMillis())deliver(c,r.id,r.revision);
            else if(rearm)arm(c,r);
        }
    }
    static void deliver(Context c,long id,long rev){
        Workspace w=Workspace.open(c);
        Schedules s=new Schedules(w);
        Run run=s.fire(id,rev,System.currentTimeMillis());
        if(run==null)return;
        Rule rule=s.get(id);arm(c,rule);
        MainActivity visible=ReminderReceiver.foreground();
        if(visible!=null){visible.onScheduled(rule,run);return;}
        if(!run.sent||ReminderReceiver.quiet(c)||!ReminderReceiver.enabled(c))return;
        ReminderReceiver.channels(c);
        if(!ReminderReceiver.allows(c,ReminderReceiver.TIME))return;
        Intent intent=new Intent(c,MainActivity.class).setAction(OPEN).setData(uri(id))
            .putExtra("tap",ReminderReceiver.tapKey(c)).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap=PendingIntent.getActivity(c,0,intent,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        Notification n=new Notification.Builder(c,ReminderReceiver.TIME).setSmallIcon(R.drawable.notification)
                .setContentTitle("Athena").setContentText("有一条定时任务更新").setVisibility(Notification.VISIBILITY_PRIVATE)
                .setNumber(w.pending()).setContentIntent(tap).setAutoCancel(true).build();
        try{c.getSystemService(NotificationManager.class).notify("schedule-"+id,2,n);}catch(SecurityException ignored){}
    }
}
