package cn.athena.mobile;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.os.Bundle;
import android.util.Log;

import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import org.json.JSONObject;
import org.json.JSONException;

/**
 * Self-instrumenting package. Compiles the same Workspace, Rules and snapshot parser
 * but never opens the preview app, a network connection or another application's files.
 */
public final class WorkspaceChecks extends Instrumentation {
    private final StringBuilder results=new StringBuilder();
    private int n;
    private Workspace db;
    private void expect(String label,boolean ok){
        if(!ok)throw new AssertionError(label);
        results.append("\nPASS ").append(++n).append("  ").append(label);
    }
    private void refused(String label,Runnable action){
        try{action.run();}catch(IllegalArgumentException expected){expect(label,true);return;}
        throw new AssertionError(label);
    }
    @Override public void onCreate(Bundle args){super.onCreate(args);start();}
    @Override public void onStart(){
        Context ctx=getTargetContext();
        String name="isolated-"+UUID.randomUUID()+".db";
        int code=Activity.RESULT_CANCELED;
        try {
            expect("独立测试包","cn.athena.mobile.checks".equals(ctx.getPackageName()));
            db=new Workspace(ctx,name);
            basic(ctx,name);
            editorRecovery(ctx,name);
            versions();
            reminders();
            notifications(ctx);
            race();
            snapshot();
            expect("SQLite 完整性检查",db.getReadableDatabase().isDatabaseIntegrityOk());
            results.append("\nWORKSPACE_OK ").append(n).append('\n');
            code=Activity.RESULT_OK;
        } catch(Throwable problem) {
            results.append("\nWORKSPACE_FAILED ").append(Log.getStackTraceString(problem));
        } finally {
            if(db!=null)db.close();
            ctx.deleteDatabase(name);
            Bundle out=new Bundle();
            out.putString("stream",results.toString());
            finish(code,out);
        }
    }
    private void basic(Context ctx,String name){
        expect("初次启动无模拟数据",db.pending()==0&&db.tasks().isEmpty()&&db.documents(0).isEmpty()&&!db.unread());
        expect("默认主聊",db.chats().size()==1&&db.chat(1).name.equals("主聊"));
        long side=db.newChat("演示旁聊");
        String raw="    本地表格\n一,二,三  \r\n";
        long first=db.importText("资料.csv",raw);
        long second=db.copy(first,raw+"四,五,六\n");
        expect("导入保留缩进与换行并固定版本",db.doc(first).body.equals(raw)&&db.doc(second).version==2);
        refused("拒绝用旧版覆盖后来的副本",()->db.copy(first,"旧文"));
        db.draft(1,"主聊草稿",first);
        db.draft(side,"旁聊待发",second);
        refused("无效引用不替换原草稿",()->db.draft(1,"不应出现",99999));
        db.close();db=new Workspace(ctx,name);
        expect("关闭并重新打开工作库后草稿与引用按会话恢复",
            db.chat(1).draft.equals("主聊草稿")&&db.chat(1).ref==first&&db.chat(side).ref==second&&db.chat(side).draft.equals("旁聊待发"));
        db.send(side,"整理：订票；出发",first);
        List<Workspace.Line> messages=db.messages(side,20);
        expect("前后引用分别固定且发送原子清空当前草稿",messages.size()==2&&messages.get(0).doc==first
            &&messages.get(1).text.contains("2.  出发")&&db.chat(side).ref==0&&db.chat(1).ref==first);
        int count=db.chats().size();
        refused("失败的新建工作不创建空会话",()->db.create("","要求",0,first,false,false));
        expect("失败事务没有多余会话",db.chats().size()==count);
        long task=db.create("核对","订票\n出发",1,first,false,true);
        expect("从对话交办保留原文和引用",db.task(task).sourceDoc==first&&db.task(task).thread==1&&db.chat(1).ref==0);
        db.send(1,"待办",0);
        expect("本机回复对应真实工作数量",db.messages(1,1).get(0).text.contains("1 项待处理"));
        db.cancel(task,db.task(task).rev);
        expect("取消不影响独立导入件",db.doc(first).body.equals(raw)&&db.pending()==0);
    }
    private void editorRecovery(Context ctx,String name){
        String key=Workspace.Editor.task(0,0,false,"");
        db.saveEditor(key,"出差", "订票\n确认行程");
        db.close();db=new Workspace(ctx,name);
        Workspace.Editor before=db.editor(key);
        expect("工作表单在未提交时可恢复",before!=null&&before.heading.equals("出差")&&before.body.endsWith("确认行程"));
        expect("其他会话的表单不串用",db.editor(Workspace.Editor.task(1,0,false,""))==null);
        refused("提交校验失败保留表单",()->db.submitEditor(key,()->db.create("","",0,0,false,false)));
        expect("无效提交后原草稿仍然可读",db.editor(key).body.equals(before.body));
        long id=db.submitEditor(key,()->db.create(before.heading,before.body,0,0,false,false));
        expect("成功提交与移除草稿同一事务",db.editor(key)==null&&db.pending()==1);
        long v1=db.generate(id,db.task(id).rev,"");db.read(v1);
        String change=Workspace.Editor.revision(v1);
        db.saveEditor(change,"补充 ID","补充后的正文");
        db.close();db=new Workspace(ctx,name);
        expect("保留固定交付版本的手工修改草稿",db.editor(change).body.equals("补充后的正文"));
        long v2=db.revise(id,db.task(id).rev,v1,db.editor(change).heading,db.editor(change).body);
        expect("新版生效时原修改草稿退出",db.editor(change)==null&&db.doc(v2).body.equals("补充后的正文"));
        db.saveEditor(Workspace.Editor.revision(v2),"再改一次",null);
        db.cancel(id,db.task(id).rev);
        expect("工作取消时回收未提交的当前版本草稿",db.editor(Workspace.Editor.revision(v2))==null);
    }
    private void versions(){
        long sample=db.create(Rules.EXAMPLE,Rules.SOURCE,0,0,true,false);
        long other=db.create("第二项工作","先处理第一项",0,0,false,false);
        expect("重复导入同一示例不重复计数",sample==db.create(Rules.EXAMPLE,Rules.SOURCE,0,0,true,false)&&db.pending()==2);
        Workspace.Task empty=db.task(sample);
        refused("缺日期不能跳过示例澄清",()->db.generate(sample,empty.rev,""));
        refused("拒绝无效日期",()->db.generate(sample,empty.rev,"2027-02-30"));
        long doc=db.generate(sample,empty.rev,"2027-01-01");
        long otherDoc=db.generate(other,db.task(other).rev,"");
        expect("两个待处理与两个未读",db.pending()==2&&db.unread()&&db.task(sample).fresh&&db.task(other).fresh);
        Workspace.Task review=db.task(sample);
        refused("重复生成不得插入第二份 v1",()->db.generate(sample,empty.rev,"2027-01-02"));
        refused("未阅读不得确认",()->db.decide(sample,review.rev,doc));
        refused("未结束前不能另存替代交付",()->db.copy(doc,"替代"));
        db.read(doc);
        expect("只清当前版本的未读，待处理计数不变",db.unread()&&!db.task(sample).fresh&&db.task(other).fresh&&db.pending()==2);
        db.read(otherDoc);
        expect("两个版本都看过才清全局点",!db.unread()&&db.pending()==2);
        refused("禁止跨任务验收",()->db.decide(sample,review.rev,otherDoc));
        refused("拒绝过期 revision",()->db.decide(sample,empty.rev,doc));
        long bell=db.schedule(sample,doc,System.currentTimeMillis()+120000L);
        String one=db.doc(doc).body;
        refused("空修改不得产生新版",()->db.revise(sample,review.rev,doc,"增加负责人",one));
        long v2=db.revise(sample,review.rev,doc,"加一列负责人",Rules.revise(one,"加一列负责人",review.source,review.due,true));
        Workspace.Task updated=db.task(sample);
        expect("v2 保留旧正文并重新未读",updated.version==2&&updated.fresh&&db.doc(doc).body.equals(one)&&db.doc(v2).body.contains("周岚"));
        expect("升级版本自动关闭旧交付提醒",db.bell(bell)==null&&db.fire(bell,Long.MAX_VALUE)==null);
        db.read(doc);
        expect("回看旧版不能清除新版未读",db.unread()&&db.task(sample).fresh);
        refused("旧成果决策即使伪装成当前修订也失败",()->db.decide(sample,updated.rev,doc));
        refused("旧事件不能给过期交付设提醒",()->db.schedule(sample,doc,System.currentTimeMillis()+120000L));
        db.read(v2);
        long due=db.schedule(sample,v2,System.currentTimeMillis()+60000L);
        db.fire(due,Long.MAX_VALUE);
        db.decide(sample,updated.rev,v2);
        expect("确认有效 v2 后清理已到提醒",db.bell(due)==null&&db.pending()==1&&db.task(sample).accepted==v2);
        refused("重复确认失败",()->db.decide(sample,updated.rev,v2));
        refused("已确认不能取消",()->db.cancel(sample,db.task(sample).rev));
        long v3=db.copy(v2,db.doc(v2).body+"\n个人补充");
        expect("副本 v3 不替换已确认的 v2",db.doc(v3).version==3&&db.doc(v3).kind.equals("copy")
            &&db.task(sample).accepted==v2&&db.task(sample).delivery==v2&&db.documents(sample).size()==3);
        db.cancel(other,db.task(other).rev);
        expect("取消未验收工作保留正文",db.task(other).accepted==0&&db.doc(otherDoc).task==other&&!db.unread()&&db.pending()==0);
    }
    private void reminders(){
        long id=db.create("稍后处理","写摘要",0,0,false,false);
        Workspace.Task task=db.task(id);
        long next=System.currentTimeMillis()+120000L;
        refused("过期时间不能创建提醒",()->db.schedule(id,0,0));
        long alarm=db.schedule(id,0,next);
        long original=alarm;
        alarm=db.schedule(id,0,next+1);
        expect("改时间只保留新一轮提醒",original!=alarm&&db.bells().size()==1);
        expect("旧触发时间失效",db.fire(alarm,next)==null&&db.fire(original,Long.MAX_VALUE)==null);
        int before=db.messages(task.thread,100).size();
        expect("到时只触发一次",db.fire(alarm,next+1)!=null&&db.fire(alarm,next+2)==null);
        expect("到点记录仅投递一次",db.messages(task.thread,100).size()==before+1);
        expect("过期的稍后操作不能影响新一轮",db.snooze(original,next+10)==0&&db.bell(alarm).state.equals("due"));
        long later=db.snooze(alarm,next+Rules.TEN_MINUTES);
        expect("稍后恢复等待",db.bell(later).state.equals("waiting")&&db.fire(later,next+3)==null);
        expect("双击稍后只创建一条新提醒",db.snooze(alarm,next+Rules.TEN_MINUTES)==0&&db.bells().size()==1);
        db.cancel(id,task.rev);
        expect("取消后不补发",db.bells().isEmpty()&&db.fire(later,Long.MAX_VALUE)==null);
        expect("快捷面板可回到发生动态的原工作",db.events(1).get(0).task==id);
    }
    private void notifications(Context ctx) {
        ReminderReceiver.channels(ctx);
        android.app.NotificationManager manager=ctx.getSystemService(android.app.NotificationManager.class);
        expect("提醒和成果注册在两个不同的系统渠道",manager.getNotificationChannel(ReminderReceiver.TIME)!=null
            &&manager.getNotificationChannel(ReminderReceiver.WORK)!=null&&!ReminderReceiver.TIME.equals(ReminderReceiver.WORK));
        if(android.os.Build.VERSION.SDK_INT>=33)expect("无通知权限时不尝试发送",!ReminderReceiver.enabled(ctx));
        long t=db.create("不可出现在通知中的标题","私密要求",0,0,false,false);
        long when=System.currentTimeMillis()+100000L;
        long id=db.schedule(t,0,when);
        Workspace.Bell original=db.fire(id,when+1);
        android.app.Notification note=ReminderReceiver.notification(ctx,original,7);
        expect("工作提醒保留通用内容、绝对数量和私有可见性",note.getChannelId().equals(ReminderReceiver.TIME)
            &&note.number==7&&note.visibility==android.app.Notification.VISIBILITY_PRIVATE
            &&note.extras.getCharSequence(android.app.Notification.EXTRA_TEXT).toString().equals("有一条到点提醒"));
        expect("锁屏替代版不带标题正文和行动",note.publicVersion!=null
            &&"Athena".contentEquals(note.publicVersion.extras.getCharSequence(android.app.Notification.EXTRA_TITLE))
            &&"有一条到点提醒".contentEquals(note.publicVersion.extras.getCharSequence(android.app.Notification.EXTRA_TEXT))
            &&(note.publicVersion.actions==null||note.publicVersion.actions.length==0));
        expect("通知只提供稍后和查看，无直接验收",note.actions.length==2&&"稍后提醒".contentEquals(note.actions[0].title)
            &&"查看".contentEquals(note.actions[1].title)&&note.contentIntent.equals(note.actions[1].actionIntent));
        if(android.os.Build.VERSION.SDK_INT>=31)expect("通知动作均使用不可变的 PendingIntent",
            note.actions[0].actionIntent.isImmutable()&&note.contentIntent.isImmutable());
        long doc=db.generate(t,db.task(t).rev,"");
        long replacement=db.schedule(t,doc,when+1000);
        android.app.Notification review=ReminderReceiver.notification(ctx,db.fire(replacement,when+1001),1);
        expect("成果渠道锁屏不含文件名和版本正文",review.getChannelId().equals(ReminderReceiver.WORK)
            &&"有一份成果等你确认".contentEquals(review.publicVersion.extras.getCharSequence(android.app.Notification.EXTRA_TEXT)));
        expect("不同提醒轮次原通知无法操作新提醒",!review.contentIntent.equals(note.contentIntent)
            &&!review.actions[0].actionIntent.equals(note.actions[0].actionIntent));
        android.content.Intent fake=new android.content.Intent(ReminderReceiver.OPEN).setData(android.net.Uri.parse("athena-notice://local/"+replacement));
        expect("无本机点击标识的外部启动不能打开提醒",ReminderReceiver.id(fake)==replacement&&!ReminderReceiver.isOwnTap(ctx,fake));
        expect("非预期 URI 不能匹配工作",ReminderReceiver.id(fake.setData(android.net.Uri.parse("athena-notice://other/"+replacement)))==0);
        expect("构造通知不会确认或标记已读",db.unread()&&db.task(t).accepted==0);
        note.contentIntent.cancel();note.actions[0].actionIntent.cancel();
        review.contentIntent.cancel();review.actions[0].actionIntent.cancel();
        db.cancel(t,db.task(t).rev);
    }
    private void race() throws Exception {
        long t=db.create("并发核对","验收",0,0,false,false);
        long d=db.generate(t,db.task(t).rev,"");db.read(d);
        long rev=db.task(t).rev;
        ExecutorService pool=Executors.newFixedThreadPool(2);
        CountDownLatch go=new CountDownLatch(1);
        try{
            Future<Boolean> first=pool.submit(()->{go.await();try{db.decide(t,rev,d);return true;}catch(IllegalArgumentException ignored){return false;}});
            Future<Boolean> second=pool.submit(()->{go.await();try{db.revise(t,rev,d,"注","新版本");return true;}catch(IllegalArgumentException ignored){return false;}});
            go.countDown();
            expect("两个并发决定只提交一个事务",first.get()!=second.get()&&db.task(t).rev==rev+1);
        }finally{pool.shutdownNow();}
    }
    private void snapshot()throws Exception{
        JSONObject s=new JSONObject().put("protocol","athena-android-lab-v1").put("detailRevision",1)
            .put("status",Rules.REVIEW).put("pendingCount",1).put("name","file").put("title","sample")
            .put("versionNumber",1).put("body","仅示例可见的正文");
        for(String key:new String[]{"spaceId","taskId","executionId","fileId","versionId"})s.put(key,UUID.randomUUID().toString());
        LabClient.Snapshot snap=new LabClient.Snapshot(s);
        JSONObject command=snap.command(false,UUID.randomUUID().toString());
        expect("联调命令仅含八个白名单字段，不含正文",command.length()==8&&!command.toString().contains(snap.body)
                &&command.getString("note").equals("请加一列负责人"));
        try{
            new LabClient.Snapshot(s.put("pendingCount",0));
            throw new AssertionError("inconsistent lab snapshot");
        }catch(JSONException expected){expect("拒绝相互矛盾的回执",true);}
    }
}
