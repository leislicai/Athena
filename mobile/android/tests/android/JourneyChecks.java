package cn.athena.mobile;

import android.app.Activity;
import android.app.Dialog;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.graphics.Rect;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.TextView;

import java.util.concurrent.Callable;
import java.util.concurrent.FutureTask;

/**
 * Repeatable native view test, compiled into cn.athena.mobile.checks only. No system UI
 * dispatcher, network access, other apps, user storage, external intents or permission grants.
 */
public class JourneyChecks extends Instrumentation {
    final StringBuilder results=new StringBuilder();
    MainActivity app;
    private int count;

    @Override public void onCreate(Bundle args){super.onCreate(args);start();}
    @Override public void onStart(){
        int result=Activity.RESULT_CANCELED;
        Context ctx=getTargetContext();
        try {
            if(!"cn.athena.mobile.checks".equals(ctx.getPackageName()))throw new AssertionError("Requires the self-contained test APK");
            // Each runner is isolated from the installed personal application.
            ctx.deleteDatabase("athena-local.db");
            ctx.getSharedPreferences("local-settings",0).edit().clear().commit();
            ctx.getSharedPreferences("models",0).edit().clear().commit();
            app=(MainActivity)startActivitySync(new Intent(ctx,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            waitForIdleSync();
            expect("个人版首次启动直达主聊，默认离线模型并提供语音",()->app.route().page.equals("chat")&&app.route().id==1&&has("语音输入")&&has("本机 Qwen3*"));
            exercise();
            result=Activity.RESULT_OK;
            results.append("\n"+suite()+"_OK ").append(count).append('\n');
        }catch(Throwable t){results.append("\n"+suite()+"_FAILED ").append(Log.getStackTraceString(t));}
        finally{
            if(app!=null)runOnMainSync(()->app.finish());
            Bundle out=new Bundle();out.putString("stream",results.toString());finish(result,out);
        }
    }
    void exercise()throws Exception{
        tap("工作");versions();drafts();reminderLinks();belowFold();resultVersions();pdfRecovery();
    }
    String suite(){return "JOURNEY";}
    <T>T ui(Callable<T> action)throws Exception{
        FutureTask<T> f=new FutureTask<>(action);runOnMainSync(f);return f.get();
    }
    void expect(String label,Callable<Boolean> check)throws Exception{await(label,2500,check);}
    void await(String label,long millis,Callable<Boolean> check)throws Exception{
        long end=SystemClock.uptimeMillis()+millis;
        while(!ui(check)){
            if(SystemClock.uptimeMillis()>=end)throw new AssertionError(label);
            waitForIdleSync();SystemClock.sleep(32);
        }
        results.append("\nPASS ").append(++count).append("  ").append(label);
    }
    private View surface(){
        Dialog prompt=app.activeConfirmation();
        if(prompt==null&&app.sheet!=null&&app.sheet.isShowing())prompt=app.sheet;
        return (prompt==null?app.getWindow():prompt.getWindow()).getDecorView();
    }
    private View find(View v,String label){
        if(v.getVisibility()!=View.VISIBLE)return null;
        if(label.equals(v.getContentDescription()))return v;
        if(v instanceof TextView){
            String text=((TextView)v).getText().toString();
            if(label.equals(text)||(label.endsWith("*")&&text.startsWith(label.substring(0,label.length()-1))))return v;
        }
        if(v instanceof ViewGroup){
            ViewGroup group=(ViewGroup)v;
            for(int i=0;i<group.getChildCount();i++){
                View child=find(group.getChildAt(i),label);
                if(child!=null)return child;
            }
        }
        return null;
    }
    boolean has(String label){return find(surface(),label)!=null;}
    View require(String label){
        View v=find(surface(),label);
        if(v==null)throw new AssertionError("Not found on "+app.route().page+" – "+label);
        return v;
    }
    void tap(String label)throws Exception{
        waitForIdleSync();
        ui(()->{
            View v=require(label);
            while(!v.isClickable()&&v.getParent() instanceof View)v=(View)v.getParent();
            if(!v.isEnabled()||!v.isClickable())throw new AssertionError("Not actionable – "+label);
            v.requestRectangleOnScreen(new Rect(0,0,v.getWidth(),v.getHeight()),true);
            if(!v.performClick())throw new AssertionError("Tap not handled – "+label);
            return null;
        });
        waitForIdleSync();
    }
    void enter(String label,String text)throws Exception{
        ui(()->{((EditText)require(label)).setText(text);return null;});
        waitForIdleSync();
    }
    void back()throws Exception{
        ui(()->{app.back();return null;});waitForIdleSync();
    }
    private void versions()throws Exception{
        expect("独立启动显示本机空工作空间",()->app.db.pending()==0&&has("新建第一项工作"));
        tap("体验示例工作");
        long id=ui(()->app.route().id);
        expect("补充日期只有一个待处理",()->app.db.pending()==1&&has("交付时间定在哪一天？"));
        tap(ui(()->has("本周五*")?"本周五*":"下周五*"));
        expect("工作详情不清未读",()->app.db.task(id).fresh&&has("查看并确认 v1"));
        back();
        expect("待处理数字及未读圆点同时可见",()->has("工作，1 项待处理")&&has("资料，有未读成果"));
        tap("打开助手快捷面板");
        expect("快捷面板只查看概览不清点",()->has("最近动态")&&app.db.unread());
        tap("关闭面板");tap(Rules.EXAMPLE);tap("查看并确认 v1");
        expect("阅读正文只清点，工作仍待确认",()->!app.db.unread()&&app.db.pending()==1);
        tap("要求修改");tap("加一列负责人");tap("关闭面板");tap("要求修改");
        expect("重新打开本版可续写修改意见",()->has("加一列负责人")&&has("已恢复本版本的修改草稿*"));
        tap("预览修改");
        String original=ui(()->((EditText)require("修改后的正文")).getText().toString());
        expect("预览正确列出虚构负责人",()->original.contains("林知夏")&&original.contains("周岚"));
        enter("修改后的正文",original+"\n补充手工说明");
        tap("关闭面板");tap("要求修改");tap("预览修改");
        expect("重进预览不覆盖手工修改",()->((EditText)require("修改后的正文")).getText().toString().endsWith("补充手工说明"));
        tap("提交修改并生成 v2");
        expect("新版重新未读，旧版归入历史",()->has("清单 v1 · 历史版本")&&app.db.unread());
        tap("清单 v1 · 历史版本");
        expect("旧版无决定入口且不清新圆点",()->!has("确认此版本")&&!has("要求修改")&&app.db.unread());
        tap("查看最新交付版 v2");
        expect("直达当前正文可以确认",()->!app.db.unread()&&has("确认此版本"));
        tap("确认此版本");tap("取消");
        expect("退出确认层不会改变工作",()->app.db.pending()==1&&app.db.task(id).accepted==0);
        tap("确认此版本");tap("确认 v2");
        expect("确认 v2 更新数字并移除决定",()->app.db.pending()==0&&has("已确认版 · v2")&&!has("确认此版本"));
        tap("文件操作");tap("另存资料副本");tap("保存副本 v3");
        expect("副本 v3 没有覆盖已确认 v2",()->has("资料副本 · v3")&&has("打开已确认版 v2")&&app.db.task(id).version==2);
        tap("带入对话");
        expect("带入指定副本，没有自动发送",()->app.route().page.equals("chat")&&app.db.doc(app.db.chat(1).ref).version==3&&app.db.messages(1,1).isEmpty());
        tap("移除引用");
    }
    private void drafts()throws Exception{
        String field="发消息，或输入「待办」";
        enter(field,"整理：确认日期；准备附件");
        tap("工作");tap("对话");
        expect("切页后恢复未发送草稿",()->has("整理：确认日期；准备附件"));
        tap("发送");
        expect("本机整理回复和发件原子落库",()->app.db.messages(1,10).size()==2&&has("1.  确认日期*")&&app.db.chat(1).draft.isEmpty());
        tap("工作");tap("新建工作");
        enter("例如  整理本周回访","可恢复的工作");
        enter("逐行写下要完成的事项","一\n二");
        tap("关闭面板");tap("新建工作");
        expect("新建工作表单可恢复且不计入待办",()->has("可恢复的工作")&&has("一\n二")&&app.db.pending()==0);
        tap("加入待处理");tap("设置提醒");tap("1 分钟后");
        expect("单次提醒处于等待状态",()->has("已设置提醒")&&app.db.bells().size()==1);
        tap("工作操作");tap("取消工作");tap("取消工作");
        expect("二次确认取消工作后停止提醒",()->has("已取消")&&app.db.pending()==0&&app.db.bells().isEmpty());
        back();tap("新建工作");
        expect("已提交的表单不会复现",()->!has("可恢复的工作"));
        tap("关闭面板");
    }
    // Exercise the notification's actual PendingIntent against this package's own foreground
    // Activity. Nothing is sent to the notification tray, and no permission is requested.
    private void reminderLinks()throws Exception{
        tap("对话");
        String draft="打开提醒前未发送的文字";
        enter("发消息，或输入「待办」",draft);
        Workspace.Bell due=ui(()->{
            Workspace w=app.db;
            long id=w.create("版本提醒测试","核对文字",0,0,false,false);
            long doc=w.generate(id,w.task(id).rev,"");
            long when=System.currentTimeMillis()+60000;
            return w.fire(w.schedule(id,doc,when),when);
        });
        ui(()->{ReminderReceiver.quiet(app,true);app.onDue(due);return null;});
        expect("免打扰保留到点工作但不显示横幅",()->app.alerts.getChildCount()==0
                &&app.db.bell(due.id).state.equals("due")&&app.db.unread());
        ui(()->{ReminderReceiver.quiet(app,false);app.onDue(due);return null;});
        expect("前台横幅不抢走对话也不清未读",()->has("有一份成果等你确认")&&has(draft)&&app.db.unread());
        tap("收起横幅");
        expect("收起横幅不结束提醒",()->app.alerts.getChildCount()==0&&app.db.bell(due.id)!=null);
        android.app.Notification n=ui(()->ReminderReceiver.notification(app,due,app.db.pending()));
        n.contentIntent.send();
        expect("提醒查看动作直达对应正文且不代替验收",()->app.route().page.equals("read")
                &&app.route().id==due.doc&&app.db.doc(due.doc).seen&&app.db.task(due.task).accepted==0);
        back();
        expect("从提醒正文返回原工作",()->app.route().page.equals("task")&&app.route().id==due.task);
        long updated=ui(()->app.db.revise(due.task,app.db.task(due.task).rev,due.doc,"改时间","新版内容"));
        n.actions[1].actionIntent.send();
        expect("旧通知回到工作页，未打开或误确认新版",()->app.route().page.equals("work")
                &&app.db.bell(due.id)==null&&!app.db.doc(updated).seen&&app.db.task(due.task).accepted==0
                &&has("资料，有未读成果")&&has("工作，1 项待处理"));
        n.contentIntent.cancel();n.actions[0].actionIntent.cancel();
        tap("对话");
        expect("跳转后原对话草稿仍可编辑",()->has(draft)&&app.db.chat(1).draft.equals(draft));
        ui(()->{app.db.cancel(due.task,app.db.task(due.task).rev);return null;});
        tap("工作");
    }
    private void resultVersions()throws Exception{
        Workspace.Task review=ui(()->{
            long id=app.db.create("不得显示在通知的标题","仅供测试",1,0,false,false);
            app.personal.savePlan(app.db.task(id),"核对资料");
            return app.db.task(id);
        });
        android.app.Notification plan=ui(()->WorkNotices.build(app,review,app.db.pending()));
        expect("计划通知不含工作名或内容",()->!plan.extras.toString().contains(review.title)&&plan.actions==null
                &&plan.visibility==android.app.Notification.VISIBILITY_PRIVATE);
        plan.contentIntent.send();
        expect("通知只到待核对计划，没有自动执行",()->app.route().page.equals("task")&&app.route().id==review.id&&has("确认计划并执行"));
        long doc=ui(()->app.personal.complete(app.personal.start(review,"execute",""),"草拟的正文内容"));
        android.app.Notification result=ui(()->WorkNotices.build(app,app.db.task(review.id),app.db.pending()));
        plan.contentIntent.send();
        expect("过期计划通知不能直接打开新交付",()->app.route().page.equals("work")&&!app.db.doc(doc).seen);
        result.contentIntent.send();
        expect("成果通知准确定位已提交的版本",()->app.route().page.equals("read")&&app.route().id==doc&&app.db.doc(doc).seen);
        ui(()->{app.db.decide(review.id,app.db.task(review.id).rev,doc);return null;});
        result.contentIntent.send();
        expect("重复打开旧通知不会重复验收",()->app.route().page.equals("work")&&app.db.task(review.id).accepted==doc);
        plan.contentIntent.cancel();result.contentIntent.cancel();
    }
    private void pdfRecovery()throws Exception{
        long source=ui(()->app.db.importText("阅读测试.md","这一页必须保留"));
        java.io.ByteArrayOutputStream data=new java.io.ByteArrayOutputStream();
        PortableFiles.export(app,app.db.doc(source),"pdf",data);
        long id=PortableFiles.store(app,app.db,"单页.pdf","application/pdf",new java.io.ByteArrayInputStream(data.toByteArray()));
        Workspace.Doc doc=app.db.doc(id);
        ui(()->{app.read(id);return null;});
        String label=doc.label()+" 第 1 页";
        await("PDF 首页加载",8000,()->has(label)&&has("放大"));
        // Request a missing page to force the same loader and retry path as a broken PDF page.
        ui(()->{
            android.widget.LinearLayout pages=(android.widget.LinearLayout)require(label).getParent().getParent();
            app.files.page(pages,doc,1,1f);return null;
        });
        await("下一页失败仍可看上一页",8000,()->has("重试本页")&&has(label)&&has("放大"));
        tap("重试本页");
        await("原位重试不移除已读内容",8000,()->has("重试本页")&&has(label));
        tap("放大");
        await("操作原页恢复阅读",8000,()->!has("重试本页")&&has(label)&&has("150%"));
    }
    private void belowFold()throws Exception{
        long doc=ui(()->{
            Workspace w=app.db;
            long t=w.create("需要滚动才能看到的成果","步骤",0,0,false,false);
            long first=w.generate(t,w.task(t).rev,"");w.read(first);
            StringBuilder reason=new StringBuilder();
            for(int i=0;i<80;i++)reason.append("说明\n");
            long second=w.revise(t,w.task(t).rev,first,reason.toString(),"实际要核对的正文");
            app.read(second);return second;
        });
        waitForIdleSync();
        expect("仅见长说明时正文保持未读",()->!app.db.doc(doc).seen);
        tap("确认此版本");
        expect("未展示正文不能打开验收层",()->app.activeConfirmation()==null&&app.db.unread());
        ui(()->{app.scroller.fullScroll(View.FOCUS_DOWN);return null;});
        expect("滚动到正文后才清除该版本圆点",()->app.db.doc(doc).seen&&!app.db.unread());
    }
}
