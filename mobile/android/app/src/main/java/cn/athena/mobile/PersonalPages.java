package cn.athena.mobile;

import android.database.Cursor;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

final class PersonalPages extends Ui {
    private final Personal person;
    PersonalPages(MainActivity a){super(a);person=a.personal;}
    void memory(){
        top("个人记忆","跨会话偏好");topIcon(R.drawable.ic_plus,"新增记忆",()->editMemory(null,""));
        LinearLayout p=a.body;
        boolean enabled=a.local.getBoolean("useMemory",true);
        add(p,hint("只有主动保存的偏好才会在不同会话间使用。可逐条停用或删除。选择在线模型时，发送前可以核对使用的文字。"));
        gap(p,12);
        LinearLayout toggle=add(p,group());
        option(toggle,enabled?R.drawable.ic_ok:R.drawable.ic_more,"回答时参考个人记忆",enabled?"已开启":"已暂停",()->{
            a.local.edit().putBoolean("useMemory",!enabled).apply();a.refresh();
        });
        List<Personal.Memory> list=person.memories();section(p,"已保存",list.size());
        if(list.isEmpty())add(p,small("例如「周报按进展、风险、下一步三个部分写」。项目本身可以放在长期目标里。"));
        for(Personal.Memory m:list){
            LinearLayout panel=add(p,panel());
            fit(panel,tag(m.enabled?"可用":"已停用",m.enabled?teal:muted,m.enabled?tealTint:light));
            gap(panel,10);add(panel,para(m.value));
            LinearLayout actions=add(panel,row());
            grow(actions,link("编辑",()->editMemory(m,m.value)));
            grow(actions,link(m.enabled?"停用":"启用",()->{person.enableMemory(m.id,!m.enabled);a.refresh();}));
            grow(actions,link("忘记",()->a.confirm("忘记这条记忆？","原来的会话内容会保留，新回复不再使用这条偏好。","忘记",()->{
                person.forget(m.id);a.refresh();
            }))).setTextColor(danger);gap(p,10);
        }
        gap(p,12);add(p,action("新增记忆",()->editMemory(null,"")));
    }
    void editMemory(Personal.Memory record,String initial){
        LinearLayout p=a.sheet(record==null?"新增个人记忆":"编辑记忆");
        add(p,small("写下希望助手记住的长期偏好，不要填写密钥或密码。"));gap(p,12);
        EditText input=add(p,field("希望助手记住什么？",initial,500,6));gap(p,14);
        add(p,action("保存记忆",()->{
            person.saveMemory(record==null?0:record.id,input.getText().toString());a.closeSheet();
            if(a.route().page.equals("memory"))a.refresh();a.toast("记忆已保存");
        }));
    }
    void goals(){
        top("长期目标",null);topIcon(R.drawable.ic_plus,"新建目标",()->editGoal(null));
        LinearLayout p=a.body;
        List<Personal.Goal> goals=person.goals();
        if(goals.isEmpty())empty(p,R.drawable.ic_target,"把一系列工作串起来","为想要达成的结果建立目标，跟踪关联工作和验收过的成果。");
        for(boolean done:new boolean[]{false,true}){
            int count=(int)goals.stream().filter(g->g.done==done).count();
            if(count==0)continue;
            section(p,done?"已达成":"推进中",count);
            for(Personal.Goal g:goals)if(g.done==done){
                List<Workspace.Task> tasks=person.linked(g.id);
                LinearLayout pane=add(p,panel());LinearLayout row=add(pane,row());
                grow(row,title(g.title));add(row,glyph(R.drawable.ic_right,muted),18,18);
                if(!g.detail.isEmpty()){gap(pane,7);add(pane,limit(para(g.detail),2));}
                gap(pane,12);add(pane,small(stats(tasks)));
                tap(pane,null,()->a.push("goal",g.id));gap(p,10);
            }
        }
        gap(p,8);add(p,action("新建长期目标",()->editGoal(null)));
    }
    private String stats(List<Workspace.Task> tasks){
        long pending=tasks.stream().filter(t->Rules.pending(t.status)).count();
        long done=tasks.stream().filter(t->t.accepted>0).count();
        return tasks.size()+" 项工作  ·  "+pending+" 项待处理  ·  "+done+" 份已确认";
    }
    private void editGoal(Personal.Goal goal){
        LinearLayout p=a.sheet(goal==null?"新建长期目标":"编辑长期目标");
        add(p,small("希望达成的结果"));gap(p,6);
        EditText name=add(p,field("例如 推进新产品试点",goal==null?"":goal.title,100,1));gap(p,12);
        add(p,small("背景与衡量方式"));gap(p,6);
        EditText detail=add(p,field("做到什么程度算达成？",goal==null?"":goal.detail,4000,7));gap(p,16);
        add(p,action("保存目标",()->a.push("goal",person.saveGoal(goal==null?0:goal.id,name.getText().toString(),detail.getText().toString()))));
    }
    void goal(long id){
        Personal.Goal g=person.goal(id);
        top("目标详情",null);topIcon(R.drawable.ic_edit,"编辑目标",()->editGoal(g));
        LinearLayout p=a.body;
        List<Workspace.Task> work=person.linked(id);
        fit(p,tag(g.done?"已达成":"推进中",teal,tealTint));gap(p,10);
        add(p,text(g.title,24,ink,true));if(!g.detail.isEmpty()){gap(p,8);add(p,para(g.detail));}
        gap(p,12);add(p,small(stats(work)));
        gap(p,14);
        add(p,pair(soft("关联已有工作",()->linkWork(g)),action("新建工作",()->new WorkPages(a).forGoal(g.id,""))));
        if(!g.done){
            section(p,"下一步");
            Workspace.Task next=work.stream().filter(t->Rules.pending(t.status)).findFirst().orElse(null);
            if(next!=null)option(add(p,group()),R.drawable.ic_work,next.title,next.label(),()->a.task(next.id));
            else add(p,small("可以补充下一项工作，或核对目标是否达成。"));
            add(p,link("让 Athena 分析下一步",()->{
                StringBuilder prompt=new StringBuilder("目标「"+g.title+"」\n"+g.detail+"\n目前进度");
                for(Workspace.Task t:work)prompt.append("\n").append(t.title).append(" · ").append(t.label());
                prompt.append("\n请判断还缺什么，给我一条可以立即交办的工作建议。");
                long c=db.newChat(Rules.title("推进 "+g.title));
                a.local.edit().putLong("goal-chat."+c,id).apply();db.draft(c,Assistant.clip(prompt.toString(),7600),0);
                a.thread(c);
            }));
        }
        if(!work.isEmpty()){
            section(p,"关联工作",work.size());LinearLayout group=add(p,group());
            for(Workspace.Task t:work)option(group,R.drawable.ic_work,t.title,t.label(),()->a.task(t.id));
        }
        List<Workspace.Task> accepted=new ArrayList<>();
        for(Workspace.Task t:work)if(t.accepted>0)accepted.add(t);
        if(!accepted.isEmpty()){
            section(p,"已确认成果",accepted.size());LinearLayout docs=add(p,group());
            for(Workspace.Task t:accepted)option(docs,R.drawable.ic_checkfile,db.doc(t.accepted).label(),"已确认版",()->a.read(t.accepted));
        }
        gap(p,16);add(p,soft(g.done?"重新推进目标":"确认目标达成",()->a.confirm(g.done?"重新推进？":"确认目标达成？",
            "「"+g.title+"」\n"+stats(work)+"\n目标状态独立保存，不会修改任何工作的状态。",g.done?"重新推进":"确认达成",()->{
                person.achieved(g.id,!g.done);a.refresh();
            })));
    }
    private void linkWork(Personal.Goal g){
        LinearLayout p=a.sheet("关联已有工作");
        EditText q=add(p,field("搜索工作","",120,1));gap(p,10);
        LinearLayout group=add(p,group());
        Runnable display=()->{
            group.removeAllViews();
            for(Workspace.Task t:db.tasks())if(t.goal!=g.id&&matches(t.title+" "+t.extra,q.getText().toString()))
                option(group,R.drawable.ic_work,t.title,t.label()+(t.goal>0?" · "+t.goalName:""),()->applyLink(t,g));
            if(group.getChildCount()==0)option(group,R.drawable.ic_plus,"新建关联工作","没有其它匹配项",()->new WorkPages(a).forGoal(g.id,""));
        };
        display.run();watch(q,s->display.run());
    }
    void linkGoal(Workspace.Task t){
        LinearLayout p=a.sheet("关联长期目标"),list=add(p,group());
        for(Personal.Goal g:person.goals())option(list,g.id==t.goal?R.drawable.ic_ok:R.drawable.ic_target,
            g.title,g.done?"已达成":"推进中",()->applyLink(t,g));
        if(t.goal>0)option(list,R.drawable.ic_x,"解除关联",t.goalName,()->applyLink(t,null));
        if(list.getChildCount()==0)add(p,hint("还没有目标。可以先新建目标，再从目标详情关联这项工作。"));
        gap(p,12);add(p,soft("管理长期目标",()->a.push("goals",0)));
    }
    private void applyLink(Workspace.Task t,Personal.Goal g){
        Runnable apply=()->{person.link(t.id,g==null?0:g.id);a.closeSheet();a.refresh();};
        if(t.goal>0&&(g==null||t.goal!=g.id))a.confirm("更改所属目标？",t.title+"\n将从「"+t.goalName+"」移出"+
            (g==null?"。":"并关联「"+g.title+"」。"),"确定",apply);
        else apply.run();
    }
    void adopt(long goal,String text){
        Personal.Goal g=person.goal(goal);
        LinearLayout p=a.sheet("采纳建议");
        add(p,hint("关联「"+g.title+"」\n先核对已有工作，避免重复创建。"));gap(p,10);
        add(p,action("新建关联工作",()->new WorkPages(a).forGoal(goal,text)));
        List<Workspace.Task> tasks=person.linked(goal);
        for(Workspace.Task t:tasks)if(t.status.equals(Rules.START)||t.status.equals("plan_pending"))
            option(p,R.drawable.ic_plus,"补充到「"+t.title+"」","已有计划会退回待开始",()->a.confirm(
                "补充已有工作？",t.title+"\n"+Assistant.clip(text,1800),"补充要求",()->{
                    person.addRequirements(t,Assistant.clip(text,1800));a.task(t.id);
                }));
    }
    void search(){
        top("全局搜索",null);
        LinearLayout p=a.body;MainActivity.Route route=a.route();
        EditText q=add(p,field("对话、工作、目标、资料",route.query,100,1));
        LinearLayout out=add(p,col());
        Runnable draw=()->{
            out.removeAllViews();String s=route.query.trim();
            if(s.isEmpty()){
                gap(out,16);add(out,hint("输入消息原文、工作标题、目标名或文件名。成果打开当时提交的版本。"));
                section(out,"快速进入");LinearLayout links=add(out,group());
                option(links,R.drawable.ic_target,"长期目标",null,()->a.push("goals",0));
                option(links,R.drawable.ic_work,"全部工作",null,()->a.push("all",0));
                option(links,R.drawable.ic_clock,"定时任务",null,()->a.push("schedules",0));return;
            }
            List<Workspace.Doc> docs=db.documents(0);
            Set<Long> hitTasks=new HashSet<>();
            for(Workspace.Doc d:docs)if(d.task>0&&d.kind.equals("delivery")&&matches(d.name,s))hitTasks.add(d.task);
            int before=out.getChildCount();
            LinearLayout g=null;
            for(Workspace.Task t:db.tasks())if(hitTasks.contains(t.id)||matches(t.title+" "+t.goalName+" "+t.source+" "+t.extra,s)){
                if(g==null){section(out,"工作");g=add(out,group());}
                option(g,R.drawable.ic_work,t.title,t.label()+"  "+t.goalName,()->a.task(t.id));
                if(g.getChildCount()>=15)break;
            }
            if(g!=null)add(out,link("在全部工作中查找",()->{
                a.push("all",0);a.route().query=s;a.render();
            }));
            g=null;
            for(Personal.Goal goal:person.goals())if(matches(goal.title+" "+goal.detail,s)){
                if(g==null){section(out,"长期目标");g=add(out,group());}
                option(g,R.drawable.ic_target,goal.title,goal.done?"已达成":"推进中",()->a.push("goal",goal.id));
            }
            g=null;
            for(Workspace.Doc d:docs)if(matches(d.label()+" "+d.note,s)){
                if(g==null){section(out,"资料与交付");g=add(out,group());}
                String hint=d.kind.equals("copy")?"资料副本":d.task==0?"个人资料":
                        db.task(d.task).accepted==d.id?"已确认版":db.task(d.task).delivery==d.id?"交付版":"历史版本";
                option(g,R.drawable.ic_doc,d.label(),hint,()->a.read(d.id));if(g.getChildCount()>=23)break;
            }
            g=null;
            for(Workspace.Chat c:db.chats())if(matches(c.name+" "+c.draft,s)){
                if(g==null){section(out,"对话");g=add(out,group());}
                option(g,R.drawable.ic_chat,c.name,c.draft.isEmpty()?null:"有未发送的草稿",()->a.thread(c.id));
            }
            g=null;
            try(Cursor c=db.rows("SELECT m.id,m.thread_id,m.text,t.title FROM messages m JOIN threads t ON t.id=m.thread_id "+
                    "WHERE instr(lower(m.text),lower(?))>0 ORDER BY m.id DESC LIMIT 25",s)){
                while(c.moveToNext()){
                    long id=c.getLong(0),thread=c.getLong(1);
                    if(g==null){section(out,"匹配消息");g=add(out,group());}
                    String value=c.getString(2);int index=Math.max(0,value.toLowerCase(java.util.Locale.ROOT).indexOf(s.toLowerCase(java.util.Locale.ROOT))-15);
                    option(g,R.drawable.ic_chat,c.getString(3),Assistant.clip(value.substring(Math.min(index,value.length())),78),()->a.openMessage(thread,id));
                }
            }
            if(out.getChildCount()==before)empty(out,R.drawable.ic_search,"没有匹配的内容","试试更短的关键词。");
        };
        watch(q,s->{route.query=s;route.scroll=0;draw.run();});draw.run();
    }
}
