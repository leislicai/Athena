package cn.athena.mobile;

import android.app.DatePickerDialog;
import android.view.Gravity;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.DayOfWeek;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

final class WorkPages extends Ui {
    WorkPages(MainActivity a){super(a);}
    void home(){
        top("Athena",a.models.current().label());topIcon(R.drawable.ic_search,"全局搜索",()->a.push("search",0));profile();
        LinearLayout p=a.body;
        LinearLayout hero=add(p,row());
        LinearLayout text=grow(hero,col());
        add(text,small(LocalDate.now().format(DateTimeFormatter.ofPattern("M 月 d 日 · EEEE",Locale.CHINA))));
        gap(text,6);add(text,text("今日工作",29,ink,true));
        add(hero,tap(new Artwork(a,true,dark),"助手快捷面板",a::quick),114,82);
        LinearLayout bar=add(p,row());
        jump(bar,R.drawable.ic_grid,"全部工作",()->a.push("all",0));
        jump(bar,R.drawable.ic_clock,"提醒",()->a.push("reminders",0));
        jump(bar,R.drawable.ic_plus,"新建工作",()->create("",0,0,false));
        LinearLayout links=add(p,row());
        jump(links,R.drawable.ic_target,"长期目标",()->a.push("goals",0));
        jump(links,R.drawable.ic_clock,"定时任务",()->a.push("schedules",0));
        jump(links,R.drawable.ic_history,"历史工作",()->{a.push("all",0);a.route().filter=2;a.render();});
        List<Workspace.Task> pending=new ArrayList<>(),finished=new ArrayList<>(),active=new ArrayList<>();
        for(Workspace.Task t:db.tasks()){
            if(Personal.running(t.status))active.add(t);
            else (Rules.pending(t.status)?pending:finished).add(t);
        }
        if(!active.isEmpty()){
            section(p,"正在做",active.size());
            for(Workspace.Task t:active)add(p,taskRow(t,false));
        }
        List<Workspace.Bell> bells=db.bells();
        for(Workspace.Bell bell:bells)if("due".equals(bell.state)){
            gap(p,12);
            LinearLayout n=add(p,pad(row(),13,12,9,12));n.setBackground(round(orangeTint,15,0));
            add(n,glyph(R.drawable.ic_bell,orange),19,19);gap(n,10);
            grow(n,limit(text("到点提醒 · "+bell.title,14,orange,true),2));
            add(n,glyph(R.drawable.ic_right,orange),17,17);
            tap(n,null,()->a.push("reminders",0));break;
        }
        if(pending.isEmpty()&&finished.isEmpty()&&active.isEmpty()){
            gap(p,20);LinearLayout intro=add(p,panel());
            fit(intro,tag("本机工作空间",teal,tealTint));gap(intro,14);
            add(intro,text("从一件工作开始",22,ink,true));gap(intro,9);
            add(intro,para("说说想要的成果。让 Athena 先拟计划，核对后再执行，或直接开始起草。"));
            gap(intro,21);add(intro,action("新建第一项工作",()->create("",0,0,false)));
            section(p,"先体验一下");
            LinearLayout t=add(p,group());
            option(t,R.drawable.ic_checklist,"体验示例工作","补日期、生成清单、修改并确认版本",this::example);
            gap(p,16);add(p,hint("示例使用虚构材料演示版本核对。自己的工作可使用当前模型。"));
            return;
        }
        section(p,"待我处理",pending.size());
        if(pending.isEmpty()){
            LinearLayout clear=add(p,item(R.drawable.ic_ok,"暂时没有待处理的工作","已确认的版本可在资料中找回",null));
            clear.setBackground(round(card,17,line));
        }else{
            for(int i=0;i<Math.min(5,pending.size());i++){if(i>0)gap(p,10);add(p,taskRow(pending.get(i),i==0));}
            if(pending.size()>5)add(p,link("查看其余 "+(pending.size()-5)+" 项",()->a.push("all",0)));
        }
        long future=bells.stream().filter(b->"waiting".equals(b.state)).count();
        if(future>0){
            section(p,"即将提醒",(int)future);
            for(Workspace.Bell bell:bells)if("waiting".equals(bell.state)){
                LinearLayout list=add(p,group());option(list,R.drawable.ic_clock,bell.title,timestamp(bell.at),()->a.push("reminders",0));break;
            }
        }
        if(!finished.isEmpty()){
            section(p,"最近结束",finished.size());
            LinearLayout list=add(p,group());
            for(Workspace.Task t:finished.subList(0,Math.min(finished.size(),4))){
                option(list,t.accepted>0?R.drawable.ic_checkfile:R.drawable.ic_history,t.title,t.label(),()->a.task(t.id));
            }
        }
        gap(p,16);add(p,small("工作进度保存在这台手机。未完成的工作会跨天保留。"));
    }

    private void jump(LinearLayout p,int icon,String label,Runnable action){
        LinearLayout box=grow(p,row());box.setGravity(Gravity.CENTER);box.setMinimumHeight(dp(48));
        add(box,glyph(icon,secondary),16,16);gap(box,5);fit(box,text(label,13,secondary,true));tap(box,null,action);
    }
    void example(){
        long id=db.example();
        if(id==0)id=db.create(Rules.EXAMPLE,Rules.SOURCE,0,0,true,false);
        a.task(id);
    }
    private View taskRow(Workspace.Task t,boolean featured){
        LinearLayout v=panel();LinearLayout head=add(v,row());
        int symbol=t.status.equals(Rules.BLOCKED)?R.drawable.ic_question:t.status.equals(Rules.REVIEW)?
                R.drawable.ic_checkfile:t.status.equals(Rules.DONE)?R.drawable.ic_ok:R.drawable.ic_checklist;
        add(head,tile(symbol,t.fresh?teal:violet,t.fresh?tealTint:accent),39,39);gap(head,12);
        LinearLayout intro=grow(head,col());
        add(intro,limit(text(t.title,16,ink,true),2));gap(intro,4);
        add(intro,small((t.pinned?"置顶 · ":"")+t.label()+(t.example?" · 示例":"")+(t.fresh?" · 未读":"")+(t.goal>0?" · "+t.goalName:"")));
        gap(head,6);
        if(t.fresh){View dot=add(head,new View(a),8,8);dot.setBackground(round(0xffdf3554,8,0));gap(head,6);}
        add(head,glyph(R.drawable.ic_right,muted),16,16);
        if(featured){
            gap(v,14);LinearLayout prompt=add(v,pad(row(),11,12,10,12));prompt.setBackground(round(accent,12,0));
            boolean need=t.status.equals(Rules.BLOCKED),ready=t.status.equals(Rules.REVIEW);
            String label=need?"补充时间":ready?"查看成果":t.status.equals("plan_pending")?"核对计划":Personal.needsResume(t.status)?"恢复工作":"开始工作";
            grow(prompt,text(need?"交付时间定在哪一天？":ready?"成果 v"+t.version+" 已就绪":t.label(),13,secondary,false));gap(prompt,6);
            fit(prompt,text(label,13,violet,true));
            gap(prompt,4);add(prompt,glyph(R.drawable.ic_go,violet),15,15);
        }
        return tap(v,null,()->a.task(t.id));
    }

    void all(){
        top(a.route().filter==2?"历史工作":"全部工作",null);
        topIcon(R.drawable.ic_grid,"组合筛选",this::filters);topIcon(R.drawable.ic_plus,"新建工作",()->create("",0,0,false));
        LinearLayout p=a.body;MainActivity.Route route=a.route();
        EditText search=add(p,field("搜索标题、目标或成果名",route.query,120,1));gap(p,12);
        LinearLayout tabs=add(p,row());String[] labels={"全部","待处理","已结束","进行中"};
        for(int i=0;i<labels.length;i++){
            final int index=i;
            TextView chip=grow(tabs,link(labels[i],()->{route.filter=index;route.scroll=0;a.render();}));
            if(i==route.filter){chip.setBackground(round(accent,12,0));chip.setSelected(true);}
            else chip.setTextColor(muted);
        }
        String filter=(route.pinned?" 已置顶":"")+(route.goalOnly?" 关联目标":"")+(route.filesOnly?" 有成果":"");
        if(!filter.isEmpty()||route.filter>3)add(p,link("筛选中"+filter+(route.filter>3?" "+Rules.label(STATES[route.filter-4]):"")+" · 调整",this::filters));
        LinearLayout list=add(p,col());
        List<Workspace.Task> tasks=db.tasks();
        java.util.Map<Long,String> files=new java.util.HashMap<>();
        for(Workspace.Doc d:db.documents(0))if(d.task>0&&d.kind.equals("delivery"))files.put(d.task,d.name);
        Runnable display=()->{
            list.removeAllViews();
            for(Workspace.Task t:tasks){
                if(route.filter==1&&!Rules.pending(t.status)||route.filter==2&&Rules.undecided(t.status)
                    ||route.filter==3&&!Personal.running(t.status)||route.filter>=4&&!t.status.equals(STATES[route.filter-4]))continue;
                if(route.pinned&&!t.pinned||route.goalOnly&&t.goal==0||route.filesOnly&&t.delivery==0)continue;
                if(!matches(t.title+" "+t.source+" "+t.goalName+" "+t.extra+" "+files.getOrDefault(t.id,"")+" "+t.label(),route.query))continue;
                gap(list,10);add(list,taskRow(t,false));
            }
            if(list.getChildCount()==0)empty(list,R.drawable.ic_search,"没有匹配的工作","换个关键词，或试试其他筛选。");
        };
        watch(search,q->{route.query=q;display.run();});display.run();
    }

    static final String[] STATES={Rules.START,Rules.BLOCKED,"planning","plan_pending","running","paused","interrupted",Rules.REVIEW,Rules.DONE,Rules.CANCELLED};
    private void filters(){
        MainActivity.Route r=a.route();
        LinearLayout p=a.sheet("组合筛选");
        LinearLayout group=add(p,group());
        option(group,r.pinned?R.drawable.ic_ok:R.drawable.ic_pin,"仅置顶",null,()->{r.pinned=!r.pinned;a.render();filters();});
        option(group,r.goalOnly?R.drawable.ic_ok:R.drawable.ic_target,"已关联目标",null,()->{r.goalOnly=!r.goalOnly;a.render();filters();});
        option(group,r.filesOnly?R.drawable.ic_ok:R.drawable.ic_doc,"有文件成果",null,()->{r.filesOnly=!r.filesOnly;a.render();filters();});
        gap(p,9);add(p,pair(soft("重置",()->{r.pinned=r.goalOnly=r.filesOnly=false;r.scroll=r.filter=0;a.closeSheet();a.render();}),
            action("查看结果",()->{a.closeSheet();r.scroll=0;a.render();})));
        section(p,"按状态查看");LinearLayout states=add(p,group());
        for(int i=0;i<STATES.length;i++){
            final int value=4+i;
            option(states,r.filter==value?R.drawable.ic_ok:0,Rules.label(STATES[i]),null,()->{
                r.filter=value;r.scroll=0;a.closeSheet();a.render();
            });
        }
    }
    void forGoal(long id,String suggestion){create(Assistant.clip(suggestion,7800),0,0,false,id);}
    void create(String initial,long chat,long doc,boolean clearDraft){create(initial,chat,doc,clearDraft,0);}
    private void create(String initial,long chat,long doc,boolean clearDraft,long goal){
        LinearLayout sheet=a.sheet("新建工作");
        String key=Workspace.Editor.task(chat,doc,clearDraft,initial)+(goal>0?":goal:"+goal:"");
        Workspace.Editor draft=db.editor(key);
        add(sheet,hint(draft==null?"先写下要完成的事，加入后可选择制定计划或直接执行。草稿会自动保存。":"已恢复这项工作未提交的草稿，原对话和资料都没有变化。"));
        if(draft!=null)add(sheet,link("舍弃工作草稿",()->a.confirm("舍弃这份草稿？","仅清除工作表单，原始消息和引用不受影响。","舍弃",()->{
            db.dropEditor(key);create(initial,chat,doc,clearDraft,goal);
        })));
        gap(sheet,15);
        if(goal>0){add(sheet,small("关联目标 · "+a.personal.goal(goal).title));gap(sheet,8);}
        add(sheet,small("工作标题"));gap(sheet,6);
        EditText name=add(sheet,field("例如  整理本周回访",draft!=null?draft.heading:initial.trim().isEmpty()?"":Rules.title(initial),80,1));
        gap(sheet,12);add(sheet,small("工作要求"));gap(sheet,6);
        EditText body=add(sheet,field("逐行写下要完成的事项",draft==null?initial:draft.body,8000,7));
        LinearLayout status=add(sheet,col());VoiceInput.Binding voice=a.voice.new Binding(body,status,8000);
        LinearLayout tools=add(sheet,row());grow(tools,small("语音补充要求"));
        fit(tools,link("导入录音",voice::choose));add(tools,voice.microphone(),48,48);
        Runnable persist=()->a.guard(()->db.saveEditor(key,name.getText().toString(),body.getText().toString()));
        watch(name,s->persist.run());watch(body,s->persist.run());
        if(doc>0){gap(sheet,10);add(sheet,hint("引用固定版本 · "+db.doc(doc).label()+"\n模型会参考这一版本的可读文字。"));}
        gap(sheet,16);
        add(sheet,action("加入待处理",()->{
            String t=name.getText().toString().trim(),content=body.getText().toString().trim();
            if(t.isEmpty()&&content.isEmpty())throw new IllegalArgumentException("请至少填写标题或要求");
            if(a.voice.busy())throw new IllegalArgumentException("请先完成录音");
            long id=db.submitEditor(key,()->{
                long created=db.create(t.isEmpty()?Rules.title(content):t,content.isEmpty()?t:content,chat,doc,false,clearDraft);
                if(goal>0)a.personal.link(created,goal);return created;
            });
            a.task(id);
        }));
    }

    void detail(long id){
        Workspace.Task t=db.task(id);
        top("工作详情",null);topIcon(R.drawable.ic_more,"工作操作",()->options(t));
        LinearLayout p=a.body;
        boolean active=Rules.undecided(t.status);
        WorkNotices.dismiss(a,id);
        gap(p,8);
        LinearLayout tags=add(p,row());
        fit(tags,tag(t.label(),active?violet:teal,active?accent:tealTint));gap(tags,8);
        fit(tags,tag(t.example?"示例工作":"仅此设备",secondary,light));
        gap(p,15);add(p,text(t.title,25,ink,true));
        if(!t.due.isEmpty()){gap(p,7);add(p,small("交付日期 · "+t.due));}
        gap(p,12);add(p,para(t.source));
        if(!t.extra.isEmpty()){gap(p,9);add(p,hint("补充要求\n"+t.extra));}
        if(t.goal!=0)add(p,link("目标 · "+t.goalName,()->a.push("goal",t.goal)));
        if(!t.plan.isEmpty()){
            section(p,t.status.equals("plan_pending")?"待确认计划":"工作计划");
            add(add(p,panel()),text(RichText.render(t.plan,this),15,ink,false)).setTextIsSelectable(true);
        }
        if(Personal.running(t.status)){
            section(p,t.operation.equals("plan")?"正在制定计划":"执行进展");
            Assistant.Turn turn=Assistant.active();
            if(Assistant.onTask(id)){
                TextView live=add(add(p,panel()),para(turn.text.isEmpty()?turn.stage:turn.text));live.setTag("live-"+turn.reply);
            }
        }
        if(Personal.needsResume(t.status)){
            gap(p,12);add(p,hint("上次执行没有完成。已保存的文字可在原对话中查看。恢复时会按原要求重新生成。"));
            add(p,link("结束本次尝试，回到之前的状态",()->{a.personal.restore(t);a.refresh();}));
        }
        if(t.sourceDoc>0){gap(p,12);LinearLayout g=add(p,group());option(g,R.drawable.ic_doc,db.doc(t.sourceDoc).label(),"原始引用",()->a.read(t.sourceDoc));}
        if(t.status.equals(Rules.BLOCKED)){
            gap(p,21);LinearLayout panel=add(p,panel());
            add(panel,text("交付时间定在哪一天？",17,ink,true));gap(panel,8);
            add(panel,small("选好日期后，用本机示例生成第一版清单。"));
            LocalDate today=LocalDate.now();
            boolean past=today.getDayOfWeek().getValue()>DayOfWeek.FRIDAY.getValue();
            for(int i=0;i<2;i++){
                LocalDate d=Rules.friday(today,i==1);
                String label=past?(i==0?"下周五":"下下周五"):(i==0?"本周五":"下周五");
                gap(panel,10);add(panel,soft(label+"  ·  "+d,()->generate(t,d.toString())));
            }
            add(panel,link("选择其他日期",()->{
                DatePickerDialog picker=new DatePickerDialog(a,(v,y,m,d)->generate(t,LocalDate.of(y,m+1,d).toString()),
                        today.getYear(),today.getMonthValue()-1,today.getDayOfMonth());
                picker.getDatePicker().setMinDate(System.currentTimeMillis()-1000);picker.show();
            }));
        }else if(t.status.equals(Rules.START)){
            gap(p,18);add(p,hint("使用 "+a.models.current().label()+" 起草成果。模型只处理文字，不会代你操作设备或对外发送。"));
            add(p,link("仅按原文生成清单",()->generate(t,"")));
        }else if(t.delivery>0){
            section(p,t.accepted>0?"已确认的交付":"交付记录");
            LinearLayout list=add(p,group());
            for(Workspace.Doc d:db.documents(id)){
                if(!d.kind.equals("delivery"))continue;
                String state=d.id==t.accepted?"已确认版":d.id==t.delivery&&t.status.equals(Rules.REVIEW)?"待确认":"历史版本";
                option(list,R.drawable.ic_checkfile,(t.example?"清单":"成果")+" v"+d.version+" · "+state,
                        (d.note.isEmpty()?"初次整理":d.note)+(d.id==t.delivery&&t.fresh?" · 未读":""),()->a.read(d.id));
            }
            if(t.accepted>0){gap(p,10);add(p,hint("验收固定在 v"+t.version+"。资料库新增副本不会替换它。"));}
        }
        if(active){
            section(p,"提醒");
            LinearLayout list=add(p,group());Workspace.Bell found=null;
            for(Workspace.Bell b:db.bells())if(b.task==id)found=b;
            Workspace.Bell b=found;
            if(b==null)option(list,R.drawable.ic_clock,"设置提醒","到点后仍可在工作页找回",()->a.remind(t));
            else option(list,R.drawable.ic_bell,b.state.equals("due")?"提醒已到":"已设置提醒",timestamp(b.at),()->a.push("reminders",0));
        }
        gap(p,14);add(p,link("回到原对话",()->a.thread(t.thread)));
        if(t.status.equals(Rules.START))footer(pair(soft("直接执行",()->Assistant.work(a,t,"execute","")),action("先制定计划",()->Assistant.work(a,t,"plan",""))));
        if(t.status.equals("plan_pending"))footer(pair(soft("编辑计划",()->editPlan(t)),action("确认计划并执行",()->Assistant.work(a,t,"execute",""))));
        if(Personal.running(t.status))footer(soft("暂停执行",()->{if(Assistant.onTask(t.id))Assistant.stop();else{a.personal.stop(t,true);a.refresh();}}));
        if(Personal.needsResume(t.status))footer(action("恢复工作",()->Assistant.work(a,t,t.operation,t.change)));
        if(t.status.equals(Rules.REVIEW))footer(action("查看并确认 v"+t.version,()->a.read(t.delivery)));
        if(t.status.equals(Rules.DONE))footer(soft("打开已确认版 v"+t.version,()->a.read(t.accepted)));
    }
    private void editPlan(Workspace.Task t){
        LinearLayout p=a.sheet("编辑计划");
        EditText text=add(p,field("计划正文",t.plan,12000,12));gap(p,12);
        add(p,action("保存计划",()->{a.personal.savePlan(t,text.getText().toString());a.closeSheet();a.refresh();}));
    }
    private void generate(Workspace.Task t,String date){
        db.generate(t.id,t.rev,date);a.route().scroll=0;a.render();
    }
    void options(Workspace.Task t){
        LinearLayout p=a.sheet("工作操作");
        LinearLayout g=add(p,group());
        option(g,R.drawable.ic_chat,"回到原对话",null,()->a.thread(t.thread));
        option(g,R.drawable.ic_pin,t.pinned?"取消置顶":"置顶工作",null,()->{a.personal.pin("tasks",t.id,!t.pinned);a.closeSheet();a.refresh();});
        option(g,R.drawable.ic_target,"关联长期目标",t.goalName,()->a.people.linkGoal(t));
        if(t.status.equals(Rules.START)||t.status.equals("plan_pending")){
            option(g,R.drawable.ic_edit,"补充要求","已有计划会退回待开始",()->{
                LinearLayout form=a.sheet("补充工作要求");EditText input=add(form,field("补充要求","",2000,7));gap(form,12);
                add(form,action("保存补充要求",()->{a.personal.addRequirements(t,input.getText().toString());a.closeSheet();a.refresh();}));
            });
            option(g,R.drawable.ic_checklist,"手动编辑计划",null,()->editPlan(t));
        }
        if(Rules.undecided(t.status)){
            option(g,R.drawable.ic_bell,"设置提醒","会替换这项工作的已有提醒",()->a.remind(t));
            option(g,R.drawable.ic_x,"取消工作","保留历史资料，停止提醒",()->a.confirm("取消这项工作？",t.title+"\n\n取消后不再计入待处理，也不会确认任何成果。","取消工作",()->{
                if(Assistant.onTask(t.id))Assistant.stop();
                a.mutate(()->db.cancel(t.id,t.rev));a.closeSheet();a.render();
            }));
        }
    }
}
