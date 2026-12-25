package cn.athena.mobile;

import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.EditText;
import java.util.List;

/** Navigation, application-local assistant and lightweight reminders. */
final class Chrome extends Ui {
    Chrome(MainActivity a){super(a);}
    void navigation(LinearLayout container){
        divider(container);
        LinearLayout nav=add(container,pad(row(),6,7,6,7));nav.setTag("bottom-navigation");nav.setBackgroundColor(card);
        tab(nav,"chat","对话",R.drawable.ic_chat,0,false);
        tab(nav,"work","工作",R.drawable.ic_work,db.pending(),false);
        tab(nav,"library","资料",R.drawable.ic_library,0,db.unread());
    }
    private void tab(LinearLayout nav,String page,String name,int icon,int count,boolean fresh){
        boolean selected=a.route().page.equals(page);
        LinearLayout item=grow(nav,col());item.setGravity(Gravity.CENTER_HORIZONTAL);
        FrameLayout art=add(item,new FrameLayout(a),64,36);
        View shape=new View(a);
        if(selected)shape.setBackground(round(accent,22,0));
        art.addView(shape,new FrameLayout.LayoutParams(dp(56),dp(31),Gravity.CENTER));
        art.addView(glyph(icon,selected?violet:muted),new FrameLayout.LayoutParams(dp(22),dp(22),Gravity.CENTER));
        if(count>0||fresh){
            TextView badge=text(fresh?"":count>99?"99+":""+count,10,0xffffffff,true);
            badge.setMinimumWidth(dp(fresh?12:20));badge.setGravity(Gravity.CENTER);
            badge.setBackground(round(0xffd73553,15,card));pad(badge,3,0,3,0);
            FrameLayout.LayoutParams bp=new FrameLayout.LayoutParams(WRAP,dp(fresh?12:19),Gravity.END|Gravity.TOP);
            bp.rightMargin=dp(fresh?11:3);art.addView(badge,bp);
        }
        fit(item,text(name,12,selected?violet:muted,selected));
        item.setSelected(selected);
        tap(item,name+(count>0?"，"+count+" 项待处理":fresh?"，有未读成果":""),()->{if(!selected)a.tab(page);});
    }
    void quick(){
        LinearLayout p=a.sheet("Athena 快捷面板");
        Workspace.Chat thread=db.chat(a.selectedChat);
        add(p,small("继续对话 · "+thread.name));gap(p,6);
        EditText compose=add(p,field("输入或说出想法",thread.draft,8000,3));
        compose.setMinLines(1);
        if(thread.ref>0)add(p,small("引用 · "+db.doc(thread.ref).label()));
        watch(compose,value->a.guard(()->{
            db.draft(thread.id,value,thread.ref);
            if(a.route().page.equals("chat")&&a.route().id==thread.id)a.refreshWhenFree=true;
        }));
        LinearLayout status=add(p,col()),actions=add(p,row());
        VoiceInput.Binding binding=a.voice.new Binding(compose,status,8000);
        add(actions,binding.microphone(),48,48);
        grow(actions,link("在对话中打开",()->a.thread(thread.id)));
        add(actions,icon(R.drawable.ic_send,violet,"发送草稿",()->{
            if(a.voice.busy()){a.toast("请先完成语音输入");return;}
            a.closeSheet();new ChatPages(a).send(thread.id,compose.getText().toString(),thread.ref);
        }),48,48);
        gap(p,12);
        Assistant.Turn active=Assistant.active();
        if(active!=null){
            LinearLayout progress=add(p,group());
            String name=active.task!=null?active.task.title:"对话 · "+db.chat(active.chat).name;
            option(progress,R.drawable.ic_spark,name,active.stage,()->{
                if(active.task!=null)a.task(active.task.id);else a.thread(active.chat);
            });
            gap(p,14);
        }
        LinearLayout stats=add(p,row());fit(stats,tag("待我处理 "+db.pending(),violet,accent));gap(stats,10);
        fit(stats,tag(db.unread()?"有未读成果":"成果已读",teal,tealTint));
        section(p,"待我处理");
        LinearLayout list=add(p,group());
        for(Workspace.Task t:db.tasks()){
            if(Rules.pending(t.status)&&list.getChildCount()<9)option(list,R.drawable.ic_list,t.title,t.label(),()->a.task(t.id));
        }
        if(list.getChildCount()==0)option(list,R.drawable.ic_ok,"待处理已清空","新工作会显示在这里",null);
        gap(p,12);add(p,soft("全部工作",()->a.push("all",0)));
        section(p,"工作成果");
        LinearLayout results=add(p,group());
        for(Workspace.Task t:db.tasks()){
            if((Rules.REVIEW.equals(t.status)||Rules.DONE.equals(t.status))&&results.getChildCount()<7)
                option(results,R.drawable.ic_checkfile,t.title+(t.fresh?" · 未读":""),t.label(),()->a.read(t.delivery));
        }
        if(results.getChildCount()==0)option(results,R.drawable.ic_library,"暂时没有成果","从工作页开始整理",null);
        List<Workspace.Bell> bells=db.bells();
        gap(p,14);
        add(p,soft("查看提醒"+(bells.isEmpty()?"":" · "+bells.size()),()->a.push("reminders",0)));
        List<Workspace.Line> events=db.events(5);
        if(!events.isEmpty()){
            section(p,"最近动态");
            LinearLayout activity=add(p,group());
            for(Workspace.Line event:events){
                String title=db.task(event.task).title;
                option(activity,event.doc>0?R.drawable.ic_doc:R.drawable.ic_history,title,event.text,()->{
                    if(event.doc>0)a.read(event.doc);else a.task(event.task);
                });
            }
        }
    }
    void resultNotice(Workspace.Task task){
        a.alerts.removeAllViews();
        LinearLayout row=add(a.alerts,pad(row(),14,2,5,2));row.setBackgroundColor(tealTint);
        add(row,glyph(R.drawable.ic_checkfile,teal),20,20);
        grow(row,link(WorkNotices.label(task),()->{if(task.fresh)a.read(task.delivery);else a.task(task.id);}));
        add(row,icon(R.drawable.ic_x,teal,"收起横幅",a.alerts::removeAllViews),48,48);
    }
    void banner(Workspace.Bell bell){
        a.alerts.removeAllViews();
        LinearLayout p=add(a.alerts,pad(row(),16,1,5,1));
        p.setBackgroundColor(accent);
        add(p,glyph(R.drawable.ic_bell,violet),20,20);gap(p,10);
        TextView notice=grow(p,tap(text(bell.doc>0?"有一份成果等你确认":"有一条到点提醒",14,violet,true),null,
                ()->a.toBell(bell)));
        notice.setMinHeight(dp(48));notice.setGravity(Gravity.CENTER_VERTICAL);
        notice.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        add(p,icon(R.drawable.ic_x,violet,"收起横幅",a.alerts::removeAllViews),48,48);
    }
}
